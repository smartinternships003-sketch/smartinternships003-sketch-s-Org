-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0016: Leave Cancellation Request Workflow, Separated Storage,
--                 Trigger Fix (Student Cancel Request vs Self-Approval),
--                 Mentor Review Lock During Pending Cancel, Teacher Ack & Realtime
-- Non-destructive & idempotent:
--   - Preserves ALL existing leave_requests rows, constraints, and RLS.
--   - NEVER deletes leave history from database.
--   - Students can ONLY REQUEST cancellation (pending); CANNOT self-approve.
--   - All SECURITY DEFINER RPCs pin search_path = public & grant to authenticated ONLY.
-- ============================================================================

-- 1. Separate table storing leave cancellation requests (preserves original leave record!)
create table if not exists public.leave_cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  leave_id uuid not null references public.leave_requests(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete set null,
  teacher_id uuid references public.profiles(id) on delete set null,
  original_mentor_status text not null,
  reason text,
  evidence_path text,
  evidence_name text,
  evidence_mime text,
  evidence_size integer,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewer_id uuid references public.profiles(id) on delete set null,
  review_note text,
  review_attachment_path text,
  review_attachment_name text,
  review_attachment_mime text,
  review_attachment_size integer,
  reviewed_at timestamptz,
  teacher_acknowledged boolean not null default false,
  teacher_acknowledged_at timestamptz,
  teacher_comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent duplicate pending cancellation requests for the same leave at DB level
create unique index if not exists idx_leave_cancel_one_pending
  on public.leave_cancellation_requests (leave_id)
  where status = 'pending';

create index if not exists idx_leave_cancel_status_time
  on public.leave_cancellation_requests (status, created_at asc);

create index if not exists idx_leave_cancel_student
  on public.leave_cancellation_requests (student_id, created_at desc);

alter table public.leave_cancellation_requests enable row level security;

-- SELECT only through strict leave access helper; ALL writes go through RPCs
drop policy if exists "leave_cancel_select_authorized" on public.leave_cancellation_requests;
create policy "leave_cancel_select_authorized" on public.leave_cancellation_requests
  for select to authenticated
  using (public.can_access_leave_request(leave_id));

-- 2. Non-destructive cancellation status columns on public.leave_requests
alter table public.leave_requests
  add column if not exists cancel_request_status text not null default 'none',
  add column if not exists active_cancel_request_id uuid references public.leave_cancellation_requests(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.leave_requests'::regclass
      and conname = 'leave_requests_cancel_request_status_check'
  ) then
    alter table public.leave_requests
      add constraint leave_requests_cancel_request_status_check
      check (cancel_request_status in ('none', 'pending', 'approved', 'rejected'));
  end if;
end $$;

-- Backfill existing legacy cancelled leaves cleanly without altering mentor_status
update public.leave_requests
set cancel_request_status = 'approved'
where is_cancelled = true and cancel_request_status = 'none';

-- 3. Extend private leave-evidence storage SELECT policy for cancellation attachments
drop policy if exists "leave_evidence_select_authorized" on storage.objects;
create policy "leave_evidence_select_authorized" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'leave-evidence'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_super_admin()
      or public.has_admin_permission('manage_students')
      or exists (
        select 1 from public.leave_requests lr
        where lr.evidence_path = name
          and public.can_access_leave_request(lr.id)
      )
      or exists (
        select 1 from public.leave_messages lm
        where lm.attachment_path = name
          and public.can_access_leave_request(lm.leave_id)
      )
      or exists (
        select 1 from public.leave_cancellation_requests lcr
        where (lcr.evidence_path = name or lcr.review_attachment_path = name)
          and public.can_access_leave_request(lcr.leave_id)
      )
    )
  );

-- 4. Fix guard_leave_integrity() so students CAN submit a cancel request or edit
--    a pending/revision leave via RPC, while STRICTLY blocking self-approval,
--    changing mentor_status to approved/rejected, or setting is_cancelled = true!
create or replace function public.guard_leave_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_rpc_op text := current_setting('app.leave_rpc_op', true);
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  select role into v_role from public.profiles where id = auth.uid();

  if v_role = 'student'::public.user_role then
    -- Case A: Student submitting a cancellation request (never modifies mentor_status or is_cancelled!)
    if v_rpc_op = 'student_cancel_request'
       and old.student_id = auth.uid()
       and new.student_id is not distinct from old.student_id
       and new.mentor_status is not distinct from old.mentor_status
       and new.mentor_note is not distinct from old.mentor_note
       and new.mentor_reviewed_at is not distinct from old.mentor_reviewed_at
       and new.teacher_acknowledged is not distinct from old.teacher_acknowledged
       and new.teacher_acknowledged_at is not distinct from old.teacher_acknowledged_at
       and new.teacher_comment is not distinct from old.teacher_comment
       and new.is_cancelled is not distinct from old.is_cancelled
       and new.cancelled_at is not distinct from old.cancelled_at
       and new.cancel_request_status = 'pending' then
      return new;
    end if;

    -- Case B: Student editing/resubmitting their own non-approved leave (never approves/rejects/cancels!)
    if v_rpc_op = 'student_edit_leave'
       and old.student_id = auth.uid()
       and old.mentor_status in ('submitted'::public.review_status, 'revision_requested'::public.review_status)
       and old.is_cancelled = false
       and new.mentor_status = 'submitted'::public.review_status
       and new.mentor_note is not distinct from old.mentor_note
       and new.mentor_reviewed_at is not distinct from old.mentor_reviewed_at
       and new.teacher_acknowledged is not distinct from old.teacher_acknowledged
       and new.is_cancelled is not distinct from old.is_cancelled
       and new.cancelled_at is not distinct from old.cancelled_at
       and new.cancel_request_status is not distinct from old.cancel_request_status then
      return new;
    end if;

    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือแก้ไขสถานะใบลาของตนเองได้';
  end if;

  if v_role = 'teacher'::public.user_role then
    if new.mentor_status is distinct from old.mentor_status
       or new.mentor_note is distinct from old.mentor_note
       or new.is_cancelled is distinct from old.is_cancelled
       or new.cancel_request_status is distinct from old.cancel_request_status then
      raise exception 'อาจารย์นิเทศสามารถกดรับทราบใบลาเท่านั้น ไม่สามารถอนุมัติหรือยกเลิกแทนสถานประกอบการได้';
    end if;
  end if;

  if v_role = 'mentor'::public.user_role then
    if new.teacher_acknowledged is distinct from old.teacher_acknowledged
       or new.teacher_acknowledged_at is not distinct from old.teacher_acknowledged_at then
      raise exception 'พี่เลี้ยงไม่สามารถกดรับทราบแทนอาจารย์นิเทศได้';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_leave_integrity on public.leave_requests;
create trigger trg_guard_leave_integrity
  before update on public.leave_requests
  for each row execute function public.guard_leave_integrity();

-- 5. RPC: Student Requests Leave Cancellation (works for pending AND approved leaves!)
create or replace function public.request_leave_cancellation_secure(
  p_leave_id uuid,
  p_reason text default null,
  p_evidence_path text default null,
  p_evidence_name text default null,
  p_evidence_mime text default null,
  p_evidence_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_student_name text;
  v_mentor_id uuid;
  v_teacher_id uuid;
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_req_id uuid;
  v_link text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งคำขอยกเลิกใบลา';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.student_id <> auth.uid() then
    raise exception 'เฉพาะนักศึกษาเจ้าของใบลาเท่านั้นที่ส่งคำขอยกเลิกได้';
  end if;
  if v_lr.is_cancelled = true or v_lr.cancel_request_status = 'approved' then
    raise exception 'ใบลานี้ได้รับการอนุมัติยกเลิกไปแล้ว';
  end if;
  if v_lr.mentor_status = 'rejected'::public.review_status then
    raise exception 'ไม่สามารถขอยกเลิกใบลาที่ถูกไม่อนุมัติแล้วได้';
  end if;
  if v_lr.cancel_request_status = 'pending' or exists (
    select 1 from public.leave_cancellation_requests
    where leave_id = p_leave_id and status = 'pending'
  ) then
    raise exception 'คุณได้ส่งคำขอยกเลิกใบลานี้ไปแล้ว กรุณารอพี่เลี้ยงพิจารณา';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_student_name
  from public.profiles where id = auth.uid();

  v_mentor_id := coalesce(
    v_lr.mentor_id,
    (select mentor_id from public.mentor_student_matches
     where student_id = auth.uid() and round_id = v_lr.round_id and status = 'accepted'::public.match_status
     order by started_at desc limit 1)
  );
  v_teacher_id := coalesce(
    v_lr.teacher_id,
    (select teacher_id from public.teacher_student_matches
     where student_id = auth.uid() and round_id = v_lr.round_id and status = 'accepted'::public.match_status
     order by started_at desc limit 1)
  );

  insert into public.leave_cancellation_requests (
    leave_id, student_id, mentor_id, teacher_id, original_mentor_status,
    reason, evidence_path, evidence_name, evidence_mime, evidence_size, status
  ) values (
    p_leave_id, auth.uid(), v_mentor_id, v_teacher_id, v_lr.mentor_status::text,
    v_clean_reason,
    nullif(trim(coalesce(p_evidence_path, '')), ''),
    nullif(trim(coalesce(p_evidence_name, '')), ''),
    nullif(trim(coalesce(p_evidence_mime, '')), ''),
    p_evidence_size,
    'pending'
  ) returning id into v_req_id;

  -- Mark pending cancellation on leave_requests WITHOUT altering mentor_status or is_cancelled!
  perform set_config('app.leave_rpc_op', 'student_cancel_request', true);
  update public.leave_requests
  set
    cancel_request_status = 'pending',
    active_cancel_request_id = v_req_id
  where id = p_leave_id;
  perform set_config('app.leave_rpc_op', '', true);

  insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
  values (
    p_leave_id, auth.uid(), 'cancel_requested', v_lr.mentor_status::text, 'cancel_pending',
    coalesce(v_clean_reason, 'นักศึกษาส่งคำขอยกเลิกใบลา รอพี่เลี้ยงพิจารณา')
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'leave_cancel_requested', 'leave_cancellation_requests', v_req_id,
    jsonb_build_object('leave_id', p_leave_id, 'original_mentor_status', v_lr.mentor_status::text),
    jsonb_build_object('status', 'pending', 'reason', v_clean_reason)
  );

  v_link := '/leave?leaveId=' || p_leave_id::text || '&tab=cancel';

  -- Deduplicated notification to matched mentor
  if v_mentor_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_mentor_id
      and n.event_type = 'leave_cancel_requested'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_mentor_id,
      'คำขอยกเลิกใบลาจาก ' || v_student_name,
      'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD') ||
      case when v_clean_reason is not null then ' · ' || left(v_clean_reason, 80) else '' end,
      'leave',
      v_link,
      'leave_cancel_requested'
    );
  end if;

  -- Deduplicated notification to matched teacher (if paired)
  if v_teacher_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id
      and n.event_type = 'leave_cancel_requested_teacher'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id,
      'แจ้งเพื่อรับทราบ: ' || v_student_name || ' ขอยกเลิกใบลา',
      'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD') || ' — รอพี่เลี้ยงพิจารณาคำขอยกเลิก',
      'leave',
      v_link,
      'leave_cancel_requested_teacher'
    );
  end if;

  return v_req_id;
end;
$$;

-- 6. RPC: Mentor Approves / Rejects Cancellation Request (STRICT RBAC)
create or replace function public.mentor_review_leave_cancellation_secure(
  p_cancel_request_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_note text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.leave_cancellation_requests%rowtype;
  v_lr public.leave_requests%rowtype;
  v_role public.user_role;
  v_actor_name text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_teacher_id uuid;
  v_link text;
  v_evt_student text;
  v_evt_teacher text;
  v_title text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'ผลการพิจารณาคำขอยกเลิกไม่ถูกต้อง';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles where id = auth.uid();

  if v_role = 'student'::public.user_role then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือปฏิเสธคำขอยกเลิกใบลาของตนเองได้';
  end if;
  if v_role = 'teacher'::public.user_role then
    raise exception 'ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น ไม่สามารถอนุมัติการยกเลิกแทนพี่เลี้ยงได้';
  end if;

  select * into v_req from public.leave_cancellation_requests where id = p_cancel_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอยกเลิกใบลาที่ระบุ';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'คำขอยกเลิกใบลานี้ได้รับการพิจารณาแล้ว';
  end if;

  select * into v_lr from public.leave_requests where id = v_req.leave_id for update;
  if not found then
    raise exception 'ไม่พบข้อมูลใบลาที่เกี่ยวข้อง';
  end if;
  if v_lr.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติคำขอยกเลิกของตนเองได้';
  end if;
  if not (public.is_active_student_of_mentor(v_lr.student_id) or (v_role = 'mentor'::public.user_role and v_lr.mentor_id = auth.uid())) then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถพิจารณาคำขอยกเลิกได้';
  end if;
  if p_decision = 'rejected' and v_clean_note is null then
    raise exception 'กรุณาระบุเหตุผลที่ไม่อนุมัติคำขอยกเลิกใบลา';
  end if;

  v_teacher_id := coalesce(
    v_req.teacher_id,
    v_lr.teacher_id,
    (select teacher_id from public.teacher_student_matches
     where student_id = v_lr.student_id and round_id = v_lr.round_id and status = 'accepted'::public.match_status
     order by started_at desc limit 1)
  );

  update public.leave_cancellation_requests
  set
    status = p_decision,
    reviewer_id = auth.uid(),
    review_note = v_clean_note,
    review_attachment_path = nullif(trim(coalesce(p_attachment_path, '')), ''),
    review_attachment_name = nullif(trim(coalesce(p_attachment_name, '')), ''),
    review_attachment_mime = nullif(trim(coalesce(p_attachment_mime, '')), ''),
    review_attachment_size = p_attachment_size,
    teacher_id = coalesce(teacher_id, v_teacher_id),
    reviewed_at = now(),
    updated_at = now()
  where id = p_cancel_request_id;

  -- Preserve original mentor_status in BOTH outcomes!
  if p_decision = 'approved' then
    update public.leave_requests
    set
      cancel_request_status = 'approved',
      is_cancelled = true,
      cancelled_at = now(),
      mentor_id = coalesce(mentor_id, auth.uid()),
      teacher_id = coalesce(teacher_id, v_teacher_id)
    where id = v_lr.id;
  else
    update public.leave_requests
    set
      cancel_request_status = 'rejected',
      is_cancelled = false,
      teacher_id = coalesce(teacher_id, v_teacher_id)
    where id = v_lr.id;
  end if;

  if v_clean_note is not null or nullif(trim(coalesce(p_attachment_path, '')), '') is not null then
    insert into public.leave_messages (
      leave_id, sender_id, sender_role, body,
      attachment_path, attachment_name, attachment_mime, attachment_size
    ) values (
      v_lr.id, auth.uid(), 'mentor',
      coalesce(v_clean_note, case when p_decision = 'approved' then 'อนุมัติการยกเลิกใบลา' else 'ไม่อนุมัติคำขอยกเลิกใบลา' end),
      nullif(trim(coalesce(p_attachment_path, '')), ''),
      nullif(trim(coalesce(p_attachment_name, '')), ''),
      nullif(trim(coalesce(p_attachment_mime, '')), ''),
      p_attachment_size
    );
  end if;

  insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
  values (
    v_lr.id,
    auth.uid(),
    case when p_decision = 'approved' then 'cancel_approved' else 'cancel_rejected' end,
    'cancel_pending',
    case when p_decision = 'approved' then 'cancelled' else v_lr.mentor_status::text end,
    coalesce(v_clean_note, case when p_decision = 'approved' then 'พี่เลี้ยงอนุมัติการยกเลิกใบลาแล้ว' else 'พี่เลี้ยงไม่อนุมัติคำขอยกเลิกใบลา (กลับไปใช้สถานะเดิม)' end)
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    'leave_cancel_' || p_decision,
    'leave_cancellation_requests',
    p_cancel_request_id,
    jsonb_build_object('leave_id', v_lr.id, 'original_mentor_status', v_lr.mentor_status::text),
    jsonb_build_object('decision', p_decision, 'note', v_clean_note)
  );

  v_link := '/leave?leaveId=' || v_lr.id::text || '&tab=cancel';
  v_title := case when p_decision = 'approved' then 'อนุมัติการยกเลิกใบลาแล้ว' else 'ไม่อนุมัติคำขอยกเลิกใบลา' end;
  v_evt_student := 'leave_cancel_' || p_decision;
  v_evt_teacher := 'leave_cancel_' || p_decision || '_teacher';

  if not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id
      and n.event_type = v_evt_student
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.student_id,
      'พี่เลี้ยง' || v_title,
      coalesce(v_clean_note, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
      'leave',
      v_link,
      v_evt_student
    );
  end if;

  if v_teacher_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id
      and n.event_type = v_evt_teacher
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id,
      'ผลการพิจารณาคำขอยกเลิก: พี่เลี้ยง' || v_title,
      coalesce(v_actor_name, 'พี่เลี้ยง') || ' พิจารณาคำขอยกเลิกใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD'),
      'leave',
      v_link,
      v_evt_teacher
    );
  end if;
end;
$$;

-- 7. RPC: Teacher Acknowledge Cancellation Request (NEVER approves/rejects!)
create or replace function public.teacher_acknowledge_leave_cancellation_secure(
  p_cancel_request_id uuid,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.leave_cancellation_requests%rowtype;
  v_lr public.leave_requests%rowtype;
  v_clean_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_teacher_name text;
  v_link text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select * into v_req from public.leave_cancellation_requests where id = p_cancel_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอยกเลิกใบลาที่ระบุ';
  end if;

  select * into v_lr from public.leave_requests where id = v_req.leave_id;
  if not (v_req.teacher_id = auth.uid() or v_lr.teacher_id = auth.uid() or public.is_active_student_of_teacher(v_lr.student_id)) then
    raise exception 'เฉพาะครูนิเทศที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถกดรับทราบได้';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_teacher_name from public.profiles where id = auth.uid();

  update public.leave_cancellation_requests
  set
    teacher_id = coalesce(teacher_id, auth.uid()),
    teacher_acknowledged = true,
    teacher_acknowledged_at = coalesce(teacher_acknowledged_at, now()),
    teacher_comment = coalesce(v_clean_comment, teacher_comment),
    updated_at = now()
  where id = p_cancel_request_id;

  if v_clean_comment is not null then
    insert into public.leave_messages (leave_id, sender_id, sender_role, body)
    values (v_lr.id, auth.uid(), 'teacher', '[คำขอยกเลิกใบลา] ' || v_clean_comment);
  end if;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (
    v_lr.id, auth.uid(), 'cancel_teacher_acknowledged', v_req.status,
    coalesce(v_clean_comment, 'ครูนิเทศรับทราบคำขอยกเลิกใบลาแล้ว')
  );

  v_link := '/leave?leaveId=' || v_lr.id::text || '&tab=cancel';
  if not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id
      and n.event_type = 'leave_cancel_teacher_acknowledged'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.student_id,
      'ครูนิเทศ ' || coalesce(v_teacher_name, '') || ' รับทราบคำขอยกเลิกใบลาแล้ว',
      coalesce(v_clean_comment, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
      'leave',
      v_link,
      'leave_cancel_teacher_acknowledged'
    );
  end if;
end;
$$;

-- 8. Update update_or_cancel_leave_secure so legacy callers delegate cleanly
--    and edit sets app.leave_rpc_op safely without ever allowing self-approval.
create or replace function public.update_or_cancel_leave_secure(
  p_leave_id uuid,
  p_action text,
  p_reason text default null,
  p_contact_info text default null,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_student_name text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  if p_action = 'cancel' then
    perform public.request_leave_cancellation_secure(p_leave_id, p_note);
    return;
  end if;

  if p_action <> 'edit' then
    raise exception 'การดำเนินการไม่ถูกต้อง';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.student_id <> auth.uid() then
    raise exception 'เฉพาะนักศึกษาเจ้าของใบลาเท่านั้นที่แก้ไขใบลาได้';
  end if;
  if v_lr.is_cancelled = true then
    raise exception 'ใบลานี้ถูกยกเลิกไปแล้ว';
  end if;
  if v_lr.cancel_request_status = 'pending' then
    raise exception 'ใบลานี้มีคำขอยกเลิกที่รอพิจารณา กรุณารอผลก่อนแก้ไข';
  end if;
  if v_lr.mentor_status = 'approved'::public.review_status then
    raise exception 'ไม่สามารถแก้ไขใบลาที่ได้รับอนุมัติแล้วได้ หากต้องการยกเลิกกรุณาส่งคำขอยกเลิกใบลา';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'กรุณาระบุเหตุผลการลา';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_student_name from public.profiles where id = auth.uid();

  perform set_config('app.leave_rpc_op', 'student_edit_leave', true);
  update public.leave_requests
  set
    reason = trim(p_reason),
    contact_info = nullif(trim(coalesce(p_contact_info, '')), ''),
    mentor_status = 'submitted'::public.review_status
  where id = p_leave_id;
  perform set_config('app.leave_rpc_op', '', true);

  insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
  values (p_leave_id, auth.uid(), 'edited', v_lr.mentor_status::text, 'submitted', coalesce(nullif(trim(coalesce(p_note, '')), ''), 'นักศึกษาอัปเดตข้อมูลใบลาและส่งพิจารณาใหม่'));

  if v_lr.mentor_id is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_lr.mentor_id, 'นักศึกษา ' || v_student_name || ' อัปเดตข้อมูลใบลาแล้ว', left(trim(p_reason), 80), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_updated');
  end if;
end;
$$;

-- 9. Suspend original leave review while a cancellation request is pending!
create or replace function public.mentor_review_leave_secure(
  p_leave_id uuid,
  p_status text,
  p_note text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_role public.user_role;
  v_new_status public.review_status;
  v_actor_name text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_title_status text;
  v_teacher_id uuid;
  v_link text;
  v_evt_student text;
  v_evt_teacher text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected', 'revision_requested') then
    raise exception 'สถานะการพิจารณาไม่ถูกต้อง';
  end if;
  v_new_status := p_status::public.review_status;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles where id = auth.uid();

  if v_role = 'teacher'::public.user_role then
    raise exception 'ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น ไม่สามารถอนุมัติแทนพี่เลี้ยงได้';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.is_cancelled = true then
    raise exception 'ใบลานี้ถูกยกเลิกไปแล้ว ไม่สามารถพิจารณาได้';
  end if;
  if v_lr.cancel_request_status = 'pending' then
    raise exception 'ใบลานี้มีคำขอยกเลิกที่รอการพิจารณา กรุณาพิจารณาคำขอยกเลิกก่อนดำเนินการกับใบลาเดิม';
  end if;
  if v_lr.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือปฏิเสธใบลาของตนเองได้';
  end if;
  if not (public.is_active_student_of_mentor(v_lr.student_id) or (v_role = 'mentor'::public.user_role and v_lr.mentor_id = auth.uid())) then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถพิจารณาใบลาได้';
  end if;
  if v_new_status in ('rejected'::public.review_status, 'revision_requested'::public.review_status) and v_clean_note is null then
    raise exception 'กรุณาระบุเหตุผลหรือข้อมูลเพิ่มเติมที่ต้องการก่อนส่ง';
  end if;

  v_teacher_id := coalesce(
    v_lr.teacher_id,
    (select tsm.teacher_id from public.teacher_student_matches tsm
     where tsm.student_id = v_lr.student_id and tsm.round_id = v_lr.round_id and tsm.status = 'accepted'::public.match_status
     order by tsm.started_at desc limit 1)
  );

  update public.leave_requests
  set
    mentor_id = coalesce(mentor_id, auth.uid()),
    teacher_id = coalesce(teacher_id, v_teacher_id),
    mentor_status = v_new_status,
    mentor_note = v_clean_note,
    mentor_reviewed_at = now()
  where id = p_leave_id;

  if v_clean_note is not null or nullif(trim(coalesce(p_attachment_path, '')), '') is not null then
    insert into public.leave_messages (
      leave_id, sender_id, sender_role, body,
      attachment_path, attachment_name, attachment_mime, attachment_size
    ) values (
      p_leave_id, auth.uid(), 'mentor', coalesce(v_clean_note, 'แนบเอกสารประกอบการพิจารณา'),
      nullif(trim(coalesce(p_attachment_path, '')), ''),
      nullif(trim(coalesce(p_attachment_name, '')), ''),
      nullif(trim(coalesce(p_attachment_mime, '')), ''),
      p_attachment_size
    );
  end if;

  v_title_status := case v_new_status
    when 'approved'::public.review_status then 'อนุมัติใบลาแล้ว'
    when 'rejected'::public.review_status then 'ไม่อนุมัติใบลา'
    else 'ขอข้อมูลเพิ่มเติมสำหรับใบลา'
  end;

  insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
  values (p_leave_id, auth.uid(), 'mentor_' || v_new_status::text, v_lr.mentor_status::text, v_new_status::text, coalesce(v_clean_note, v_title_status));

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'leave_' || v_new_status::text, 'leave_requests', p_leave_id,
    jsonb_build_object('mentor_status', v_lr.mentor_status::text),
    jsonb_build_object('mentor_status', v_new_status::text, 'mentor_note', v_clean_note)
  );

  v_link := '/leave?leaveId=' || p_leave_id::text;
  v_evt_student := 'leave_' || v_new_status::text;
  v_evt_teacher := 'leave_' || v_new_status::text || '_teacher';

  if not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id and n.event_type = v_evt_student and n.link_path = v_link and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.student_id, 'พี่เลี้ยง' || v_title_status,
      coalesce(v_clean_note, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
      'leave', v_link, v_evt_student
    );
  end if;

  if v_teacher_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id and n.event_type = v_evt_teacher and n.link_path = v_link and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id, 'ผลการพิจารณาใบลา: พี่เลี้ยง' || v_title_status,
      coalesce(v_actor_name, 'พี่เลี้ยง') || ' พิจารณาใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD'),
      'leave', v_link, v_evt_teacher
    );
  end if;
end;
$$;

-- 10. Realtime publication for leave_cancellation_requests
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'leave_cancellation_requests'
  ) then
    execute 'alter publication supabase_realtime add table public.leave_cancellation_requests';
  end if;
end $$;

-- 11. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.request_leave_cancellation_secure(uuid, text, text, text, text, integer) from public, anon;
revoke all on function public.mentor_review_leave_cancellation_secure(uuid, text, text, text, text, text, integer) from public, anon;
revoke all on function public.teacher_acknowledge_leave_cancellation_secure(uuid, text) from public, anon;
revoke all on function public.update_or_cancel_leave_secure(uuid, text, text, text, text) from public, anon;
revoke all on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) from public, anon;

grant execute on function public.request_leave_cancellation_secure(uuid, text, text, text, text, integer) to authenticated;
grant execute on function public.mentor_review_leave_cancellation_secure(uuid, text, text, text, text, text, integer) to authenticated;
grant execute on function public.teacher_acknowledge_leave_cancellation_secure(uuid, text) to authenticated;
grant execute on function public.update_or_cancel_leave_secure(uuid, text, text, text, text) to authenticated;
grant execute on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) to authenticated;

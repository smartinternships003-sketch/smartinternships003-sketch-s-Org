-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0018: Fix False-Positive "พี่เลี้ยงไม่สามารถกดรับทราบแทนอาจารย์นิเทศได้"
--                 Error on Mentor Leave Cancellation Approval/Rejection
--
-- Root cause:
--   0016's guard_leave_integrity() mistakenly used `IS NOT DISTINCT FROM` on
--   `teacher_acknowledged_at`, blocking mentors whenever teacher_acknowledged_at
--   remained unchanged (both NULL before ack AND same timestamp after ack).
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing tables, rows, ENUMs, CHECK constraints
--     (including leave_requests_check), RLS policies, and history.
--   - NEVER disables RLS or deletes existing data.
--   - Strictly separates Student / Teacher / Mentor permissions on BOTH
--     public.leave_requests AND public.leave_cancellation_requests.
--   - All SECURITY DEFINER functions pin search_path = public.
--   - All EXECUTE grants target `authenticated` ONLY (NO anon/public).
-- ============================================================================

-- 1. Ensure leave_cancellation_requests exists with strict RLS & read-only table grant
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

create unique index if not exists idx_leave_cancel_one_pending
  on public.leave_cancellation_requests (leave_id)
  where status = 'pending';

create index if not exists idx_leave_cancel_status_time
  on public.leave_cancellation_requests (status, created_at asc);

create index if not exists idx_leave_cancel_leave_id
  on public.leave_cancellation_requests (leave_id, created_at desc);

alter table public.leave_cancellation_requests enable row level security;

revoke all on public.leave_cancellation_requests from anon;
revoke insert, update, delete on public.leave_cancellation_requests from authenticated;
grant select on public.leave_cancellation_requests to authenticated;

-- 2. Fix guard_leave_integrity() on public.leave_requests
--    Use NULL-safe IS DISTINCT FROM so unchanged teacher acknowledgement fields
--    NEVER trigger a false error when a mentor approves/rejects a cancellation.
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
    -- Student may ONLY submit a cancellation request (never self-approve or alter teacher/mentor decisions)
    if v_rpc_op = 'student_cancel_request'
       and old.student_id = auth.uid()
       and new.student_id is not distinct from old.student_id
       and (new.mentor_id is not distinct from old.mentor_id or old.mentor_id is null)
       and (new.teacher_id is not distinct from old.teacher_id or old.teacher_id is null)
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

    -- Student may edit their own pending/revision leave without changing review/cancel status
    if v_rpc_op = 'student_edit_leave'
       and old.student_id = auth.uid()
       and old.mentor_status in ('submitted'::public.review_status, 'revision_requested'::public.review_status)
       and old.is_cancelled = false
       and new.mentor_status = 'submitted'::public.review_status
       and new.mentor_note is not distinct from old.mentor_note
       and new.mentor_reviewed_at is not distinct from old.mentor_reviewed_at
       and new.teacher_acknowledged is not distinct from old.teacher_acknowledged
       and new.teacher_acknowledged_at is not distinct from old.teacher_acknowledged_at
       and new.teacher_comment is not distinct from old.teacher_comment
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
       or new.mentor_reviewed_at is distinct from old.mentor_reviewed_at
       or new.is_cancelled is distinct from old.is_cancelled
       or new.cancelled_at is distinct from old.cancelled_at
       or new.cancel_request_status is distinct from old.cancel_request_status then
      raise exception 'อาจารย์นิเทศสามารถกดรับทราบใบลาเท่านั้น ไม่สามารถอนุมัติหรือยกเลิกแทนสถานประกอบการได้';
    end if;
  end if;

  if v_role = 'mentor'::public.user_role then
    -- Block ONLY when teacher acknowledgement columns actually change (NULL-safe!)
    if new.teacher_acknowledged is distinct from old.teacher_acknowledged
       or new.teacher_acknowledged_at is distinct from old.teacher_acknowledged_at
       or new.teacher_comment is distinct from old.teacher_comment then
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

-- 3. Defense-in-depth trigger on public.leave_cancellation_requests
--    Enforces the exact same role separation with NULL-safe IS DISTINCT FROM checks.
create or replace function public.guard_leave_cancellation_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  select role into v_role from public.profiles where id = auth.uid();

  if v_role = 'student'::public.user_role then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือแก้ไขคำขอยกเลิกใบลาของตนเองได้';
  end if;

  if v_role = 'teacher'::public.user_role then
    if new.status is distinct from old.status
       or new.reviewer_id is distinct from old.reviewer_id
       or new.review_note is distinct from old.review_note
       or new.reviewed_at is distinct from old.reviewed_at
       or new.review_attachment_path is distinct from old.review_attachment_path
       or new.review_attachment_name is distinct from old.review_attachment_name
       or new.review_attachment_mime is distinct from old.review_attachment_mime
       or new.review_attachment_size is distinct from old.review_attachment_size then
      raise exception 'ครูนิเทศสามารถกดรับทราบคำขอยกเลิกเท่านั้น ไม่สามารถอนุมัติหรือปฏิเสธแทนพี่เลี้ยงได้';
    end if;
  end if;

  if v_role = 'mentor'::public.user_role then
    if new.teacher_acknowledged is distinct from old.teacher_acknowledged
       or new.teacher_acknowledged_at is distinct from old.teacher_acknowledged_at
       or new.teacher_comment is distinct from old.teacher_comment then
      raise exception 'พี่เลี้ยงไม่สามารถกดรับทราบแทนอาจารย์นิเทศได้';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_leave_cancellation_integrity on public.leave_cancellation_requests;
create trigger trg_guard_leave_cancellation_integrity
  before update on public.leave_cancellation_requests
  for each row execute function public.guard_leave_cancellation_integrity();

-- 4. One-time idempotent repair for any stuck/unlinked pending cancellation requests
update public.leave_requests lr
set mentor_id = sub.mentor_id
from (
  select distinct on (student_id, round_id) student_id, round_id, mentor_id
  from public.mentor_student_matches
  where status = 'accepted'::public.match_status
  order by student_id, round_id, started_at desc
) sub
where lr.mentor_id is null
  and lr.student_id = sub.student_id
  and lr.round_id = sub.round_id;

update public.leave_requests lr
set teacher_id = sub.teacher_id
from (
  select distinct on (student_id, round_id) student_id, round_id, teacher_id
  from public.teacher_student_matches
  where status = 'accepted'::public.match_status
  order by student_id, round_id, started_at desc
) sub
where lr.teacher_id is null
  and lr.student_id = sub.student_id
  and lr.round_id = sub.round_id;

insert into public.leave_cancellation_requests (
  leave_id, student_id, mentor_id, teacher_id, original_mentor_status, reason, status, created_at, updated_at
)
select
  lr.id,
  lr.student_id,
  lr.mentor_id,
  lr.teacher_id,
  lr.mentor_status::text,
  (
    select h.note
    from public.leave_status_history h
    where h.leave_id = lr.id and h.event_type = 'cancel_requested'
    order by h.created_at desc
    limit 1
  ),
  'pending',
  coalesce(
    (
      select h.created_at
      from public.leave_status_history h
      where h.leave_id = lr.id and h.event_type = 'cancel_requested'
      order by h.created_at desc
      limit 1
    ),
    now()
  ),
  now()
from public.leave_requests lr
where lr.cancel_request_status = 'pending'
  and lr.is_cancelled = false
  and not exists (
    select 1 from public.leave_cancellation_requests lcr
    where lcr.leave_id = lr.id and lcr.status = 'pending'
  );

update public.leave_requests lr
set
  cancel_request_status = 'pending',
  active_cancel_request_id = lcr.id
from public.leave_cancellation_requests lcr
where lcr.leave_id = lr.id
  and lcr.status = 'pending'
  and lr.is_cancelled = false
  and (
    lr.cancel_request_status is distinct from 'pending'
    or lr.active_cancel_request_id is distinct from lcr.id
  );

-- 5. Hardened Mentor-Only Cancellation Review RPC
--    - Works whether teacher has ALREADY acknowledged OR has NOT acknowledged yet!
--    - Updates ONLY mentor cancellation fields; NEVER overwrites teacher acknowledgement
--      (teacher_acknowledged, teacher_acknowledged_at, teacher_comment) or mentor_status.
--    - Prevents duplicate approval with FOR UPDATE row locks.
create or replace function public.mentor_review_leave_cancellation_secure(
  p_cancel_request_id uuid,
  p_decision text,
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
  if p_decision is null or p_decision not in ('approved', 'rejected') then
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
  if v_role is distinct from 'mentor'::public.user_role then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถอนุมัติหรือไม่อนุมัติคำขอยกเลิกใบลาได้ (ผู้ดูแลระบบไม่สามารถข้ามขั้นตอนพี่เลี้ยง)';
  end if;

  select * into v_req from public.leave_cancellation_requests where id = p_cancel_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอยกเลิกใบลาที่ระบุ';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'คำขอยกเลิกใบลานี้ได้รับการพิจารณาแล้ว ไม่สามารถดำเนินการซ้ำได้';
  end if;

  select * into v_lr from public.leave_requests where id = v_req.leave_id for update;
  if not found then
    raise exception 'ไม่พบข้อมูลใบลาที่เกี่ยวข้อง';
  end if;
  if v_lr.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติคำขอยกเลิกของตนเองได้';
  end if;
  if not (public.is_active_student_of_mentor(v_lr.student_id) or v_lr.mentor_id = auth.uid() or v_req.mentor_id = auth.uid()) then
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
     order by started_at desc limit 1),
    (select teacher_id from public.teacher_student_matches
     where student_id = v_lr.student_id and status = 'accepted'::public.match_status
     order by started_at desc limit 1)
  );

  -- Update ONLY mentor review columns (NEVER touch teacher_acknowledged / teacher_acknowledged_at / teacher_comment!)
  update public.leave_cancellation_requests
  set
    status = p_decision,
    reviewer_id = auth.uid(),
    mentor_id = coalesce(mentor_id, auth.uid()),
    review_note = v_clean_note,
    review_attachment_path = nullif(trim(coalesce(p_attachment_path, '')), ''),
    review_attachment_name = nullif(trim(coalesce(p_attachment_name, '')), ''),
    review_attachment_mime = nullif(trim(coalesce(p_attachment_mime, '')), ''),
    review_attachment_size = p_attachment_size,
    teacher_id = coalesce(teacher_id, v_teacher_id),
    reviewed_at = now(),
    updated_at = now()
  where id = p_cancel_request_id;

  -- Update ONLY cancellation status fields on leave_requests
  -- Preserves mentor_status, teacher_acknowledged, teacher_acknowledged_at, teacher_comment!
  if p_decision = 'approved' then
    update public.leave_requests
    set
      cancel_request_status = 'approved',
      active_cancel_request_id = p_cancel_request_id,
      is_cancelled = true,
      cancelled_at = now(),
      mentor_id = coalesce(mentor_id, auth.uid()),
      teacher_id = coalesce(teacher_id, v_teacher_id)
    where id = v_lr.id;
  else
    update public.leave_requests
    set
      cancel_request_status = 'rejected',
      active_cancel_request_id = p_cancel_request_id,
      is_cancelled = false,
      mentor_id = coalesce(mentor_id, auth.uid()),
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
    coalesce(v_clean_note, case when p_decision = 'approved' then 'พี่เลี้ยงอนุมัติการยกเลิกใบลาแล้ว' else 'พี่เลี้ยงไม่อนุมัติคำขอยกเลิกใบลา (คืนสถานะเดิม)' end)
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    'leave_cancel_' || p_decision,
    'leave_cancellation_requests',
    p_cancel_request_id,
    jsonb_build_object(
      'leave_id', v_lr.id,
      'original_mentor_status', v_lr.mentor_status::text,
      'teacher_acknowledged', v_req.teacher_acknowledged
    ),
    jsonb_build_object('decision', p_decision, 'note', v_clean_note, 'reviewer_name', v_actor_name)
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

-- 6. Hardened fallback RPC by leave_id (for pending/stuck cancellation requests)
create or replace function public.mentor_review_leave_cancellation_by_leave_secure(
  p_leave_id uuid,
  p_decision text,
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
  v_req_id uuid;
  v_hist_note text;
  v_hist_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'mentor'::public.user_role then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถอนุมัติหรือไม่อนุมัติคำขอยกเลิกใบลาได้';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;

  if not (public.is_active_student_of_mentor(v_lr.student_id) or v_lr.mentor_id = auth.uid()) then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถพิจารณาคำขอยกเลิกได้';
  end if;

  select id into v_req_id
  from public.leave_cancellation_requests
  where leave_id = p_leave_id and status = 'pending'
  order by created_at desc
  limit 1
  for update;

  if v_req_id is null then
    if v_lr.cancel_request_status = 'pending' and v_lr.is_cancelled = false then
      select h.note, h.created_at
        into v_hist_note, v_hist_at
      from public.leave_status_history h
      where h.leave_id = p_leave_id and h.event_type = 'cancel_requested'
      order by h.created_at desc
      limit 1;

      insert into public.leave_cancellation_requests (
        leave_id, student_id, mentor_id, teacher_id, original_mentor_status,
        reason, status, created_at, updated_at
      ) values (
        v_lr.id, v_lr.student_id, coalesce(v_lr.mentor_id, auth.uid()), v_lr.teacher_id,
        v_lr.mentor_status::text, v_hist_note, 'pending', coalesce(v_hist_at, now()), now()
      ) returning id into v_req_id;
    else
      raise exception 'ไม่พบคำขอยกเลิกใบลาที่รอพิจารณา (อาจได้รับการพิจารณาไปแล้ว)';
    end if;
  end if;

  perform public.mentor_review_leave_cancellation_secure(
    v_req_id,
    p_decision,
    p_note,
    p_attachment_path,
    p_attachment_name,
    p_attachment_mime,
    p_attachment_size
  );
end;
$$;

-- 7. Hardened Teacher-Only Acknowledgement RPC for Cancellation Requests
--    - Works BOTH before AND after mentor approves/rejects!
--    - Strictly blocks non-teacher roles from calling it.
--    - Updates ONLY teacher acknowledgement columns on leave_cancellation_requests;
--      NEVER alters mentor decision columns or leave_requests.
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
  v_role public.user_role;
  v_clean_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_teacher_name text;
  v_link text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_teacher_name
    from public.profiles where id = auth.uid();

  if v_role is distinct from 'teacher'::public.user_role then
    raise exception 'เฉพาะครูนิเทศเท่านั้นที่สามารถกดรับทราบคำขอยกเลิกใบลาได้';
  end if;

  select * into v_req from public.leave_cancellation_requests where id = p_cancel_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอยกเลิกใบลาที่ระบุ';
  end if;

  select * into v_lr from public.leave_requests where id = v_req.leave_id;
  if not found then
    raise exception 'ไม่พบข้อมูลใบลาที่เกี่ยวข้อง';
  end if;
  if not (v_req.teacher_id = auth.uid() or v_lr.teacher_id = auth.uid() or public.is_active_student_of_teacher(v_lr.student_id)) then
    raise exception 'เฉพาะครูนิเทศที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถกดรับทราบได้';
  end if;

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

-- 8. Ensure strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.mentor_review_leave_cancellation_secure(uuid, text, text, text, text, text, integer) from public, anon;
revoke all on function public.mentor_review_leave_cancellation_by_leave_secure(uuid, text, text, text, text, text, integer) from public, anon;
revoke all on function public.teacher_acknowledge_leave_cancellation_secure(uuid, text) from public, anon;

grant execute on function public.mentor_review_leave_cancellation_secure(uuid, text, text, text, text, text, integer) to authenticated;
grant execute on function public.mentor_review_leave_cancellation_by_leave_secure(uuid, text, text, text, text, text, integer) to authenticated;
grant execute on function public.teacher_acknowledge_leave_cancellation_secure(uuid, text) to authenticated;

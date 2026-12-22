-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0013: Complete Leave Management Upgrade, Private Storage,
--                 Messages/Timeline, Attendance Conflict Guard & Realtime
-- Non-destructive & idempotent: keeps leave_requests_check (end_date >= start_date),
-- keeps RLS ENABLED, preserves ALL existing rows, NEVER drops tables/data.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- OPTIONAL READ-ONLY INSPECTION QUERY (run in SQL Editor to verify live DB):
--   select conname, pg_get_constraintdef(oid)
--   from pg_constraint
--   where conrelid = 'public.leave_requests'::regclass
--     and contype = 'c';
--
--   select t.typname, e.enumlabel
--   from pg_type t
--   join pg_enum e on t.oid = e.enumtypid
--   join pg_namespace n on n.oid = t.typnamespace
--   where n.nspname = 'public' and t.typname in ('leave_type', 'leave_duration', 'review_status')
--   order by t.typname, e.enumsortorder;
-- ----------------------------------------------------------------------------

-- 1. Safely extend leave_type ENUM with 'other' (does NOT alter ENUM to text!)
alter type public.leave_type add value if not exists 'other';

-- 2. Non-destructive columns on public.leave_requests
alter table public.leave_requests
  add column if not exists contact_info text,
  add column if not exists leave_days numeric(5,2) not null default 1.00,
  add column if not exists leave_hours numeric(6,2) not null default 8.00,
  add column if not exists evidence_file_name text,
  add column if not exists evidence_mime_type text,
  add column if not exists evidence_file_size integer,
  add column if not exists teacher_comment text,
  add column if not exists is_cancelled boolean not null default false,
  add column if not exists cancelled_at timestamptz,
  add column if not exists has_attendance_conflict boolean not null default false,
  add column if not exists conflict_note text;

-- 3. In-leave conversation messages & immutable status timeline
create table if not exists public.leave_messages (
  id uuid primary key default gen_random_uuid(),
  leave_id uuid not null references public.leave_requests(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_role text not null,
  body text not null default '',
  attachment_path text,
  attachment_name text,
  attachment_mime text,
  attachment_size integer,
  created_at timestamptz not null default now()
);

create index if not exists idx_leave_messages_leave_time
  on public.leave_messages (leave_id, created_at asc);

create table if not exists public.leave_status_history (
  id uuid primary key default gen_random_uuid(),
  leave_id uuid not null references public.leave_requests(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  old_status text,
  new_status text,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_leave_history_leave_time
  on public.leave_status_history (leave_id, created_at asc);

alter table public.leave_messages enable row level security;
alter table public.leave_status_history enable row level security;

-- 4. Private Storage Bucket for leave evidence (5 MB limit)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'leave-evidence',
  'leave-evidence',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- Helper: can current user view a leave request?
create or replace function public.can_access_leave_request(p_leave_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.leave_requests lr
    where lr.id = p_leave_id
      and (
        lr.student_id = auth.uid()
        or lr.mentor_id = auth.uid()
        or lr.teacher_id = auth.uid()
        or public.is_active_student_of_mentor(lr.student_id)
        or public.is_active_student_of_teacher(lr.student_id)
        or public.is_verified_super_admin()
        or public.has_admin_permission('manage_students')
      )
  );
$$;

-- RLS on leave_requests (SELECT strictly scoped; ALL writes go through RPCs)
drop policy if exists "leave_select" on public.leave_requests;
drop policy if exists "leave_insert" on public.leave_requests;
drop policy if exists "leave_update" on public.leave_requests;
drop policy if exists "leave_delete" on public.leave_requests;

create policy "leave_select_authorized" on public.leave_requests
  for select to authenticated
  using (
    student_id = auth.uid()
    or mentor_id = auth.uid()
    or teacher_id = auth.uid()
    or public.is_active_student_of_mentor(student_id)
    or public.is_active_student_of_teacher(student_id)
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
  );

-- RLS on leave_messages & leave_status_history (SELECT only; writes via RPC)
drop policy if exists "leave_msg_select_authorized" on public.leave_messages;
create policy "leave_msg_select_authorized" on public.leave_messages
  for select to authenticated
  using (public.can_access_leave_request(leave_id));

drop policy if exists "leave_history_select_authorized" on public.leave_status_history;
create policy "leave_history_select_authorized" on public.leave_status_history
  for select to authenticated
  using (public.can_access_leave_request(leave_id));

-- Private Storage policies for leave-evidence (path convention: <uploader_uid>/<filename>)
drop policy if exists "leave_evidence_insert_own" on storage.objects;
create policy "leave_evidence_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'leave-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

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
    )
  );

-- Ensure generic storage_authorized_select excludes leave-evidence
drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (
    bucket_id not in ('ticket-evidence', 'attendance-evidence', 'leave-evidence')
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_super_admin()
      or public.has_admin_permission('manage_users')
      or (
        public.try_cast_uuid((storage.foldername(name))[1]) is not null
        and (
          public.is_active_student_of_mentor(public.try_cast_uuid((storage.foldername(name))[1]))
          or public.is_active_student_of_teacher(public.try_cast_uuid((storage.foldername(name))[1]))
        )
      )
    )
  );

-- 5. Helper to calculate working days & hours from actual mentor schedule
create or replace function public.calculate_leave_metrics(
  p_student_id uuid,
  p_round_id uuid,
  p_start_date date,
  p_end_date date,
  p_duration_type public.leave_duration
)
returns table (
  leave_days numeric,
  leave_hours numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_start time := '08:30';
  v_end time := '17:30';
  v_break integer := 60;
  v_holidays integer[] := array[0, 6];
  v_total_min numeric;
  v_daily_hours numeric := 8.00;
  v_cur date;
  v_work_days integer := 0;
begin
  select msm.work_start_time, msm.work_end_time, msm.break_minutes, msm.holiday_days
    into v_start, v_end, v_break, v_holidays
    from public.mentor_student_matches msm
    where msm.student_id = p_student_id
      and msm.round_id = p_round_id
      and msm.status = 'accepted'::public.match_status
    order by msm.started_at desc
    limit 1;

  if v_start is not null and v_end is not null then
    v_total_min := extract(epoch from (v_end - v_start)) / 60.0;
    if v_total_min <= 0 then
      v_total_min := v_total_min + 1440;
    end if;
    v_daily_hours := round(greatest(1.0, (v_total_min - coalesce(v_break, 60)) / 60.0)::numeric, 2);
  end if;

  if p_duration_type <> 'full_day'::public.leave_duration then
    return query select 0.50::numeric, round((v_daily_hours / 2.0)::numeric, 2);
    return;
  end if;

  v_cur := p_start_date;
  while v_cur <= p_end_date loop
    if not (extract(dow from v_cur)::integer = any(coalesce(v_holidays, array[0, 6]))) then
      v_work_days := v_work_days + 1;
    end if;
    v_cur := v_cur + 1;
  end loop;

  if v_work_days = 0 then
    v_work_days := greatest(1, (p_end_date - p_start_date) + 1);
  end if;

  return query select v_work_days::numeric, round((v_work_days * v_daily_hours)::numeric, 2);
end;
$$;

-- 6. RPC: Submit Leave Request (strict validation + overlap guard + conflict check)
create or replace function public.submit_leave_request_secure(
  p_round_id uuid,
  p_leave_type text,
  p_duration_type text,
  p_start_date date,
  p_end_date date,
  p_reason text,
  p_contact_info text default null,
  p_evidence_path text default null,
  p_evidence_file_name text default null,
  p_evidence_mime_type text default null,
  p_evidence_file_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_student_name text;
  v_leave_type public.leave_type;
  v_duration public.leave_duration;
  v_effective_end date;
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_mentor_id uuid;
  v_teacher_id uuid;
  v_days numeric := 1.00;
  v_hours numeric := 8.00;
  v_has_conflict boolean := false;
  v_conflict_note text := null;
  v_leave_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนยื่นใบลา';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_student_name
    from public.profiles
    where id = auth.uid();

  if v_role <> 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเท่านั้นที่สามารถยื่นใบลาฝึกงานได้';
  end if;

  if p_round_id is null or not exists (
    select 1 from public.internship_rounds where id = p_round_id and is_closed = false
  ) then
    raise exception 'ไม่พบรอบการฝึกงานที่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ';
  end if;

  if p_leave_type is null or p_leave_type not in ('sick', 'personal', 'other') then
    raise exception 'ประเภทการลาไม่ถูกต้อง (รองรับเฉพาะ ลาป่วย ลากิจ และลาอื่น ๆ)';
  end if;
  v_leave_type := p_leave_type::public.leave_type;

  if p_duration_type is null or p_duration_type not in ('full_day', 'half_day_morning', 'half_day_afternoon') then
    raise exception 'รูปแบบช่วงเวลาการลาไม่ถูกต้อง';
  end if;
  v_duration := p_duration_type::public.leave_duration;

  if p_start_date is null then
    raise exception 'กรุณาเลือกวันที่เริ่มลา';
  end if;

  -- Enforce single date for half-day leaves
  if v_duration <> 'full_day'::public.leave_duration then
    v_effective_end := p_start_date;
  else
    v_effective_end := coalesce(p_end_date, p_start_date);
  end if;

  if v_effective_end < p_start_date then
    raise exception 'วันที่สิ้นสุดการลาต้องไม่ก่อนวันที่เริ่มลา';
  end if;

  if v_clean_reason is null then
    raise exception 'กรุณาระบุเหตุผลการลา';
  end if;

  -- Prevent overlapping duplicate leaves
  perform pg_advisory_xact_lock(hashtext('leave_req:' || auth.uid()::text));
  if exists (
    select 1 from public.leave_requests lr
    where lr.student_id = auth.uid()
      and lr.is_cancelled = false
      and lr.mentor_status in (
        'submitted'::public.review_status,
        'revision_requested'::public.review_status,
        'approved'::public.review_status
      )
      and daterange(lr.start_date, lr.end_date, '[]') && daterange(p_start_date, v_effective_end, '[]')
      and (
        lr.duration_type = 'full_day'::public.leave_duration
        or v_duration = 'full_day'::public.leave_duration
        or lr.duration_type = v_duration
      )
  ) then
    raise exception 'มีใบลาที่อยู่ในช่วงวันและเวลาทับซ้อนกันแล้ว กรุณาตรวจสอบประวัติการลา';
  end if;

  select mentor_id into v_mentor_id
    from public.mentor_student_matches
    where student_id = auth.uid() and round_id = p_round_id and status = 'accepted'::public.match_status
    order by started_at desc limit 1;

  select teacher_id into v_teacher_id
    from public.teacher_student_matches
    where student_id = auth.uid() and round_id = p_round_id and status = 'accepted'::public.match_status
    order by started_at desc limit 1;

  select m.leave_days, m.leave_hours
    into v_days, v_hours
    from public.calculate_leave_metrics(auth.uid(), p_round_id, p_start_date, v_effective_end, v_duration) m;

  -- Detect attendance conflict (full-day leave vs check-in on same date)
  if v_duration = 'full_day'::public.leave_duration and exists (
    select 1 from public.attendance_records ar
    where ar.student_id = auth.uid()
      and ar.work_date between p_start_date and v_effective_end
      and ar.check_in_at is not null
  ) then
    v_has_conflict := true;
    v_conflict_note := 'พบรายการลงเวลาฝึกงานทับซ้อนกับวันที่ยื่นลา กรุณาตรวจสอบ';
  end if;

  insert into public.leave_requests (
    student_id, mentor_id, teacher_id, round_id,
    leave_type, duration_type, start_date, end_date,
    reason, contact_info,
    evidence_path, evidence_file_name, evidence_mime_type, evidence_file_size,
    leave_days, leave_hours,
    mentor_status, teacher_acknowledged, is_cancelled,
    has_attendance_conflict, conflict_note
  ) values (
    auth.uid(), v_mentor_id, v_teacher_id, p_round_id,
    v_leave_type, v_duration, p_start_date, v_effective_end,
    v_clean_reason, nullif(trim(coalesce(p_contact_info, '')), ''),
    nullif(trim(coalesce(p_evidence_path, '')), ''),
    nullif(trim(coalesce(p_evidence_file_name, '')), ''),
    nullif(trim(coalesce(p_evidence_mime_type, '')), ''),
    p_evidence_file_size,
    v_days, v_hours,
    'submitted'::public.review_status, false, false,
    v_has_conflict, v_conflict_note
  ) returning id into v_leave_id;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (
    v_leave_id, auth.uid(), 'submitted', 'submitted',
    'นักศึกษายื่นใบลา (' || v_days || ' วัน / ' || v_hours || ' ชม.)' ||
    case when v_has_conflict then ' — พบข้อมูลลงเวลาซ้ำซ้อน' else '' end
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    auth.uid(), 'leave_submitted', 'leave_requests', v_leave_id,
    jsonb_build_object(
      'leave_type', v_leave_type::text,
      'duration_type', v_duration::text,
      'start_date', p_start_date,
      'end_date', v_effective_end,
      'leave_days', v_days,
      'leave_hours', v_hours,
      'has_conflict', v_has_conflict
    )
  );

  -- Notify Mentor
  if v_mentor_id is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_mentor_id,
      'มีใบลาฝึกงานใหม่รออนุมัติจาก ' || v_student_name,
      to_char(p_start_date, 'YYYY-MM-DD') ||
      case when v_effective_end <> p_start_date then ' ถึง ' || to_char(v_effective_end, 'YYYY-MM-DD') else '' end ||
      ' (' || v_days || ' วัน) — ' || left(v_clean_reason, 80),
      'leave',
      '/leave?leaveId=' || v_leave_id::text,
      'leave_submitted'
    );
  end if;

  -- Notify Teacher
  if v_teacher_id is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id,
      'แจ้งเตือนใบลาใหม่ของนักศึกษา ' || v_student_name,
      to_char(p_start_date, 'YYYY-MM-DD') ||
      case when v_effective_end <> p_start_date then ' ถึง ' || to_char(v_effective_end, 'YYYY-MM-DD') else '' end ||
      ' — รอพี่เลี้ยงพิจารณา',
      'leave',
      '/leave?leaveId=' || v_leave_id::text,
      'leave_submitted_teacher'
    );
  end if;

  return v_leave_id;
end;
$$;

-- 7. RPC: Student Edit/Resubmit OR Cancel pending leave
create or replace function public.update_or_cancel_leave_secure(
  p_leave_id uuid,
  p_action text, -- 'edit' | 'cancel'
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

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.student_id <> auth.uid() then
    raise exception 'เฉพาะนักศึกษาเจ้าของใบลาเท่านั้นที่แก้ไขหรือยกเลิกใบลาได้';
  end if;
  if v_lr.is_cancelled = true then
    raise exception 'ใบลานี้ถูกยกเลิกไปแล้ว';
  end if;
  if v_lr.mentor_status = 'approved'::public.review_status then
    raise exception 'ไม่สามารถแก้ไขหรือยกเลิกใบลาที่ได้รับอนุมัติแล้วได้ กรุณาติดต่อพี่เลี้ยงหรือผู้ดูแลระบบ';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_student_name from public.profiles where id = auth.uid();

  if p_action = 'cancel' then
    update public.leave_requests
    set is_cancelled = true, cancelled_at = now()
    where id = p_leave_id;

    insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
    values (p_leave_id, auth.uid(), 'cancelled', v_lr.mentor_status::text, 'cancelled', coalesce(nullif(trim(coalesce(p_note, '')), ''), 'นักศึกษายกเลิกใบลา'));

    insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), 'leave_cancelled', 'leave_requests', p_leave_id, jsonb_build_object('status', v_lr.mentor_status::text), jsonb_build_object('is_cancelled', true));

    if v_lr.mentor_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (v_lr.mentor_id, 'นักศึกษา ' || v_student_name || ' ยกเลิกใบลาแล้ว', coalesce(nullif(trim(coalesce(p_note, '')), ''), 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_cancelled');
    end if;
    if v_lr.teacher_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (v_lr.teacher_id, 'นักศึกษา ' || v_student_name || ' ยกเลิกใบลาแล้ว', 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD'), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_cancelled');
    end if;
  elsif p_action = 'edit' then
    if nullif(trim(coalesce(p_reason, '')), '') is null then
      raise exception 'กรุณาระบุเหตุผลการลา';
    end if;

    update public.leave_requests
    set
      reason = trim(p_reason),
      contact_info = nullif(trim(coalesce(p_contact_info, '')), ''),
      mentor_status = 'submitted'::public.review_status
    where id = p_leave_id;

    insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
    values (p_leave_id, auth.uid(), 'updated', v_lr.mentor_status::text, 'submitted', coalesce(nullif(trim(coalesce(p_note, '')), ''), 'นักศึกษาอัปเดตข้อมูลใบลาและส่งพิจารณาใหม่'));

    if v_lr.mentor_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (v_lr.mentor_id, 'นักศึกษา ' || v_student_name || ' อัปเดตข้อมูลใบลาแล้ว', left(trim(p_reason), 80), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_updated');
    end if;
  else
    raise exception 'การดำเนินการไม่ถูกต้อง';
  end if;
end;
$$;

-- 8. RPC: Mentor Review Leave (approve / reject / revision_requested) — STRICT RBAC
create or replace function public.mentor_review_leave_secure(
  p_leave_id uuid,
  p_status text, -- 'approved' | 'rejected' | 'revision_requested'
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
  v_new_status public.review_status;
  v_actor_name text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_title_status text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected', 'revision_requested') then
    raise exception 'สถานะการพิจารณาไม่ถูกต้อง';
  end if;
  v_new_status := p_status::public.review_status;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.is_cancelled = true then
    raise exception 'ใบลานี้ถูกยกเลิกไปแล้ว ไม่สามารถพิจารณาได้';
  end if;
  if v_lr.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือปฏิเสธใบลาของตนเองได้';
  end if;
  if not (v_lr.mentor_id = auth.uid() or public.is_active_student_of_mentor(v_lr.student_id)) then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถพิจารณาใบลาได้';
  end if;
  if v_new_status in ('rejected'::public.review_status, 'revision_requested'::public.review_status) and v_clean_note is null then
    raise exception 'กรุณาระบุข้อความหรือเหตุผลประกอบการพิจารณา';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_actor_name from public.profiles where id = auth.uid();

  update public.leave_requests
  set
    mentor_id = coalesce(mentor_id, auth.uid()),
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
  values (p_leave_id, auth.uid(), v_new_status::text, v_lr.mentor_status::text, v_new_status::text, coalesce(v_clean_note, v_title_status));

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'leave_' || v_new_status::text, 'leave_requests', p_leave_id,
    jsonb_build_object('mentor_status', v_lr.mentor_status::text),
    jsonb_build_object('mentor_status', v_new_status::text, 'mentor_note', v_clean_note)
  );

  -- Notify student
  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_lr.student_id,
    'พี่เลี้ยง' || v_title_status,
    coalesce(v_clean_note, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
    'leave',
    '/leave?leaveId=' || p_leave_id::text,
    'leave_' || v_new_status::text
  );

  -- Notify teacher of decision
  if v_lr.teacher_id is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.teacher_id,
      'ผลการพิจารณาใบลา: พี่เลี้ยง' || v_title_status,
      coalesce(v_actor_name, 'พี่เลี้ยง') || ' พิจารณาใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD'),
      'leave',
      '/leave?leaveId=' || p_leave_id::text,
      'leave_' || v_new_status::text || '_teacher'
    );
  end if;
end;
$$;

-- 9. RPC: Teacher Acknowledge Leave (NEVER alters mentor_status!)
create or replace function public.teacher_acknowledge_leave_secure(
  p_leave_id uuid,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_clean_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_teacher_name text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if not (v_lr.teacher_id = auth.uid() or public.is_active_student_of_teacher(v_lr.student_id)) then
    raise exception 'เฉพาะครูนิเทศที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถกดรับทราบใบลาได้';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_teacher_name from public.profiles where id = auth.uid();

  update public.leave_requests
  set
    teacher_id = coalesce(teacher_id, auth.uid()),
    teacher_acknowledged = true,
    teacher_acknowledged_at = coalesce(teacher_acknowledged_at, now()),
    teacher_comment = coalesce(v_clean_comment, teacher_comment)
  where id = p_leave_id;

  if v_clean_comment is not null then
    insert into public.leave_messages (leave_id, sender_id, sender_role, body)
    values (p_leave_id, auth.uid(), 'teacher', v_clean_comment);
  end if;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (p_leave_id, auth.uid(), 'teacher_acknowledged', v_lr.mentor_status::text, coalesce(v_clean_comment, 'ครูนิเทศรับทราบใบลาเรียบร้อยแล้ว'));

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_lr.student_id,
    'ครูนิเทศ ' || coalesce(v_teacher_name, '') || ' รับทราบใบลาแล้ว',
    coalesce(v_clean_comment, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
    'leave',
    '/leave?leaveId=' || p_leave_id::text,
    'leave_teacher_acknowledged'
  );
end;
$$;

-- 10. RPC: Add Message / Evidence Reply inside Leave Thread
create or replace function public.add_leave_message_secure(
  p_leave_id uuid,
  p_body text,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_role public.user_role;
  v_sender_name text;
  v_clean_body text := trim(coalesce(p_body, ''));
  v_msg_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งข้อความ';
  end if;
  if not public.can_access_leave_request(p_leave_id) then
    raise exception 'คุณไม่มีสิทธิ์ส่งข้อความในใบลานี้';
  end if;
  if v_clean_body = '' and nullif(trim(coalesce(p_attachment_path, '')), '') is null then
    raise exception 'กรุณาพิมพ์ข้อความหรือแนบไฟล์หลักฐาน';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id;
  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_sender_name
    from public.profiles
    where id = auth.uid();

  insert into public.leave_messages (
    leave_id, sender_id, sender_role, body,
    attachment_path, attachment_name, attachment_mime, attachment_size
  ) values (
    p_leave_id, auth.uid(), v_role::text, v_clean_body,
    nullif(trim(coalesce(p_attachment_path, '')), ''),
    nullif(trim(coalesce(p_attachment_name, '')), ''),
    nullif(trim(coalesce(p_attachment_mime, '')), ''),
    p_attachment_size
  ) returning id into v_msg_id;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (
    p_leave_id, auth.uid(), 'reply', v_lr.mentor_status::text,
    case when v_clean_body <> '' then left(v_clean_body, 120) else 'แนบไฟล์หลักฐานเพิ่มเติม' end
  );

  -- Notify other participants (never duplicate sender)
  if v_lr.student_id <> auth.uid() then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_lr.student_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, coalesce(nullif(v_clean_body, ''), 'แนบไฟล์หลักฐานเพิ่มเติม'), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_reply');
  end if;
  if v_lr.mentor_id is not null and v_lr.mentor_id <> auth.uid() then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_lr.mentor_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, coalesce(nullif(v_clean_body, ''), 'แนบไฟล์หลักฐานเพิ่มเติม'), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_reply');
  end if;
  if v_lr.teacher_id is not null and v_lr.teacher_id <> auth.uid() then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_lr.teacher_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, coalesce(nullif(v_clean_body, ''), 'แนบไฟล์หลักฐานเพิ่มเติม'), 'leave', '/leave?leaveId=' || p_leave_id::text, 'leave_reply');
  end if;

  return v_msg_id;
end;
$$;

-- 11. Realtime publication
do $$
declare tbl text;
begin
  foreach tbl in array array['leave_requests', 'leave_messages', 'leave_status_history'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

-- 12. Strict EXECUTE grants (AUTHENTICATED ONLY, NO ANON/PUBLIC)
revoke all on function public.can_access_leave_request(uuid) from public, anon;
revoke all on function public.calculate_leave_metrics(uuid, uuid, date, date, public.leave_duration) from public, anon;
revoke all on function public.submit_leave_request_secure(uuid, text, text, date, date, text, text, text, text, text, integer) from public, anon;
revoke all on function public.update_or_cancel_leave_secure(uuid, text, text, text, text) from public, anon;
revoke all on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) from public, anon;
revoke all on function public.teacher_acknowledge_leave_secure(uuid, text) from public, anon;
revoke all on function public.add_leave_message_secure(uuid, text, text, text, text, integer) from public, anon;

grant execute on function public.can_access_leave_request(uuid) to authenticated;
grant execute on function public.calculate_leave_metrics(uuid, uuid, date, date, public.leave_duration) to authenticated;
grant execute on function public.submit_leave_request_secure(uuid, text, text, date, date, text, text, text, text, text, integer) to authenticated;
grant execute on function public.update_or_cancel_leave_secure(uuid, text, text, text, text) to authenticated;
grant execute on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) to authenticated;
grant execute on function public.teacher_acknowledge_leave_secure(uuid, text) to authenticated;
grant execute on function public.add_leave_message_secure(uuid, text, text, text, text, integer) to authenticated;

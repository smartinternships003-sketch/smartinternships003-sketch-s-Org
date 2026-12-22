-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0014: Smart Attendance, Unlimited-Distance Offsite Requests,
--                 Pre-Assigned Offsite Missions, Smart Break/Minute Hours,
--                 Company Schedule & Special Holidays, Messages & Timeline
-- Non-destructive & idempotent:
--   - Preserves ALL existing rows & constraints (unique(student_id, work_date),
--     net_hours 0..24, leave_requests_check, chk_correction_within_3_days).
--   - Keeps RLS ENABLED on every table.
--   - All SECURITY DEFINER RPCs pin search_path = public and grant execute
--     to authenticated ONLY.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PRIVATE STORAGE `attendance-evidence` (Allow images + PDF, 10 MB max)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attendance-evidence',
  'attendance-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- ----------------------------------------------------------------------------
-- 2. SCHEDULE ENHANCEMENTS & SPECIAL HOLIDAYS / WORKING DAYS
-- ----------------------------------------------------------------------------
alter table public.mentor_student_matches
  add column if not exists break_start_time time not null default '12:00:00',
  add column if not exists break_end_time time not null default '13:00:00',
  add column if not exists schedule_configured boolean not null default false,
  add column if not exists late_grace_minutes integer not null default 15
    check (late_grace_minutes between 0 and 120);

create table if not exists public.company_special_days (
  id uuid primary key default gen_random_uuid(),
  company_branch_id uuid not null references public.company_branches(id) on delete cascade,
  mentor_match_id uuid references public.mentor_student_matches(id) on delete cascade,
  day_date date not null,
  day_type text not null check (day_type in ('holiday', 'working')),
  title text not null,
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_company_special_days_branch_date
  on public.company_special_days (company_branch_id, day_date);

alter table public.company_special_days enable row level security;

drop policy if exists "special_days_select_authenticated" on public.company_special_days;
create policy "special_days_select_authenticated" on public.company_special_days
  for select to authenticated
  using (true);

-- ----------------------------------------------------------------------------
-- 3. PRE-ASSIGNED OFFSITE MISSIONS
-- ----------------------------------------------------------------------------
create table if not exists public.offsite_missions (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  company_branch_id uuid not null references public.company_branches(id) on delete cascade,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  title text not null,
  description text default '',
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  work_start_time time not null default '08:30:00',
  work_end_time time not null default '16:30:00',
  break_minutes integer not null default 60 check (break_minutes between 0 and 180),
  break_start_time time not null default '12:00:00',
  break_end_time time not null default '13:00:00',
  location_name text not null,
  province text not null default '',
  latitude double precision,
  longitude double precision,
  geofence_radius_m integer not null default 200 check (geofence_radius_m between 30 and 50000),
  responsible_person text default '',
  doc_path text,
  doc_name text,
  doc_mime text,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.offsite_mission_students (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.offsite_missions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (mission_id, student_id)
);

create index if not exists idx_offsite_missions_dates
  on public.offsite_missions (start_date, end_date, status);
create index if not exists idx_offsite_mission_students_student
  on public.offsite_mission_students (student_id);

alter table public.offsite_missions enable row level security;
alter table public.offsite_mission_students enable row level security;

drop policy if exists "offsite_missions_select_authorized" on public.offsite_missions;
create policy "offsite_missions_select_authorized" on public.offsite_missions
  for select to authenticated
  using (
    mentor_id = auth.uid()
    or public.is_verified_admin()
    or exists (
      select 1 from public.offsite_mission_students oms
      where oms.mission_id = id
        and (
          oms.student_id = auth.uid()
          or public.has_active_teacher_match(oms.student_id)
          or public.has_active_mentor_match(oms.student_id)
        )
    )
  );

drop policy if exists "offsite_mission_students_select_authorized" on public.offsite_mission_students;
create policy "offsite_mission_students_select_authorized" on public.offsite_mission_students
  for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_verified_admin()
    or public.has_active_mentor_match(student_id)
    or public.has_active_teacher_match(student_id)
    or exists (
      select 1 from public.offsite_missions om
      where om.id = mission_id and om.mentor_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. EXTEND `attendance_records` NON-DESTRUCTIVELY
-- ----------------------------------------------------------------------------
alter table public.attendance_records
  add column if not exists work_mode text not null default 'onsite',
  add column if not exists work_mode_detail text,
  add column if not exists location_name text,
  add column if not exists province text,
  add column if not exists task_detail text,
  add column if not exists gps_unavailable boolean not null default false,
  add column if not exists gps_unavailable_reason text,
  add column if not exists actual_minutes integer not null default 0,
  add column if not exists break_minutes_applied integer not null default 0,
  add column if not exists net_minutes integer not null default 0,
  add column if not exists scheduled_minutes integer not null default 420,
  add column if not exists approved_minutes integer not null default 0,
  add column if not exists pending_minutes integer not null default 0,
  add column if not exists overtime_minutes integer not null default 0,
  add column if not exists is_outside_schedule boolean not null default false,
  add column if not exists is_checkout_offsite boolean not null default false,
  add column if not exists checkout_work_mode text,
  add column if not exists checkout_work_mode_detail text,
  add column if not exists checkout_location_name text,
  add column if not exists checkout_province text,
  add column if not exists checkout_task_detail text,
  add column if not exists checkout_offsite_reason text,
  add column if not exists checkout_proof_path text,
  add column if not exists checkout_proof_name text,
  add column if not exists checkout_proof_mime text,
  add column if not exists checkout_gps_unavailable boolean not null default false,
  add column if not exists checkout_gps_unavailable_reason text,
  add column if not exists checkout_distance_m numeric(10,2),
  add column if not exists checkout_approval_status text,
  add column if not exists offsite_mission_id uuid references public.offsite_missions(id) on delete set null,
  add column if not exists proof_name text,
  add column if not exists proof_mime text,
  add column if not exists proof_size integer,
  add column if not exists teacher_acknowledged boolean not null default false,
  add column if not exists teacher_acknowledged_at timestamptz,
  add column if not exists teacher_comment text,
  add column if not exists scheduled_start_time time,
  add column if not exists scheduled_end_time time,
  add column if not exists break_start_time time,
  add column if not exists break_end_time time;

-- Widen check_in_distance_m from numeric(8,2) to numeric(12,2) so upcountry trips > 999 km never overflow
do $$
begin
  alter table public.attendance_records
    alter column check_in_distance_m type numeric(12,2);
exception when others then null;
end $$;

-- Safely widen approval_status CHECK to also include 'revision_requested'
do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
    from pg_constraint
    where conrelid = 'public.attendance_records'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%approval_status%'
      and pg_get_constraintdef(oid) not like '%checkout_approval_status%'
  loop
    execute format('alter table public.attendance_records drop constraint %I', v_conname);
  end loop;
  alter table public.attendance_records
    add constraint attendance_records_approval_status_check
    check (approval_status in ('approved', 'pending', 'rejected', 'revision_requested'));
exception when others then null;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.attendance_records'::regclass
      and conname = 'attendance_records_work_mode_check'
  ) then
    alter table public.attendance_records
      add constraint attendance_records_work_mode_check
      check (work_mode in ('onsite', 'offsite', 'upcountry', 'wfh', 'other_branch', 'training', 'assigned_task', 'other'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.attendance_records'::regclass
      and conname = 'attendance_records_checkout_approval_check'
  ) then
    alter table public.attendance_records
      add constraint attendance_records_checkout_approval_check
      check (checkout_approval_status is null or checkout_approval_status in ('approved', 'pending', 'rejected', 'revision_requested'));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. ATTENDANCE MESSAGES & AUDIT HISTORY
-- ----------------------------------------------------------------------------
create table if not exists public.attendance_messages (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance_records(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_role text not null,
  body text not null default '',
  attachment_path text,
  attachment_name text,
  attachment_mime text,
  created_at timestamptz not null default now()
);

create index if not exists idx_attendance_messages_att_time
  on public.attendance_messages (attendance_id, created_at asc);

create table if not exists public.attendance_history (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance_records(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  note text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_attendance_history_att_time
  on public.attendance_history (attendance_id, created_at asc);

alter table public.attendance_messages enable row level security;
alter table public.attendance_history enable row level security;

create or replace function public.can_access_attendance_record(p_attendance_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.attendance_records ar
    where ar.id = p_attendance_id
      and (
        ar.student_id = auth.uid()
        or public.is_verified_admin()
        or public.has_active_mentor_match(ar.student_id)
        or public.has_active_teacher_match(ar.student_id)
      )
  );
$$;

drop policy if exists "attendance_messages_select_authorized" on public.attendance_messages;
create policy "attendance_messages_select_authorized" on public.attendance_messages
  for select to authenticated
  using (public.can_access_attendance_record(attendance_id));

drop policy if exists "attendance_history_select_authorized" on public.attendance_history;
create policy "attendance_history_select_authorized" on public.attendance_history
  for select to authenticated
  using (public.can_access_attendance_record(attendance_id));

-- Allow authorized participants to view mission documents & mentor/student reply attachments in attendance-evidence
drop policy if exists "attendance_evidence_select" on storage.objects;
create policy "attendance_evidence_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attendance-evidence'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_admin()
      or public.has_admin_permission('manage_students')
      or (
        public.try_cast_uuid((storage.foldername(name))[1]) is not null
        and (
          public.has_active_mentor_match(public.try_cast_uuid((storage.foldername(name))[1]))
          or public.has_active_teacher_match(public.try_cast_uuid((storage.foldername(name))[1]))
        )
      )
      or exists (
        select 1 from public.attendance_messages am
        where am.attachment_path = name
          and public.can_access_attendance_record(am.attendance_id)
      )
      or exists (
        select 1 from public.offsite_missions om
        where om.doc_path = name
          and (
            om.mentor_id = auth.uid()
            or exists (
              select 1 from public.offsite_mission_students oms
              where oms.mission_id = om.id
                and (
                  oms.student_id = auth.uid()
                  or public.has_active_teacher_match(oms.student_id)
                  or public.has_active_mentor_match(oms.student_id)
                )
            )
          )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 6. SMART MINUTES & BREAK OVERLAP CALCULATION (Fixes 21-min -> 0 hr bug!)
-- ----------------------------------------------------------------------------
create or replace function public.calculate_attendance_breakdown(
  p_check_in timestamptz,
  p_check_out timestamptz,
  p_break_minutes integer default 60,
  p_break_start time default '12:00:00',
  p_break_end time default '13:00:00',
  p_sched_start time default '08:30:00',
  p_sched_end time default '16:30:00'
)
returns table (
  actual_minutes integer,
  break_applied integer,
  net_minutes integer,
  net_hours numeric,
  scheduled_minutes integer,
  overtime_minutes integer
)
language plpgsql
immutable
as $$
declare
  v_in_bkk timestamp;
  v_out_bkk timestamp;
  v_raw_min integer := 0;
  v_sched_raw integer := 480;
  v_sched_net integer := 420;
  v_brk_start_ts timestamp;
  v_brk_end_ts timestamp;
  v_day date;
  v_overlap_sec numeric := 0;
  v_brk_applied integer := 0;
  v_net_min integer := 0;
  v_max_brk integer := greatest(0, coalesce(p_break_minutes, 60));
  v_bstart time := coalesce(p_break_start, '12:00:00'::time);
  v_bend time := coalesce(p_break_end, '13:00:00'::time);
  v_sstart time := coalesce(p_sched_start, '08:30:00'::time);
  v_send time := coalesce(p_sched_end, '16:30:00'::time);
begin
  -- Scheduled minutes (handles overnight shifts)
  v_sched_raw := round(extract(epoch from (v_send - v_sstart)) / 60.0)::integer;
  if v_sched_raw <= 0 then
    v_sched_raw := v_sched_raw + 1440;
  end if;
  v_sched_net := greatest(60, v_sched_raw - v_max_brk);

  if p_check_in is null or p_check_out is null then
    return query select 0, 0, 0, 0.00::numeric, v_sched_net, 0;
    return;
  end if;

  v_raw_min := greatest(0, round(extract(epoch from (p_check_out - p_check_in)) / 60.0)::integer);
  if v_raw_min = 0 then
    return query select 0, 0, 0, 0.00::numeric, v_sched_net, 0;
    return;
  end if;

  -- Only deduct break minutes that actually overlap the scheduled break window!
  if v_max_brk > 0 and v_raw_min > 0 then
    v_in_bkk := p_check_in at time zone 'Asia/Bangkok';
    v_out_bkk := p_check_out at time zone 'Asia/Bangkok';

    -- Guard against corrupt reverse timestamps in legacy rows
    if v_out_bkk > v_in_bkk then
      v_day := v_in_bkk::date - 1;
      while v_day <= v_out_bkk::date loop
        v_brk_start_ts := v_day + v_bstart;
        v_brk_end_ts := case when v_bend > v_bstart then v_day + v_bend else (v_day + 1) + v_bend end;
        if least(v_out_bkk, v_brk_end_ts) > greatest(v_in_bkk, v_brk_start_ts) then
          v_overlap_sec := v_overlap_sec + extract(epoch from (least(v_out_bkk, v_brk_end_ts) - greatest(v_in_bkk, v_brk_start_ts)));
        end if;
        v_day := v_day + 1;
      end loop;
    end if;

    v_brk_applied := least(v_max_brk, round(v_overlap_sec / 60.0)::integer);
    -- Never let break deduction erase the entire short shift
    if v_brk_applied >= v_raw_min then
      v_brk_applied := 0;
    end if;
  end if;

  v_net_min := greatest(0, v_raw_min - v_brk_applied);

  return query select
    v_raw_min,
    v_brk_applied,
    v_net_min,
    least(24.00::numeric, round((v_net_min / 60.0)::numeric, 2)),
    v_sched_net,
    greatest(0, v_net_min - v_sched_net);
end;
$$;

-- Keep legacy helper signature synchronized with smart calculation!
create or replace function public.calculate_net_attendance_hours(
  p_check_in timestamptz,
  p_check_out timestamptz,
  p_break_minutes integer default 60
)
returns numeric
language sql
immutable
as $$
  select net_hours from public.calculate_attendance_breakdown(
    p_check_in, p_check_out, p_break_minutes, '12:00:00'::time, '13:00:00'::time, '08:30:00'::time, '16:30:00'::time
  );
$$;

create or replace function public.trg_set_attendance_net_hours()
returns trigger
language plpgsql
as $$
declare
  v_b record;
  v_is_pending boolean;
  v_is_rejected boolean;
begin
  select * into v_b from public.calculate_attendance_breakdown(
    new.check_in_at,
    new.check_out_at,
    coalesce(new.break_minutes, 60),
    coalesce(new.break_start_time, '12:00:00'::time),
    coalesce(new.break_end_time, '13:00:00'::time),
    coalesce(new.scheduled_start_time, '08:30:00'::time),
    coalesce(new.scheduled_end_time, '16:30:00'::time)
  );

  new.actual_minutes := coalesce(v_b.actual_minutes, 0);
  new.break_minutes_applied := coalesce(v_b.break_applied, 0);
  new.net_minutes := coalesce(v_b.net_minutes, 0);
  new.net_hours := coalesce(v_b.net_hours, 0.00);
  new.scheduled_minutes := coalesce(v_b.scheduled_minutes, 420);
  new.overtime_minutes := coalesce(v_b.overtime_minutes, 0);

  v_is_rejected := (new.approval_status = 'rejected' or coalesce(new.checkout_approval_status, 'approved') = 'rejected');
  v_is_pending := (
    new.approval_status in ('pending', 'revision_requested')
    or coalesce(new.checkout_approval_status, 'approved') in ('pending', 'revision_requested')
  );

  if v_is_rejected then
    new.approved_minutes := 0;
    new.pending_minutes := 0;
  elsif v_is_pending then
    new.approved_minutes := 0;
    new.pending_minutes := new.net_minutes;
  else
    new.approved_minutes := new.net_minutes;
    new.pending_minutes := 0;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_attendance_net_hours on public.attendance_records;
create trigger trg_attendance_net_hours
  before insert or update of
    check_in_at, check_out_at, break_minutes,
    break_start_time, break_end_time,
    scheduled_start_time, scheduled_end_time,
    approval_status, checkout_approval_status
  on public.attendance_records
  for each row execute function public.trg_set_attendance_net_hours();

-- Backfill existing records so past rows (like 20:42 -> 21:03 = 21 mins!) recalculate cleanly
update public.attendance_records
set break_minutes = coalesce(break_minutes, 60)
where check_in_at is not null and check_out_at is not null;

-- ----------------------------------------------------------------------------
-- 7. RPC: CONFIGURE MENTOR SCHEDULE V2 (Sets schedule_configured = true)
-- ----------------------------------------------------------------------------
create or replace function public.configure_mentor_schedule_v2(
  p_match_id uuid,
  p_shift_type text,
  p_work_start_time time,
  p_work_end_time time,
  p_break_minutes integer,
  p_break_start_time time,
  p_break_end_time time,
  p_holiday_days integer[],
  p_late_grace_minutes integer default 15
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.mentor_student_matches%rowtype;
  v_clean_holidays integer[] := '{}'::integer[];
  v_d integer;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select * into v_match from public.mentor_student_matches where id = p_match_id for update;
  if not found then
    raise exception 'ไม่พบข้อมูลการจับคู่นักศึกษา';
  end if;

  if v_match.mentor_id <> auth.uid() and not public.is_verified_admin() then
    raise exception 'เฉพาะพี่เลี้ยงผู้ดูแลหรือผู้ดูแลระบบเท่านั้นที่กำหนดตารางงานได้';
  end if;

  if p_holiday_days is not null then
    foreach v_d in array p_holiday_days loop
      if v_d between 0 and 6 and not (v_d = any(v_clean_holidays)) then
        v_clean_holidays := array_append(v_clean_holidays, v_d);
      end if;
    end loop;
  end if;

  update public.mentor_student_matches
  set
    shift_type = coalesce(nullif(p_shift_type, ''), 'normal')::public.shift_type,
    work_start_time = coalesce(p_work_start_time, '08:30:00'::time),
    work_end_time = coalesce(p_work_end_time, '16:30:00'::time),
    break_minutes = least(180, greatest(0, coalesce(p_break_minutes, 60))),
    break_start_time = coalesce(p_break_start_time, '12:00:00'::time),
    break_end_time = coalesce(p_break_end_time, '13:00:00'::time),
    holiday_days = v_clean_holidays,
    late_grace_minutes = least(120, greatest(0, coalesce(p_late_grace_minutes, 15))),
    schedule_configured = true
  where id = p_match_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_match.student_id,
    'อัปเดตตารางเวลาฝึกงานแล้ว',
    'เวลาทำงาน ' || to_char(coalesce(p_work_start_time, '08:30:00'::time), 'HH24:MI') || '–' ||
      to_char(coalesce(p_work_end_time, '16:30:00'::time), 'HH24:MI') || ' น. (พัก ' ||
      least(180, greatest(0, coalesce(p_break_minutes, 60)))::text || ' นาที)',
    'attendance',
    '/attendance',
    'schedule_updated'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: SPECIAL HOLIDAYS / WORKING DAYS
-- ----------------------------------------------------------------------------
create or replace function public.upsert_company_special_day_secure(
  p_company_branch_id uuid,
  p_day_date date,
  p_day_type text,
  p_title text,
  p_note text default null,
  p_mentor_match_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_is_allowed boolean := false;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if p_day_type not in ('holiday', 'working') then
    raise exception 'ประเภทวันพิเศษไม่ถูกต้อง';
  end if;
  if nullif(trim(coalesce(p_title, '')), '') is null then
    raise exception 'กรุณาระบุชื่อวันหยุดหรือวันทำงานพิเศษ';
  end if;

  v_is_allowed := public.is_verified_admin() or exists (
    select 1 from public.mentor_student_matches m
    where m.company_branch_id = p_company_branch_id
      and m.mentor_id = auth.uid()
      and m.status = 'accepted'::public.match_status
  );

  if not v_is_allowed then
    raise exception 'คุณไม่มีสิทธิ์กำหนดวันหยุดพิเศษของสถานประกอบการนี้';
  end if;

  insert into public.company_special_days (
    company_branch_id, mentor_match_id, day_date, day_type, title, note, created_by
  ) values (
    p_company_branch_id, p_mentor_match_id, p_day_date, p_day_type, trim(p_title),
    nullif(trim(coalesce(p_note, '')), ''), auth.uid()
  ) returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.delete_company_special_day_secure(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.company_special_days%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  select * into v_row from public.company_special_days where id = p_id;
  if not found then
    raise exception 'ไม่พบรายการวันพิเศษ';
  end if;
  if v_row.created_by <> auth.uid() and not public.is_verified_admin() then
    raise exception 'คุณไม่มีสิทธิ์ลบรายการนี้';
  end if;
  delete from public.company_special_days where id = p_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: PRE-ASSIGNED OFFSITE MISSIONS
-- ----------------------------------------------------------------------------
create or replace function public.create_offsite_mission_secure(
  p_title text,
  p_description text,
  p_student_ids uuid[],
  p_start_date date,
  p_end_date date,
  p_work_start_time time,
  p_work_end_time time,
  p_break_minutes integer,
  p_location_name text,
  p_province text,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_geofence_radius_m integer default 200,
  p_responsible_person text default null,
  p_doc_path text default null,
  p_doc_name text default null,
  p_doc_mime text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_mission_id uuid;
  v_sid uuid;
  v_match public.mentor_student_matches%rowtype;
  v_first_branch uuid;
  v_first_round uuid;
  v_t_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select role::text into v_role from public.profiles where id = auth.uid();
  if v_role <> 'mentor' and not public.is_verified_admin() then
    raise exception 'เฉพาะพี่เลี้ยงสถานประกอบการหรือผู้ดูแลระบบเท่านั้นที่มอบหมายภารกิจได้';
  end if;

  if nullif(trim(coalesce(p_title, '')), '') is null then
    raise exception 'กรุณาระบุชื่อภารกิจ';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'วันที่สิ้นสุดภารกิจต้องไม่ก่อนวันที่เริ่มต้น';
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    raise exception 'กรุณาเลือกนักศึกษาอย่างน้อย 1 คน';
  end if;

  select m.company_branch_id, m.round_id into v_first_branch, v_first_round
  from public.mentor_student_matches m
  where m.student_id = p_student_ids[1]
    and (m.mentor_id = auth.uid() or public.is_verified_admin())
    and m.status = 'accepted'::public.match_status
  order by m.started_at desc
  limit 1;

  if v_first_branch is null then
    raise exception 'ไม่พบการจับคู่นักศึกษาในความดูแลของคุณ';
  end if;

  insert into public.offsite_missions (
    mentor_id, company_branch_id, round_id, title, description,
    start_date, end_date, work_start_time, work_end_time, break_minutes,
    location_name, province, latitude, longitude, geofence_radius_m,
    responsible_person, doc_path, doc_name, doc_mime, status
  ) values (
    auth.uid(), v_first_branch, v_first_round, trim(p_title), coalesce(trim(p_description), ''),
    p_start_date, p_end_date,
    coalesce(p_work_start_time, '08:30:00'::time),
    coalesce(p_work_end_time, '16:30:00'::time),
    least(180, greatest(0, coalesce(p_break_minutes, 60))),
    coalesce(nullif(trim(p_location_name), ''), 'สถานที่ปฏิบัติงานนอกสถานที่'),
    coalesce(trim(p_province), ''),
    p_latitude, p_longitude,
    least(50000, greatest(30, coalesce(p_geofence_radius_m, 200))),
    coalesce(trim(p_responsible_person), ''),
    nullif(trim(coalesce(p_doc_path, '')), ''),
    nullif(trim(coalesce(p_doc_name, '')), ''),
    nullif(trim(coalesce(p_doc_mime, '')), ''),
    'active'
  ) returning id into v_mission_id;

  foreach v_sid in array p_student_ids loop
    select * into v_match
    from public.mentor_student_matches
    where student_id = v_sid
      and (mentor_id = auth.uid() or public.is_verified_admin())
      and status = 'accepted'::public.match_status
    limit 1;
    if found then
      insert into public.offsite_mission_students (mission_id, student_id)
      values (v_mission_id, v_sid)
      on conflict (mission_id, student_id) do nothing;

      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (
        v_sid,
        'ได้รับมอบหมายภารกิจนอกสถานที่: ' || left(trim(p_title), 80),
        coalesce(trim(p_location_name), '') || ' (' || p_start_date::text || ' ถึง ' || p_end_date::text || ')',
        'attendance',
        '/attendance?missionId=' || v_mission_id::text,
        'offsite_mission_assigned'
      );

      select teacher_id into v_t_id
      from public.teacher_student_matches
      where student_id = v_sid and status = 'accepted'::public.match_status
      limit 1;
      if v_t_id is not null then
        insert into public.notifications (user_id, title, body, category, link_path, event_type)
        values (
          v_t_id,
          'นักศึกษาได้รับภารกิจนอกสถานที่: ' || left(trim(p_title), 60),
          coalesce(trim(p_location_name), '') || ' ' || coalesce(trim(p_province), ''),
          'attendance',
          '/attendance?missionId=' || v_mission_id::text,
          'offsite_mission_assigned'
        );
      end if;
    end if;
  end loop;

  return v_mission_id;
end;
$$;

create or replace function public.cancel_offsite_mission_secure(p_mission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m public.offsite_missions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  select * into v_m from public.offsite_missions where id = p_mission_id for update;
  if not found then
    raise exception 'ไม่พบภารกิจที่ระบุ';
  end if;
  if v_m.mentor_id <> auth.uid() and not public.is_verified_admin() then
    raise exception 'คุณไม่มีสิทธิ์ยกเลิกภารกิจนี้';
  end if;
  update public.offsite_missions set status = 'cancelled', updated_at = now() where id = p_mission_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC: CHECK-IN V2 (Unlimited offsite distance, 8 work modes, missions, no-GPS)
-- ----------------------------------------------------------------------------
create or replace function public.record_attendance_check_in_v2(
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null,
  p_work_mode text default 'onsite',
  p_work_mode_detail text default null,
  p_location_name text default null,
  p_province text default null,
  p_task_detail text default null,
  p_offsite_reason text default null,
  p_proof_path text default null,
  p_proof_name text default null,
  p_proof_mime text default null,
  p_proof_size integer default null,
  p_gps_unavailable boolean default false,
  p_gps_unavailable_reason text default null,
  p_offsite_mission_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_now_bkk timestamp := v_now at time zone 'Asia/Bangkok';
  v_today date := v_now_bkk::date;
  v_match public.mentor_student_matches%rowtype;
  v_branch public.company_branches%rowtype;
  v_mission public.offsite_missions%rowtype;
  v_company_name text;
  v_target_lat double precision;
  v_target_lng double precision;
  v_radius integer;
  v_has_target_pin boolean := false;
  v_distance_m numeric(10,2) := null;
  v_within boolean := null;
  v_warning text := null;
  v_is_offsite boolean := false;
  v_status public.attendance_status := 'present'::public.attendance_status;
  v_approval text := 'approved';
  v_sched_start time;
  v_sched_end time;
  v_brk_min integer;
  v_brk_start time;
  v_brk_end time;
  v_grace integer;
  v_is_late boolean := false;
  v_is_outside_schedule boolean := false;
  v_record_id uuid;
  v_teacher_id uuid;
  v_student_name text;
  v_mode text := coalesce(nullif(trim(p_work_mode), ''), 'onsite');
  v_loc_name text;
  v_prov text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนลงเวลา';
  end if;

  if v_mode not in ('onsite', 'offsite', 'upcountry', 'wfh', 'other_branch', 'training', 'assigned_task', 'other') then
    raise exception 'รูปแบบการปฏิบัติงานไม่ถูกต้อง';
  end if;

  if exists (
    select 1 from public.attendance_records
    where student_id = auth.uid() and work_date = v_today and check_in_at is not null
  ) then
    raise exception 'คุณได้ลงเวลาเข้างานของวันนี้แล้ว หากข้อมูลผิดพลาดกรุณาส่งคำขอแก้ไขเวลา';
  end if;

  select full_name into v_student_name from public.profiles where id = auth.uid();

  select m.* into v_match
  from public.mentor_student_matches m
  join public.internship_rounds r on r.id = m.round_id
  where m.student_id = auth.uid()
    and m.status = 'accepted'::public.match_status
    and r.is_closed = false
  order by m.started_at desc
  limit 1;

  if not found then
    raise exception 'ไม่พบการจับคู่กับพี่เลี้ยงสถานประกอบการที่อนุมัติแล้ว กรุณาจับคู่ก่อนลงเวลา';
  end if;

  select * into v_branch from public.company_branches where id = v_match.company_branch_id;
  select name into v_company_name from public.companies where id = v_branch.company_id;

  v_sched_start := coalesce(v_match.work_start_time, '08:30:00'::time);
  v_sched_end := coalesce(v_match.work_end_time, '16:30:00'::time);
  v_brk_min := coalesce(v_match.break_minutes, 60);
  v_brk_start := coalesce(v_match.break_start_time, '12:00:00'::time);
  v_brk_end := coalesce(v_match.break_end_time, '13:00:00'::time);
  v_grace := coalesce(v_match.late_grace_minutes, 15);
  v_target_lat := v_branch.latitude;
  v_target_lng := v_branch.longitude;
  v_radius := coalesce(v_branch.geofence_radius_m, 100);
  v_loc_name := coalesce(nullif(trim(p_location_name), ''), v_company_name);
  v_prov := coalesce(nullif(trim(p_province), ''), coalesce(v_branch.province, ''));

  -- Override schedule & target pin if checking into an active pre-assigned offsite mission
  if p_offsite_mission_id is not null then
    select om.* into v_mission
    from public.offsite_missions om
    join public.offsite_mission_students oms on oms.mission_id = om.id
    where om.id = p_offsite_mission_id
      and oms.student_id = auth.uid()
      and om.status = 'active'
      and v_today between om.start_date and om.end_date;

    if not found then
      raise exception 'ไม่พบภารกิจนอกสถานที่ที่ใช้งานได้ในวันนี้';
    end if;

    v_sched_start := v_mission.work_start_time;
    v_sched_end := v_mission.work_end_time;
    v_brk_min := v_mission.break_minutes;
    v_brk_start := v_mission.break_start_time;
    v_brk_end := v_mission.break_end_time;
    v_loc_name := coalesce(nullif(trim(p_location_name), ''), v_mission.location_name);
    v_prov := coalesce(nullif(trim(p_province), ''), v_mission.province);
    if v_mission.latitude is not null and v_mission.longitude is not null
       and not (abs(v_mission.latitude) < 0.0001 and abs(v_mission.longitude) < 0.0001) then
      v_target_lat := v_mission.latitude;
      v_target_lng := v_mission.longitude;
      v_radius := coalesce(v_mission.geofence_radius_m, 200);
    end if;
    if v_mode = 'onsite' then
      v_mode := 'assigned_task';
    end if;
  end if;

  v_has_target_pin := (
    v_target_lat is not null
    and v_target_lng is not null
    and not (abs(v_target_lat) < 0.0001 and abs(v_target_lng) < 0.0001)
  );

  if p_lat is not null and p_lng is not null
     and p_lat between -90 and 90 and p_lng between -180 and 180
     and not (abs(p_lat) < 0.0001 and abs(p_lng) < 0.0001)
     and v_has_target_pin then
    v_distance_m := public.haversine_distance_m(p_lat, p_lng, v_target_lat, v_target_lng);
    v_within := (v_distance_m <= v_radius);
  end if;

  -- Determine whether check-in is late or outside normal schedule window
  if v_now_bkk::time > (v_sched_start + make_interval(mins => v_grace)) then
    v_is_late := true;
  end if;
  -- Check special day overrides (match-specific > branch-specific) before weekly holiday_days
  declare
    v_special_type text;
  begin
    select sd.day_type into v_special_type
    from public.company_special_days sd
    where sd.day_date = v_today
      and (sd.mentor_match_id = v_match.id or (sd.mentor_match_id is null and sd.company_branch_id = v_match.company_branch_id))
    order by case when sd.mentor_match_id = v_match.id then 0 else 1 end
    limit 1;

    if v_special_type = 'holiday' then
      v_is_outside_schedule := true;
    elsif v_special_type = 'working' then
      v_is_outside_schedule := false;
    elsif extract(dow from v_today)::integer = any(coalesce(v_match.holiday_days, array[0, 6])) then
      v_is_outside_schedule := true;
    end if;
  end;

  -- Determine offsite vs onsite approval (NO max distance limit for offsite!)
  v_is_offsite := (
    v_mode <> 'onsite'
    or p_gps_unavailable
    or (v_within is not null and not v_within)
    or (p_accuracy_m is not null and p_accuracy_m > 150)
    or (not v_has_target_pin)
  );

  if v_is_offsite then
    if v_mode = 'onsite' and not p_gps_unavailable then
      v_mode := 'offsite';
    end if;
    if p_gps_unavailable and nullif(trim(coalesce(p_gps_unavailable_reason, '')), '') is null
       and nullif(trim(coalesce(p_offsite_reason, '')), '') is null then
      raise exception 'กรุณาระบุเหตุผลที่ไม่สามารถเข้าถึงพิกัด GPS ได้';
    end if;
    if not p_gps_unavailable and v_mode <> 'assigned_task'
       and nullif(trim(coalesce(p_offsite_reason, '')), '') is null
       and nullif(trim(coalesce(p_task_detail, '')), '') is null then
      raise exception 'กรุณาระบุรายละเอียดงานหรือเหตุผลที่ปฏิบัติงานนอกสถานที่';
    end if;

    if p_gps_unavailable then
      v_warning := 'ไม่สามารถตรวจสอบพิกัด GPS ได้ — ส่งคำขอให้พี่เลี้ยงตรวจสอบ';
    elsif p_accuracy_m is not null and p_accuracy_m > 150 then
      v_warning := 'ความแม่นยำ GPS ต่ำ (±' || round(p_accuracy_m::numeric, 0)::text || ' ม.) — ส่งให้พี่เลี้ยงตรวจสอบ';
    elsif v_within is false then
      v_warning := 'อยู่นอกรัศมีสถานที่หลัก (' || round(v_distance_m, 0)::text || ' ม.) — บันทึกเวลาจริงรอพี่เลี้ยงอนุมัติ';
    end if;

    -- Active mission within verified geofence auto-approves; otherwise pending review
    if p_offsite_mission_id is not null and v_within is true and not p_gps_unavailable and coalesce(p_accuracy_m, 0) <= 150 then
      v_status := case when v_is_late then 'late'::public.attendance_status else 'present'::public.attendance_status end;
      v_approval := 'approved';
    else
      v_status := 'offsite_pending'::public.attendance_status;
      v_approval := 'pending';
    end if;
  else
    -- Verified inside radius normal check-in
    if p_accuracy_m is not null and p_accuracy_m > 60 then
      v_warning := 'ความแม่นยำ GPS ปานกลาง (±' || round(p_accuracy_m::numeric, 0)::text || ' ม.)';
    end if;
    v_status := case when v_is_late then 'late'::public.attendance_status else 'present'::public.attendance_status end;
    v_approval := 'approved';
  end if;

  insert into public.attendance_records (
    student_id, mentor_match_id, round_id, company_branch_id,
    work_date, shift_type, check_in_at,
    check_in_lat, check_in_lng, check_in_accuracy_m,
    company_lat, company_lng, allowed_radius_m, check_in_distance_m,
    is_within_geofence, location_warning,
    is_offsite, offsite_reason, proof_path, proof_name, proof_mime, proof_size,
    work_mode, work_mode_detail, location_name, province, task_detail,
    gps_unavailable, gps_unavailable_reason, offsite_mission_id,
    break_minutes, break_start_time, break_end_time,
    scheduled_start_time, scheduled_end_time,
    is_outside_schedule, status, approval_status
  ) values (
    auth.uid(), v_match.id, v_match.round_id, v_branch.id,
    v_today, v_match.shift_type, v_now,
    case when p_gps_unavailable then null else p_lat end,
    case when p_gps_unavailable then null else p_lng end,
    case when p_gps_unavailable or p_accuracy_m is null then null else round(p_accuracy_m::numeric, 2) end,
    case when v_has_target_pin then v_target_lat else null end,
    case when v_has_target_pin then v_target_lng else null end,
    v_radius, v_distance_m,
    v_within, v_warning,
    v_is_offsite, nullif(trim(coalesce(p_offsite_reason, '')), ''),
    nullif(trim(coalesce(p_proof_path, '')), ''),
    nullif(trim(coalesce(p_proof_name, '')), ''),
    nullif(trim(coalesce(p_proof_mime, '')), ''),
    p_proof_size,
    v_mode, nullif(trim(coalesce(p_work_mode_detail, '')), ''),
    v_loc_name, v_prov, nullif(trim(coalesce(p_task_detail, '')), ''),
    coalesce(p_gps_unavailable, false),
    nullif(trim(coalesce(p_gps_unavailable_reason, '')), ''),
    p_offsite_mission_id,
    v_brk_min, v_brk_start, v_brk_end,
    v_sched_start, v_sched_end,
    v_is_outside_schedule, v_status, v_approval
  ) returning id into v_record_id;

  insert into public.attendance_history (attendance_id, actor_id, event_type, note, meta)
  values (
    v_record_id,
    auth.uid(),
    case when v_is_offsite then 'offsite_check_in' else 'check_in' end,
    coalesce(nullif(trim(p_offsite_reason), ''), 'ลงเวลาเข้างานที่ ' || coalesce(v_loc_name, '')),
    jsonb_build_object(
      'work_mode', v_mode,
      'province', v_prov,
      'distance_m', v_distance_m,
      'gps_unavailable', coalesce(p_gps_unavailable, false),
      'approval_status', v_approval
    )
  );

  if v_approval = 'pending' then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_match.mentor_id,
      'คำขอลงเวลาเข้างานนอกสถานที่: ' || coalesce(v_student_name, 'นักศึกษา'),
      coalesce(v_loc_name, '') || case when v_prov <> '' then ' (' || v_prov || ')' else '' end ||
        case when v_distance_m is not null then ' · ห่าง ' || round(v_distance_m / 1000.0, 1)::text || ' กม.' else '' end,
      'attendance',
      '/attendance?recordId=' || v_record_id::text,
      'offsite_attendance_requested'
    );

    select teacher_id into v_teacher_id
    from public.teacher_student_matches
    where student_id = auth.uid() and status = 'accepted'::public.match_status
    limit 1;
    if v_teacher_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (
        v_teacher_id,
        'แจ้งเพื่อรับทราบ: ' || coalesce(v_student_name, 'นักศึกษา') || ' ปฏิบัติงานนอกสถานที่',
        coalesce(v_loc_name, '') || case when v_prov <> '' then ' (' || v_prov || ')' else '' end,
        'attendance',
        '/attendance?recordId=' || v_record_id::text,
        'offsite_attendance_info'
      );
    end if;
  end if;

  return jsonb_build_object(
    'id', v_record_id,
    'work_date', v_today,
    'check_in_at', v_now,
    'work_mode', v_mode,
    'distance_m', v_distance_m,
    'allowed_radius_m', v_radius,
    'is_within_geofence', v_within,
    'status', v_status,
    'approval_status', v_approval,
    'warning', v_warning
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC: CHECK-OUT V2 (NEVER blocked by distance or pending check-in!)
-- ----------------------------------------------------------------------------
create or replace function public.record_attendance_check_out_v2(
  p_record_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null,
  p_is_offsite boolean default false,
  p_work_mode text default null,
  p_work_mode_detail text default null,
  p_location_name text default null,
  p_province text default null,
  p_task_detail text default null,
  p_offsite_reason text default null,
  p_proof_path text default null,
  p_proof_name text default null,
  p_proof_mime text default null,
  p_gps_unavailable boolean default false,
  p_gps_unavailable_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_rec public.attendance_records%rowtype;
  v_match public.mentor_student_matches%rowtype;
  v_student_name text;
  v_dist numeric(10,2) := null;
  v_out_approval text := 'approved';
  v_out_offsite boolean := coalesce(p_is_offsite, false);
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนลงเวลาออกงาน';
  end if;

  select * into v_rec from public.attendance_records where id = p_record_id for update;
  if not found then
    raise exception 'ไม่พบบันทึกการลงเวลาเข้างาน';
  end if;
  if v_rec.student_id <> auth.uid() then
    raise exception 'คุณไม่มีสิทธิ์ลงเวลาออกงานแทนผู้อื่น';
  end if;
  if v_rec.check_in_at is null then
    raise exception 'ไม่พบเวลาเข้างานของรายการนี้';
  end if;
  if v_rec.check_out_at is not null then
    raise exception 'รายการนี้ลงเวลาออกงานเรียบร้อยแล้ว';
  end if;
  if v_now < v_rec.check_in_at then
    raise exception 'เวลาออกงานต้องไม่ก่อนเวลาเข้างาน';
  end if;

  if p_lat is not null and p_lng is not null and v_rec.company_lat is not null and v_rec.company_lng is not null then
    v_dist := public.haversine_distance_m(p_lat, p_lng, v_rec.company_lat, v_rec.company_lng);
    if v_rec.allowed_radius_m is not null and v_dist > v_rec.allowed_radius_m then
      v_out_offsite := true;
    end if;
  end if;

  if p_gps_unavailable or (p_accuracy_m is not null and p_accuracy_m > 150) then
    v_out_offsite := true;
  end if;

  if v_out_offsite then
    v_out_approval := 'pending';
  end if;

  update public.attendance_records
  set
    check_out_at = v_now,
    check_out_lat = case when p_gps_unavailable then null else p_lat end,
    check_out_lng = case when p_gps_unavailable then null else p_lng end,
    check_out_accuracy_m = case when p_gps_unavailable or p_accuracy_m is null then null else round(p_accuracy_m::numeric, 2) end,
    checkout_distance_m = v_dist,
    is_checkout_offsite = v_out_offsite,
    checkout_work_mode = coalesce(nullif(trim(p_work_mode), ''), case when v_out_offsite then 'offsite' else 'onsite' end),
    checkout_work_mode_detail = nullif(trim(coalesce(p_work_mode_detail, '')), ''),
    checkout_location_name = nullif(trim(coalesce(p_location_name, '')), ''),
    checkout_province = nullif(trim(coalesce(p_province, '')), ''),
    checkout_task_detail = nullif(trim(coalesce(p_task_detail, '')), ''),
    checkout_offsite_reason = nullif(trim(coalesce(p_offsite_reason, '')), ''),
    checkout_proof_path = nullif(trim(coalesce(p_proof_path, '')), ''),
    checkout_proof_name = nullif(trim(coalesce(p_proof_name, '')), ''),
    checkout_proof_mime = nullif(trim(coalesce(p_proof_mime, '')), ''),
    checkout_gps_unavailable = coalesce(p_gps_unavailable, false),
    checkout_gps_unavailable_reason = nullif(trim(coalesce(p_gps_unavailable_reason, '')), ''),
    checkout_approval_status = v_out_approval
  where id = p_record_id
  returning * into v_rec;

  insert into public.attendance_history (attendance_id, actor_id, event_type, note, meta)
  values (
    p_record_id,
    auth.uid(),
    case when v_out_offsite then 'offsite_check_out' else 'check_out' end,
    coalesce(nullif(trim(p_offsite_reason), ''), 'ลงเวลาออกงานเรียบร้อย'),
    jsonb_build_object(
      'net_minutes', v_rec.net_minutes,
      'actual_minutes', v_rec.actual_minutes,
      'break_minutes_applied', v_rec.break_minutes_applied,
      'checkout_distance_m', v_dist,
      'checkout_offsite', v_out_offsite
    )
  );

  if v_out_offsite then
    select * into v_match from public.mentor_student_matches where id = v_rec.mentor_match_id;
    select full_name into v_student_name from public.profiles where id = auth.uid();
    if v_match.mentor_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (
        v_match.mentor_id,
        'คำขอออกงานนอกสถานที่: ' || coalesce(v_student_name, 'นักศึกษา'),
        coalesce(nullif(trim(p_location_name), ''), 'นอกพื้นที่') || ' · เวลาจริง ' || v_rec.actual_minutes::text || ' นาที',
        'attendance',
        '/attendance?recordId=' || p_record_id::text,
        'offsite_checkout_requested'
      );
    end if;
  end if;

  return jsonb_build_object(
    'id', p_record_id,
    'check_out_at', v_now,
    'actual_minutes', v_rec.actual_minutes,
    'break_minutes_applied', v_rec.break_minutes_applied,
    'net_minutes', v_rec.net_minutes,
    'net_hours', v_rec.net_hours,
    'is_checkout_offsite', v_out_offsite,
    'checkout_approval_status', v_out_approval
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. RPC: REVIEW OFFSITE ATTENDANCE V2 (Mentor/Admin ONLY, supports info request + attachment)
-- ----------------------------------------------------------------------------
create or replace function public.review_offsite_attendance_v2(
  p_attendance_id uuid,
  p_decision text,
  p_note text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.attendance_records%rowtype;
  v_role text;
  v_is_mentor boolean;
  v_is_admin boolean;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_new_status public.attendance_status;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if p_decision not in ('approved', 'rejected', 'revision_requested') then
    raise exception 'ผลการพิจารณาไม่ถูกต้อง';
  end if;

  select * into v_rec from public.attendance_records where id = p_attendance_id for update;
  if not found then
    raise exception 'ไม่พบบันทึกการลงเวลา';
  end if;

  if v_rec.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติคำขอลงเวลาของตนเองได้';
  end if;

  select role::text into v_role from public.profiles where id = auth.uid();
  if v_role = 'teacher' then
    raise exception 'ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น ไม่สามารถอนุมัติแทนพี่เลี้ยงได้';
  end if;

  v_is_mentor := public.has_active_mentor_match(v_rec.student_id);
  v_is_admin := public.is_verified_admin();
  if not v_is_mentor and not v_is_admin then
    raise exception 'คุณไม่มีสิทธิ์พิจารณาคำขอลงเวลานี้';
  end if;

  if p_decision in ('rejected', 'revision_requested') and v_clean_note is null then
    raise exception 'กรุณาระบุเหตุผลหรือข้อมูลเพิ่มเติมที่ต้องการ';
  end if;

  v_new_status := case
    when p_decision = 'approved' then 'present'::public.attendance_status
    when p_decision = 'rejected' then 'absent'::public.attendance_status
    else 'offsite_pending'::public.attendance_status
  end;

  update public.attendance_records
  set
    approval_status = p_decision,
    checkout_approval_status = case when is_checkout_offsite then p_decision else checkout_approval_status end,
    status = v_new_status,
    mentor_note = coalesce(v_clean_note, mentor_note),
    approved_by = auth.uid(),
    approved_at = now()
  where id = p_attendance_id;

  if v_clean_note is not null or p_attachment_path is not null then
    insert into public.attendance_messages (
      attendance_id, sender_id, sender_role, body, attachment_path, attachment_name, attachment_mime
    ) values (
      p_attendance_id, auth.uid(), coalesce(v_role, 'mentor'),
      coalesce(v_clean_note, 'แนบเอกสารประกอบการพิจารณา'),
      nullif(trim(coalesce(p_attachment_path, '')), ''),
      nullif(trim(coalesce(p_attachment_name, '')), ''),
      nullif(trim(coalesce(p_attachment_mime, '')), '')
    );
  end if;

  insert into public.attendance_history (attendance_id, actor_id, event_type, note)
  values (p_attendance_id, auth.uid(), 'mentor_' || p_decision, v_clean_note);

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_rec.student_id,
    case p_decision
      when 'approved' then 'อนุมัติการลงเวลานอกสถานที่แล้ว'
      when 'rejected' then 'ไม่อนุมัติการลงเวลานอกสถานที่'
      else 'พี่เลี้ยงขอข้อมูลเพิ่มเติมการลงเวลา'
    end,
    'วันที่ ' || v_rec.work_date::text || coalesce(' · ' || left(v_clean_note, 100), ''),
    'attendance',
    '/attendance?recordId=' || p_attendance_id::text,
    'offsite_attendance_reviewed'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 13. RPC: TEACHER ACKNOWLEDGE (Read-only acknowledgement, NEVER approves)
-- ----------------------------------------------------------------------------
create or replace function public.teacher_acknowledge_attendance_secure(
  p_attendance_id uuid,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.attendance_records%rowtype;
  v_clean text := nullif(trim(coalesce(p_comment, '')), '');
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  select * into v_rec from public.attendance_records where id = p_attendance_id for update;
  if not found then
    raise exception 'ไม่พบบันทึกการลงเวลา';
  end if;
  if not public.has_active_teacher_match(v_rec.student_id) and not public.is_verified_admin() then
    raise exception 'เฉพาะครูนิเทศที่ดูแลนักศึกษาคนนี้เท่านั้น';
  end if;

  update public.attendance_records
  set
    teacher_acknowledged = true,
    teacher_acknowledged_at = now(),
    teacher_comment = coalesce(v_clean, teacher_comment)
  where id = p_attendance_id;

  if v_clean is not null then
    insert into public.attendance_messages (attendance_id, sender_id, sender_role, body)
    values (p_attendance_id, auth.uid(), 'teacher', v_clean);
  end if;

  insert into public.attendance_history (attendance_id, actor_id, event_type, note)
  values (p_attendance_id, auth.uid(), 'teacher_acknowledged', v_clean);

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_rec.student_id,
    'ครูนิเทศรับทราบข้อมูลการลงเวลาแล้ว',
    'วันที่ ' || v_rec.work_date::text || coalesce(' · ' || left(v_clean, 100), ''),
    'attendance',
    '/attendance?recordId=' || p_attendance_id::text,
    'attendance_teacher_ack'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 14. RPC: ADD ATTENDANCE MESSAGE
-- ----------------------------------------------------------------------------
create or replace function public.add_attendance_message_secure(
  p_attendance_id uuid,
  p_body text,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_msg_id uuid;
  v_rec public.attendance_records%rowtype;
  v_match public.mentor_student_matches%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if not public.can_access_attendance_record(p_attendance_id) then
    raise exception 'คุณไม่มีสิทธิ์เข้าถึงรายการลงเวลานี้';
  end if;
  if nullif(trim(coalesce(p_body, '')), '') is null and nullif(trim(coalesce(p_attachment_path, '')), '') is null then
    raise exception 'กรุณาพิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง';
  end if;

  select role::text into v_role from public.profiles where id = auth.uid();
  select * into v_rec from public.attendance_records where id = p_attendance_id;
  select * into v_match from public.mentor_student_matches where id = v_rec.mentor_match_id;

  insert into public.attendance_messages (
    attendance_id, sender_id, sender_role, body, attachment_path, attachment_name, attachment_mime
  ) values (
    p_attendance_id, auth.uid(), coalesce(v_role, 'student'),
    coalesce(trim(p_body), ''),
    nullif(trim(coalesce(p_attachment_path, '')), ''),
    nullif(trim(coalesce(p_attachment_name, '')), ''),
    nullif(trim(coalesce(p_attachment_mime, '')), '')
  ) returning id into v_msg_id;

  if auth.uid() = v_rec.student_id and v_match.mentor_id is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_match.mentor_id,
      'นักศึกษาตอบกลับคำขอลงเวลานอกสถานที่',
      left(coalesce(trim(p_body), 'แนบไฟล์หลักฐานเพิ่มเติม'), 120),
      'attendance',
      '/attendance?recordId=' || p_attendance_id::text,
      'attendance_message'
    );
  elsif auth.uid() <> v_rec.student_id then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_rec.student_id,
      'มีข้อความใหม่ในรายการลงเวลาฝึกงาน',
      left(coalesce(trim(p_body), 'แนบไฟล์เพิ่มเติม'), 120),
      'attendance',
      '/attendance?recordId=' || p_attendance_id::text,
      'attendance_message'
    );
  end if;

  return v_msg_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 15. REALTIME PUBLICATION & STRICT AUTHENTICATED-ONLY GRANTS
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'company_special_days',
    'offsite_missions',
    'offsite_mission_students',
    'attendance_messages',
    'attendance_history'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

revoke all on function public.can_access_attendance_record(uuid) from public, anon;
revoke all on function public.configure_mentor_schedule_v2(uuid, text, time, time, integer, time, time, integer[], integer) from public, anon;
revoke all on function public.upsert_company_special_day_secure(uuid, date, text, text, text, uuid) from public, anon;
revoke all on function public.delete_company_special_day_secure(uuid) from public, anon;
revoke all on function public.create_offsite_mission_secure(text, text, uuid[], date, date, time, time, integer, text, text, double precision, double precision, integer, text, text, text, text) from public, anon;
revoke all on function public.cancel_offsite_mission_secure(uuid) from public, anon;
revoke all on function public.record_attendance_check_in_v2(double precision, double precision, double precision, text, text, text, text, text, text, text, text, text, integer, boolean, text, uuid) from public, anon;
revoke all on function public.record_attendance_check_out_v2(uuid, double precision, double precision, double precision, boolean, text, text, text, text, text, text, text, text, text, boolean, text) from public, anon;
revoke all on function public.review_offsite_attendance_v2(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.teacher_acknowledge_attendance_secure(uuid, text) from public, anon;
revoke all on function public.add_attendance_message_secure(uuid, text, text, text, text) from public, anon;

grant execute on function public.can_access_attendance_record(uuid) to authenticated;
grant execute on function public.configure_mentor_schedule_v2(uuid, text, time, time, integer, time, time, integer[], integer) to authenticated;
grant execute on function public.upsert_company_special_day_secure(uuid, date, text, text, text, uuid) to authenticated;
grant execute on function public.delete_company_special_day_secure(uuid) to authenticated;
grant execute on function public.create_offsite_mission_secure(text, text, uuid[], date, date, time, time, integer, text, text, double precision, double precision, integer, text, text, text, text) to authenticated;
grant execute on function public.cancel_offsite_mission_secure(uuid) to authenticated;
grant execute on function public.record_attendance_check_in_v2(double precision, double precision, double precision, text, text, text, text, text, text, text, text, text, integer, boolean, text, uuid) to authenticated;
grant execute on function public.record_attendance_check_out_v2(uuid, double precision, double precision, double precision, boolean, text, text, text, text, text, text, text, text, text, boolean, text) to authenticated;
grant execute on function public.review_offsite_attendance_v2(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.teacher_acknowledge_attendance_secure(uuid, text) to authenticated;
grant execute on function public.add_attendance_message_secure(uuid, text, text, text, text) to authenticated;

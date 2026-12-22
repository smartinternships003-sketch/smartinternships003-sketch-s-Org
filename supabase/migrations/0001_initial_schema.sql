-- ============================================================================
-- Smart Internship — Intarachai Commercial College (วิทยาลัยพณิชยการอินทราชัย)
-- Migration 0001: Complete Database Schema, Functions, Constraints & Triggers
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ENUMS
-- ----------------------------------------------------------------------------
do $$ begin
  create type public.user_role as enum ('student', 'mentor', 'teacher', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.account_status as enum ('incomplete', 'pending_approval', 'approved', 'revision_requested', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.study_level as enum ('ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.match_status as enum ('pending', 'accepted', 'rejected', 'cancelled', 'ended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.match_type as enum ('teacher_student', 'mentor_student');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.shift_type as enum ('normal', 'shift', 'overnight');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.attendance_status as enum ('present', 'late', 'offsite_pending', 'correction_pending', 'absent', 'holiday', 'leave');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.review_status as enum ('draft', 'submitted', 'approved', 'revision_requested', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_priority as enum ('low', 'medium', 'high', 'urgent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.leave_type as enum ('sick', 'personal');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.leave_duration as enum ('full_day', 'half_day_morning', 'half_day_afternoon');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.supervision_mode as enum ('onsite', 'online');
exception when duplicate_object then null; end $$;

-- ----------------------------------------------------------------------------
-- 1. MASTER COLLEGE DATA (7 Departments Only — Intarachai Commercial College)
-- ----------------------------------------------------------------------------
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_th text not null unique,
  name_en text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint chk_intarachai_departments check (
    name_th in (
      'เทคโนโลยีธุรกิจดิจิทัล',
      'บัญชี',
      'เทคโนโลยีสารสนเทศ',
      'ธุรกิจค้าปลีก',
      'การตลาด',
      'โลจิสติกส์และซัพพลายเชน',
      'การท่องเที่ยว'
    )
  )
);

insert into public.departments (code, name_th, name_en) values
  ('DBT', 'เทคโนโลยีธุรกิจดิจิทัล', 'Digital Business Technology'),
  ('ACC', 'บัญชี', 'Accounting'),
  ('IT',  'เทคโนโลยีสารสนเทศ', 'Information Technology'),
  ('RTL', 'ธุรกิจค้าปลีก', 'Retail Business'),
  ('MKT', 'การตลาด', 'Marketing'),
  ('LOG', 'โลจิสติกส์และซัพพลายเชน', 'Logistics and Supply Chain'),
  ('TRM', 'การท่องเที่ยว', 'Tourism')
on conflict (code) do nothing;

create table if not exists public.academic_years (
  id uuid primary key default gen_random_uuid(),
  year_be integer not null unique check (year_be between 2560 and 2650),
  semester integer not null check (semester in (1, 2, 3)),
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.study_groups (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  level public.study_level not null,
  room_code text not null,
  academic_year_id uuid references public.academic_years(id) on delete set null,
  advisor_id uuid,
  created_at timestamptz not null default now(),
  unique (department_id, level, room_code, academic_year_id)
);

create table if not exists public.internship_rounds (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  required_hours numeric(6,2) not null default 320.00 check (required_hours > 0),
  is_closed boolean not null default false,
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 2. USERS, PROFILES & AUTHENTICATION VERIFICATION
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role public.user_role not null default 'student',
  is_super_admin boolean not null default false,
  account_status public.account_status not null default 'incomplete',
  is_verified boolean not null default false,
  email_verified_at timestamptz,
  profile_completion integer not null default 0 check (profile_completion between 0 and 100),

  -- Shared personal info
  prefix text,
  full_name text not null default '',
  phone text,
  avatar_url text,
  signature_url text,
  line_id text,

  -- Student specific
  student_code text unique,
  department_id uuid references public.departments(id) on delete set null,
  study_level public.study_level,
  study_group_id uuid references public.study_groups(id) on delete set null,
  emergency_contact_name text,
  emergency_contact_phone text,

  -- Teacher specific
  employee_code text unique,
  academic_position text,

  -- Mentor specific
  company_branch_id uuid,
  job_title text,

  -- Admin verification metadata
  admin_review_note text,
  verified_at timestamptz,
  verified_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3. COMPANIES & MULTI-BRANCH WORKPLACES
-- ----------------------------------------------------------------------------
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  tax_id text,
  business_type text,
  website text,
  contact_email text,
  contact_phone text,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.company_branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_name text not null,
  address text not null,
  province text not null default 'กรุงเทพมหานคร',
  latitude double precision,
  longitude double precision,
  geofence_radius_m integer not null default 200 check (geofence_radius_m between 30 and 5000),
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, branch_name)
);

alter table public.profiles
  add constraint fk_profiles_company_branch
  foreign key (company_branch_id) references public.company_branches(id) on delete set null;

-- ----------------------------------------------------------------------------
-- 4. INDEPENDENT MATCHING SYSTEMS (TEACHER vs MENTOR SEPARATED COMPLETELY)
-- ----------------------------------------------------------------------------
create table if not exists public.teacher_student_matches (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  status public.match_status not null default 'accepted',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  end_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_unique_active_teacher_match
  on public.teacher_student_matches (student_id, round_id)
  where status = 'accepted';

create table if not exists public.mentor_student_matches (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  company_branch_id uuid not null references public.company_branches(id) on delete restrict,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  status public.match_status not null default 'accepted',

  -- Schedule configured by mentor upon confirmation
  shift_type public.shift_type not null default 'normal',
  work_start_time time not null default '08:30',
  work_end_time time not null default '17:30',
  break_minutes integer not null default 60 check (break_minutes between 0 and 180),
  holiday_days integer[] not null default array[0, 6], -- 0=Sun..6=Sat
  is_schedule_configured boolean not null default false,

  started_at timestamptz not null default now(),
  ended_at timestamptz,
  end_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_unique_active_mentor_match
  on public.mentor_student_matches (student_id, round_id)
  where status = 'accepted';

create table if not exists public.match_requests (
  id uuid primary key default gen_random_uuid(),
  match_type public.match_type not null,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  company_branch_id uuid references public.company_branches(id) on delete set null,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  status public.match_status not null default 'pending',
  message text,
  response_note text,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.match_invite_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  match_type public.match_type not null,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  company_branch_id uuid references public.company_branches(id) on delete set null,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  max_uses integer not null default 20 check (max_uses > 0),
  used_count integer not null default 0 check (used_count >= 0),
  expires_at timestamptz not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.match_history (
  id uuid primary key default gen_random_uuid(),
  match_type public.match_type not null,
  student_id uuid not null references public.profiles(id) on delete cascade,
  partner_id uuid references public.profiles(id) on delete set null,
  company_branch_id uuid references public.company_branches(id) on delete set null,
  round_id uuid references public.internship_rounds(id) on delete set null,
  action text not null, -- requested, accepted, rejected, cancelled, transferred, ended
  note text,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. SYSTEM 2: ATTENDANCE & RETROACTIVE CORRECTIONS
-- ----------------------------------------------------------------------------
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_match_id uuid not null references public.mentor_student_matches(id) on delete restrict,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  work_date date not null,
  shift_type public.shift_type not null default 'normal',
  check_in_at timestamptz,
  check_out_at timestamptz,
  check_in_lat double precision,
  check_in_lng double precision,
  check_out_lat double precision,
  check_out_lng double precision,
  check_in_distance_m numeric(8,2),
  is_offsite boolean not null default false,
  offsite_reason text,
  break_minutes integer not null default 60,
  net_hours numeric(5,2) not null default 0.00 check (net_hours >= 0 and net_hours <= 24),
  status public.attendance_status not null default 'present',
  proof_path text,
  mentor_note text,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, work_date)
);

create table if not exists public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid references public.attendance_records(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  work_date date not null,
  requested_check_in timestamptz not null,
  requested_check_out timestamptz not null,
  reason text not null,
  status public.review_status not null default 'submitted',
  mentor_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint chk_correction_within_3_days check (
    work_date >= (current_date - interval '3 days')::date and work_date <= current_date
  )
);

-- ----------------------------------------------------------------------------
-- 6. SYSTEM 3: DAILY INTERNSHIP LOGS & REVISION HISTORY
-- ----------------------------------------------------------------------------
create table if not exists public.daily_logs (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete set null,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  log_date date not null,
  summary text not null,
  skills_learned text not null default '',
  problems text default '',
  solutions text default '',
  attachments jsonb not null default '[]'::jsonb,
  student_signature_url text,
  mentor_signature_url text,
  status public.review_status not null default 'draft',
  mentor_feedback text,
  revision_number integer not null default 1,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, log_date, round_id)
);

create table if not exists public.daily_log_revisions (
  id uuid primary key default gen_random_uuid(),
  daily_log_id uuid not null references public.daily_logs(id) on delete cascade,
  revision_number integer not null,
  snapshot jsonb not null,
  edited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 7. SYSTEMS 4 & 5: TASKS, SUBMISSIONS, VERSIONS & EXTENSION REQUESTS
-- ----------------------------------------------------------------------------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  title text not null,
  description text not null,
  priority public.task_priority not null default 'medium',
  due_at timestamptz not null,
  max_score numeric(5,2) not null default 10.00 check (max_score > 0),
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.task_assignments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'assigned' check (status in ('assigned', 'in_progress', 'submitted', 'revision_requested', 'approved', 'late')),
  extended_due_at timestamptz,
  latest_score numeric(5,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, student_id)
);

create table if not exists public.task_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.task_assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  version_number integer not null default 1,
  note text not null default '',
  files jsonb not null default '[]'::jsonb,
  is_late boolean not null default false,
  score numeric(5,2) check (score is null or score >= 0),
  feedback text,
  status public.review_status not null default 'submitted',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  unique (assignment_id, version_number)
);

create table if not exists public.task_extension_requests (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.task_assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  requested_due_at timestamptz not null,
  reason text not null,
  status public.review_status not null default 'submitted',
  mentor_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 8. SYSTEM 6: LEAVE MANAGEMENT
-- ----------------------------------------------------------------------------
create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete set null,
  teacher_id uuid references public.profiles(id) on delete set null,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  leave_type public.leave_type not null,
  duration_type public.leave_duration not null default 'full_day',
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  reason text not null,
  evidence_path text,
  mentor_status public.review_status not null default 'submitted',
  mentor_note text,
  mentor_reviewed_at timestamptz,
  teacher_acknowledged boolean not null default false,
  teacher_acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 9. SYSTEM 8: EVALUATIONS & ADMIN CRITERIA
-- ----------------------------------------------------------------------------
create table if not exists public.evaluation_criteria (
  id uuid primary key default gen_random_uuid(),
  evaluator_role public.user_role not null check (evaluator_role in ('mentor', 'teacher')),
  category text not null,
  title text not null,
  description text default '',
  max_score numeric(5,2) not null default 10.00 check (max_score > 0),
  weight numeric(5,2) not null default 1.00 check (weight > 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.evaluations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  evaluator_id uuid not null references public.profiles(id) on delete cascade,
  evaluator_role public.user_role not null check (evaluator_role in ('mentor', 'teacher')),
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  total_score numeric(6,2) not null default 0,
  max_possible_score numeric(6,2) not null default 100,
  percentage numeric(5,2) not null default 0,
  result_label text,
  comments text default '',
  signature_url text,
  is_finalized boolean not null default false,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, evaluator_role, round_id)
);

create table if not exists public.evaluation_scores (
  id uuid primary key default gen_random_uuid(),
  evaluation_id uuid not null references public.evaluations(id) on delete cascade,
  criterion_id uuid not null references public.evaluation_criteria(id) on delete restrict,
  score numeric(5,2) not null check (score >= 0),
  note text default '',
  unique (evaluation_id, criterion_id)
);

-- ----------------------------------------------------------------------------
-- 10. SYSTEM 9: NOTIFICATIONS, REALTIME CHAT, ANNOUNCEMENTS & COMPLAINTS
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  category text not null default 'system',
  link_path text,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete set null,
  teacher_id uuid references public.profiles(id) on delete set null,
  room_type text not null default 'group' check (room_type in ('student_mentor', 'student_teacher', 'group')),
  title text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  content text not null default '',
  file_path text,
  file_name text,
  file_type text,
  created_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  target_roles public.user_role[] not null default array['student','mentor','teacher','admin']::public.user_role[],
  is_pinned boolean not null default false,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.confidential_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  subject text not null,
  details text not null,
  is_anonymous boolean not null default false,
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'closed')),
  admin_response text,
  handled_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 11. SYSTEM 11 & 12: DOCUMENT CHECKLIST & SUPERVISION
-- ----------------------------------------------------------------------------
create table if not exists public.document_checklists (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  doc_code text not null,
  doc_title text not null,
  is_required boolean not null default true,
  is_completed boolean not null default false,
  file_path text,
  verified_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (student_id, round_id, doc_code)
);

create table if not exists public.supervisions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id uuid references public.profiles(id) on delete set null,
  round_id uuid not null references public.internship_rounds(id) on delete restrict,
  visit_number integer not null default 1,
  mode public.supervision_mode not null default 'onsite',
  scheduled_at timestamptz not null,
  location_or_link text not null,
  student_status text not null default 'pending' check (student_status in ('pending', 'confirmed', 'reschedule_requested')),
  reschedule_note text,
  mentor_notified_at timestamptz,
  summary text,
  strengths text,
  recommendations text,
  evidence_files jsonb not null default '[]'::jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 12. AUDIT LOGS & SYSTEM SETTINGS
-- ----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  table_name text not null,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- INDEXES
-- ----------------------------------------------------------------------------
create index if not exists idx_profiles_role_status on public.profiles (role, account_status);
create index if not exists idx_profiles_department on public.profiles (department_id, study_level);
create index if not exists idx_attendance_student_date on public.attendance_records (student_id, work_date desc);
create index if not exists idx_daily_logs_student_date on public.daily_logs (student_id, log_date desc);
create index if not exists idx_task_assignments_student on public.task_assignments (student_id, status);
create index if not exists idx_leave_requests_student on public.leave_requests (student_id, start_date desc);
create index if not exists idx_notifications_user_unread on public.notifications (user_id, is_read, created_at desc);
create index if not exists idx_chat_messages_room_time on public.chat_messages (room_id, created_at desc);
create index if not exists idx_supervisions_student_time on public.supervisions (student_id, scheduled_at desc);
create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);

-- ----------------------------------------------------------------------------
-- FUNCTIONS & TRIGGERS
-- ----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Apply updated_at triggers
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'profiles','companies','teacher_student_matches','mentor_student_matches',
    'match_requests','attendance_records','daily_logs','tasks','task_assignments',
    'leave_requests','evaluations','confidential_reports','supervisions','document_checklists'
  ] loop
    execute format('drop trigger if exists trg_touch_%I on public.%I;', tbl, tbl);
    execute format('create trigger trg_touch_%I before update on public.%I for each row execute function public.touch_updated_at();', tbl, tbl);
  end loop;
end $$;

-- Atomic First-User Super Admin Assignment (prevents race condition via advisory lock)
-- Note: Admin privileges activate ONLY after email confirmation is present.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_has_super_admin boolean := false;
  v_requested_role text;
  v_role public.user_role := 'student'::public.user_role;
  v_is_super_admin boolean := false;
  v_account_status public.account_status := 'incomplete'::public.account_status;
  v_is_verified boolean := false;
  v_dept_id uuid := null;
  v_study_level public.study_level := null;
  v_raw_level text;
  v_student_code text := null;
begin
  perform pg_advisory_xact_lock(7829104451);

  select exists (
    select 1 from public.profiles where is_super_admin = true
  ) into v_has_super_admin;

  if not v_has_super_admin then
    v_role := 'admin'::public.user_role;
    v_is_super_admin := true;
  else
    v_requested_role := coalesce(new.raw_user_meta_data->>'role', 'student');
    -- Prevent anyone after the first user from registering as admin
    if v_requested_role = 'mentor' then
      v_role := 'mentor'::public.user_role;
    elsif v_requested_role = 'teacher' then
      v_role := 'teacher'::public.user_role;
    else
      v_role := 'student'::public.user_role;
    end if;
  end if;

  if v_is_super_admin and new.email_confirmed_at is not null then
    v_account_status := 'approved'::public.account_status;
    v_is_verified := true;
  end if;

  if nullif(trim(coalesce(new.raw_user_meta_data->>'department', '')), '') is not null then
    select id into v_dept_id
    from public.departments
    where name_th = trim(new.raw_user_meta_data->>'department')
    limit 1;
  end if;

  v_raw_level := trim(coalesce(new.raw_user_meta_data->>'study_level', ''));
  if v_raw_level in ('ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2') then
    v_study_level := v_raw_level::public.study_level;
  end if;

  v_student_code := nullif(trim(coalesce(new.raw_user_meta_data->>'student_code', '')), '');
  if v_student_code is not null and exists (
    select 1 from public.profiles where student_code = v_student_code
  ) then
    v_student_code := null;
  end if;

  insert into public.profiles (
    id, email, role, is_super_admin, account_status, is_verified,
    email_verified_at, verified_at, full_name, phone, department_id, study_level, student_code
  ) values (
    new.id,
    coalesce(new.email, ''),
    v_role,
    v_is_super_admin,
    v_account_status,
    v_is_verified,
    new.email_confirmed_at,
    case when v_is_verified then now() else null end,
    coalesce(nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), ''), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'phone', '')), ''),
    v_dept_id,
    v_study_level,
    v_student_code
  ) on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Sync email confirmation & activate Super Admin once email is verified
create or replace function public.handle_user_email_confirmed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null then
    perform set_config('app.bypass_profile_guard', 'true', true);
    update public.profiles
    set
      email_verified_at = new.email_confirmed_at,
      account_status = case when is_super_admin then 'approved'::public.account_status else account_status end,
      is_verified = case when is_super_admin then true else is_verified end,
      verified_at = case when is_super_admin then now() else verified_at end
    where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_user_email_confirmed();

-- Strict Anti-Privilege-Escalation Guard on profiles
create or replace function public.prevent_profile_privilege_escalation()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_admin boolean;
begin
  if current_setting('role', true) in ('service_role', 'supabase_auth_admin')
     or current_setting('app.bypass_profile_guard', true) = 'true'
     or session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  select (role = 'admin'::public.user_role and account_status = 'approved'::public.account_status and email_verified_at is not null)
    into v_is_admin
    from public.profiles
    where id = auth.uid();

  if coalesce(v_is_admin, false) = false then
    if new.role is distinct from old.role
       or new.is_super_admin is distinct from old.is_super_admin
       or new.is_verified is distinct from old.is_verified
       or (new.account_status is distinct from old.account_status
           and not (old.account_status in ('incomplete'::public.account_status, 'revision_requested'::public.account_status) and new.account_status = 'pending_approval'::public.account_status and new.profile_completion = 100 and new.email_verified_at is not null))
       or new.verified_at is distinct from old.verified_at
       or new.verified_by is distinct from old.verified_by then
      raise exception 'ไม่อนุญาตให้แก้ไขบทบาท สถานะบัญชี หรือสถานะรับรองด้วยตนเอง';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_escalation on public.profiles;
create trigger trg_guard_profile_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_privilege_escalation();

-- Calculate net attendance hours (supports overnight shifts & break deduction)
create or replace function public.calculate_net_attendance_hours(
  p_check_in timestamptz,
  p_check_out timestamptz,
  p_break_minutes integer default 60
) returns numeric language plpgsql immutable as $$
declare
  v_minutes numeric;
begin
  if p_check_in is null or p_check_out is null then
    return 0;
  end if;
  v_minutes := extract(epoch from (p_check_out - p_check_in)) / 60.0;
  if v_minutes < 0 then
    v_minutes := v_minutes + 1440; -- overnight shift wrap
  end if;
  v_minutes := greatest(0, v_minutes - coalesce(p_break_minutes, 0));
  return round((v_minutes / 60.0)::numeric, 2);
end;
$$;

create or replace function public.trg_set_attendance_net_hours()
returns trigger language plpgsql as $$
begin
  new.net_hours := public.calculate_net_attendance_hours(new.check_in_at, new.check_out_at, new.break_minutes);
  return new;
end;
$$;

drop trigger if exists trg_attendance_net_hours on public.attendance_records;
create trigger trg_attendance_net_hours
  before insert or update of check_in_at, check_out_at, break_minutes on public.attendance_records
  for each row execute function public.trg_set_attendance_net_hours();

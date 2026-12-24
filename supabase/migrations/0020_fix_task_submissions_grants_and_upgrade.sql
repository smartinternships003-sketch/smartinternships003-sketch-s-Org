-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0020: Fix "permission denied for table task_submissions" +
--                 Full Grants, Strict RLS, Triggers, PowerPoint Support,
--                 Resubmitted / In-Progress Statuses, Pre-Review Edit,
--                 Complete 8 Task Notifications & Realtime
--
-- ROOT CAUSE OF "permission denied for table task_submissions":
--   Migration 0019 revoked INSERT/UPDATE/DELETE on public.task_submissions
--   (and tasks / task_assignments / task_extension_requests) from `authenticated`
--   without matching table grants + strict RLS INSERT/UPDATE policies.
--   Any client call hitting the table directly (e.g. legacy frontend build or
--   cached JS bundle) or lacking RPC execution failed with SQLSTATE 42501:
--     "permission denied for table task_submissions".
--
-- SECURITY DESIGN (NO RLS DISABLED, NO ANON ACCESS, NO SELF-GRADING):
--   - `anon` has ZERO privileges on all 4 task tables & task RPCs.
--   - `authenticated` receives SELECT, INSERT, UPDATE (NO DELETE — preserves
--     immutable submission history & evidence!) on task_submissions and
--     task_extension_requests, and SELECT, UPDATE (NO DELETE) on task_assignments.
--   - Strict RLS policies + BEFORE INSERT / BEFORE UPDATE triggers guarantee:
--       * Students can ONLY submit/edit their OWN assigned tasks (individual or group).
--       * Students CANNOT submit on behalf of another student.
--       * Students CANNOT modify score, feedback, feedback_attachments,
--         reviewed_by, reviewed_at, is_late, or approve/request-revision on self.
--       * Students CANNOT delete historical submission versions.
--       * Only the task owner (tasks.mentor_id = auth.uid()) can review/grade
--         or approve/reject extension requests for that task.
--       * Teachers CANNOT modify scores assigned by mentors.
--       * Admins are strictly read-only for audit & reporting (cannot grade).
--   - All SECURITY DEFINER functions pin `search_path = public`.
--   - Non-destructive & idempotent: safe to run repeatedly on existing data.
-- ============================================================================

-- 1. Non-destructive schema alignment (safe whether 0019 was run or not)
alter table public.tasks
  add column if not exists owner_role text not null default 'mentor',
  add column if not exists assignment_mode text not null default 'individual',
  add column if not exists group_name text,
  add column if not exists allowed_formats text[] not null default array['text','image','pdf','word','excel','powerpoint','link']::text[],
  add column if not exists allow_resubmission boolean not null default true;

-- Update default on allowed_formats to include powerpoint
alter table public.tasks
  alter column allowed_formats set default array['text','image','pdf','word','excel','powerpoint','link']::text[];

-- Safely append 'powerpoint' to existing tasks that had the previous default list
update public.tasks
set allowed_formats = array_append(allowed_formats, 'powerpoint')
where not ('powerpoint' = any(coalesce(allowed_formats, array[]::text[])))
  and array['text','image','pdf','word','excel','link']::text[] <@ coalesce(allowed_formats, array[]::text[]);

alter table public.task_submissions
  add column if not exists submission_url text,
  add column if not exists feedback_attachments jsonb not null default '[]'::jsonb;

alter table public.task_extension_requests
  add column if not exists reviewer_id uuid references public.profiles(id) on delete set null;

-- Add 'resubmitted' to task_assignments status CHECK constraint non-destructively
do $$
declare
  v_con text;
begin
  for v_con in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.task_assignments'::regclass
      and c.contype = 'c'
      and a.attname = 'status'
  loop
    execute format('alter table public.task_assignments drop constraint if exists %I', v_con);
  end loop;

  alter table public.task_assignments
    add constraint task_assignments_status_check
    check (status in ('assigned', 'in_progress', 'submitted', 'resubmitted', 'revision_requested', 'approved', 'late'));

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.tasks'::regclass and conname = 'tasks_owner_role_check'
  ) then
    alter table public.tasks
      add constraint tasks_owner_role_check check (owner_role in ('mentor', 'teacher'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.tasks'::regclass and conname = 'tasks_assignment_mode_check'
  ) then
    alter table public.tasks
      add constraint tasks_assignment_mode_check check (assignment_mode in ('individual', 'group'));
  end if;
end $$;

-- Backfill owner_role accurately from profiles
update public.tasks t
set owner_role = 'teacher'
from public.profiles p
where t.mentor_id = p.id
  and p.role = 'teacher'::public.user_role
  and t.owner_role <> 'teacher';

-- Ensure helpful indexes exist
create index if not exists idx_tasks_owner_role_created
  on public.tasks (mentor_id, owner_role, created_at desc);
create index if not exists idx_task_assignments_task_student
  on public.task_assignments (task_id, student_id);
create index if not exists idx_task_submissions_assignment_ver
  on public.task_submissions (assignment_id, version_number desc);
create index if not exists idx_task_extensions_assignment_status
  on public.task_extension_requests (assignment_id, status, created_at desc);

-- 2. Safe helper functions (search_path = public pinned)
create or replace function public.safe_text_to_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_text is null or p_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return p_text::uuid;
end;
$$;

create or replace function public.can_view_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (
        t.mentor_id = auth.uid()
        or public.is_verified_super_admin()
        or public.is_verified_admin()
        or exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'admin'::public.user_role
        )
        or exists (
          select 1
          from public.task_assignments ta
          where ta.task_id = t.id
            and (
              ta.student_id = auth.uid()
              or public.is_active_student_of_teacher(ta.student_id)
            )
        )
      )
  );
$$;

create or replace function public.can_access_task_assignment(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.task_assignments ta
    join public.tasks t on t.id = ta.task_id
    where ta.id = p_assignment_id
      and (
        ta.student_id = auth.uid()
        or t.mentor_id = auth.uid()
        or public.is_active_student_of_teacher(ta.student_id)
        or public.is_verified_super_admin()
        or public.is_verified_admin()
        or exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'admin'::public.user_role
        )
      )
  );
$$;

create or replace function public.is_task_owner(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.task_assignments ta
    join public.tasks t on t.id = ta.task_id
    where ta.id = p_assignment_id
      and t.mentor_id = auth.uid()
  );
$$;

create or replace function public.is_my_task_assignment(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.task_assignments ta
    where ta.id = p_assignment_id
      and ta.student_id = auth.uid()
  );
$$;

-- 3. FIX DATABASE GRANTS (resolves "permission denied for table task_submissions"!)
grant usage on schema public to authenticated;

alter table public.tasks enable row level security;
alter table public.task_assignments enable row level security;
alter table public.task_submissions enable row level security;
alter table public.task_extension_requests enable row level security;

-- Strictly revoke everything from anon / public
revoke all on public.tasks from anon, public;
revoke all on public.task_assignments from anon, public;
revoke all on public.task_submissions from anon, public;
revoke all on public.task_extension_requests from anon, public;

-- Least-privilege table grants for authenticated (enforced by RLS + Triggers below!)
-- Note: NO DELETE grant anywhere so submission history/evidence can NEVER be wiped.
revoke delete on public.tasks from authenticated;
revoke delete on public.task_assignments from authenticated;
revoke delete on public.task_submissions from authenticated;
revoke delete on public.task_extension_requests from authenticated;

grant select on public.tasks to authenticated;
grant select, update on public.task_assignments to authenticated;
grant select, insert, update on public.task_submissions to authenticated;
grant select, insert, update on public.task_extension_requests to authenticated;

-- Keep task creation strictly via create_task_secure() RPC
revoke insert, update on public.tasks from authenticated;
revoke insert on public.task_assignments from authenticated;

-- Grant sequence usage safely if any sequences exist
grant usage, select on all sequences in schema public to authenticated;

-- 4. Strict Row Level Security (RLS) Policies
-- 4.1 public.tasks
drop policy if exists "tasks_select" on public.tasks;
drop policy if exists "tasks_mentor_write" on public.tasks;
drop policy if exists "tasks_select_authorized" on public.tasks;
create policy "tasks_select_authorized" on public.tasks
  for select to authenticated
  using (public.can_view_task(id));

-- 4.2 public.task_assignments
drop policy if exists "ta_select" on public.task_assignments;
drop policy if exists "ta_write" on public.task_assignments;
drop policy if exists "ta_select_authorized" on public.task_assignments;
drop policy if exists "ta_update_owner_or_self_status" on public.task_assignments;

create policy "ta_select_authorized" on public.task_assignments
  for select to authenticated
  using (public.can_access_task_assignment(id));

create policy "ta_update_owner_or_self_status" on public.task_assignments
  for update to authenticated
  using (
    public.is_task_owner(id)
    or (student_id = auth.uid() and status <> 'approved')
  )
  with check (
    public.is_task_owner(id)
    or (
      student_id = auth.uid()
      and status in ('assigned', 'in_progress', 'submitted', 'resubmitted')
    )
  );

-- 4.3 public.task_submissions (Fixes student submit/edit while blocking self-grading & cross-student submit!)
drop policy if exists "ts_select" on public.task_submissions;
drop policy if exists "ts_insert" on public.task_submissions;
drop policy if exists "ts_review" on public.task_submissions;
drop policy if exists "ts_select_authorized" on public.task_submissions;
drop policy if exists "ts_insert_own_student" on public.task_submissions;
drop policy if exists "ts_update_owner_or_own_unreviewed" on public.task_submissions;

create policy "ts_select_authorized" on public.task_submissions
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

create policy "ts_insert_own_student" on public.task_submissions
  for insert to authenticated
  with check (
    student_id = auth.uid()
    and exists (
      select 1
      from public.task_assignments ta
      where ta.id = assignment_id
        and ta.student_id = auth.uid()
        and ta.status <> 'approved'
    )
    and score is null
    and reviewed_by is null
    and reviewed_at is null
    and feedback is null
    and coalesce(feedback_attachments, '[]'::jsonb) = '[]'::jsonb
    and status = 'submitted'::public.review_status
  );

create policy "ts_update_owner_or_own_unreviewed" on public.task_submissions
  for update to authenticated
  using (
    public.is_task_owner(assignment_id)
    or (
      student_id = auth.uid()
      and status = 'submitted'::public.review_status
      and reviewed_by is null
      and reviewed_at is null
      and score is null
    )
  )
  with check (
    public.is_task_owner(assignment_id)
    or (
      student_id = auth.uid()
      and status = 'submitted'::public.review_status
      and reviewed_by is null
      and reviewed_at is null
      and score is null
      and feedback is null
      and coalesce(feedback_attachments, '[]'::jsonb) = '[]'::jsonb
    )
  );

-- 4.4 public.task_extension_requests
drop policy if exists "ter_access" on public.task_extension_requests;
drop policy if exists "ter_select_authorized" on public.task_extension_requests;
drop policy if exists "ter_insert_own_student" on public.task_extension_requests;
drop policy if exists "ter_update_task_owner" on public.task_extension_requests;

create policy "ter_select_authorized" on public.task_extension_requests
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

create policy "ter_insert_own_student" on public.task_extension_requests
  for insert to authenticated
  with check (
    student_id = auth.uid()
    and public.is_my_task_assignment(assignment_id)
    and status = 'submitted'::public.review_status
    and reviewer_id is null
    and reviewed_at is null
  );

create policy "ter_update_task_owner" on public.task_extension_requests
  for update to authenticated
  using (public.is_task_owner(assignment_id))
  with check (public.is_task_owner(assignment_id));

-- 5. Defense-in-depth Triggers (INSERT + UPDATE)
create or replace function public.guard_task_assignment_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_owner_id uuid;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  select mentor_id into v_owner_id from public.tasks where id = old.task_id;

  if v_role = 'student'::public.user_role then
    if old.student_id is distinct from auth.uid() or new.student_id is distinct from old.student_id then
      raise exception 'นักศึกษาไม่สามารถแก้ไขงานของบุคคลอื่นได้';
    end if;
    if new.latest_score is distinct from old.latest_score
       or new.extended_due_at is distinct from old.extended_due_at
       or new.status in ('approved', 'revision_requested') then
      raise exception 'นักศึกษาไม่สามารถอนุมัติผลงาน ขยายเวลา หรือแก้ไขคะแนนของตนเองได้';
    end if;
    if old.status = 'approved' then
      raise exception 'งานนี้ตรวจผ่านแล้ว ไม่สามารถเปลี่ยนสถานะได้';
    end if;
  elsif v_role in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    if v_owner_id is distinct from auth.uid() then
      raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขสถานะหรือให้คะแนนได้';
    end if;
  elsif v_role = 'admin'::public.user_role then
    raise exception 'ผู้ดูแลระบบอยู่ในโหมดตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขคะแนนหรือสถานะแทนผู้มอบหมายได้';
  else
    raise exception 'คุณไม่มีสิทธิ์แก้ไขรายการงานนี้';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_assignment_integrity on public.task_assignments;
create trigger trg_guard_task_assignment_integrity
  before update on public.task_assignments
  for each row execute function public.guard_task_assignment_integrity();

create or replace function public.guard_task_submission_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_ta public.task_assignments%rowtype;
  v_t public.tasks%rowtype;
  v_max_ver integer;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเจ้าของงานเท่านั้นที่สามารถส่งงานได้';
  end if;

  select * into v_ta from public.task_assignments where id = new.assignment_id;
  if not found or v_ta.student_id is distinct from auth.uid() then
    raise exception 'คุณไม่มีสิทธิ์ส่งงานแทนนักศึกษาคนอื่น';
  end if;
  if v_ta.status = 'approved' then
    raise exception 'งานนี้ตรวจผ่านแล้ว ไม่สามารถส่งซ้ำได้';
  end if;

  select * into v_t from public.tasks where id = v_ta.task_id;
  if not found then
    raise exception 'ไม่พบข้อมูลงานต้นทาง';
  end if;

  -- Force safe server-authoritative fields
  new.student_id := auth.uid();
  new.status := 'submitted'::public.review_status;
  new.score := null;
  new.feedback := null;
  new.feedback_attachments := '[]'::jsonb;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);
  new.submitted_at := coalesce(new.submitted_at, now());

  select coalesce(max(version_number), 0) into v_max_ver
  from public.task_submissions
  where assignment_id = new.assignment_id;

  if new.version_number is null or new.version_number <= v_max_ver then
    new.version_number := v_max_ver + 1;
  end if;

  if new.submission_url is not null and trim(new.submission_url) <> '' and trim(new.submission_url) !~* '^https?://' then
    raise exception 'ลิงก์ผลงานต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_submission_insert on public.task_submissions;
create trigger trg_guard_task_submission_insert
  before insert on public.task_submissions
  for each row execute function public.guard_task_submission_insert();

create or replace function public.guard_task_submission_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_owner_id uuid;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  select t.mentor_id into v_owner_id
  from public.task_assignments ta
  join public.tasks t on t.id = ta.task_id
  where ta.id = old.assignment_id;

  if v_role = 'student'::public.user_role then
    -- Student may ONLY update note/files/submission_url on their OWN unreviewed submission
    if old.student_id is distinct from auth.uid() then
      raise exception 'คุณไม่มีสิทธิ์แก้ไขงานของนักศึกษาคนอื่น';
    end if;
    if old.reviewed_at is not null or old.reviewed_by is not null or old.score is not null or old.status is distinct from 'submitted'::public.review_status then
      raise exception 'งานนี้ถูกตรวจแล้ว ไม่สามารถแก้ไขเวอร์ชันนี้ได้ กรุณาส่งเป็นเวอร์ชันใหม่';
    end if;
    if new.student_id is distinct from old.student_id
       or new.assignment_id is distinct from old.assignment_id
       or new.version_number is distinct from old.version_number
       or new.score is distinct from old.score
       or new.feedback is distinct from old.feedback
       or new.feedback_attachments is distinct from old.feedback_attachments
       or new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at
       or new.status is distinct from old.status
       or new.is_late is distinct from old.is_late then
      raise exception 'นักศึกษาไม่สามารถแก้ไขคะแนนหรือผลการตรวจผลงานของตนเองได้';
    end if;
  elsif v_role in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    if v_owner_id is distinct from auth.uid() then
      raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถตรวจงานหรือแก้ไขคะแนนได้';
    end if;
  elsif v_role = 'admin'::public.user_role then
    raise exception 'ผู้ดูแลระบบอยู่ในโหมดตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขคะแนนแทนผู้มอบหมายได้';
  else
    raise exception 'คุณไม่มีสิทธิ์แก้ไขข้อมูลการส่งงานนี้';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_submission_integrity on public.task_submissions;
create trigger trg_guard_task_submission_integrity
  before update on public.task_submissions
  for each row execute function public.guard_task_submission_integrity();

-- 6. Storage Buckets & Safe Storage RLS (adds PowerPoint .ppt / .pptx!)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  (
    'task-attachments', 'task-attachments', false, 5242880,
    array[
      'image/jpeg','image/png','image/webp','application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip'
    ]
  ),
  (
    'task-submissions', 'task-submissions', false, 5242880,
    array[
      'image/jpeg','image/png','image/webp','application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip'
    ]
  )
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_verified_admin()
    or (
      public.safe_text_to_uuid((storage.foldername(name))[1]) is not null
      and (
        public.has_active_mentor_match(public.safe_text_to_uuid((storage.foldername(name))[1]))
        or public.has_active_teacher_match(public.safe_text_to_uuid((storage.foldername(name))[1]))
      )
    )
    or (
      bucket_id = 'task-attachments'
      and exists (
        select 1 from public.tasks t
        where public.can_view_task(t.id)
          and position(name in coalesce(t.attachments::text, '')) > 0
      )
    )
    or (
      bucket_id = 'task-submissions'
      and exists (
        select 1 from public.task_submissions ts
        where public.can_access_task_assignment(ts.assignment_id)
          and (
            position(name in coalesce(ts.files::text, '')) > 0
            or position(name in coalesce(ts.feedback_attachments::text, '')) > 0
          )
      )
    )
  );

drop policy if exists "storage_task_insert" on storage.objects;
create policy "storage_task_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('task-attachments', 'task-submissions')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 7. RPC: Mark Assignment In Progress (Student ONLY)
create or replace function public.mark_task_in_progress_secure(p_assignment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ta public.task_assignments%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select * into v_ta from public.task_assignments where id = p_assignment_id for update;
  if not found or v_ta.student_id is distinct from auth.uid() then
    raise exception 'ไม่พบรายการงานของคุณ';
  end if;
  if v_ta.status in ('assigned', 'late') then
    update public.task_assignments
    set status = 'in_progress', updated_at = now()
    where id = p_assignment_id;
  end if;
end;
$$;

-- 8. RPC: Create Task (Mentor or Teacher ONLY; strictly matched students; includes PowerPoint default)
create or replace function public.create_task_secure(
  p_title text,
  p_description text,
  p_priority text default 'medium',
  p_due_at timestamptz default null,
  p_max_score numeric default 10,
  p_assignment_mode text default 'individual',
  p_group_name text default null,
  p_allowed_formats text[] default array['text','image','pdf','word','excel','powerpoint','link']::text[],
  p_allow_resubmission boolean default true,
  p_attachments jsonb default '[]'::jsonb,
  p_assigned_student_ids uuid[] default array[]::uuid[],
  p_round_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_actor_name text;
  v_round_id uuid;
  v_task_id uuid;
  v_assign_id uuid;
  v_stu_id uuid;
  v_mode text;
  v_formats text[];
  v_matched_count integer := 0;
  v_clean_title text := trim(coalesce(p_title, ''));
  v_clean_desc text := trim(coalesce(p_description, ''));
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนมอบหมายงาน';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles where id = auth.uid();

  if v_role not in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    raise exception 'เฉพาะพี่เลี้ยงสถานประกอบการหรือครูนิเทศเท่านั้นที่สามารถมอบหมายงานได้';
  end if;
  if v_clean_title = '' then
    raise exception 'กรุณาระบุหัวข้องาน';
  end if;
  if v_clean_desc = '' then
    raise exception 'กรุณาระบุรายละเอียดงาน';
  end if;
  if p_due_at is null then
    raise exception 'กรุณาระบุวันครบกำหนดส่งงาน';
  end if;
  if p_max_score is null or p_max_score <= 0 then
    raise exception 'คะแนนเต็มต้องมากกว่า 0';
  end if;
  if p_assigned_student_ids is null or coalesce(array_length(p_assigned_student_ids, 1), 0) = 0 then
    raise exception 'กรุณาเลือกนักศึกษาอย่างน้อย 1 คน';
  end if;

  v_round_id := coalesce(
    p_round_id,
    (select id from public.internship_rounds where is_closed = false order by start_date desc limit 1),
    (select id from public.internship_rounds order by start_date desc limit 1)
  );
  if v_round_id is null then
    raise exception 'ไม่พบรอบการฝึกงานในระบบ กรุณาติดต่อผู้ดูแลระบบ';
  end if;

  if v_role = 'mentor'::public.user_role then
    for v_stu_id in select distinct unnest(p_assigned_student_ids) loop
      if not exists (
        select 1 from public.mentor_student_matches msm
        where msm.mentor_id = auth.uid()
          and msm.student_id = v_stu_id
          and msm.status = 'accepted'::public.match_status
      ) then
        raise exception 'ไม่สามารถมอบหมายงานให้นักศึกษาที่ไม่ได้จับคู่ภายใต้การดูแลของคุณได้';
      end if;
      v_matched_count := v_matched_count + 1;
    end loop;
  else
    for v_stu_id in select distinct unnest(p_assigned_student_ids) loop
      if not exists (
        select 1 from public.teacher_student_matches tsm
        where tsm.teacher_id = auth.uid()
          and tsm.student_id = v_stu_id
          and tsm.status = 'accepted'::public.match_status
      ) then
        raise exception 'ไม่สามารถมอบหมายงานให้นักศึกษาที่ไม่ได้จับคู่กับคุณได้';
      end if;
      v_matched_count := v_matched_count + 1;
    end loop;
  end if;

  v_mode := case when p_assignment_mode = 'group' or v_matched_count > 1 then 'group' else 'individual' end;
  v_formats := case
    when p_allowed_formats is null or coalesce(array_length(p_allowed_formats, 1), 0) = 0
      then array['text','image','pdf','word','excel','powerpoint','link']::text[]
    else p_allowed_formats
  end;

  insert into public.tasks (
    mentor_id, round_id, owner_role, assignment_mode, group_name,
    title, description, priority, due_at, max_score,
    allowed_formats, allow_resubmission, attachments
  ) values (
    auth.uid(), v_round_id, v_role::text, v_mode, nullif(trim(coalesce(p_group_name, '')), ''),
    v_clean_title, v_clean_desc, coalesce(nullif(p_priority, ''), 'medium')::public.task_priority,
    p_due_at, p_max_score, v_formats, coalesce(p_allow_resubmission, true), coalesce(p_attachments, '[]'::jsonb)
  ) returning id into v_task_id;

  for v_stu_id in select distinct unnest(p_assigned_student_ids) loop
    insert into public.task_assignments (task_id, student_id, status)
    values (v_task_id, v_stu_id, 'assigned')
    on conflict (task_id, student_id) do nothing
    returning id into v_assign_id;

    if v_assign_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, event_type)
      values (
        v_stu_id,
        case when v_role = 'teacher'::public.user_role
          then 'งานนิเทศใหม่: ' || v_clean_title
          else 'งานใหม่จากพี่เลี้ยง: ' || v_clean_title
        end,
        'โดย ' || coalesce(v_actor_name, 'ผู้มอบหมาย') || ' · กำหนดส่ง ' || to_char(p_due_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.',
        'task',
        '/tasks?assignmentId=' || v_assign_id::text,
        'task_assigned'
      );
    end if;
  end loop;

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    auth.uid(), 'task_created', 'tasks', v_task_id,
    jsonb_build_object('title', v_clean_title, 'owner_role', v_role::text, 'assignment_mode', v_mode, 'student_count', v_matched_count)
  );

  return v_task_id;
end;
$$;

-- 9. RPC: Submit / Edit / Resubmit Task Version (Student ONLY; preserves ALL versions!)
create or replace function public.submit_task_version_secure(
  p_assignment_id uuid,
  p_note text default '',
  p_files jsonb default '[]'::jsonb,
  p_submission_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ta public.task_assignments%rowtype;
  v_t public.tasks%rowtype;
  v_role public.user_role;
  v_student_name text;
  v_next_ver integer;
  v_is_late boolean;
  v_is_resubmit boolean;
  v_new_status text;
  v_sub_id uuid;
  v_clean_note text := trim(coalesce(p_note, ''));
  v_clean_url text := nullif(trim(coalesce(p_submission_url, '')), '');
  v_file_count integer := case when jsonb_typeof(coalesce(p_files, '[]'::jsonb)) = 'array' then jsonb_array_length(coalesce(p_files, '[]'::jsonb)) else 0 end;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งงาน';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_student_name
    from public.profiles where id = auth.uid();

  if v_role is distinct from 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเจ้าของงานเท่านั้นที่สามารถส่งงานได้';
  end if;

  select * into v_ta from public.task_assignments where id = p_assignment_id for update;
  if not found then
    raise exception 'ไม่พบรายการงานที่ได้รับมอบหมาย';
  end if;
  if v_ta.student_id is distinct from auth.uid() then
    raise exception 'คุณไม่มีสิทธิ์ส่งงานแทนนักศึกษาคนอื่น';
  end if;
  if v_ta.status = 'approved' then
    raise exception 'งานนี้ตรวจผ่านแล้ว ไม่สามารถส่งซ้ำได้';
  end if;

  select * into v_t from public.tasks where id = v_ta.task_id;
  if not found then
    raise exception 'ไม่พบข้อมูลงานต้นทาง';
  end if;

  if v_clean_url is not null and v_clean_url !~* '^https?://' then
    raise exception 'ลิงก์ผลงานต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น';
  end if;

  if v_clean_note = '' and v_file_count = 0 and v_clean_url is null then
    raise exception 'กรุณาแนบไฟล์ ระบุข้อความ หรือกรอกลิงก์ผลงานอย่างน้อย 1 อย่าง';
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next_ver
  from public.task_submissions
  where assignment_id = p_assignment_id;

  v_is_resubmit := (v_ta.status = 'revision_requested') or (v_next_ver > 1);

  if v_next_ver > 1 and not coalesce(v_t.allow_resubmission, true) and v_ta.status not in ('revision_requested', 'submitted', 'resubmitted') then
    raise exception 'งานนี้ไม่อนุญาตให้ส่งซ้ำเพิ่มเติม';
  end if;

  v_is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);
  v_new_status := case
    when v_ta.status = 'revision_requested' then 'resubmitted'
    when v_next_ver > 1 then 'resubmitted'
    else 'submitted'
  end;

  insert into public.task_submissions (
    assignment_id, student_id, version_number, note, files, submission_url, is_late, status
  ) values (
    p_assignment_id,
    auth.uid(),
    v_next_ver,
    v_clean_note,
    coalesce(p_files, '[]'::jsonb),
    v_clean_url,
    v_is_late,
    'submitted'::public.review_status
  ) returning id into v_sub_id;

  update public.task_assignments
  set status = v_new_status, updated_at = now()
  where id = p_assignment_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_t.mentor_id,
    case when v_is_resubmit
      then 'นักศึกษาส่งแก้ไขงานแล้ว: ' || v_t.title
      else 'นักศึกษาส่งงานแล้ว: ' || v_t.title
    end,
    coalesce(v_student_name, 'นักศึกษา') || ' ส่งงานเวอร์ชัน ' || v_next_ver::text ||
    case when v_is_late then ' (ส่งงานล่าช้า)' else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    case when v_is_resubmit then 'task_resubmitted' else 'task_submitted' end
  );

  return v_sub_id;
end;
$$;

-- 10. RPC: Review / Grade Task Submission (Owner ONLY; distinct notifications for score, feedback, revision!)
create or replace function public.review_task_submission_secure(
  p_assignment_id uuid,
  p_status text,
  p_score numeric default 0,
  p_feedback text default '',
  p_feedback_attachments jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ta public.task_assignments%rowtype;
  v_t public.tasks%rowtype;
  v_role public.user_role;
  v_actor_name text;
  v_latest_sub_id uuid;
  v_clean_feedback text := nullif(trim(coalesce(p_feedback, '')), '');
  v_review_status public.review_status;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนตรวจงาน';
  end if;
  if p_status is null or p_status not in ('approved', 'revision_requested') then
    raise exception 'สถานะการตรวจงานไม่ถูกต้อง';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles where id = auth.uid();

  if v_role not in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    raise exception 'เฉพาะผู้มอบหมายงาน (พี่เลี้ยง/ครูนิเทศ) เท่านั้นที่สามารถตรวจงานและให้คะแนนได้';
  end if;

  select * into v_ta from public.task_assignments where id = p_assignment_id for update;
  if not found then
    raise exception 'ไม่พบรายการงานที่ระบุ';
  end if;

  select * into v_t from public.tasks where id = v_ta.task_id;
  if not found then
    raise exception 'ไม่พบข้อมูลงานต้นทาง';
  end if;

  if v_t.mentor_id is distinct from auth.uid() then
    raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขคะแนนหรือผลการตรวจได้';
  end if;

  if p_score is null or p_score < 0 or p_score > v_t.max_score then
    raise exception 'คะแนนต้องอยู่ระหว่าง 0 ถึง %', v_t.max_score;
  end if;

  if p_status = 'revision_requested' and v_clean_feedback is null then
    raise exception 'กรุณาระบุข้อเสนอแนะหรือสิ่งที่ต้องการให้นักศึกษาแก้ไข';
  end if;

  select id into v_latest_sub_id
  from public.task_submissions
  where assignment_id = p_assignment_id
  order by version_number desc
  limit 1
  for update;

  if v_latest_sub_id is null then
    raise exception 'นักศึกษายังไม่ได้ส่งงานในรายการนี้';
  end if;

  v_review_status := p_status::public.review_status;

  update public.task_submissions
  set
    status = v_review_status,
    score = p_score,
    feedback = v_clean_feedback,
    feedback_attachments = coalesce(p_feedback_attachments, '[]'::jsonb),
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = v_latest_sub_id;

  update public.task_assignments
  set
    status = case when p_status = 'approved' then 'approved' else 'revision_requested' end,
    latest_score = p_score,
    updated_at = now()
  where id = p_assignment_id;

  -- Notification 1: Graded / Approved OR Revision Requested
  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_ta.student_id,
    case when p_status = 'approved'
      then 'ตรวจงานแล้วและได้รับคะแนน: ' || v_t.title
      else 'ถูกส่งงานกลับให้แก้ไข: ' || v_t.title
    end,
    'โดย ' || coalesce(v_actor_name, 'ผู้ตรวจ') || ' · คะแนน ' || p_score::text || '/' || v_t.max_score::text ||
    case when v_clean_feedback is not null then ' · ' || left(v_clean_feedback, 100) else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    case when p_status = 'approved' then 'task_graded' else 'task_revision_requested' end
  );

  -- Notification 2: Distinct feedback alert when comment is supplied on approved task
  if p_status = 'approved' and v_clean_feedback is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_ta.student_id,
      'ได้รับข้อเสนอแนะ: ' || v_t.title,
      coalesce(v_actor_name, 'ผู้ตรวจ') || ': ' || left(v_clean_feedback, 160),
      'task',
      '/tasks?assignmentId=' || p_assignment_id::text,
      'task_feedback'
    );
  end if;

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'task_reviewed_' || p_status, 'task_assignments', p_assignment_id,
    jsonb_build_object('status', v_ta.status, 'latest_score', v_ta.latest_score),
    jsonb_build_object('status', p_status, 'score', p_score, 'feedback', v_clean_feedback)
  );
end;
$$;

-- 11. RPCs: Extension Requests & Due-Soon Reminders (unchanged signatures + null-safe checks)
create or replace function public.request_task_extension_secure(
  p_assignment_id uuid,
  p_requested_due_at timestamptz,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ta public.task_assignments%rowtype;
  v_t public.tasks%rowtype;
  v_role public.user_role;
  v_student_name text;
  v_clean_reason text := trim(coalesce(p_reason, ''));
  v_ext_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งคำขอขยายเวลา';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_student_name
    from public.profiles where id = auth.uid();

  if v_role is distinct from 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเจ้าของงานเท่านั้นที่ขอขยายเวลาได้';
  end if;
  if p_requested_due_at is null or v_clean_reason = '' then
    raise exception 'กรุณาระบุวันส่งใหม่และเหตุผลที่ขอขยายเวลา';
  end if;

  select * into v_ta from public.task_assignments where id = p_assignment_id for update;
  if not found or v_ta.student_id is distinct from auth.uid() then
    raise exception 'ไม่พบรายการงานของคุณ';
  end if;
  if v_ta.status = 'approved' then
    raise exception 'งานนี้ตรวจผ่านแล้ว ไม่สามารถขอขยายเวลาได้';
  end if;

  if exists (
    select 1 from public.task_extension_requests
    where assignment_id = p_assignment_id and status = 'submitted'::public.review_status
  ) then
    raise exception 'มีคำขอขยายเวลาที่รอพิจารณาอยู่แล้ว';
  end if;

  select * into v_t from public.tasks where id = v_ta.task_id;

  insert into public.task_extension_requests (
    assignment_id, student_id, requested_due_at, reason, status
  ) values (
    p_assignment_id, auth.uid(), p_requested_due_at, v_clean_reason, 'submitted'::public.review_status
  ) returning id into v_ext_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_t.mentor_id,
    'มีคำขอขยายเวลาส่งงาน: ' || v_t.title,
    coalesce(v_student_name, 'นักศึกษา') || ' ขอขยายถึง ' || to_char(p_requested_due_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.',
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    'task_extension_requested'
  );

  return v_ext_id;
end;
$$;

create or replace function public.review_task_extension_secure(
  p_assignment_id uuid,
  p_status text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ta public.task_assignments%rowtype;
  v_t public.tasks%rowtype;
  v_ext public.task_extension_requests%rowtype;
  v_role public.user_role;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected') then
    raise exception 'ผลการพิจารณาไม่ถูกต้อง';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role not in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    raise exception 'เฉพาะผู้มอบหมายงานเท่านั้นที่อนุมัติหรือปฏิเสธคำขอขยายเวลาได้';
  end if;

  select * into v_ta from public.task_assignments where id = p_assignment_id for update;
  if not found then
    raise exception 'ไม่พบรายการงานที่ระบุ';
  end if;

  select * into v_t from public.tasks where id = v_ta.task_id;
  if v_t.mentor_id is distinct from auth.uid() then
    raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถพิจารณาคำขอขยายเวลาได้';
  end if;

  select * into v_ext
  from public.task_extension_requests
  where assignment_id = p_assignment_id and status = 'submitted'::public.review_status
  order by created_at desc
  limit 1
  for update;

  if not found then
    raise exception 'ไม่พบคำขอขยายเวลาที่รอพิจารณา';
  end if;

  update public.task_extension_requests
  set
    status = p_status::public.review_status,
    mentor_note = v_clean_note,
    reviewer_id = auth.uid(),
    reviewed_at = now()
  where id = v_ext.id;

  if p_status = 'approved' then
    update public.task_assignments
    set
      extended_due_at = v_ext.requested_due_at,
      status = case when status = 'late' then 'assigned' else status end,
      updated_at = now()
    where id = p_assignment_id;
  end if;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_ta.student_id,
    case when p_status = 'approved'
      then 'อนุมัติขยายเวลาส่งงาน: ' || v_t.title
      else 'ไม่อนุมัติขยายเวลาส่งงาน: ' || v_t.title
    end,
    coalesce(v_clean_note, 'กำหนดส่งใหม่: ' || to_char(v_ext.requested_due_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.'),
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    'task_extension_' || p_status
  );
end;
$$;

create or replace function public.notify_upcoming_due_tasks()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec record;
  v_count integer := 0;
begin
  if auth.uid() is null then
    return 0;
  end if;

  for v_rec in
    select ta.id as assignment_id, t.title, coalesce(ta.extended_due_at, t.due_at) as effective_due
    from public.task_assignments ta
    join public.tasks t on t.id = ta.task_id
    where ta.student_id = auth.uid()
      and ta.status in ('assigned', 'in_progress', 'revision_requested')
      and coalesce(ta.extended_due_at, t.due_at) > now()
      and coalesce(ta.extended_due_at, t.due_at) <= now() + interval '48 hours'
      and not exists (
        select 1 from public.notifications n
        where n.user_id = auth.uid()
          and n.event_type = 'task_due_soon'
          and n.link_path = '/tasks?assignmentId=' || ta.id::text
          and n.created_at > now() - interval '24 hours'
      )
  loop
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      auth.uid(),
      'งานใกล้ครบกำหนดส่ง: ' || v_rec.title,
      'ครบกำหนด ' || to_char(v_rec.effective_due at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI') || ' น.',
      'task',
      '/tasks?assignmentId=' || v_rec.assignment_id::text,
      'task_due_soon'
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- 12. Ensure all 4 task tables are in Supabase Realtime
do $$
declare tbl text;
begin
  foreach tbl in array array['tasks', 'task_assignments', 'task_submissions', 'task_extension_requests'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- 13. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.can_view_task(uuid) from public, anon;
revoke all on function public.can_access_task_assignment(uuid) from public, anon;
revoke all on function public.is_task_owner(uuid) from public, anon;
revoke all on function public.is_my_task_assignment(uuid) from public, anon;
revoke all on function public.mark_task_in_progress_secure(uuid) from public, anon;
revoke all on function public.create_task_secure(text, text, text, timestamptz, numeric, text, text, text[], boolean, jsonb, uuid[], uuid) from public, anon;
revoke all on function public.submit_task_version_secure(uuid, text, jsonb, text) from public, anon;
revoke all on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb) from public, anon;
revoke all on function public.request_task_extension_secure(uuid, timestamptz, text) from public, anon;
revoke all on function public.review_task_extension_secure(uuid, text, text) from public, anon;
revoke all on function public.notify_upcoming_due_tasks() from public, anon;

grant execute on function public.can_view_task(uuid) to authenticated;
grant execute on function public.can_access_task_assignment(uuid) to authenticated;
grant execute on function public.is_task_owner(uuid) to authenticated;
grant execute on function public.is_my_task_assignment(uuid) to authenticated;
grant execute on function public.mark_task_in_progress_secure(uuid) to authenticated;
grant execute on function public.create_task_secure(text, text, text, timestamptz, numeric, text, text, text[], boolean, jsonb, uuid[], uuid) to authenticated;
grant execute on function public.submit_task_version_secure(uuid, text, jsonb, text) to authenticated;
grant execute on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb) to authenticated;
grant execute on function public.request_task_extension_secure(uuid, timestamptz, text) to authenticated;
grant execute on function public.review_task_extension_secure(uuid, text, text) to authenticated;
grant execute on function public.notify_upcoming_due_tasks() to authenticated;

-- 14. Refresh PostgREST schema cache so API picks up grants/RPCs immediately
notify pgrst, 'reload schema';

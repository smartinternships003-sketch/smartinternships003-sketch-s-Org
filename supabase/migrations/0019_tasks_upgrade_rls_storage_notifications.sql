-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0019: Fix Tasks Visibility Bug (tasks_select RLS unqualified id!),
--                 Strict Role Separation (Student / Mentor / Teacher / Admin),
--                 Real Attachments & Private Storage RLS, Atomic RPCs,
--                 Submission Formats, Feedback Files, Notifications & Realtime
--
-- ROOT CAUSE OF EMPTY STUDENT TASK LIST:
--   0002_rls_and_storage.sql line 157 wrote:
--     exists (select 1 from public.task_assignments ta where ta.task_id = id ...)
--   Inside the subquery, unqualified `id` resolved to `ta.id`, NOT `tasks.id`!
--   So students & teachers received [] from `public.tasks` and the UI hid rows.
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing tasks, task_assignments, task_submissions,
--     task_extension_requests rows and works for already-assigned tasks.
--   - NEVER disables RLS or drops tables/data.
--   - All SECURITY DEFINER functions pin `search_path = public`.
--   - All EXECUTE grants target `authenticated` ONLY (NO anon/public).
-- ============================================================================

-- 1. Non-destructive schema extensions
alter table public.tasks
  add column if not exists owner_role text not null default 'mentor',
  add column if not exists assignment_mode text not null default 'individual',
  add column if not exists group_name text,
  add column if not exists allowed_formats text[] not null default array['text','image','pdf','word','excel','link']::text[],
  add column if not exists allow_resubmission boolean not null default true;

do $$
begin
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

-- Backfill owner_role accurately from existing profiles (for tasks created before 0019)
update public.tasks t
set owner_role = 'teacher'
from public.profiles p
where t.mentor_id = p.id
  and p.role = 'teacher'::public.user_role
  and t.owner_role <> 'teacher';

-- Backfill assignment_mode for existing multi-student tasks
update public.tasks t
set assignment_mode = 'group'
where t.assignment_mode = 'individual'
  and (
    select count(*) from public.task_assignments ta where ta.task_id = t.id
  ) > 1;

alter table public.task_submissions
  add column if not exists submission_url text,
  add column if not exists feedback_attachments jsonb not null default '[]'::jsonb;

alter table public.task_extension_requests
  add column if not exists reviewer_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_tasks_owner_role_created
  on public.tasks (mentor_id, owner_role, created_at desc);

create index if not exists idx_task_assignments_task_student
  on public.task_assignments (task_id, student_id);

create index if not exists idx_task_submissions_assignment_ver
  on public.task_submissions (assignment_id, version_number desc);

create index if not exists idx_task_extensions_assignment_status
  on public.task_extension_requests (assignment_id, status, created_at desc);

-- 2. Safe helper functions (pin search_path = public, prevent UUID cast crashes!)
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
              or (
                -- Mentor can see tasks they own OR (if same matched student) avoid leaking unrelated teacher tasks
                t.mentor_id = auth.uid()
              )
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

-- 3. Strict RLS Policies on tasks, task_assignments, task_submissions, task_extension_requests
--    All writes go through strict SECURITY DEFINER RPCs below (NO direct client bypass!).
alter table public.tasks enable row level security;
alter table public.task_assignments enable row level security;
alter table public.task_submissions enable row level security;
alter table public.task_extension_requests enable row level security;

revoke all on public.tasks from anon;
revoke all on public.task_assignments from anon;
revoke all on public.task_submissions from anon;
revoke all on public.task_extension_requests from anon;

revoke insert, update, delete on public.tasks from authenticated;
revoke insert, update, delete on public.task_assignments from authenticated;
revoke insert, update, delete on public.task_submissions from authenticated;
revoke insert, update, delete on public.task_extension_requests from authenticated;

grant select on public.tasks to authenticated;
grant select on public.task_assignments to authenticated;
grant select on public.task_submissions to authenticated;
grant select on public.task_extension_requests to authenticated;

drop policy if exists "tasks_select" on public.tasks;
drop policy if exists "tasks_mentor_write" on public.tasks;
create policy "tasks_select_authorized" on public.tasks
  for select to authenticated
  using (public.can_view_task(id));

drop policy if exists "ta_select" on public.task_assignments;
drop policy if exists "ta_write" on public.task_assignments;
create policy "ta_select_authorized" on public.task_assignments
  for select to authenticated
  using (public.can_access_task_assignment(id));

drop policy if exists "ts_select" on public.task_submissions;
drop policy if exists "ts_insert" on public.task_submissions;
drop policy if exists "ts_review" on public.task_submissions;
create policy "ts_select_authorized" on public.task_submissions
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

drop policy if exists "ter_access" on public.task_extension_requests;
create policy "ter_select_authorized" on public.task_extension_requests
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

-- 4. Defense-in-depth Triggers preventing self-grading & cross-role tampering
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
    if new.latest_score is distinct from old.latest_score
       or new.extended_due_at is distinct from old.extended_due_at
       or new.status in ('approved', 'revision_requested') then
      raise exception 'นักศึกษาไม่สามารถอนุมัติผลงาน ขยายเวลา หรือแก้ไขคะแนนของตนเองได้';
    end if;
  elsif v_role in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    if v_owner_id is distinct from auth.uid() then
      raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขสถานะหรือให้คะแนนได้';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_assignment_integrity on public.task_assignments;
create trigger trg_guard_task_assignment_integrity
  before update on public.task_assignments
  for each row execute function public.guard_task_assignment_integrity();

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
    raise exception 'นักศึกษาไม่สามารถแก้ไขคะแนนหรือผลการตรวจผลงานของตนเองได้';
  elsif v_role in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    if v_owner_id is distinct from auth.uid() then
      raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถตรวจงานหรือแก้ไขคะแนนได้';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_submission_integrity on public.task_submissions;
create trigger trg_guard_task_submission_integrity
  before update on public.task_submissions
  for each row execute function public.guard_task_submission_integrity();

-- 5. Private Storage Buckets & Safe Storage RLS (images, PDF, Word, Excel, ZIP, max 5 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  (
    'task-attachments', 'task-attachments', false, 5242880,
    array[
      'image/jpeg','image/png','image/webp','application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/zip'
    ]
  ),
  (
    'task-submissions', 'task-submissions', false, 5242880,
    array[
      'image/jpeg','image/png','image/webp','application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/zip'
    ]
  )
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = excluded.allowed_mime_types;

-- Replace unsafe UUID-casting global select policy so task files are accessible
-- strictly to authorized viewers (including students reading mentor/teacher briefs!).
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

-- 6. RPC: Create Task (Mentor or Teacher ONLY; strictly matched students!)
create or replace function public.create_task_secure(
  p_title text,
  p_description text,
  p_priority text default 'medium',
  p_due_at timestamptz default null,
  p_max_score numeric default 10,
  p_assignment_mode text default 'individual',
  p_group_name text default null,
  p_allowed_formats text[] default array['text','image','pdf','word','excel','link']::text[],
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

  -- Strictly verify every student is actively matched with the caller!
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
      then array['text','image','pdf','word','excel','link']::text[]
    else p_allowed_formats
  end;

  insert into public.tasks (
    mentor_id, round_id, owner_role, assignment_mode, group_name,
    title, description, priority, due_at, max_score,
    allowed_formats, allow_resubmission, attachments
  ) values (
    auth.uid(),
    v_round_id,
    v_role::text,
    v_mode,
    nullif(trim(coalesce(p_group_name, '')), ''),
    v_clean_title,
    v_clean_desc,
    coalesce(nullif(p_priority, ''), 'medium')::public.task_priority,
    p_due_at,
    p_max_score,
    v_formats,
    coalesce(p_allow_resubmission, true),
    coalesce(p_attachments, '[]'::jsonb)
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
    auth.uid(),
    'task_created',
    'tasks',
    v_task_id,
    jsonb_build_object(
      'title', v_clean_title,
      'owner_role', v_role::text,
      'assignment_mode', v_mode,
      'student_count', v_matched_count
    )
  );

  return v_task_id;
end;
$$;

-- 7. RPC: Submit Task Version (Assigned Student ONLY; computes is_late server-side!)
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
  if v_ta.student_id <> auth.uid() then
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

  if v_next_ver > 1 and not coalesce(v_t.allow_resubmission, true) and v_ta.status <> 'revision_requested' then
    raise exception 'งานนี้ไม่อนุญาตให้ส่งซ้ำเพิ่มเติม';
  end if;

  v_is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);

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
  set status = 'submitted', updated_at = now()
  where id = p_assignment_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_t.mentor_id,
    'นักศึกษาส่งงานแล้ว: ' || v_t.title,
    coalesce(v_student_name, 'นักศึกษา') || ' ส่งงานเวอร์ชัน ' || v_next_ver::text ||
    case when v_is_late then ' (ส่งล่าช้า)' else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    'task_submitted'
  );

  return v_sub_id;
end;
$$;

-- 8. RPC: Review / Grade Task Submission (Task Owner ONLY; latest version only!)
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

  if v_t.mentor_id <> auth.uid() then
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

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_ta.student_id,
    case when p_status = 'approved'
      then 'ตรวจผ่านแล้ว: ' || v_t.title
      else 'ส่งกลับให้แก้ไข: ' || v_t.title
    end,
    'โดย ' || coalesce(v_actor_name, 'ผู้ตรวจ') || ' · คะแนน ' || p_score::text || '/' || v_t.max_score::text ||
    case when v_clean_feedback is not null then ' · ' || left(v_clean_feedback, 80) else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    case when p_status = 'approved' then 'task_approved' else 'task_revision_requested' end
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    'task_reviewed_' || p_status,
    'task_assignments',
    p_assignment_id,
    jsonb_build_object('status', v_ta.status, 'latest_score', v_ta.latest_score),
    jsonb_build_object('status', p_status, 'score', p_score, 'feedback', v_clean_feedback)
  );
end;
$$;

-- 9. RPC: Request & Review Task Extension (Strict Ownership!)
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
  if not found or v_ta.student_id <> auth.uid() then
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
    'คำขอขยายเวลาส่งงาน: ' || v_t.title,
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
  if v_t.mentor_id <> auth.uid() then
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

-- 10. RPC: Deduplicated due-soon notifications (within 48h for current student)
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
      'ใกล้ถึงกำหนดส่งงาน: ' || v_rec.title,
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

-- 11. Add all 4 task tables to Supabase Realtime publication safely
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

-- 12. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.can_view_task(uuid) from public, anon;
revoke all on function public.can_access_task_assignment(uuid) from public, anon;
revoke all on function public.create_task_secure(text, text, text, timestamptz, numeric, text, text, text[], boolean, jsonb, uuid[], uuid) from public, anon;
revoke all on function public.submit_task_version_secure(uuid, text, jsonb, text) from public, anon;
revoke all on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb) from public, anon;
revoke all on function public.request_task_extension_secure(uuid, timestamptz, text) from public, anon;
revoke all on function public.review_task_extension_secure(uuid, text, text) from public, anon;
revoke all on function public.notify_upcoming_due_tasks() from public, anon;

grant execute on function public.can_view_task(uuid) to authenticated;
grant execute on function public.can_access_task_assignment(uuid) to authenticated;
grant execute on function public.create_task_secure(text, text, text, timestamptz, numeric, text, text, text[], boolean, jsonb, uuid[], uuid) to authenticated;
grant execute on function public.submit_task_version_secure(uuid, text, jsonb, text) to authenticated;
grant execute on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb) to authenticated;
grant execute on function public.request_task_extension_secure(uuid, timestamptz, text) to authenticated;
grant execute on function public.review_task_extension_secure(uuid, text, text) to authenticated;
grant execute on function public.notify_upcoming_due_tasks() to authenticated;

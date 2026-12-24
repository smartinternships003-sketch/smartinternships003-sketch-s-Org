-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0022: Task Review Actions ('approved' / 'revision_requested' /
--                 'info_requested'), Edit Task Details RPC, Legacy Status Sync,
--                 Strict RBAC & RLS Audit, Realtime Publication & Notifications
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing tasks, task_assignments, task_submissions,
--     task_extension_requests, scores, feedback, files, and links.
--   - Does NOT modify `public.review_status` enum destructively (adds
--     `review_action text` column on `task_submissions` instead).
--   - NEVER disables RLS, NEVER grants anon/public, NEVER grants DELETE.
--   - All SECURITY DEFINER functions pin `search_path = public`.
--   - All EXECUTE grants target `authenticated` ONLY.
-- ============================================================================

-- 1. Non-destructive schema extensions
alter table public.task_submissions
  add column if not exists review_action text,
  add column if not exists submission_url text,
  add column if not exists submission_links jsonb not null default '[]'::jsonb,
  add column if not exists feedback_attachments jsonb not null default '[]'::jsonb,
  add column if not exists feedback_links jsonb not null default '[]'::jsonb;

do $$
declare
  v_con text;
begin
  -- Add 'info_requested' to task_assignments.status CHECK constraint safely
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
    check (status in (
      'assigned',
      'in_progress',
      'submitted',
      'resubmitted',
      'revision_requested',
      'info_requested',
      'approved',
      'late'
    ));

  -- Add optional review_action check on task_submissions safely
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.task_submissions'::regclass
      and conname = 'task_submissions_review_action_check'
  ) then
    alter table public.task_submissions
      add constraint task_submissions_review_action_check
      check (review_action is null or review_action in ('approved', 'revision_requested', 'info_requested'));
  end if;
end $$;

-- Backfill review_action for already-reviewed submissions
update public.task_submissions
set review_action = status::text
where review_action is null
  and status::text in ('approved', 'revision_requested');

-- Repair any legacy task_assignments whose status stayed 'assigned'/'in_progress'/'late'
-- even though an unreviewed student submission already exists in task_submissions.
with latest_sub as (
  select
    ts.assignment_id,
    count(*)::int as ver_count,
    (array_agg(ts.reviewed_at order by ts.version_number desc))[1] as latest_reviewed_at
  from public.task_submissions ts
  group by ts.assignment_id
)
update public.task_assignments ta
set
  status = case when ls.ver_count > 1 then 'resubmitted' else 'submitted' end,
  updated_at = now()
from latest_sub ls
where ls.assignment_id = ta.id
  and ls.latest_reviewed_at is null
  and ta.status in ('assigned', 'in_progress', 'late');

-- 2. Re-affirm strict RLS & least-privilege grants (NO DELETE, NO anon/public!)
grant usage on schema public to authenticated;

alter table public.tasks enable row level security;
alter table public.task_assignments enable row level security;
alter table public.task_submissions enable row level security;
alter table public.task_extension_requests enable row level security;

revoke all on public.tasks from anon, public;
revoke all on public.task_assignments from anon, public;
revoke all on public.task_submissions from anon, public;
revoke all on public.task_extension_requests from anon, public;

revoke delete on public.tasks from authenticated;
revoke delete on public.task_assignments from authenticated;
revoke delete on public.task_submissions from authenticated;
revoke delete on public.task_extension_requests from authenticated;

grant select on public.tasks to authenticated;
grant select, update on public.task_assignments to authenticated;
grant select, insert, update on public.task_submissions to authenticated;
grant select, insert, update on public.task_extension_requests to authenticated;

-- Task creation/editing strictly through SECURITY DEFINER RPCs
revoke insert, update on public.tasks from authenticated;
revoke insert on public.task_assignments from authenticated;

-- Ensure SELECT policies cleanly allow owner mentor/teacher, assigned student,
-- matched teacher (read-only on mentor tasks), and verified admins.
drop policy if exists "tasks_select_authorized" on public.tasks;
create policy "tasks_select_authorized" on public.tasks
  for select to authenticated
  using (public.can_view_task(id));

drop policy if exists "ta_select_authorized" on public.task_assignments;
create policy "ta_select_authorized" on public.task_assignments
  for select to authenticated
  using (public.can_access_task_assignment(id));

drop policy if exists "ts_select_authorized" on public.task_submissions;
create policy "ts_select_authorized" on public.task_submissions
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

drop policy if exists "ts_owner_update" on public.task_submissions;
create policy "ts_owner_update" on public.task_submissions
  for update to authenticated
  using (public.is_task_owner(assignment_id) or public.is_my_task_assignment(assignment_id))
  with check (public.is_task_owner(assignment_id) or public.is_my_task_assignment(assignment_id));

drop policy if exists "ter_select_authorized" on public.task_extension_requests;
create policy "ter_select_authorized" on public.task_extension_requests
  for select to authenticated
  using (public.can_access_task_assignment(assignment_id));

-- 3. Tighten defense-in-depth triggers for 'info_requested' & 'review_action'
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
    if old.student_id is distinct from auth.uid() then
      raise exception 'คุณไม่มีสิทธิ์แก้ไขงานของนักศึกษาคนอื่น';
    end if;
    if new.latest_score is distinct from old.latest_score
       or new.extended_due_at is distinct from old.extended_due_at
       or new.status in ('approved', 'revision_requested', 'info_requested') then
      raise exception 'นักศึกษาไม่สามารถอนุมัติผลงาน ขอแก้ไข ขยายเวลา หรือแก้ไขคะแนนของตนเองได้';
    end if;
  elsif v_role in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    if v_owner_id is distinct from auth.uid() then
      raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขสถานะหรือให้คะแนนได้';
    end if;
  elsif v_role = 'admin'::public.user_role then
    raise exception 'ผู้ดูแลระบบอยู่ในโหมดตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขคะแนนแทนผู้มอบหมายได้';
  else
    raise exception 'คุณไม่มีสิทธิ์แก้ไขสถานะงานนี้';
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
       or new.feedback_links is distinct from old.feedback_links
       or new.review_action is distinct from old.review_action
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

-- 4. Update submit_task_version_secure so resubmitting after info_requested works seamlessly
create or replace function public.submit_task_version_secure(
  p_assignment_id uuid,
  p_note text default '',
  p_files jsonb default '[]'::jsonb,
  p_submission_url text default null,
  p_submission_links jsonb default '[]'::jsonb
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
  v_clean_links jsonb;
  v_first_url text;
  v_file_count integer := case
    when jsonb_typeof(coalesce(p_files, '[]'::jsonb)) = 'array' then jsonb_array_length(coalesce(p_files, '[]'::jsonb))
    else 0
  end;
  v_link_count integer := 0;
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

  if v_file_count > 10 then
    raise exception 'สามารถแนบไฟล์ได้ไม่เกิน 10 ไฟล์ต่อการส่งหนึ่งครั้ง';
  end if;

  v_clean_links := public.validate_task_links_jsonb(coalesce(p_submission_links, '[]'::jsonb));
  if jsonb_array_length(v_clean_links) = 0 and nullif(trim(coalesce(p_submission_url, '')), '') is not null then
    v_clean_links := public.validate_task_links_jsonb(
      jsonb_build_array(jsonb_build_object('url', trim(p_submission_url), 'label', trim(p_submission_url)))
    );
  end if;

  v_link_count := jsonb_array_length(v_clean_links);
  v_first_url := case when v_link_count > 0 then v_clean_links->0->>'url' else null end;

  if v_clean_note = '' and v_file_count = 0 and v_link_count = 0 then
    raise exception 'กรุณากรอกข้อความ แนบรูปภาพ แนบไฟล์ หรือเพิ่มลิงก์ผลงานอย่างน้อย 1 รายการ';
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next_ver
  from public.task_submissions
  where assignment_id = p_assignment_id;

  v_is_resubmit := (v_ta.status in ('revision_requested', 'info_requested')) or (v_next_ver > 1);

  if v_next_ver > 1
     and not coalesce(v_t.allow_resubmission, true)
     and v_ta.status not in ('revision_requested', 'info_requested', 'submitted', 'resubmitted') then
    raise exception 'งานนี้ไม่อนุญาตให้ส่งซ้ำเพิ่มเติม';
  end if;

  v_is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);
  v_new_status := case
    when v_ta.status in ('revision_requested', 'info_requested') then 'resubmitted'
    when v_next_ver > 1 then 'resubmitted'
    else 'submitted'
  end;

  insert into public.task_submissions (
    assignment_id, student_id, version_number, note, files,
    submission_url, submission_links, is_late, status
  ) values (
    p_assignment_id,
    auth.uid(),
    v_next_ver,
    v_clean_note,
    coalesce(p_files, '[]'::jsonb),
    v_first_url,
    v_clean_links,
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
      then 'นักศึกษาส่งแก้ไข/ข้อมูลเพิ่มเติมแล้ว: ' || v_t.title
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

-- 5. Update review_task_submission_secure to support 'approved' | 'revision_requested' | 'info_requested'
drop function if exists public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb);

create or replace function public.review_task_submission_secure(
  p_assignment_id uuid,
  p_status text,
  p_score numeric default null,
  p_feedback text default '',
  p_feedback_attachments jsonb default '[]'::jsonb,
  p_feedback_links jsonb default '[]'::jsonb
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
  v_clean_fb_links jsonb;
  v_fb_file_count integer := case
    when jsonb_typeof(coalesce(p_feedback_attachments, '[]'::jsonb)) = 'array' then jsonb_array_length(coalesce(p_feedback_attachments, '[]'::jsonb))
    else 0
  end;
  v_review_status public.review_status;
  v_final_score numeric;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนตรวจงาน';
  end if;
  if p_status is null or p_status not in ('approved', 'revision_requested', 'info_requested') then
    raise exception 'สถานะการตรวจงานไม่ถูกต้อง';
  end if;
  if v_fb_file_count > 10 then
    raise exception 'สามารถแนบไฟล์ตอบกลับได้ไม่เกิน 10 ไฟล์ต่อการตรวจหนึ่งครั้ง';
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
    raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถตรวจงานหรือแก้ไขคะแนนได้';
  end if;

  if p_status = 'approved' then
    if p_score is null or p_score < 0 or p_score > v_t.max_score then
      raise exception 'คะแนนต้องอยู่ระหว่าง 0 ถึง %', v_t.max_score;
    end if;
    v_final_score := p_score;
    v_review_status := 'approved'::public.review_status;
  else
    if v_clean_feedback is null then
      if p_status = 'info_requested' then
        raise exception 'กรุณาระบุข้อมูลหรือหลักฐานที่ต้องการให้นักศึกษาส่งเพิ่มเติม';
      else
        raise exception 'กรุณาระบุข้อเสนอแนะหรือสิ่งที่ต้องการให้นักศึกษาแก้ไข';
      end if;
    end if;
    if p_score is not null and (p_score < 0 or p_score > v_t.max_score) then
      raise exception 'คะแนนต้องอยู่ระหว่าง 0 ถึง %', v_t.max_score;
    end if;
    v_final_score := case when p_status = 'info_requested' then null else p_score end;
    v_review_status := 'revision_requested'::public.review_status;
  end if;

  v_clean_fb_links := public.validate_task_links_jsonb(coalesce(p_feedback_links, '[]'::jsonb));

  select id into v_latest_sub_id
  from public.task_submissions
  where assignment_id = p_assignment_id
  order by version_number desc
  limit 1
  for update;

  if v_latest_sub_id is null then
    raise exception 'ไม่พบข้อมูลการส่งงานในรายการนี้ (นักศึกษายังไม่ได้ส่งงาน)';
  end if;

  update public.task_submissions
  set
    status = v_review_status,
    review_action = p_status,
    score = case when v_final_score is not null then v_final_score else score end,
    feedback = v_clean_feedback,
    feedback_attachments = coalesce(p_feedback_attachments, '[]'::jsonb),
    feedback_links = v_clean_fb_links,
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = v_latest_sub_id;

  update public.task_assignments
  set
    status = p_status,
    latest_score = case when v_final_score is not null then v_final_score else latest_score end,
    updated_at = now()
  where id = p_assignment_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_ta.student_id,
    case
      when p_status = 'approved' then 'ตรวจงานแล้วและได้รับคะแนน: ' || v_t.title
      when p_status = 'info_requested' then 'ผู้ตรวจขอข้อมูล/หลักฐานเพิ่มเติม: ' || v_t.title
      else 'ถูกส่งงานกลับให้แก้ไข: ' || v_t.title
    end,
    'โดย ' || coalesce(v_actor_name, 'ผู้ตรวจ') ||
    case when v_final_score is not null then ' · คะแนน ' || v_final_score::text || '/' || v_t.max_score::text else '' end ||
    case when v_clean_feedback is not null then ' · ' || left(v_clean_feedback, 120) else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    case
      when p_status = 'approved' then 'task_graded'
      when p_status = 'info_requested' then 'task_info_requested'
      else 'task_revision_requested'
    end
  );

  if p_status = 'approved' and (v_clean_feedback is not null or v_fb_file_count > 0 or jsonb_array_length(v_clean_fb_links) > 0) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_ta.student_id,
      'ได้รับข้อเสนอแนะ: ' || v_t.title,
      coalesce(v_actor_name, 'ผู้ตรวจ') || ': ' ||
      coalesce(left(v_clean_feedback, 160), 'มีไฟล์หรือลิงก์ตอบกลับจากผู้ตรวจ'),
      'task',
      '/tasks?assignmentId=' || p_assignment_id::text,
      'task_feedback'
    );
  end if;

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'task_reviewed_' || p_status, 'task_assignments', p_assignment_id,
    jsonb_build_object('status', v_ta.status, 'latest_score', v_ta.latest_score),
    jsonb_build_object('status', p_status, 'score', v_final_score, 'feedback', v_clean_feedback, 'feedback_link_count', jsonb_array_length(v_clean_fb_links))
  );
end;
$$;

-- 6. New RPC: update_task_details_secure (Owner Mentor/Teacher ONLY)
create or replace function public.update_task_details_secure(
  p_task_id uuid,
  p_title text,
  p_description text,
  p_priority text default 'medium',
  p_due_at timestamptz default null,
  p_max_score numeric default null,
  p_allow_resubmission boolean default true,
  p_group_name text default null,
  p_attachments jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t public.tasks%rowtype;
  v_role public.user_role;
  v_actor_name text;
  v_clean_title text := trim(coalesce(p_title, ''));
  v_clean_desc text := trim(coalesce(p_description, ''));
  v_max_awarded numeric := 0;
  v_priority public.task_priority;
  v_ta record;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนแก้ไขรายละเอียดงาน';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles where id = auth.uid();

  if v_role not in ('mentor'::public.user_role, 'teacher'::public.user_role) then
    raise exception 'เฉพาะผู้มอบหมายงาน (พี่เลี้ยง/ครูนิเทศ) เท่านั้นที่สามารถแก้ไขรายละเอียดงานได้';
  end if;

  select * into v_t from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'ไม่พบข้อมูลงานที่ต้องการแก้ไข';
  end if;

  if v_t.mentor_id is distinct from auth.uid() then
    raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขรายละเอียดงานได้';
  end if;

  if v_clean_title = '' or v_clean_desc = '' then
    raise exception 'กรุณาระบุหัวข้องานและรายละเอียดงานให้ครบถ้วน';
  end if;

  if p_max_score is not null then
    if p_max_score <= 0 then
      raise exception 'คะแนนเต็มต้องมากกว่า 0';
    end if;
    select coalesce(max(latest_score), 0) into v_max_awarded
    from public.task_assignments
    where task_id = p_task_id and latest_score is not null;
    if p_max_score < v_max_awarded then
      raise exception 'ไม่สามารถลดคะแนนเต็มต่ำกว่าคะแนนที่ให้ไปแล้ว (%)', v_max_awarded;
    end if;
  end if;

  v_priority := case
    when p_priority in ('low', 'medium', 'high', 'urgent') then p_priority::public.task_priority
    else v_t.priority
  end;

  update public.tasks
  set
    title = v_clean_title,
    description = v_clean_desc,
    priority = v_priority,
    due_at = coalesce(p_due_at, due_at),
    max_score = coalesce(p_max_score, max_score),
    allow_resubmission = coalesce(p_allow_resubmission, allow_resubmission),
    group_name = case when assignment_mode = 'group' then nullif(trim(coalesce(p_group_name, '')), '') else group_name end,
    attachments = case when p_attachments is not null then p_attachments else attachments end,
    updated_at = now()
  where id = p_task_id;

  -- Notify assigned students of updated task details
  for v_ta in
    select id, student_id from public.task_assignments where task_id = p_task_id
  loop
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_ta.student_id,
      'อัปเดตรายละเอียดงาน: ' || v_clean_title,
      'โดย ' || coalesce(v_actor_name, 'ผู้มอบหมายงาน') || ' กรุณาตรวจสอบรายละเอียดหรือกำหนดส่งล่าสุด',
      'task',
      '/tasks?assignmentId=' || v_ta.id::text,
      'task_updated'
    );
  end loop;

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'task_updated', 'tasks', p_task_id,
    jsonb_build_object('title', v_t.title, 'due_at', v_t.due_at, 'max_score', v_t.max_score),
    jsonb_build_object('title', v_clean_title, 'due_at', coalesce(p_due_at, v_t.due_at), 'max_score', coalesce(p_max_score, v_t.max_score))
  );
end;
$$;

-- 7. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.submit_task_version_secure(uuid, text, jsonb, text, jsonb) from public, anon;
revoke all on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb) from public, anon;
revoke all on function public.update_task_details_secure(uuid, text, text, text, timestamptz, numeric, boolean, text, jsonb) from public, anon;

grant execute on function public.submit_task_version_secure(uuid, text, jsonb, text, jsonb) to authenticated;
grant execute on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb) to authenticated;
grant execute on function public.update_task_details_secure(uuid, text, text, text, timestamptz, numeric, boolean, text, jsonb) to authenticated;

-- 8. Ensure realtime publication includes task & notification tables (idempotent)
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array['tasks', 'task_assignments', 'task_submissions', 'task_extension_requests', 'notifications'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', v_tbl);
    exception when duplicate_object or undefined_object then
      null;
    end;
  end loop;
end $$;

-- 9. Reload PostgREST schema cache
notify pgrst, 'reload schema';

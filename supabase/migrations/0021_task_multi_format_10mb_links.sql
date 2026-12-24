-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0021: Multi-Format Task Submissions & Feedback
--                 (Multiple Images, Documents incl. TXT/ZIP, Multiple Links, Text),
--                 10 MB per File & Max 10 Files per Submission,
--                 Private Storage + Signed URLs + Strict RLS Preserved
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing task_submissions, submission_url, files, scores.
--   - NEVER disables RLS, NEVER makes buckets public, NEVER drops tables/data.
--   - All SECURITY DEFINER functions pin `search_path = public`.
--   - All EXECUTE grants target `authenticated` ONLY (NO anon/public).
-- ============================================================================

-- 1. Non-destructive schema extensions for multiple links (submission + feedback)
alter table public.task_submissions
  add column if not exists submission_url text,
  add column if not exists submission_links jsonb not null default '[]'::jsonb,
  add column if not exists feedback_attachments jsonb not null default '[]'::jsonb,
  add column if not exists feedback_links jsonb not null default '[]'::jsonb;

-- Backfill legacy single submission_url into submission_links (non-destructive)
update public.task_submissions
set submission_links = jsonb_build_array(
  jsonb_build_object(
    'url', trim(submission_url),
    'label', trim(submission_url)
  )
)
where nullif(trim(coalesce(submission_url, '')), '') is not null
  and (submission_links is null or submission_links = '[]'::jsonb);

-- Helper to validate a JSONB array of links [{ url, label? }] safely
create or replace function public.validate_task_links_jsonb(p_links jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_elem jsonb;
  v_url text;
  v_label text;
  v_result jsonb := '[]'::jsonb;
begin
  if p_links is null or jsonb_typeof(p_links) <> 'array' then
    return '[]'::jsonb;
  end if;

  if jsonb_array_length(p_links) > 20 then
    raise exception 'สามารถแนบลิงก์ได้ไม่เกิน 20 ลิงก์ต่อการส่งหนึ่งครั้ง';
  end if;

  for v_elem in select * from jsonb_array_elements(p_links) loop
    if jsonb_typeof(v_elem) = 'string' then
      v_url := trim(both '"' from v_elem::text);
      v_label := v_url;
    elsif jsonb_typeof(v_elem) = 'object' then
      v_url := trim(coalesce(v_elem->>'url', ''));
      v_label := nullif(trim(coalesce(v_elem->>'label', '')), '');
    else
      v_url := '';
    end if;

    if v_url <> '' then
      if v_url !~* '^https?://' then
        raise exception 'ลิงก์ "%" ไม่ถูกต้อง กรุณาขึ้นต้นด้วย https:// หรือ http:// เท่านั้น', left(v_url, 80);
      end if;
      v_result := v_result || jsonb_build_array(
        jsonb_build_object(
          'url', v_url,
          'label', coalesce(v_label, v_url)
        )
      );
    end if;
  end loop;

  return v_result;
end;
$$;

-- 2. Private Storage Buckets: 10 MB limit + Images, PDF, Word, Excel, PowerPoint, TXT, ZIP
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  (
    'task-attachments', 'task-attachments', false, 10485760,
    array[
      'image/jpeg','image/png','image/webp',
      'application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain',
      'application/zip','application/x-zip-compressed'
    ]
  ),
  (
    'task-submissions', 'task-submissions', false, 10485760,
    array[
      'image/jpeg','image/png','image/webp',
      'application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain',
      'application/zip','application/x-zip-compressed'
    ]
  )
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

-- Ensure authorized private Storage RLS (re-affirmed cleanly, no public bucket!)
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

-- 3. Re-affirm least-privilege table grants on task_submissions (NO DELETE, NO anon!)
grant select, insert, update on public.task_submissions to authenticated;
revoke delete on public.task_submissions from authenticated;
revoke all on public.task_submissions from anon, public;

-- 4. Update INSERT guard trigger to validate max 10 files & multiple links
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
  v_clean_links jsonb;
  v_file_count integer := 0;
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

  -- Validate links array safely
  v_clean_links := public.validate_task_links_jsonb(coalesce(new.submission_links, '[]'::jsonb));
  if jsonb_array_length(v_clean_links) = 0 and nullif(trim(coalesce(new.submission_url, '')), '') is not null then
    v_clean_links := public.validate_task_links_jsonb(
      jsonb_build_array(jsonb_build_object('url', trim(new.submission_url), 'label', trim(new.submission_url)))
    );
  end if;

  v_file_count := case
    when jsonb_typeof(coalesce(new.files, '[]'::jsonb)) = 'array' then jsonb_array_length(coalesce(new.files, '[]'::jsonb))
    else 0
  end;
  if v_file_count > 10 then
    raise exception 'สามารถแนบไฟล์ได้ไม่เกิน 10 ไฟล์ต่อการส่งหนึ่งครั้ง';
  end if;

  -- Force server-authoritative fields
  new.student_id := auth.uid();
  new.status := 'submitted'::public.review_status;
  new.score := null;
  new.feedback := null;
  new.feedback_attachments := '[]'::jsonb;
  new.feedback_links := '[]'::jsonb;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.submission_links := v_clean_links;
  new.submission_url := case
    when jsonb_array_length(v_clean_links) > 0 then v_clean_links->0->>'url'
    else null
  end;
  new.is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);
  new.submitted_at := coalesce(new.submitted_at, now());

  select coalesce(max(version_number), 0) into v_max_ver
  from public.task_submissions
  where assignment_id = new.assignment_id;

  if new.version_number is null or new.version_number <= v_max_ver then
    new.version_number := v_max_ver + 1;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_task_submission_insert on public.task_submissions;
create trigger trg_guard_task_submission_insert
  before insert on public.task_submissions
  for each row execute function public.guard_task_submission_insert();

-- Update UPDATE guard trigger so students cannot alter feedback_links either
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

-- 5. Update submit_task_version_secure RPC to support multiple links + max 10 files
drop function if exists public.submit_task_version_secure(uuid, text, jsonb, text);
drop function if exists public.submit_task_version_secure(uuid, text, jsonb, text, jsonb);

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

  v_is_resubmit := (v_ta.status = 'revision_requested') or (v_next_ver > 1);

  if v_next_ver > 1
     and not coalesce(v_t.allow_resubmission, true)
     and v_ta.status not in ('revision_requested', 'submitted', 'resubmitted') then
    raise exception 'งานนี้ไม่อนุญาตให้ส่งซ้ำเพิ่มเติม';
  end if;

  v_is_late := now() > coalesce(v_ta.extended_due_at, v_t.due_at);
  v_new_status := case
    when v_ta.status = 'revision_requested' then 'resubmitted'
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

-- 6. Update review_task_submission_secure RPC to support multiple feedback files + links
drop function if exists public.review_task_submission_secure(uuid, text, numeric, text, jsonb);
drop function if exists public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb);

create or replace function public.review_task_submission_secure(
  p_assignment_id uuid,
  p_status text,
  p_score numeric default 0,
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
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนตรวจงาน';
  end if;
  if p_status is null or p_status not in ('approved', 'revision_requested') then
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
    raise exception 'เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถแก้ไขคะแนนหรือผลการตรวจได้';
  end if;

  if p_score is null or p_score < 0 or p_score > v_t.max_score then
    raise exception 'คะแนนต้องอยู่ระหว่าง 0 ถึง %', v_t.max_score;
  end if;

  if p_status = 'revision_requested' and v_clean_feedback is null then
    raise exception 'กรุณาระบุข้อเสนอแนะหรือสิ่งที่ต้องการให้นักศึกษาแก้ไข';
  end if;

  v_clean_fb_links := public.validate_task_links_jsonb(coalesce(p_feedback_links, '[]'::jsonb));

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
    feedback_links = v_clean_fb_links,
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
      then 'ตรวจงานแล้วและได้รับคะแนน: ' || v_t.title
      else 'ถูกส่งงานกลับให้แก้ไข: ' || v_t.title
    end,
    'โดย ' || coalesce(v_actor_name, 'ผู้ตรวจ') || ' · คะแนน ' || p_score::text || '/' || v_t.max_score::text ||
    case when v_clean_feedback is not null then ' · ' || left(v_clean_feedback, 100) else '' end,
    'task',
    '/tasks?assignmentId=' || p_assignment_id::text,
    case when p_status = 'approved' then 'task_graded' else 'task_revision_requested' end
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
    jsonb_build_object('status', p_status, 'score', p_score, 'feedback', v_clean_feedback, 'feedback_link_count', jsonb_array_length(v_clean_fb_links))
  );
end;
$$;

-- 7. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.validate_task_links_jsonb(jsonb) from public, anon;
revoke all on function public.submit_task_version_secure(uuid, text, jsonb, text, jsonb) from public, anon;
revoke all on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb) from public, anon;

grant execute on function public.validate_task_links_jsonb(jsonb) to authenticated;
grant execute on function public.submit_task_version_secure(uuid, text, jsonb, text, jsonb) to authenticated;
grant execute on function public.review_task_submission_secure(uuid, text, numeric, text, jsonb, jsonb) to authenticated;

-- 8. Reload PostgREST schema cache
notify pgrst, 'reload schema';

-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0023: Fix Private Storage Access for Task Submissions/Attachments,
--                 Exact JSONB Path Matching (Legacy-Safe), MP4/CSV Support,
--                 Strict Role-Based Storage RLS (NO Public Bucket!)
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing files, buckets, tasks, task_assignments,
--     task_submissions, feedback, and scores.
--   - Keeps ALL storage buckets strictly PRIVATE (public = false).
--   - Keeps 10 MB (10485760 bytes) file limit (supports existing 4.48 MB files).
--   - Adds video/mp4, video/webm, video/quicktime, text/csv MIME types.
--   - NEVER disables RLS, NEVER grants anon/public, NEVER grants DELETE.
--   - All SECURITY DEFINER functions pin `set search_path = public`.
-- ============================================================================

-- 1. Helper: Normalize storage object path (trim whitespace & leading '/')
create or replace function public.normalize_storage_path(p_path text)
returns text
language sql
immutable
as $$
  select ltrim(trim(coalesce(p_path, '')), '/');
$$;

-- 2. Helper: Safely check whether a jsonb attachment array contains an exact
--    normalized storage path (supports legacy keys: path, file_path, storagePath,
--    storage_path, or plain string elements; immune to substring spoofing).
create or replace function public.task_json_has_storage_path(
  p_json jsonb,
  p_target_path text
)
returns boolean
language plpgsql
immutable
as $$
declare
  v_target text := public.normalize_storage_path(p_target_path);
  v_elem jsonb;
  v_candidate text;
begin
  if v_target = '' or p_json is null or jsonb_typeof(p_json) <> 'array' then
    return false;
  end if;

  for v_elem in select * from jsonb_array_elements(p_json) loop
    if jsonb_typeof(v_elem) = 'string' then
      v_candidate := public.normalize_storage_path(v_elem #>> '{}');
      if v_candidate = v_target then
        return true;
      end if;
    elsif jsonb_typeof(v_elem) = 'object' then
      v_candidate := public.normalize_storage_path(
        coalesce(
          v_elem->>'path',
          v_elem->>'file_path',
          v_elem->>'storagePath',
          v_elem->>'storage_path',
          ''
        )
      );
      if v_candidate = v_target then
        return true;
      end if;
    end if;
  end loop;

  return false;
end;
$$;

-- 3. SECURITY DEFINER Storage Read Authorization Helper
--    Allows:
--      - File folder owner (`<uid>/...`)
--      - Verified Admin / Super Admin
--      - Active matched Mentor or Teacher for `<student_uid>/...`
--      - Task owner (Mentor/Teacher), assigned Student, matched Teacher/Mentor,
--        or verified Admin for exact referenced paths in `task-attachments`
--        and `task-submissions` (including legacy files even if match ended later).
--    Blocks:
--      - Anonymous users & unrelated authenticated users even if they know the path.
create or replace function public.can_read_storage_object(
  p_bucket_id text,
  p_name text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := public.normalize_storage_path(p_name);
  v_folder_text text;
  v_folder_uid uuid;
begin
  if v_uid is null or v_clean = '' then
    return false;
  end if;

  -- Folder owner can always read their own files
  v_folder_text := (storage.foldername(v_clean))[1];
  if v_folder_text = v_uid::text then
    return true;
  end if;

  -- Verified Admin / Super Admin
  if public.is_verified_admin() or public.is_verified_super_admin() then
    return true;
  end if;

  -- Exact path checks for task-attachments (students reading mentor/teacher briefs, etc.)
  if p_bucket_id = 'task-attachments' then
    if exists (
      select 1
      from public.tasks t
      where public.task_json_has_storage_path(t.attachments, v_clean)
        and (
          t.mentor_id = v_uid
          or exists (
            select 1
            from public.task_assignments ta
            where ta.task_id = t.id
              and (
                ta.student_id = v_uid
                or public.has_active_teacher_match(ta.student_id)
                or public.has_active_mentor_match(ta.student_id)
              )
          )
        )
    ) then
      return true;
    end if;
    return false;
  end if;

  -- Exact path checks for task-submissions (student work & reviewer feedback files)
  if p_bucket_id = 'task-submissions' then
    if exists (
      select 1
      from public.task_submissions ts
      join public.task_assignments ta on ta.id = ts.assignment_id
      join public.tasks t on t.id = ta.task_id
      where (
        public.task_json_has_storage_path(ts.files, v_clean)
        or public.task_json_has_storage_path(ts.feedback_attachments, v_clean)
      )
      and (
        ta.student_id = v_uid
        or t.mentor_id = v_uid
        or public.has_active_teacher_match(ta.student_id)
        or public.has_active_mentor_match(ta.student_id)
      )
    ) then
      return true;
    end if;
    return false;
  end if;

  -- Preserve active mentor/teacher access to student folders for other private buckets
  v_folder_uid := public.safe_text_to_uuid(v_folder_text);
  if v_folder_uid is not null then
    if public.has_active_mentor_match(v_folder_uid) or public.has_active_teacher_match(v_folder_uid) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

-- 4. Private Storage Buckets: keep `public = false`, 10 MB limit, add MP4/WEBM/MOV/CSV
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  (
    'task-attachments', 'task-attachments', false, 10485760,
    array[
      'image/jpeg','image/png','image/webp',
      'application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain','text/csv',
      'application/zip','application/x-zip-compressed',
      'video/mp4','video/webm','video/quicktime'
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
      'text/plain','text/csv',
      'application/zip','application/x-zip-compressed',
      'video/mp4','video/webm','video/quicktime'
    ]
  )
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

-- 5. Replace Storage SELECT Policy cleanly (NO public access, NO anonymous access)
drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (public.can_read_storage_object(bucket_id, name));

-- Ensure task upload policy remains strictly folder-isolated to authenticated owner
drop policy if exists "storage_task_insert" on storage.objects;
create policy "storage_task_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('task-attachments', 'task-submissions')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 6. Strict EXECUTE grants (authenticated ONLY; NO anon/public)
revoke all on function public.normalize_storage_path(text) from public, anon;
revoke all on function public.task_json_has_storage_path(jsonb, text) from public, anon;
revoke all on function public.can_read_storage_object(text, text) from public, anon;

grant execute on function public.normalize_storage_path(text) to authenticated;
grant execute on function public.task_json_has_storage_path(jsonb, text) to authenticated;
grant execute on function public.can_read_storage_object(text, text) to authenticated;

-- 7. Reload PostgREST schema cache
notify pgrst, 'reload schema';

-- ============================================================================
-- Optional Read-Only Diagnostic Query (run separately in SQL Editor if needed
-- to verify the existing 4.48 MB file in task "ทดสอบ"):
--
--   select
--     t.title,
--     ta.student_id,
--     t.mentor_id,
--     ts.version_number,
--     ts.submitted_at,
--     f->>'name' as file_name,
--     f->>'path' as file_path,
--     f->>'mime' as mime_type,
--     (f->>'size')::bigint as file_size_bytes,
--     so.bucket_id as actual_bucket,
--     so.name as actual_object_name,
--     (so.metadata->>'size')::bigint as actual_storage_bytes
--   from public.tasks t
--   join public.task_assignments ta on ta.task_id = t.id
--   join public.task_submissions ts on ts.assignment_id = ta.id
--   cross join lateral jsonb_array_elements(coalesce(ts.files, '[]'::jsonb)) f
--   left join storage.objects so
--     on so.bucket_id = 'task-submissions'
--    and public.normalize_storage_path(so.name) = public.normalize_storage_path(coalesce(f->>'path', f->>'file_path'))
--   where t.title ilike '%ทดสอบ%'
--   order by ts.submitted_at desc;
-- ============================================================================

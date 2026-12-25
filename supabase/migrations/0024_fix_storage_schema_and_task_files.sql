-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0024: Self-Contained Private Storage RLS Fix (Eliminates Policy
--                 Schema/Function/Type Mismatches Causing Storage Errors)
--
-- Non-destructive & idempotent:
--   - Preserves ALL existing files, buckets, tasks, assignments, submissions,
--     feedback, and scores.
--   - Keeps ALL storage buckets strictly PRIVATE (public = false).
--   - NEVER modifies `storage.migrations`, NEVER drops tables, NEVER disables
--     RLS, NEVER grants anon/public, NEVER grants DELETE.
--   - Makes `storage_authorized_select` 100% SELF-CONTAINED so it cannot fail
--     with 42883/42703/42804/22P02 even if an earlier helper function or JSON
--     column type differs across environments.
--   - All SECURITY DEFINER functions pin `set search_path = public, storage`.
-- ============================================================================

-- 1. Non-destructively ensure referenced columns exist on task_submissions
alter table public.task_submissions
  add column if not exists review_action text,
  add column if not exists submission_url text,
  add column if not exists submission_links jsonb not null default '[]'::jsonb,
  add column if not exists feedback_attachments jsonb not null default '[]'::jsonb,
  add column if not exists feedback_links jsonb not null default '[]'::jsonb;

-- 2. Helper: Normalize storage object path (trim whitespace, strip leading '/',
--    strip redundant '<bucket>/' prefix if accidentally stored by legacy code).
create or replace function public.normalize_storage_path(p_path text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_clean text := ltrim(trim(coalesce(p_path, '')), '/');
begin
  if v_clean = '' then
    return '';
  end if;
  if v_clean like 'task-submissions/%' then
    v_clean := substr(v_clean, length('task-submissions/') + 1);
  elsif v_clean like 'task-attachments/%' then
    v_clean := substr(v_clean, length('task-attachments/') + 1);
  end if;
  return ltrim(trim(v_clean), '/');
end;
$$;

-- 3. Helper: Regex-guarded UUID cast (never raises 22P02)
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

-- 4. Helper: Exact normalized path match in JSON/JSONB attachment arrays
--    (supports path, file_path, storagePath, storage_path, or string entries;
--     safe against null/non-array/malformed values and immune to substring spoofing).
create or replace function public.task_json_has_storage_path(
  p_json jsonb,
  p_target_path text
)
returns boolean
language plpgsql
immutable
set search_path = public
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

-- 5. 100% SELF-CONTAINED SECURITY DEFINER Storage Read Authorization Helper
--    Queries base tables directly (no fragile dependency on older helper funcs!)
--    Uses to_jsonb(...) and ::text casts to avoid type mismatch errors.
create or replace function public.can_read_storage_object(
  p_bucket_id text,
  p_name text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := public.normalize_storage_path(p_name);
  v_raw_clean text := ltrim(trim(coalesce(p_name, '')), '/');
  v_folder_text text;
  v_folder_uid uuid;
  v_is_verified_admin boolean := false;
begin
  if v_uid is null or v_raw_clean = '' then
    return false;
  end if;

  -- Folder owner (`<uid>/...`) can always read their own files
  v_folder_text := (storage.foldername(v_raw_clean))[1];
  if v_folder_text = v_uid::text then
    return true;
  end if;

  -- Verified Admin or Super Admin (inline check; no external helper dependency)
  select exists (
    select 1
    from public.profiles p
    where p.id = v_uid
      and p.account_status::text = 'approved'
      and p.email_verified_at is not null
      and (p.role::text = 'admin' or coalesce(p.is_super_admin, false) = true)
  ) into v_is_verified_admin;

  if v_is_verified_admin then
    return true;
  end if;

  -- Private bucket: task-attachments (task briefs & examples)
  if p_bucket_id = 'task-attachments' then
    return exists (
      select 1
      from public.tasks t
      where (
        public.task_json_has_storage_path(to_jsonb(t.attachments), v_clean)
        or public.task_json_has_storage_path(to_jsonb(t.attachments), v_raw_clean)
      )
      and (
        t.mentor_id = v_uid
        or exists (
          select 1
          from public.task_assignments ta
          where ta.task_id = t.id
            and (
              ta.student_id = v_uid
              or exists (
                select 1 from public.mentor_student_matches msm
                where msm.student_id = ta.student_id
                  and msm.mentor_id = v_uid
                  and msm.status::text = 'accepted'
              )
              or exists (
                select 1 from public.teacher_student_matches tsm
                where tsm.student_id = ta.student_id
                  and tsm.teacher_id = v_uid
                  and tsm.status::text = 'accepted'
              )
            )
        )
      )
    );
  end if;

  -- Private bucket: task-submissions (student submissions & reviewer feedback)
  if p_bucket_id = 'task-submissions' then
    return exists (
      select 1
      from public.task_submissions ts
      join public.task_assignments ta on ta.id = ts.assignment_id
      join public.tasks t on t.id = ta.task_id
      where (
        public.task_json_has_storage_path(to_jsonb(ts.files), v_clean)
        or public.task_json_has_storage_path(to_jsonb(ts.files), v_raw_clean)
        or public.task_json_has_storage_path(to_jsonb(ts.feedback_attachments), v_clean)
        or public.task_json_has_storage_path(to_jsonb(ts.feedback_attachments), v_raw_clean)
      )
      and (
        ta.student_id = v_uid
        or t.mentor_id = v_uid
        or exists (
          select 1 from public.mentor_student_matches msm
          where msm.student_id = ta.student_id
            and msm.mentor_id = v_uid
            and msm.status::text = 'accepted'
        )
        or exists (
          select 1 from public.teacher_student_matches tsm
          where tsm.student_id = ta.student_id
            and tsm.teacher_id = v_uid
            and tsm.status::text = 'accepted'
        )
      )
    );
  end if;

  -- Keep dedicated evidence buckets isolated to their own policies
  if p_bucket_id in ('ticket-evidence', 'attendance-evidence', 'leave-evidence') then
    return false;
  end if;

  -- Preserve active mentor/teacher access to student folders for other private buckets
  v_folder_uid := public.safe_text_to_uuid(v_folder_text);
  if v_folder_uid is not null then
    return exists (
      select 1 from public.mentor_student_matches msm
      where msm.student_id = v_folder_uid
        and msm.mentor_id = v_uid
        and msm.status::text = 'accepted'
    ) or exists (
      select 1 from public.teacher_student_matches tsm
      where tsm.student_id = v_folder_uid
        and tsm.teacher_id = v_uid
        and tsm.status::text = 'accepted'
    );
  end if;

  return false;
end;
$$;

-- 6. Ensure private task buckets keep `public = false`, 10 MB limit, full MIME list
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

-- 7. Replace `storage_authorized_select` cleanly with the self-contained helper
drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (public.can_read_storage_object(bucket_id, name));

-- Ensure task upload policy stays strictly folder-isolated
drop policy if exists "storage_task_insert" on storage.objects;
create policy "storage_task_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('task-attachments', 'task-submissions')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 8. Least-privilege grants (authenticated ONLY; NO anon/public; NO DELETE)
grant usage on schema public to authenticated;

revoke all on function public.normalize_storage_path(text) from public, anon;
revoke all on function public.safe_text_to_uuid(text) from public, anon;
revoke all on function public.task_json_has_storage_path(jsonb, text) from public, anon;
revoke all on function public.can_read_storage_object(text, text) from public, anon;

grant execute on function public.normalize_storage_path(text) to authenticated;
grant execute on function public.safe_text_to_uuid(text) to authenticated;
grant execute on function public.task_json_has_storage_path(jsonb, text) to authenticated;
grant execute on function public.can_read_storage_object(text, text) to authenticated;

-- 9. Refresh PostgREST schema cache
notify pgrst, 'reload schema';

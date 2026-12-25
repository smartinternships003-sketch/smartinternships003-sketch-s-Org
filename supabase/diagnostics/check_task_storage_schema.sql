-- ============================================================================
-- Smart Internship — READ-ONLY Diagnostic SQL
-- Run in Supabase SQL Editor to inspect the EXACT real cause of:
--   "The database schema is invalid or incompatible."
--
-- Safe: SELECT statements ONLY (modifies NOTHING, deletes NOTHING).
-- ============================================================================

-- 1. Check Supabase internal `storage` schema tables
select table_name
from information_schema.tables
where table_schema = 'storage'
order by table_name;

-- 2. Check latest `storage.migrations` rows (detects out-of-sync Storage API vs DB)
select id, name, hash, executed_at
from storage.migrations
order by id desc
limit 15;

-- 3. Check `authenticator` PostgREST schema exposure
select setrole::regrole as role_name, setconfig
from pg_db_role_setting
where setrole::regrole = 'authenticator'::regrole;

-- 4. Check private task buckets configuration
select id, name, public, file_size_limit, allowed_mime_types, created_at, updated_at
from storage.buckets
where id in ('task-attachments', 'task-submissions');

-- 5. Check ALL RLS policies currently active on `storage.objects`
--    (If ANY policy references a missing function/column/type, Storage API fails!)
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;

-- 6. Check actual columns & data types on task tables
select table_name, column_name, data_type, udt_name, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('tasks', 'task_assignments', 'task_submissions', 'task_extension_requests')
order by table_name, ordinal_position;

-- 7. Check existence of ALL helper functions referenced by storage.objects policies
select
  f.fn_name,
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = f.fn_name
  ) as exists_in_public
from (values
  ('normalize_storage_path'),
  ('task_json_has_storage_path'),
  ('can_read_storage_object'),
  ('is_verified_admin'),
  ('is_verified_super_admin'),
  ('has_active_mentor_match'),
  ('has_active_teacher_match'),
  ('is_active_student_of_mentor'),
  ('is_active_student_of_teacher'),
  ('safe_text_to_uuid'),
  ('try_cast_uuid'),
  ('has_admin_permission'),
  ('can_view_task'),
  ('can_access_task_assignment'),
  ('can_access_leave_request'),
  ('can_access_attendance_record'),
  ('can_access_ticket')
) as f(fn_name)
order by exists_in_public asc, f.fn_name asc;

-- 8. Check actual task_submissions file JSON shapes vs real `storage.objects` rows
select
  t.title,
  ta.student_id,
  t.mentor_id,
  ts.version_number,
  ts.submitted_at,
  f as raw_file_json,
  coalesce(f->>'bucket', f->>'bucket_name', 'task-submissions') as json_bucket,
  coalesce(f->>'path', f->>'file_path', f->>'storagePath', f->>'storage_path') as json_path,
  f->>'name' as json_name,
  f->>'mime' as json_mime,
  f->>'size' as json_size,
  so.bucket_id as actual_storage_bucket,
  so.name as actual_storage_name,
  (so.metadata->>'size')::bigint as actual_storage_bytes,
  so.metadata->>'mimetype' as actual_storage_mime
from public.tasks t
join public.task_assignments ta on ta.task_id = t.id
join public.task_submissions ts on ts.assignment_id = ta.id
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(to_jsonb(ts.files)) = 'array' then to_jsonb(ts.files) else '[]'::jsonb end
) f
left join storage.objects so
  on so.bucket_id in ('task-submissions', 'task-attachments')
 and ltrim(trim(so.name), '/') = ltrim(trim(coalesce(f->>'path', f->>'file_path', f->>'storagePath', f->>'storage_path', '')), '/')
order by ts.submitted_at desc
limit 50;

-- 9. List recent files actually stored in task buckets (catches path/bucket mismatches)
select bucket_id, name, (metadata->>'size')::bigint as size_bytes, metadata->>'mimetype' as mimetype, created_at
from storage.objects
where bucket_id in ('task-submissions', 'task-attachments')
order by created_at desc
limit 50;

-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0002: Row Level Security (RLS) Policies & Private Storage Buckets
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECURITY DEFINER HELPER FUNCTIONS
-- ----------------------------------------------------------------------------
create or replace function public.current_user_role()
returns public.user_role language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_verified_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and account_status = 'approved'
      and email_verified_at is not null
  );
$$;

create or replace function public.has_active_teacher_match(p_student_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.teacher_student_matches
    where student_id = p_student_id
      and teacher_id = auth.uid()
      and status = 'accepted'
  );
$$;

create or replace function public.has_active_mentor_match(p_student_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.mentor_student_matches
    where student_id = p_student_id
      and mentor_id = auth.uid()
      and status = 'accepted'
  );
$$;

-- ----------------------------------------------------------------------------
-- ENABLE RLS ON ALL APPLICATION TABLES
-- ----------------------------------------------------------------------------
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'departments','academic_years','study_groups','internship_rounds',
    'profiles','companies','company_branches',
    'teacher_student_matches','mentor_student_matches','match_requests','match_invite_codes','match_history',
    'attendance_records','attendance_corrections',
    'daily_logs','daily_log_revisions',
    'tasks','task_assignments','task_submissions','task_extension_requests',
    'leave_requests','evaluation_criteria','evaluations','evaluation_scores',
    'notifications','chat_rooms','chat_messages','announcements','confidential_reports',
    'document_checklists','supervisions','audit_logs','system_settings'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
  end loop;
end $$;

-- Public master data (read for authenticated, write for verified admin)
create policy "dept_read_all" on public.departments for select to authenticated using (true);
create policy "dept_admin_write" on public.departments for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());

create policy "acad_read" on public.academic_years for select to authenticated using (true);
create policy "acad_admin_write" on public.academic_years for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());

create policy "groups_read" on public.study_groups for select to authenticated using (true);
create policy "groups_admin_write" on public.study_groups for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());

create policy "rounds_read" on public.internship_rounds for select to authenticated using (true);
create policy "rounds_admin_write" on public.internship_rounds for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());

-- Profiles
create policy "profiles_select_authorized" on public.profiles for select to authenticated using (
  id = auth.uid()
  or public.is_verified_admin()
  or public.has_active_teacher_match(id)
  or public.has_active_mentor_match(id)
  or (role in ('teacher','mentor') and account_status = 'approved')
);
create policy "profiles_update_self_or_admin" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_verified_admin())
  with check (id = auth.uid() or public.is_verified_admin());

-- Companies & Branches
create policy "companies_read" on public.companies for select to authenticated using (true);
create policy "companies_admin_write" on public.companies for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());
create policy "branches_read" on public.company_branches for select to authenticated using (true);
create policy "branches_admin_write" on public.company_branches for all to authenticated using (public.is_verified_admin()) with check (public.is_verified_admin());

-- Independent Matching Tables
create policy "tsm_select" on public.teacher_student_matches for select to authenticated using (
  student_id = auth.uid() or teacher_id = auth.uid() or public.is_verified_admin()
);
create policy "tsm_manage" on public.teacher_student_matches for all to authenticated using (
  public.is_verified_admin() or teacher_id = auth.uid() or student_id = auth.uid()
);

create policy "msm_select" on public.mentor_student_matches for select to authenticated using (
  student_id = auth.uid() or mentor_id = auth.uid() or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "msm_manage" on public.mentor_student_matches for all to authenticated using (
  public.is_verified_admin() or mentor_id = auth.uid() or student_id = auth.uid()
);

create policy "match_req_access" on public.match_requests for all to authenticated using (
  requester_id = auth.uid() or target_id = auth.uid() or student_id = auth.uid() or public.is_verified_admin()
);

create policy "invite_code_read" on public.match_invite_codes for select to authenticated using (is_active = true or owner_id = auth.uid() or public.is_verified_admin());
create policy "invite_code_write" on public.match_invite_codes for insert to authenticated with check (owner_id = auth.uid() or public.is_verified_admin());

create policy "match_history_read" on public.match_history for select to authenticated using (
  student_id = auth.uid() or partner_id = auth.uid() or public.is_verified_admin()
);

-- Attendance
create policy "att_select" on public.attendance_records for select to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "att_insert_student" on public.attendance_records for insert to authenticated with check (
  student_id = auth.uid() and exists (
    select 1 from public.mentor_student_matches
    where id = mentor_match_id and student_id = auth.uid() and status = 'accepted'
  )
);
create policy "att_update_owner_or_mentor" on public.attendance_records for update to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

create policy "att_corr_access" on public.attendance_corrections for all to authenticated using (
  student_id = auth.uid() or mentor_id = auth.uid() or public.is_verified_admin()
);

-- Daily Logs & Revisions
create policy "logs_select" on public.daily_logs for select to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "logs_write" on public.daily_logs for insert to authenticated with check (student_id = auth.uid());
create policy "logs_update" on public.daily_logs for update to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

create policy "log_rev_read" on public.daily_log_revisions for select to authenticated using (
  exists (select 1 from public.daily_logs dl where dl.id = daily_log_id and (dl.student_id = auth.uid() or public.has_active_mentor_match(dl.student_id) or public.is_verified_admin()))
);

-- Tasks & Submissions
create policy "tasks_select" on public.tasks for select to authenticated using (
  mentor_id = auth.uid() or public.is_verified_admin()
  or exists (select 1 from public.task_assignments ta where ta.task_id = id and (ta.student_id = auth.uid() or public.has_active_teacher_match(ta.student_id)))
);
create policy "tasks_mentor_write" on public.tasks for all to authenticated using (mentor_id = auth.uid() or public.is_verified_admin());

create policy "ta_select" on public.task_assignments for select to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "ta_write" on public.task_assignments for all to authenticated using (
  public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

create policy "ts_select" on public.task_submissions for select to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "ts_insert" on public.task_submissions for insert to authenticated with check (student_id = auth.uid());
create policy "ts_review" on public.task_submissions for update to authenticated using (
  public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

create policy "ter_access" on public.task_extension_requests for all to authenticated using (
  student_id = auth.uid() or public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

-- Leave Requests
create policy "leave_select" on public.leave_requests for select to authenticated using (
  student_id = auth.uid() or mentor_id = auth.uid() or teacher_id = auth.uid() or public.is_verified_admin()
);
create policy "leave_insert" on public.leave_requests for insert to authenticated with check (student_id = auth.uid());
create policy "leave_update" on public.leave_requests for update to authenticated using (
  mentor_id = auth.uid() or teacher_id = auth.uid() or public.is_verified_admin()
);

-- Evaluations (students cannot modify scores)
create policy "eval_criteria_read" on public.evaluation_criteria for select to authenticated using (true);
create policy "eval_criteria_admin" on public.evaluation_criteria for all to authenticated using (public.is_verified_admin());

create policy "eval_select" on public.evaluations for select to authenticated using (
  (student_id = auth.uid() and is_finalized = true) or evaluator_id = auth.uid() or public.has_active_teacher_match(student_id) or public.is_verified_admin()
);
create policy "eval_write" on public.evaluations for all to authenticated using (
  evaluator_id = auth.uid() or public.is_verified_admin()
) with check (
  (evaluator_role = 'mentor' and public.has_active_mentor_match(student_id))
  or (evaluator_role = 'teacher' and public.has_active_teacher_match(student_id))
  or public.is_verified_admin()
);

create policy "eval_scores_access" on public.evaluation_scores for all to authenticated using (
  exists (select 1 from public.evaluations e where e.id = evaluation_id and (e.evaluator_id = auth.uid() or public.is_verified_admin() or (e.student_id = auth.uid() and e.is_finalized)))
);

-- Notifications, Chat, Announcements, Confidential Reports
create policy "notif_own" on public.notifications for all to authenticated using (user_id = auth.uid() or public.is_verified_admin());

create policy "chat_room_access" on public.chat_rooms for all to authenticated using (
  student_id = auth.uid() or mentor_id = auth.uid() or teacher_id = auth.uid() or public.is_verified_admin()
);
create policy "chat_msg_select" on public.chat_messages for select to authenticated using (
  exists (select 1 from public.chat_rooms r where r.id = room_id and (r.student_id = auth.uid() or r.mentor_id = auth.uid() or r.teacher_id = auth.uid() or public.is_verified_admin()))
);
create policy "chat_msg_insert" on public.chat_messages for insert to authenticated with check (
  sender_id = auth.uid() and exists (select 1 from public.chat_rooms r where r.id = room_id and (r.student_id = auth.uid() or r.mentor_id = auth.uid() or r.teacher_id = auth.uid()))
);

create policy "ann_read" on public.announcements for select to authenticated using (
  public.current_user_role() = any(target_roles) or public.is_verified_admin()
);
create policy "ann_admin_write" on public.announcements for all to authenticated using (public.is_verified_admin());

create policy "conf_insert" on public.confidential_reports for insert to authenticated with check (reporter_id = auth.uid());
create policy "conf_select" on public.confidential_reports for select to authenticated using (reporter_id = auth.uid() or public.is_verified_admin());
create policy "conf_admin_update" on public.confidential_reports for update to authenticated using (public.is_verified_admin());

-- Checklist, Supervision, Audit Logs, Settings
create policy "checklist_access" on public.document_checklists for all to authenticated using (
  student_id = auth.uid() or public.has_active_teacher_match(student_id) or public.has_active_mentor_match(student_id) or public.is_verified_admin()
);

create policy "supervision_select" on public.supervisions for select to authenticated using (
  teacher_id = auth.uid() or student_id = auth.uid() or mentor_id = auth.uid() or public.is_verified_admin()
);
create policy "supervision_write" on public.supervisions for all to authenticated using (
  teacher_id = auth.uid() or student_id = auth.uid() or public.is_verified_admin()
);

create policy "audit_admin_read" on public.audit_logs for select to authenticated using (public.is_verified_admin());
create policy "settings_admin_all" on public.system_settings for all to authenticated using (public.is_verified_admin());

-- ----------------------------------------------------------------------------
-- PRIVATE STORAGE BUCKETS (MAX 5 MB PER FILE) & STORAGE RLS
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('attendance-proofs', 'attendance-proofs', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('daily-logs', 'daily-logs', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf']),
  ('task-attachments', 'task-attachments', false, 5242880, array['image/jpeg','image/png','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('task-submissions', 'task-submissions', false, 5242880, array['image/jpeg','image/png','application/pdf','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('leave-evidences', 'leave-evidences', false, 5242880, array['image/jpeg','image/png','application/pdf']),
  ('supervision-evidences', 'supervision-evidences', false, 5242880, array['image/jpeg','image/png','application/pdf']),
  ('signatures', 'signatures', false, 5242880, array['image/png','image/webp']),
  ('chat-files', 'chat-files', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf']),
  ('documents', 'documents', false, 5242880, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880;

-- User folder isolation: objects stored under `<user_id>/<filename>`
create policy "storage_owner_insert" on storage.objects for insert to authenticated with check (
  (storage.foldername(name))[1] = auth.uid()::text
);

create policy "storage_authorized_select" on storage.objects for select to authenticated using (
  (storage.foldername(name))[1] = auth.uid()::text
  or public.is_verified_admin()
  or public.has_active_mentor_match(((storage.foldername(name))[1])::uuid)
  or public.has_active_teacher_match(((storage.foldername(name))[1])::uuid)
);

create policy "storage_owner_delete" on storage.objects for delete to authenticated using (
  (storage.foldername(name))[1] = auth.uid()::text or public.is_verified_admin()
);

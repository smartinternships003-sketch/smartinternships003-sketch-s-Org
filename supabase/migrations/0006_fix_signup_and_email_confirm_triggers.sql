-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0006: Fix "Database error saving new user" & Email Confirm Guard
-- 1. Explicitly cast enum values in handle_new_user() (fixes 42804 text->enum)
-- 2. Safely store optional student metadata (department, study_level, code)
-- 3. Allow handle_user_email_confirmed() trigger to activate Super Admin
--    without being blocked by prevent_profile_privilege_escalation()
-- 4. Grant schema/function access needed by supabase_auth_admin
-- ============================================================================

grant usage on schema public to supabase_auth_admin;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
  -- Serialize concurrent signups to guarantee only ONE first Super Admin
  perform pg_advisory_xact_lock(7829104451);

  select exists (
    select 1 from public.profiles where is_super_admin = true
  ) into v_has_super_admin;

  if not v_has_super_admin then
    v_role := 'admin'::public.user_role;
    v_is_super_admin := true;
  else
    v_requested_role := coalesce(new.raw_user_meta_data->>'role', 'student');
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

  -- Safely map optional department by exact Intarachai Thai name
  if nullif(trim(coalesce(new.raw_user_meta_data->>'department', '')), '') is not null then
    select id into v_dept_id
    from public.departments
    where name_th = trim(new.raw_user_meta_data->>'department')
    limit 1;
  end if;

  -- Safely map optional study_level enum
  v_raw_level := trim(coalesce(new.raw_user_meta_data->>'study_level', ''));
  if v_raw_level in ('ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2') then
    v_study_level := v_raw_level::public.study_level;
  end if;

  -- Avoid empty-string unique constraint collision on student_code
  v_student_code := nullif(trim(coalesce(new.raw_user_meta_data->>'student_code', '')), '');
  if v_student_code is not null and exists (
    select 1 from public.profiles where student_code = v_student_code
  ) then
    v_student_code := null;
  end if;

  insert into public.profiles (
    id,
    email,
    role,
    is_super_admin,
    account_status,
    is_verified,
    email_verified_at,
    verified_at,
    full_name,
    phone,
    department_id,
    study_level,
    student_code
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
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Activate Super Admin cleanly when email confirmation completes
create or replace function public.handle_user_email_confirmed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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

-- Anti-privilege-escalation guard allowing trusted server/email-confirm triggers
create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
       or (
         new.account_status is distinct from old.account_status
         and not (
           old.account_status in ('incomplete'::public.account_status, 'revision_requested'::public.account_status)
           and new.account_status = 'pending_approval'::public.account_status
           and new.profile_completion = 100
           and new.email_verified_at is not null
         )
       )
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

grant execute on function public.handle_new_user() to supabase_auth_admin, postgres;
grant execute on function public.handle_user_email_confirmed() to supabase_auth_admin, postgres;

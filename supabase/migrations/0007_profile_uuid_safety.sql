-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0007: Non-Destructive Profile Code Normalization & FK Safety
-- - Normalizes empty-string optional text/unique codes to NULL on insert/update
-- - Adds safe FK integrity on profiles.company_branch_id if not yet present
-- - Preserves ALL existing users, roles, email verifications, Super Admin flag,
--   and ALL Row Level Security (RLS) policies intact.
-- ============================================================================

create or replace function public.normalize_profile_optional_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.full_name := coalesce(trim(new.full_name), '');
  new.phone := nullif(trim(coalesce(new.phone, '')), '');
  new.line_id := nullif(trim(coalesce(new.line_id, '')), '');
  new.student_code := nullif(trim(coalesce(new.student_code, '')), '');
  new.employee_code := nullif(trim(coalesce(new.employee_code, '')), '');
  new.academic_position := nullif(trim(coalesce(new.academic_position, '')), '');
  new.job_title := nullif(trim(coalesce(new.job_title, '')), '');
  new.emergency_contact_name := nullif(trim(coalesce(new.emergency_contact_name, '')), '');
  new.emergency_contact_phone := nullif(trim(coalesce(new.emergency_contact_phone, '')), '');
  new.signature_url := nullif(trim(coalesce(new.signature_url, '')), '');
  return new;
end;
$$;

drop trigger if exists trg_normalize_profile_optional_fields on public.profiles;
create trigger trg_normalize_profile_optional_fields
  before insert or update on public.profiles
  for each row execute function public.normalize_profile_optional_fields();

-- Clean any existing blank-string codes without deleting any user rows
update public.profiles
set
  student_code = nullif(trim(coalesce(student_code, '')), ''),
  employee_code = nullif(trim(coalesce(employee_code, '')), ''),
  line_id = nullif(trim(coalesce(line_id, '')), ''),
  academic_position = nullif(trim(coalesce(academic_position, '')), ''),
  job_title = nullif(trim(coalesce(job_title, '')), ''),
  emergency_contact_name = nullif(trim(coalesce(emergency_contact_name, '')), ''),
  emergency_contact_phone = nullif(trim(coalesce(emergency_contact_phone, '')), ''),
  signature_url = nullif(trim(coalesce(signature_url, '')), '')
where
  student_code = ''
  or employee_code = ''
  or line_id = ''
  or academic_position = ''
  or job_title = ''
  or emergency_contact_name = ''
  or emergency_contact_phone = ''
  or signature_url = '';

-- Keep company_branch_id strictly nullable and add FK only if missing and data is valid
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_company_branch_id_fkey'
      and conrelid = 'public.profiles'::regclass
  ) then
    if not exists (
      select 1
      from public.profiles p
      where p.company_branch_id is not null
        and not exists (select 1 from public.company_branches b where b.id = p.company_branch_id)
    ) then
      alter table public.profiles
        add constraint profiles_company_branch_id_fkey
        foreign key (company_branch_id)
        references public.company_branches(id)
        on delete set null;
    end if;
  end if;
end $$;

-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0009: Backfill email_verified_at for already-confirmed accounts,
--                 ensure confidential_reports notify admins & enable realtime
-- Non-destructive & idempotent.
-- ============================================================================

-- 1. Backfill profiles.email_verified_at from auth.users.email_confirmed_at
--    for accounts confirmed BEFORE trigger 0006 was installed.
do $$
begin
  perform set_config('app.bypass_profile_guard', 'true', true);
  update public.profiles p
  set
    email_verified_at = u.email_confirmed_at,
    account_status = case
      when p.is_super_admin and p.account_status <> 'suspended'::public.account_status
        then 'approved'::public.account_status
      else p.account_status
    end,
    is_verified = case when p.is_super_admin then true else p.is_verified end,
    verified_at = case
      when p.is_super_admin and p.verified_at is null then now()
      else p.verified_at
    end
  from auth.users u
  where u.id = p.id
    and u.email_confirmed_at is not null
    and (
      p.email_verified_at is null
      or (p.is_super_admin and p.account_status <> 'approved'::public.account_status)
    );
end $$;

-- 2. Notify verified admins whenever a confidential_report is created
create or replace function public.after_confidential_report_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  select
    p.id,
    'มีเรื่องร้องเรียนแบบลับใหม่',
    new.category || ' — ' || new.subject,
    'ticket',
    '/admin',
    'confidential_report_created'
  from public.profiles p
  where p.email_verified_at is not null
    and p.account_status <> 'suspended'::public.account_status
    and p.id <> new.reporter_id
    and (
      (p.is_super_admin = true and p.account_status = 'approved'::public.account_status)
      or (
        p.role = 'admin'::public.user_role
        and p.account_status = 'approved'::public.account_status
      )
      or exists (
        select 1 from public.admin_permissions ap
        where ap.user_id = p.id
          and ap.is_active = true
          and 'manage_tickets' = any(ap.permissions)
      )
    );
  return new;
end;
$$;

drop trigger if exists trg_after_confidential_report_insert on public.confidential_reports;
create trigger trg_after_confidential_report_insert
  after insert on public.confidential_reports
  for each row execute function public.after_confidential_report_insert();

-- 3. Enable Realtime on confidential_reports as well so admin views stay in sync
do $$
begin
  alter publication supabase_realtime add table public.confidential_reports;
exception when duplicate_object then
  null;
end $$;

-- 4. Allow delegated ticket admins (manage_tickets) to read & respond to confidential_reports
do $$
begin
  if exists (
    select 1 from pg_proc where proname = 'has_admin_permission' and pronamespace = 'public'::regnamespace
  ) then
    drop policy if exists "conf_select_ticket_admin" on public.confidential_reports;
    create policy "conf_select_ticket_admin" on public.confidential_reports
      for select to authenticated
      using (public.has_admin_permission('manage_tickets'));

    drop policy if exists "conf_update_ticket_admin" on public.confidential_reports;
    create policy "conf_update_ticket_admin" on public.confidential_reports
      for update to authenticated
      using (public.has_admin_permission('manage_tickets'));
  end if;
end $$;

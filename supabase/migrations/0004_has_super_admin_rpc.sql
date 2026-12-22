-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0004: Safe Public RPC to check if Super Admin exists
-- Does NOT expose any emails or profile rows to anonymous users.
-- ============================================================================

create or replace function public.has_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where is_super_admin = true
  );
$$;

grant execute on function public.has_super_admin() to anon, authenticated;

-- Also allow unauthenticated users reading no rows; signup always goes through handle_new_user() trigger.
-- First registered email automatically receives role='admin', is_super_admin=true (activated after email confirmation).

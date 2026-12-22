-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0005: Least-Privilege Table & Function Grants for Supabase Roles
-- (Needed on Supabase projects with hardened default table privileges)
-- ============================================================================

grant usage on schema public to anon, authenticated;

-- Ensure anon has zero direct access to operational tables
revoke all on all tables in schema public from anon;

-- Allow authenticated users table privileges; actual row access is strictly
-- enforced by Row Level Security (RLS) policies enabled in 0002_rls_and_storage.sql
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- RPC function execution grants
grant execute on function public.has_super_admin() to anon, authenticated;
grant execute on function public.redeem_match_invite(text) to authenticated;
grant execute on function public.calculate_net_attendance_hours(timestamptz, timestamptz, integer) to authenticated;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_verified_admin() to authenticated;
grant execute on function public.has_active_teacher_match(uuid) to authenticated;
grant execute on function public.has_active_mentor_match(uuid) to authenticated;

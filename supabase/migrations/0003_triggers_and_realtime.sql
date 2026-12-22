-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0003: Revision Triggers, Audit Triggers, Guardrails & Realtime
-- ============================================================================

-- 1. Automatically save revision history whenever a daily log is modified
create or replace function public.log_daily_log_revision()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.summary is distinct from new.summary
     or old.skills_learned is distinct from new.skills_learned
     or old.problems is distinct from new.problems
     or old.solutions is distinct from new.solutions then
    new.revision_number := old.revision_number + 1;
    insert into public.daily_log_revisions (
      daily_log_id, revision_number, snapshot, edited_by
    ) values (
      new.id,
      new.revision_number,
      jsonb_build_object(
        'summary', new.summary,
        'skills_learned', new.skills_learned,
        'problems', new.problems,
        'solutions', new.solutions,
        'status', new.status
      ),
      auth.uid()
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_daily_log_revision on public.daily_logs;
create trigger trg_daily_log_revision
  before update on public.daily_logs
  for each row execute function public.log_daily_log_revision();

-- 2. Block students from modifying evaluations or finalized evaluation scores
create or replace function public.guard_evaluation_integrity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role public.user_role;
begin
  if current_setting('role', true) = 'service_role' then
    return new;
  end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'student' then
    raise exception 'นักศึกษาไม่สามารถแก้ไขคะแนนหรือผลการประเมินได้';
  end if;
  if tg_op = 'UPDATE' and old.is_finalized = true and v_role <> 'admin' then
    raise exception 'แบบประเมินที่ยืนยันแล้วสามารถแก้ไขได้โดยผู้ดูแลระบบเท่านั้น';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_evaluation on public.evaluations;
create trigger trg_guard_evaluation
  before insert or update on public.evaluations
  for each row execute function public.guard_evaluation_integrity();

-- 3. Automatic Audit Log trigger for sensitive tables
create or replace function public.record_audit_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(new.id, old.id),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
  );
  return coalesce(new, old);
end;
$$;

do $$
declare tbl text;
begin
  foreach tbl in array array[
    'internship_rounds',
    'teacher_student_matches',
    'mentor_student_matches',
    'evaluations',
    'system_settings'
  ] loop
    execute format('drop trigger if exists trg_audit_%I on public.%I;', tbl, tbl);
    execute format(
      'create trigger trg_audit_%I after insert or update or delete on public.%I for each row execute function public.record_audit_log();',
      tbl, tbl
    );
  end loop;
end $$;

-- 4. Atomic Invite Code Redemption RPC (checks expiration & max_uses server-side)
create or replace function public.redeem_match_invite(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv public.match_invite_codes%rowtype;
  v_req_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนใช้รหัสเชิญ';
  end if;

  select * into v_inv
  from public.match_invite_codes
  where upper(code) = upper(trim(p_code))
    and is_active = true
    and expires_at > now()
    and used_count < max_uses
  for update;

  if not found then
    raise exception 'ไม่พบรหัสเชิญที่ใช้งานได้ รหัสอาจหมดอายุหรือถูกใช้ครบจำนวนแล้ว';
  end if;

  insert into public.match_requests (
    match_type, requester_id, target_id, student_id, company_branch_id, round_id, status, message
  ) values (
    v_inv.match_type,
    auth.uid(),
    v_inv.owner_id,
    auth.uid(),
    v_inv.company_branch_id,
    v_inv.round_id,
    'pending',
    'เชื่อมต่อผ่านรหัสเชิญ ' || v_inv.code
  ) returning id into v_req_id;

  update public.match_invite_codes
  set used_count = used_count + 1
  where id = v_inv.id;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    v_inv.match_type, auth.uid(), v_inv.owner_id, v_inv.company_branch_id, v_inv.round_id,
    'requested', 'ใช้รหัสเชิญ ' || v_inv.code, auth.uid()
  );

  return v_req_id;
end;
$$;

-- 5. Enable Supabase Realtime for live notifications, chat, matching & updates
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'notifications',
    'chat_messages',
    'match_requests',
    'attendance_records',
    'task_assignments',
    'leave_requests',
    'supervisions'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

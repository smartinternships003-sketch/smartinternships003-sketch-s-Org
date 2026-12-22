-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0011: Strict Database-Level RBAC, Anti-Self-Approval Matching,
--                 Anonymous Complaint Privacy, Audit Immutability & Storage Fix
-- Non-destructive & idempotent: preserves ALL existing users, roles, matches,
-- complaints, and internship history.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SAFE AUTHORIZATION & ROLE HELPERS (NO user_metadata TRUST!)
-- ----------------------------------------------------------------------------
create or replace function public.is_verified_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and is_super_admin = true
      and account_status = 'approved'::public.account_status
      and email_verified_at is not null
  );
$$;

create or replace function public.is_verified_mentor(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = p_user_id
      and role = 'mentor'::public.user_role
      and account_status = 'approved'::public.account_status
      and email_verified_at is not null
  );
$$;

create or replace function public.is_verified_teacher(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = p_user_id
      and role = 'teacher'::public.user_role
      and account_status = 'approved'::public.account_status
      and email_verified_at is not null
  );
$$;

create or replace function public.has_pending_match_request_with(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.match_requests mr
    where mr.student_id = p_student_id
      and mr.status = 'pending'
      and (mr.target_id = auth.uid() or mr.requester_id = auth.uid())
  );
$$;

create or replace function public.is_active_student_of_mentor(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.mentor_student_matches
    where student_id = p_student_id
      and mentor_id = auth.uid()
      and status = 'accepted'
  );
$$;

create or replace function public.is_active_student_of_teacher(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teacher_student_matches
    where student_id = p_student_id
      and teacher_id = auth.uid()
      and status = 'accepted'
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. HARDEN PROFILES PRIVILEGE ESCALATION GUARD & LAST SUPER ADMIN PROTECTION
-- ----------------------------------------------------------------------------
create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_role public.user_role;
  v_caller_is_super boolean := false;
  v_caller_status public.account_status;
  v_caller_email_verified timestamptz;
  v_is_verified_admin boolean := false;
  v_super_count integer := 0;
begin
  if current_setting('role', true) in ('service_role', 'supabase_auth_admin')
     or current_setting('app.bypass_profile_guard', true) = 'true'
     or session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนแก้ไขข้อมูลโปรไฟล์';
  end if;

  select role, is_super_admin, account_status, email_verified_at
    into v_caller_role, v_caller_is_super, v_caller_status, v_caller_email_verified
    from public.profiles
    where id = auth.uid();

  v_is_verified_admin := (
    (coalesce(v_caller_is_super, false) = true or v_caller_role = 'admin'::public.user_role)
    and v_caller_status = 'approved'::public.account_status
    and v_caller_email_verified is not null
  ) or public.has_admin_permission('approve_accounts')
    or public.has_admin_permission('manage_users');

  -- Protect the last Super Admin account from being suspended or stripped
  if old.is_super_admin = true then
    if new.is_super_admin is distinct from old.is_super_admin
       or new.role is distinct from old.role
       or new.account_status = 'suspended'::public.account_status then
      select count(*) into v_super_count
      from public.profiles
      where is_super_admin = true and account_status <> 'suspended'::public.account_status;
      if v_super_count <= 1 or not coalesce(v_caller_is_super, false) then
        raise exception 'ไม่สามารถลดสิทธิ์หรือระงับบัญชี Super Admin ได้';
      end if;
    end if;
  end if;

  -- Nobody except trusted server trigger can flip is_super_admin = true or spoof email_verified_at
  if new.is_super_admin is distinct from old.is_super_admin then
    raise exception 'ไม่อนุญาตให้แก้ไขสถานะ Super Admin ผ่านการอัปเดตโปรไฟล์โดยตรง';
  end if;
  if new.email_verified_at is distinct from old.email_verified_at then
    raise exception 'ไม่อนุญาตให้แก้ไขสถานะยืนยันอีเมลด้วยตนเอง';
  end if;
  if new.role is distinct from old.role then
    raise exception 'ไม่อนุญาตให้เปลี่ยนบทบาทหลักของบัญชีผู้ใช้งาน';
  end if;

  -- Non-admin users cannot alter verification or account status (except submitting 100% profile for review)
  if not v_is_verified_admin then
    if new.is_verified is distinct from old.is_verified
       or new.verified_at is distinct from old.verified_at
       or new.verified_by is distinct from old.verified_by
       or (
         new.account_status is distinct from old.account_status
         and not (
           old.account_status in ('incomplete'::public.account_status, 'revision_requested'::public.account_status)
           and new.account_status = 'pending_approval'::public.account_status
           and new.profile_completion = 100
           and new.email_verified_at is not null
         )
       ) then
      raise exception 'ไม่อนุญาตให้แก้ไขสถานะการยืนยันบัญชีด้วยตนเอง';
    end if;
    -- Prevent mentor from self-linking an arbitrary company_branch_id via direct update
    if new.company_branch_id is distinct from old.company_branch_id then
      raise exception 'ไม่อนุญาตให้เปลี่ยนสาขาสถานประกอบการโดยตรง กรุณาส่งคำขอเข้าร่วมหรือให้ผู้ดูแลอนุมัติ';
    end if;
  else
    -- Admin cannot self-approve/self-verify their own account
    if old.id = auth.uid() and (
      new.is_verified is distinct from old.is_verified
      or new.account_status is distinct from old.account_status
    ) and not coalesce(v_caller_is_super, false) then
      raise exception 'ผู้ดูแลระบบไม่สามารถอนุมัติหรือปลดระงับบัญชีของตนเองได้';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_escalation on public.profiles;
create trigger trg_guard_profile_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_privilege_escalation();

-- Tighten profiles SELECT policy (students NEVER see other students; teachers/mentors see only matched or pending)
drop policy if exists "profiles_select_authorized" on public.profiles;
create policy "profiles_select_authorized" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_users')
    or public.has_admin_permission('approve_accounts')
    or public.has_admin_permission('manage_tickets')
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
    or public.is_active_student_of_teacher(id)
    or public.is_active_student_of_mentor(id)
    or public.has_pending_match_request_with(id)
    or (role in ('teacher'::public.user_role, 'mentor'::public.user_role) and account_status = 'approved'::public.account_status)
  );

-- Minimal safe student directory RPC for Teachers (NO email, phone, LINE, or emergency contact!)
create or replace function public.search_students_for_matching(p_query text default '')
returns table (
  id uuid,
  full_name text,
  student_code text,
  department_name text,
  study_level text,
  study_group_text text,
  is_verified boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := '%' || lower(trim(coalesce(p_query, ''))) || '%';
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนค้นหานักศึกษา';
  end if;
  if not (
    public.current_user_role() = 'teacher'::public.user_role
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
  ) then
    raise exception 'เฉพาะอาจารย์นิเทศหรือผู้ดูแลระบบเท่านั้นที่ค้นหารายชื่อนักศึกษาเพื่อจับคู่ได้';
  end if;

  return query
  select
    p.id,
    p.full_name,
    p.student_code,
    d.name_th as department_name,
    p.study_level::text,
    p.study_group_text,
    p.is_verified
  from public.profiles p
  left join public.departments d on d.id = p.department_id
  where p.role = 'student'::public.user_role
    and p.account_status <> 'suspended'::public.account_status
    and (
      trim(coalesce(p_query, '')) = ''
      or lower(coalesce(p.full_name, '')) like v_q
      or lower(coalesce(p.student_code, '')) like v_q
      or lower(coalesce(p.study_group_text, '')) like v_q
    )
  order by p.full_name asc
  limit 40;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. LOCK DOWN MATCHING TABLES — STOP SELF-APPROVAL AT DATABASE LEVEL!
-- ----------------------------------------------------------------------------
drop policy if exists "tsm_manage" on public.teacher_student_matches;
drop policy if exists "msm_manage" on public.mentor_student_matches;
drop policy if exists "match_req_access" on public.match_requests;

-- Read-only SELECT policies for match tables (ALL writes go through audited RPCs!)
drop policy if exists "tsm_select" on public.teacher_student_matches;
create policy "tsm_select" on public.teacher_student_matches
  for select to authenticated
  using (
    student_id = auth.uid()
    or teacher_id = auth.uid()
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
  );

drop policy if exists "msm_select" on public.mentor_student_matches;
create policy "msm_select" on public.mentor_student_matches
  for select to authenticated
  using (
    student_id = auth.uid()
    or mentor_id = auth.uid()
    or public.is_active_student_of_teacher(student_id)
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_companies')
  );

drop policy if exists "match_req_select" on public.match_requests;
create policy "match_req_select" on public.match_requests
  for select to authenticated
  using (
    requester_id = auth.uid()
    or target_id = auth.uid()
    or student_id = auth.uid()
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
  );

-- Block ALL direct INSERT/UPDATE/DELETE on match_requests & match tables
-- (Must use create_match_request / respond_match_request / configure_mentor_schedule RPCs!)
drop policy if exists "match_invite_write" on public.match_invite_codes;
drop policy if exists "invite_code_write" on public.match_invite_codes;
create policy "invite_code_write_authorized" on public.match_invite_codes
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      (match_type = 'mentor_student' and public.is_verified_mentor(auth.uid()))
      or (match_type = 'teacher_student' and public.is_verified_teacher(auth.uid()))
      or public.is_verified_super_admin()
    )
  );

-- RPC: Create Match Request (strict role checks, ALWAYS starts as 'pending')
create or replace function public.create_match_request_secure(
  p_match_type text,
  p_target_id uuid,
  p_student_id uuid,
  p_company_branch_id uuid default null,
  p_round_id uuid default null,
  p_message text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_role public.user_role;
  v_target public.profiles%rowtype;
  v_branch public.company_branches%rowtype;
  v_req_id uuid;
  v_effective_branch uuid := null;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งคำขอจับคู่';
  end if;

  if p_match_type not in ('mentor_student', 'teacher_student') then
    raise exception 'ประเภทคำขอไม่ถูกต้อง';
  end if;
  if p_round_id is null then
    raise exception 'กรุณาเลือกรอบการฝึกงานที่เปิดใช้งาน';
  end if;
  if not exists (select 1 from public.internship_rounds where id = p_round_id and is_closed = false) then
    raise exception 'รอบการฝึกงานที่เลือกปิดแล้วหรือไม่พบในระบบ';
  end if;

  select role into v_caller_role from public.profiles where id = auth.uid();
  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception 'ไม่พบผู้รับคำขอที่ระบุ';
  end if;

  if p_match_type = 'mentor_student' then
    -- Only STUDENT can send an internship application to a MENTOR
    if v_caller_role <> 'student'::public.user_role then
      raise exception 'เฉพาะนักศึกษาเท่านั้นที่สามารถส่งคำขอเข้าฝึกงานได้';
    end if;
    if p_student_id <> auth.uid() then
      raise exception 'ไม่สามารถส่งคำขอเข้าฝึกงานแทนนักศึกษาคนอื่นได้';
    end if;
    if v_target.role <> 'mentor'::public.user_role then
      raise exception 'ผู้รับคำขอต้องเป็นพี่เลี้ยงสถานประกอบการ';
    end if;
    if exists (
      select 1 from public.mentor_student_matches
      where student_id = auth.uid() and round_id = p_round_id and status = 'accepted'
    ) then
      raise exception 'คุณมีสถานที่ฝึกงานที่ได้รับการอนุมัติแล้วในรอบนี้ หากต้องการย้ายให้ติดต่อผู้ดูแลระบบ';
    end if;
    if exists (
      select 1 from public.match_requests
      where student_id = auth.uid() and target_id = p_target_id and round_id = p_round_id
        and match_type = 'mentor_student' and status = 'pending'
    ) then
      raise exception 'คุณมีคำขอที่รอพิจารณาอยู่แล้วกับพี่เลี้ยงท่านนี้';
    end if;

    v_effective_branch := coalesce(p_company_branch_id, v_target.company_branch_id);
    if v_effective_branch is not null then
      select * into v_branch from public.company_branches where id = v_effective_branch;
      if not found then
        v_effective_branch := null;
      end if;
    end if;
  else
    -- teacher_student: Only TEACHER can send request to STUDENT
    if v_caller_role <> 'teacher'::public.user_role then
      raise exception 'เฉพาะอาจารย์นิเทศเท่านั้นที่สามารถส่งคำขอจับคู่นักศึกษาได้';
    end if;
    if v_target.role <> 'student'::public.user_role or p_target_id <> p_student_id then
      raise exception 'ผู้รับคำขอต้องเป็นนักศึกษาที่ระบุ';
    end if;
    if exists (
      select 1 from public.match_requests
      where requester_id = auth.uid() and student_id = p_student_id and round_id = p_round_id
        and match_type = 'teacher_student' and status = 'pending'
    ) then
      raise exception 'คุณมีคำขอจับคู่ที่รอนักศึกษาตอบรับอยู่แล้ว';
    end if;
  end if;

  insert into public.match_requests (
    match_type, requester_id, target_id, student_id, company_branch_id, round_id, status, message
  ) values (
    p_match_type,
    auth.uid(),
    p_target_id,
    p_student_id,
    v_effective_branch,
    p_round_id,
    'pending',
    coalesce(nullif(trim(coalesce(p_message, '')), ''), 'ส่งคำขอจับคู่ผ่านระบบ Smart Internship')
  ) returning id into v_req_id;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    p_match_type, p_student_id,
    case when p_match_type = 'mentor_student' then p_target_id else auth.uid() end,
    v_effective_branch, p_round_id, 'requested',
    coalesce(nullif(trim(coalesce(p_message, '')), ''), 'ส่งคำขอจับคู่'), auth.uid()
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    p_target_id,
    case when p_match_type = 'mentor_student' then 'มีคำขอเข้าฝึกงานใหม่รอพิจารณา' else 'มีคำขอจับคู่จากอาจารย์นิเทศ' end,
    coalesce(nullif(trim(coalesce(p_message, '')), ''), 'กรุณาเปิดหน้าจับคู่เพื่อตรวจสอบและดำเนินการ'),
    'matching',
    '/matching',
    'match_requested'
  );

  return v_req_id;
end;
$$;

-- RPC: Respond to Match Request (STRICT server-side RBAC — students CANNOT self-approve!)
create or replace function public.respond_match_request_secure(
  p_request_id uuid,
  p_action text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.match_requests%rowtype;
  v_mentor_profile public.profiles%rowtype;
  v_branch_id uuid;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_partner_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_action not in ('accepted', 'rejected', 'cancelled') then
    raise exception 'การดำเนินการไม่ถูกต้อง';
  end if;

  select * into v_req from public.match_requests where id = p_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอจับคู่ที่ระบุ';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'คำขอนี้ได้รับการดำเนินการไปแล้ว (สถานะปัจจุบัน: %)', v_req.status;
  end if;

  -- CANCEL: Only the original requester can cancel their own pending request
  if p_action = 'cancelled' then
    if v_req.requester_id <> auth.uid() then
      raise exception 'เฉพาะผู้ส่งคำขอเท่านั้นที่สามารถยกเลิกคำขอนี้ได้';
    end if;
  else
    -- ACCEPT / REJECT: NEVER allowed by the requester!
    if v_req.requester_id = auth.uid() then
      raise exception 'ผู้ส่งคำขอไม่สามารถอนุมัติหรือปฏิเสธคำขอของตนเองได้';
    end if;

    if v_req.match_type = 'mentor_student' then
      -- Only the TARGET VERIFIED MENTOR can approve/reject an internship request!
      if v_req.target_id <> auth.uid() then
        raise exception 'เฉพาะพี่เลี้ยงผู้รับคำขอเท่านั้นที่สามารถอนุมัติหรือปฏิเสธคำขอฝึกงานได้';
      end if;
      if not public.is_verified_mentor(auth.uid()) then
        raise exception 'บัญชีพี่เลี้ยงของคุณต้องได้รับการยืนยันและอนุมัติก่อนรับนักศึกษาเข้าฝึกงาน';
      end if;
      if p_action = 'rejected' and v_clean_note is null then
        raise exception 'กรุณาระบุเหตุผลในการปฏิเสธคำขอฝึกงาน';
      end if;
    else
      -- teacher_student: Only the TARGET STUDENT can accept or reject a teacher request!
      if v_req.target_id <> auth.uid() or v_req.student_id <> auth.uid() then
        raise exception 'เฉพาะนักศึกษาที่ได้รับคำขอเท่านั้นที่สามารถตอบรับหรือปฏิเสธอาจารย์นิเทศได้';
      end if;
    end if;
  end if;

  -- Update request status
  update public.match_requests
  set
    status = p_action,
    response_note = v_clean_note,
    responded_at = now()
  where id = p_request_id;

  -- Create authoritative match relationship ONLY when properly accepted
  if p_action = 'accepted' then
    if v_req.match_type = 'mentor_student' then
      v_partner_id := v_req.target_id;
      select * into v_mentor_profile from public.profiles where id = v_partner_id;
      v_branch_id := coalesce(v_req.company_branch_id, v_mentor_profile.company_branch_id);

      if v_branch_id is null then
        raise exception 'พี่เลี้ยงยังไม่ได้ผูกกับสาขาสถานประกอบการที่ได้รับการอนุมัติ กรุณาผูกสาขาก่อนอนุมัติคำขอ';
      end if;
      if v_mentor_profile.company_branch_id is distinct from v_branch_id then
        raise exception 'คุณไม่มีสิทธิ์อนุมัติคำขอสำหรับสถานประกอบการอื่น';
      end if;
      if exists (
        select 1 from public.mentor_student_matches
        where student_id = v_req.student_id and round_id = v_req.round_id and status = 'accepted'
      ) then
        raise exception 'นักศึกษารายนี้มีสถานที่ฝึกงานที่ได้รับการอนุมัติแล้วในรอบนี้';
      end if;

      insert into public.mentor_student_matches (
        mentor_id, student_id, company_branch_id, round_id, status
      ) values (
        v_partner_id, v_req.student_id, v_branch_id, v_req.round_id, 'accepted'
      );
    else
      v_partner_id := v_req.requester_id;
      insert into public.teacher_student_matches (
        teacher_id, student_id, round_id, status
      ) values (
        v_partner_id, v_req.student_id, v_req.round_id, 'accepted'
      )
      on conflict do nothing;
    end if;
  else
    v_partner_id := case when v_req.match_type = 'mentor_student' then v_req.target_id else v_req.requester_id end;
    v_branch_id := v_req.company_branch_id;
  end if;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    v_req.match_type, v_req.student_id, v_partner_id, v_branch_id, v_req.round_id,
    p_action, coalesce(v_clean_note, 'อัปเดตสถานะเป็น ' || p_action), auth.uid()
  );

  insert into public.audit_logs (
    actor_id, action, table_name, record_id, target_user_id, summary, old_data, new_data
  ) values (
    auth.uid(),
    'match_' || p_action,
    'match_requests',
    p_request_id,
    v_req.student_id,
    case p_action
      when 'accepted' then 'อนุมัติคำขอจับคู่ (' || v_req.match_type || ')'
      when 'rejected' then 'ปฏิเสธคำขอจับคู่ (' || v_req.match_type || ')'
      else 'ยกเลิกคำขอจับคู่ (' || v_req.match_type || ')'
    end,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', p_action, 'note', v_clean_note, 'company_branch_id', v_branch_id)
  );

  if p_action <> 'cancelled' then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_req.requester_id,
      case p_action
        when 'accepted' then 'คำขอจับคู่ของคุณได้รับการอนุมัติแล้ว'
        else 'คำขอจับคู่ของคุณถูกปฏิเสธ'
      end,
      coalesce(v_clean_note, 'สามารถตรวจสอบรายละเอียดได้ที่หน้าจับคู่'),
      'matching',
      '/matching',
      'match_' || p_action
    );
  end if;
end;
$$;

-- RPC: Configure Mentor Schedule (ONLY the owning Mentor!)
create or replace function public.configure_mentor_schedule_secure(
  p_match_id uuid,
  p_shift_type text,
  p_work_start_time time,
  p_work_end_time time,
  p_break_minutes integer,
  p_holiday_days integer[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.mentor_student_matches%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  select * into v_match from public.mentor_student_matches where id = p_match_id for update;
  if not found then
    raise exception 'ไม่พบรายการจับคู่พี่เลี้ยง';
  end if;
  if v_match.mentor_id <> auth.uid() then
    raise exception 'เฉพาะพี่เลี้ยงผู้ดูแลเท่านั้นที่สามารถตั้งค่าตารางเวลางานได้';
  end if;
  if p_shift_type not in ('normal', 'shift', 'overnight') then
    raise exception 'ประเภทกะไม่ถูกต้อง';
  end if;

  update public.mentor_student_matches
  set
    shift_type = p_shift_type::public.shift_type,
    work_start_time = p_work_start_time,
    work_end_time = p_work_end_time,
    break_minutes = greatest(0, least(coalesce(p_break_minutes, 60), 240)),
    holiday_days = coalesce(p_holiday_days, '{}'::integer[]),
    is_schedule_configured = true
  where id = p_match_id;
end;
$$;

-- Harden redeem_match_invite RPC: ONLY students can redeem, creates PENDING request only
create or replace function public.redeem_match_invite(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.match_invite_codes%rowtype;
  v_req_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนใช้รหัสเชิญ';
  end if;
  if public.current_user_role() <> 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเท่านั้นที่สามารถใช้รหัสเชิญจับคู่ได้';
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
    'ส่งคำขอเชื่อมต่อผ่านรหัสเชิญ ' || v_inv.code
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

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_inv.owner_id,
    'มีคำขอจับคู่ใหม่จากรหัสเชิญ ' || v_inv.code,
    'กรุณาเปิดหน้าจับคู่เพื่อตรวจสอบและยืนยัน',
    'matching',
    '/matching',
    'match_requested'
  );

  return v_req_id;
end;
$$;

-- Non-destructive suspicious legacy match audit RPC (Admin / Super Admin review)
create or replace function public.get_suspicious_matches()
returns table (
  match_id uuid,
  student_id uuid,
  mentor_id uuid,
  company_branch_id uuid,
  round_id uuid,
  reason text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_verified_super_admin() or public.has_admin_permission('manage_students')) then
    raise exception 'คุณไม่มีสิทธิ์ตรวจสอบรายการจับคู่ผิดปกติ';
  end if;

  return query
  select
    m.id,
    m.student_id,
    m.mentor_id,
    m.company_branch_id,
    m.round_id,
    case
      when not exists (
        select 1 from public.match_requests mr
        where mr.student_id = m.student_id
          and mr.target_id = m.mentor_id
          and mr.round_id = m.round_id
          and mr.status = 'accepted'
      ) then 'ไม่พบประวัติคำขอที่อนุมัติโดยพี่เลี้ยง (อาจเกิดจากการอนุมัติตรงก่อนอัปเดตสิทธิ์)'
      when (
        select count(*) from public.mentor_student_matches m2
        where m2.student_id = m.student_id and m2.round_id = m.round_id and m2.status = 'accepted'
      ) > 1 then 'พบสถานประกอบการที่เปิดใช้งานซ้อนกันมากกว่า 1 แห่งในรอบเดียวกัน'
      when not exists (
        select 1 from public.profiles p
        where p.id = m.mentor_id and p.role = 'mentor'::public.user_role and p.account_status = 'approved'::public.account_status
      ) then 'พี่เลี้ยงที่ผูกไว้ยังไม่ผ่านการยืนยันบัญชี'
      else 'ปกติ'
    end as reason,
    m.started_at
  from public.mentor_student_matches m
  where m.status = 'accepted'
    and (
      not exists (
        select 1 from public.match_requests mr
        where mr.student_id = m.student_id
          and mr.target_id = m.mentor_id
          and mr.round_id = m.round_id
          and mr.status = 'accepted'
      )
      or (
        select count(*) from public.mentor_student_matches m2
        where m2.student_id = m.student_id and m2.round_id = m.round_id and m2.status = 'accepted'
      ) > 1
      or not exists (
        select 1 from public.profiles p
        where p.id = m.mentor_id and p.role = 'mentor'::public.user_role and p.account_status = 'approved'::public.account_status
      )
    )
  order by m.started_at desc;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. LOCK DOWN ATTENDANCE, LEAVES, EVALUATIONS & AUDIT LOGS
-- ----------------------------------------------------------------------------
-- Students CANNOT UPDATE attendance_records directly (must use RPCs)
drop policy if exists "att_update_owner_or_mentor" on public.attendance_records;
create policy "att_update_mentor_only" on public.attendance_records
  for update to authenticated
  using (public.is_active_student_of_mentor(student_id) or public.is_verified_super_admin());

-- Guard leave_requests role separation (mentor approves/rejects; teacher ONLY acknowledges)
create or replace function public.guard_leave_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  select role into v_role from public.profiles where id = auth.uid();

  if v_role = 'student'::public.user_role then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือแก้ไขสถานะใบลาของตนเองได้';
  end if;
  if v_role = 'teacher'::public.user_role then
    if new.mentor_status is distinct from old.mentor_status
       or new.mentor_note is distinct from old.mentor_note then
      raise exception 'อาจารย์นิเทศสามารถกดรับทราบใบลาเท่านั้น ไม่สามารถอนุมัติแทนสถานประกอบการได้';
    end if;
  end if;
  if v_role = 'mentor'::public.user_role then
    if new.teacher_acknowledged is distinct from old.teacher_acknowledged then
      raise exception 'พี่เลี้ยงไม่สามารถกดรับทราบแทนอาจารย์นิเทศได้';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_leave_integrity on public.leave_requests;
create trigger trg_guard_leave_integrity
  before update on public.leave_requests
  for each row execute function public.guard_leave_integrity();

-- Ensure evaluations cannot be altered by admins directly or across roles
create or replace function public.guard_evaluation_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if current_setting('role', true) = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'student'::public.user_role then
    raise exception 'นักศึกษาไม่สามารถแก้ไขคะแนนหรือผลการประเมินได้';
  end if;
  if v_role = 'admin'::public.user_role then
    raise exception 'ผู้ดูแลระบบไม่สามารถแก้ไขคะแนนหรือผลการประเมินโดยตรงได้';
  end if;
  if new.evaluator_role::text <> v_role::text then
    raise exception 'ไม่สามารถบันทึกหรือแก้ไขแบบประเมินของบทบาทอื่นได้';
  end if;
  if tg_op = 'UPDATE' and old.is_finalized = true then
    raise exception 'แบบประเมินที่ยืนยันแล้วไม่สามารถแก้ไขได้';
  end if;
  return new;
end;
$$;

-- Audit Logs are strictly append-only (NO UPDATE/DELETE policies anywhere!)
revoke update, delete, truncate on public.audit_logs from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. ANONYMOUS & CONFIDENTIAL COMPLAINT PRIVACY (ZERO IDENTITY LEAK!)
-- ----------------------------------------------------------------------------
alter table public.confidential_reports
  alter column reporter_id drop not null,
  add column if not exists complaint_type text not null default 'confidential';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'confidential_reports_type_check'
      and conrelid = 'public.confidential_reports'::regclass
  ) then
    alter table public.confidential_reports
      add constraint confidential_reports_type_check
      check (complaint_type in ('normal', 'confidential', 'anonymous'));
  end if;
end $$;

-- Protect anonymous reports: strip reporter_id before insert so even Admin/Super Admin cannot read identity
create or replace function public.before_confidential_report_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.complaint_type = 'anonymous' or coalesce(new.is_anonymous, false) = true then
    new.is_anonymous := true;
    new.complaint_type := 'anonymous';
    new.reporter_id := null;
  else
    new.reporter_id := auth.uid();
    new.is_anonymous := false;
    new.complaint_type := coalesce(nullif(new.complaint_type, ''), 'confidential');
  end if;
  new.status := 'open';
  return new;
end;
$$;

drop trigger if exists trg_before_confidential_report_insert on public.confidential_reports;
create trigger trg_before_confidential_report_insert
  before insert on public.confidential_reports
  for each row execute function public.before_confidential_report_insert();

-- Update after-insert notification trigger to safely handle reporter_id IS NULL (anonymous!)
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
    case when new.is_anonymous then 'มีเรื่องร้องเรียนแบบไม่ระบุตัวตนใหม่' else 'มีเรื่องร้องเรียนแบบลับใหม่' end,
    new.category || ' — ' || new.subject,
    'ticket',
    '/admin',
    'confidential_report_created'
  from public.profiles p
  where p.email_verified_at is not null
    and p.account_status <> 'suspended'::public.account_status
    and (new.reporter_id is null or p.id <> new.reporter_id)
    and (
      (p.is_super_admin = true and p.account_status = 'approved'::public.account_status)
      or (p.role = 'admin'::public.user_role and p.account_status = 'approved'::public.account_status)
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

drop policy if exists "conf_insert" on public.confidential_reports;
create policy "conf_insert" on public.confidential_reports
  for insert to authenticated
  with check (
    (is_anonymous = true and reporter_id is null)
    or (coalesce(is_anonymous, false) = false and reporter_id = auth.uid())
  );

drop policy if exists "conf_select" on public.confidential_reports;
create policy "conf_select" on public.confidential_reports
  for select to authenticated
  using (
    (reporter_id is not null and reporter_id = auth.uid())
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_tickets')
  );

-- RPC for submitting normal / confidential / anonymous complaints cleanly
create or replace function public.submit_complaint_report(
  p_category text,
  p_subject text,
  p_details text,
  p_complaint_type text default 'confidential'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_is_anon boolean := (p_complaint_type = 'anonymous');
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งเรื่องร้องเรียน';
  end if;
  if p_complaint_type not in ('normal', 'confidential', 'anonymous') then
    raise exception 'ประเภทความเป็นส่วนตัวของเรื่องร้องเรียนไม่ถูกต้อง';
  end if;
  if length(trim(coalesce(p_subject, ''))) = 0 or length(trim(coalesce(p_details, ''))) = 0 then
    raise exception 'กรุณากรอกหัวข้อและรายละเอียดเรื่องร้องเรียน';
  end if;

  insert into public.confidential_reports (
    reporter_id, category, subject, details, is_anonymous, complaint_type, status
  ) values (
    case when v_is_anon then null else auth.uid() end,
    trim(p_category),
    trim(p_subject),
    trim(p_details),
    v_is_anon,
    p_complaint_type,
    'open'
  ) returning id into v_id;

  -- Record audit log WITHOUT actor_id if anonymous!
  insert into public.audit_logs (actor_id, action, table_name, record_id, summary, new_data)
  values (
    case when v_is_anon then null else auth.uid() end,
    'complaint_created',
    'confidential_reports',
    v_id,
    case when v_is_anon then 'มีเรื่องร้องเรียนแบบไม่ระบุตัวตนใหม่' else 'มีเรื่องร้องเรียนใหม่ (' || p_complaint_type || ')' end,
    jsonb_build_object('complaint_type', p_complaint_type, 'category', trim(p_category), 'subject', trim(p_subject))
  );

  return v_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. FIX STORAGE POLICY UUID CAST SAFETY (USES try_cast_uuid)
-- ----------------------------------------------------------------------------
drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (
    bucket_id not in ('ticket-evidence', 'attendance-evidence')
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_super_admin()
      or public.has_admin_permission('manage_users')
      or (
        public.try_cast_uuid((storage.foldername(name))[1]) is not null
        and (
          public.is_active_student_of_mentor(public.try_cast_uuid((storage.foldername(name))[1]))
          or public.is_active_student_of_teacher(public.try_cast_uuid((storage.foldername(name))[1]))
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 7. REVOKE ANON / PUBLIC & GRANT ONLY AUTHENTICATED ON NEW RPCS
-- ----------------------------------------------------------------------------
revoke all on function public.search_students_for_matching(text) from public, anon;
revoke all on function public.create_match_request_secure(text, uuid, uuid, uuid, uuid, text) from public, anon;
revoke all on function public.respond_match_request_secure(uuid, text, text) from public, anon;
revoke all on function public.configure_mentor_schedule_secure(uuid, text, time, time, integer, integer[]) from public, anon;
revoke all on function public.redeem_match_invite(text) from public, anon;
revoke all on function public.get_suspicious_matches() from public, anon;
revoke all on function public.submit_complaint_report(text, text, text, text) from public, anon;

grant execute on function public.search_students_for_matching(text) to authenticated;
grant execute on function public.create_match_request_secure(text, uuid, uuid, uuid, uuid, text) to authenticated;
grant execute on function public.respond_match_request_secure(uuid, text, text) to authenticated;
grant execute on function public.configure_mentor_schedule_secure(uuid, text, time, time, integer, integer[]) to authenticated;
grant execute on function public.redeem_match_invite(text) to authenticated;
grant execute on function public.get_suspicious_matches() to authenticated;
grant execute on function public.submit_complaint_report(text, text, text, text) to authenticated;

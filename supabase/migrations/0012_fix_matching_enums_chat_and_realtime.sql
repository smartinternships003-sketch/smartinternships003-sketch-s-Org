-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0012: Fix ENUM Type Casts (match_type / match_status),
--                 Auto 1-on-1 & 3-Party Chat Rooms, Safe Admin Transfer RPCs,
--                 Department Search, Duplicate Prevention & Realtime
-- Non-destructive & idempotent: preserves ALL existing data, tables, and ENUMs.
-- NEVER drops tables, NEVER truncates data, NEVER converts ENUM columns to text.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- OPTIONAL READ-ONLY INSPECTION QUERY (run separately if verifying live DB):
--   select t.typname, e.enumlabel
--   from pg_type t
--   join pg_enum e on t.oid = e.enumtypid
--   join pg_namespace n on n.oid = t.typnamespace
--   where n.nspname = 'public'
--     and t.typname in ('match_type', 'match_status', 'user_role', 'account_status', 'shift_type')
--   order by t.typname, e.enumsortorder;
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1. SAFE IDEMPOTENT CHAT ROOM CREATOR (1-on-1 & 3-PARTY GROUP)
-- ----------------------------------------------------------------------------
create or replace function public.ensure_match_chat_rooms(
  p_student_id uuid,
  p_round_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_name text;
  v_teacher_id uuid;
  v_teacher_name text;
  v_mentor_id uuid;
  v_mentor_name text;
  v_branch_name text;
begin
  if p_student_id is null or p_round_id is null then
    return;
  end if;

  -- Serialize per student to prevent duplicate room creation under concurrent accepts
  perform pg_advisory_xact_lock(hashtext('chat_rooms:' || p_student_id::text));

  select coalesce(nullif(trim(full_name), ''), 'นักศึกษา')
    into v_student_name
    from public.profiles
    where id = p_student_id;

  select tsm.teacher_id, coalesce(nullif(trim(p.full_name), ''), 'ครูนิเทศ')
    into v_teacher_id, v_teacher_name
    from public.teacher_student_matches tsm
    join public.profiles p on p.id = tsm.teacher_id
    where tsm.student_id = p_student_id
      and tsm.round_id = p_round_id
      and tsm.status = 'accepted'::public.match_status
    order by tsm.started_at desc
    limit 1;

  select
    msm.mentor_id,
    coalesce(nullif(trim(p.full_name), ''), 'พี่เลี้ยง'),
    coalesce(nullif(trim(c.name), ''), 'สถานประกอบการ')
    into v_mentor_id, v_mentor_name, v_branch_name
    from public.mentor_student_matches msm
    join public.profiles p on p.id = msm.mentor_id
    left join public.company_branches cb on cb.id = msm.company_branch_id
    left join public.companies c on c.id = cb.company_id
    where msm.student_id = p_student_id
      and msm.round_id = p_round_id
      and msm.status = 'accepted'::public.match_status
    order by msm.started_at desc
    limit 1;

  -- 1) Private Teacher <-> Student room
  if v_teacher_id is not null then
    if not exists (
      select 1 from public.chat_rooms
      where room_type = 'student_teacher'
        and student_id = p_student_id
        and teacher_id = v_teacher_id
    ) then
      insert into public.chat_rooms (student_id, mentor_id, teacher_id, room_type, title)
      values (
        p_student_id,
        null,
        v_teacher_id,
        'student_teacher',
        'ครูนิเทศ–นักศึกษา: ' || v_student_name || ' · ' || v_teacher_name
      );
    end if;
  end if;

  -- 2) Private Mentor <-> Student room
  if v_mentor_id is not null then
    if not exists (
      select 1 from public.chat_rooms
      where room_type = 'student_mentor'
        and student_id = p_student_id
        and mentor_id = v_mentor_id
    ) then
      insert into public.chat_rooms (student_id, mentor_id, teacher_id, room_type, title)
      values (
        p_student_id,
        v_mentor_id,
        null,
        'student_mentor',
        'พี่เลี้ยง–นักศึกษา: ' || v_student_name || ' · ' || v_mentor_name
      );
    end if;
  end if;

  -- 3) 3-Party Group room (ONLY when BOTH teacher AND mentor are confirmed)
  if v_teacher_id is not null and v_mentor_id is not null then
    if not exists (
      select 1 from public.chat_rooms
      where room_type = 'group'
        and student_id = p_student_id
        and teacher_id = v_teacher_id
        and mentor_id = v_mentor_id
    ) then
      insert into public.chat_rooms (student_id, mentor_id, teacher_id, room_type, title)
      values (
        p_student_id,
        v_mentor_id,
        v_teacher_id,
        'group',
        'ห้องกลุ่ม 3 ฝ่าย: ' || v_student_name || ' (' || v_branch_name || ')'
      );
    end if;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. IMPROVED MINIMAL STUDENT SEARCH FOR TEACHERS (INCLUDES DEPARTMENT NAME)
-- ----------------------------------------------------------------------------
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
  v_raw text := trim(coalesce(p_query, ''));
  v_q text := '%' || lower(v_raw) || '%';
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
      v_raw = ''
      or lower(coalesce(p.full_name, '')) like v_q
      or lower(coalesce(p.student_code, '')) like v_q
      or lower(coalesce(d.name_th, '')) like v_q
      or lower(coalesce(p.study_group_text, '')) like v_q
    )
  order by p.full_name asc
  limit 40;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. FIX ENUM CASTING IN match_invite_codes POLICY & helper predicates
-- ----------------------------------------------------------------------------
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
      and mr.status = 'pending'::public.match_status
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
      and status = 'accepted'::public.match_status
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
      and status = 'accepted'::public.match_status
  );
$$;

drop policy if exists "invite_code_write_authorized" on public.match_invite_codes;
create policy "invite_code_write_authorized" on public.match_invite_codes
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      (match_type = 'mentor_student'::public.match_type and public.is_verified_mentor(auth.uid()))
      or (match_type = 'teacher_student'::public.match_type and public.is_verified_teacher(auth.uid()))
      or public.is_verified_super_admin()
    )
  );

-- Restrict chat_rooms to SELECT-only for authorized participants (rooms created via RPC)
drop policy if exists "chat_room_access" on public.chat_rooms;
drop policy if exists "chat_room_select_authorized" on public.chat_rooms;
create policy "chat_room_select_authorized" on public.chat_rooms
  for select to authenticated
  using (
    student_id = auth.uid()
    or mentor_id = auth.uid()
    or teacher_id = auth.uid()
    or public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
  );

-- ----------------------------------------------------------------------------
-- 4. FIX create_match_request_secure (EXPLICIT ENUM CASTS + DUPLICATE GUARDS)
-- ----------------------------------------------------------------------------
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
  v_match_type public.match_type;
  v_caller_role public.user_role;
  v_caller_name text;
  v_target public.profiles%rowtype;
  v_branch public.company_branches%rowtype;
  v_req_id uuid;
  v_effective_branch uuid := null;
  v_clean_msg text := nullif(trim(coalesce(p_message, '')), '');
  v_default_msg text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งคำขอจับคู่';
  end if;

  if p_match_type is null or p_match_type not in ('mentor_student', 'teacher_student') then
    raise exception 'ประเภทคำขอจับคู่ไม่ถูกต้อง';
  end if;
  v_match_type := p_match_type::public.match_type;

  if p_round_id is null then
    raise exception 'กรุณาเลือกรอบการฝึกงานที่เปิดใช้งาน';
  end if;
  if not exists (
    select 1 from public.internship_rounds
    where id = p_round_id and is_closed = false
  ) then
    raise exception 'รอบการฝึกงานที่เลือกปิดแล้วหรือไม่พบในระบบ';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_caller_role, v_caller_name
    from public.profiles
    where id = auth.uid();

  if v_caller_role is null then
    raise exception 'ไม่พบข้อมูลบัญชีผู้ใช้งานของคุณ';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception 'ไม่พบผู้รับคำขอที่ระบุ';
  end if;

  -- Serialize requests for this student & round to prevent duplicate race conditions
  perform pg_advisory_xact_lock(hashtext('match_req:' || p_student_id::text || ':' || p_round_id::text));

  if v_match_type = 'mentor_student'::public.match_type then
    if v_caller_role <> 'student'::public.user_role then
      raise exception 'เฉพาะนักศึกษาเท่านั้นที่สามารถส่งคำขอเข้าฝึกงานได้';
    end if;
    if p_student_id <> auth.uid() then
      raise exception 'ไม่สามารถส่งคำขอเข้าฝึกงานแทนนักศึกษาคนอื่นได้';
    end if;
    if v_target.role <> 'mentor'::public.user_role then
      raise exception 'ผู้รับคำขอต้องเป็นพี่เลี้ยงสถานประกอบการ';
    end if;
    if v_target.account_status <> 'approved'::public.account_status then
      raise exception 'บัญชีพี่เลี้ยงที่เลือกยังไม่ผ่านการอนุมัติ';
    end if;
    if exists (
      select 1 from public.mentor_student_matches
      where student_id = auth.uid()
        and round_id = p_round_id
        and status = 'accepted'::public.match_status
    ) then
      raise exception 'คุณมีสถานที่ฝึกงานที่ได้รับการอนุมัติแล้วในรอบนี้ หากต้องการย้ายให้ติดต่อผู้ดูแลระบบ';
    end if;
    if exists (
      select 1 from public.match_requests
      where student_id = auth.uid()
        and target_id = p_target_id
        and round_id = p_round_id
        and match_type = 'mentor_student'::public.match_type
        and status = 'pending'::public.match_status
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

    v_default_msg := 'นักศึกษา ' || v_caller_name || ' ขอเข้าฝึกงานในรอบปัจจุบัน';
  else
    -- teacher_student: ONLY verified teacher can request to supervise a student
    if v_caller_role <> 'teacher'::public.user_role then
      raise exception 'เฉพาะครูนิเทศเท่านั้นที่สามารถส่งคำขอจับคู่นักศึกษาได้';
    end if;
    if v_target.role <> 'student'::public.user_role or p_target_id <> p_student_id then
      raise exception 'ผู้รับคำขอต้องเป็นนักศึกษาที่ระบุ';
    end if;
    if exists (
      select 1 from public.teacher_student_matches
      where student_id = p_student_id
        and round_id = p_round_id
        and status = 'accepted'::public.match_status
    ) then
      raise exception 'นักศึกษารายนี้มีครูนิเทศที่ยืนยันแล้วในรอบนี้ หากต้องการเปลี่ยนกรุณาติดต่อผู้ดูแลระบบ';
    end if;
    if exists (
      select 1 from public.match_requests
      where requester_id = auth.uid()
        and student_id = p_student_id
        and round_id = p_round_id
        and match_type = 'teacher_student'::public.match_type
        and status = 'pending'::public.match_status
    ) then
      raise exception 'คุณส่งคำขอเป็นครูนิเทศให้นักศึกษารายนี้แล้ว (รอนักศึกษาตอบรับ)';
    end if;

    v_default_msg := 'ครูนิเทศ ' || v_caller_name || ' ขอเป็นครูนิเทศดูแลการฝึกงานของคุณ';
  end if;

  insert into public.match_requests (
    match_type,
    requester_id,
    target_id,
    student_id,
    company_branch_id,
    round_id,
    status,
    message
  ) values (
    v_match_type,
    auth.uid(),
    p_target_id,
    p_student_id,
    v_effective_branch,
    p_round_id,
    'pending'::public.match_status,
    coalesce(v_clean_msg, v_default_msg)
  ) returning id into v_req_id;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    v_match_type,
    p_student_id,
    case when v_match_type = 'mentor_student'::public.match_type then p_target_id else auth.uid() end,
    v_effective_branch,
    p_round_id,
    'requested',
    coalesce(v_clean_msg, v_default_msg),
    auth.uid()
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    p_target_id,
    case
      when v_match_type = 'mentor_student'::public.match_type then 'มีคำขอเข้าฝึกงานใหม่รอพิจารณา'
      else 'มีคำขอเป็นครูนิเทศใหม่จาก ' || v_caller_name
    end,
    coalesce(v_clean_msg, v_default_msg),
    'matching',
    '/matching?requestId=' || v_req_id::text,
    'match_requested'
  );

  return v_req_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. FIX respond_match_request_secure (ENUM CASTS + AUTO CHAT ROOMS + ALERTS)
-- ----------------------------------------------------------------------------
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
  v_action public.match_status;
  v_mentor_profile public.profiles%rowtype;
  v_actor_name text;
  v_branch_id uuid;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_partner_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_action is null or p_action not in ('accepted', 'rejected', 'cancelled') then
    raise exception 'การดำเนินการไม่ถูกต้อง';
  end if;
  v_action := p_action::public.match_status;

  select * into v_req from public.match_requests where id = p_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอจับคู่ที่ระบุ';
  end if;
  if v_req.status <> 'pending'::public.match_status then
    raise exception 'คำขอนี้ได้รับการดำเนินการไปแล้ว (สถานะปัจจุบัน: %)', v_req.status::text;
  end if;

  select coalesce(nullif(trim(full_name), ''), email)
    into v_actor_name
    from public.profiles
    where id = auth.uid();

  if v_action = 'cancelled'::public.match_status then
    if v_req.requester_id <> auth.uid() then
      raise exception 'เฉพาะผู้ส่งคำขอเท่านั้นที่สามารถยกเลิกคำขอนี้ได้';
    end if;
  else
    if v_req.requester_id = auth.uid() then
      raise exception 'ผู้ส่งคำขอไม่สามารถอนุมัติหรือปฏิเสธคำขอของตนเองได้';
    end if;

    if v_req.match_type = 'mentor_student'::public.match_type then
      if v_req.target_id <> auth.uid() then
        raise exception 'เฉพาะพี่เลี้ยงผู้รับคำขอเท่านั้นที่สามารถอนุมัติหรือปฏิเสธคำขอฝึกงานได้';
      end if;
      if not public.is_verified_mentor(auth.uid()) then
        raise exception 'บัญชีพี่เลี้ยงของคุณต้องได้รับการยืนยันและอนุมัติก่อนรับนักศึกษาเข้าฝึกงาน';
      end if;
      if v_action = 'rejected'::public.match_status and v_clean_note is null then
        raise exception 'กรุณาระบุเหตุผลในการปฏิเสธคำขอฝึกงาน';
      end if;
    else
      if v_req.target_id <> auth.uid() or v_req.student_id <> auth.uid() then
        raise exception 'เฉพาะนักศึกษาที่ได้รับคำขอเท่านั้นที่สามารถตอบรับหรือปฏิเสธครูนิเทศได้';
      end if;
    end if;
  end if;

  update public.match_requests
  set
    status = v_action,
    response_note = v_clean_note,
    responded_at = now()
  where id = p_request_id;

  if v_action = 'accepted'::public.match_status then
    if v_req.match_type = 'mentor_student'::public.match_type then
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
        where student_id = v_req.student_id
          and round_id = v_req.round_id
          and status = 'accepted'::public.match_status
      ) then
        raise exception 'นักศึกษารายนี้มีสถานที่ฝึกงานที่ได้รับการอนุมัติแล้วในรอบนี้';
      end if;

      insert into public.mentor_student_matches (
        mentor_id, student_id, company_branch_id, round_id, status
      ) values (
        v_partner_id, v_req.student_id, v_branch_id, v_req.round_id, 'accepted'::public.match_status
      );
    else
      v_partner_id := v_req.requester_id;
      if exists (
        select 1 from public.teacher_student_matches
        where student_id = v_req.student_id
          and round_id = v_req.round_id
          and status = 'accepted'::public.match_status
      ) then
        raise exception 'คุณมีครูนิเทศที่ยืนยันแล้วในรอบนี้';
      end if;

      insert into public.teacher_student_matches (
        teacher_id, student_id, round_id, status
      ) values (
        v_partner_id, v_req.student_id, v_req.round_id, 'accepted'::public.match_status
      )
      on conflict do nothing;
    end if;

    -- Auto-create 1-on-1 chat room AND 3-party group room (when both mentor & teacher exist)
    perform public.ensure_match_chat_rooms(v_req.student_id, v_req.round_id);
  else
    v_partner_id := case when v_req.match_type = 'mentor_student'::public.match_type then v_req.target_id else v_req.requester_id end;
    v_branch_id := v_req.company_branch_id;
  end if;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    v_req.match_type,
    v_req.student_id,
    v_partner_id,
    v_branch_id,
    v_req.round_id,
    v_action::text,
    coalesce(v_clean_note, 'อัปเดตสถานะเป็น ' || v_action::text),
    auth.uid()
  );

  insert into public.audit_logs (
    actor_id, action, table_name, record_id, old_data, new_data
  ) values (
    auth.uid(),
    'match_' || v_action::text,
    'match_requests',
    p_request_id,
    jsonb_build_object('status', 'pending', 'match_type', v_req.match_type::text),
    jsonb_build_object(
      'status', v_action::text,
      'match_type', v_req.match_type::text,
      'student_id', v_req.student_id,
      'note', v_clean_note,
      'company_branch_id', v_branch_id
    )
  );

  if v_action <> 'cancelled'::public.match_status then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_req.requester_id,
      case
        when v_action = 'accepted'::public.match_status and v_req.match_type = 'teacher_student'::public.match_type
          then 'นักศึกษา ' || coalesce(v_actor_name, '') || ' ตอบรับคำขอเป็นครูนิเทศแล้ว'
        when v_action = 'accepted'::public.match_status
          then 'คำขอเข้าฝึกงานของคุณได้รับการอนุมัติแล้ว'
        when v_req.match_type = 'teacher_student'::public.match_type
          then 'นักศึกษา ' || coalesce(v_actor_name, '') || ' ปฏิเสธคำขอเป็นครูนิเทศ'
        else 'คำขอเข้าฝึกงานของคุณถูกปฏิเสธ'
      end,
      coalesce(
        v_clean_note,
        case
          when v_action = 'accepted'::public.match_status then 'ระบบสร้างห้องแชตให้อัตโนมัติแล้ว สามารถเปิดดูรายละเอียดได้ทันที'
          else 'สามารถตรวจสอบรายละเอียดได้ที่หน้าระบบจับคู่'
        end
      ),
      'matching',
      '/matching?requestId=' || p_request_id::text,
      'match_' || v_action::text
    );
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. FIX redeem_match_invite (ENUM CASTS + DUPLICATE GUARDS + DEEP LINK)
-- ----------------------------------------------------------------------------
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
  where upper(code) = upper(trim(coalesce(p_code, '')))
    and is_active = true
    and expires_at > now()
    and used_count < max_uses
  for update;

  if not found then
    raise exception 'ไม่พบรหัสเชิญที่ใช้งานได้ รหัสอาจหมดอายุหรือถูกใช้ครบจำนวนแล้ว';
  end if;

  if v_inv.match_type = 'mentor_student'::public.match_type and exists (
    select 1 from public.mentor_student_matches
    where student_id = auth.uid() and round_id = v_inv.round_id and status = 'accepted'::public.match_status
  ) then
    raise exception 'คุณมีสถานที่ฝึกงานที่ได้รับการอนุมัติแล้วในรอบนี้';
  end if;

  if v_inv.match_type = 'teacher_student'::public.match_type and exists (
    select 1 from public.teacher_student_matches
    where student_id = auth.uid() and round_id = v_inv.round_id and status = 'accepted'::public.match_status
  ) then
    raise exception 'คุณมีครูนิเทศที่ยืนยันแล้วในรอบนี้';
  end if;

  if exists (
    select 1 from public.match_requests
    where student_id = auth.uid()
      and target_id = v_inv.owner_id
      and round_id = v_inv.round_id
      and match_type = v_inv.match_type
      and status = 'pending'::public.match_status
  ) then
    raise exception 'คุณมีคำขอที่รอพิจารณาอยู่แล้วกับรหัสเชิญนี้';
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
    'pending'::public.match_status,
    'ส่งคำขอเชื่อมต่อผ่านรหัสเชิญ ' || v_inv.code
  ) returning id into v_req_id;

  update public.match_invite_codes
  set used_count = used_count + 1
  where id = v_inv.id;

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    v_inv.match_type,
    auth.uid(),
    v_inv.owner_id,
    v_inv.company_branch_id,
    v_inv.round_id,
    'requested',
    'ใช้รหัสเชิญ ' || v_inv.code,
    auth.uid()
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_inv.owner_id,
    'มีคำขอจับคู่ใหม่จากรหัสเชิญ ' || v_inv.code,
    'กรุณาเปิดหน้าระบบจับคู่เพื่อตรวจสอบและดำเนินการ',
    'matching',
    '/matching?requestId=' || v_req_id::text,
    'match_requested'
  );

  return v_req_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. AUDITED ADMIN TRANSFER / REASSIGN RPCs (PRESERVES DIRECT-WRITE LOCK)
-- ----------------------------------------------------------------------------
create or replace function public.admin_transfer_mentor_secure(
  p_student_id uuid,
  p_new_mentor_id uuid,
  p_new_branch_id uuid,
  p_round_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not (public.is_verified_super_admin() or public.has_admin_permission('manage_students')) then
    raise exception 'คุณไม่มีสิทธิ์ย้ายสถานประกอบการหรือพี่เลี้ยง';
  end if;
  if v_clean_reason is null then
    raise exception 'กรุณาระบุเหตุผลในการย้ายสถานประกอบการ';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_new_mentor_id and role = 'mentor'::public.user_role and account_status = 'approved'::public.account_status
  ) then
    raise exception 'พี่เลี้ยงปลายทางต้องมีบทบาทพี่เลี้ยงและได้รับการอนุมัติแล้ว';
  end if;

  update public.mentor_student_matches
  set
    status = 'ended'::public.match_status,
    ended_at = now(),
    end_reason = v_clean_reason
  where student_id = p_student_id
    and round_id = p_round_id
    and status = 'accepted'::public.match_status;

  insert into public.mentor_student_matches (
    mentor_id, student_id, company_branch_id, round_id, status
  ) values (
    p_new_mentor_id, p_student_id, p_new_branch_id, p_round_id, 'accepted'::public.match_status
  );

  perform public.ensure_match_chat_rooms(p_student_id, p_round_id);

  insert into public.match_history (
    match_type, student_id, partner_id, company_branch_id, round_id, action, note, actor_id
  ) values (
    'mentor_student'::public.match_type, p_student_id, p_new_mentor_id, p_new_branch_id,
    p_round_id, 'transferred', v_clean_reason, auth.uid()
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    auth.uid(), 'admin_transfer_mentor', 'mentor_student_matches', p_student_id,
    jsonb_build_object(
      'student_id', p_student_id,
      'new_mentor_id', p_new_mentor_id,
      'new_branch_id', p_new_branch_id,
      'round_id', p_round_id,
      'reason', v_clean_reason
    )
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values
    (p_student_id, 'ผู้ดูแลระบบย้ายสถานประกอบการให้คุณแล้ว', v_clean_reason, 'matching', '/matching', 'match_transferred'),
    (p_new_mentor_id, 'มีนักศึกษาฝึกงานย้ายมาอยู่ในความดูแลของคุณ', v_clean_reason, 'matching', '/matching', 'match_transferred');
end;
$$;

create or replace function public.admin_reassign_teacher_secure(
  p_student_id uuid,
  p_new_teacher_id uuid,
  p_round_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not (
    public.is_verified_super_admin()
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
  ) then
    raise exception 'คุณไม่มีสิทธิ์เปลี่ยนครูนิเทศ';
  end if;
  if v_clean_reason is null then
    raise exception 'กรุณาระบุเหตุผลในการเปลี่ยนครูนิเทศ';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_new_teacher_id and role = 'teacher'::public.user_role and account_status = 'approved'::public.account_status
  ) then
    raise exception 'ครูนิเทศปลายทางต้องมีบทบาทครูนิเทศและได้รับการอนุมัติแล้ว';
  end if;

  update public.teacher_student_matches
  set
    status = 'ended'::public.match_status,
    ended_at = now(),
    end_reason = v_clean_reason
  where student_id = p_student_id
    and round_id = p_round_id
    and status = 'accepted'::public.match_status;

  insert into public.teacher_student_matches (
    teacher_id, student_id, round_id, status
  ) values (
    p_new_teacher_id, p_student_id, p_round_id, 'accepted'::public.match_status
  );

  perform public.ensure_match_chat_rooms(p_student_id, p_round_id);

  insert into public.match_history (
    match_type, student_id, partner_id, round_id, action, note, actor_id
  ) values (
    'teacher_student'::public.match_type, p_student_id, p_new_teacher_id,
    p_round_id, 'transferred', v_clean_reason, auth.uid()
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    auth.uid(), 'admin_reassign_teacher', 'teacher_student_matches', p_student_id,
    jsonb_build_object(
      'student_id', p_student_id,
      'new_teacher_id', p_new_teacher_id,
      'round_id', p_round_id,
      'reason', v_clean_reason
    )
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values
    (p_student_id, 'ผู้ดูแลระบบเปลี่ยนครูนิเทศให้คุณแล้ว', v_clean_reason, 'matching', '/matching', 'match_transferred'),
    (p_new_teacher_id, 'มีนักศึกษาถูกมอบหมายให้อยู่ในความดูแลของคุณ', v_clean_reason, 'matching', '/matching', 'match_transferred');
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. REALTIME PUBLICATION FOR MATCHING & CHAT ROOMS (IDEMPOTENT)
-- ----------------------------------------------------------------------------
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'notifications',
    'match_requests',
    'teacher_student_matches',
    'mentor_student_matches',
    'chat_rooms',
    'chat_messages'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 9. LOCK DOWN EXECUTE GRANTS (AUTHENTICATED ONLY, NO ANON/PUBLIC)
-- ----------------------------------------------------------------------------
revoke all on function public.ensure_match_chat_rooms(uuid, uuid) from public, anon, authenticated;
revoke all on function public.search_students_for_matching(text) from public, anon;
revoke all on function public.create_match_request_secure(text, uuid, uuid, uuid, uuid, text) from public, anon;
revoke all on function public.respond_match_request_secure(uuid, text, text) from public, anon;
revoke all on function public.redeem_match_invite(text) from public, anon;
revoke all on function public.admin_transfer_mentor_secure(uuid, uuid, uuid, uuid, text) from public, anon;
revoke all on function public.admin_reassign_teacher_secure(uuid, uuid, uuid, text) from public, anon;

grant execute on function public.search_students_for_matching(text) to authenticated;
grant execute on function public.create_match_request_secure(text, uuid, uuid, uuid, uuid, text) to authenticated;
grant execute on function public.respond_match_request_secure(uuid, text, text) to authenticated;
grant execute on function public.redeem_match_invite(text) to authenticated;
grant execute on function public.admin_transfer_mentor_secure(uuid, uuid, uuid, uuid, text) to authenticated;
grant execute on function public.admin_reassign_teacher_secure(uuid, uuid, uuid, text) to authenticated;

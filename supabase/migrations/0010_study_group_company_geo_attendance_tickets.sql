-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0010:
--   1. Free-text Student Study Group (profiles.study_group_text)
--   2. Free-text Mentor Company Input, Company Approval & Join Requests
--   3. Company Branch Map Pinning, Verification, Radius (default 100m) & History
--   4. Server-side Haversine GPS Attendance Verification, Offsite Requests &
--      Private Storage Bucket `attendance-evidence`
--   5. Ticket Evidence Attachment Notification Trigger & Safe Profile Guard
-- Non-destructive & idempotent: preserves all existing tables, users, and data.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PROFILES: FREE-TEXT STUDY GROUP & MENTOR COMPANY INPUT COLUMNS
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists study_group_text text,
  add column if not exists company_name_input text,
  add column if not exists business_type text,
  add column if not exists company_address_input text;

-- Backfill study_group_text from existing study_group_id if not yet populated
do $$
begin
  perform set_config('app.bypass_profile_guard', 'true', true);
  update public.profiles p
  set study_group_text = sg.room_code
  from public.study_groups sg
  where p.study_group_id = sg.id
    and (p.study_group_text is null or trim(p.study_group_text) = '');
end $$;

-- ----------------------------------------------------------------------------
-- 2. COMPANIES & COMPANY BRANCHES: APPROVAL, LOCATION VERIFICATION & RADIUS
-- ----------------------------------------------------------------------------
alter table public.companies
  add column if not exists approval_status text not null default 'approved'
    check (approval_status in ('pending', 'approved', 'rejected')),
  add column if not exists review_note text,
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists reviewed_at timestamptz;

alter table public.company_branches
  add column if not exists geofence_radius_meters integer not null default 100
    check (geofence_radius_meters between 30 and 5000),
  add column if not exists location_verified boolean not null default false,
  add column if not exists location_updated_at timestamptz,
  add column if not exists location_updated_by uuid references public.profiles(id) on delete set null;

-- Default new branches to 100m radius
alter table public.company_branches
  alter column geofence_radius_m set default 100;

-- Keep geofence_radius_m and geofence_radius_meters synchronized
update public.company_branches
set geofence_radius_meters = geofence_radius_m
where geofence_radius_m is not null
  and geofence_radius_meters <> geofence_radius_m;

create or replace function public.sync_branch_geofence_radius()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.geofence_radius_meters is not null and new.geofence_radius_m is null then
      new.geofence_radius_m := new.geofence_radius_meters;
    elsif new.geofence_radius_m is not null then
      new.geofence_radius_meters := new.geofence_radius_m;
    else
      new.geofence_radius_m := 100;
      new.geofence_radius_meters := 100;
    end if;
  else
    if new.geofence_radius_meters is distinct from old.geofence_radius_meters then
      new.geofence_radius_m := new.geofence_radius_meters;
    elsif new.geofence_radius_m is distinct from old.geofence_radius_m then
      new.geofence_radius_meters := new.geofence_radius_m;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_branch_geofence_radius on public.company_branches;
create trigger trg_sync_branch_geofence_radius
  before insert or update on public.company_branches
  for each row execute function public.sync_branch_geofence_radius();

-- Mark already-configured non-zero coordinates created earlier as unverified only if null/zero
-- (Existing valid admin-entered branches keep their coordinates; admins can verify via UI)
create table if not exists public.company_location_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.company_branches(id) on delete cascade,
  old_latitude double precision,
  old_longitude double precision,
  old_address text,
  old_radius_m integer,
  new_latitude double precision,
  new_longitude double precision,
  new_address text,
  new_radius_m integer,
  changed_by uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_company_location_history_branch
  on public.company_location_history (branch_id, created_at desc);

create table if not exists public.company_join_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  company_branch_id uuid not null references public.company_branches(id) on delete cascade,
  job_title text,
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_company_join_requests_status
  on public.company_join_requests (status, created_at desc);
create index if not exists idx_company_join_requests_requester
  on public.company_join_requests (requester_id, created_at desc);

drop trigger if exists trg_touch_company_join_requests on public.company_join_requests;
create trigger trg_touch_company_join_requests
  before update on public.company_join_requests
  for each row execute function public.touch_updated_at();

-- Helper: notify company admins
create or replace function public.notify_company_admins(
  p_title text,
  p_body text,
  p_event_type text,
  p_exclude_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  select p.id, p_title, p_body, 'verification', '/admin', p_event_type
  from public.profiles p
  where p.email_verified_at is not null
    and p.account_status <> 'suspended'::public.account_status
    and (p_exclude_user_id is null or p.id <> p_exclude_user_id)
    and (
      (p.is_super_admin = true and p.account_status = 'approved'::public.account_status)
      or exists (
        select 1 from public.admin_permissions ap
        where ap.user_id = p.id
          and ap.is_active = true
          and 'manage_companies' = any(ap.permissions)
      )
      or (
        p.role = 'admin'::public.user_role
        and p.account_status = 'approved'::public.account_status
        and not exists (select 1 from public.admin_permissions ap where ap.user_id = p.id)
      )
    );
end;
$$;

-- Helper: check if caller can edit a company branch's location (NOT students)
create or replace function public.can_manage_company_branch(p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.company_branches cb
    join public.companies c on c.id = cb.company_id
    join public.profiles p on p.id = auth.uid()
    where cb.id = p_branch_id
      and p.role <> 'student'::public.user_role
      and (
        public.has_admin_permission('manage_companies')
        or (p.role = 'mentor'::public.user_role and (p.company_branch_id = cb.id or c.created_by = auth.uid()))
      )
  );
$$;

-- RPC: Mentor creates a new pending company + branch (never auto-links existing company)
create or replace function public.submit_company_request(
  p_company_name text,
  p_branch_name text default 'สำนักงานใหญ่',
  p_business_type text default null,
  p_address text default '',
  p_province text default 'กรุงเทพมหานคร',
  p_phone text default null,
  p_email text default null,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_geofence_radius_m integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_company_name text := trim(coalesce(p_company_name, ''));
  v_branch_name text := coalesce(nullif(trim(coalesce(p_branch_name, '')), ''), 'สำนักงานใหญ่');
  v_address text := coalesce(nullif(trim(coalesce(p_address, '')), ''), '');
  v_province text := coalesce(nullif(trim(coalesce(p_province, '')), ''), 'กรุงเทพมหานคร');
  v_radius integer := greatest(30, least(5000, coalesce(p_geofence_radius_m, 100)));
  v_company_id uuid;
  v_branch_id uuid;
  v_is_admin boolean;
  v_has_valid_pin boolean := false;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งข้อมูลสถานประกอบการ';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'student'::public.user_role then
    raise exception 'นักศึกษาไม่มีสิทธิ์สร้างหรือแก้ไขสถานประกอบการ';
  end if;

  if v_company_name = '' then
    raise exception 'กรุณาระบุชื่อสถานประกอบการ';
  end if;

  if exists (select 1 from public.companies where lower(trim(name)) = lower(v_company_name)) then
    raise exception 'พบชื่อสถานประกอบการนี้ในระบบแล้ว กรุณาส่งคำขอเข้าร่วมสถานประกอบการเดิมแทน หรือระบุชื่อสาขา/ชื่อเต็มให้ชัดเจน';
  end if;

  if p_latitude is not null or p_longitude is not null then
    if p_latitude is null or p_longitude is null
       or p_latitude < -90 or p_latitude > 90
       or p_longitude < -180 or p_longitude > 180
       or (abs(p_latitude) < 0.0001 and abs(p_longitude) < 0.0001) then
      raise exception 'พิกัดละติจูด/ลองจิจูดไม่ถูกต้อง (ห้ามใช้ 0,0)';
    end if;
    v_has_valid_pin := true;
  end if;

  v_is_admin := public.has_admin_permission('manage_companies');

  insert into public.companies (
    name, business_type, contact_email, contact_phone,
    approval_status, is_active, created_by
  ) values (
    v_company_name,
    nullif(trim(coalesce(p_business_type, '')), ''),
    nullif(trim(coalesce(p_email, '')), ''),
    nullif(trim(coalesce(p_phone, '')), ''),
    case when v_is_admin then 'approved' else 'pending' end,
    true,
    auth.uid()
  ) returning id into v_company_id;

  insert into public.company_branches (
    company_id, branch_name, address, province, phone,
    latitude, longitude, geofence_radius_m, geofence_radius_meters,
    location_verified, location_updated_at, location_updated_by
  ) values (
    v_company_id, v_branch_name, v_address, v_province,
    nullif(trim(coalesce(p_phone, '')), ''),
    case when v_has_valid_pin then p_latitude else null end,
    case when v_has_valid_pin then p_longitude else null end,
    v_radius, v_radius,
    (v_is_admin and v_has_valid_pin),
    case when v_has_valid_pin then now() else null end,
    case when v_has_valid_pin then auth.uid() else null end
  ) returning id into v_branch_id;

  if v_has_valid_pin then
    insert into public.company_location_history (
      company_id, branch_id, new_latitude, new_longitude, new_address, new_radius_m, changed_by, note
    ) values (
      v_company_id, v_branch_id, p_latitude, p_longitude, v_address, v_radius, auth.uid(),
      'บันทึกตำแหน่งเริ่มต้นของสถานประกอบการ'
    );
  end if;

  -- Save mentor metadata WITHOUT auto-approving company_branch_id if not admin
  perform set_config('app.bypass_profile_guard', 'true', true);
  update public.profiles
  set
    company_name_input = v_company_name,
    business_type = coalesce(nullif(trim(coalesce(p_business_type, '')), ''), business_type),
    company_address_input = case when v_address <> '' then v_address else company_address_input end,
    company_branch_id = case when v_is_admin then v_branch_id else company_branch_id end
  where id = auth.uid();

  if not v_is_admin then
    perform public.notify_company_admins(
      'มีคำขอเพิ่มสถานประกอบการใหม่',
      v_company_name || ' (' || v_branch_name || ') รอการตรวจสอบและอนุมัติ',
      'company_pending',
      auth.uid()
    );
  end if;

  insert into public.audit_logs (actor_id, action, table_name, record_id, summary, new_data)
  values (
    auth.uid(), 'company_requested', 'companies', v_company_id,
    'สร้างคำขอสถานประกอบการ ' || v_company_name,
    jsonb_build_object('company_id', v_company_id, 'branch_id', v_branch_id, 'has_pin', v_has_valid_pin, 'radius_m', v_radius)
  );

  return jsonb_build_object('company_id', v_company_id, 'branch_id', v_branch_id, 'approval_status', case when v_is_admin then 'approved' else 'pending' end);
end;
$$;

-- RPC: Mentor requests to join an existing company branch (NO auto-link)
create or replace function public.request_join_company(
  p_branch_id uuid,
  p_job_title text default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_branch record;
  v_req_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role <> 'mentor'::public.user_role and not public.has_admin_permission('manage_companies') then
    raise exception 'เฉพาะพี่เลี้ยงสถานประกอบการเท่านั้นที่สามารถส่งคำขอเข้าร่วมได้';
  end if;

  select cb.id as branch_id, cb.company_id, cb.branch_name, c.name as company_name
    into v_branch
    from public.company_branches cb
    join public.companies c on c.id = cb.company_id
    where cb.id = p_branch_id;

  if not found then
    raise exception 'ไม่พบข้อมูลสาขาสถานประกอบการที่เลือก';
  end if;

  if exists (
    select 1 from public.company_join_requests
    where requester_id = auth.uid()
      and company_branch_id = p_branch_id
      and status = 'pending'
  ) then
    raise exception 'คุณได้ส่งคำขอเข้าร่วมสถานประกอบการนี้ไว้แล้ว กรุณารอผู้ดูแลระบบตรวจสอบ';
  end if;

  insert into public.company_join_requests (
    requester_id, company_id, company_branch_id, job_title, note, status
  ) values (
    auth.uid(), v_branch.company_id, v_branch.branch_id,
    nullif(trim(coalesce(p_job_title, '')), ''),
    nullif(trim(coalesce(p_note, '')), ''),
    'pending'
  ) returning id into v_req_id;

  perform set_config('app.bypass_profile_guard', 'true', true);
  update public.profiles
  set company_name_input = v_branch.company_name
  where id = auth.uid();

  perform public.notify_company_admins(
    'มีคำขอเข้าร่วมสถานประกอบการ',
    'พี่เลี้ยงขอเข้าร่วม ' || v_branch.company_name || ' (' || v_branch.branch_name || ')',
    'company_join_requested',
    auth.uid()
  );

  return v_req_id;
end;
$$;

-- RPC: Update company branch pin / address / radius (students blocked)
create or replace function public.update_company_branch_location(
  p_branch_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_address text default null,
  p_radius_m integer default 100,
  p_verify boolean default false,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_branch public.company_branches%rowtype;
  v_is_admin boolean;
  v_radius integer := greatest(30, least(5000, coalesce(p_radius_m, 100)));
  v_new_address text;
  v_new_verified boolean;
  v_company_name text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  if not public.can_manage_company_branch(p_branch_id) then
    raise exception 'คุณไม่มีสิทธิ์แก้ไขตำแหน่งหรือรัศมีของสถานประกอบการนี้';
  end if;

  if p_latitude is null or p_longitude is null
     or p_latitude < -90 or p_latitude > 90
     or p_longitude < -180 or p_longitude > 180
     or (abs(p_latitude) < 0.0001 and abs(p_longitude) < 0.0001) then
    raise exception 'พิกัดละติจูด/ลองจิจูดไม่ถูกต้อง กรุณาปักหมุดตำแหน่งจริง (ห้ามใช้ 0,0)';
  end if;

  select * into v_branch from public.company_branches where id = p_branch_id for update;
  if not found then
    raise exception 'ไม่พบสาขาสถานประกอบการที่ระบุ';
  end if;

  select name into v_company_name from public.companies where id = v_branch.company_id;
  v_is_admin := public.has_admin_permission('manage_companies');
  v_new_address := coalesce(nullif(trim(coalesce(p_address, '')), ''), v_branch.address);
  -- If mentor changes location/radius, ALWAYS require admin re-verification!
  v_new_verified := case when v_is_admin then coalesce(p_verify, v_branch.location_verified) else false end;

  insert into public.company_location_history (
    company_id, branch_id,
    old_latitude, old_longitude, old_address, old_radius_m,
    new_latitude, new_longitude, new_address, new_radius_m,
    changed_by, note
  ) values (
    v_branch.company_id, v_branch.id,
    v_branch.latitude, v_branch.longitude, v_branch.address, v_branch.geofence_radius_m,
    p_latitude, p_longitude, v_new_address, v_radius,
    auth.uid(),
    coalesce(nullif(trim(coalesce(p_note, '')), ''), case when v_is_admin then 'ผู้ดูแลระบบอัปเดตตำแหน่งสถานประกอบการ' else 'พี่เลี้ยงอัปเดตตำแหน่งสถานประกอบการ (รอตรวจสอบใหม่)' end)
  );

  update public.company_branches
  set
    latitude = p_latitude,
    longitude = p_longitude,
    address = v_new_address,
    geofence_radius_m = v_radius,
    geofence_radius_meters = v_radius,
    location_verified = v_new_verified,
    location_updated_at = now(),
    location_updated_by = auth.uid()
  where id = p_branch_id;

  if not v_is_admin then
    perform public.notify_company_admins(
      'สถานประกอบการแก้ไขพิกัด GPS',
      coalesce(v_company_name, '') || ' (' || v_branch.branch_name || ') ปรับตำแหน่งหรือรัศมีเป็น ' || v_radius || ' ม. กรุณาตรวจสอบใหม่',
      'company_location_changed',
      auth.uid()
    );
  end if;

  insert into public.audit_logs (actor_id, action, table_name, record_id, summary, old_data, new_data)
  values (
    auth.uid(), 'company_location_updated', 'company_branches', p_branch_id,
    'อัปเดตพิกัด ' || coalesce(v_company_name, '') || ' (' || v_branch.branch_name || ')',
    jsonb_build_object('lat', v_branch.latitude, 'lng', v_branch.longitude, 'radius_m', v_branch.geofence_radius_m, 'verified', v_branch.location_verified),
    jsonb_build_object('lat', p_latitude, 'lng', p_longitude, 'radius_m', v_radius, 'verified', v_new_verified)
  );

  return jsonb_build_object('branch_id', p_branch_id, 'location_verified', v_new_verified, 'radius_m', v_radius);
end;
$$;

-- RPC: Admin approves/rejects a company branch & verifies location pin
create or replace function public.admin_review_company_branch(
  p_branch_id uuid,
  p_approval_status text,
  p_location_verified boolean default false,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_branch public.company_branches%rowtype;
  v_comp public.companies%rowtype;
begin
  if not public.has_admin_permission('manage_companies') then
    raise exception 'คุณไม่มีสิทธิ์อนุมัติสถานประกอบการ';
  end if;
  if p_approval_status not in ('approved', 'rejected', 'pending') then
    raise exception 'สถานะอนุมัติไม่ถูกต้อง';
  end if;

  select * into v_branch from public.company_branches where id = p_branch_id;
  if not found then
    raise exception 'ไม่พบสาขาสถานประกอบการ';
  end if;
  select * into v_comp from public.companies where id = v_branch.company_id for update;

  if p_location_verified and (
    v_branch.latitude is null or v_branch.longitude is null
    or (abs(v_branch.latitude) < 0.0001 and abs(v_branch.longitude) < 0.0001)
  ) then
    raise exception 'ไม่สามารถยืนยันพิกัดได้ เนื่องจากยังไม่ได้ปักหมุดตำแหน่งจริงบนแผนที่';
  end if;

  update public.companies
  set
    approval_status = p_approval_status,
    review_note = nullif(trim(coalesce(p_note, '')), ''),
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = v_comp.id;

  update public.company_branches
  set
    location_verified = p_location_verified,
    location_updated_at = now(),
    location_updated_by = auth.uid()
  where id = p_branch_id;

  -- Link requesting creator mentor on approval (only if not yet linked)
  if p_approval_status = 'approved' and v_comp.created_by is not null then
    perform set_config('app.bypass_profile_guard', 'true', true);
    update public.profiles
    set company_branch_id = p_branch_id
    where id = v_comp.created_by
      and role = 'mentor'::public.user_role
      and company_branch_id is null;
  end if;

  if v_comp.created_by is not null then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_comp.created_by,
      case when p_approval_status = 'approved'
        then 'อนุมัติสถานประกอบการแล้ว'
        else 'อัปเดตผลการตรวจสอบสถานประกอบการ'
      end,
      v_comp.name || ' (' || v_branch.branch_name || ')' ||
      case when p_location_verified then ' · ยืนยันพิกัดแผนที่แล้ว' else '' end,
      'verification',
      '/profile',
      'company_reviewed'
    );
  end if;
end;
$$;

-- RPC: Admin reviews a mentor join request
create or replace function public.admin_review_company_join_request(
  p_request_id uuid,
  p_status text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.company_join_requests%rowtype;
  v_company_name text;
begin
  if not public.has_admin_permission('manage_companies') then
    raise exception 'คุณไม่มีสิทธิ์พิจารณาคำขอเข้าร่วมสถานประกอบการ';
  end if;
  if p_status not in ('approved', 'rejected') then
    raise exception 'สถานะการพิจารณาไม่ถูกต้อง';
  end if;

  select * into v_req from public.company_join_requests where id = p_request_id for update;
  if not found then
    raise exception 'ไม่พบคำขอเข้าร่วมที่ระบุ';
  end if;

  select name into v_company_name from public.companies where id = v_req.company_id;

  update public.company_join_requests
  set
    status = p_status,
    review_note = nullif(trim(coalesce(p_note, '')), ''),
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = p_request_id;

  if p_status = 'approved' then
    perform set_config('app.bypass_profile_guard', 'true', true);
    update public.profiles
    set
      company_branch_id = v_req.company_branch_id,
      company_name_input = coalesce(v_company_name, company_name_input),
      job_title = coalesce(v_req.job_title, job_title)
    where id = v_req.requester_id
      and role = 'mentor'::public.user_role;
  end if;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_req.requester_id,
    case when p_status = 'approved' then 'อนุมัติคำขอเข้าร่วมสถานประกอบการแล้ว' else 'คำขอเข้าร่วมสถานประกอบการไม่ได้รับอนุมัติ' end,
    coalesce(v_company_name, '') || coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''),
    'verification',
    '/profile',
    'company_join_reviewed'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. HAVERSINE FORMULA & SERVER-SIDE GPS ATTENDANCE VERIFICATION
-- ----------------------------------------------------------------------------
create or replace function public.haversine_distance_m(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns numeric
language sql
immutable
as $$
  select round((
    6371000.0 * 2.0 * atan2(
      sqrt(
        power(sin(radians(p_lat2 - p_lat1) / 2.0), 2) +
        cos(radians(p_lat1)) * cos(radians(p_lat2)) *
        power(sin(radians(p_lng2 - p_lng1) / 2.0), 2)
      ),
      sqrt(
        greatest(0.0, 1.0 - (
          power(sin(radians(p_lat2 - p_lat1) / 2.0), 2) +
          cos(radians(p_lat1)) * cos(radians(p_lat2)) *
          power(sin(radians(p_lng2 - p_lng1) / 2.0), 2)
        ))
      )
    )
  )::numeric, 2);
$$;

alter table public.attendance_records
  add column if not exists company_branch_id uuid references public.company_branches(id) on delete set null,
  add column if not exists company_lat double precision,
  add column if not exists company_lng double precision,
  add column if not exists allowed_radius_m integer,
  add column if not exists check_in_accuracy_m numeric(8,2),
  add column if not exists check_out_accuracy_m numeric(8,2),
  add column if not exists is_within_geofence boolean,
  add column if not exists location_warning text,
  add column if not exists approval_status text not null default 'approved'
    check (approval_status in ('approved', 'pending', 'rejected'));

-- RPC: Authoritative Check-In (server timestamp, Bangkok date, server Haversine check)
create or replace function public.record_attendance_check_in(
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null,
  p_is_offsite boolean default false,
  p_offsite_reason text default null,
  p_proof_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_match public.mentor_student_matches%rowtype;
  v_branch public.company_branches%rowtype;
  v_company_name text;
  v_distance_m numeric(10,2) := null;
  v_within boolean := null;
  v_warning text := null;
  v_radius integer;
  v_record_id uuid;
  v_status public.attendance_status;
  v_approval text;
  v_has_valid_pin boolean;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนลงเวลา';
  end if;

  if exists (
    select 1 from public.attendance_records
    where student_id = auth.uid() and work_date = v_today and check_in_at is not null
  ) then
    raise exception 'คุณได้ลงเวลาเข้างานของวันนี้เรียบร้อยแล้ว';
  end if;

  select m.* into v_match
  from public.mentor_student_matches m
  join public.internship_rounds r on r.id = m.round_id
  where m.student_id = auth.uid()
    and m.status = 'accepted'::public.match_status
    and r.is_closed = false
  order by m.started_at desc
  limit 1;

  if not found then
    raise exception 'ไม่พบการจับคู่กับพี่เลี้ยงสถานประกอบการที่อนุมัติแล้ว กรุณาจับคู่ก่อนลงเวลา';
  end if;

  select * into v_branch from public.company_branches where id = v_match.company_branch_id;
  if not found then
    raise exception 'ไม่พบข้อมูลสาขาสถานประกอบการที่จับคู่ไว้';
  end if;
  select name into v_company_name from public.companies where id = v_branch.company_id;

  v_radius := coalesce(v_branch.geofence_radius_m, 100);
  v_has_valid_pin := (
    v_branch.latitude is not null
    and v_branch.longitude is not null
    and not (abs(v_branch.latitude) < 0.0001 and abs(v_branch.longitude) < 0.0001)
  );

  if p_is_offsite then
    if nullif(trim(coalesce(p_offsite_reason, '')), '') is null then
      raise exception 'กรุณาระบุเหตุผลการลงเวลานอกพื้นที่ปฏิบัติงาน';
    end if;
    if p_lat is not null and p_lng is not null and v_has_valid_pin then
      v_distance_m := public.haversine_distance_m(p_lat, p_lng, v_branch.latitude, v_branch.longitude);
      v_within := (v_distance_m <= v_radius);
    end if;
    v_status := 'offsite_pending'::public.attendance_status;
    v_approval := 'pending';
    if p_accuracy_m is not null and p_accuracy_m > 100 then
      v_warning := 'ความคลาดเคลื่อน GPS สูง (' || round(p_accuracy_m::numeric, 0)::text || ' ม.)';
    end if;
  else
    -- Normal in-area check-in: strict server validation
    if not v_has_valid_pin or not coalesce(v_branch.location_verified, false) then
      raise exception 'สถานประกอบการยังไม่ได้ปักหมุดหรือยังไม่ผ่านการตรวจสอบพิกัดจากผู้ดูแลระบบ กรุณาติดต่อพี่เลี้ยง/ผู้ดูแลระบบ หรือส่งคำขอลงเวลานอกพื้นที่พร้อมเหตุผล';
    end if;

    if p_lat is null or p_lng is null
       or p_lat < -90 or p_lat > 90
       or p_lng < -180 or p_lng > 180
       or (abs(p_lat) < 0.0001 and abs(p_lng) < 0.0001) then
      raise exception 'ไม่พบพิกัด GPS ปัจจุบันที่ถูกต้อง กรุณาเปิด GPS และลองตรวจสอบตำแหน่งใหม่';
    end if;

    if p_accuracy_m is not null and p_accuracy_m > 150 then
      raise exception 'สัญญาณ GPS มีความคลาดเคลื่อนสูง (±% ม.) กรุณาออกไปพื้นที่โล่งและกดตรวจสอบตำแหน่งใหม่อีกครั้ง', round(p_accuracy_m::numeric, 0)::text;
    end if;

    v_distance_m := public.haversine_distance_m(p_lat, p_lng, v_branch.latitude, v_branch.longitude);
    v_within := (v_distance_m <= v_radius);

    if not v_within then
      raise exception 'คุณอยู่นอกพื้นที่สถานประกอบการ (ห่างจากจุดอ้างอิง % ม. เกินรัศมีที่อนุญาต % ม.) หากปฏิบัติงานนอกสถานที่กรุณาใช้คำขอลงเวลานอกพื้นที่', round(v_distance_m, 0)::text, v_radius::text;
    end if;

    if p_accuracy_m is not null and p_accuracy_m > 60 then
      v_warning := 'ความแม่นยำ GPS ปานกลาง (±' || round(p_accuracy_m::numeric, 0)::text || ' ม.) บันทึกไว้เพื่อตรวจสอบย้อนหลัง';
    end if;

    v_status := 'present'::public.attendance_status;
    v_approval := 'approved';
  end if;

  insert into public.attendance_records (
    student_id, mentor_match_id, round_id, company_branch_id,
    work_date, shift_type, check_in_at,
    check_in_lat, check_in_lng, check_in_accuracy_m,
    company_lat, company_lng, allowed_radius_m, check_in_distance_m,
    is_within_geofence, location_warning,
    is_offsite, offsite_reason, proof_path,
    break_minutes, status, approval_status
  ) values (
    auth.uid(), v_match.id, v_match.round_id, v_branch.id,
    v_today, v_match.shift_type, now(),
    p_lat, p_lng, case when p_accuracy_m is not null then round(p_accuracy_m::numeric, 2) else null end,
    case when v_has_valid_pin then v_branch.latitude else null end,
    case when v_has_valid_pin then v_branch.longitude else null end,
    v_radius, v_distance_m,
    v_within, v_warning,
    p_is_offsite, nullif(trim(coalesce(p_offsite_reason, '')), ''), nullif(trim(coalesce(p_proof_path, '')), ''),
    v_match.break_minutes, v_status, v_approval
  ) returning id into v_record_id;

  if p_is_offsite then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_match.mentor_id,
      'มีคำขอลงเวลานอกพื้นที่รอตรวจสอบ',
      coalesce(v_company_name, '') || ' · เหตุผล: ' || left(trim(p_offsite_reason), 120),
      'attendance',
      '/attendance',
      'offsite_attendance_requested'
    );
  end if;

  return jsonb_build_object(
    'id', v_record_id,
    'work_date', v_today,
    'distance_m', v_distance_m,
    'allowed_radius_m', v_radius,
    'is_within_geofence', v_within,
    'status', v_status,
    'approval_status', v_approval,
    'warning', v_warning
  );
end;
$$;

-- RPC: Authoritative Check-Out (prevents checkout before check-in or duplicate checkout)
create or replace function public.record_attendance_check_out(
  p_record_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.attendance_records%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนลงเวลาออกงาน';
  end if;

  select * into v_rec from public.attendance_records where id = p_record_id for update;
  if not found then
    raise exception 'ไม่พบบันทึกการลงเวลาเข้างาน';
  end if;
  if v_rec.student_id <> auth.uid() then
    raise exception 'คุณไม่มีสิทธิ์แก้ไขบันทึกการลงเวลาของผู้อื่น';
  end if;
  if v_rec.check_in_at is null then
    raise exception 'ไม่สามารถลงเวลาออกงานก่อนลงเวลาเข้างานได้';
  end if;
  if v_rec.check_out_at is not null then
    raise exception 'คุณได้ลงเวลาออกงานของรายการนี้แล้ว';
  end if;

  update public.attendance_records
  set
    check_out_at = now(),
    check_out_lat = p_lat,
    check_out_lng = p_lng,
    check_out_accuracy_m = case when p_accuracy_m is not null then round(p_accuracy_m::numeric, 2) else null end
  where id = p_record_id;

  return jsonb_build_object('id', p_record_id, 'checked_out_at', now());
end;
$$;

-- RPC: Mentor or Admin reviews offsite attendance request
create or replace function public.review_offsite_attendance(
  p_attendance_id uuid,
  p_decision text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.attendance_records%rowtype;
  v_is_mentor boolean;
  v_is_admin boolean;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'ผลการพิจารณาไม่ถูกต้อง';
  end if;

  select * into v_rec from public.attendance_records where id = p_attendance_id for update;
  if not found then
    raise exception 'ไม่พบบันทึกการลงเวลาที่ระบุ';
  end if;

  v_is_mentor := public.has_active_mentor_match(v_rec.student_id);
  v_is_admin := public.has_admin_permission('manage_students') or public.is_verified_admin();

  if not v_is_mentor and not v_is_admin then
    raise exception 'คุณไม่มีสิทธิ์อนุมัติคำขอลงเวลานอกพื้นที่นี้';
  end if;

  update public.attendance_records
  set
    approval_status = p_decision,
    status = case when p_decision = 'approved' then 'present'::public.attendance_status else 'absent'::public.attendance_status end,
    mentor_note = nullif(trim(coalesce(p_note, '')), ''),
    approved_by = auth.uid(),
    approved_at = now()
  where id = p_attendance_id;

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    v_rec.student_id,
    case when p_decision = 'approved' then 'อนุมัติการลงเวลานอกพื้นที่แล้ว' else 'ไม่อนุมัติการลงเวลานอกพื้นที่' end,
    'วันที่ ' || v_rec.work_date::text || coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''),
    'attendance',
    '/attendance',
    'offsite_attendance_reviewed'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. PRIVATE STORAGE BUCKET `attendance-evidence` (10 MB, JPG/PNG/WEBP)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attendance-evidence',
  'attendance-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "attendance_evidence_insert" on storage.objects;
create policy "attendance_evidence_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attendance-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "storage_owner_insert" on storage.objects;
create policy "storage_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id not in ('ticket-evidence', 'attendance-evidence')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (
    bucket_id not in ('ticket-evidence', 'attendance-evidence')
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_admin()
      or (
        public.try_cast_uuid((storage.foldername(name))[1]) is not null
        and (
          public.has_active_mentor_match(public.try_cast_uuid((storage.foldername(name))[1]))
          or public.has_active_teacher_match(public.try_cast_uuid((storage.foldername(name))[1]))
        )
      )
    )
  );

drop policy if exists "storage_owner_delete" on storage.objects;
create policy "storage_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id not in ('ticket-evidence', 'attendance-evidence')
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_verified_admin())
  );

drop policy if exists "attendance_evidence_select" on storage.objects;
create policy "attendance_evidence_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attendance-evidence'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_verified_admin()
      or public.has_admin_permission('manage_students')
      or (
        public.try_cast_uuid((storage.foldername(name))[1]) is not null
        and (
          public.has_active_mentor_match(public.try_cast_uuid((storage.foldername(name))[1]))
          or public.has_active_teacher_match(public.try_cast_uuid((storage.foldername(name))[1]))
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. TICKET EVIDENCE ATTACHMENT NOTIFICATION TRIGGER
-- ----------------------------------------------------------------------------
create or replace function public.after_ticket_attachment_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets%rowtype;
begin
  select * into v_ticket from public.tickets where id = new.ticket_id;
  if not found then
    return new;
  end if;

  -- Only fire extra notification when added AFTER initial ticket submission (> 30s later)
  if new.message_id is null and (now() - v_ticket.created_at) < interval '30 seconds' then
    return new;
  end if;

  if new.uploader_id = v_ticket.reporter_id then
    if v_ticket.assigned_admin_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
      values (
        v_ticket.assigned_admin_id,
        'มีการแนบหลักฐานเพิ่มเติมในเรื่อง ' || v_ticket.ticket_number,
        new.file_name,
        'ticket',
        '/tickets/' || v_ticket.id::text,
        v_ticket.id,
        'ticket_evidence_added'
      );
    else
      perform public.notify_ticket_admins(
        v_ticket.id,
        'มีการแนบหลักฐานเพิ่มเติมในเรื่อง ' || v_ticket.ticket_number,
        new.file_name,
        'ticket_evidence_added',
        new.uploader_id
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_after_ticket_attachment_insert on public.ticket_attachments;
create trigger trg_after_ticket_attachment_insert
  after insert on public.ticket_attachments
  for each row execute function public.after_ticket_attachment_insert();

-- ----------------------------------------------------------------------------
-- 6. RLS & REALTIME FOR NEW TABLES + LEAST-PRIVILEGE GRANTS
-- ----------------------------------------------------------------------------
alter table public.company_location_history enable row level security;
alter table public.company_join_requests enable row level security;

drop policy if exists "company_loc_hist_select" on public.company_location_history;
create policy "company_loc_hist_select" on public.company_location_history
  for select to authenticated
  using (
    public.has_admin_permission('manage_companies')
    or public.can_manage_company_branch(branch_id)
  );

drop policy if exists "company_join_req_select" on public.company_join_requests;
create policy "company_join_req_select" on public.company_join_requests
  for select to authenticated
  using (
    requester_id = auth.uid()
    or public.has_admin_permission('manage_companies')
  );

-- Broaden companies/company_branches SELECT for mentors searching existing names during registration/profile
drop policy if exists "companies_select_all_auth" on public.companies;
create policy "companies_select_all_auth" on public.companies
  for select to authenticated
  using (true);

drop policy if exists "branches_select_all_auth" on public.company_branches;
create policy "branches_select_all_auth" on public.company_branches
  for select to authenticated
  using (true);

-- Block direct client writes to notifications for OTHER users (anti-spoof)
drop policy if exists "notif_own" on public.notifications;
drop policy if exists "notif_select_own" on public.notifications;
drop policy if exists "notif_update_own" on public.notifications;
create policy "notif_select_own" on public.notifications
  for select to authenticated
  using (user_id = auth.uid());
create policy "notif_update_own" on public.notifications
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Realtime publication for live updates
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'companies',
    'company_branches',
    'company_join_requests',
    'company_location_history',
    'attendance_records'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

-- Least-privilege grants
revoke all on table public.company_location_history from anon;
revoke all on table public.company_join_requests from anon;

grant select on table public.company_location_history to authenticated;
grant select on table public.company_join_requests to authenticated;

revoke all on function public.notify_company_admins(text, text, text, uuid) from anon, public, authenticated;
revoke all on function public.submit_company_request(text, text, text, text, text, text, text, double precision, double precision, integer) from anon, public;
revoke all on function public.request_join_company(uuid, text, text) from anon, public;
revoke all on function public.update_company_branch_location(uuid, double precision, double precision, text, integer, boolean, text) from anon, public;
revoke all on function public.admin_review_company_branch(uuid, text, boolean, text) from anon, public;
revoke all on function public.admin_review_company_join_request(uuid, text, text) from anon, public;
revoke all on function public.record_attendance_check_in(double precision, double precision, double precision, boolean, text, text) from anon, public;
revoke all on function public.record_attendance_check_out(uuid, double precision, double precision, double precision) from anon, public;
revoke all on function public.review_offsite_attendance(uuid, text, text) from anon, public;

grant execute on function public.haversine_distance_m(double precision, double precision, double precision, double precision) to authenticated;
grant execute on function public.can_manage_company_branch(uuid) to authenticated;
grant execute on function public.submit_company_request(text, text, text, text, text, text, text, double precision, double precision, integer) to authenticated;
grant execute on function public.request_join_company(uuid, text, text) to authenticated;
grant execute on function public.update_company_branch_location(uuid, double precision, double precision, text, integer, boolean, text) to authenticated;
grant execute on function public.admin_review_company_branch(uuid, text, boolean, text) to authenticated;
grant execute on function public.admin_review_company_join_request(uuid, text, text) to authenticated;
grant execute on function public.record_attendance_check_in(double precision, double precision, double precision, boolean, text, text) to authenticated;
grant execute on function public.record_attendance_check_out(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.review_offsite_attendance(uuid, text, text) to authenticated;

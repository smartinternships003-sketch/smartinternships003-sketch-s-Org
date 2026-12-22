-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0008: Support Tickets / Complaints System, Private Evidence Storage
--                 & 2-Level Granular Admin Permission Management
-- Non-destructive & idempotent: preserves all existing tables and data.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SAFE UUID PARSER & THAILAND TICKET NUMBER GENERATOR
-- ----------------------------------------------------------------------------
create or replace function public.try_cast_uuid(p_val text)
returns uuid
language plpgsql
immutable
as $$
begin
  if p_val is null or trim(p_val) = '' then
    return null;
  end if;
  return trim(p_val)::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

create sequence if not exists public.ticket_number_seq start with 1 increment by 1;

create or replace function public.generate_ticket_number()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year_be integer;
  v_seq bigint;
begin
  v_year_be := extract(year from (now() at time zone 'Asia/Bangkok'))::integer + 543;
  v_seq := nextval('public.ticket_number_seq');
  return 'SI-' || v_year_be::text || '-' || lpad(v_seq::text, 5, '0');
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. ADMIN PERMISSIONS & ROLE HISTORY (NON-DESTRUCTIVE OVER profiles.role)
--    Existing profiles.role, profile data, and internship history stay intact.
-- ----------------------------------------------------------------------------
create table if not exists public.admin_permissions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  permissions text[] not null default '{}'::text[],
  is_active boolean not null default true,
  granted_by uuid references public.profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  note text,
  updated_at timestamptz not null default now(),
  constraint admin_permissions_valid_keys check (
    permissions <@ array[
      'manage_tickets',
      'manage_users',
      'approve_accounts',
      'manage_students',
      'manage_teachers',
      'manage_companies',
      'manage_rounds',
      'manage_reports',
      'manage_settings',
      'manage_admins'
    ]::text[]
  )
);

create table if not exists public.admin_role_history (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('granted', 'updated', 'revoked')),
  previous_permissions text[] not null default '{}'::text[],
  new_permissions text[] not null default '{}'::text[],
  note text,
  created_at timestamptz not null default now()
);

drop trigger if exists trg_touch_admin_permissions on public.admin_permissions;
create trigger trg_touch_admin_permissions
  before update on public.admin_permissions
  for each row execute function public.touch_updated_at();

create index if not exists idx_admin_role_history_target on public.admin_role_history (target_user_id, created_at desc);
create index if not exists idx_admin_role_history_created on public.admin_role_history (created_at desc);

-- ----------------------------------------------------------------------------
-- 3. AUTHORIZATION HELPER FUNCTIONS
-- ----------------------------------------------------------------------------
create or replace function public.is_super_admin()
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

create or replace function public.has_admin_permission(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin()
    or exists (
      select 1
      from public.admin_permissions ap
      join public.profiles p on p.id = ap.user_id
      where ap.user_id = auth.uid()
        and ap.is_active = true
        and p.email_verified_at is not null
        and p.account_status <> 'suspended'::public.account_status
        and p_perm = any(ap.permissions)
    )
    or (
      -- Legacy compatibility: verified role='admin' with no explicit permission row
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.role = 'admin'::public.user_role
          and p.account_status = 'approved'::public.account_status
          and p.email_verified_at is not null
      )
      and not exists (
        select 1 from public.admin_permissions ap where ap.user_id = auth.uid()
      )
    );
$$;

create or replace function public.user_has_ticket_admin_role(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user_id
      and p.email_verified_at is not null
      and p.account_status <> 'suspended'::public.account_status
      and (
        (p.is_super_admin = true and p.account_status = 'approved'::public.account_status)
        or exists (
          select 1 from public.admin_permissions ap
          where ap.user_id = p.id
            and ap.is_active = true
            and 'manage_tickets' = any(ap.permissions)
        )
        or (
          p.role = 'admin'::public.user_role
          and p.account_status = 'approved'::public.account_status
          and not exists (select 1 from public.admin_permissions ap where ap.user_id = p.id)
        )
      )
  );
$$;

create or replace function public.get_my_admin_permissions()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_is_super boolean;
  v_role public.user_role;
  v_status public.account_status;
  v_email_verified timestamptz;
  v_ap public.admin_permissions%rowtype;
  v_has_row boolean := false;
  v_all_perms text[] := array[
    'manage_tickets',
    'manage_users',
    'approve_accounts',
    'manage_students',
    'manage_teachers',
    'manage_companies',
    'manage_rounds',
    'manage_reports',
    'manage_settings',
    'manage_admins'
  ]::text[];
begin
  if auth.uid() is null then
    return jsonb_build_object('is_super_admin', false, 'is_admin_delegate', false, 'permissions', '[]'::jsonb);
  end if;

  select is_super_admin, role, account_status, email_verified_at
    into v_is_super, v_role, v_status, v_email_verified
    from public.profiles
    where id = auth.uid();

  if coalesce(v_is_super, false) = true
     and v_status = 'approved'::public.account_status
     and v_email_verified is not null then
    return jsonb_build_object(
      'is_super_admin', true,
      'is_admin_delegate', false,
      'permissions', to_jsonb(v_all_perms)
    );
  end if;

  select * into v_ap from public.admin_permissions where user_id = auth.uid();
  v_has_row := found;

  if v_has_row then
    if v_ap.is_active
       and v_email_verified is not null
       and v_status <> 'suspended'::public.account_status then
      return jsonb_build_object(
        'is_super_admin', false,
        'is_admin_delegate', true,
        'permissions', to_jsonb(v_ap.permissions)
      );
    end if;
    return jsonb_build_object('is_super_admin', false, 'is_admin_delegate', false, 'permissions', '[]'::jsonb);
  end if;

  if v_role = 'admin'::public.user_role
     and v_status = 'approved'::public.account_status
     and v_email_verified is not null then
    return jsonb_build_object(
      'is_super_admin', false,
      'is_admin_delegate', true,
      'permissions', to_jsonb(v_all_perms)
    );
  end if;

  return jsonb_build_object('is_super_admin', false, 'is_admin_delegate', false, 'permissions', '[]'::jsonb);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. SUPPORT TICKETS / COMPLAINTS TABLES
-- ----------------------------------------------------------------------------
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text unique not null default public.generate_ticket_number(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reporter_role public.user_role not null,
  subject text not null check (length(trim(subject)) > 0 and length(subject) <= 200),
  category text not null check (category in (
    'ปัญหาการใช้งานระบบ',
    'ปัญหาการลงเวลาฝึกงาน',
    'ปัญหาบัญชีผู้ใช้งาน',
    'ปัญหาสถานประกอบการ',
    'ปัญหาการมอบหมายงาน',
    'ปัญหาการประเมินผล',
    'ร้องเรียนพฤติกรรมไม่เหมาะสม',
    'ข้อเสนอแนะเพื่อปรับปรุงระบบ',
    'อื่น ๆ'
  )),
  description text not null check (length(trim(description)) > 0),
  status text not null default 'pending' check (status in (
    'pending',
    'acknowledged',
    'in_progress',
    'waiting_for_user',
    'resolved',
    'closed',
    'reopened'
  )),
  assigned_admin_id uuid references public.profiles(id) on delete set null,
  problem_summary text,
  solution_details text,
  resolution_message text,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  closed_at timestamptz,
  closed_by uuid references public.profiles(id) on delete set null,
  reopened_at timestamptz,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_role_snapshot public.user_role not null default 'student'::public.user_role,
  is_admin_message boolean not null default false,
  message_type text not null default 'reply' check (message_type in ('reply', 'resolution', 'info_request', 'reopen', 'system')),
  body text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  message_id uuid references public.ticket_messages(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  file_size_bytes integer not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  created_at timestamptz not null default now()
);

create table if not exists public.ticket_status_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  old_status text,
  new_status text not null check (new_status in (
    'pending',
    'acknowledged',
    'in_progress',
    'waiting_for_user',
    'resolved',
    'closed',
    'reopened'
  )),
  changed_by uuid references public.profiles(id) on delete set null,
  assigned_admin_id uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_tickets_reporter on public.tickets (reporter_id, created_at desc);
create index if not exists idx_tickets_status on public.tickets (status, updated_at desc);
create index if not exists idx_tickets_category on public.tickets (category);
create index if not exists idx_tickets_assigned on public.tickets (assigned_admin_id);
create index if not exists idx_ticket_messages_ticket on public.ticket_messages (ticket_id, created_at asc);
create index if not exists idx_ticket_attachments_ticket on public.ticket_attachments (ticket_id, message_id);
create index if not exists idx_ticket_status_history_ticket on public.ticket_status_history (ticket_id, created_at desc);

drop trigger if exists trg_touch_tickets on public.tickets;
create trigger trg_touch_tickets
  before update on public.tickets
  for each row execute function public.touch_updated_at();

-- Non-destructive column additions on existing notifications & audit_logs
alter table public.notifications
  add column if not exists ticket_id uuid references public.tickets(id) on delete set null,
  add column if not exists event_type text;

alter table public.audit_logs
  add column if not exists target_user_id uuid references public.profiles(id) on delete set null,
  add column if not exists summary text;

create index if not exists idx_notifications_ticket on public.notifications (ticket_id);

-- Ticket access helper
create or replace function public.can_access_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.tickets t
    where t.id = p_ticket_id
      and (
        t.reporter_id = auth.uid()
        or public.has_admin_permission('manage_tickets')
      )
  );
$$;

-- Helper: notify all verified ticket admins (excluding actor)
create or replace function public.notify_ticket_admins(
  p_ticket_id uuid,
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
  insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
  select p.id, p_title, p_body, 'ticket', '/tickets/' || p_ticket_id::text, p_ticket_id, p_event_type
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
          and 'manage_tickets' = any(ap.permissions)
      )
      or (
        p.role = 'admin'::public.user_role
        and p.account_status = 'approved'::public.account_status
        and not exists (select 1 from public.admin_permissions ap where ap.user_id = p.id)
      )
    );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. TICKET TRIGGERS (FORCE AUTHORITATIVE FIELDS, HISTORY, AUDIT & NOTIF)
-- ----------------------------------------------------------------------------
create or replace function public.before_ticket_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งเรื่องร้องเรียน';
  end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'ไม่พบโปรไฟล์ผู้ใช้งาน';
  end if;
  new.reporter_id := auth.uid();
  new.reporter_role := v_role;
  new.status := 'pending';
  new.assigned_admin_id := null;
  new.problem_summary := null;
  new.solution_details := null;
  new.resolution_message := null;
  new.resolved_at := null;
  new.resolved_by := null;
  new.closed_at := null;
  new.closed_by := null;
  if new.ticket_number is null or trim(new.ticket_number) = '' then
    new.ticket_number := public.generate_ticket_number();
  end if;
  new.last_message_at := now();
  return new;
end;
$$;

drop trigger if exists trg_before_ticket_insert on public.tickets;
create trigger trg_before_ticket_insert
  before insert on public.tickets
  for each row execute function public.before_ticket_insert();

create or replace function public.after_ticket_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ticket_status_history (ticket_id, old_status, new_status, changed_by, note)
  values (new.id, null, 'pending', new.reporter_id, 'ผู้ใช้งานส่งเรื่องร้องเรียนใหม่');

  insert into public.audit_logs (actor_id, action, table_name, record_id, summary, new_data)
  values (
    new.reporter_id,
    'ticket_created',
    'tickets',
    new.id,
    'สร้างเรื่องร้องเรียน ' || new.ticket_number || ': ' || new.subject,
    jsonb_build_object('ticket_number', new.ticket_number, 'category', new.category, 'subject', new.subject)
  );

  perform public.notify_ticket_admins(
    new.id,
    'มีเรื่องร้องเรียนใหม่ ' || new.ticket_number,
    new.category || ' — ' || new.subject,
    'ticket_created',
    new.reporter_id
  );
  return new;
end;
$$;

drop trigger if exists trg_after_ticket_insert on public.tickets;
create trigger trg_after_ticket_insert
  after insert on public.tickets
  for each row execute function public.after_ticket_insert();

-- Prevent spoofing admin badge in ticket_messages
create or replace function public.before_ticket_message_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_is_ticket_admin boolean;
  v_is_reporter boolean;
begin
  if current_setting('app.in_ticket_rpc', true) = 'true' then
    return new;
  end if;

  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งข้อความ';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  v_is_ticket_admin := public.has_admin_permission('manage_tickets');
  select (reporter_id = auth.uid()) into v_is_reporter from public.tickets where id = new.ticket_id;

  if not coalesce(v_is_reporter, false) and not coalesce(v_is_ticket_admin, false) then
    raise exception 'คุณไม่มีสิทธิ์ตอบกลับในเรื่องร้องเรียนนี้';
  end if;

  new.sender_id := auth.uid();
  new.sender_role_snapshot := coalesce(v_role, 'student'::public.user_role);
  new.is_admin_message := (coalesce(v_is_ticket_admin, false) and not coalesce(v_is_reporter, false));
  if new.message_type not in ('reply', 'info_request', 'reopen') then
    new.message_type := 'reply';
  end if;
  if not coalesce(v_is_ticket_admin, false) and new.message_type = 'info_request' then
    new.message_type := 'reply';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_before_ticket_message_insert on public.ticket_messages;
create trigger trg_before_ticket_message_insert
  before insert on public.ticket_messages
  for each row execute function public.before_ticket_message_insert();

create or replace function public.after_ticket_message_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets%rowtype;
  v_preview text;
begin
  update public.tickets
  set last_message_at = now(), updated_at = now()
  where id = new.ticket_id
  returning * into v_ticket;

  if not found then
    return new;
  end if;

  if current_setting('app.in_ticket_rpc', true) = 'true' then
    return new;
  end if;

  v_preview := case
    when length(trim(coalesce(new.body, ''))) > 0 then left(trim(new.body), 120)
    else 'แนบรูปภาพประกอบ'
  end;

  if new.is_admin_message then
    insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
    values (
      v_ticket.reporter_id,
      'ผู้ดูแลระบบตอบกลับเรื่อง ' || v_ticket.ticket_number,
      v_preview,
      'ticket',
      '/tickets/' || v_ticket.id::text,
      v_ticket.id,
      case when new.message_type = 'info_request' then 'ticket_info_requested' else 'ticket_admin_replied' end
    );
  else
    if v_ticket.assigned_admin_id is not null and v_ticket.assigned_admin_id <> new.sender_id then
      insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
      values (
        v_ticket.assigned_admin_id,
        'มีข้อความใหม่ในเรื่อง ' || v_ticket.ticket_number,
        v_preview,
        'ticket',
        '/tickets/' || v_ticket.id::text,
        v_ticket.id,
        'ticket_user_replied'
      );
    else
      perform public.notify_ticket_admins(
        v_ticket.id,
        'มีข้อความใหม่ในเรื่อง ' || v_ticket.ticket_number,
        v_preview,
        'ticket_user_replied',
        new.sender_id
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_after_ticket_message_insert on public.ticket_messages;
create trigger trg_after_ticket_message_insert
  after insert on public.ticket_messages
  for each row execute function public.after_ticket_message_insert();

-- ----------------------------------------------------------------------------
-- 6. SERVER-SIDE TICKET STATUS TRANSITION RPC
--    Returns created ticket_messages.id (uuid) if a message was posted.
-- ----------------------------------------------------------------------------
create or replace function public.transition_ticket_status(
  p_ticket_id uuid,
  p_new_status text,
  p_assigned_admin_id uuid default null,
  p_note text default null,
  p_problem_summary text default null,
  p_solution_details text default null,
  p_resolution_message text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets%rowtype;
  v_is_admin boolean;
  v_is_reporter boolean;
  v_actor_role public.user_role;
  v_old_status text;
  v_msg_id uuid := null;
  v_effective_assigned uuid;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_clean_summary text := nullif(trim(coalesce(p_problem_summary, '')), '');
  v_clean_solution text := nullif(trim(coalesce(p_solution_details, '')), '');
  v_clean_res_msg text := nullif(trim(coalesce(p_resolution_message, '')), '');
  v_status_label text;
  v_notif_title text;
  v_notif_body text;
  v_event_type text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  if p_new_status not in ('pending', 'acknowledged', 'in_progress', 'waiting_for_user', 'resolved', 'closed', 'reopened') then
    raise exception 'สถานะเรื่องร้องเรียนไม่ถูกต้อง';
  end if;

  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if not found then
    raise exception 'ไม่พบเรื่องร้องเรียนที่ระบุ';
  end if;

  v_old_status := v_ticket.status;
  v_is_admin := public.has_admin_permission('manage_tickets');
  v_is_reporter := (v_ticket.reporter_id = auth.uid());
  select role into v_actor_role from public.profiles where id = auth.uid();

  if not v_is_admin and not v_is_reporter then
    raise exception 'คุณไม่มีสิทธิ์ดำเนินการกับเรื่องร้องเรียนนี้';
  end if;

  -- Reporter permissions (strictly limited)
  if not v_is_admin then
    if p_new_status = 'closed' then
      if v_old_status <> 'resolved' then
        raise exception 'สามารถยืนยันปิดเรื่องได้เฉพาะเรื่องที่มีสถานะ "แก้ไขแล้ว" เท่านั้น';
      end if;
    elsif p_new_status = 'reopened' then
      if v_old_status not in ('resolved', 'closed') then
        raise exception 'สามารถเปิดเรื่องอีกครั้งได้เฉพาะเรื่องที่แก้ไขแล้วหรือปิดเรื่องแล้วเท่านั้น';
      end if;
      if v_clean_note is null then
        raise exception 'กรุณาระบุรายละเอียดว่าปัญหาใดที่ยังไม่ได้รับการแก้ไข';
      end if;
    else
      raise exception 'ผู้แจ้งเรื่องสามารถยืนยันปิดเรื่องหรือเปิดเรื่องอีกครั้งเท่านั้น';
    end if;
    v_effective_assigned := v_ticket.assigned_admin_id;
  else
    -- Admin validation
    if p_assigned_admin_id is not null then
      if not public.user_has_ticket_admin_role(p_assigned_admin_id) then
        raise exception 'ผู้รับผิดชอบที่เลือกไม่มีสิทธิ์จัดการเรื่องร้องเรียน';
      end if;
      v_effective_assigned := p_assigned_admin_id;
    else
      v_effective_assigned := v_ticket.assigned_admin_id;
      if p_new_status in ('acknowledged', 'in_progress') and v_effective_assigned is null then
        v_effective_assigned := auth.uid();
      end if;
    end if;

    if p_new_status = 'resolved' then
      if v_clean_summary is null or v_clean_solution is null or v_clean_res_msg is null then
        raise exception 'กรุณากรอกสรุปปัญหา วิธีแก้ไข และข้อความแจ้งผู้แจ้งให้ครบถ้วนก่อนบันทึกว่าแก้ไขแล้ว';
      end if;
    end if;
  end if;

  v_status_label := case p_new_status
    when 'pending' then 'รอรับเรื่อง'
    when 'acknowledged' then 'รับเรื่องแล้ว'
    when 'in_progress' then 'กำลังดำเนินการ'
    when 'waiting_for_user' then 'รอข้อมูลเพิ่มเติม'
    when 'resolved' then 'แก้ไขแล้ว'
    when 'closed' then 'ปิดเรื่อง'
    when 'reopened' then 'เปิดเรื่องอีกครั้ง'
    else p_new_status
  end;

  perform set_config('app.in_ticket_rpc', 'true', true);

  update public.tickets
  set
    status = p_new_status,
    assigned_admin_id = v_effective_assigned,
    problem_summary = case when p_new_status = 'resolved' then v_clean_summary else problem_summary end,
    solution_details = case when p_new_status = 'resolved' then v_clean_solution else solution_details end,
    resolution_message = case when p_new_status = 'resolved' then v_clean_res_msg else resolution_message end,
    resolved_at = case when p_new_status = 'resolved' then now() else resolved_at end,
    resolved_by = case when p_new_status = 'resolved' then auth.uid() else resolved_by end,
    closed_at = case when p_new_status = 'closed' then now() else closed_at end,
    closed_by = case when p_new_status = 'closed' then auth.uid() else closed_by end,
    reopened_at = case when p_new_status = 'reopened' then now() else reopened_at end,
    last_message_at = now(),
    updated_at = now()
  where id = p_ticket_id;

  -- Record status history
  insert into public.ticket_status_history (
    ticket_id, old_status, new_status, changed_by, assigned_admin_id, note
  ) values (
    p_ticket_id,
    v_old_status,
    p_new_status,
    auth.uid(),
    v_effective_assigned,
    coalesce(v_clean_note, case when p_new_status = 'resolved' then v_clean_summary else 'เปลี่ยนสถานะเป็น ' || v_status_label end)
  );

  -- Post structured message in conversation when appropriate
  if p_new_status = 'resolved' then
    insert into public.ticket_messages (
      ticket_id, sender_id, sender_role_snapshot, is_admin_message, message_type, body
    ) values (
      p_ticket_id,
      auth.uid(),
      coalesce(v_actor_role, 'admin'::public.user_role),
      true,
      'resolution',
      'สรุปปัญหา: ' || v_clean_summary || E'\nวิธีแก้ไข: ' || v_clean_solution || E'\nข้อความถึงผู้แจ้ง: ' || v_clean_res_msg
    ) returning id into v_msg_id;
  elsif p_new_status = 'waiting_for_user' and v_clean_note is not null then
    insert into public.ticket_messages (
      ticket_id, sender_id, sender_role_snapshot, is_admin_message, message_type, body
    ) values (
      p_ticket_id,
      auth.uid(),
      coalesce(v_actor_role, 'admin'::public.user_role),
      true,
      'info_request',
      v_clean_note
    ) returning id into v_msg_id;
  elsif p_new_status = 'reopened' and v_clean_note is not null then
    insert into public.ticket_messages (
      ticket_id, sender_id, sender_role_snapshot, is_admin_message, message_type, body
    ) values (
      p_ticket_id,
      auth.uid(),
      coalesce(v_actor_role, 'student'::public.user_role),
      (v_is_admin and not v_is_reporter),
      'reopen',
      v_clean_note
    ) returning id into v_msg_id;
  elsif p_new_status = 'closed' and not v_is_admin then
    insert into public.ticket_messages (
      ticket_id, sender_id, sender_role_snapshot, is_admin_message, message_type, body
    ) values (
      p_ticket_id,
      auth.uid(),
      coalesce(v_actor_role, 'student'::public.user_role),
      false,
      'system',
      coalesce(v_clean_note, 'ผู้แจ้งยืนยันว่าปัญหาได้รับการแก้ไขแล้วและปิดเรื่อง')
    ) returning id into v_msg_id;
  end if;

  -- Notifications
  v_event_type := case p_new_status
    when 'acknowledged' then 'ticket_acknowledged'
    when 'waiting_for_user' then 'ticket_info_requested'
    when 'resolved' then 'ticket_resolved'
    when 'closed' then 'ticket_closed'
    when 'reopened' then 'ticket_reopened'
    else 'ticket_status_changed'
  end;

  if v_is_admin and v_ticket.reporter_id <> auth.uid() then
    v_notif_title := case p_new_status
      when 'acknowledged' then 'ผู้ดูแลระบบรับเรื่อง ' || v_ticket.ticket_number || ' แล้ว'
      when 'waiting_for_user' then 'ผู้ดูแลระบบขอข้อมูลเพิ่มเติมเรื่อง ' || v_ticket.ticket_number
      when 'resolved' then 'แจ้งผลการแก้ไขเรื่อง ' || v_ticket.ticket_number
      else 'อัปเดตสถานะเรื่อง ' || v_ticket.ticket_number || ' เป็น "' || v_status_label || '"'
    end;
    v_notif_body := coalesce(v_clean_res_msg, v_clean_note, v_ticket.subject);
    insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
    values (v_ticket.reporter_id, v_notif_title, left(v_notif_body, 160), 'ticket', '/tickets/' || v_ticket.id::text, v_ticket.id, v_event_type);
  elsif not v_is_admin then
    v_notif_title := case p_new_status
      when 'closed' then 'ผู้แจ้งยืนยันปิดเรื่อง ' || v_ticket.ticket_number
      when 'reopened' then 'ผู้แจ้งเปิดเรื่อง ' || v_ticket.ticket_number || ' อีกครั้ง'
      else 'อัปเดตสถานะเรื่อง ' || v_ticket.ticket_number
    end;
    v_notif_body := coalesce(v_clean_note, v_ticket.subject);
    if v_ticket.assigned_admin_id is not null then
      insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
      values (v_ticket.assigned_admin_id, v_notif_title, left(v_notif_body, 160), 'ticket', '/tickets/' || v_ticket.id::text, v_ticket.id, v_event_type);
    else
      perform public.notify_ticket_admins(v_ticket.id, v_notif_title, left(v_notif_body, 160), v_event_type, auth.uid());
    end if;
  end if;

  -- Audit log
  insert into public.audit_logs (actor_id, action, table_name, record_id, target_user_id, summary, old_data, new_data)
  values (
    auth.uid(),
    'ticket_' || p_new_status,
    'tickets',
    p_ticket_id,
    v_ticket.reporter_id,
    'เปลี่ยนสถานะเรื่อง ' || v_ticket.ticket_number || ' จาก ' || v_old_status || ' เป็น ' || p_new_status,
    jsonb_build_object('status', v_old_status, 'assigned_admin_id', v_ticket.assigned_admin_id),
    jsonb_build_object('status', p_new_status, 'assigned_admin_id', v_effective_assigned, 'problem_summary', v_clean_summary)
  );

  return v_msg_id;
end;
$$;

-- Dedicated RPC for assigning responsible admin without changing status
create or replace function public.assign_ticket_admin(
  p_ticket_id uuid,
  p_assigned_admin_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets%rowtype;
  v_admin_name text;
begin
  if not public.has_admin_permission('manage_tickets') then
    raise exception 'คุณไม่มีสิทธิ์มอบหมายผู้รับผิดชอบเรื่องร้องเรียน';
  end if;
  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if not found then
    raise exception 'ไม่พบเรื่องร้องเรียนที่ระบุ';
  end if;
  if p_assigned_admin_id is not null and not public.user_has_ticket_admin_role(p_assigned_admin_id) then
    raise exception 'ผู้ใช้ที่เลือกไม่มีสิทธิ์จัดการเรื่องร้องเรียน';
  end if;

  select full_name into v_admin_name from public.profiles where id = p_assigned_admin_id;

  update public.tickets
  set assigned_admin_id = p_assigned_admin_id, updated_at = now()
  where id = p_ticket_id;

  insert into public.ticket_status_history (ticket_id, old_status, new_status, changed_by, assigned_admin_id, note)
  values (
    p_ticket_id,
    v_ticket.status,
    v_ticket.status,
    auth.uid(),
    p_assigned_admin_id,
    case when p_assigned_admin_id is null then 'ยกเลิกการมอบหมายผู้รับผิดชอบ' else 'มอบหมายผู้รับผิดชอบให้ ' || coalesce(v_admin_name, 'ผู้ดูแลระบบ') end
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, target_user_id, summary)
  values (
    auth.uid(),
    'ticket_assigned',
    'tickets',
    p_ticket_id,
    p_assigned_admin_id,
    'มอบหมายผู้รับผิดชอบเรื่อง ' || v_ticket.ticket_number || ' ให้ ' || coalesce(v_admin_name, '-')
  );

  if p_assigned_admin_id is not null and p_assigned_admin_id <> auth.uid() then
    insert into public.notifications (user_id, title, body, category, link_path, ticket_id, event_type)
    values (
      p_assigned_admin_id,
      'มอบหมายเรื่องร้องเรียน ' || v_ticket.ticket_number,
      v_ticket.subject,
      'ticket',
      '/tickets/' || v_ticket.id::text,
      v_ticket.id,
      'ticket_assigned'
    );
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. SERVER-SIDE ADMIN GRANT / UPDATE / REVOKE RPCs
-- ----------------------------------------------------------------------------
create or replace function public.grant_or_update_admin_permissions(
  p_target_user_id uuid,
  p_permissions text[],
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_is_super boolean;
  v_caller_perms text[];
  v_target public.profiles%rowtype;
  v_existing public.admin_permissions%rowtype;
  v_has_existing boolean := false;
  v_prev_perms text[] := '{}'::text[];
  v_valid_keys text[] := array[
    'manage_tickets',
    'manage_users',
    'approve_accounts',
    'manage_students',
    'manage_teachers',
    'manage_companies',
    'manage_rounds',
    'manage_reports',
    'manage_settings',
    'manage_admins'
  ]::text[];
  v_clean_perms text[];
  v_perm text;
  v_action text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_caller_info jsonb;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  v_caller_is_super := public.is_super_admin();
  if not v_caller_is_super and not public.has_admin_permission('manage_admins') then
    raise exception 'คุณไม่มีสิทธิ์แต่งตั้งหรือแก้ไขสิทธิ์ผู้ดูแลระบบ';
  end if;

  if p_target_user_id is null then
    raise exception 'กรุณาเลือกผู้ใช้งานที่ต้องการแต่งตั้ง';
  end if;
  if p_target_user_id = auth.uid() then
    raise exception 'ไม่สามารถแก้ไขสิทธิ์ผู้ดูแลระบบของตนเองได้';
  end if;

  select * into v_target from public.profiles where id = p_target_user_id for update;
  if not found then
    raise exception 'ไม่พบบัญชีผู้ใช้งานที่เลือก';
  end if;

  if v_target.is_super_admin then
    raise exception 'ไม่สามารถแก้ไขสิทธิ์ของ Super Admin ได้';
  end if;

  if v_target.email_verified_at is null then
    raise exception 'บัญชีนี้ยังไม่ได้ยืนยันอีเมล จึงยังไม่สามารถแต่งตั้งเป็นผู้ดูแลระบบได้';
  end if;

  if v_target.account_status = 'suspended'::public.account_status then
    raise exception 'บัญชีนี้ถูกระงับอยู่ จึงไม่สามารถแต่งตั้งเป็นผู้ดูแลระบบได้';
  end if;

  -- Deduplicate and validate permissions
  select coalesce(array_agg(distinct x order by x), '{}'::text[])
    into v_clean_perms
    from unnest(coalesce(p_permissions, '{}'::text[])) as x
    where x is not null and trim(x) <> '';

  if array_length(v_clean_perms, 1) is null or array_length(v_clean_perms, 1) = 0 then
    raise exception 'กรุณาเลือกสิทธิ์อย่างน้อย 1 รายการ';
  end if;

  if not (v_clean_perms <@ v_valid_keys) then
    raise exception 'พบรายการสิทธิ์ที่ไม่ถูกต้อง';
  end if;

  -- Non-Super Admin cannot grant permissions they do not personally hold
  if not v_caller_is_super then
    v_caller_info := public.get_my_admin_permissions();
    select coalesce(array_agg(value), '{}'::text[])
      into v_caller_perms
      from jsonb_array_elements_text(v_caller_info->'permissions');
    foreach v_perm in array v_clean_perms loop
      if not (v_perm = any(v_caller_perms)) then
        raise exception 'ไม่สามารถมอบสิทธิ์ที่คุณเองไม่มีได้: %', v_perm;
      end if;
    end loop;
  end if;

  select * into v_existing from public.admin_permissions where user_id = p_target_user_id;
  v_has_existing := found;
  if v_has_existing and v_existing.is_active then
    v_prev_perms := v_existing.permissions;
    v_action := 'updated';
  else
    v_action := 'granted';
  end if;

  -- Non-destructive: DO NOT alter profiles.role, profile fields, or internship history
  insert into public.admin_permissions (
    user_id, permissions, is_active, granted_by, granted_at, revoked_by, revoked_at, note, updated_at
  ) values (
    p_target_user_id, v_clean_perms, true, auth.uid(), now(), null, null, v_clean_note, now()
  )
  on conflict (user_id) do update set
    permissions = excluded.permissions,
    is_active = true,
    granted_by = auth.uid(),
    granted_at = now(),
    revoked_by = null,
    revoked_at = null,
    note = excluded.note,
    updated_at = now();

  insert into public.admin_role_history (
    target_user_id, actor_id, action, previous_permissions, new_permissions, note
  ) values (
    p_target_user_id, auth.uid(), v_action, v_prev_perms, v_clean_perms, v_clean_note
  );

  insert into public.audit_logs (
    actor_id, action, table_name, record_id, target_user_id, summary, old_data, new_data
  ) values (
    auth.uid(),
    case when v_action = 'granted' then 'admin_granted' else 'admin_permissions_updated' end,
    'admin_permissions',
    p_target_user_id,
    p_target_user_id,
    case when v_action = 'granted'
      then 'แต่งตั้ง ' || coalesce(nullif(v_target.full_name, ''), v_target.email) || ' เป็นผู้ดูแลระบบ'
      else 'ปรับปรุงสิทธิ์ผู้ดูแลระบบของ ' || coalesce(nullif(v_target.full_name, ''), v_target.email)
    end,
    jsonb_build_object('permissions', v_prev_perms),
    jsonb_build_object('permissions', v_clean_perms, 'note', v_clean_note)
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    p_target_user_id,
    case when v_action = 'granted' then 'คุณได้รับแต่งตั้งเป็นผู้ดูแลระบบ' else 'สิทธิ์ผู้ดูแลระบบของคุณได้รับการปรับปรุง' end,
    'สิทธิ์ที่ได้รับ: ' || array_to_string(v_clean_perms, ', '),
    'verification',
    '/admin',
    case when v_action = 'granted' then 'admin_granted' else 'admin_permissions_updated' end
  );
end;
$$;

create or replace function public.revoke_admin_permissions(
  p_target_user_id uuid,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_is_super boolean;
  v_target public.profiles%rowtype;
  v_existing public.admin_permissions%rowtype;
  v_super_count integer;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  v_caller_is_super := public.is_super_admin();
  if not v_caller_is_super and not public.has_admin_permission('manage_admins') then
    raise exception 'คุณไม่มีสิทธิ์ถอดถอนผู้ดูแลระบบ';
  end if;

  if p_target_user_id is null then
    raise exception 'กรุณาเลือกผู้ใช้งาน';
  end if;
  if p_target_user_id = auth.uid() then
    raise exception 'ไม่สามารถถอดถอนสิทธิ์ผู้ดูแลระบบของตนเองได้';
  end if;

  select * into v_target from public.profiles where id = p_target_user_id for update;
  if not found then
    raise exception 'ไม่พบบัญชีผู้ใช้งานที่เลือก';
  end if;

  if v_target.is_super_admin then
    select count(*) into v_super_count from public.profiles where is_super_admin = true;
    if v_super_count <= 1 then
      raise exception 'ไม่สามารถถอดถอน Super Admin คนสุดท้ายของระบบได้';
    end if;
    raise exception 'ไม่สามารถถอดถอนสิทธิ์ของ Super Admin ได้';
  end if;

  select * into v_existing from public.admin_permissions where user_id = p_target_user_id;
  if not found or not v_existing.is_active then
    raise exception 'ผู้ใช้นี้ไม่ได้เป็นผู้ดูแลระบบที่ได้รับแต่งตั้ง';
  end if;

  -- Non-destructive revoke: keeps profiles.role, profile data & internship history intact
  update public.admin_permissions
  set
    is_active = false,
    permissions = '{}'::text[],
    revoked_by = auth.uid(),
    revoked_at = now(),
    note = v_clean_note,
    updated_at = now()
  where user_id = p_target_user_id;

  insert into public.admin_role_history (
    target_user_id, actor_id, action, previous_permissions, new_permissions, note
  ) values (
    p_target_user_id, auth.uid(), 'revoked', v_existing.permissions, '{}'::text[], v_clean_note
  );

  insert into public.audit_logs (
    actor_id, action, table_name, record_id, target_user_id, summary, old_data, new_data
  ) values (
    auth.uid(),
    'admin_revoked',
    'admin_permissions',
    p_target_user_id,
    p_target_user_id,
    'ถอดถอนสิทธิ์ผู้ดูแลระบบของ ' || coalesce(nullif(v_target.full_name, ''), v_target.email),
    jsonb_build_object('permissions', v_existing.permissions),
    jsonb_build_object('is_active', false, 'note', v_clean_note)
  );

  insert into public.notifications (user_id, title, body, category, link_path, event_type)
  values (
    p_target_user_id,
    'สิทธิ์ผู้ดูแลระบบของคุณถูกถอดถอนแล้ว',
    coalesce(v_clean_note, 'บัญชีผู้ใช้งานและประวัติการฝึกงานของคุณยังคงอยู่ตามปกติ'),
    'verification',
    '/profile',
    'admin_revoked'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS) ON ALL NEW TABLES
-- ----------------------------------------------------------------------------
alter table public.admin_permissions enable row level security;
alter table public.admin_role_history enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.ticket_attachments enable row level security;
alter table public.ticket_status_history enable row level security;

-- Extend profiles & audit_logs SELECT narrowly for delegated admins
drop policy if exists "profiles_select_delegated_admin" on public.profiles;
create policy "profiles_select_delegated_admin" on public.profiles
  for select to authenticated
  using (
    public.has_admin_permission('manage_tickets')
    or public.has_admin_permission('manage_admins')
    or public.has_admin_permission('manage_users')
    or public.has_admin_permission('approve_accounts')
    or public.has_admin_permission('manage_students')
    or public.has_admin_permission('manage_teachers')
  );

drop policy if exists "audit_delegated_admin_read" on public.audit_logs;
create policy "audit_delegated_admin_read" on public.audit_logs
  for select to authenticated
  using (public.is_super_admin() or public.has_admin_permission('manage_admins'));

-- admin_permissions: read self or admins with manage_admins/manage_tickets; writes ONLY via RPC
drop policy if exists "admin_perms_select" on public.admin_permissions;
create policy "admin_perms_select" on public.admin_permissions
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_super_admin()
    or public.has_admin_permission('manage_admins')
    or public.has_admin_permission('manage_tickets')
  );

-- admin_role_history: read only by Super Admin or manage_admins; writes ONLY via RPC
drop policy if exists "admin_role_history_select" on public.admin_role_history;
create policy "admin_role_history_select" on public.admin_role_history
  for select to authenticated
  using (public.is_super_admin() or public.has_admin_permission('manage_admins'));

-- tickets: reporter sees own; manage_tickets sees all; inserts enforced by trigger; status updates via RPC
drop policy if exists "tickets_select" on public.tickets;
create policy "tickets_select" on public.tickets
  for select to authenticated
  using (reporter_id = auth.uid() or public.has_admin_permission('manage_tickets'));

drop policy if exists "tickets_insert" on public.tickets;
create policy "tickets_insert" on public.tickets
  for insert to authenticated
  with check (reporter_id = auth.uid());

-- ticket_messages: participants + manage_tickets can read & insert
drop policy if exists "ticket_messages_select" on public.ticket_messages;
create policy "ticket_messages_select" on public.ticket_messages
  for select to authenticated
  using (public.can_access_ticket(ticket_id));

drop policy if exists "ticket_messages_insert" on public.ticket_messages;
create policy "ticket_messages_insert" on public.ticket_messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_access_ticket(ticket_id));

-- ticket_attachments: scoped by ticket access
drop policy if exists "ticket_attachments_select" on public.ticket_attachments;
create policy "ticket_attachments_select" on public.ticket_attachments
  for select to authenticated
  using (public.can_access_ticket(ticket_id));

drop policy if exists "ticket_attachments_insert" on public.ticket_attachments;
create policy "ticket_attachments_insert" on public.ticket_attachments
  for insert to authenticated
  with check (uploader_id = auth.uid() and public.can_access_ticket(ticket_id));

-- ticket_status_history: read scoped by ticket access; writes ONLY via triggers/RPC
drop policy if exists "ticket_status_history_select" on public.ticket_status_history;
create policy "ticket_status_history_select" on public.ticket_status_history
  for select to authenticated
  using (public.can_access_ticket(ticket_id));

-- ----------------------------------------------------------------------------
-- 9. PRIVATE STORAGE BUCKET `ticket-evidence` (10 MB, JPG/PNG/WEBP ONLY)
--    Path format: {ticket_id}/{user_id}/{unique_filename}
--    Bucket is strictly PRIVATE (access via Signed URLs only).
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ticket-evidence',
  'ticket-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Scope legacy storage policies away from ticket-evidence to guarantee isolation
drop policy if exists "storage_owner_insert" on storage.objects;
create policy "storage_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id <> 'ticket-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "storage_authorized_select" on storage.objects;
create policy "storage_authorized_select" on storage.objects
  for select to authenticated
  using (
    bucket_id <> 'ticket-evidence'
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
    bucket_id <> 'ticket-evidence'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_verified_admin())
  );

-- Dedicated strict RLS policies for private bucket `ticket-evidence`
drop policy if exists "ticket_evidence_insert" on storage.objects;
create policy "ticket_evidence_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ticket-evidence'
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.try_cast_uuid((storage.foldername(name))[1]) is not null
    and public.can_access_ticket(public.try_cast_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "ticket_evidence_select" on storage.objects;
create policy "ticket_evidence_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ticket-evidence'
    and public.try_cast_uuid((storage.foldername(name))[1]) is not null
    and public.can_access_ticket(public.try_cast_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "ticket_evidence_delete" on storage.objects;
create policy "ticket_evidence_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ticket-evidence'
    and (
      (storage.foldername(name))[2] = auth.uid()::text
      or public.is_super_admin()
      or public.has_admin_permission('manage_tickets')
    )
  );

-- ----------------------------------------------------------------------------
-- 10. REALTIME PUBLICATION & LEAST-PRIVILEGE GRANTS
-- ----------------------------------------------------------------------------
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'tickets',
    'ticket_messages',
    'ticket_attachments',
    'ticket_status_history',
    'admin_permissions'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

-- Block anon completely on new tables
revoke all on table public.admin_permissions from anon;
revoke all on table public.admin_role_history from anon;
revoke all on table public.tickets from anon;
revoke all on table public.ticket_messages from anon;
revoke all on table public.ticket_attachments from anon;
revoke all on table public.ticket_status_history from anon;

-- Least-privilege grants to authenticated (RLS enforces row access; RPCs handle privileged mutations)
grant select on table public.admin_permissions to authenticated;
grant select on table public.admin_role_history to authenticated;
grant select, insert on table public.tickets to authenticated;
grant select, insert on table public.ticket_messages to authenticated;
grant select, insert on table public.ticket_attachments to authenticated;
grant select on table public.ticket_status_history to authenticated;
grant usage, select on sequence public.ticket_number_seq to authenticated;

-- RPC grants
revoke all on function public.grant_or_update_admin_permissions(uuid, text[], text) from anon, public;
revoke all on function public.revoke_admin_permissions(uuid, text) from anon, public;
revoke all on function public.transition_ticket_status(uuid, text, uuid, text, text, text, text) from anon, public;
revoke all on function public.assign_ticket_admin(uuid, uuid) from anon, public;

grant execute on function public.try_cast_uuid(text) to authenticated;
grant execute on function public.generate_ticket_number() to authenticated;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.has_admin_permission(text) to authenticated;
grant execute on function public.user_has_ticket_admin_role(uuid) to authenticated;
grant execute on function public.get_my_admin_permissions() to authenticated;
grant execute on function public.can_access_ticket(uuid) to authenticated;
grant execute on function public.transition_ticket_status(uuid, text, uuid, text, text, text, text) to authenticated;
grant execute on function public.assign_ticket_admin(uuid, uuid) to authenticated;
grant execute on function public.grant_or_update_admin_permissions(uuid, text[], text) to authenticated;
grant execute on function public.revoke_admin_permissions(uuid, text) to authenticated;

-- ============================================================================
-- Smart Internship — Intarachai Commercial College
-- Migration 0015: Leave Approval Flow, Special-Day Metrics,
--                 Notification Deduplication & Strict RBAC Hardening
-- Non-destructive & idempotent:
--   - Preserves ALL existing rows & constraints (leave_requests_check, unique keys).
--   - Keeps RLS ENABLED on every table.
--   - All SECURITY DEFINER RPCs pin search_path = public and grant execute
--     to authenticated ONLY (no anon/public).
-- ============================================================================

-- 1. Performance indexes for pending leave queue & notification deduplication
create index if not exists idx_leave_requests_pending_queue
  on public.leave_requests (mentor_id, mentor_status, created_at asc)
  where is_cancelled = false;

create index if not exists idx_notifications_dedup
  on public.notifications (user_id, event_type, link_path, created_at desc);

-- 2. Upgrade calculate_leave_metrics to respect company_special_days (from 0014)
--    and default holiday_days = [0, 6] when schedule is not yet configured.
create or replace function public.calculate_leave_metrics(
  p_student_id uuid,
  p_round_id uuid,
  p_start_date date,
  p_end_date date,
  p_duration_type public.leave_duration
)
returns table (
  leave_days numeric,
  leave_hours numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_match_id uuid;
  v_branch_id uuid;
  v_start time := '08:30';
  v_end time := '16:30';
  v_break integer := 60;
  v_holidays integer[] := array[0, 6];
  v_configured boolean := false;
  v_total_min numeric;
  v_daily_hours numeric := 7.00;
  v_cur date;
  v_work_days integer := 0;
  v_special_type text;
  v_has_special_days boolean := false;
begin
  select msm.id, msm.company_branch_id, msm.work_start_time, msm.work_end_time,
         msm.break_minutes, msm.holiday_days, coalesce(msm.schedule_configured, false)
    into v_match_id, v_branch_id, v_start, v_end, v_break, v_holidays, v_configured
    from public.mentor_student_matches msm
    where msm.student_id = p_student_id
      and msm.round_id = p_round_id
      and msm.status = 'accepted'::public.match_status
    order by msm.started_at desc
    limit 1;

  if not v_configured and (v_holidays is null or array_length(v_holidays, 1) is null) then
    v_holidays := array[0, 6];
  elsif v_holidays is null then
    v_holidays := array[0, 6];
  end if;

  if v_start is not null and v_end is not null then
    v_total_min := extract(epoch from (v_end - v_start)) / 60.0;
    if v_total_min <= 0 then
      v_total_min := v_total_min + 1440;
    end if;
    v_daily_hours := round(greatest(1.0, (v_total_min - coalesce(v_break, 60)) / 60.0)::numeric, 2);
  end if;

  if p_duration_type <> 'full_day'::public.leave_duration then
    return query select 0.50::numeric, round((v_daily_hours / 2.0)::numeric, 2);
    return;
  end if;

  v_has_special_days := (to_regclass('public.company_special_days') is not null);

  v_cur := p_start_date;
  while v_cur <= p_end_date loop
    v_special_type := null;
    if v_has_special_days and (v_match_id is not null or v_branch_id is not null) then
      select sd.day_type into v_special_type
      from public.company_special_days sd
      where sd.day_date = v_cur
        and (
          (v_match_id is not null and sd.mentor_match_id = v_match_id)
          or (sd.mentor_match_id is null and v_branch_id is not null and sd.company_branch_id = v_branch_id)
        )
      order by case when sd.mentor_match_id = v_match_id then 0 else 1 end
      limit 1;
    end if;

    if v_special_type = 'working' then
      v_work_days := v_work_days + 1;
    elsif v_special_type = 'holiday' then
      -- explicitly marked special holiday, do not count
      null;
    elsif not (extract(dow from v_cur)::integer = any(v_holidays)) then
      v_work_days := v_work_days + 1;
    end if;
    v_cur := v_cur + 1;
  end loop;

  if v_work_days = 0 then
    v_work_days := greatest(1, (p_end_date - p_start_date) + 1);
  end if;

  return query select v_work_days::numeric, round((v_work_days * v_daily_hours)::numeric, 2);
end;
$$;

-- 3. Upgrade submit_leave_request_secure with notification deduplication
--    and real-time deep-link notifications to matched mentor & teacher.
create or replace function public.submit_leave_request_secure(
  p_round_id uuid,
  p_leave_type text,
  p_duration_type text,
  p_start_date date,
  p_end_date date,
  p_reason text,
  p_contact_info text default null,
  p_evidence_path text default null,
  p_evidence_file_name text default null,
  p_evidence_mime_type text default null,
  p_evidence_file_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_student_name text;
  v_leave_type public.leave_type;
  v_duration public.leave_duration;
  v_effective_end date;
  v_clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_mentor_id uuid;
  v_teacher_id uuid;
  v_days numeric := 1.00;
  v_hours numeric := 7.00;
  v_has_conflict boolean := false;
  v_conflict_note text := null;
  v_leave_id uuid;
  v_link text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนยื่นใบลา';
  end if;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_student_name
    from public.profiles
    where id = auth.uid();

  if v_role <> 'student'::public.user_role then
    raise exception 'เฉพาะนักศึกษาเท่านั้นที่สามารถยื่นใบลาฝึกงานได้';
  end if;

  if p_round_id is null or not exists (
    select 1 from public.internship_rounds where id = p_round_id and is_closed = false
  ) then
    raise exception 'ไม่พบรอบการฝึกงานที่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ';
  end if;

  if p_leave_type is null or p_leave_type not in ('sick', 'personal', 'other') then
    raise exception 'ประเภทการลาไม่ถูกต้อง (รองรับเฉพาะ ลาป่วย ลากิจ และลาอื่น ๆ)';
  end if;
  v_leave_type := p_leave_type::public.leave_type;

  if p_duration_type is null or p_duration_type not in ('full_day', 'half_day_morning', 'half_day_afternoon') then
    raise exception 'รูปแบบช่วงเวลาการลาไม่ถูกต้อง';
  end if;
  v_duration := p_duration_type::public.leave_duration;

  if p_start_date is null then
    raise exception 'กรุณาเลือกวันที่เริ่มลา';
  end if;

  if v_duration <> 'full_day'::public.leave_duration then
    v_effective_end := p_start_date;
  else
    v_effective_end := coalesce(p_end_date, p_start_date);
  end if;

  if v_effective_end < p_start_date then
    raise exception 'วันที่สิ้นสุดการลาต้องไม่ก่อนวันที่เริ่มลา';
  end if;

  if v_clean_reason is null then
    raise exception 'กรุณาระบุเหตุผลการลา';
  end if;

  -- Prevent overlapping duplicate leaves & double submits
  perform pg_advisory_xact_lock(hashtext('leave_req:' || auth.uid()::text));
  if exists (
    select 1 from public.leave_requests lr
    where lr.student_id = auth.uid()
      and lr.is_cancelled = false
      and lr.mentor_status in (
        'submitted'::public.review_status,
        'revision_requested'::public.review_status,
        'approved'::public.review_status
      )
      and daterange(lr.start_date, lr.end_date, '[]') && daterange(p_start_date, v_effective_end, '[]')
      and (
        lr.duration_type = 'full_day'::public.leave_duration
        or v_duration = 'full_day'::public.leave_duration
        or lr.duration_type = v_duration
      )
  ) then
    raise exception 'มีใบลาที่อยู่ในช่วงวันและเวลาทับซ้อนกันแล้ว กรุณาตรวจสอบประวัติการลา';
  end if;

  select mentor_id into v_mentor_id
    from public.mentor_student_matches
    where student_id = auth.uid() and round_id = p_round_id and status = 'accepted'::public.match_status
    order by started_at desc limit 1;

  select teacher_id into v_teacher_id
    from public.teacher_student_matches
    where student_id = auth.uid() and round_id = p_round_id and status = 'accepted'::public.match_status
    order by started_at desc limit 1;

  select m.leave_days, m.leave_hours
    into v_days, v_hours
    from public.calculate_leave_metrics(auth.uid(), p_round_id, p_start_date, v_effective_end, v_duration) m;

  if v_duration = 'full_day'::public.leave_duration and exists (
    select 1 from public.attendance_records ar
    where ar.student_id = auth.uid()
      and ar.work_date between p_start_date and v_effective_end
      and ar.check_in_at is not null
  ) then
    v_has_conflict := true;
    v_conflict_note := 'พบรายการลงเวลาฝึกงานทับซ้อนกับวันที่ยื่นลา กรุณาตรวจสอบ';
  end if;

  insert into public.leave_requests (
    student_id, mentor_id, teacher_id, round_id,
    leave_type, duration_type, start_date, end_date,
    reason, contact_info,
    evidence_path, evidence_file_name, evidence_mime_type, evidence_file_size,
    leave_days, leave_hours,
    mentor_status, teacher_acknowledged, is_cancelled,
    has_attendance_conflict, conflict_note
  ) values (
    auth.uid(), v_mentor_id, v_teacher_id, p_round_id,
    v_leave_type, v_duration, p_start_date, v_effective_end,
    v_clean_reason, nullif(trim(coalesce(p_contact_info, '')), ''),
    nullif(trim(coalesce(p_evidence_path, '')), ''),
    nullif(trim(coalesce(p_evidence_file_name, '')), ''),
    nullif(trim(coalesce(p_evidence_mime_type, '')), ''),
    p_evidence_file_size,
    v_days, v_hours,
    'submitted'::public.review_status, false, false,
    v_has_conflict, v_conflict_note
  ) returning id into v_leave_id;

  v_link := '/leave?leaveId=' || v_leave_id::text;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (
    v_leave_id, auth.uid(), 'submitted', 'submitted',
    'นักศึกษายื่นใบลา (' || v_days || ' วัน / ' || v_hours || ' ชม.)' ||
    case when v_has_conflict then ' — พบข้อมูลลงเวลาซ้ำซ้อน' else '' end
  );

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    auth.uid(), 'leave_submitted', 'leave_requests', v_leave_id,
    jsonb_build_object(
      'leave_type', v_leave_type::text,
      'duration_type', v_duration::text,
      'start_date', p_start_date,
      'end_date', v_effective_end,
      'leave_days', v_days,
      'leave_hours', v_hours,
      'has_conflict', v_has_conflict
    )
  );

  -- Deduplicated notification to mentor
  if v_mentor_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_mentor_id
      and n.event_type = 'leave_submitted'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_mentor_id,
      'มีใบลาฝึกงานใหม่รออนุมัติจาก ' || v_student_name,
      to_char(p_start_date, 'YYYY-MM-DD') ||
      case when v_effective_end <> p_start_date then ' ถึง ' || to_char(v_effective_end, 'YYYY-MM-DD') else '' end ||
      ' (' || v_days || ' วัน / ' || v_hours || ' ชม.) — ' || left(v_clean_reason, 80),
      'leave',
      v_link,
      'leave_submitted'
    );
  end if;

  -- Deduplicated notification to teacher (acknowledge-only)
  if v_teacher_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id
      and n.event_type = 'leave_submitted_teacher'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id,
      'แจ้งเตือนใบลาใหม่ของนักศึกษา ' || v_student_name,
      to_char(p_start_date, 'YYYY-MM-DD') ||
      case when v_effective_end <> p_start_date then ' ถึง ' || to_char(v_effective_end, 'YYYY-MM-DD') else '' end ||
      ' — รอพี่เลี้ยงพิจารณา',
      'leave',
      v_link,
      'leave_submitted_teacher'
    );
  end if;

  return v_leave_id;
end;
$$;

-- 4. Upgrade mentor_review_leave_secure:
--    - Strict RBAC: mentor must be matched with accepted status (never student/teacher)
--    - Resolves latest accepted teacher if teacher_id was null at submission
--    - Deduplicates notifications to student & teacher within 60 seconds
--    - Requires reason for rejected / revision_requested
create or replace function public.mentor_review_leave_secure(
  p_leave_id uuid,
  p_status text,
  p_note text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_role public.user_role;
  v_new_status public.review_status;
  v_actor_name text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_title_status text;
  v_teacher_id uuid;
  v_link text;
  v_evt_student text;
  v_evt_teacher text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected', 'revision_requested') then
    raise exception 'สถานะการพิจารณาไม่ถูกต้อง';
  end if;
  v_new_status := p_status::public.review_status;

  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_actor_name
    from public.profiles
    where id = auth.uid();

  if v_role = 'teacher'::public.user_role then
    raise exception 'ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น ไม่สามารถอนุมัติแทนพี่เลี้ยงได้';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if v_lr.is_cancelled = true then
    raise exception 'ใบลานี้ถูกยกเลิกไปแล้ว ไม่สามารถพิจารณาได้';
  end if;
  if v_lr.student_id = auth.uid() then
    raise exception 'นักศึกษาไม่สามารถอนุมัติหรือปฏิเสธใบลาของตนเองได้';
  end if;
  if not (public.is_active_student_of_mentor(v_lr.student_id) or (v_role = 'mentor'::public.user_role and v_lr.mentor_id = auth.uid())) then
    raise exception 'เฉพาะพี่เลี้ยงที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถพิจารณาใบลาได้';
  end if;
  if v_new_status in ('rejected'::public.review_status, 'revision_requested'::public.review_status) and v_clean_note is null then
    raise exception 'กรุณาระบุเหตุผลหรือข้อมูลเพิ่มเติมที่ต้องการก่อนส่ง';
  end if;

  -- Resolve current accepted teacher if missing on row
  v_teacher_id := v_lr.teacher_id;
  if v_teacher_id is null then
    select tsm.teacher_id into v_teacher_id
    from public.teacher_student_matches tsm
    where tsm.student_id = v_lr.student_id
      and tsm.round_id = v_lr.round_id
      and tsm.status = 'accepted'::public.match_status
    order by tsm.started_at desc
    limit 1;
  end if;

  update public.leave_requests
  set
    mentor_id = coalesce(mentor_id, auth.uid()),
    teacher_id = coalesce(teacher_id, v_teacher_id),
    mentor_status = v_new_status,
    mentor_note = v_clean_note,
    mentor_reviewed_at = now()
  where id = p_leave_id;

  if v_clean_note is not null or nullif(trim(coalesce(p_attachment_path, '')), '') is not null then
    insert into public.leave_messages (
      leave_id, sender_id, sender_role, body,
      attachment_path, attachment_name, attachment_mime, attachment_size
    ) values (
      p_leave_id, auth.uid(), 'mentor', coalesce(v_clean_note, 'แนบเอกสารประกอบการพิจารณา'),
      nullif(trim(coalesce(p_attachment_path, '')), ''),
      nullif(trim(coalesce(p_attachment_name, '')), ''),
      nullif(trim(coalesce(p_attachment_mime, '')), ''),
      p_attachment_size
    );
  end if;

  v_title_status := case v_new_status
    when 'approved'::public.review_status then 'อนุมัติใบลาแล้ว'
    when 'rejected'::public.review_status then 'ไม่อนุมัติใบลา'
    else 'ขอข้อมูลเพิ่มเติมสำหรับใบลา'
  end;

  insert into public.leave_status_history (leave_id, actor_id, event_type, old_status, new_status, note)
  values (p_leave_id, auth.uid(), 'mentor_' || v_new_status::text, v_lr.mentor_status::text, v_new_status::text, coalesce(v_clean_note, v_title_status));

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), 'leave_' || v_new_status::text, 'leave_requests', p_leave_id,
    jsonb_build_object('mentor_status', v_lr.mentor_status::text),
    jsonb_build_object('mentor_status', v_new_status::text, 'mentor_note', v_clean_note)
  );

  v_link := '/leave?leaveId=' || p_leave_id::text;
  v_evt_student := 'leave_' || v_new_status::text;
  v_evt_teacher := 'leave_' || v_new_status::text || '_teacher';

  -- Notify student (deduplicated)
  if not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id
      and n.event_type = v_evt_student
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.student_id,
      'พี่เลี้ยง' || v_title_status,
      coalesce(v_clean_note, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
      'leave',
      v_link,
      v_evt_student
    );
  end if;

  -- Notify teacher for acknowledgement (deduplicated)
  if v_teacher_id is not null and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id
      and n.event_type = v_evt_teacher
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_teacher_id,
      'ผลการพิจารณาใบลา: พี่เลี้ยง' || v_title_status,
      coalesce(v_actor_name, 'พี่เลี้ยง') || ' พิจารณาใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD') ||
      case when v_clean_note is not null then ' · ' || left(v_clean_note, 80) else '' end,
      'leave',
      v_link,
      v_evt_teacher
    );
  end if;
end;
$$;

-- 5. Upgrade teacher_acknowledge_leave_secure with deduplicated notification
create or replace function public.teacher_acknowledge_leave_secure(
  p_leave_id uuid,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_clean_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_teacher_name text;
  v_link text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนดำเนินการ';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id for update;
  if not found then
    raise exception 'ไม่พบใบลาที่ระบุ';
  end if;
  if not (v_lr.teacher_id = auth.uid() or public.is_active_student_of_teacher(v_lr.student_id)) then
    raise exception 'เฉพาะครูนิเทศที่ดูแลนักศึกษารายนี้เท่านั้นที่สามารถกดรับทราบใบลาได้';
  end if;

  select coalesce(nullif(trim(full_name), ''), email) into v_teacher_name from public.profiles where id = auth.uid();

  update public.leave_requests
  set
    teacher_id = coalesce(teacher_id, auth.uid()),
    teacher_acknowledged = true,
    teacher_acknowledged_at = coalesce(teacher_acknowledged_at, now()),
    teacher_comment = coalesce(v_clean_comment, teacher_comment)
  where id = p_leave_id;

  if v_clean_comment is not null then
    insert into public.leave_messages (leave_id, sender_id, sender_role, body)
    values (p_leave_id, auth.uid(), 'teacher', v_clean_comment);
  end if;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (p_leave_id, auth.uid(), 'teacher_acknowledged', v_lr.mentor_status::text, coalesce(v_clean_comment, 'ครูนิเทศรับทราบใบลาเรียบร้อยแล้ว'));

  v_link := '/leave?leaveId=' || p_leave_id::text;
  if not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id
      and n.event_type = 'leave_teacher_acknowledged'
      and n.link_path = v_link
      and n.created_at > now() - interval '60 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (
      v_lr.student_id,
      'ครูนิเทศ ' || coalesce(v_teacher_name, '') || ' รับทราบใบลาแล้ว',
      coalesce(v_clean_comment, 'ใบลาวันที่ ' || to_char(v_lr.start_date, 'YYYY-MM-DD')),
      'leave',
      v_link,
      'leave_teacher_acknowledged'
    );
  end if;
end;
$$;

-- 6. Upgrade add_leave_message_secure with live participant lookup & deduplication
create or replace function public.add_leave_message_secure(
  p_leave_id uuid,
  p_body text,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lr public.leave_requests%rowtype;
  v_role public.user_role;
  v_sender_name text;
  v_clean_body text := trim(coalesce(p_body, ''));
  v_msg_id uuid;
  v_mentor_id uuid;
  v_teacher_id uuid;
  v_link text;
  v_body_preview text;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนส่งข้อความ';
  end if;
  if not public.can_access_leave_request(p_leave_id) then
    raise exception 'คุณไม่มีสิทธิ์ส่งข้อความในใบลานี้';
  end if;
  if v_clean_body = '' and nullif(trim(coalesce(p_attachment_path, '')), '') is null then
    raise exception 'กรุณาพิมพ์ข้อความหรือแนบไฟล์หลักฐาน';
  end if;

  select * into v_lr from public.leave_requests where id = p_leave_id;
  select role, coalesce(nullif(trim(full_name), ''), email)
    into v_role, v_sender_name
    from public.profiles
    where id = auth.uid();

  insert into public.leave_messages (
    leave_id, sender_id, sender_role, body,
    attachment_path, attachment_name, attachment_mime, attachment_size
  ) values (
    p_leave_id, auth.uid(), v_role::text, v_clean_body,
    nullif(trim(coalesce(p_attachment_path, '')), ''),
    nullif(trim(coalesce(p_attachment_name, '')), ''),
    nullif(trim(coalesce(p_attachment_mime, '')), ''),
    p_attachment_size
  ) returning id into v_msg_id;

  insert into public.leave_status_history (leave_id, actor_id, event_type, new_status, note)
  values (
    p_leave_id, auth.uid(), 'message_added', v_lr.mentor_status::text,
    case when v_clean_body <> '' then left(v_clean_body, 120) else 'แนบไฟล์หลักฐานเพิ่มเติม' end
  );

  v_mentor_id := coalesce(
    v_lr.mentor_id,
    (select mentor_id from public.mentor_student_matches where student_id = v_lr.student_id and round_id = v_lr.round_id and status = 'accepted'::public.match_status order by started_at desc limit 1)
  );
  v_teacher_id := coalesce(
    v_lr.teacher_id,
    (select teacher_id from public.teacher_student_matches where student_id = v_lr.student_id and round_id = v_lr.round_id and status = 'accepted'::public.match_status order by started_at desc limit 1)
  );

  v_link := '/leave?leaveId=' || p_leave_id::text;
  v_body_preview := coalesce(nullif(v_clean_body, ''), 'แนบไฟล์หลักฐานเพิ่มเติม');

  if v_lr.student_id <> auth.uid() and not exists (
    select 1 from public.notifications n
    where n.user_id = v_lr.student_id and n.event_type = 'leave_reply' and n.link_path = v_link and n.created_at > now() - interval '30 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_lr.student_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, v_body_preview, 'leave', v_link, 'leave_reply');
  end if;

  if v_mentor_id is not null and v_mentor_id <> auth.uid() and not exists (
    select 1 from public.notifications n
    where n.user_id = v_mentor_id and n.event_type = 'leave_reply' and n.link_path = v_link and n.created_at > now() - interval '30 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_mentor_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, v_body_preview, 'leave', v_link, 'leave_reply');
  end if;

  if v_teacher_id is not null and v_teacher_id <> auth.uid() and not exists (
    select 1 from public.notifications n
    where n.user_id = v_teacher_id and n.event_type = 'leave_reply' and n.link_path = v_link and n.created_at > now() - interval '30 seconds'
  ) then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (v_teacher_id, 'มีข้อความตอบกลับใหม่ในใบลาจาก ' || v_sender_name, v_body_preview, 'leave', v_link, 'leave_reply');
  end if;

  return v_msg_id;
end;
$$;

-- 7. Strict EXECUTE grants (AUTHENTICATED ONLY, NO ANON/PUBLIC)
revoke all on function public.calculate_leave_metrics(uuid, uuid, date, date, public.leave_duration) from public, anon;
revoke all on function public.submit_leave_request_secure(uuid, text, text, date, date, text, text, text, text, text, integer) from public, anon;
revoke all on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) from public, anon;
revoke all on function public.teacher_acknowledge_leave_secure(uuid, text) from public, anon;
revoke all on function public.add_leave_message_secure(uuid, text, text, text, text, integer) from public, anon;

grant execute on function public.calculate_leave_metrics(uuid, uuid, date, date, public.leave_duration) to authenticated;
grant execute on function public.submit_leave_request_secure(uuid, text, text, date, date, text, text, text, text, text, integer) to authenticated;
grant execute on function public.mentor_review_leave_secure(uuid, text, text, text, text, text, integer) to authenticated;
grant execute on function public.teacher_acknowledge_leave_secure(uuid, text) to authenticated;
grant execute on function public.add_leave_message_secure(uuid, text, text, text, text, integer) to authenticated;

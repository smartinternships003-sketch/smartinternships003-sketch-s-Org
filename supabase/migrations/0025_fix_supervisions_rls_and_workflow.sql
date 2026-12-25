-- ============================================================================
-- Migration 0025: Fix Supervisions RLS, Integrity Guards, Notifications & Scoped Evidence Storage
-- ============================================================================
-- Safe & non-destructive:
--   - Does NOT delete or overwrite any existing rows in public.supervisions
--   - Does NOT touch storage_authorized_select, storage_task_insert,
--     attendance_evidence_select, leave_evidence_select_authorized, or ticket_evidence_select
--   - Does NOT disable RLS or grant DELETE / anon / public privileges
--   - All SECURITY DEFINER helpers pin `set search_path = public` (or `public, storage`)
-- ============================================================================

-- 1. Ensure RLS & strict least-privilege grants on public.supervisions
alter table public.supervisions enable row level security;

revoke all on table public.supervisions from public, anon;
revoke delete on table public.supervisions from authenticated;
grant select, insert, update on table public.supervisions to authenticated;

-- 2. Internal helper: verified admin check (self-contained, matches 0024 convention)
create or replace function public._sup_is_verified_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.account_status::text = 'approved'
      and p.email_verified_at is not null
      and (p.role::text = 'admin' or coalesce(p.is_super_admin, false) = true)
  );
$$;

revoke all on function public._sup_is_verified_admin() from public, anon;
grant execute on function public._sup_is_verified_admin() to authenticated;

-- 3. Internal helper: safe notification writer (handles optional event_type column)
create or replace function public._sup_notify(
  p_user_id uuid,
  p_title text,
  p_body text,
  p_event_type text default 'supervision_update'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_event_type boolean := false;
begin
  if p_user_id is null then
    return;
  end if;

  select exists (
    select 1
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'notifications'
      and c.column_name = 'event_type'
  ) into v_has_event_type;

  if v_has_event_type then
    insert into public.notifications (user_id, title, body, category, link_path, event_type)
    values (p_user_id, p_title, p_body, 'supervision', '/supervision', coalesce(p_event_type, 'supervision_update'));
  else
    insert into public.notifications (user_id, title, body, category, link_path)
    values (p_user_id, p_title, p_body, 'supervision', '/supervision');
  end if;
exception
  when others then
    -- Notification delivery failure must not block core supervision workflow
    raise notice 'supervision notification skipped: %', sqlerrm;
end;
$$;

revoke all on function public._sup_notify(uuid, text, text, text) from public, anon;

-- 4. BEFORE INSERT OR UPDATE integrity guard on public.supervisions
create or replace function public.guard_supervision_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_has_teacher_match boolean := false;
  v_mentor_id uuid;
begin
  if v_uid is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนทำรายการนิเทศฝึกงาน'
      using errcode = '42501';
  end if;

  select p.role::text
  into v_role
  from public.profiles p
  where p.id = v_uid;

  if tg_op = 'INSERT' then
    if coalesce(v_role, '') <> 'teacher' or new.teacher_id <> v_uid then
      raise exception 'เฉพาะครูนิเทศที่ได้รับมอบหมายเท่านั้นที่สามารถสร้างนัดหมายนิเทศได้'
        using errcode = '42501';
    end if;

    if new.student_id is null or new.round_id is null then
      raise exception 'กรุณาระบุนักศึกษาและรอบการฝึกงานให้ถูกต้อง'
        using errcode = '22023';
    end if;

    if new.scheduled_at is null then
      raise exception 'กรุณาระบุวันและเวลานัดหมายนิเทศ'
        using errcode = '22023';
    end if;

    if length(trim(coalesce(new.location_or_link, ''))) = 0 then
      raise exception 'กรุณาระบุสถานที่หรือลิงก์สำหรับนิเทศ'
        using errcode = '22023';
    end if;

    select exists (
      select 1
      from public.teacher_student_matches m
      where m.teacher_id = new.teacher_id
        and m.student_id = new.student_id
        and m.round_id = new.round_id
        and m.status::text = 'accepted'
        and m.ended_at is null
    ) into v_has_teacher_match;

    if not v_has_teacher_match then
      raise exception 'ไม่พบการจับคู่ที่ยืนยันแล้วระหว่างครูนิเทศและนักศึกษาในรอบการฝึกงานนี้'
        using errcode = '42501';
    end if;

    -- Resolve active mentor match in the same round
    select m.mentor_id
    into v_mentor_id
    from public.mentor_student_matches m
    where m.student_id = new.student_id
      and m.round_id = new.round_id
      and m.status::text = 'accepted'
      and m.ended_at is null
    order by m.started_at desc nulls last
    limit 1;

    if new.mentor_id is not null then
      if not exists (
        select 1
        from public.mentor_student_matches m
        where m.student_id = new.student_id
          and m.mentor_id = new.mentor_id
          and m.round_id = new.round_id
          and m.status::text = 'accepted'
          and m.ended_at is null
      ) then
        new.mentor_id := v_mentor_id;
      end if;
    else
      new.mentor_id := v_mentor_id;
    end if;

    -- Enforce clean initial workflow state on insert
    if coalesce(new.visit_number, 0) < 1 then
      select coalesce(max(s.visit_number), 0) + 1
      into new.visit_number
      from public.supervisions s
      where s.student_id = new.student_id
        and s.round_id = new.round_id;
    end if;

    new.location_or_link := trim(new.location_or_link);
    new.student_status := 'pending';
    new.reschedule_note := null;
    new.summary := null;
    new.strengths := null;
    new.recommendations := null;
    new.evidence_files := '[]'::jsonb;
    new.completed_at := null;
    new.mentor_notified_at := case when new.mentor_id is not null then now() else null end;
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE path: immutable relational identity columns
  if new.id is distinct from old.id
     or new.teacher_id is distinct from old.teacher_id
     or new.student_id is distinct from old.student_id
     or new.round_id is distinct from old.round_id
     or new.visit_number is distinct from old.visit_number then
    raise exception 'ไม่สามารถเปลี่ยนข้อมูลอ้างอิงหลักของการนิเทศได้'
      using errcode = '42501';
  end if;

  -- Teacher owner can reschedule, attach evidence, and record outcomes
  if old.teacher_id = v_uid and coalesce(v_role, '') = 'teacher' then
    if length(trim(coalesce(new.location_or_link, ''))) = 0 then
      raise exception 'กรุณาระบุสถานที่หรือลิงก์สำหรับนิเทศ'
        using errcode = '22023';
    end if;

    if new.mentor_id is distinct from old.mentor_id and new.mentor_id is not null then
      if not exists (
        select 1
        from public.mentor_student_matches m
        where m.student_id = new.student_id
          and m.mentor_id = new.mentor_id
          and m.round_id = new.round_id
          and m.status::text = 'accepted'
          and m.ended_at is null
      ) then
        raise exception 'พี่เลี้ยงที่ระบุไม่ได้จับคู่กับนักศึกษาในรอบนี้'
          using errcode = '42501';
      end if;
    end if;

    if new.evidence_files is null or jsonb_typeof(new.evidence_files) <> 'array' then
      new.evidence_files := coalesce(old.evidence_files, '[]'::jsonb);
    end if;

    new.location_or_link := trim(new.location_or_link);
    new.updated_at := now();
    return new;
  end if;

  -- Student can ONLY confirm or request reschedule on their own record
  if old.student_id = v_uid then
    if new.student_status not in ('confirmed', 'reschedule_requested') then
      raise exception 'สถานะการตอบรับของนักศึกษาไม่ถูกต้อง'
        using errcode = '22023';
    end if;

    if new.scheduled_at is distinct from old.scheduled_at
       or new.mode is distinct from old.mode
       or new.location_or_link is distinct from old.location_or_link
       or new.mentor_id is distinct from old.mentor_id
       or new.mentor_notified_at is distinct from old.mentor_notified_at
       or new.summary is distinct from old.summary
       or new.strengths is distinct from old.strengths
       or new.recommendations is distinct from old.recommendations
       or new.evidence_files is distinct from old.evidence_files
       or new.completed_at is distinct from old.completed_at then
      raise exception 'นักศึกษาสามารถยืนยันหรือขอเลื่อนนัดหมายได้เท่านั้น ไม่สามารถแก้ไขรายละเอียดหรือผลการนิเทศได้'
        using errcode = '42501';
    end if;

    if old.completed_at is not null then
      raise exception 'การนิเทศนี้บันทึกผลเรียบร้อยแล้ว ไม่สามารถเปลี่ยนสถานะตอบรับได้'
        using errcode = '42501';
    end if;

    if new.student_status = 'reschedule_requested' and length(trim(coalesce(new.reschedule_note, ''))) = 0 then
      raise exception 'กรุณาระบุเวลาที่สะดวกหรือเหตุผลในการขอเลื่อนนัดหมาย'
        using errcode = '22023';
    end if;

    new.reschedule_note := case
      when new.student_status = 'reschedule_requested' then trim(coalesce(new.reschedule_note, ''))
      else old.reschedule_note
    end;
    new.updated_at := now();
    return new;
  end if;

  raise exception 'คุณไม่มีสิทธิ์แก้ไขรายการนิเทศนี้'
    using errcode = '42501';
end;
$$;

revoke all on function public.guard_supervision_integrity() from public, anon;

drop trigger if exists trg_guard_supervision_integrity on public.supervisions;
create trigger trg_guard_supervision_integrity
  before insert or update on public.supervisions
  for each row execute function public.guard_supervision_integrity();

-- 5. AFTER INSERT OR UPDATE trigger: auto-notify student, mentor & teacher
create or replace function public.notify_supervision_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_name text;
  v_teacher_name text;
  v_when_text text;
  v_mode_label text;
begin
  select p.full_name into v_student_name from public.profiles p where p.id = new.student_id;
  select p.full_name into v_teacher_name from public.profiles p where p.id = new.teacher_id;
  v_student_name := coalesce(nullif(trim(v_student_name), ''), 'นักศึกษา');
  v_teacher_name := coalesce(nullif(trim(v_teacher_name), ''), 'ครูนิเทศ');
  v_when_text := to_char(new.scheduled_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI');
  v_mode_label := case when new.mode::text = 'online' then 'ออนไลน์' else 'เข้าพบสถานที่จริง' end;

  if tg_op = 'INSERT' then
    perform public._sup_notify(
      new.student_id,
      format('นัดหมายนิเทศครั้งที่ %s', new.visit_number),
      format('ครูนิเทศ %s นัดหมายนิเทศ (%s) วันที่ %s น. กรุณากดยืนยันหรือแจ้งขอเปลี่ยนเวลา', v_teacher_name, v_mode_label, v_when_text),
      'supervision_scheduled'
    );

    if new.mentor_id is not null then
      perform public._sup_notify(
        new.mentor_id,
        format('แจ้งเตือนการนิเทศนักศึกษา ครั้งที่ %s', new.visit_number),
        format('ครูนิเทศ %s นัดหมายนิเทศ %s (%s) วันที่ %s น. ณ %s', v_teacher_name, v_student_name, v_mode_label, v_when_text, new.location_or_link),
        'supervision_scheduled'
      );
    end if;
    return new;
  end if;

  -- UPDATE notifications
  if new.completed_at is not null and old.completed_at is null then
    perform public._sup_notify(
      new.student_id,
      format('บันทึกผลการนิเทศครั้งที่ %s แล้ว', new.visit_number),
      format('ครูนิเทศ %s บันทึกสรุปผลและข้อเสนอแนะเรียบร้อยแล้ว', v_teacher_name),
      'supervision_completed'
    );
    if new.mentor_id is not null then
      perform public._sup_notify(
        new.mentor_id,
        format('บันทึกผลการนิเทศ %s ครั้งที่ %s แล้ว', v_student_name, new.visit_number),
        format('ครูนิเทศ %s บันทึกสรุปผลการนิเทศเรียบร้อยแล้ว', v_teacher_name),
        'supervision_completed'
      );
    end if;
  elsif new.scheduled_at is distinct from old.scheduled_at
        or new.mode is distinct from old.mode
        or new.location_or_link is distinct from old.location_or_link then
    perform public._sup_notify(
      new.student_id,
      format('อัปเดตเวลานัดหมายนิเทศครั้งที่ %s', new.visit_number),
      format('เปลี่ยนเป็นรูปแบบ%s วันที่ %s น. (%s) กรุณาตรวจสอบและยืนยันอีกครั้ง', v_mode_label, v_when_text, new.location_or_link),
      'supervision_rescheduled'
    );
    if new.mentor_id is not null then
      perform public._sup_notify(
        new.mentor_id,
        format('อัปเดตเวลานัดหมายนิเทศ %s ครั้งที่ %s', v_student_name, new.visit_number),
        format('เปลี่ยนเป็นรูปแบบ%s วันที่ %s น. (%s)', v_mode_label, v_when_text, new.location_or_link),
        'supervision_rescheduled'
      );
    end if;
  elsif new.student_status is distinct from old.student_status then
    if new.student_status = 'confirmed' then
      perform public._sup_notify(
        new.teacher_id,
        format('%s ยืนยันเวลานิเทศครั้งที่ %s', v_student_name, new.visit_number),
        format('นักศึกษายืนยันกำหนดการนิเทศวันที่ %s น. เรียบร้อยแล้ว', v_when_text),
        'supervision_confirmed'
      );
      if new.mentor_id is not null then
        perform public._sup_notify(
          new.mentor_id,
          format('%s ยืนยันเวลานิเทศครั้งที่ %s', v_student_name, new.visit_number),
          format('กำหนดการนิเทศวันที่ %s น. ได้รับการยืนยันจากนักศึกษาแล้ว', v_when_text),
          'supervision_confirmed'
        );
      end if;
    elsif new.student_status = 'reschedule_requested' then
      perform public._sup_notify(
        new.teacher_id,
        format('%s ขอเลื่อนนัดหมายนิเทศครั้งที่ %s', v_student_name, new.visit_number),
        format('เหตุผล/เวลาที่สะดวก: %s', coalesce(new.reschedule_note, '-')),
        'supervision_reschedule_requested'
      );
      if new.mentor_id is not null then
        perform public._sup_notify(
          new.mentor_id,
          format('%s ขอเลื่อนนัดหมายนิเทศครั้งที่ %s', v_student_name, new.visit_number),
          format('นักศึกษาแจ้งขอปรับเวลานิเทศ: %s', coalesce(new.reschedule_note, '-')),
          'supervision_reschedule_requested'
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.notify_supervision_events() from public, anon;

drop trigger if exists trg_notify_supervision_events on public.supervisions;
create trigger trg_notify_supervision_events
  after insert or update on public.supervisions
  for each row execute function public.notify_supervision_events();

-- 6. Replace ONLY public.supervisions policies with role-separated policies
drop policy if exists "supervision_select" on public.supervisions;
drop policy if exists "supervision_write" on public.supervisions;
drop policy if exists "supervision_select_authorized" on public.supervisions;
drop policy if exists "supervision_insert_teacher" on public.supervisions;
drop policy if exists "supervision_update_teacher" on public.supervisions;
drop policy if exists "supervision_update_student" on public.supervisions;

create policy "supervision_select_authorized" on public.supervisions
  for select to authenticated
  using (
    teacher_id = auth.uid()
    or student_id = auth.uid()
    or mentor_id = auth.uid()
    or public._sup_is_verified_admin()
    or exists (
      select 1
      from public.teacher_student_matches m
      where m.teacher_id = auth.uid()
        and m.student_id = supervisions.student_id
        and m.round_id = supervisions.round_id
        and m.status::text = 'accepted'
        and m.ended_at is null
    )
    or exists (
      select 1
      from public.mentor_student_matches m
      where m.mentor_id = auth.uid()
        and m.student_id = supervisions.student_id
        and m.round_id = supervisions.round_id
        and m.status::text = 'accepted'
        and m.ended_at is null
    )
  );

create policy "supervision_insert_teacher" on public.supervisions
  for insert to authenticated
  with check (
    teacher_id = auth.uid()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'teacher'
    )
    and exists (
      select 1
      from public.teacher_student_matches m
      where m.teacher_id = auth.uid()
        and m.student_id = supervisions.student_id
        and m.round_id = supervisions.round_id
        and m.status::text = 'accepted'
        and m.ended_at is null
    )
  );

create policy "supervision_update_teacher" on public.supervisions
  for update to authenticated
  using (
    teacher_id = auth.uid()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'teacher'
    )
  )
  with check (
    teacher_id = auth.uid()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'teacher'
    )
  );

create policy "supervision_update_student" on public.supervisions
  for update to authenticated
  using (student_id = auth.uid())
  with check (
    student_id = auth.uid()
    and student_status in ('confirmed', 'reschedule_requested')
  );

-- 7. Ensure private bucket `supervision-evidences` exists & add SCOPED policies ONLY
--    (Does NOT overwrite storage_authorized_select, storage_task_insert, or 0014 policies!)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'supervision-evidences',
  'supervision-evidences',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'];

create or replace function public.can_read_supervision_evidence(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := ltrim(trim(coalesce(p_object_name, '')), '/');
begin
  if v_uid is null or v_clean = '' then
    return false;
  end if;

  -- Uploader folder owner (`<teacher_uid>/...`)
  if (storage.foldername(v_clean))[1] = v_uid::text then
    return true;
  end if;

  if public._sup_is_verified_admin() then
    return true;
  end if;

  return exists (
    select 1
    from public.supervisions s
    where (
      s.teacher_id = v_uid
      or s.student_id = v_uid
      or s.mentor_id = v_uid
      or exists (
        select 1
        from public.teacher_student_matches m
        where m.teacher_id = v_uid
          and m.student_id = s.student_id
          and m.round_id = s.round_id
          and m.status::text = 'accepted'
          and m.ended_at is null
      )
      or exists (
        select 1
        from public.mentor_student_matches m
        where m.mentor_id = v_uid
          and m.student_id = s.student_id
          and m.round_id = s.round_id
          and m.status::text = 'accepted'
          and m.ended_at is null
      )
    )
    and jsonb_typeof(coalesce(s.evidence_files, '[]'::jsonb)) = 'array'
    and exists (
      select 1
      from jsonb_array_elements(coalesce(s.evidence_files, '[]'::jsonb)) elem
      where (
        (jsonb_typeof(elem) = 'object' and ltrim(trim(coalesce(elem->>'path', '')), '/') = v_clean)
      )
    )
  );
end;
$$;

revoke all on function public.can_read_supervision_evidence(text) from public, anon;
grant execute on function public.can_read_supervision_evidence(text) to authenticated;

drop policy if exists "supervision_evidence_select_scoped" on storage.objects;
create policy "supervision_evidence_select_scoped" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'supervision-evidences'
    and public.can_read_supervision_evidence(name)
  );

drop policy if exists "supervision_evidence_insert_teacher" on storage.objects;
create policy "supervision_evidence_insert_teacher" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'supervision-evidences'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role::text = 'teacher'
    )
  );

-- 8. Ensure realtime publication includes public.supervisions (idempotent)
do $$
begin
  alter publication supabase_realtime add table public.supervisions;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

notify pgrst, 'reload schema';

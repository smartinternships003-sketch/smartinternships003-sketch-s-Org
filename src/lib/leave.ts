import type { AttendanceRecord, CompanySpecialDay, LeaveRequest, LeaveType, MentorMatch } from '../types';
import { computeAttendanceBreakdownLocal, formatMinutesThai, resolveDayScheduleType } from './attendance';

export const BANGKOK_TZ = 'Asia/Bangkok';

/**
 * Returns today's YYYY-MM-DD in Asia/Bangkok (+07:00) so Thai dates never drift to UTC yesterday.
 */
export function getBangkokTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getThaiMonthYearLabel(year: number, monthIndex: number): string {
  const d = new Date(year, monthIndex, 15, 12, 0, 0);
  return d.toLocaleDateString('th-TH', {
    timeZone: BANGKOK_TZ,
    month: 'long',
    year: 'numeric',
  });
}

export const LEAVE_TYPE_META: Record<
  LeaveType,
  { label: string; badgeClass: string; calendarBg: string; calendarBorder: string; calendarText: string }
> = {
  sick: {
    label: 'ลาป่วย',
    badgeClass: 'bg-[#FCE7F3] text-[#BE185D] border-[#F9A8D4]',
    calendarBg: 'bg-[#FCE7F3]',
    calendarBorder: 'border-[#F472B6]',
    calendarText: 'text-[#9D174D]',
  },
  personal: {
    label: 'ลากิจ',
    badgeClass: 'bg-[#F3E8FF] text-[#7E22CE] border-[#D8B4FE]',
    calendarBg: 'bg-[#F3E8FF]',
    calendarBorder: 'border-[#C084FC]',
    calendarText: 'text-[#6B21A8]',
  },
  other: {
    label: 'ลาอื่น ๆ',
    badgeClass: 'bg-[#FFE4E6] text-[#BE123C] border-[#FDA4AF]',
    calendarBg: 'bg-[#FFE4E6]',
    calendarBorder: 'border-[#FB7185]',
    calendarText: 'text-[#9F1239]',
  },
};

export const LEAVE_DURATION_LABELS: Record<LeaveRequest['durationType'], string> = {
  full_day: 'เต็มวัน',
  half_day_morning: 'ครึ่งวันเช้า',
  half_day_afternoon: 'ครึ่งวันบ่าย',
};

export const LEAVE_STATUS_META: Record<
  string,
  { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'pink' | 'gray' }
> = {
  submitted: { label: 'รออนุมัติใบลา', tone: 'amber' },
  approved: { label: 'อนุมัติใบลาแล้ว', tone: 'green' },
  rejected: { label: 'ไม่อนุมัติใบลา', tone: 'red' },
  revision_requested: { label: 'รอข้อมูลเพิ่มเติม', tone: 'pink' },
  cancel_pending: { label: 'รออนุมัติการยกเลิก', tone: 'amber' },
  cancel_rejected: { label: 'ไม่อนุมัติคำขอยกเลิก', tone: 'red' },
  draft: { label: 'ฉบับร่าง', tone: 'gray' },
  cancelled: { label: 'ยกเลิกใบลาแล้ว', tone: 'gray' },
};

export function getScheduledDailyHours(match?: MentorMatch): number {
  if (!match?.workStartTime || !match?.workEndTime) return 7;
  const [sh, sm] = match.workStartTime.split(':').map(Number);
  const [eh, em] = match.workEndTime.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 7;
  let totalMin = eh * 60 + em - (sh * 60 + sm);
  if (totalMin <= 0) totalMin += 1440; // overnight shift
  const netMin = Math.max(60, totalMin - (match.breakMinutes ?? 60));
  return Math.round((netMin / 60) * 100) / 100;
}

export function computeLeaveDuration(
  startDate: string,
  endDate: string,
  durationType: LeaveRequest['durationType'],
  match?: MentorMatch,
  specialDays: CompanySpecialDay[] = []
): { days: number; hours: number; valid: boolean; error?: string } {
  if (!startDate) return { days: 0, hours: 0, valid: false, error: 'กรุณาเลือกวันที่เริ่มลา' };
  const effectiveEnd = durationType === 'full_day' ? endDate : startDate;
  if (!effectiveEnd) return { days: 0, hours: 0, valid: false, error: 'กรุณาเลือกวันที่สิ้นสุดการลา' };
  if (effectiveEnd < startDate) {
    return { days: 0, hours: 0, valid: false, error: 'วันที่สิ้นสุดการลาต้องไม่ก่อนวันที่เริ่มลา' };
  }

  const dailyHours = getScheduledDailyHours(match);
  if (durationType !== 'full_day') {
    return {
      days: 0.5,
      hours: Math.round((dailyHours / 2) * 100) / 100,
      valid: true,
    };
  }

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = effectiveEnd.split('-').map(Number);
  const cursor = new Date(sy, sm - 1, sd, 12, 0, 0);
  const end = new Date(ey, em - 1, ed, 12, 0, 0);

  let workingDays = 0;
  let guard = 0;
  while (cursor <= end && guard < 366) {
    const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
    const sched = resolveDayScheduleType(iso, match, specialDays);
    if (sched.isWorkingDay) {
      workingDays += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }

  if (workingDays === 0) {
    const calendarDays = Math.max(
      1,
      Math.round((end.getTime() - new Date(sy, sm - 1, sd, 12, 0, 0).getTime()) / 86400000) + 1
    );
    return {
      days: calendarDays,
      hours: Math.round(calendarDays * dailyHours * 100) / 100,
      valid: true,
    };
  }

  return {
    days: workingDays,
    hours: Math.round(workingDays * dailyHours * 100) / 100,
    valid: true,
  };
}

export type CalendarDayStatus =
  | 'completed'
  | 'working'
  | 'late'
  | 'incomplete'
  | 'offsite'
  | 'pending_attendance'
  | 'sick_leave'
  | 'personal_leave'
  | 'absent'
  | 'holiday'
  | 'future_workday'
  | 'out_of_round';

export interface CalendarDayInfo {
  status: CalendarDayStatus;
  label: string;
  badges: string[];
  cellClass: string;
  textClass: string;
  att?: AttendanceRecord;
  leave?: LeaveRequest;
  specialDay?: CompanySpecialDay;
  isHoliday: boolean;
}

export const CALENDAR_LEGEND: Array<{ key: CalendarDayStatus; label: string; swatchClass: string }> = [
  { key: 'completed', label: 'ฝึกงานครบตามชั่วโมง', swatchClass: 'bg-[#DCFCE7] border-[#4ADE80]' },
  { key: 'working', label: 'กำลังฝึกงาน', swatchClass: 'bg-[#DBEAFE] border-[#60A5FA]' },
  { key: 'late', label: 'มาสาย', swatchClass: 'bg-[#FEF9C3] border-[#FACC15]' },
  { key: 'incomplete', label: 'ชั่วโมงไม่ครบ', swatchClass: 'bg-[#FFEDD5] border-[#FB923C]' },
  { key: 'offsite', label: 'นอกสถานที่', swatchClass: 'bg-[#E0E7FF] border-[#818CF8]' },
  { key: 'pending_attendance', label: 'รออนุมัติลงเวลา', swatchClass: 'bg-[#FEFCE8] border-[#FDE047]' },
  { key: 'sick_leave', label: 'ลาป่วย', swatchClass: 'bg-[#FCE7F3] border-[#F472B6]' },
  { key: 'personal_leave', label: 'ลากิจ / อื่น ๆ', swatchClass: 'bg-[#F3E8FF] border-[#C084FC]' },
  { key: 'absent', label: 'ขาดฝึกงาน', swatchClass: 'bg-[#FEE2E2] border-[#F87171]' },
  { key: 'holiday', label: 'วันหยุดจริง', swatchClass: 'bg-[#E2E8F0] border-[#94A3B8]' },
  { key: 'future_workday', label: 'วันทำงานในอนาคต', swatchClass: 'bg-white border-[#CBD5E1]' },
  { key: 'out_of_round', label: 'นอกช่วงฝึกงาน', swatchClass: 'bg-[#F8FAFC] border-[#E2E8F0]' },
];

export function resolveCalendarDayInfo(params: {
  isoDate: string;
  todayIso: string;
  dayOfWeek?: number;
  match?: MentorMatch;
  attendanceList: AttendanceRecord[];
  leaveList: LeaveRequest[];
  specialDays?: CompanySpecialDay[];
  roundStart?: string;
  roundEnd?: string;
}): CalendarDayInfo {
  const {
    isoDate,
    todayIso,
    match,
    attendanceList,
    leaveList,
    specialDays = [],
    roundStart,
    roundEnd,
  } = params;

  const att = attendanceList.find((a) => a.workDate === isoDate);
  const matchingLeaves = leaveList.filter(
    (l) => !l.isCancelled && l.mentorStatus !== 'rejected' && l.startDate <= isoDate && l.endDate >= isoDate
  );
  const approvedLeave = matchingLeaves.find((l) => l.mentorStatus === 'approved');
  const pendingLeave = matchingLeaves.find(
    (l) => l.mentorStatus === 'submitted' || l.mentorStatus === 'revision_requested'
  );

  const sched = resolveDayScheduleType(isoDate, match, specialDays);
  const badges: string[] = [];

  // Out of internship round / before match start
  const effectiveStart = roundStart || match?.startedAt?.slice(0, 10) || '';
  const isOutOfRound = Boolean(
    (roundStart && isoDate < roundStart) ||
      (roundEnd && isoDate > roundEnd) ||
      (!att && !approvedLeave && !pendingLeave && !match)
  );

  // Build secondary tags for multi-status days (e.g., late + offsite, half-day leave + working)
  if (approvedLeave) {
    badges.push(
      approvedLeave.durationType !== 'full_day'
        ? approvedLeave.durationType === 'half_day_morning'
          ? 'ลาครึ่งเช้า'
          : 'ลาครึ่งบ่าย'
        : approvedLeave.leaveType === 'sick'
        ? 'ลาป่วย'
        : approvedLeave.leaveType === 'other'
        ? 'ลาอื่น ๆ'
        : 'ลากิจ'
    );
  } else if (pendingLeave) {
    badges.push('รออนุมัติลา');
  }
  if (att?.isOffsite || att?.isCheckoutOffsite) badges.push('นอกสถานที่');
  if (att?.status === 'late') badges.push('มาสาย');

  // 1. Attendance record takes priority when student actually clocked in
  if (att) {
    const bd = computeAttendanceBreakdownLocal(att);
    const isPendingApproval =
      att.approvalStatus === 'pending' ||
      att.approvalStatus === 'revision_requested' ||
      att.checkoutApprovalStatus === 'pending' ||
      att.checkoutApprovalStatus === 'revision_requested';
    const isRejected =
      att.approvalStatus === 'rejected' || att.checkoutApprovalStatus === 'rejected';

    if (isRejected) {
      return {
        status: 'absent',
        label: 'ไม่อนุมัติลงเวลา',
        badges,
        cellClass: 'bg-[#FEE2E2] border-[#F87171]',
        textClass: 'text-[#B91C1C]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    if (isPendingApproval) {
      return {
        status: 'pending_attendance',
        label: att.checkOutAt ? `รออนุมัติ (${formatMinutesThai(bd.netMinutes)})` : 'รออนุมัติเข้างาน',
        badges,
        cellClass: 'bg-[#FEFCE8] border-[#FDE047]',
        textClass: 'text-[#A16207]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    if (att.checkInAt && !att.checkOutAt) {
      return {
        status: isoDate === todayIso ? 'working' : 'incomplete',
        label: isoDate === todayIso ? 'กำลังฝึกงาน' : 'ลืมลงเวลาออก',
        badges,
        cellClass: isoDate === todayIso ? 'bg-[#DBEAFE] border-[#60A5FA]' : 'bg-[#FFEDD5] border-[#FB923C]',
        textClass: isoDate === todayIso ? 'text-[#1D4ED8]' : 'text-[#C2410C]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    // Completed checkout: NEVER mark 0 min or incomplete hours as "completed"!
    const requiredMin =
      approvedLeave && approvedLeave.durationType !== 'full_day'
        ? Math.round(bd.scheduledMinutes / 2)
        : bd.scheduledMinutes;

    if (bd.netMinutes <= 0 || bd.netMinutes < requiredMin) {
      return {
        status: att.isOffsite ? 'offsite' : att.status === 'late' ? 'late' : 'incomplete',
        label: `ไม่ครบ ${formatMinutesThai(bd.netMinutes)}`,
        badges,
        cellClass: att.isOffsite ? 'bg-[#E0E7FF] border-[#818CF8]' : 'bg-[#FFEDD5] border-[#FB923C]',
        textClass: att.isOffsite ? 'text-[#3730A3]' : 'text-[#C2410C]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    if (att.status === 'late') {
      return {
        status: 'late',
        label: `สาย • ${formatMinutesThai(bd.netMinutes)}`,
        badges,
        cellClass: 'bg-[#FEF9C3] border-[#FACC15]',
        textClass: 'text-[#A16207]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    if (att.isOffsite) {
      return {
        status: 'offsite',
        label: `นอกที่ • ${formatMinutesThai(bd.netMinutes)}`,
        badges,
        cellClass: 'bg-[#E0E7FF] border-[#818CF8]',
        textClass: 'text-[#3730A3]',
        att,
        leave: approvedLeave ?? pendingLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }

    return {
      status: 'completed',
      label: formatMinutesThai(bd.netMinutes),
      badges,
      cellClass: 'bg-[#DCFCE7] border-[#4ADE80]',
      textClass: 'text-[#15803D]',
      att,
      leave: approvedLeave ?? pendingLeave,
      specialDay: sched.specialDay,
      isHoliday: sched.isHoliday,
    };
  }

  // 2. Approved leave (no attendance record)
  if (approvedLeave) {
    if (approvedLeave.cancelRequestStatus === 'pending') {
      badges.push('รอยกเลิกใบลา');
    }
    if (approvedLeave.durationType !== 'full_day') {
      return {
        status: 'incomplete',
        label:
          approvedLeave.cancelRequestStatus === 'pending'
            ? 'รอยกเลิก (ครึ่งวัน)'
            : approvedLeave.durationType === 'half_day_morning'
            ? 'ลาครึ่งเช้า'
            : 'ลาครึ่งบ่าย',
        badges,
        cellClass:
          approvedLeave.cancelRequestStatus === 'pending'
            ? 'bg-[#FEFCE8] border-[#FDE047]'
            : 'bg-[#FFEDD5] border-[#FB923C]',
        textClass:
          approvedLeave.cancelRequestStatus === 'pending' ? 'text-[#A16207]' : 'text-[#C2410C]',
        leave: approvedLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }
    if (approvedLeave.cancelRequestStatus === 'pending') {
      return {
        status: 'pending_attendance',
        label: 'รอยกเลิกใบลา',
        badges,
        cellClass: 'bg-[#FEFCE8] border-[#FDE047]',
        textClass: 'text-[#A16207]',
        leave: approvedLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }
    if (approvedLeave.leaveType === 'sick') {
      return {
        status: 'sick_leave',
        label: 'ลาป่วย',
        badges,
        cellClass: 'bg-[#FCE7F3] border-[#F472B6]',
        textClass: 'text-[#9D174D]',
        leave: approvedLeave,
        specialDay: sched.specialDay,
        isHoliday: sched.isHoliday,
      };
    }
    return {
      status: 'personal_leave',
      label: approvedLeave.leaveType === 'other' ? 'ลาอื่น ๆ' : 'ลากิจ',
      badges,
      cellClass: 'bg-[#F3E8FF] border-[#C084FC]',
      textClass: 'text-[#6B21A8]',
      leave: approvedLeave,
      specialDay: sched.specialDay,
      isHoliday: sched.isHoliday,
    };
  }

  // 3. Pending leave
  if (pendingLeave) {
    const isPendingCancel = pendingLeave.cancelRequestStatus === 'pending';
    return {
      status: 'pending_attendance',
      label: isPendingCancel
        ? 'รอยกเลิกใบลา'
        : pendingLeave.mentorStatus === 'revision_requested'
        ? 'รอข้อมูลใบลา'
        : 'ลารออนุมัติ',
      badges,
      cellClass: 'bg-[#FEFCE8] border-[#FDE047]',
      textClass: 'text-[#A16207]',
      leave: pendingLeave,
      specialDay: sched.specialDay,
      isHoliday: sched.isHoliday,
    };
  }

  // 4. Actual holiday (from JS Date.getDay() 0=Sun..6=Sat + special holiday overrides)
  if (sched.isHoliday) {
    return {
      status: 'holiday',
      label: sched.specialDay?.title || 'วันหยุด',
      badges: [],
      cellClass: 'bg-[#E2E8F0] border-[#94A3B8]',
      textClass: 'text-[#475569]',
      specialDay: sched.specialDay,
      isHoliday: true,
    };
  }

  // 5. Out of internship range
  if (isOutOfRound) {
    return {
      status: 'out_of_round',
      label: '',
      badges: [],
      cellClass: 'bg-[#F8FAFC] border-[#E2E8F0]',
      textClass: 'text-[#94A3B8]',
      specialDay: sched.specialDay,
      isHoliday: false,
    };
  }

  // 6. Future or today working day (NEVER mark as holiday or absent!)
  if (isoDate >= todayIso) {
    return {
      status: 'future_workday',
      label: isoDate === todayIso ? 'วันนี้' : sched.specialDay?.title || '',
      badges: [],
      cellClass: 'bg-white border-[#CBD5E1]',
      textClass: isoDate === todayIso ? 'text-[#2563EB]' : 'text-[#64748B]',
      specialDay: sched.specialDay,
      isHoliday: false,
    };
  }

  // 7. Past working day inside round without attendance or leave (only after match start)
  if (effectiveStart && isoDate < effectiveStart) {
    return {
      status: 'out_of_round',
      label: '',
      badges: [],
      cellClass: 'bg-[#F8FAFC] border-[#E2E8F0]',
      textClass: 'text-[#94A3B8]',
      specialDay: sched.specialDay,
      isHoliday: false,
    };
  }

  return {
    status: 'absent',
    label: 'ขาดฝึกงาน',
    badges: [],
    cellClass: 'bg-[#FEE2E2] border-[#F87171]',
    textClass: 'text-[#B91C1C]',
    specialDay: sched.specialDay,
    isHoliday: false,
  };
}

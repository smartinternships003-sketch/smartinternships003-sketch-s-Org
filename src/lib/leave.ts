import type { AttendanceRecord, LeaveRequest, LeaveType, MentorMatch } from '../types';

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
  submitted: { label: 'รออนุมัติ', tone: 'amber' },
  approved: { label: 'อนุมัติแล้ว', tone: 'green' },
  rejected: { label: 'ไม่อนุมัติ', tone: 'red' },
  revision_requested: { label: 'รอข้อมูลเพิ่มเติม', tone: 'pink' },
  draft: { label: 'ฉบับร่าง', tone: 'gray' },
  cancelled: { label: 'ยกเลิกแล้ว', tone: 'gray' },
};

export function getScheduledDailyHours(match?: MentorMatch): number {
  if (!match?.workStartTime || !match?.workEndTime) return 8;
  const [sh, sm] = match.workStartTime.split(':').map(Number);
  const [eh, em] = match.workEndTime.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 8;
  let totalMin = eh * 60 + em - (sh * 60 + sm);
  if (totalMin <= 0) totalMin += 1440; // overnight shift
  const netMin = Math.max(60, totalMin - (match.breakMinutes ?? 60));
  return Math.round((netMin / 60) * 100) / 100;
}

export function computeLeaveDuration(
  startDate: string,
  endDate: string,
  durationType: LeaveRequest['durationType'],
  match?: MentorMatch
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

  const holidays = match?.holidayDays ?? [0, 6];
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = effectiveEnd.split('-').map(Number);
  const cursor = new Date(sy, sm - 1, sd, 12, 0, 0);
  const end = new Date(ey, em - 1, ed, 12, 0, 0);

  let workingDays = 0;
  let guard = 0;
  while (cursor <= end && guard < 366) {
    if (!holidays.includes(cursor.getDay())) {
      workingDays += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }

  if (workingDays === 0) {
    // Allow leave on a weekend/holiday date only if the user explicitly picks it; count as 1 day fallback with warning handled by UI
    const calendarDays = Math.max(1, Math.round((end.getTime() - new Date(sy, sm - 1, sd, 12, 0, 0).getTime()) / 86400000) + 1);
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
  | 'half_leave'
  | 'sick_leave'
  | 'personal_leave'
  | 'absent'
  | 'holiday'
  | 'pending_leave'
  | 'future_or_empty';

export interface CalendarDayInfo {
  status: CalendarDayStatus;
  label: string;
  cellClass: string;
  textClass: string;
  att?: AttendanceRecord;
  leave?: LeaveRequest;
}

export const CALENDAR_LEGEND: Array<{ key: CalendarDayStatus; label: string; swatchClass: string }> = [
  { key: 'completed', label: 'เข้าฝึกงานครบ', swatchClass: 'bg-[#DCFCE7] border-[#4ADE80]' },
  { key: 'working', label: 'กำลังฝึกงาน', swatchClass: 'bg-[#DBEAFE] border-[#60A5FA]' },
  { key: 'late', label: 'มาสาย', swatchClass: 'bg-[#FEF9C3] border-[#FACC15]' },
  { key: 'half_leave', label: 'ลาครึ่งวัน', swatchClass: 'bg-[#FFEDD5] border-[#FB923C]' },
  { key: 'sick_leave', label: 'ลาป่วย', swatchClass: 'bg-[#FCE7F3] border-[#F472B6]' },
  { key: 'personal_leave', label: 'ลากิจ / อื่น ๆ', swatchClass: 'bg-[#F3E8FF] border-[#C084FC]' },
  { key: 'absent', label: 'ขาดฝึกงาน', swatchClass: 'bg-[#FEE2E2] border-[#F87171]' },
  { key: 'holiday', label: 'วันหยุด', swatchClass: 'bg-[#F1F5F9] border-[#CBD5E1]' },
  { key: 'pending_leave', label: 'ใบลารออนุมัติ', swatchClass: 'bg-[#FFFBEB] border-[#FDE68A]' },
];

export function resolveCalendarDayInfo(params: {
  isoDate: string;
  todayIso: string;
  dayOfWeek: number;
  match?: MentorMatch;
  attendanceList: AttendanceRecord[];
  leaveList: LeaveRequest[];
  roundStart?: string;
  roundEnd?: string;
}): CalendarDayInfo {
  const { isoDate, todayIso, dayOfWeek, match, attendanceList, leaveList, roundStart, roundEnd } = params;
  const att = attendanceList.find((a) => a.workDate === isoDate);
  const matchingLeaves = leaveList.filter(
    (l) => !l.isCancelled && l.mentorStatus !== 'rejected' && l.startDate <= isoDate && l.endDate >= isoDate
  );
  const approvedLeave = matchingLeaves.find((l) => l.mentorStatus === 'approved');
  const pendingLeave = matchingLeaves.find(
    (l) => l.mentorStatus === 'submitted' || l.mentorStatus === 'revision_requested'
  );
  const holidays = match?.holidayDays ?? [0, 6];
  const isHoliday = holidays.includes(dayOfWeek);

  // 1. Approved leave takes precedence over absent
  if (approvedLeave) {
    if (approvedLeave.durationType !== 'full_day') {
      return {
        status: 'half_leave',
        label: approvedLeave.durationType === 'half_day_morning' ? 'ลาครึ่งเช้า' : 'ลาครึ่งบ่าย',
        cellClass: 'bg-[#FFEDD5] border-[#FB923C]',
        textClass: 'text-[#C2410C]',
        att,
        leave: approvedLeave,
      };
    }
    if (approvedLeave.leaveType === 'sick') {
      return {
        status: 'sick_leave',
        label: 'ลาป่วย',
        cellClass: 'bg-[#FCE7F3] border-[#F472B6]',
        textClass: 'text-[#9D174D]',
        att,
        leave: approvedLeave,
      };
    }
    return {
      status: 'personal_leave',
      label: approvedLeave.leaveType === 'other' ? 'ลาอื่น ๆ' : 'ลากิจ',
      cellClass: 'bg-[#F3E8FF] border-[#C084FC]',
      textClass: 'text-[#6B21A8]',
      att,
      leave: approvedLeave,
    };
  }

  // 2. Actual attendance records
  if (att) {
    if (att.status === 'late') {
      return {
        status: 'late',
        label: `สาย ${att.netHours > 0 ? `(${att.netHours} ชม.)` : ''}`.trim(),
        cellClass: 'bg-[#FEF9C3] border-[#FACC15]',
        textClass: 'text-[#A16207]',
        att,
        leave: pendingLeave,
      };
    }
    if (att.status === 'absent') {
      return {
        status: 'absent',
        label: 'ขาดฝึกงาน',
        cellClass: 'bg-[#FEE2E2] border-[#F87171]',
        textClass: 'text-[#B91C1C]',
        att,
        leave: pendingLeave,
      };
    }
    if (att.checkInAt && !att.checkOutAt && isoDate === todayIso) {
      return {
        status: 'working',
        label: 'กำลังฝึกงาน',
        cellClass: 'bg-[#DBEAFE] border-[#60A5FA]',
        textClass: 'text-[#1D4ED8]',
        att,
        leave: pendingLeave,
      };
    }
    if (att.checkOutAt || att.netHours > 0) {
      return {
        status: 'completed',
        label: `${att.netHours} ชม.`,
        cellClass: 'bg-[#DCFCE7] border-[#4ADE80]',
        textClass: 'text-[#15803D]',
        att,
        leave: pendingLeave,
      };
    }
    return {
      status: 'working',
      label: 'กำลังฝึกงาน',
      cellClass: 'bg-[#DBEAFE] border-[#60A5FA]',
      textClass: 'text-[#1D4ED8]',
      att,
      leave: pendingLeave,
    };
  }

  // 3. Pending leave
  if (pendingLeave) {
    return {
      status: 'pending_leave',
      label: pendingLeave.mentorStatus === 'revision_requested' ? 'รอข้อมูลเพิ่ม' : 'ลารออนุมัติ',
      cellClass: 'bg-[#FFFBEB] border-[#FDE68A]',
      textClass: 'text-[#B45309]',
      leave: pendingLeave,
    };
  }

  // 4. Holiday
  if (isHoliday) {
    return {
      status: 'holiday',
      label: 'วันหยุด',
      cellClass: 'bg-[#F1F5F9] border-[#CBD5E1]',
      textClass: 'text-[#64748B]',
    };
  }

  // 5. Never mark future dates or days outside an active round as absent!
  if (isoDate >= todayIso || !match) {
    return {
      status: 'future_or_empty',
      label: '',
      cellClass: 'bg-white border-[#E6EAF2]',
      textClass: 'text-[#94A3B8]',
    };
  }
  const effectiveStart = match.startedAt?.slice(0, 10) || roundStart || '';
  if ((effectiveStart && isoDate < effectiveStart) || (roundStart && isoDate < roundStart) || (roundEnd && isoDate > roundEnd)) {
    return {
      status: 'future_or_empty',
      label: '',
      cellClass: 'bg-white border-[#E6EAF2]',
      textClass: 'text-[#94A3B8]',
    };
  }

  return {
    status: 'absent',
    label: 'ขาดฝึกงาน',
    cellClass: 'bg-[#FEE2E2] border-[#F87171]',
    textClass: 'text-[#B91C1C]',
  };
}

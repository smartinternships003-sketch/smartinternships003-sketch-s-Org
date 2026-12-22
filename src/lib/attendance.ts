import type { AttendanceRecord, CompanySpecialDay, MentorMatch, WorkMode } from '../types';

export const DEFAULT_WORK_START = '08:30';
export const DEFAULT_WORK_END = '16:30';
export const DEFAULT_BREAK_START = '12:00';
export const DEFAULT_BREAK_END = '13:00';
export const DEFAULT_BREAK_MINUTES = 60;
export const DEFAULT_HOLIDAY_DAYS = [0, 6]; // 0 = อาทิตย์, 6 = เสาร์ (matches JS Date.getDay() & PostgreSQL DOW)

export const WORK_MODE_OPTIONS: Array<{ value: WorkMode; label: string; short: string; requiresReason: boolean }> = [
  { value: 'onsite', label: 'ปฏิบัติงานภายในสถานประกอบการ', short: 'ในสถานประกอบการ', requiresReason: false },
  { value: 'offsite', label: 'ปฏิบัติงานนอกสถานที่', short: 'นอกสถานที่', requiresReason: true },
  { value: 'upcountry', label: 'ออกงานต่างจังหวัด', short: 'ต่างจังหวัด', requiresReason: true },
  { value: 'wfh', label: 'ทำงานที่บ้าน (Work From Home)', short: 'WFH', requiresReason: true },
  { value: 'other_branch', label: 'ปฏิบัติงานที่สาขาอื่น', short: 'สาขาอื่น', requiresReason: true },
  { value: 'training', label: 'เข้าร่วมกิจกรรมหรืออบรม', short: 'กิจกรรม/อบรม', requiresReason: true },
  { value: 'assigned_task', label: 'ปฏิบัติงานตามที่ได้รับมอบหมาย', short: 'ตามมอบหมาย', requiresReason: false },
  { value: 'other', label: 'อื่น ๆ (ระบุรายละเอียด)', short: 'อื่น ๆ', requiresReason: true },
];

export const WORK_MODE_MAP: Record<WorkMode, { label: string; short: string; requiresReason: boolean }> =
  WORK_MODE_OPTIONS.reduce(
    (acc, item) => {
      acc[item.value] = { label: item.label, short: item.short, requiresReason: item.requiresReason };
      return acc;
    },
    {} as Record<WorkMode, { label: string; short: string; requiresReason: boolean }>
  );

export const THAI_PROVINCES = [
  'กรุงเทพมหานคร', 'กระบี่', 'กาญจนบุรี', 'กาฬสินธุ์', 'กำแพงเพชร', 'ขอนแก่น', 'จันทบุรี', 'ฉะเชิงเทรา',
  'ชลบุรี', 'ชัยนาท', 'ชัยภูมิ', 'ชุมพร', 'เชียงราย', 'เชียงใหม่', 'ตรัง', 'ตราด', 'ตาก', 'นครนายก',
  'นครปฐม', 'นครพนม', 'นครราชสีมา', 'นครศรีธรรมราช', 'นครสวรรค์', 'นนทบุรี', 'นราธิวาส', 'น่าน',
  'บึงกาฬ', 'บุรีรัมย์', 'ปทุมธานี', 'ประจวบคีรีขันธ์', 'ปราจีนบุรี', 'ปัตตานี', 'พระนครศรีอยุธยา',
  'พะเยา', 'พังงา', 'พัทลุง', 'พิจิตร', 'พิษณุโลก', 'เพชรบุรี', 'เพชรบูรณ์', 'แพร่', 'ภูเก็ต',
  'มหาสารคาม', 'มุกดาหาร', 'แม่ฮ่องสอน', 'ยโสธร', 'ยะลา', 'ร้อยเอ็ด', 'ระนอง', 'ระยอง', 'ราชบุรี',
  'ลพบุรี', 'ลำปาง', 'ลำพูน', 'เลย', 'ศรีสะเกษ', 'สกลนคร', 'สงขลา', 'สตูล', 'สมุทรปราการ',
  'สมุทรสงคราม', 'สมุทรสาคร', 'สระแก้ว', 'สระบุรี', 'สิงห์บุรี', 'สุโขทัย', 'สุพรรณบุรี', 'สุราษฎร์ธานี',
  'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อ่างทอง', 'อำนาจเจริญ', 'อุดรธานี', 'อุตรดิตถ์', 'อุทัยธานี',
  'อุบลราชธานี',
];

export function formatMinutesThai(totalMinutes?: number | null): string {
  const safe = Math.max(0, Math.round(totalMinutes ?? 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h} ชม. ${m} นาที`;
}

export function formatDistanceSmart(meters?: number | null): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} กม.`;
  return `${Math.round(meters)} ม.`;
}

function parseTimeToMin(hhmm?: string | null, fallback = '08:30'): number {
  const raw = (hhmm || fallback).slice(0, 5);
  const [h, m] = raw.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

/**
 * Mirrors server-side calculate_attendance_breakdown() in Asia/Bangkok.
 * Only deducts break minutes that actually overlap the scheduled break window!
 * Example: 20:42 -> 21:03 = 21 actual mins, 0 break overlap -> 21 net mins ("0 ชม. 21 นาที").
 */
export function computeAttendanceBreakdownLocal(record: AttendanceRecord): {
  actualMinutes: number;
  breakAppliedMinutes: number;
  netMinutes: number;
  scheduledMinutes: number;
  overtimeMinutes: number;
  approvedMinutes: number;
  pendingMinutes: number;
} {
  const schedStart = parseTimeToMin(record.scheduledStartTime, DEFAULT_WORK_START);
  const schedEnd = parseTimeToMin(record.scheduledEndTime, DEFAULT_WORK_END);
  const maxBreak = Math.max(0, record.breakMinutes ?? DEFAULT_BREAK_MINUTES);
  let schedRaw = schedEnd - schedStart;
  if (schedRaw <= 0) schedRaw += 1440;
  const fallbackSchedNet = Math.max(60, schedRaw - maxBreak);

  const scheduledMinutes =
    typeof record.scheduledMinutes === 'number' && record.scheduledMinutes > 0
      ? record.scheduledMinutes
      : fallbackSchedNet;

  if (!record.checkInAt || !record.checkOutAt) {
    return {
      actualMinutes: 0,
      breakAppliedMinutes: 0,
      netMinutes: 0,
      scheduledMinutes,
      overtimeMinutes: 0,
      approvedMinutes: 0,
      pendingMinutes: 0,
    };
  }

  const inMs = new Date(record.checkInAt).getTime();
  const outMs = new Date(record.checkOutAt).getTime();
  if (Number.isNaN(inMs) || Number.isNaN(outMs) || outMs <= inMs) {
    return {
      actualMinutes: 0,
      breakAppliedMinutes: 0,
      netMinutes: 0,
      scheduledMinutes,
      overtimeMinutes: 0,
      approvedMinutes: 0,
      pendingMinutes: 0,
    };
  }

  const actualMinutes = Math.max(0, Math.round((outMs - inMs) / 60000));
  const brkStartMin = parseTimeToMin(record.breakStartTime, DEFAULT_BREAK_START);
  const brkEndMin = parseTimeToMin(record.breakEndTime, DEFAULT_BREAK_END);

  let breakAppliedMinutes = 0;
  if (maxBreak > 0 && actualMinutes > 0) {
    // Convert UTC instants to Asia/Bangkok (+07:00) minute epoch
    const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
    const inBkk = inMs + BKK_OFFSET_MS;
    const outBkk = outMs + BKK_OFFSET_MS;
    const dayStart = Math.floor(inBkk / 86400000) - 1;
    const dayEnd = Math.floor(outBkk / 86400000);
    let overlapMs = 0;
    for (let d = dayStart; d <= dayEnd; d++) {
      const bStart = d * 86400000 + brkStartMin * 60000;
      const bEnd =
        brkEndMin > brkStartMin
          ? d * 86400000 + brkEndMin * 60000
          : (d + 1) * 86400000 + brkEndMin * 60000;
      const lo = Math.max(inBkk, bStart);
      const hi = Math.min(outBkk, bEnd);
      if (hi > lo) overlapMs += hi - lo;
    }
    breakAppliedMinutes = Math.min(maxBreak, Math.round(overlapMs / 60000));
    if (breakAppliedMinutes >= actualMinutes) breakAppliedMinutes = 0;
  }

  const netMinutes = Math.max(0, actualMinutes - breakAppliedMinutes);
  const overtimeMinutes = Math.max(0, netMinutes - scheduledMinutes);

  const isRejected =
    record.approvalStatus === 'rejected' || record.checkoutApprovalStatus === 'rejected';
  const isPending =
    record.approvalStatus === 'pending' ||
    record.approvalStatus === 'revision_requested' ||
    record.checkoutApprovalStatus === 'pending' ||
    record.checkoutApprovalStatus === 'revision_requested';

  const approvedMinutes = isRejected || isPending ? 0 : netMinutes;
  const pendingMinutes = !isRejected && isPending ? netMinutes : 0;

  return {
    actualMinutes,
    breakAppliedMinutes,
    netMinutes,
    scheduledMinutes,
    overtimeMinutes,
    approvedMinutes,
    pendingMinutes,
  };
}

/**
 * Returns JS Date.getDay() for YYYY-MM-DD anchored safely at local noon (0=Sun..6=Sat).
 */
export function getIsoDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(y, m - 1, d, 12, 0, 0).getDay();
}

/**
 * Detects if a match likely has an inverted holiday array [1,2,3,4,5] saved by legacy UI confusion
 * (Mon-Fri marked as holidays while Sat-Sun are working days). Never silently overwrites!
 */
export function isHolidayDaysLikelyInverted(match?: MentorMatch): boolean {
  if (!match) return false;
  const sorted = [...new Set(match.holidayDays)].sort((a, b) => a - b);
  return (
    !match.isScheduleConfigured &&
    sorted.length === 5 &&
    sorted[0] === 1 &&
    sorted[1] === 2 &&
    sorted[2] === 3 &&
    sorted[3] === 4 &&
    sorted[4] === 5
  );
}

/**
 * Strict working-day vs holiday resolution respecting:
 * 1. Special day overrides (match-specific > branch-specific)
 * 2. Mentor's configured holidayDays (fallback [0, 6] = Sun, Sat)
 */
export function resolveDayScheduleType(
  isoDate: string,
  match?: MentorMatch,
  specialDays: CompanySpecialDay[] = []
): { isHoliday: boolean; isWorkingDay: boolean; specialDay?: CompanySpecialDay } {
  const matchOverride = match
    ? specialDays.find((s) => s.dayDate === isoDate && s.mentorMatchId === match.id)
    : undefined;
  const branchOverride = match
    ? specialDays.find(
        (s) => s.dayDate === isoDate && !s.mentorMatchId && s.companyBranchId === match.companyBranchId
      )
    : undefined;
  const specialDay = matchOverride ?? branchOverride;
  if (specialDay) {
    return {
      isHoliday: specialDay.dayType === 'holiday',
      isWorkingDay: specialDay.dayType === 'working',
      specialDay,
    };
  }
  const dow = getIsoDayOfWeek(isoDate);
  const holidays =
    match && Array.isArray(match.holidayDays) && match.holidayDays.length >= 0
      ? match.holidayDays
      : DEFAULT_HOLIDAY_DAYS;
  // When match has NO configured schedule and holidayDays is empty, default to Sat/Sun off
  const effectiveHolidays =
    match && !match.isScheduleConfigured && holidays.length === 0 ? DEFAULT_HOLIDAY_DAYS : holidays;
  const isHoliday = effectiveHolidays.includes(dow);
  return { isHoliday, isWorkingDay: !isHoliday };
}

/**
 * Calculates weekly approved & pending minutes for the Mon-Sun week containing todayIso.
 */
export function getWeekBoundsIso(anchorIso: string): { startIso: string; endIso: string } {
  const [y, m, d] = anchorIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(dt);
  monday.setDate(dt.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmt = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return { startIso: fmt(monday), endIso: fmt(sunday) };
}

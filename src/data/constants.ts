import type { DepartmentName, StudyLevel, UserRole, AccountStatus } from '../types';
import { isValidUuid } from '../lib/uuid';

export const COLLEGE_NAME_TH = 'วิทยาลัยพณิชยการอินทราชัย';
export const COLLEGE_NAME_EN = 'Intarachai Commercial College';

export const DEPARTMENTS: DepartmentName[] = [
  'เทคโนโลยีธุรกิจดิจิทัล',
  'บัญชี',
  'เทคโนโลยีสารสนเทศ',
  'ธุรกิจค้าปลีก',
  'การตลาด',
  'โลจิสติกส์และซัพพลายเชน',
  'การท่องเที่ยว',
];

export const STUDY_LEVELS: StudyLevel[] = ['ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2'];

export const DAY_LABELS_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

export const ROLE_LABELS: Record<UserRole, string> = {
  student: 'นักศึกษา',
  mentor: 'พี่เลี้ยงสถานประกอบการ',
  teacher: 'ครูนิเทศ',
  admin: 'ผู้ดูแลระบบ',
};

export const ROLE_SHORT_LABELS: Record<UserRole, string> = {
  student: 'นักศึกษา',
  mentor: 'พี่เลี้ยง',
  teacher: 'ครูนิเทศ',
  admin: 'แอดมิน',
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  incomplete: 'ข้อมูลยังไม่ครบ',
  pending_approval: 'รอแอดมินอนุมัติ',
  approved: 'อนุมัติแล้ว',
  revision_requested: 'ส่งกลับแก้ไข',
  suspended: 'ระงับบัญชี',
};

export const SHIFT_LABELS = {
  normal: 'เวลาปกติ',
  shift: 'กะทำงาน',
  overnight: 'กะข้ามวัน',
} as const;

export const PRIORITY_LABELS = {
  low: 'ต่ำ',
  medium: 'ปานกลาง',
  high: 'สูง',
  urgent: 'เร่งด่วน',
} as const;

export const REVIEW_STATUS_LABELS = {
  draft: 'ฉบับร่าง',
  submitted: 'รอตรวจสอบ',
  approved: 'อนุมัติแล้ว',
  revision_requested: 'ส่งกลับแก้ไข',
  rejected: 'ไม่อนุมัติ',
} as const;

export const ASSET_PATHS = {
  campusBanner: '/assets/aistudio/images_7f18600f.jpg',
  avatarStudent: '/src/assets/images/avatar_student_thai_1797838975449.jpg',
  avatarMentor: '/src/assets/images/avatar_mentor_thai_1797838979069.jpg',
  avatarTeacher: '/src/assets/images/avatar_teacher_thai_1797838978955.jpg',
} as const;

export function calculateProfileCompletion(profile: {
  role: UserRole;
  fullName?: string;
  phone?: string;
  email?: string;
  studentCode?: string;
  department?: string;
  studyLevel?: string;
  studyGroup?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  employeeCode?: string;
  academicPosition?: string;
  companyBranchId?: string;
  companyNameInput?: string;
  businessType?: string;
  companyAddressInput?: string;
  jobTitle?: string;
}): number {
  const checks: boolean[] = [
    Boolean(profile.fullName?.trim()),
    Boolean(profile.phone?.trim()),
    Boolean(profile.email?.trim()),
  ];

  if (profile.role === 'student') {
    checks.push(
      Boolean(profile.studentCode?.trim()),
      Boolean(profile.department?.trim()),
      Boolean(profile.studyLevel?.trim()),
      Boolean(profile.studyGroup?.trim()),
      Boolean(profile.emergencyContactName?.trim()),
      Boolean(profile.emergencyContactPhone?.trim())
    );
  } else if (profile.role === 'teacher') {
    checks.push(
      Boolean(profile.employeeCode?.trim()),
      Boolean(profile.department?.trim()),
      Boolean(profile.academicPosition?.trim())
    );
  } else if (profile.role === 'mentor') {
    const hasCompany = isValidUuid(profile.companyBranchId) || Boolean(profile.companyNameInput?.trim());
    checks.push(
      hasCompany,
      Boolean(profile.jobTitle?.trim()),
      Boolean(profile.businessType?.trim()),
      Boolean(profile.companyAddressInput?.trim())
    );
  } else {
    // Admin / Super Admin does NOT require companyBranchId, department, or roundId
    checks.push(Boolean(profile.employeeCode?.trim()));
  }

  const passed = checks.filter(Boolean).length;
  return Math.round((passed / checks.length) * 100);
}

export function calculateNetHours(
  checkInIso?: string,
  checkOutIso?: string,
  breakMinutes = 60
): number {
  if (!checkInIso || !checkOutIso) return 0;
  const start = new Date(checkInIso).getTime();
  const end = new Date(checkOutIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  let minutes = (end - start) / 60000;
  if (minutes < 0) minutes += 1440; // overnight shift
  minutes = Math.max(0, minutes - breakMinutes);
  return Number((minutes / 60).toFixed(2));
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function formatThaiDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatThaiTime(dateStr?: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

export function getGradeLabel(percentage: number): string {
  if (percentage >= 80) return 'ดีเยี่ยม (ผ่าน)';
  if (percentage >= 70) return 'ดี (ผ่าน)';
  if (percentage >= 60) return 'ปานกลาง (ผ่าน)';
  if (percentage >= 50) return 'พอใช้ (ผ่าน)';
  return 'ต้องปรับปรุง (ไม่ผ่านเกณฑ์)';
}

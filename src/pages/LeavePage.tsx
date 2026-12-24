import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  History,
  Info,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatThaiDate, formatThaiTime } from '../data/constants';
import {
  CALENDAR_LEGEND,
  LEAVE_DURATION_LABELS,
  LEAVE_STATUS_META,
  LEAVE_TYPE_META,
  computeLeaveDuration,
  getBangkokTodayIso,
  getScheduledDailyHours,
  getThaiMonthYearLabel,
  resolveCalendarDayInfo,
  type CalendarDayInfo,
} from '../lib/leave';
import { WORK_MODE_MAP, computeAttendanceBreakdownLocal, formatMinutesThai } from '../lib/attendance';
import { STORAGE_BUCKETS, supabase, validateUploadFile } from '../lib/supabase';
import { Modal, PageHeader, StatusText, UserAvatar } from '../components/ui/Common';
import type { LeaveCancellationRequest, LeaveRequest, LeaveType } from '../types';

const ALLOWED_LEAVE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const THAI_WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

function formatIsoThaiLong(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return dt.toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function getEffectiveLeaveStatus(lv: LeaveRequest): string {
  if (lv.isCancelled) return 'cancelled';
  if (lv.cancelRequestStatus === 'pending') return 'cancel_pending';
  return lv.mentorStatus;
}

function getCancelStatusMeta(status: LeaveCancellationRequest['status']): {
  label: string;
  tone: 'green' | 'amber' | 'red';
} {
  if (status === 'pending') return { label: 'รออนุมัติการยกเลิก', tone: 'amber' };
  if (status === 'approved') return { label: 'ยกเลิกใบลาแล้ว', tone: 'green' };
  return { label: 'ไม่อนุมัติคำขอยกเลิก', tone: 'red' };
}

function isImageFile(mime?: string | null, name?: string | null, path?: string | null): boolean {
  return (mime || '').startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(name || path || '');
}

function getLeaveDaysDisplay(lv: LeaveRequest, matchHours: number): { days: number; hours: number } {
  const days = typeof lv.leaveDays === 'number' && lv.leaveDays > 0 ? lv.leaveDays : lv.durationType === 'full_day' ? 1 : 0.5;
  const hours =
    typeof lv.leaveHours === 'number' && lv.leaveHours > 0
      ? lv.leaveHours
      : Math.round(days * matchHours * 100) / 100;
  return { days, hours };
}

function getHistoryEventLabel(eventType: string): string {
  switch (eventType) {
    case 'submitted':
      return 'ยื่นใบลา';
    case 'edited':
      return 'แก้ไขใบลาและส่งซ้ำ';
    case 'cancelled':
      return 'ยกเลิกใบลา';
    case 'cancel_requested':
      return 'ส่งคำขอยกเลิกใบลา';
    case 'cancel_approved':
      return 'พี่เลี้ยงอนุมัติการยกเลิกใบลา';
    case 'cancel_rejected':
      return 'พี่เลี้ยงไม่อนุมัติคำขอยกเลิกใบลา';
    case 'cancel_teacher_acknowledged':
      return 'ครูนิเทศรับทราบผลการยกเลิกใบลา';
    case 'mentor_approved':
      return 'พี่เลี้ยงอนุมัติใบลา';
    case 'mentor_rejected':
      return 'พี่เลี้ยงไม่อนุมัติใบลา';
    case 'mentor_revision_requested':
      return 'พี่เลี้ยงขอข้อมูลเพิ่มเติม';
    case 'teacher_acknowledged':
      return 'ครูนิเทศรับทราบใบลา';
    case 'message_added':
    case 'reply':
      return 'ส่งข้อความเพิ่มเติมในใบลา';
    default:
      return eventType;
  }
}

function getRoleLabelThai(role?: string): string {
  switch (role) {
    case 'student':
      return 'นักศึกษา';
    case 'mentor':
      return 'พี่เลี้ยง';
    case 'teacher':
      return 'ครูนิเทศ';
    case 'admin':
      return 'ผู้ดูแลระบบ';
    default:
      return role || 'ผู้ใช้งาน';
  }
}

type KpiModalKey =
  | null
  | 'all'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'revision_requested'
  | 'cancel_pending'
  | 'cancelled'
  | 'days'
  | 'hours'
  | 'teacher_ack'
  | 'cancel_teacher_ack';

const KPI_MODAL_TITLES: Record<Exclude<KpiModalKey, null>, { title: string; subtitle: string }> = {
  all: { title: 'รายการใบลาทั้งหมด', subtitle: 'แสดงใบลาทั้งหมดตามขอบเขตสิทธิ์ของคุณ (ไม่รวมที่ยกเลิกแล้ว)' },
  submitted: { title: 'รายการใบลารออนุมัติ', subtitle: 'เรียงตามเวลาที่ส่งคำขอ กดเลือกรายการเพื่อพิจารณาได้ทันที' },
  approved: { title: 'ใบลาที่อนุมัติแล้ว', subtitle: 'รายการที่พี่เลี้ยงอนุมัติแล้วและแสดงผลบนปฏิทินอัตโนมัติ' },
  rejected: { title: 'ใบลาที่ไม่อนุมัติ', subtitle: 'รายการที่ไม่ผ่านการพิจารณาพร้อมเหตุผลจากพี่เลี้ยง' },
  revision_requested: { title: 'ใบลารอข้อมูลเพิ่มเติม', subtitle: 'รายการที่พี่เลี้ยงขอรายละเอียดหรือหลักฐานเพิ่มเติม' },
  cancel_pending: { title: 'คำขอยกเลิกที่รออนุมัติ', subtitle: 'คำขอยกเลิกใบลาที่นักศึกษาส่งเข้ามาและรอพี่เลี้ยงพิจารณา' },
  cancelled: { title: 'ใบลาที่ยกเลิกแล้ว', subtitle: 'ประวัติใบลาที่ได้รับอนุมัติการยกเลิกแล้ว (ไม่นำมานับเป็นวันลาสะสม)' },
  days: { title: 'สรุปวันลาสะสม (เฉพาะที่อนุมัติแล้ว)', subtitle: 'ไม่นับใบลาที่รออนุมัติ ไม่อนุมัติ หรือยกเลิกแล้ว' },
  hours: { title: 'สรุปชั่วโมงลาสะสม (เฉพาะที่อนุมัติแล้ว)', subtitle: 'คำนวณตามตารางฝึกงานจริง และไม่นับเป็นชั่วโมงปฏิบัติงานจริง' },
  teacher_ack: { title: 'ใบลาที่รอครูนิเทศรับทราบ', subtitle: 'ใบลาที่พี่เลี้ยงอนุมัติแล้ว (ครูนิเทศกดรับทราบและแสดงความเห็นเท่านั้น)' },
  cancel_teacher_ack: { title: 'คำขอยกเลิกที่รอครูนิเทศรับทราบ', subtitle: 'ครูนิเทศสามารถดูรายละเอียด รับทราบ และแสดงความเห็นได้เท่านั้น' },
};

export function LeavePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    currentUser,
    activeRound,
    leaves,
    leaveCancellationRequests,
    leaveMessages,
    leaveHistory,
    attendance,
    specialDays,
    mentorMatches,
    teacherMatches,
    getProfileById,
    getBranchById,
    getActiveMentorMatch,
    getActiveTeacherMatch,
    submitLeaveRequest,
    updateOrCancelLeave,
    mentorReviewLeave,
    teacherAcknowledgeLeave,
    requestLeaveCancellation,
    mentorReviewLeaveCancellation,
    teacherAcknowledgeLeaveCancellation,
    addLeaveMessage,
    refreshAllData,
    toast,
  } = useApp();

  const todayIso = useMemo(() => getBangkokTodayIso(), []);
  const [initYear, initMonth] = useMemo(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return [y || new Date().getFullYear(), (m || 1) - 1];
  }, [todayIso]);

  const [calYear, setCalYear] = useState(initYear);
  const [calMonth, setCalMonth] = useState(initMonth);
  const [calendarStudentId, setCalendarStudentId] = useState<string>('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | LeaveType>('all');
  const [filterStatus, setFilterStatus] = useState<
    'all' | 'submitted' | 'approved' | 'rejected' | 'revision_requested' | 'cancel_pending' | 'cancel_rejected' | 'cancelled'
  >('all');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');

  // Create Leave Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [leaveType, setLeaveType] = useState<LeaveType>('sick');
  const [durationType, setDurationType] = useState<LeaveRequest['durationType']>('full_day');
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [reason, setReason] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreviewUrl, setEvidencePreviewUrl] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const createFileInputRef = useRef<HTMLInputElement>(null);

  // Day Detail Modal
  const [selectedDay, setSelectedDay] = useState<{ isoDate: string; info: CalendarDayInfo } | null>(null);

  // KPI / Pending Approval Queue Modal
  const [kpiModal, setKpiModal] = useState<KpiModalKey>(null);
  const [pendingSort, setPendingSort] = useState<'oldest' | 'newest'>('oldest');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notFoundLeaveNotice, setNotFoundLeaveNotice] = useState<string | null>(null);

  // Leave Detail Modal
  const [activeLeaveId, setActiveLeaveId] = useState<string | null>(null);
  const [signedEvidenceUrl, setSignedEvidenceUrl] = useState<string | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [signedMsgUrls, setSignedMsgUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);

  // Student Edit / Cancel Request in detail modal
  const [editMode, setEditMode] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editNote, setEditNote] = useState('');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelFile, setCancelFile] = useState<File | null>(null);
  const [cancelFilePreviewUrl, setCancelFilePreviewUrl] = useState<string | null>(null);
  const [cancelRequestError, setCancelRequestError] = useState<string | null>(null);
  const cancelFileRef = useRef<HTMLInputElement>(null);
  const cancelSectionRef = useRef<HTMLDivElement>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Cancellation evidence signed URLs & direct on-demand fallback fetch
  const [signedCancelEvidenceUrl, setSignedCancelEvidenceUrl] = useState<string | null>(null);
  const [signedCancelReviewUrl, setSignedCancelReviewUrl] = useState<string | null>(null);
  const [cancelEvidenceLoading, setCancelEvidenceLoading] = useState(false);
  const [cancelEvidenceError, setCancelEvidenceError] = useState<string | null>(null);
  const [directCancelRequests, setDirectCancelRequests] = useState<LeaveCancellationRequest[]>([]);
  const [directCancelLoading, setDirectCancelLoading] = useState(false);
  const [directCancelError, setDirectCancelError] = useState<string | null>(null);

  // Mentor review state (original leave)
  const [mentorNote, setMentorNote] = useState('');
  const [mentorFile, setMentorFile] = useState<File | null>(null);
  const [mentorReviewError, setMentorReviewError] = useState<string | null>(null);
  const mentorFileRef = useRef<HTMLInputElement>(null);

  // Mentor cancel review state
  const [cancelReviewNote, setCancelReviewNote] = useState('');
  const [cancelReviewFile, setCancelReviewFile] = useState<File | null>(null);
  const [cancelReviewError, setCancelReviewError] = useState<string | null>(null);
  const cancelReviewFileRef = useRef<HTMLInputElement>(null);

  // Teacher acknowledge state
  const [teacherComment, setTeacherComment] = useState('');
  const [teacherCancelComment, setTeacherCancelComment] = useState('');

  // Message reply state
  const [replyBody, setReplyBody] = useState('');
  const [replyFile, setReplyFile] = useState<File | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);
  const replyFileRef = useRef<HTMLInputElement>(null);

  const isAdmin = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);
  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isTeacher = currentUser?.role === 'teacher';

  // Cleanup preview URL on unmount / file change
  useEffect(() => {
    if (!evidenceFile || !evidenceFile.type.startsWith('image/')) {
      setEvidencePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(evidenceFile);
    setEvidencePreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [evidenceFile]);

  useEffect(() => {
    if (!cancelFile || !cancelFile.type.startsWith('image/')) {
      setCancelFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(cancelFile);
    setCancelFilePreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [cancelFile]);

  // Accepted student IDs for mentor & teacher
  const acceptedMentorStudentIds = useMemo(() => {
    if (!currentUser || !isMentor) return new Set<string>();
    return new Set(
      mentorMatches
        .filter((m) => m.mentorId === currentUser.id && m.status === 'accepted')
        .map((m) => m.studentId)
    );
  }, [currentUser, isMentor, mentorMatches]);

  const acceptedTeacherStudentIds = useMemo(() => {
    if (!currentUser || !isTeacher) return new Set<string>();
    return new Set(
      teacherMatches
        .filter((m) => m.teacherId === currentUser.id && m.status === 'accepted')
        .map((m) => m.studentId)
    );
  }, [currentUser, isTeacher, teacherMatches]);

  // Role-visible leaves
  const visibleLeaves = useMemo(() => {
    if (!currentUser) return [];
    const list = [...leaves].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (isAdmin) return list;
    if (isStudent) return list.filter((l) => l.studentId === currentUser.id);
    if (isMentor) {
      return list.filter((l) => acceptedMentorStudentIds.has(l.studentId));
    }
    if (isTeacher) {
      return list.filter((l) => acceptedTeacherStudentIds.has(l.studentId));
    }
    return [];
  }, [currentUser, leaves, isAdmin, isStudent, isMentor, isTeacher, acceptedMentorStudentIds, acceptedTeacherStudentIds]);

  // Role-visible cancellation requests
  const visibleCancelRequests = useMemo(() => {
    const allowedLeaveIds = new Set(visibleLeaves.map((l) => l.id));
    return leaveCancellationRequests
      .filter((c) => allowedLeaveIds.has(c.leaveId))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [leaveCancellationRequests, visibleLeaves]);

  // Open leave detail or queue modal when navigated via notification / dashboard (?leaveId=...&tab=cancel or ?view=...)
  useEffect(() => {
    const qId = searchParams.get('leaveId');
    const qView = searchParams.get('view');
    const qTab = searchParams.get('tab');
    if (qId) {
      const found = visibleLeaves.find((l) => l.id === qId);
      if (found) {
        setActiveLeaveId(qId);
        setNotFoundLeaveNotice(null);
        if (qTab === 'cancel') {
          window.setTimeout(() => {
            cancelSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 250);
        }
      } else if (leaves.length > 0) {
        setNotFoundLeaveNotice('ไม่พบใบลารายการที่ระบุ หรือคุณไม่มีสิทธิ์เข้าถึงใบลานี้');
      }
    } else {
      setNotFoundLeaveNotice(null);
    }
    if (qView === 'pending') {
      setKpiModal('submitted');
    } else if (qView === 'teacher_ack') {
      setKpiModal('teacher_ack');
    } else if (qView === 'cancel_pending') {
      setKpiModal('cancel_pending');
    } else if (qView === 'cancel_teacher_ack') {
      setKpiModal('cancel_teacher_ack');
    } else if (qView === 'cancelled') {
      setKpiModal('cancelled');
    }
  }, [searchParams, visibleLeaves, leaves.length]);

  // Student list for Calendar selector (for Mentor / Teacher / Admin)
  const calendarStudents = useMemo(() => {
    if (!currentUser) return [];
    if (isStudent) return [currentUser];
    const idSet = new Set<string>();
    if (isMentor) {
      mentorMatches
        .filter((m) => m.mentorId === currentUser.id && m.status === 'accepted')
        .forEach((m) => idSet.add(m.studentId));
    } else if (isTeacher) {
      teacherMatches
        .filter((m) => m.teacherId === currentUser.id && m.status === 'accepted')
        .forEach((m) => idSet.add(m.studentId));
    }
    visibleLeaves.forEach((l) => idSet.add(l.studentId));
    if (isAdmin) {
      attendance.forEach((a) => idSet.add(a.studentId));
    }
    return Array.from(idSet)
      .map((id) => getProfileById(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'th'));
  }, [currentUser, isStudent, isMentor, isTeacher, isAdmin, mentorMatches, teacherMatches, visibleLeaves, attendance, getProfileById]);

  const effectiveCalStudentId = useMemo(() => {
    if (isStudent && currentUser) return currentUser.id;
    if (calendarStudentId && calendarStudents.some((s) => s.id === calendarStudentId)) {
      return calendarStudentId;
    }
    return calendarStudents[0]?.id ?? '';
  }, [isStudent, currentUser, calendarStudentId, calendarStudents]);

  const activeCalMatch = useMemo(
    () => (effectiveCalStudentId ? getActiveMentorMatch(effectiveCalStudentId) : undefined),
    [effectiveCalStudentId, getActiveMentorMatch]
  );

  const studentOwnMatch = useMemo(
    () => (currentUser && isStudent ? getActiveMentorMatch(currentUser.id) : undefined),
    [currentUser, isStudent, getActiveMentorMatch]
  );

  const durationCalc = useMemo(
    () =>
      computeLeaveDuration(
        startDate,
        durationType === 'full_day' ? endDate : startDate,
        durationType,
        studentOwnMatch,
        specialDays
      ),
    [startDate, endDate, durationType, studentOwnMatch, specialDays]
  );

  // KPI metrics (excluding cancelled from active totals)
  const kpiStats = useMemo(() => {
    const activeOnly = visibleLeaves.filter((l) => !l.isCancelled);
    const pending = activeOnly.filter((l) => l.mentorStatus === 'submitted' && l.cancelRequestStatus !== 'pending').length;
    const cancelPending = activeOnly.filter((l) => l.cancelRequestStatus === 'pending').length;
    const cancelled = visibleLeaves.filter((l) => l.isCancelled).length;
    const approved = activeOnly.filter((l) => l.mentorStatus === 'approved').length;
    const rejected = activeOnly.filter((l) => l.mentorStatus === 'rejected').length;
    const revision = activeOnly.filter((l) => l.mentorStatus === 'revision_requested').length;
    const approvedLeaves = activeOnly.filter((l) => l.mentorStatus === 'approved');
    let totalDays = 0;
    let totalHours = 0;
    approvedLeaves.forEach((l) => {
      const m = getActiveMentorMatch(l.studentId);
      const d = getLeaveDaysDisplay(l, getScheduledDailyHours(m));
      totalDays += d.days;
      totalHours += d.hours;
    });
    const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
    const monthApprovedDays = approvedLeaves
      .filter((l) => l.startDate.startsWith(monthPrefix) || l.endDate.startsWith(monthPrefix))
      .reduce((acc, l) => acc + getLeaveDaysDisplay(l, getScheduledDailyHours(getActiveMentorMatch(l.studentId))).days, 0);

    const teacherPendingCancelAckLeaveIds = new Set(
      visibleCancelRequests.filter((c) => !c.teacherAcknowledged).map((c) => c.leaveId)
    );

    return {
      total: activeOnly.length,
      cancelled,
      cancelPending,
      pending,
      approved,
      rejected,
      revision,
      totalDays: Math.round(totalDays * 100) / 100,
      totalHours: Math.round(totalHours * 100) / 100,
      monthApprovedDays: Math.round(monthApprovedDays * 100) / 100,
      teacherPendingAck: activeOnly.filter((l) => l.mentorStatus === 'approved' && !l.teacherAcknowledged).length,
      teacherPendingCancelAck: teacherPendingCancelAckLeaveIds.size,
    };
  }, [visibleLeaves, visibleCancelRequests, getActiveMentorMatch, calYear, calMonth]);

  // Filtered leaves list
  const filteredLeaves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleLeaves.filter((l) => {
      const status = getEffectiveLeaveStatus(l);
      if (filterType !== 'all' && l.leaveType !== filterType) return false;
      if (filterStatus !== 'all') {
        if (filterStatus === 'cancel_rejected') {
          if (l.isCancelled || l.cancelRequestStatus !== 'rejected') return false;
        } else if (status !== filterStatus) {
          return false;
        }
      }
      if (filterFrom && l.endDate < filterFrom) return false;
      if (filterTo && l.startDate > filterTo) return false;
      if (q) {
        const st = getProfileById(l.studentId);
        const hay = `${st?.fullName ?? ''} ${st?.studyGroup ?? ''} ${l.reason ?? ''} ${l.contactInfo ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleLeaves, filterType, filterStatus, filterFrom, filterTo, searchQuery, getProfileById]);

  // Admin overview stats grouped by study group
  const groupStats = useMemo(() => {
    if (!isAdmin) return [];
    const map = new Map<string, { label: string; total: number; approved: number; days: number; hours: number }>();
    visibleLeaves
      .filter((l) => !l.isCancelled)
      .forEach((l) => {
        const st = getProfileById(l.studentId);
        const key = st?.studyGroup?.trim() || 'ไม่ระบุกลุ่มเรียน';
        const prev = map.get(key) ?? { label: key, total: 0, approved: 0, days: 0, hours: 0 };
        prev.total += 1;
        if (l.mentorStatus === 'approved') {
          prev.approved += 1;
          const d = getLeaveDaysDisplay(l, getScheduledDailyHours(getActiveMentorMatch(l.studentId)));
          prev.days = Math.round((prev.days + d.days) * 100) / 100;
          prev.hours = Math.round((prev.hours + d.hours) * 100) / 100;
        }
        map.set(key, prev);
      });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [isAdmin, visibleLeaves, getProfileById, getActiveMentorMatch]);

  // Active leave detail & signed URLs
  const activeLeave = useMemo(
    () => (activeLeaveId ? visibleLeaves.find((l) => l.id === activeLeaveId) ?? null : null),
    [activeLeaveId, visibleLeaves]
  );

  const activeLeaveMessages = useMemo(
    () =>
      activeLeave
        ? leaveMessages
            .filter((m) => m.leaveId === activeLeave.id)
            .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        : [],
    [activeLeave, leaveMessages]
  );

  const activeLeaveHistory = useMemo(
    () =>
      activeLeave
        ? leaveHistory
            .filter((h) => h.leaveId === activeLeave.id)
            .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        : [],
    [activeLeave, leaveHistory]
  );

  // On-demand fetch for cancellation requests whenever a leave detail opens
  // (protects against Realtime race or stale context cache)
  const fetchDirectCancelForLeave = useCallback(async (leaveId: string) => {
    if (!supabase) return;
    setDirectCancelLoading(true);
    setDirectCancelError(null);
    try {
      const { data, error } = await supabase
        .from('leave_cancellation_requests')
        .select('*')
        .eq('leave_id', leaveId)
        .order('created_at', { ascending: false });
      if (error) {
        setDirectCancelError(error.message || 'ไม่สามารถดึงข้อมูลคำขอยกเลิกใบลาได้');
        return;
      }
      setDirectCancelRequests(
        (data ?? []).map((c: Record<string, unknown>) => ({
          id: String(c.id),
          leaveId: String(c.leave_id),
          studentId: String(c.student_id),
          mentorId: c.mentor_id ? String(c.mentor_id) : undefined,
          teacherId: c.teacher_id ? String(c.teacher_id) : undefined,
          originalMentorStatus: String(c.original_mentor_status ?? 'submitted'),
          reason: c.reason ? String(c.reason) : undefined,
          evidencePath: c.evidence_path ? String(c.evidence_path) : undefined,
          evidenceName: c.evidence_name ? String(c.evidence_name) : undefined,
          evidenceMime: c.evidence_mime ? String(c.evidence_mime) : undefined,
          evidenceSize: c.evidence_size ? Number(c.evidence_size) : undefined,
          status: (c.status as LeaveCancellationRequest['status']) ?? 'pending',
          reviewerId: c.reviewer_id ? String(c.reviewer_id) : undefined,
          reviewNote: c.review_note ? String(c.review_note) : undefined,
          reviewAttachmentPath: c.review_attachment_path ? String(c.review_attachment_path) : undefined,
          reviewAttachmentName: c.review_attachment_name ? String(c.review_attachment_name) : undefined,
          reviewAttachmentMime: c.review_attachment_mime ? String(c.review_attachment_mime) : undefined,
          reviewAttachmentSize: c.review_attachment_size ? Number(c.review_attachment_size) : undefined,
          reviewedAt: c.reviewed_at ? String(c.reviewed_at) : undefined,
          teacherAcknowledged: Boolean(c.teacher_acknowledged),
          teacherAcknowledgedAt: c.teacher_acknowledged_at ? String(c.teacher_acknowledged_at) : undefined,
          teacherComment: c.teacher_comment ? String(c.teacher_comment) : undefined,
          createdAt: String(c.created_at),
          updatedAt: String(c.updated_at ?? c.created_at),
        }))
      );
    } catch (err) {
      setDirectCancelError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างโหลดคำขอยกเลิกใบลา');
    } finally {
      setDirectCancelLoading(false);
    }
  }, []);

  useEffect(() => {
    setDirectCancelRequests([]);
    setDirectCancelError(null);
    if (!activeLeave) return;
    if (activeLeave.cancelRequestStatus && activeLeave.cancelRequestStatus !== 'none') {
      fetchDirectCancelForLeave(activeLeave.id);
    }
  }, [activeLeave?.id, activeLeave?.cancelRequestStatus, activeLeave?.activeCancelRequestId, fetchDirectCancelForLeave]);

  const activeLeaveCancelRequests = useMemo(() => {
    if (!activeLeave) return [];
    const byId = new Map<string, LeaveCancellationRequest>();
    leaveCancellationRequests
      .filter((c) => c.leaveId === activeLeave.id)
      .forEach((c) => byId.set(c.id, c));
    directCancelRequests
      .filter((c) => c.leaveId === activeLeave.id)
      .forEach((c) => byId.set(c.id, c));
    return Array.from(byId.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [activeLeave, leaveCancellationRequests, directCancelRequests]);

  const activeCancelRequest = useMemo(() => {
    if (!activeLeave) return null;
    const pendingRow = activeLeaveCancelRequests.find((c) => c.status === 'pending');
    if (activeLeave.cancelRequestStatus === 'pending' && pendingRow) return pendingRow;
    if (activeLeave.activeCancelRequestId) {
      const exact = activeLeaveCancelRequests.find((c) => c.id === activeLeave.activeCancelRequestId);
      if (exact) return exact;
    }
    return pendingRow ?? activeLeaveCancelRequests[0] ?? null;
  }, [activeLeave, activeLeaveCancelRequests]);

  const latestCancelHistoryItem = useMemo(() => {
    return [...activeLeaveHistory]
      .reverse()
      .find((h) => h.eventType === 'cancel_requested');
  }, [activeLeaveHistory]);

  // Keep endDate synced for half-day leave
  useEffect(() => {
    if (durationType !== 'full_day' && endDate !== startDate) {
      setEndDate(startDate);
    }
  }, [durationType, startDate, endDate]);

  useEffect(() => {
    let cancelled = false;
    setSignedEvidenceUrl(null);
    setEvidenceError(null);
    if (!activeLeave?.evidencePath) {
      setEvidenceLoading(false);
      return;
    }
    if (!supabase) {
      setEvidenceError('ยังไม่ได้เชื่อมต่อระบบจัดเก็บไฟล์');
      setEvidenceLoading(false);
      return;
    }
    setEvidenceLoading(true);
    supabase.storage
      .from(STORAGE_BUCKETS.leaveEvidence)
      .createSignedUrl(activeLeave.evidencePath, 3600)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data?.signedUrl) {
          setEvidenceError('ไม่สามารถสร้างลิงก์เปิดไฟล์หลักฐานได้ อาจไม่มีสิทธิ์หรือไฟล์ไม่พร้อมใช้งาน');
        } else {
          setSignedEvidenceUrl(data.signedUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setEvidenceError('เกิดข้อผิดพลาดระหว่างโหลดไฟล์หลักฐาน');
      })
      .finally(() => {
        if (!cancelled) setEvidenceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLeave?.id, activeLeave?.evidencePath]);

  useEffect(() => {
    let cancelled = false;
    setSignedMsgUrls({});
    const withPaths = activeLeaveMessages.filter((m) => Boolean(m.attachmentPath));
    if (withPaths.length === 0 || !supabase) return;
    const client = supabase;
    Promise.all(
      withPaths.map(async (m) => {
        try {
          const { data } = await client.storage
            .from(STORAGE_BUCKETS.leaveEvidence)
            .createSignedUrl(m.attachmentPath!, 3600);
          return [m.id, data?.signedUrl ?? ''] as const;
        } catch {
          return [m.id, ''] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      entries.forEach(([id, url]) => {
        if (url) next[id] = url;
      });
      setSignedMsgUrls(next);
    });
    return () => {
      cancelled = true;
    };
  }, [activeLeaveMessages]);

  // Signed URLs for active cancellation request attachments (student evidence + mentor review attachment)
  useEffect(() => {
    let cancelled = false;
    setSignedCancelEvidenceUrl(null);
    setSignedCancelReviewUrl(null);
    setCancelEvidenceError(null);
    if (!activeCancelRequest || (!activeCancelRequest.evidencePath && !activeCancelRequest.reviewAttachmentPath)) {
      setCancelEvidenceLoading(false);
      return;
    }
    if (!supabase) {
      setCancelEvidenceError('ยังไม่ได้เชื่อมต่อระบบจัดเก็บไฟล์');
      setCancelEvidenceLoading(false);
      return;
    }
    const client = supabase;
    setCancelEvidenceLoading(true);
    Promise.all([
      activeCancelRequest.evidencePath
        ? client.storage.from(STORAGE_BUCKETS.leaveEvidence).createSignedUrl(activeCancelRequest.evidencePath, 3600)
        : Promise.resolve({ data: null, error: null }),
      activeCancelRequest.reviewAttachmentPath
        ? client.storage.from(STORAGE_BUCKETS.leaveEvidence).createSignedUrl(activeCancelRequest.reviewAttachmentPath, 3600)
        : Promise.resolve({ data: null, error: null }),
    ])
      .then(([evRes, revRes]) => {
        if (cancelled) return;
        if (activeCancelRequest.evidencePath) {
          if (evRes.error || !evRes.data?.signedUrl) {
            setCancelEvidenceError('ไม่สามารถสร้างลิงก์เปิดไฟล์หลักฐานคำขอยกเลิกได้');
          } else {
            setSignedCancelEvidenceUrl(evRes.data.signedUrl);
          }
        }
        if (activeCancelRequest.reviewAttachmentPath && revRes.data?.signedUrl) {
          setSignedCancelReviewUrl(revRes.data.signedUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setCancelEvidenceError('เกิดข้อผิดพลาดระหว่างโหลดไฟล์แนบคำขอยกเลิก');
      })
      .finally(() => {
        if (!cancelled) setCancelEvidenceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeCancelRequest?.id, activeCancelRequest?.evidencePath, activeCancelRequest?.reviewAttachmentPath]);

  // Reset modal forms when switching active leave
  useEffect(() => {
    setEditMode(false);
    setCancelConfirmOpen(false);
    setCancelNote('');
    setCancelFile(null);
    setCancelRequestError(null);
    if (cancelFileRef.current) cancelFileRef.current.value = '';
    setMentorNote('');
    setMentorFile(null);
    setMentorReviewError(null);
    setCancelReviewNote('');
    setCancelReviewFile(null);
    setCancelReviewError(null);
    if (cancelReviewFileRef.current) cancelReviewFileRef.current.value = '';
    setTeacherComment(activeLeave?.teacherComment ?? '');
    setTeacherCancelComment(activeCancelRequest?.teacherComment ?? '');
    setReplyBody('');
    setReplyFile(null);
    if (activeLeave) {
      setEditReason(activeLeave.reason ?? '');
      setEditContact(activeLeave.contactInfo ?? '');
      setEditNote('');
    }
  }, [activeLeave?.id]);

  const openLeaveDetail = useCallback(
    (leaveId: string, tab?: 'cancel') => {
      setActiveLeaveId(leaveId);
      setNotFoundLeaveNotice(null);
      const next = new URLSearchParams(searchParams);
      next.set('leaveId', leaveId);
      if (tab === 'cancel') {
        next.set('tab', 'cancel');
      } else {
        next.delete('tab');
      }
      setSearchParams(next, { replace: true });
      if (tab === 'cancel') {
        window.setTimeout(() => {
          cancelSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 250);
      }
    },
    [searchParams, setSearchParams]
  );

  const closeLeaveDetail = useCallback(() => {
    setActiveLeaveId(null);
    if (searchParams.has('leaveId') || searchParams.has('tab')) {
      const next = new URLSearchParams(searchParams);
      next.delete('leaveId');
      next.delete('tab');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const openKpiModal = useCallback(
    (key: Exclude<KpiModalKey, null>) => {
      setKpiModal(key);
      const next = new URLSearchParams(searchParams);
      if (key === 'submitted') {
        next.set('view', 'pending');
        setSearchParams(next, { replace: true });
      } else if (key === 'teacher_ack') {
        next.set('view', 'teacher_ack');
        setSearchParams(next, { replace: true });
      } else if (key === 'cancel_pending') {
        next.set('view', 'cancel_pending');
        setSearchParams(next, { replace: true });
      } else if (key === 'cancel_teacher_ack') {
        next.set('view', 'cancel_teacher_ack');
        setSearchParams(next, { replace: true });
      } else if (key === 'cancelled') {
        next.set('view', 'cancelled');
        setSearchParams(next, { replace: true });
      }
    },
    [searchParams, setSearchParams]
  );

  const closeKpiModal = useCallback(() => {
    setKpiModal(null);
    if (searchParams.has('view')) {
      const next = new URLSearchParams(searchParams);
      next.delete('view');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setPageError(null);
    try {
      await refreshAllData();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลใบลาล่าสุดได้');
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, refreshAllData]);

  // Filtered records for KPI / Queue modal
  const kpiModalRecords = useMemo(() => {
    if (!kpiModal) return [];
    const activeOnly = visibleLeaves.filter((l) => !l.isCancelled);
    let list: LeaveRequest[] = [];
    switch (kpiModal) {
      case 'all':
        list = activeOnly;
        break;
      case 'submitted':
        list = activeOnly.filter((l) => l.mentorStatus === 'submitted' && l.cancelRequestStatus !== 'pending');
        list.sort((a, b) =>
          pendingSort === 'oldest'
            ? (a.createdAt || '').localeCompare(b.createdAt || '')
            : (b.createdAt || '').localeCompare(a.createdAt || '')
        );
        return list;
      case 'cancel_pending':
        list = activeOnly.filter((l) => l.cancelRequestStatus === 'pending');
        list.sort((a, b) =>
          pendingSort === 'oldest'
            ? (a.createdAt || '').localeCompare(b.createdAt || '')
            : (b.createdAt || '').localeCompare(a.createdAt || '')
        );
        return list;
      case 'cancelled':
        list = visibleLeaves.filter((l) => l.isCancelled);
        break;
      case 'approved':
      case 'days':
      case 'hours':
        list = activeOnly.filter((l) => l.mentorStatus === 'approved');
        break;
      case 'rejected':
        list = activeOnly.filter((l) => l.mentorStatus === 'rejected');
        break;
      case 'revision_requested':
        list = activeOnly.filter((l) => l.mentorStatus === 'revision_requested');
        break;
      case 'teacher_ack':
        list = activeOnly.filter((l) => l.mentorStatus === 'approved' && !l.teacherAcknowledged);
        break;
      case 'cancel_teacher_ack': {
        const ids = new Set(visibleCancelRequests.filter((c) => !c.teacherAcknowledged).map((c) => c.leaveId));
        list = visibleLeaves.filter((l) => ids.has(l.id));
        break;
      }
    }
    return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [kpiModal, visibleLeaves, visibleCancelRequests, pendingSort]);

  // Approved leave breakdown per student (for Days / Hours KPI modal)
  const approvedBreakdownByStudent = useMemo(() => {
    const map = new Map<string, { studentId: string; count: number; days: number; hours: number }>();
    visibleLeaves
      .filter((l) => !l.isCancelled && l.mentorStatus === 'approved')
      .forEach((l) => {
        const m = getActiveMentorMatch(l.studentId);
        const d = getLeaveDaysDisplay(l, getScheduledDailyHours(m));
        const prev = map.get(l.studentId) ?? { studentId: l.studentId, count: 0, days: 0, hours: 0 };
        prev.count += 1;
        prev.days = Math.round((prev.days + d.days) * 100) / 100;
        prev.hours = Math.round((prev.hours + d.hours) * 100) / 100;
        map.set(l.studentId, prev);
      });
    return Array.from(map.values()).sort((a, b) => b.days - a.days);
  }, [visibleLeaves, getActiveMentorMatch]);

  // Calendar grid generation
  const monthLabel = useMemo(() => getThaiMonthYearLabel(calYear, calMonth), [calYear, calMonth]);
  const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
  const startOffset = new Date(calYear, calMonth, 1).getDay();
  const calStudentAttendance = useMemo(
    () => attendance.filter((a) => a.studentId === effectiveCalStudentId),
    [attendance, effectiveCalStudentId]
  );
  const calStudentLeaves = useMemo(
    () => leaves.filter((l) => l.studentId === effectiveCalStudentId),
    [leaves, effectiveCalStudentId]
  );

  const goPrevMonth = () => {
    if (calMonth === 0) {
      setCalYear((y) => y - 1);
      setCalMonth(11);
    } else {
      setCalMonth((m) => m - 1);
    }
  };
  const goNextMonth = () => {
    if (calMonth === 11) {
      setCalYear((y) => y + 1);
      setCalMonth(0);
    } else {
      setCalMonth((m) => m + 1);
    }
  };
  const goToday = () => {
    setCalYear(initYear);
    setCalMonth(initMonth);
  };

  if (!currentUser) return null;

  const handleEvidencePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateUploadFile(f, ALLOWED_LEAVE_MIME);
    if (err) {
      toast('error', err);
      e.target.value = '';
      return;
    }
    setEvidenceFile(f);
  };

  const clearEvidenceFile = () => {
    setEvidenceFile(null);
    if (createFileInputRef.current) createFileInputRef.current.value = '';
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setCreateError(null);

    const effectiveEnd = durationType === 'full_day' ? endDate : startDate;
    if (!startDate || !effectiveEnd) {
      setCreateError('กรุณาเลือกวันที่เริ่มลาและวันที่สิ้นสุดให้ครบถ้วน');
      return;
    }
    if (effectiveEnd < startDate) {
      setCreateError('วันที่สิ้นสุดการลาต้องไม่ก่อนวันที่เริ่มลา');
      return;
    }
    if (!reason.trim()) {
      setCreateError('กรุณาระบุเหตุผลการลา');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await submitLeaveRequest({
        leaveType,
        durationType,
        startDate,
        endDate: effectiveEnd,
        reason: reason.trim(),
        contactInfo: contactInfo.trim() || undefined,
        file: evidenceFile,
      });
      if (!res.ok) {
        setCreateError(res.error || 'ไม่สามารถยื่นใบลาได้ กรุณาตรวจสอบข้อมูลและลองอีกครั้ง');
        return;
      }
      setCreateOpen(false);
      setLeaveType('sick');
      setDurationType('full_day');
      setStartDate(todayIso);
      setEndDate(todayIso);
      setReason('');
      setContactInfo('');
      clearEvidenceFile();
      if (res.leaveId) openLeaveDetail(res.leaveId);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStudentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLeave || actionBusy) return;
    if (!editReason.trim()) {
      toast('warning', 'กรุณาระบุเหตุผลการลา');
      return;
    }
    setActionBusy(true);
    try {
      const res = await updateOrCancelLeave(activeLeave.id, 'edit', {
        reason: editReason.trim(),
        contactInfo: editContact.trim(),
        note: editNote.trim() || 'นักศึกษาแก้ไขรายละเอียดใบลา',
      });
      if (res.ok) {
        setEditMode(false);
        setEditNote('');
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleStudentCancelRequest = async () => {
    if (!activeLeave || actionBusy) return;
    setCancelRequestError(null);
    if (activeLeave.cancelRequestStatus === 'pending') {
      setCancelRequestError('มีคำขอยกเลิกใบลานี้ที่กำลังรอพี่เลี้ยงพิจารณาอยู่แล้ว');
      return;
    }
    setActionBusy(true);
    try {
      const res = await requestLeaveCancellation(activeLeave.id, {
        reason: cancelNote.trim() || undefined,
        file: cancelFile,
      });
      if (!res.ok) {
        setCancelRequestError(res.error || 'ไม่สามารถส่งคำขอยกเลิกใบลาได้ กรุณาลองอีกครั้ง');
        return;
      }
      setCancelConfirmOpen(false);
      setCancelNote('');
      setCancelFile(null);
      if (cancelFileRef.current) cancelFileRef.current.value = '';
    } finally {
      setActionBusy(false);
    }
  };

  const handleMentorCancelDecision = async (decision: 'approved' | 'rejected') => {
    if (!activeLeave || actionBusy) return;
    setCancelReviewError(null);
    if (decision === 'rejected' && !cancelReviewNote.trim()) {
      const msg = 'กรุณาระบุเหตุผลที่ไม่อนุมัติคำขอยกเลิกใบลาก่อนส่ง';
      setCancelReviewError(msg);
      toast('warning', 'กรุณาระบุเหตุผล', msg);
      return;
    }
    setActionBusy(true);
    try {
      const cancelReqId =
        activeCancelRequest && activeCancelRequest.status === 'pending' ? activeCancelRequest.id : '';
      const res = await mentorReviewLeaveCancellation(
        cancelReqId,
        decision,
        cancelReviewNote.trim(),
        cancelReviewFile,
        activeLeave.id
      );
      if (!res.ok) {
        setCancelReviewError(res.error || 'ไม่สามารถบันทึกผลการพิจารณาคำขอยกเลิกได้');
        return;
      }
      setCancelReviewNote('');
      setCancelReviewFile(null);
      setCancelReviewError(null);
      if (cancelReviewFileRef.current) cancelReviewFileRef.current.value = '';
      await fetchDirectCancelForLeave(activeLeave.id);
    } finally {
      setActionBusy(false);
    }
  };

  const handleTeacherCancelAck = async () => {
    if (!activeCancelRequest || !activeLeave || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await teacherAcknowledgeLeaveCancellation(
        activeCancelRequest.id,
        teacherCancelComment.trim() || undefined
      );
      if (res.ok) {
        setTeacherCancelComment('');
        await fetchDirectCancelForLeave(activeLeave.id);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleMentorDecision = async (status: 'approved' | 'rejected' | 'revision_requested') => {
    if (!activeLeave || actionBusy) return;
    setMentorReviewError(null);
    if ((status === 'rejected' || status === 'revision_requested') && !mentorNote.trim()) {
      const msg =
        status === 'rejected'
          ? 'กรุณาระบุเหตุผลที่ไม่อนุมัติใบลาก่อนส่ง'
          : 'กรุณาระบุข้อมูลเพิ่มเติมที่ต้องการจากนักศึกษาก่อนส่ง';
      setMentorReviewError(msg);
      toast('warning', 'กรุณาระบุเหตุผล', msg);
      return;
    }
    setActionBusy(true);
    try {
      const res = await mentorReviewLeave(activeLeave.id, status, mentorNote.trim(), mentorFile);
      if (!res.ok) {
        setMentorReviewError(res.error || 'ไม่สามารถบันทึกผลการพิจารณาได้ กรุณาลองใหม่อีกครั้ง');
        return;
      }
      setMentorNote('');
      setMentorFile(null);
      setMentorReviewError(null);
      if (mentorFileRef.current) mentorFileRef.current.value = '';
    } finally {
      setActionBusy(false);
    }
  };

  const handleTeacherAck = async () => {
    if (!activeLeave || actionBusy) return;
    setActionBusy(true);
    try {
      await teacherAcknowledgeLeave(activeLeave.id, teacherComment.trim() || undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLeave || replyBusy) return;
    if (!replyBody.trim() && !replyFile) {
      toast('warning', 'กรุณาพิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง');
      return;
    }
    setReplyBusy(true);
    try {
      const res = await addLeaveMessage(
        activeLeave.id,
        replyBody.trim() || `แนบไฟล์หลักฐานเพิ่มเติม: ${replyFile?.name ?? ''}`,
        replyFile
      );
      if (res.ok) {
        setReplyBody('');
        setReplyFile(null);
        if (replyFileRef.current) replyFileRef.current.value = '';
      }
    } finally {
      setReplyBusy(false);
    }
  };

  const activeLeaveStudent = activeLeave ? getProfileById(activeLeave.studentId) : undefined;
  const activeLeaveMentorMatch = activeLeave ? getActiveMentorMatch(activeLeave.studentId) : undefined;
  const activeLeaveTeacherMatch = activeLeave ? getActiveTeacherMatch(activeLeave.studentId) : undefined;
  const activeLeaveMentor = activeLeave
    ? getProfileById(activeLeave.mentorId ?? activeLeaveMentorMatch?.mentorId)
    : undefined;
  const activeLeaveBranch = activeLeaveMentorMatch?.companyBranchId
    ? getBranchById(activeLeaveMentorMatch.companyBranchId)
    : undefined;
  const activeLeaveCompanyName =
    activeLeaveBranch?.companyName || activeLeaveMentor?.companyNameInput || '';
  const activeLeaveTeacher = activeLeave
    ? getProfileById(activeLeave.teacherId ?? activeLeaveTeacherMatch?.teacherId)
    : undefined;

  const isMatchedMentorForActiveLeave = Boolean(
    activeLeave &&
      isMentor &&
      currentUser.role === 'mentor' &&
      (activeLeave.mentorId === currentUser.id ||
        activeLeaveMentorMatch?.mentorId === currentUser.id ||
        activeCancelRequest?.mentorId === currentUser.id ||
        mentorMatches.some(
          (m) => m.studentId === activeLeave.studentId && m.mentorId === currentUser.id && m.status === 'accepted'
        ))
  );

  const isMatchedTeacherForActiveLeave = Boolean(
    activeLeave &&
      isTeacher &&
      (activeLeave.teacherId === currentUser.id ||
        activeLeaveTeacherMatch?.teacherId === currentUser.id ||
        activeCancelRequest?.teacherId === currentUser.id ||
        teacherMatches.some(
          (m) => m.studentId === activeLeave.studentId && m.teacherId === currentUser.id && m.status === 'accepted'
        ))
  );

  const activeLeaveHasTeacher = Boolean(
    activeLeave?.teacherId ||
      activeLeaveTeacherMatch?.teacherId ||
      activeCancelRequest?.teacherId ||
      (activeLeave &&
        teacherMatches.some((m) => m.studentId === activeLeave.studentId && m.status === 'accepted'))
  );

  const isPendingCancelState = Boolean(
    activeLeave &&
      !activeLeave.isCancelled &&
      (activeLeave.cancelRequestStatus === 'pending' || activeCancelRequest?.status === 'pending')
  );

  const shouldShowCancelSection = Boolean(
    activeLeave && (isPendingCancelState || Boolean(activeCancelRequest) || activeLeave.isCancelled || activeLeave.cancelRequestStatus === 'rejected')
  );

  const canStudentEdit =
    Boolean(activeLeave) &&
    isStudent &&
    activeLeave!.studentId === currentUser.id &&
    !activeLeave!.isCancelled &&
    activeLeave!.mentorStatus !== 'approved' &&
    !isPendingCancelState;

  const canStudentRequestCancel =
    Boolean(activeLeave) &&
    isStudent &&
    activeLeave!.studentId === currentUser.id &&
    !activeLeave!.isCancelled &&
    activeLeave!.mentorStatus !== 'rejected' &&
    !isPendingCancelState;

  const canMentorReview =
    Boolean(activeLeave) &&
    !activeLeave!.isCancelled &&
    !isPendingCancelState &&
    isMatchedMentorForActiveLeave;

  const canMentorReviewCancel =
    Boolean(activeLeave) &&
    isPendingCancelState &&
    isMatchedMentorForActiveLeave;

  const canTeacherAck =
    Boolean(activeLeave) &&
    !activeLeave!.isCancelled &&
    isMatchedTeacherForActiveLeave;

  const canTeacherAckCancel =
    Boolean(activeLeave) &&
    Boolean(activeCancelRequest) &&
    isMatchedTeacherForActiveLeave;

  const canReplyInThread =
    Boolean(activeLeave) &&
    (isAdmin ||
      activeLeave!.studentId === currentUser.id ||
      isMatchedMentorForActiveLeave ||
      isMatchedTeacherForActiveLeave);

  const resetFilters = () => {
    setSearchQuery('');
    setFilterType('all');
    setFilterStatus('all');
    setFilterFrom('');
    setFilterTo('');
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    filterType !== 'all' ||
    filterStatus !== 'all' ||
    Boolean(filterFrom) ||
    Boolean(filterTo);

  const activeLeaveDaysInfo = activeLeave
    ? getLeaveDaysDisplay(activeLeave, getScheduledDailyHours(activeLeaveMentorMatch))
    : null;

  return (
    <div className="space-y-6">
      {/* Main Screen UI (hidden when printing A4 leave slip) */}
      <div className="space-y-6 print:hidden">
        <PageHeader
          title="การลาฝึกงานและปฏิทิน"
          subtitle="รองรับลาป่วย ลากิจ และลาอื่น ๆ (เต็มวัน/ครึ่งวัน) คำนวณชั่วโมงตามตารางจริง แนบหลักฐานปลอดภัย และติดตามผลแบบเรียลไทม์"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} /> รีเฟรช
              </button>
              {isStudent && (
                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shadow-sm"
                >
                  <Plus size={15} /> ยื่นใบลา
                </button>
              )}
            </div>
          }
        />

        {pageError && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" /> {pageError}
            </span>
            <button type="button" onClick={handleRefresh} className="font-semibold underline cursor-pointer shrink-0">
              ลองใหม่
            </button>
          </div>
        )}

        {notFoundLeaveNotice && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" /> {notFoundLeaveNotice}
            </span>
            <button
              type="button"
              onClick={() => {
                setNotFoundLeaveNotice(null);
                closeLeaveDetail();
              }}
              className="font-semibold underline cursor-pointer shrink-0"
            >
              ปิด
            </button>
          </div>
        )}

        {/* Role-specific Alerts */}
        {isMentor && kpiStats.pending > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] px-4 py-3 text-sm text-[#9D174D]">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} className="shrink-0 text-[#DB2777]" />
              <span>
                คุณมีใบลารอพิจารณา <strong>{kpiStats.pending} รายการ</strong> (เฉพาะนักศึกษาในความดูแลที่จับคู่สำเร็จแล้ว)
              </span>
            </div>
            <button
              type="button"
              onClick={() => openKpiModal('submitted')}
              className="px-3.5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto shadow-xs"
            >
              ดูรายการรออนุมัติ ({kpiStats.pending})
            </button>
          </div>
        )}

        {isMentor && kpiStats.cancelPending > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} className="shrink-0 text-[#D97706]" />
              <span>
                มีคำขอยกเลิกใบลารอพิจารณา <strong>{kpiStats.cancelPending} รายการ</strong> (การพิจารณาใบลาเดิมจะถูกระงับไว้ชั่วคราวจนกว่าจะตัดสินคำขอยกเลิก)
              </span>
            </div>
            <button
              type="button"
              onClick={() => openKpiModal('cancel_pending')}
              className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto shadow-xs"
            >
              ดูคำขอยกเลิก ({kpiStats.cancelPending})
            </button>
          </div>
        )}

        {isTeacher && kpiStats.teacherPendingAck > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-sm text-[#1E40AF]">
            <div className="flex items-center gap-2.5">
              <Info size={18} className="shrink-0 text-[#2563EB]" />
              <span>
                มีใบลาที่พี่เลี้ยงอนุมัติแล้วและรอครูนิเทศรับทราบ <strong>{kpiStats.teacherPendingAck} รายการ</strong> (ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น)
              </span>
            </div>
            <button
              type="button"
              onClick={() => openKpiModal('teacher_ack')}
              className="px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto shadow-xs"
            >
              ดูรายการรอรับทราบ ({kpiStats.teacherPendingAck})
            </button>
          </div>
        )}

        {isTeacher && kpiStats.teacherPendingCancelAck > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            <div className="flex items-center gap-2.5">
              <Info size={18} className="shrink-0 text-[#D97706]" />
              <span>
                มีคำขอยกเลิกใบลาที่รอครูนิเทศรับทราบ <strong>{kpiStats.teacherPendingCancelAck} รายการ</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => openKpiModal('cancel_teacher_ack')}
              className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto shadow-xs"
            >
              ดูคำขอยกเลิกรอรับทราบ ({kpiStats.teacherPendingCancelAck})
            </button>
          </div>
        )}

        {/* 9 Clickable KPI Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {(
            [
              { key: 'all', label: 'ใบลาทั้งหมด', value: `${kpiStats.total}`, sub: kpiStats.cancelled > 0 ? `ยกเลิกแล้ว ${kpiStats.cancelled} • กดดู` : 'ไม่รวมยกเลิก • กดดู', color: 'text-[#172033]', ring: 'hover:border-[#94A3B8]' },
              { key: 'submitted', label: 'รออนุมัติใบลา', value: `${kpiStats.pending}`, sub: 'กดดูรายการรออนุมัติ', color: 'text-[#B45309]', ring: 'hover:border-[#FBBF24]' },
              { key: 'approved', label: 'อนุมัติใบลาแล้ว', value: `${kpiStats.approved}`, sub: 'กดดูรายการอนุมัติ', color: 'text-[#15803D]', ring: 'hover:border-[#4ADE80]' },
              { key: 'rejected', label: 'ไม่อนุมัติใบลา', value: `${kpiStats.rejected}`, sub: 'กดดูเหตุผล', color: 'text-[#B91C1C]', ring: 'hover:border-[#F87171]' },
              { key: 'revision_requested', label: 'รอข้อมูลเพิ่มเติม', value: `${kpiStats.revision}`, sub: 'กดดูหลักฐาน/แก้ไข', color: 'text-[#BE185D]', ring: 'hover:border-[#F472B6]' },
              { key: 'cancel_pending', label: 'คำขอยกเลิกที่รออนุมัติ', value: `${kpiStats.cancelPending}`, sub: 'กดดูคำขอยกเลิก', color: 'text-[#D97706]', ring: 'hover:border-[#F59E0B]' },
              { key: 'cancelled', label: 'ใบลาที่ยกเลิกแล้ว', value: `${kpiStats.cancelled}`, sub: 'ประวัติไม่นับวันลา', color: 'text-[#475569]', ring: 'hover:border-[#94A3B8]' },
              { key: 'days', label: 'วันลาสะสม', value: `${kpiStats.totalDays}`, sub: `เดือนนี้ ${kpiStats.monthApprovedDays} วัน • ดูสรุป`, color: 'text-[#2563EB]', ring: 'hover:border-[#60A5FA]' },
              { key: 'hours', label: 'ชั่วโมงลาสะสม', value: `${kpiStats.totalHours}`, sub: 'เฉพาะที่อนุมัติ • ดูสรุป', color: 'text-[#7E22CE]', ring: 'hover:border-[#C084FC]' },
            ] as Array<{ key: Exclude<KpiModalKey, null>; label: string; value: string; sub: string; color: string; ring: string }>
          ).map((card) => (
            <button
              key={card.key}
              type="button"
              onClick={() => openKpiModal(card.key)}
              aria-label={`${card.label}: ${card.value}`}
              className={`text-left bg-white rounded-xl border border-[#E6EAF2] ${card.ring} hover:shadow-sm p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all cursor-pointer active:scale-[0.99]`}
            >
              <div className="text-[11px] font-medium text-[#5B677D]">{card.label}</div>
              <div className={`text-2xl font-bold mt-1 tabular-nums ${card.color}`}>{card.value}</div>
              <div className="text-[10px] text-[#8B97AD] mt-0.5 leading-snug">{card.sub}</div>
            </button>
          ))}
        </div>

        {/* Interactive Monthly Thai Calendar (Asia/Bangkok) */}
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 sm:p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
                <CalendarDays size={18} className="text-[#2563EB]" />
                ปฏิทินการฝึกงานและการลา — {monthLabel}
              </h2>
              <p className="text-xs text-[#5B677D] mt-0.5">
                อ้างอิงเขตเวลาประเทศไทย (Asia/Bangkok) • คลิกที่แต่ละวันเพื่อดูรายละเอียดการลงเวลาและใบลา
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!isStudent && calendarStudents.length > 0 && (
                <select
                  value={effectiveCalStudentId}
                  onChange={(e) => setCalendarStudentId(e.target.value)}
                  className="rounded-lg border border-[#E6EAF2] px-3 py-1.5 text-xs text-[#172033] bg-white max-w-[210px]"
                  aria-label="เลือกนักศึกษาในปฏิทิน"
                >
                  {calendarStudents.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} {s.studyGroup ? `(${s.studyGroup})` : ''}
                    </option>
                  ))}
                </select>
              )}
              <div className="inline-flex items-center rounded-lg border border-[#E6EAF2] bg-[#F8FAFC] p-0.5">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="p-1.5 rounded-md hover:bg-white text-[#5B677D] hover:text-[#172033] cursor-pointer"
                  aria-label="เดือนก่อนหน้า"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={goToday}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold text-[#2563EB] hover:bg-white cursor-pointer whitespace-nowrap"
                >
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="p-1.5 rounded-md hover:bg-white text-[#5B677D] hover:text-[#172033] cursor-pointer"
                  aria-label="เดือนถัดไป"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center text-[11px] font-semibold text-[#5B677D] mb-1.5">
            {THAI_WEEKDAYS.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {Array.from({ length: startOffset }).map((_, i) => (
              <div key={`empty-${i}`} className="h-14 sm:h-16 rounded-lg bg-[#F8FAFC]/60" />
            ))}
            {Array.from({ length: totalDays }, (_, i) => {
              const day = i + 1;
              const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dow = (startOffset + i) % 7;
              const isToday = iso === todayIso;
              const info = resolveCalendarDayInfo({
                isoDate: iso,
                todayIso,
                dayOfWeek: dow,
                match: activeCalMatch,
                attendanceList: calStudentAttendance,
                leaveList: calStudentLeaves,
                specialDays,
                roundStart: activeRound?.startDate,
                roundEnd: activeRound?.endDate,
              });
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedDay({ isoDate: iso, info })}
                  className={`min-h-[60px] sm:min-h-[68px] rounded-lg border p-1 sm:p-1.5 text-left flex flex-col justify-between transition-all hover:shadow-sm cursor-pointer ${info.cellClass} ${
                    isToday ? 'ring-2 ring-[#2563EB] ring-offset-1' : ''
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className={`text-[11px] sm:text-xs font-bold ${isToday ? 'text-[#2563EB]' : 'text-[#172033]'}`}>
                      {day}
                    </span>
                    {info.att && info.leave && info.leave.mentorStatus === 'approved' && (
                      <AlertTriangle size={11} className="text-[#DC2626]" />
                    )}
                  </div>
                  <div className="space-y-0.5 w-full">
                    {info.label && (
                      <span className={`block text-[9px] sm:text-[10px] font-semibold leading-tight truncate w-full ${info.textClass}`}>
                        {info.label}
                      </span>
                    )}
                    {info.badges.length > 1 && (
                      <span className="block text-[8px] sm:text-[9px] text-[#475569] truncate">
                        {info.badges.slice(0, 2).join(' • ')}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 9-Status Legend */}
          <div className="mt-4 pt-3 border-t border-[#E6EAF2] flex flex-wrap gap-x-4 gap-y-2">
            {CALENDAR_LEGEND.map((item) => (
              <div key={item.key} className="inline-flex items-center gap-1.5 text-[11px] text-[#475569]">
                <span className={`w-3.5 h-3.5 rounded border inline-block shrink-0 ${item.swatchClass}`} />
                {item.label}
              </div>
            ))}
          </div>
        </div>

        {/* Admin Department / Study Group Summary */}
        {isAdmin && groupStats.length > 0 && (
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">สรุปสถิติการลาตามกลุ่มเรียน (ไม่รวมใบลาที่ยกเลิก)</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#E6EAF2] text-[#5B677D]">
                    <th className="py-2 pr-4 font-semibold">กลุ่มเรียน</th>
                    <th className="py-2 px-3 font-semibold text-right">ใบลาทั้งหมด</th>
                    <th className="py-2 px-3 font-semibold text-right">อนุมัติแล้ว</th>
                    <th className="py-2 px-3 font-semibold text-right">วันลาสะสม</th>
                    <th className="py-2 pl-3 font-semibold text-right">ชั่วโมงลาสะสม</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {groupStats.map((g) => (
                    <tr key={g.label}>
                      <td className="py-2.5 pr-4 font-medium text-[#172033]">{g.label}</td>
                      <td className="py-2.5 px-3 text-right">{g.total}</td>
                      <td className="py-2.5 px-3 text-right text-[#15803D] font-semibold">{g.approved}</td>
                      <td className="py-2.5 px-3 text-right">{g.days}</td>
                      <td className="py-2.5 pl-3 text-right">{g.hours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Filters & Search */}
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="relative md:col-span-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อนักศึกษา กลุ่มเรียน หรือเหตุผล..."
                className="w-full rounded-lg border border-[#E6EAF2] pl-9 pr-3 py-2 text-xs text-[#172033]"
              />
            </div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as 'all' | LeaveType)}
              className="md:col-span-2 rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs text-[#172033] bg-white"
            >
              <option value="all">ทุกประเภทการลา</option>
              <option value="sick">ลาป่วย</option>
              <option value="personal">ลากิจ</option>
              <option value="other">ลาอื่น ๆ</option>
            </select>
            <select
              value={filterStatus}
              onChange={(e) =>
                setFilterStatus(
                  e.target.value as
                    | 'all'
                    | 'submitted'
                    | 'approved'
                    | 'rejected'
                    | 'revision_requested'
                    | 'cancel_pending'
                    | 'cancel_rejected'
                    | 'cancelled'
                )
              }
              className="md:col-span-2 rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs text-[#172033] bg-white"
            >
              <option value="all">ทุกสถานะ</option>
              <option value="submitted">รออนุมัติใบลา</option>
              <option value="approved">อนุมัติใบลาแล้ว</option>
              <option value="revision_requested">รอข้อมูลเพิ่มเติม</option>
              <option value="rejected">ไม่อนุมัติใบลา</option>
              <option value="cancel_pending">รออนุมัติการยกเลิก</option>
              <option value="cancel_rejected">ไม่อนุมัติคำขอยกเลิก</option>
              <option value="cancelled">ยกเลิกใบลาแล้ว</option>
            </select>
            <input
              type="date"
              value={filterFrom}
              onChange={(e) => setFilterFrom(e.target.value)}
              className="md:col-span-2 rounded-lg border border-[#E6EAF2] px-2.5 py-2 text-xs text-[#172033]"
              aria-label="ตั้งแต่วันที่"
            />
            <input
              type="date"
              value={filterTo}
              onChange={(e) => setFilterTo(e.target.value)}
              className="md:col-span-2 rounded-lg border border-[#E6EAF2] px-2.5 py-2 text-xs text-[#172033]"
              aria-label="ถึงวันที่"
            />
          </div>
          {hasActiveFilters && (
            <div className="flex items-center justify-between text-xs text-[#5B677D]">
              <span>พบ {filteredLeaves.length} รายการตามเงื่อนไขที่เลือก</span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium cursor-pointer"
              >
                <RotateCcw size={13} /> ล้างตัวกรอง
              </button>
            </div>
          )}
        </div>

        {/* Leave History List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#172033]">
              ประวัติใบลา ({filteredLeaves.length})
            </h2>
          </div>

          {filteredLeaves.length === 0 ? (
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-10 text-center text-sm text-[#5B677D]">
              ไม่พบรายการใบลาที่ตรงกับเงื่อนไข
            </div>
          ) : (
            filteredLeaves.map((lv) => {
              const st = getProfileById(lv.studentId);
              const mMatch = getActiveMentorMatch(lv.studentId);
              const typeMeta = LEAVE_TYPE_META[lv.leaveType] ?? LEAVE_TYPE_META.other;
              const effStatus = getEffectiveLeaveStatus(lv);
              const statusMeta = LEAVE_STATUS_META[effStatus] ?? { label: effStatus, tone: 'gray' as const };
              const metrics = getLeaveDaysDisplay(lv, getScheduledDailyHours(mMatch));
              const msgCount = leaveMessages.filter((m) => m.leaveId === lv.id).length;

              return (
                <div
                  key={lv.id}
                  onClick={() => openLeaveDetail(lv.id)}
                  className="bg-white rounded-xl border border-[#E6EAF2] hover:border-[#BFDBFE] p-4 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex items-start gap-3">
                    <UserAvatar src={st?.avatarUrl} name={st?.fullName ?? 'นักศึกษา'} size="md" />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-[#172033] truncate">
                          {st?.fullName ?? 'นักศึกษา'}
                        </span>
                        {st?.studyGroup && (
                          <span className="text-[11px] text-[#5B677D] bg-[#F1F5F9] px-2 py-0.5 rounded-md font-medium">
                            {st.studyGroup}
                          </span>
                        )}
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${typeMeta.badgeClass}`}>
                          {typeMeta.label}
                        </span>
                        <span className="text-[11px] text-[#475569] bg-[#F8FAFC] border border-[#E6EAF2] px-2 py-0.5 rounded-md">
                          {LEAVE_DURATION_LABELS[lv.durationType]}
                        </span>
                      </div>

                      <div className="text-xs text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays size={13} className="text-[#2563EB]" />
                          {formatThaiDate(lv.startDate)}
                          {lv.endDate !== lv.startDate ? ` – ${formatThaiDate(lv.endDate)}` : ''}
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#172033]">
                          <Clock size={13} className="text-[#7E22CE]" />
                          {metrics.days} วัน ({metrics.hours} ชม.)
                        </span>
                        {lv.evidencePath && (
                          <span className="inline-flex items-center gap-1 text-[#2563EB]">
                            <Paperclip size={13} /> มีหลักฐานแนบ
                          </span>
                        )}
                        {msgCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-[#DB2777]">
                            <MessageSquare size={13} /> {msgCount} ข้อความ
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[#334155] line-clamp-2">{lv.reason}</p>

                      {lv.hasAttendanceConflict && (
                        <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] px-2 py-0.5 rounded-md">
                          <AlertTriangle size={12} /> พบประวัติลงเวลาซ้อนกับช่วงวันที่ลา
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-[#F1F5F9]">
                    <div className="flex flex-col items-start sm:items-end gap-1">
                      <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                      {lv.cancelRequestStatus === 'pending' && !lv.isCancelled && (
                        <span className="text-[10px] text-[#64748B]">
                          สถานะเดิม: {LEAVE_STATUS_META[lv.mentorStatus]?.label ?? lv.mentorStatus}
                        </span>
                      )}
                      {lv.cancelRequestStatus === 'rejected' && !lv.isCancelled && (
                        <span className="text-[10px] font-semibold text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] px-1.5 py-0.5 rounded">
                          ไม่อนุมัติคำขอยกเลิก
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#5B677D]">
                      ครูนิเทศ:{' '}
                      {Boolean(lv.teacherId || getActiveTeacherMatch(lv.studentId)?.teacherId) ? (
                        <span className={lv.teacherAcknowledged ? 'text-[#15803D] font-semibold' : 'text-[#94A3B8]'}>
                          {lv.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}
                        </span>
                      ) : (
                        <span className="text-[#94A3B8]">ยังไม่มีครูนิเทศ</span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-[#2563EB]">เปิดดูรายละเอียด →</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Create Leave Modal (Student Only) */}
      <Modal
        open={createOpen}
        title="ยื่นใบลาฝึกงาน"
        onClose={() => !isSubmitting && setCreateOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {createError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ประเภทการลา *</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm bg-white"
              >
                <option value="sick">ลาป่วย</option>
                <option value="personal">ลากิจ</option>
                <option value="other">ลาอื่น ๆ</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ช่วงเวลาการลา *</label>
              <select
                value={durationType}
                onChange={(e) => setDurationType(e.target.value as LeaveRequest['durationType'])}
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm bg-white"
              >
                <option value="full_day">เต็มวัน</option>
                <option value="half_day_morning">ครึ่งวันเช้า</option>
                <option value="half_day_afternoon">ครึ่งวันบ่าย</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ตั้งแต่วันที่ *</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartDate(val);
                  if (durationType !== 'full_day' || (endDate && val > endDate)) {
                    setEndDate(val);
                  }
                }}
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">
                ถึงวันที่ * {durationType !== 'full_day' && <span className="text-[#DB2777]">(ลาครึ่งวันล็อกวันเดียว)</span>}
              </label>
              <input
                type="date"
                required
                min={startDate}
                disabled={durationType !== 'full_day'}
                value={durationType === 'full_day' ? endDate : startDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
              />
            </div>
          </div>

          {/* Live Calculated Duration */}
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              durationCalc.valid
                ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {durationCalc.valid ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Clock size={14} /> ระบบคำนวณตามตารางฝึกงานจริง:
                </span>
                <span className="font-bold">
                  {durationCalc.days} วันทำงาน • {durationCalc.hours} ชั่วโมง
                </span>
              </>
            ) : (
              <span>{durationCalc.error}</span>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">เหตุผลการลา *</label>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="อธิบายอาการป่วยหรือเหตุผลในการลา..."
              className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">ข้อมูลติดต่อระหว่างลา (ไม่บังคับ)</label>
            <input
              type="text"
              value={contactInfo}
              onChange={(e) => setContactInfo(e.target.value)}
              placeholder="เช่น เบอร์โทรศัพท์ฉุกเฉิน หรือ LINE ID"
              className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-sm"
            />
          </div>

          {/* Evidence Upload with Preview / Remove / Replace */}
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">
              แนบหลักฐาน (JPG, PNG, WEBP หรือ PDF ไม่เกิน 5 MB)
            </label>
            <input
              ref={createFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleEvidencePick}
              className="hidden"
            />
            {!evidenceFile ? (
              <button
                type="button"
                onClick={() => createFileInputRef.current?.click()}
                className="w-full rounded-xl border border-dashed border-[#CBD5E1] hover:border-[#2563EB] bg-[#F8FAFC] px-4 py-4 text-xs text-[#475569] flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Upload size={16} className="text-[#2563EB]" />
                เลือกไฟล์รูปภาพหรือเอกสาร PDF (จัดเก็บในพื้นที่ส่วนตัวปลอดภัย)
              </button>
            ) : (
              <div className="rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    {evidenceFile.type === 'application/pdf' ? (
                      <FileText size={18} className="text-[#DC2626] shrink-0" />
                    ) : (
                      <FileImage size={18} className="text-[#2563EB] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#172033] truncate">{evidenceFile.name}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {(evidenceFile.size / 1024).toFixed(1)} KB
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => createFileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-md border border-[#E6EAF2] bg-white text-[11px] font-medium text-[#172033] hover:bg-[#F1F5F9] cursor-pointer"
                    >
                      เปลี่ยนไฟล์
                    </button>
                    <button
                      type="button"
                      onClick={clearEvidenceFile}
                      className="p-1.5 rounded-md border border-[#FECACA] bg-white text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      aria-label="ลบไฟล์"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                {evidencePreviewUrl && (
                  <img
                    src={evidencePreviewUrl}
                    alt="ตัวอย่างหลักฐานการลา"
                    className="max-h-48 w-full object-contain rounded-lg border border-[#E6EAF2] bg-white"
                  />
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !durationCalc.valid}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#93C5FD] text-white text-xs font-semibold cursor-pointer"
            >
              {isSubmitting ? 'กำลังส่งใบลา...' : 'ยืนยันส่งใบลา'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Calendar Day Detail Modal */}
      <Modal
        open={Boolean(selectedDay)}
        title={selectedDay ? formatIsoThaiLong(selectedDay.isoDate) : ''}
        onClose={() => setSelectedDay(null)}
        maxWidth="max-w-md"
      >
        {selectedDay && (
          <div className="space-y-4 text-xs">
            <div className={`rounded-xl border p-3.5 ${selectedDay.info.cellClass}`}>
              <div className="text-[11px] font-medium text-[#5B677D]">สถานะประจำวัน</div>
              <div className={`text-base font-bold mt-0.5 ${selectedDay.info.textClass}`}>
                {selectedDay.info.label || 'ไม่มีรายการบันทึกในวันนี้'}
              </div>
            </div>

            {selectedDay.info.att && (() => {
              const bd = computeAttendanceBreakdownLocal(selectedDay.info.att);
              const modeLabel = WORK_MODE_MAP[selectedDay.info.att.workMode ?? (selectedDay.info.att.isOffsite ? 'offsite' : 'onsite')]?.label ?? 'ในสถานที่';
              return (
                <div className="rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3.5 space-y-1.5">
                  <div className="font-semibold text-[#172033]">ข้อมูลลงเวลาฝึกงาน</div>
                  <div className="flex justify-between text-[#475569]">
                    <span>รูปแบบการปฏิบัติงาน:</span>
                    <span className="font-medium text-[#172033] text-right">{modeLabel}</span>
                  </div>
                  {(selectedDay.info.att.locationName || selectedDay.info.att.province) && (
                    <div className="flex justify-between text-[#475569]">
                      <span>สถานที่:</span>
                      <span className="font-medium text-[#172033] text-right">
                        {selectedDay.info.att.locationName} {selectedDay.info.att.province ? `(${selectedDay.info.att.province})` : ''}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-[#475569]">
                    <span>เวลาเข้า–ออกจริง:</span>
                    <span className="font-medium text-[#172033]">
                      {formatThaiTime(selectedDay.info.att.checkInAt)} – {formatThaiTime(selectedDay.info.att.checkOutAt)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#475569]">
                    <span>เวลาปฏิบัติงานจริง / หักพัก:</span>
                    <span className="font-medium text-[#172033]">
                      {formatMinutesThai(bd.actualMinutes)} / พัก {bd.breakAppliedMinutes} นาที
                    </span>
                  </div>
                  <div className="flex justify-between text-[#475569]">
                    <span>ชั่วโมงสุทธิ (รับรอง / รออนุมัติ):</span>
                    <span className="font-semibold text-[#2563EB]">
                      {formatMinutesThai(bd.approvedMinutes)} / {formatMinutesThai(bd.pendingMinutes)}
                    </span>
                  </div>
                  {selectedDay.info.att.mentorNote && (
                    <div className="text-[#475569] pt-1 border-t border-[#E6EAF2]">
                      <strong>ข้อความพี่เลี้ยง:</strong> {selectedDay.info.att.mentorNote}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1.5">
                    <Link
                      to={`/attendance?recordId=${selectedDay.info.att.id}`}
                      onClick={() => setSelectedDay(null)}
                      className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                    >
                      ดูรายละเอียด / ส่งคำขอแก้ไข <ExternalLink size={12} />
                    </Link>
                    {selectedDay.info.att.checkInLat && selectedDay.info.att.checkInLng && (
                      <a
                        href={`https://www.google.com/maps?q=${selectedDay.info.att.checkInLat},${selectedDay.info.att.checkInLng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#DB2777] font-semibold hover:underline"
                      >
                        เปิด Google Maps <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              );
            })()}

            {selectedDay.info.leave && (
              <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#9D174D]">
                    {LEAVE_TYPE_META[selectedDay.info.leave.leaveType]?.label ?? 'ใบลา'} •{' '}
                    {LEAVE_DURATION_LABELS[selectedDay.info.leave.durationType]}
                  </span>
                  <StatusText
                    tone={LEAVE_STATUS_META[getEffectiveLeaveStatus(selectedDay.info.leave)]?.tone ?? 'gray'}
                    label={
                      LEAVE_STATUS_META[getEffectiveLeaveStatus(selectedDay.info.leave)]?.label ??
                      selectedDay.info.leave.mentorStatus
                    }
                  />
                </div>
                <p className="text-[#475569]">{selectedDay.info.leave.reason}</p>
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedDay.info.leave!.id;
                    setSelectedDay(null);
                    openLeaveDetail(id);
                  }}
                  className="inline-flex items-center gap-1 text-[#DB2777] font-semibold hover:underline cursor-pointer"
                >
                  เปิดรายละเอียดใบลา <ExternalLink size={12} />
                </button>
              </div>
            )}

            {selectedDay.info.att && selectedDay.info.leave?.mentorStatus === 'approved' && (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C] flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>พบทั้งประวัติการลงเวลาและใบลาที่อนุมัติในวันเดียวกัน กรุณาตรวจสอบกับพี่เลี้ยงหรือครูนิเทศ</span>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Leave Detail Modal */}
      <Modal
        open={Boolean(activeLeave)}
        title="รายละเอียดใบลาฝึกงาน"
        onClose={closeLeaveDetail}
        maxWidth="max-w-2xl"
      >
        {activeLeave && (
          <div className="space-y-5 text-xs">
            {/* Header Summary */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EAF2]">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  src={activeLeaveStudent?.avatarUrl}
                  name={activeLeaveStudent?.fullName ?? 'นักศึกษา'}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033]">
                    {activeLeaveStudent?.fullName ?? 'นักศึกษา'}
                  </div>
                  <div className="text-[11px] text-[#5B677D]">
                    {activeLeaveStudent?.studentCode ? `รหัส ${activeLeaveStudent.studentCode} • ` : ''}
                    {activeLeaveStudent?.studyGroup ? `กลุ่มเรียน ${activeLeaveStudent.studyGroup}` : 'ไม่ระบุกลุ่มเรียน'}
                    {activeLeaveStudent?.department ? ` • สาขา${activeLeaveStudent.department}` : ''}
                    {activeLeaveCompanyName ? ` • ${activeLeaveCompanyName}` : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                        (LEAVE_TYPE_META[activeLeave.leaveType] ?? LEAVE_TYPE_META.other).badgeClass
                      }`}
                    >
                      {(LEAVE_TYPE_META[activeLeave.leaveType] ?? LEAVE_TYPE_META.other).label}
                    </span>
                    <span className="text-[11px] text-[#475569] bg-[#F1F5F9] px-2 py-0.5 rounded-md">
                      {LEAVE_DURATION_LABELS[activeLeave.durationType]}
                    </span>
                    <StatusText
                      tone={LEAVE_STATUS_META[getEffectiveLeaveStatus(activeLeave)]?.tone ?? 'gray'}
                      label={LEAVE_STATUS_META[getEffectiveLeaveStatus(activeLeave)]?.label ?? activeLeave.mentorStatus}
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#172033] font-semibold cursor-pointer print:hidden"
              >
                <Printer size={14} className="text-[#2563EB]" /> ดาวน์โหลด PDF (A4)
              </button>
            </div>

            {/* Prominent Top Cancellation Request Review & Detail Box */}
            {shouldShowCancelSection && (() => {
              const effectiveCancelStatus: LeaveCancellationRequest['status'] = isPendingCancelState
                ? 'pending'
                : activeCancelRequest?.status ?? (activeLeave.isCancelled ? 'approved' : 'rejected');
              const cancelMeta = getCancelStatusMeta(effectiveCancelStatus);
              const cancelReviewer = activeCancelRequest?.reviewerId
                ? getProfileById(activeCancelRequest.reviewerId)
                : activeLeaveMentor;
              const origStatusKey = activeCancelRequest?.originalMentorStatus ?? activeLeave.mentorStatus;
              const origMeta = LEAVE_STATUS_META[origStatusKey] ?? {
                label: origStatusKey,
                tone: 'gray' as const,
              };
              const cancelRequestedAt =
                activeCancelRequest?.createdAt || latestCancelHistoryItem?.createdAt || '';
              const cancelReasonDisplay =
                activeCancelRequest?.reason ||
                latestCancelHistoryItem?.note ||
                'ไม่ได้ระบุเหตุผลเพิ่มเติม';

              return (
                <div
                  ref={cancelSectionRef}
                  className={`rounded-xl border-2 p-4 space-y-3 shadow-xs ${
                    effectiveCancelStatus === 'pending'
                      ? 'border-[#F59E0B] bg-gradient-to-br from-[#FFFBEB] via-white to-[#FDF2F8]'
                      : effectiveCancelStatus === 'approved'
                      ? 'border-[#BBF7D0] bg-[#F0FDF4]/80'
                      : 'border-[#FECACA] bg-[#FEF2F2]/80'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-sm text-[#172033] flex items-center gap-2">
                      <RotateCcw
                        size={16}
                        className={
                          effectiveCancelStatus === 'pending'
                            ? 'text-[#D97706]'
                            : effectiveCancelStatus === 'approved'
                            ? 'text-[#16A34A]'
                            : 'text-[#DC2626]'
                        }
                      />
                      {effectiveCancelStatus === 'pending'
                        ? 'คำขอยกเลิกใบลา (รอพี่เลี้ยงพิจารณา)'
                        : 'สรุปผลการขอยกเลิกใบลา'}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusText tone={cancelMeta.tone} label={cancelMeta.label} />
                      {effectiveCancelStatus === 'pending' && (
                        <button
                          type="button"
                          onClick={() => fetchDirectCancelForLeave(activeLeave.id)}
                          disabled={directCancelLoading}
                          className="p-1 rounded-md border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#475569] cursor-pointer"
                          title="โหลดข้อมูลคำขอยกเลิกล่าสุด"
                        >
                          <RefreshCw size={12} className={directCancelLoading ? 'animate-spin' : ''} />
                        </button>
                      )}
                    </div>
                  </div>

                  {directCancelError && (
                    <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C] flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle size={14} className="shrink-0" />
                        ไม่สามารถโหลดรายละเอียดคำขอยกเลิกจากฐานข้อมูลได้ ({directCancelError})
                      </span>
                      <button
                        type="button"
                        onClick={() => fetchDirectCancelForLeave(activeLeave.id)}
                        className="underline font-semibold cursor-pointer shrink-0"
                      >
                        ลองใหม่
                      </button>
                    </div>
                  )}

                  {/* Summary Fields Required for Mentor Review */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-lg border border-[#E6EAF2] bg-white p-3">
                    <div>
                      <div className="text-[10px] text-[#64748B]">ชื่อนักศึกษา</div>
                      <div className="font-semibold text-[#172033] mt-0.5">
                        {activeLeaveStudent?.fullName ?? 'นักศึกษา'}
                        {activeLeaveStudent?.studyGroup ? ` (${activeLeaveStudent.studyGroup})` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748B]">ประเภทใบลา</div>
                      <div className="font-semibold text-[#172033] mt-0.5">
                        {(LEAVE_TYPE_META[activeLeave.leaveType] ?? LEAVE_TYPE_META.other).label} •{' '}
                        {LEAVE_DURATION_LABELS[activeLeave.durationType]}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748B]">วันที่ลา</div>
                      <div className="font-semibold text-[#172033] mt-0.5">
                        {formatThaiDate(activeLeave.startDate)}
                        {activeLeave.endDate !== activeLeave.startDate ? ` – ${formatThaiDate(activeLeave.endDate)}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748B]">วันที่และเวลาที่ขอยกเลิก</div>
                      <div className="font-medium text-[#172033] mt-0.5">
                        {cancelRequestedAt
                          ? `${formatThaiDate(cancelRequestedAt)} ${formatThaiTime(cancelRequestedAt)} น.`
                          : 'กำลังดึงข้อมูลเวลา...'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748B]">สถานะใบลาเดิมก่อนขอยกเลิก</div>
                      <div className="font-semibold text-[#2563EB] mt-0.5">{origMeta.label}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#64748B]">จำนวนวันและชั่วโมงที่ได้รับผลกระทบ</div>
                      <div className="font-medium text-[#172033] mt-0.5">
                        {activeLeaveDaysInfo?.days ?? 0} วัน ({activeLeaveDaysInfo?.hours ?? 0} ชม.)
                      </div>
                    </div>
                    <div className="sm:col-span-2 pt-1.5 border-t border-[#F1F5F9]">
                      <div className="text-[10px] text-[#64748B]">เหตุผลที่ขอยกเลิก</div>
                      <div className="text-[#172033] mt-0.5 whitespace-pre-wrap font-medium">
                        {cancelReasonDisplay}
                      </div>
                    </div>
                    {activeCancelRequest?.reviewedAt && (
                      <>
                        <div>
                          <div className="text-[10px] text-[#64748B]">พี่เลี้ยงผู้พิจารณาคำขอยกเลิก</div>
                          <div className="font-medium text-[#172033] mt-0.5">
                            {cancelReviewer?.fullName ?? 'พี่เลี้ยงสถานประกอบการ'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#64748B]">วันและเวลาที่พิจารณา</div>
                          <div className="font-medium text-[#172033] mt-0.5">
                            {formatThaiDate(activeCancelRequest.reviewedAt)} {formatThaiTime(activeCancelRequest.reviewedAt)} น.
                          </div>
                        </div>
                      </>
                    )}
                    {activeCancelRequest?.reviewNote && (
                      <div className="sm:col-span-2 pt-1.5 border-t border-[#F1F5F9]">
                        <div className="text-[10px] text-[#64748B]">หมายเหตุจากพี่เลี้ยง (คำขอยกเลิก)</div>
                        <div className="text-[#172033] mt-0.5 font-medium whitespace-pre-wrap">
                          {activeCancelRequest.reviewNote}
                        </div>
                      </div>
                    )}
                    <div className="sm:col-span-2 pt-1.5 border-t border-[#F1F5F9]">
                      <div className="text-[10px] text-[#64748B]">การรับทราบของครูนิเทศ (คำขอยกเลิก)</div>
                      <div className="text-[#172033] mt-0.5">
                        {!activeLeaveHasTeacher ? (
                          <span className="text-[#64748B]">ยังไม่มีครูนิเทศ</span>
                        ) : activeCancelRequest?.teacherAcknowledged ? (
                          <span className="text-[#15803D] font-semibold">
                            รับทราบแล้ว
                            {activeCancelRequest.teacherAcknowledgedAt
                              ? ` (${formatThaiDate(activeCancelRequest.teacherAcknowledgedAt)} ${formatThaiTime(activeCancelRequest.teacherAcknowledgedAt)} น.)`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-[#94A3B8]">รอครูนิเทศรับทราบ</span>
                        )}
                        {activeCancelRequest?.teacherComment && (
                          <div className="mt-1 text-[#334155] whitespace-pre-wrap">
                            ความเห็นครูนิเทศ: {activeCancelRequest.teacherComment}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Cancellation Evidence & Mentor Review Attachment Previews */}
                  {(activeCancelRequest?.evidencePath || activeCancelRequest?.reviewAttachmentPath) && (
                    <div className="space-y-2">
                      {cancelEvidenceLoading && (
                        <div className="text-[#64748B] flex items-center gap-2">
                          <Loader2 size={13} className="animate-spin text-[#D97706]" /> กำลังโหลดลิงก์ไฟล์แนบอย่างปลอดภัย...
                        </div>
                      )}
                      {cancelEvidenceError && (
                        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C]">
                          {cancelEvidenceError}
                        </div>
                      )}
                      {activeCancelRequest?.evidencePath && signedCancelEvidenceUrl && (
                        <div className="rounded-lg border border-[#E6EAF2] bg-white p-2.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[#172033] inline-flex items-center gap-1">
                              <Paperclip size={12} className="text-[#2563EB]" />
                              หลักฐานจากนักศึกษา: {activeCancelRequest.evidenceName || 'ไฟล์แนบ'}
                            </span>
                            <div className="flex items-center gap-2.5">
                              {isImageFile(
                                activeCancelRequest.evidenceMime,
                                activeCancelRequest.evidenceName,
                                activeCancelRequest.evidencePath
                              ) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      url: signedCancelEvidenceUrl,
                                      title: activeCancelRequest.evidenceName || 'หลักฐานคำขอยกเลิก',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[#DB2777] font-semibold hover:underline cursor-pointer"
                                >
                                  <ZoomIn size={12} /> ขยายรูป
                                </button>
                              )}
                              <a
                                href={signedCancelEvidenceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                              >
                                <Download size={12} /> เปิด/ดาวน์โหลด
                              </a>
                            </div>
                          </div>
                          {isImageFile(
                            activeCancelRequest.evidenceMime,
                            activeCancelRequest.evidenceName,
                            activeCancelRequest.evidencePath
                          ) && (
                            <img
                              src={signedCancelEvidenceUrl}
                              alt="หลักฐานคำขอยกเลิก"
                              onClick={() =>
                                setLightbox({
                                  url: signedCancelEvidenceUrl,
                                  title: activeCancelRequest.evidenceName || 'หลักฐานคำขอยกเลิก',
                                })
                              }
                              className="max-h-40 rounded border border-[#E6EAF2] object-contain cursor-zoom-in"
                            />
                          )}
                        </div>
                      )}
                      {activeCancelRequest?.reviewAttachmentPath && signedCancelReviewUrl && (
                        <div className="rounded-lg border border-[#FBCFE8] bg-white p-2.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[#9D174D] inline-flex items-center gap-1">
                              <Paperclip size={12} className="text-[#DB2777]" />
                              ไฟล์ตอบกลับจากพี่เลี้ยง: {activeCancelRequest.reviewAttachmentName || 'ไฟล์แนบ'}
                            </span>
                            <div className="flex items-center gap-2.5">
                              {isImageFile(
                                activeCancelRequest.reviewAttachmentMime,
                                activeCancelRequest.reviewAttachmentName,
                                activeCancelRequest.reviewAttachmentPath
                              ) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      url: signedCancelReviewUrl,
                                      title: activeCancelRequest.reviewAttachmentName || 'ไฟล์ตอบกลับคำขอยกเลิก',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[#DB2777] font-semibold hover:underline cursor-pointer"
                                >
                                  <ZoomIn size={12} /> ขยายรูป
                                </button>
                              )}
                              <a
                                href={signedCancelReviewUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                              >
                                <Download size={12} /> เปิด/ดาวน์โหลด
                              </a>
                            </div>
                          </div>
                          {isImageFile(
                            activeCancelRequest.reviewAttachmentMime,
                            activeCancelRequest.reviewAttachmentName,
                            activeCancelRequest.reviewAttachmentPath
                          ) && (
                            <img
                              src={signedCancelReviewUrl}
                              alt="ไฟล์ตอบกลับคำขอยกเลิก"
                              onClick={() =>
                                setLightbox({
                                  url: signedCancelReviewUrl,
                                  title: activeCancelRequest.reviewAttachmentName || 'ไฟล์ตอบกลับคำขอยกเลิก',
                                })
                              }
                              className="max-h-40 rounded border border-[#FBCFE8] object-contain cursor-zoom-in"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Mentor Review Cancel Request Controls (ALWAYS visible when pending & matched mentor) */}
                  {canMentorReviewCancel && (
                    <div className="rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] p-3.5 space-y-3">
                      <div className="font-semibold text-[#9D174D]">
                        พิจารณาคำขอยกเลิกใบลา (พี่เลี้ยงสถานประกอบการ)
                      </div>
                      <p className="text-[11px] text-[#831843]">
                        การอนุมัติ/ไม่อนุมัติใบลาเดิมจะถูกระงับไว้ชั่วคราว กรุณาพิจารณาคำขอยกเลิกใบลานี้ก่อน
                      </p>
                      {!activeCancelRequest && directCancelLoading && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[#475569]">
                          <Loader2 size={13} className="animate-spin text-[#2563EB]" /> กำลังซิงก์ข้อมูลคำขอยกเลิกล่าสุด...
                        </div>
                      )}
                      {cancelReviewError && (
                        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C] flex items-center gap-2">
                          <AlertTriangle size={14} className="shrink-0" />
                          <span>{cancelReviewError}</span>
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-medium text-[#172033] mb-1">
                          หมายเหตุจากพี่เลี้ยง (บังคับระบุเหตุผลกรณีไม่อนุมัติการยกเลิก)
                        </label>
                        <textarea
                          rows={2}
                          value={cancelReviewNote}
                          onChange={(e) => {
                            setCancelReviewNote(e.target.value);
                            if (cancelReviewError) setCancelReviewError(null);
                          }}
                          placeholder="พิมพ์หมายเหตุหรือเหตุผลการพิจารณาคำขอยกเลิก..."
                          className="w-full rounded-lg border border-[#F9A8D4] px-3 py-2 text-xs bg-white"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            ref={cancelReviewFileRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              const err = validateUploadFile(f, ALLOWED_LEAVE_MIME);
                              if (err) {
                                toast('error', err);
                                e.target.value = '';
                                return;
                              }
                              setCancelReviewFile(f);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => cancelReviewFileRef.current?.click()}
                            className="inline-flex items-center gap-1 text-[#9D174D] hover:underline font-medium cursor-pointer truncate max-w-[200px]"
                          >
                            <Paperclip size={13} className="shrink-0" />
                            {cancelReviewFile ? cancelReviewFile.name : 'แนบรูป/เอกสาร (ไม่บังคับ)'}
                          </button>
                          {cancelReviewFile && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelReviewFile(null);
                                if (cancelReviewFileRef.current) cancelReviewFileRef.current.value = '';
                              }}
                              className="text-[#DC2626] hover:underline font-semibold cursor-pointer shrink-0"
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleMentorCancelDecision('approved')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shadow-xs"
                          >
                            {actionBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                            อนุมัติการยกเลิก
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleMentorCancelDecision('rejected')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shadow-xs"
                          >
                            {actionBusy ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                            ไม่อนุมัติการยกเลิก
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Read-only notice for Admin when cancel request is pending */}
                  {isAdmin && currentUser.role !== 'mentor' && effectiveCancelStatus === 'pending' && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[11px] text-[#1E40AF]">
                      โหมดตรวจสอบสำหรับผู้ดูแลระบบ — สามารถตรวจสอบข้อมูลและประวัติทั้งหมดได้ โดยไม่สามารถอนุมัติหรือไม่อนุมัติคำขอยกเลิกแทนพี่เลี้ยงได้
                    </div>
                  )}

                  {/* Teacher Acknowledge Cancel Request (NO Approve/Reject) */}
                  {canTeacherAckCancel && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 space-y-2">
                      <div className="font-semibold text-[#1E40AF]">
                        รับทราบผลการยกเลิกใบลา (ครูนิเทศไม่สามารถอนุมัติ/ไม่อนุมัติคำขอยกเลิกแทนพี่เลี้ยงได้)
                      </div>
                      <textarea
                        rows={2}
                        value={teacherCancelComment}
                        onChange={(e) => setTeacherCancelComment(e.target.value)}
                        placeholder="ความเห็นเพิ่มเติมจากครูนิเทศ (ไม่บังคับ)..."
                        className="w-full rounded-lg border border-[#BFDBFE] px-3 py-2 text-xs bg-white"
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleTeacherCancelAck}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer"
                      >
                        <CheckCircle2 size={14} />
                        {activeCancelRequest?.teacherAcknowledged ? 'อัปเดตความเห็นครูนิเทศ' : 'รับทราบผลการยกเลิก'}
                      </button>
                    </div>
                  )}

                  {activeLeaveCancelRequests.length > 1 && (
                    <div className="pt-2 border-t border-[#E6EAF2] space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#92400E]">ประวัติคำขอยกเลิกก่อนหน้า</div>
                      {activeLeaveCancelRequests.slice(1).map((prev) => {
                        const pm = getCancelStatusMeta(prev.status);
                        return (
                          <div
                            key={prev.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white border border-[#E6EAF2] px-2.5 py-1.5 text-[11px]"
                          >
                            <div>
                              <span className="font-medium text-[#172033]">
                                {formatThaiDate(prev.createdAt)} {formatThaiTime(prev.createdAt)}
                              </span>
                              {prev.reviewNote && <span className="text-[#475569]"> • {prev.reviewNote}</span>}
                            </div>
                            <StatusText tone={pm.tone} label={pm.label} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Attendance Conflict Banner */}
            {activeLeave.hasAttendanceConflict && (
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-[#B91C1C] flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">แจ้งเตือนข้อมูลซ้อนทับกับการลงเวลาฝึกงาน</div>
                  <p className="mt-0.5">{activeLeave.conflictNote || 'พบประวัติเช็กอิน/เช็กเอาต์ในช่วงวันที่ขอลา'}</p>
                </div>
              </div>
            )}

            {/* Core Leave Information */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3.5">
              <div>
                <div className="text-[11px] text-[#64748B]">ช่วงวันที่ลา</div>
                <div className="font-semibold text-[#172033] mt-0.5">
                  {formatThaiDate(activeLeave.startDate)}
                  {activeLeave.endDate !== activeLeave.startDate ? ` – ${formatThaiDate(activeLeave.endDate)}` : ''}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">จำนวนวันและชั่วโมงที่คำนวณ</div>
                <div className="font-semibold text-[#2563EB] mt-0.5">
                  {activeLeaveDaysInfo?.days ?? 0} วัน ({activeLeaveDaysInfo?.hours ?? 0} ชั่วโมง)
                </div>
                {activeLeave.mentorStatus !== 'approved' && !activeLeave.isCancelled && (
                  <div className="text-[10px] text-[#B45309] mt-0.5">
                    * ยังไม่นับเป็นวันลาสะสมจนกว่าพี่เลี้ยงจะอนุมัติ
                  </div>
                )}
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">วันและเวลาที่ยื่นใบลา</div>
                <div className="font-medium text-[#172033] mt-0.5">
                  {formatThaiDate(activeLeave.createdAt)} เวลา {formatThaiTime(activeLeave.createdAt)} น.
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">รหัสนักศึกษา / สาขาวิชา</div>
                <div className="font-medium text-[#172033] mt-0.5">
                  {activeLeaveStudent?.studentCode || '—'} • {activeLeaveStudent?.department || '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">พี่เลี้ยงผู้พิจารณา</div>
                <div className="font-medium text-[#172033] mt-0.5">
                  {activeLeaveMentor?.fullName ?? 'ยังไม่ได้จับคู่'}
                  {activeLeave.mentorReviewedAt && (
                    <span className="block text-[10px] text-[#64748B]">
                      พิจารณาเมื่อ {formatThaiDate(activeLeave.mentorReviewedAt)} {formatThaiTime(activeLeave.mentorReviewedAt)}
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">ครูนิเทศ</div>
                <div className="font-medium text-[#172033] mt-0.5">
                  {activeLeaveHasTeacher ? (
                    <>
                      {activeLeaveTeacher?.fullName ?? 'ครูนิเทศที่จับคู่แล้ว'}{' '}
                      <span className={activeLeave.teacherAcknowledged ? 'text-[#15803D] font-semibold' : 'text-[#94A3B8]'}>
                        • {activeLeave.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#64748B]">ยังไม่มีครูนิเทศ</span>
                  )}
                </div>
              </div>
              <div className="sm:col-span-2">
                <div className="text-[11px] text-[#64748B]">เหตุผลการลา</div>
                <div className="text-[#172033] mt-0.5 whitespace-pre-wrap">{activeLeave.reason}</div>
              </div>
              {activeLeave.contactInfo && (
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-[#64748B]">ข้อมูลติดต่อระหว่างลา</div>
                  <div className="text-[#172033] mt-0.5">{activeLeave.contactInfo}</div>
                </div>
              )}
              {activeLeave.mentorNote && (
                <div className="sm:col-span-2 pt-2 border-t border-[#E6EAF2]">
                  <div className="text-[11px] text-[#64748B]">หมายเหตุจากพี่เลี้ยง</div>
                  <div className="text-[#172033] mt-0.5 font-medium">{activeLeave.mentorNote}</div>
                </div>
              )}
              {activeLeave.teacherComment && (
                <div className="sm:col-span-2 pt-2 border-t border-[#E6EAF2]">
                  <div className="text-[11px] text-[#64748B]">ความเห็นจากครูนิเทศ</div>
                  <div className="text-[#172033] mt-0.5 font-medium">{activeLeave.teacherComment}</div>
                </div>
              )}
            </div>

            {/* Secure Private Evidence Preview with Lightbox Zoom */}
            {activeLeave.evidencePath && (
              <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                    <Paperclip size={14} className="text-[#2563EB]" />
                    หลักฐานประกอบการลา ({activeLeave.evidenceName || 'ไฟล์แนบ'})
                  </div>
                  {signedEvidenceUrl && (
                    <div className="flex items-center gap-3">
                      {((activeLeave.evidenceMimeType || '').startsWith('image/') ||
                        /\.(jpg|jpeg|png|webp)$/i.test(activeLeave.evidenceName || activeLeave.evidencePath)) && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightbox({
                              url: signedEvidenceUrl,
                              title: activeLeave.evidenceName || 'หลักฐานประกอบการลา',
                            })
                          }
                          className="inline-flex items-center gap-1 text-[#DB2777] font-semibold hover:underline cursor-pointer"
                        >
                          <ZoomIn size={13} /> ขยายรูปภาพ
                        </button>
                      )}
                      <a
                        href={signedEvidenceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                      >
                        <Download size={13} /> เปิด/ดาวน์โหลด
                      </a>
                    </div>
                  )}
                </div>
                {evidenceLoading ? (
                  <div className="text-[#64748B] flex items-center gap-2 py-2">
                    <Loader2 size={14} className="animate-spin text-[#2563EB]" />
                    กำลังสร้างลิงก์เข้าถึงไฟล์ที่ปลอดภัย...
                  </div>
                ) : evidenceError ? (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-[#B91C1C]">
                    {evidenceError}
                  </div>
                ) : signedEvidenceUrl ? (
                  (activeLeave.evidenceMimeType || '').startsWith('image/') ||
                  /\.(jpg|jpeg|png|webp)$/i.test(activeLeave.evidenceName || activeLeave.evidencePath) ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          url: signedEvidenceUrl,
                          title: activeLeave.evidenceName || 'หลักฐานประกอบการลา',
                        })
                      }
                      className="block w-full group relative rounded-lg overflow-hidden border border-[#E6EAF2] bg-[#F8FAFC] cursor-zoom-in"
                    >
                      <img
                        src={signedEvidenceUrl}
                        alt={activeLeave.evidenceName || 'หลักฐานการลา'}
                        className="max-h-72 w-full object-contain"
                      />
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white opacity-90 group-hover:opacity-100">
                        <ZoomIn size={12} /> คลิกเพื่อขยาย
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-3 text-[#334155]">
                      <span className="inline-flex items-center gap-2">
                        <FileText size={18} className="text-[#DC2626]" />
                        เอกสาร PDF ปลอดภัย — กดปุ่มเปิดเอกสารเพื่อดูไฟล์
                      </span>
                      <a
                        href={signedEvidenceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold shrink-0 hover:bg-[#1D4ED8]"
                      >
                        เปิดเอกสาร
                      </a>
                    </div>
                  )
                ) : null}
              </div>
            )}

            {/* Student Edit / Request Cancel Controls (Pending AND Approved Leaves) */}
            {(canStudentEdit || canStudentRequestCancel || (isStudent && activeLeave.studentId === currentUser.id && activeLeave.cancelRequestStatus === 'pending' && !activeLeave.isCancelled)) && (
              <div className="rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#172033]">การจัดการใบลาของคุณ</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {canStudentEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditMode((v) => !v);
                          setCancelConfirmOpen(false);
                          setCancelRequestError(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-white text-[#2563EB] font-semibold cursor-pointer hover:bg-[#EFF6FF]"
                      >
                        <Pencil size={13} /> {editMode ? 'ปิดฟอร์มแก้ไข' : 'แก้ไขใบลา'}
                      </button>
                    )}
                    {canStudentRequestCancel && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelConfirmOpen((v) => !v);
                          setEditMode(false);
                          setCancelRequestError(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] bg-white text-[#DC2626] font-semibold cursor-pointer hover:bg-[#FEF2F2]"
                      >
                        <X size={13} /> ขอยกเลิกใบลา
                      </button>
                    )}
                  </div>
                </div>

                {activeLeave.cancelRequestStatus === 'pending' && !activeLeave.isCancelled && (
                  <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[#92400E] flex items-start gap-2">
                    <Clock size={14} className="shrink-0 mt-0.5 text-[#D97706]" />
                    <span>
                      ส่งคำขอยกเลิกใบลาแล้ว กำลังรอพี่เลี้ยงพิจารณา (ไม่สามารถส่งคำขอซ้ำหรือแก้ไขใบลาได้จนกว่าจะพิจารณาเสร็จสิ้น)
                    </span>
                  </div>
                )}

                {editMode && canStudentEdit && (
                  <form onSubmit={handleStudentEdit} className="space-y-2.5 pt-2 border-t border-[#E6EAF2]">
                    <textarea
                      required
                      rows={2}
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="เหตุผลการลา..."
                      className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                    />
                    <input
                      type="text"
                      value={editContact}
                      onChange={(e) => setEditContact(e.target.value)}
                      placeholder="ข้อมูลติดต่อระหว่างลา"
                      className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                    />
                    <input
                      type="text"
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      placeholder="หมายเหตุการแก้ไข (เช่น แจ้งรายละเอียดเพิ่มเติม)"
                      className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer"
                    >
                      {actionBusy ? 'กำลังบันทึก...' : 'บันทึกและส่งพิจารณาใหม่'}
                    </button>
                  </form>
                )}

                {cancelConfirmOpen && canStudentRequestCancel && (
                  <div className="space-y-3 pt-2.5 border-t border-[#FECACA]">
                    <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-[#92400E] space-y-1">
                      <p className="font-semibold">ยืนยันการส่งคำขอยกเลิกใบลานี้หรือไม่?</p>
                      <p className="text-[11px]">
                        {activeLeave.mentorStatus === 'approved'
                          ? 'ใบลานี้ได้รับอนุมัติแล้ว คำขอของคุณจะถูกส่งไปยังพี่เลี้ยงเพื่อพิจารณาอนุมัติการยกเลิก เมื่ออนุมัติแล้วระบบจะคืนวันบนปฏิทินและปรับลดวันลาสะสมโดยไม่ลบประวัติเดิม'
                          : 'คำขอยกเลิกจะถูกส่งไปยังพี่เลี้ยงเพื่อพิจารณาอนุมัติ นักศึกษาไม่สามารถอนุมัติการยกเลิกด้วยตนเองได้ และประวัติใบลาเดิมจะถูกเก็บรักษาไว้'}
                      </p>
                    </div>
                    {cancelRequestError && (
                      <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C] flex items-center gap-2">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span>{cancelRequestError}</span>
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-medium text-[#172033] mb-1">
                        เหตุผลที่ขอยกเลิก (ไม่บังคับ)
                      </label>
                      <textarea
                        rows={2}
                        value={cancelNote}
                        onChange={(e) => setCancelNote(e.target.value)}
                        placeholder="เช่น หายป่วยแล้ว สามารถมาปฏิบัติงานได้ตามปกติ..."
                        className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-[11px] font-medium text-[#172033]">
                        แนบหลักฐานประกอบการขอยกเลิก (ไม่บังคับ — JPG, PNG, WEBP หรือ PDF ไม่เกิน 5 MB)
                      </label>
                      <input
                        ref={cancelFileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const err = validateUploadFile(f, ALLOWED_LEAVE_MIME);
                          if (err) {
                            toast('error', err);
                            e.target.value = '';
                            return;
                          }
                          setCancelFile(f);
                        }}
                      />
                      {!cancelFile ? (
                        <button
                          type="button"
                          onClick={() => cancelFileRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-[#CBD5E1] bg-white hover:border-[#2563EB] text-[#475569] font-medium cursor-pointer"
                        >
                          <Paperclip size={13} className="text-[#2563EB]" /> เลือกรูปภาพหรือเอกสาร PDF
                        </button>
                      ) : (
                        <div className="rounded-lg border border-[#E6EAF2] bg-white p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-[#172033]">{cancelFile.name}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setCancelFile(null);
                                if (cancelFileRef.current) cancelFileRef.current.value = '';
                              }}
                              className="text-[#DC2626] hover:underline font-semibold cursor-pointer shrink-0"
                            >
                              ลบไฟล์
                            </button>
                          </div>
                          {cancelFilePreviewUrl && (
                            <img
                              src={cancelFilePreviewUrl}
                              alt="ตัวอย่างหลักฐานคำขอยกเลิก"
                              className="max-h-36 rounded border border-[#E6EAF2] object-contain"
                            />
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleStudentCancelRequest}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white font-semibold cursor-pointer"
                      >
                        {actionBusy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        {actionBusy ? 'กำลังส่งคำขอ...' : 'ส่งคำขอยกเลิกใบลา'}
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => {
                          setCancelConfirmOpen(false);
                          setCancelRequestError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#E6EAF2] bg-white text-[#475569] font-medium cursor-pointer"
                      >
                        ยกเลิกการส่งคำขอ
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Original Leave Review Panel (automatically restored if cancel request is rejected!) */}

            {/* Mentor Review Panel */}
            {canMentorReview && (
              <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3.5 space-y-3">
                <div className="font-semibold text-[#9D174D]">การพิจารณาของพี่เลี้ยงสถานประกอบการ</div>
                {mentorReviewError && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#B91C1C] flex items-center gap-2">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span>{mentorReviewError}</span>
                  </div>
                )}
                <textarea
                  rows={2}
                  value={mentorNote}
                  onChange={(e) => {
                    setMentorNote(e.target.value);
                    if (mentorReviewError) setMentorReviewError(null);
                  }}
                  placeholder="พิมพ์ข้อความตอบกลับด้วยตนเอง (บังคับระบุเหตุผลกรณีไม่อนุมัติหรือขอข้อมูลเพิ่มเติม)..."
                  className="w-full rounded-lg border border-[#F9A8D4] px-3 py-2 text-xs bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      ref={mentorFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const err = validateUploadFile(f, ALLOWED_LEAVE_MIME);
                        if (err) {
                          toast('error', err);
                          e.target.value = '';
                          return;
                        }
                        setMentorFile(f);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => mentorFileRef.current?.click()}
                      className="inline-flex items-center gap-1 text-[#9D174D] hover:underline font-medium cursor-pointer truncate max-w-[200px]"
                    >
                      <Paperclip size={13} className="shrink-0" /> {mentorFile ? mentorFile.name : 'แนบรูป/เอกสาร (ไม่บังคับ)'}
                    </button>
                    {mentorFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setMentorFile(null);
                          if (mentorFileRef.current) mentorFileRef.current.value = '';
                        }}
                        className="text-[#DC2626] hover:underline font-semibold cursor-pointer shrink-0"
                        aria-label="ลบไฟล์แนบ"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('approved')}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white font-semibold cursor-pointer"
                    >
                      {actionBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} อนุมัติใบลา
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('revision_requested')}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-60 text-white font-semibold cursor-pointer"
                    >
                      {actionBusy ? <Loader2 size={14} className="animate-spin" /> : <Info size={14} />} ขอข้อมูลเพิ่มเติม
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('rejected')}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-60 text-white font-semibold cursor-pointer"
                    >
                      {actionBusy ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />} ไม่อนุมัติใบลา
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Teacher Acknowledge Panel (NO Approve/Reject) */}
            {canTeacherAck && (
              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2.5">
                <div className="font-semibold text-[#1E40AF]">
                  การรับทราบของครูนิเทศ (ครูนิเทศไม่สามารถอนุมัติ/ไม่อนุมัติแทนพี่เลี้ยงได้)
                </div>
                <textarea
                  rows={2}
                  value={teacherComment}
                  onChange={(e) => setTeacherComment(e.target.value)}
                  placeholder="บันทึกความเห็นหรือคำแนะนำเพิ่มเติมถึงนักศึกษา (ไม่บังคับ)..."
                  className="w-full rounded-lg border border-[#BFDBFE] px-3 py-2 text-xs bg-white"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleTeacherAck}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  {activeLeave.teacherAcknowledged ? 'อัปเดตความเห็นครูนิเทศ' : 'รับทราบใบลา'}
                </button>
              </div>
            )}

            {/* In-Leave Conversation & Late Attachment */}
            <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-3">
              <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                <MessageSquare size={15} className="text-[#DB2777]" />
                ข้อความและหลักฐานเพิ่มเติมในใบลา ({activeLeaveMessages.length})
              </div>

              {activeLeaveMessages.length === 0 ? (
                <div className="text-[#64748B] py-2">ยังไม่มีข้อความโต้ตอบเพิ่มเติม</div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {activeLeaveMessages.map((m) => {
                    const sender = getProfileById(m.senderId);
                    const mine = m.senderId === currentUser.id;
                    return (
                      <div
                        key={m.id}
                        className={`rounded-lg border p-2.5 ${
                          mine ? 'border-[#BFDBFE] bg-[#EFF6FF]' : 'border-[#E6EAF2] bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-semibold text-[#172033]">
                            {sender?.fullName ?? 'ผู้ใช้งาน'} ({getRoleLabelThai(m.senderRole)})
                          </span>
                          <span className="text-[10px] text-[#64748B]">
                            {formatThaiDate(m.createdAt)} {formatThaiTime(m.createdAt)}
                          </span>
                        </div>
                        <p className="text-[#334155] whitespace-pre-wrap">{m.body}</p>
                        {m.attachmentPath && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-3">
                            {signedMsgUrls[m.id] ? (
                              <>
                                {((m.attachmentMime || '').startsWith('image/') ||
                                  /\.(jpg|jpeg|png|webp)$/i.test(m.attachmentName || m.attachmentPath)) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightbox({
                                        url: signedMsgUrls[m.id],
                                        title: m.attachmentName || 'รูปภาพแนบเพิ่มเติม',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[#DB2777] font-medium hover:underline cursor-pointer"
                                  >
                                    <ZoomIn size={12} /> ขยายรูปภาพ
                                  </button>
                                )}
                                <a
                                  href={signedMsgUrls[m.id]}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[#2563EB] font-medium hover:underline"
                                >
                                  <Paperclip size={12} /> {m.attachmentName || 'ดาวน์โหลดไฟล์แนบ'}
                                </a>
                              </>
                            ) : (
                              <span className="text-[#64748B]">ไฟล์แนบ: {m.attachmentName}</span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {canReplyInThread && (
                <form onSubmit={handleSendReply} className="space-y-2 pt-2 border-t border-[#E6EAF2]">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder="พิมพ์ข้อความตอบกลับ หรือแนบใบรับรองแพทย์/หลักฐานเพิ่มเติม..."
                      className="flex-1 rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                    />
                    <input
                      ref={replyFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const err = validateUploadFile(f, ALLOWED_LEAVE_MIME);
                        if (err) {
                          toast('error', err);
                          e.target.value = '';
                          return;
                        }
                        setReplyFile(f);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => replyFileRef.current?.click()}
                      className="px-2.5 py-2 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-[#475569] cursor-pointer"
                      aria-label="แนบไฟล์เพิ่มเติม"
                    >
                      <Paperclip size={15} />
                    </button>
                    <button
                      type="submit"
                      disabled={replyBusy}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer"
                    >
                      <Send size={13} /> ส่ง
                    </button>
                  </div>
                  {replyFile && (
                    <div className="flex items-center justify-between text-[11px] text-[#2563EB] bg-[#EFF6FF] rounded-md px-2.5 py-1">
                      <span className="truncate">ไฟล์ที่จะแนบ: {replyFile.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyFile(null);
                          if (replyFileRef.current) replyFileRef.current.value = '';
                        }}
                        className="text-[#DC2626] font-semibold cursor-pointer"
                      >
                        ลบ
                      </button>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Status Timeline */}
            <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-2.5">
              <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                <History size={15} className="text-[#2563EB]" />
                ประวัติการดำเนินการ (Timeline)
              </div>
              {activeLeaveHistory.length === 0 ? (
                <div className="text-[#64748B]">ยังไม่มีประวัติเพิ่มเติม</div>
              ) : (
                <ol className="space-y-2 border-l-2 border-[#DBEAFE] pl-3 ml-1.5">
                  {activeLeaveHistory.map((h) => {
                    const actor = h.actorId ? getProfileById(h.actorId) : undefined;
                    return (
                      <li key={h.id} className="relative">
                        <span className="absolute -left-[17px] top-1 w-2.5 h-2.5 rounded-full bg-[#2563EB] border-2 border-white" />
                        <div className="font-semibold text-[#172033]">{getHistoryEventLabel(h.eventType)}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {actor ? `${actor.fullName} • ` : ''}
                          {formatThaiDate(h.createdAt)} {formatThaiTime(h.createdAt)}
                        </div>
                        {h.note && <div className="text-[#334155] mt-0.5">{h.note}</div>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* KPI / Pending Approval Queue Modal */}
      <Modal
        open={Boolean(kpiModal)}
        title={kpiModal ? KPI_MODAL_TITLES[kpiModal].title : ''}
        onClose={closeKpiModal}
        maxWidth="max-w-2xl"
      >
        {kpiModal && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6EAF2]">
              <p className="text-[#5B677D]">{KPI_MODAL_TITLES[kpiModal].subtitle}</p>
              <div className="flex items-center gap-2">
                {(kpiModal === 'submitted' || kpiModal === 'cancel_pending') && (
                  <button
                    type="button"
                    onClick={() => setPendingSort((s) => (s === 'oldest' ? 'newest' : 'oldest'))}
                    className="px-2.5 py-1 rounded-lg border border-[#E6EAF2] bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#172033] font-medium cursor-pointer"
                  >
                    เรียง: {pendingSort === 'oldest' ? 'ส่งก่อนขึ้นก่อน' : 'ส่งล่าสุดขึ้นก่อน'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#334155] font-medium cursor-pointer"
                >
                  <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} /> รีเฟรช
                </button>
              </div>
            </div>

            {(kpiModal === 'days' || kpiModal === 'hours') && (
              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#1E40AF]">
                  <span>
                    ยอดรวมเฉพาะใบลาที่อนุมัติแล้ว: {kpiStats.totalDays} วัน ({kpiStats.totalHours} ชั่วโมง)
                  </span>
                  <span className="text-[11px] font-normal">เดือนนี้ {kpiStats.monthApprovedDays} วัน</span>
                </div>
                <p className="text-[11px] text-[#1E40AF]/80">
                  * ไม่นับใบลาที่รออนุมัติ ({kpiStats.pending} รายการ) ไม่อนุมัติ หรือยกเลิก และไม่นำชั่วโมงลาไปนับรวมเป็นชั่วโมงปฏิบัติงานจริง
                </p>
                {approvedBreakdownByStudent.length > 0 && (
                  <div className="overflow-x-auto pt-1">
                    <table className="w-full text-left bg-white rounded-lg border border-[#DBEAFE] overflow-hidden">
                      <thead className="bg-[#F8FAFC] text-[#5B677D]">
                        <tr>
                          <th className="py-1.5 px-3 font-semibold">นักศึกษา</th>
                          <th className="py-1.5 px-2 font-semibold text-right">จำนวนใบลา</th>
                          <th className="py-1.5 px-2 font-semibold text-right">วันลาสะสม</th>
                          <th className="py-1.5 px-3 font-semibold text-right">ชั่วโมงลาสะสม</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {approvedBreakdownByStudent.map((row) => {
                          const st = getProfileById(row.studentId);
                          return (
                            <tr key={row.studentId}>
                              <td className="py-1.5 px-3 font-medium text-[#172033]">
                                {st?.fullName ?? 'นักศึกษา'} {st?.studyGroup ? `(${st.studyGroup})` : ''}
                              </td>
                              <td className="py-1.5 px-2 text-right">{row.count}</td>
                              <td className="py-1.5 px-2 text-right font-semibold text-[#2563EB]">{row.days}</td>
                              <td className="py-1.5 px-3 text-right font-semibold text-[#7E22CE]">{row.hours}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {kpiModalRecords.length === 0 ? (
              <div className="py-10 text-center text-[#64748B] bg-[#F8FAFC] rounded-xl border border-[#E6EAF2]">
                ไม่มีรายการใบลาในหมวดนี้
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-1">
                {kpiModalRecords.map((lv) => {
                  const st = getProfileById(lv.studentId);
                  const mMatch = getActiveMentorMatch(lv.studentId);
                  const typeMeta = LEAVE_TYPE_META[lv.leaveType] ?? LEAVE_TYPE_META.other;
                  const effStatus = getEffectiveLeaveStatus(lv);
                  const statusMeta = LEAVE_STATUS_META[effStatus] ?? { label: effStatus, tone: 'gray' as const };
                  const metrics = getLeaveDaysDisplay(lv, getScheduledDailyHours(mMatch));
                  return (
                    <button
                      key={lv.id}
                      type="button"
                      onClick={() =>
                        openLeaveDetail(
                          lv.id,
                          kpiModal === 'cancel_pending' || kpiModal === 'cancel_teacher_ack' || kpiModal === 'cancelled'
                            ? 'cancel'
                            : undefined
                        )
                      }
                      className="w-full text-left rounded-xl border border-[#E6EAF2] hover:border-[#93C5FD] hover:bg-[#F8FAFC] p-3.5 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-start gap-2.5">
                        <UserAvatar src={st?.avatarUrl} name={st?.fullName ?? 'นักศึกษา'} size="sm" />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#172033]">{st?.fullName ?? 'นักศึกษา'}</span>
                            {st?.studentCode && (
                              <span className="text-[10px] text-[#475569] bg-[#F1F5F9] px-1.5 py-0.5 rounded">
                                {st.studentCode}
                              </span>
                            )}
                            {st?.studyGroup && (
                              <span className="text-[10px] text-[#475569] bg-[#F1F5F9] px-1.5 py-0.5 rounded">
                                {st.studyGroup}
                              </span>
                            )}
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${typeMeta.badgeClass}`}>
                              {typeMeta.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>
                              {formatThaiDate(lv.startDate)}
                              {lv.endDate !== lv.startDate ? ` – ${formatThaiDate(lv.endDate)}` : ''}
                            </span>
                            <span>{LEAVE_DURATION_LABELS[lv.durationType]}</span>
                            <span className="font-medium text-[#172033]">
                              {metrics.days} วัน ({metrics.hours} ชม.)
                            </span>
                            {lv.evidencePath && (
                              <span className="inline-flex items-center gap-0.5 text-[#2563EB]">
                                <Paperclip size={11} /> มีหลักฐาน
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#64748B] line-clamp-1">{lv.reason}</p>
                          <div className="text-[10px] text-[#94A3B8]">
                            ยื่นเมื่อ {formatThaiDate(lv.createdAt)} {formatThaiTime(lv.createdAt)} น.
                          </div>
                        </div>
                      </div>
                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0">
                        <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                        <span className="text-[11px] font-semibold text-[#2563EB]">
                          {isMentor && (lv.mentorStatus === 'submitted' || lv.cancelRequestStatus === 'pending')
                            ? 'เปิดพิจารณา →'
                            : 'ดูรายละเอียด →'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Evidence Image Zoom Lightbox Modal */}
      <Modal
        open={Boolean(lightbox)}
        title={lightbox?.title ?? 'หลักฐานประกอบการลา'}
        onClose={() => setLightbox(null)}
        maxWidth="max-w-4xl"
      >
        {lightbox && (
          <div className="space-y-3">
            <div className="bg-[#0F172A]/95 rounded-xl p-2 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img src={lightbox.url} alt={lightbox.title} className="max-h-[70vh] w-auto object-contain rounded" />
            </div>
            <div className="flex justify-end gap-2">
              <a
                href={lightbox.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
              >
                <Download size={14} /> เปิด/ดาวน์โหลดไฟล์ต้นฉบับ
              </a>
            </div>
          </div>
        )}
      </Modal>

      {/* Print-Only A4 Leave Slip */}
      {activeLeave && (
        <div className="hidden print:block p-8 text-[#0F172A] bg-white max-w-[210mm] mx-auto space-y-6">
          <div className="text-center border-b-2 border-[#0F172A] pb-4">
            <h1 className="text-xl font-bold">ใบลาการฝึกงาน — ระบบ Smart Internship</h1>
            <p className="text-sm mt-1">วิทยาลัยพณิชยการอินทราชัย</p>
          </div>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <strong>ชื่อ-สกุลนักศึกษา:</strong> {activeLeaveStudent?.fullName ?? '—'}
            </div>
            <div>
              <strong>รหัสนักศึกษา:</strong> {activeLeaveStudent?.studentCode ?? '—'}
            </div>
            <div>
              <strong>กลุ่มเรียน / สาขาวิชา:</strong> {activeLeaveStudent?.studyGroup ?? '—'} / {activeLeaveStudent?.department ?? '—'}
            </div>
            <div>
              <strong>สถานประกอบการ:</strong> {activeLeaveCompanyName || '—'}
            </div>
            <div>
              <strong>วันและเวลาที่ยื่นใบลา:</strong> {formatThaiDate(activeLeave.createdAt)} {formatThaiTime(activeLeave.createdAt)} น.
            </div>
            <div>
              <strong>ประเภทการลา:</strong>{' '}
              {(LEAVE_TYPE_META[activeLeave.leaveType] ?? LEAVE_TYPE_META.other).label} (
              {LEAVE_DURATION_LABELS[activeLeave.durationType]})
            </div>
            <div>
              <strong>ตั้งแต่วันที่:</strong> {formatThaiDate(activeLeave.startDate)}
            </div>
            <div>
              <strong>ถึงวันที่:</strong> {formatThaiDate(activeLeave.endDate)}
            </div>
            <div>
              <strong>จำนวนวันลา:</strong> {activeLeaveDaysInfo?.days ?? 0} วัน
            </div>
            <div>
              <strong>จำนวนชั่วโมงลา:</strong> {activeLeaveDaysInfo?.hours ?? 0} ชั่วโมง
            </div>
            <div className="col-span-2">
              <strong>เหตุผลการลา:</strong> {activeLeave.reason}
            </div>
            <div className="col-span-2">
              <strong>ข้อมูลติดต่อระหว่างลา:</strong> {activeLeave.contactInfo || '—'}
            </div>
            <div>
              <strong>สถานะพิจารณาพี่เลี้ยง:</strong>{' '}
              {LEAVE_STATUS_META[getEffectiveLeaveStatus(activeLeave)]?.label ?? activeLeave.mentorStatus}
              {activeLeave.cancelRequestStatus === 'rejected' && !activeLeave.isCancelled ? ' (ไม่อนุมัติคำขอยกเลิก)' : ''}
            </div>
            <div>
              <strong>สถานะครูนิเทศ:</strong>{' '}
              {activeLeaveHasTeacher ? (activeLeave.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ') : 'ยังไม่มีครูนิเทศ'}
            </div>
            <div className="col-span-2">
              <strong>หมายเหตุพี่เลี้ยง:</strong> {activeLeave.mentorNote || '—'}
            </div>
            <div className="col-span-2">
              <strong>ความเห็นครูนิเทศ:</strong> {activeLeave.teacherComment || '—'}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-6 pt-14 text-center text-xs">
            <div className="space-y-8">
              <div className="border-t border-[#334155] pt-2">ลงชื่อนักศึกษา</div>
              <div>({activeLeaveStudent?.fullName ?? '..............................'})</div>
            </div>
            <div className="space-y-8">
              <div className="border-t border-[#334155] pt-2">ลงชื่อพี่เลี้ยงสถานประกอบการ</div>
              <div>({activeLeaveMentor?.fullName ?? '..............................'})</div>
            </div>
            <div className="space-y-8">
              <div className="border-t border-[#334155] pt-2">ลงชื่อครูนิเทศ</div>
              <div>({activeLeaveTeacher?.fullName ?? '..............................'})</div>
            </div>
          </div>
          <div className="text-[11px] text-[#64748B] pt-4 text-right">
            พิมพ์เมื่อวันที่ {formatThaiDate(todayIso)} • รหัสใบลา: {activeLeave.id}
          </div>
        </div>
      )}
    </div>
  );
}

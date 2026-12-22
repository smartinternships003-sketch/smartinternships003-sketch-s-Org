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
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  X,
  XCircle,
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
import type { LeaveRequest, LeaveType } from '../types';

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
  return lv.mentorStatus;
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
    case 'mentor_approved':
      return 'พี่เลี้ยงอนุมัติใบลา';
    case 'mentor_rejected':
      return 'พี่เลี้ยงไม่อนุมัติใบลา';
    case 'mentor_revision_requested':
      return 'พี่เลี้ยงขอข้อมูลเพิ่มเติม';
    case 'teacher_acknowledged':
      return 'ครูนิเทศรับทราบใบลา';
    case 'message_added':
      return 'ส่งข้อความเพิ่มเติมในใบลา';
    default:
      return eventType;
  }
}

export function LeavePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    currentUser,
    activeRound,
    leaves,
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
    addLeaveMessage,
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
    'all' | 'submitted' | 'approved' | 'rejected' | 'revision_requested' | 'cancelled'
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

  // Leave Detail Modal
  const [activeLeaveId, setActiveLeaveId] = useState<string | null>(null);
  const [signedEvidenceUrl, setSignedEvidenceUrl] = useState<string | null>(null);
  const [signedMsgUrls, setSignedMsgUrls] = useState<Record<string, string>>({});

  // Student Edit / Cancel in detail modal
  const [editMode, setEditMode] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editNote, setEditNote] = useState('');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelNote, setCancelNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Mentor review state
  const [mentorNote, setMentorNote] = useState('');
  const [mentorFile, setMentorFile] = useState<File | null>(null);
  const mentorFileRef = useRef<HTMLInputElement>(null);

  // Teacher acknowledge state
  const [teacherComment, setTeacherComment] = useState('');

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

  // Open leave detail when navigated via notification (?leaveId=...)
  useEffect(() => {
    const qId = searchParams.get('leaveId');
    if (qId && leaves.some((l) => l.id === qId)) {
      setActiveLeaveId(qId);
    }
  }, [searchParams, leaves]);

  // Keep endDate synced for half-day leave
  useEffect(() => {
    if (durationType !== 'full_day' && endDate !== startDate) {
      setEndDate(startDate);
    }
  }, [durationType, startDate, endDate]);

  // Role-visible leaves
  const visibleLeaves = useMemo(() => {
    if (!currentUser) return [];
    const list = [...leaves].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (isAdmin) return list;
    if (isStudent) return list.filter((l) => l.studentId === currentUser.id);
    if (isMentor) {
      const matchedIds = new Set(
        mentorMatches.filter((m) => m.mentorId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
      );
      return list.filter((l) => l.mentorId === currentUser.id || matchedIds.has(l.studentId));
    }
    if (isTeacher) {
      const matchedIds = new Set(
        teacherMatches.filter((m) => m.teacherId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
      );
      return list.filter((l) => l.teacherId === currentUser.id || matchedIds.has(l.studentId));
    }
    return [];
  }, [currentUser, leaves, isAdmin, isStudent, isMentor, isTeacher, mentorMatches, teacherMatches]);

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

  // KPI metrics (excluding cancelled from totals)
  const kpiStats = useMemo(() => {
    const activeOnly = visibleLeaves.filter((l) => !l.isCancelled);
    const pending = activeOnly.filter((l) => l.mentorStatus === 'submitted').length;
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

    return {
      total: activeOnly.length,
      cancelled: visibleLeaves.filter((l) => l.isCancelled).length,
      pending,
      approved,
      rejected,
      revision,
      totalDays: Math.round(totalDays * 100) / 100,
      totalHours: Math.round(totalHours * 100) / 100,
      monthApprovedDays: Math.round(monthApprovedDays * 100) / 100,
      teacherPendingAck: activeOnly.filter((l) => l.mentorStatus === 'approved' && !l.teacherAcknowledged).length,
    };
  }, [visibleLeaves, getActiveMentorMatch, calYear, calMonth]);

  // Filtered leaves list
  const filteredLeaves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleLeaves.filter((l) => {
      const status = getEffectiveLeaveStatus(l);
      if (filterType !== 'all' && l.leaveType !== filterType) return false;
      if (filterStatus !== 'all' && status !== filterStatus) return false;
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

  useEffect(() => {
    let cancelled = false;
    setSignedEvidenceUrl(null);
    if (!activeLeave?.evidencePath || !supabase) return;
    supabase.storage
      .from(STORAGE_BUCKETS.leaveEvidence)
      .createSignedUrl(activeLeave.evidencePath, 3600)
      .then(({ data }) => {
        if (!cancelled && data?.signedUrl) setSignedEvidenceUrl(data.signedUrl);
      })
      .catch(() => {
        // Ignore if file path is legacy or unavailable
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

  // Reset modal forms when switching active leave
  useEffect(() => {
    setEditMode(false);
    setCancelConfirmOpen(false);
    setCancelNote('');
    setMentorNote('');
    setMentorFile(null);
    setTeacherComment(activeLeave?.teacherComment ?? '');
    setReplyBody('');
    setReplyFile(null);
    if (activeLeave) {
      setEditReason(activeLeave.reason ?? '');
      setEditContact(activeLeave.contactInfo ?? '');
      setEditNote('');
    }
  }, [activeLeave?.id]);

  const openLeaveDetail = useCallback(
    (leaveId: string) => {
      setActiveLeaveId(leaveId);
      const next = new URLSearchParams(searchParams);
      next.set('leaveId', leaveId);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const closeLeaveDetail = useCallback(() => {
    setActiveLeaveId(null);
    if (searchParams.has('leaveId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('leaveId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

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

  const handleStudentCancel = async () => {
    if (!activeLeave || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await updateOrCancelLeave(activeLeave.id, 'cancel', {
        note: cancelNote.trim() || 'นักศึกษายกเลิกใบลา',
      });
      if (res.ok) {
        setCancelConfirmOpen(false);
        setCancelNote('');
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleMentorDecision = async (status: 'approved' | 'rejected' | 'revision_requested') => {
    if (!activeLeave || actionBusy) return;
    if ((status === 'rejected' || status === 'revision_requested') && !mentorNote.trim()) {
      toast('warning', status === 'rejected' ? 'กรุณาระบุเหตุผลที่ไม่อนุมัติ' : 'กรุณาระบุข้อมูลเพิ่มเติมที่ต้องการ');
      return;
    }
    setActionBusy(true);
    try {
      const res = await mentorReviewLeave(activeLeave.id, status, mentorNote.trim(), mentorFile);
      if (res.ok) {
        setMentorNote('');
        setMentorFile(null);
        if (mentorFileRef.current) mentorFileRef.current.value = '';
      }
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

  const canStudentEditOrCancel =
    Boolean(activeLeave) &&
    isStudent &&
    activeLeave!.studentId === currentUser.id &&
    !activeLeave!.isCancelled &&
    activeLeave!.mentorStatus !== 'approved';

  const canMentorReview =
    Boolean(activeLeave) &&
    isMentor &&
    !activeLeave!.isCancelled &&
    (activeLeave!.mentorId === currentUser.id || activeLeaveMentorMatch?.mentorId === currentUser.id);

  const canTeacherAck =
    Boolean(activeLeave) &&
    isTeacher &&
    !activeLeave!.isCancelled &&
    (activeLeave!.teacherId === currentUser.id || activeLeaveTeacherMatch?.teacherId === currentUser.id);

  const canReplyInThread =
    Boolean(activeLeave) &&
    (isAdmin ||
      activeLeave!.studentId === currentUser.id ||
      activeLeave!.mentorId === currentUser.id ||
      activeLeaveMentorMatch?.mentorId === currentUser.id ||
      activeLeave!.teacherId === currentUser.id ||
      activeLeaveTeacherMatch?.teacherId === currentUser.id);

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
            isStudent && (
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
            )
          }
        />

        {/* Role-specific Alerts */}
        {isMentor && kpiStats.pending > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] px-4 py-3 text-sm text-[#9D174D]">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} className="shrink-0 text-[#DB2777]" />
              <span>
                คุณมีใบลารอพิจารณา <strong>{kpiStats.pending} รายการ</strong> กรุณาตรวจสอบและแจ้งผลการอนุมัติหรือขอข้อมูลเพิ่มเติม
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFilterStatus('submitted')}
              className="px-3 py-1.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              ดูรายการรออนุมัติ
            </button>
          </div>
        )}

        {isTeacher && kpiStats.teacherPendingAck > 0 && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-sm text-[#1E40AF]">
            <Info size={18} className="shrink-0 text-[#2563EB]" />
            <span>
              มีใบลาที่พี่เลี้ยงอนุมัติแล้วและรอครูนิเทศรับทราบ <strong>{kpiStats.teacherPendingAck} รายการ</strong> (ครูนิเทศมีสิทธิ์รับทราบและแสดงความเห็นเท่านั้น)
            </span>
          </div>
        )}

        {/* 7 KPI Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
          {[
            { label: 'ใบลาทั้งหมด', value: `${kpiStats.total}`, sub: kpiStats.cancelled > 0 ? `ยกเลิก ${kpiStats.cancelled}` : 'ไม่รวมยกเลิก', color: 'text-[#172033]' },
            { label: 'รออนุมัติ', value: `${kpiStats.pending}`, sub: 'รอพี่เลี้ยงตรวจ', color: 'text-[#B45309]' },
            { label: 'อนุมัติแล้ว', value: `${kpiStats.approved}`, sub: 'ยืนยันผลแล้ว', color: 'text-[#15803D]' },
            { label: 'ไม่อนุมัติ', value: `${kpiStats.rejected}`, sub: 'ไม่ผ่านการพิจารณา', color: 'text-[#B91C1C]' },
            { label: 'รอข้อมูลเพิ่มเติม', value: `${kpiStats.revision}`, sub: 'รอหลักฐาน/แก้ไข', color: 'text-[#BE185D]' },
            { label: 'วันลาสะสม', value: `${kpiStats.totalDays}`, sub: `เดือนนี้ ${kpiStats.monthApprovedDays} วัน`, color: 'text-[#2563EB]' },
            { label: 'ชั่วโมงลาสะสม', value: `${kpiStats.totalHours}`, sub: 'เฉพาะที่อนุมัติ', color: 'text-[#7E22CE]' },
          ].map((card) => (
            <div key={card.label} className="bg-white rounded-xl border border-[#E6EAF2] p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] font-medium text-[#5B677D]">{card.label}</div>
              <div className={`text-2xl font-bold mt-1 ${card.color}`}>{card.value}</div>
              <div className="text-[11px] text-[#8B97AD] mt-0.5">{card.sub}</div>
            </div>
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
                  e.target.value as 'all' | 'submitted' | 'approved' | 'rejected' | 'revision_requested' | 'cancelled'
                )
              }
              className="md:col-span-2 rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs text-[#172033] bg-white"
            >
              <option value="all">ทุกสถานะ</option>
              <option value="submitted">รออนุมัติ</option>
              <option value="approved">อนุมัติแล้ว</option>
              <option value="revision_requested">รอข้อมูลเพิ่มเติม</option>
              <option value="rejected">ไม่อนุมัติ</option>
              <option value="cancelled">ยกเลิกแล้ว</option>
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
                    <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                    <div className="text-[11px] text-[#5B677D]">
                      ครูนิเทศ:{' '}
                      <span className={lv.teacherAcknowledged ? 'text-[#15803D] font-semibold' : 'text-[#94A3B8]'}>
                        {lv.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}
                      </span>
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
                    {activeLeaveStudent?.studyGroup ? `กลุ่มเรียน ${activeLeaveStudent.studyGroup}` : 'ไม่ระบุกลุ่มเรียน'}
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
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">พี่เลี้ยงผู้พิจารณา</div>
                <div className="font-medium text-[#172033] mt-0.5">{activeLeaveMentor?.fullName ?? 'ยังไม่ได้จับคู่'}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">ครูนิเทศ</div>
                <div className="font-medium text-[#172033] mt-0.5">
                  {activeLeaveTeacher?.fullName ?? 'ยังไม่ได้จับคู่'}{' '}
                  {activeLeave.teacherAcknowledged && (
                    <span className="text-[#15803D] font-semibold">• รับทราบแล้ว</span>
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

            {/* Secure Private Evidence Preview */}
            {activeLeave.evidencePath && (
              <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                    <Paperclip size={14} className="text-[#2563EB]" />
                    หลักฐานประกอบการลา ({activeLeave.evidenceName || 'ไฟล์แนบ'})
                  </div>
                  {signedEvidenceUrl && (
                    <a
                      href={signedEvidenceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                    >
                      <Download size={13} /> เปิด/ดาวน์โหลด
                    </a>
                  )}
                </div>
                {signedEvidenceUrl ? (
                  (activeLeave.evidenceMimeType || '').startsWith('image/') ||
                  /\.(jpg|jpeg|png|webp)$/i.test(activeLeave.evidenceName || activeLeave.evidencePath) ? (
                    <img
                      src={signedEvidenceUrl}
                      alt={activeLeave.evidenceName || 'หลักฐานการลา'}
                      className="max-h-72 w-full object-contain rounded-lg border border-[#E6EAF2] bg-[#F8FAFC]"
                    />
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-3 text-[#334155]">
                      <FileText size={18} className="text-[#DC2626]" />
                      <span>เอกสาร PDF ปลอดภัย — กด “เปิด/ดาวน์โหลด” ด้านบนเพื่อดูไฟล์</span>
                    </div>
                  )
                ) : (
                  <div className="text-[#64748B]">กำลังสร้างลิงก์เข้าถึงไฟล์ที่ปลอดภัย...</div>
                )}
              </div>
            )}

            {/* Student Edit / Cancel Controls */}
            {canStudentEditOrCancel && (
              <div className="rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#172033]">การจัดการใบลาของคุณ</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditMode((v) => !v);
                        setCancelConfirmOpen(false);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-white text-[#2563EB] font-semibold cursor-pointer hover:bg-[#EFF6FF]"
                    >
                      <Pencil size={13} /> {editMode ? 'ปิดฟอร์มแก้ไข' : 'แก้ไขใบลา'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCancelConfirmOpen((v) => !v);
                        setEditMode(false);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] bg-white text-[#DC2626] font-semibold cursor-pointer hover:bg-[#FEF2F2]"
                    >
                      <X size={13} /> ยกเลิกใบลา
                    </button>
                  </div>
                </div>

                {editMode && (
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

                {cancelConfirmOpen && (
                  <div className="space-y-2.5 pt-2 border-t border-[#FECACA]">
                    <p className="text-[#B91C1C] font-medium">
                      ยืนยันการยกเลิกใบลานี้หรือไม่? ประวัติการยกเลิกจะถูกเก็บไว้เพื่อการตรวจสอบ
                    </p>
                    <input
                      type="text"
                      value={cancelNote}
                      onChange={(e) => setCancelNote(e.target.value)}
                      placeholder="เหตุผลที่ยกเลิก (ไม่บังคับ)"
                      className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleStudentCancel}
                        className="px-4 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold cursor-pointer"
                      >
                        {actionBusy ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิกใบลา'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelConfirmOpen(false)}
                        className="px-3 py-1.5 rounded-lg border border-[#E6EAF2] bg-white text-[#475569] font-medium cursor-pointer"
                      >
                        ไม่ยกเลิก
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Mentor Review Panel */}
            {canMentorReview && (
              <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3.5 space-y-2.5">
                <div className="font-semibold text-[#9D174D]">การพิจารณาของพี่เลี้ยงสถานประกอบการ</div>
                <textarea
                  rows={2}
                  value={mentorNote}
                  onChange={(e) => setMentorNote(e.target.value)}
                  placeholder="ระบุเหตุผล หมายเหตุ หรือข้อมูลเพิ่มเติมที่ต้องการ..."
                  className="w-full rounded-lg border border-[#F9A8D4] px-3 py-2 text-xs bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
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
                      className="inline-flex items-center gap-1 text-[#9D174D] hover:underline font-medium cursor-pointer"
                    >
                      <Paperclip size={13} /> {mentorFile ? mentorFile.name : 'แนบเอกสารประกอบ (ไม่บังคับ)'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold cursor-pointer"
                    >
                      <Check size={14} /> อนุมัติ
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('revision_requested')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white font-semibold cursor-pointer"
                    >
                      <Info size={14} /> ขอข้อมูลเพิ่ม
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleMentorDecision('rejected')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold cursor-pointer"
                    >
                      <XCircle size={14} /> ไม่อนุมัติ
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
                            {sender?.fullName ?? 'ผู้ใช้งาน'} ({m.senderRole})
                          </span>
                          <span className="text-[10px] text-[#64748B]">
                            {formatThaiDate(m.createdAt)} {formatThaiTime(m.createdAt)}
                          </span>
                        </div>
                        <p className="text-[#334155] whitespace-pre-wrap">{m.body}</p>
                        {m.attachmentPath && (
                          <div className="mt-1.5">
                            {signedMsgUrls[m.id] ? (
                              <a
                                href={signedMsgUrls[m.id]}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#2563EB] font-medium hover:underline"
                              >
                                <Paperclip size={12} /> {m.attachmentName || 'ดาวน์โหลดไฟล์แนบ'}
                              </a>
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
              <strong>กลุ่มเรียน:</strong> {activeLeaveStudent?.studyGroup ?? '—'}
            </div>
            <div>
              <strong>สถานประกอบการ:</strong> {activeLeaveCompanyName || '—'}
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
            </div>
            <div>
              <strong>สถานะครูนิเทศ:</strong>{' '}
              {activeLeave.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}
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

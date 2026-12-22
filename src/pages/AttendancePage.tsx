import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  BellRing,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  ExternalLink,
  FileText,
  History,
  Info,
  Loader2,
  MapPin,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { STORAGE_BUCKETS, supabase } from '../lib/supabase';
import {
  SHIFT_LABELS,
  DAY_LABELS_TH,
  formatThaiDate,
  formatThaiTime,
  haversineDistanceMeters,
} from '../data/constants';
import {
  THAI_PROVINCES,
  WORK_MODE_MAP,
  WORK_MODE_OPTIONS,
  computeAttendanceBreakdownLocal,
  formatDistanceSmart,
  formatMinutesThai,
  getWeekBoundsIso,
  isHolidayDaysLikelyInverted,
} from '../lib/attendance';
import { getBangkokTodayIso } from '../lib/leave';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import { LocationPickerMap, type LatLngValue } from '../components/maps/LocationPickerMap';
import type { AttendanceRecord, WorkMode } from '../types';

const MAX_ACCEPTABLE_ACCURACY_M = 150;
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function isValidPin(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

function getHistoryLabel(eventType: string): string {
  switch (eventType) {
    case 'check_in':
      return 'ลงเวลาเข้างาน';
    case 'offsite_check_in':
      return 'ส่งคำขอลงเวลาเข้างานนอกสถานที่';
    case 'check_out':
      return 'ลงเวลาออกงาน';
    case 'offsite_check_out':
      return 'ส่งคำขอลงเวลาออกงานนอกสถานที่';
    case 'mentor_approved':
      return 'พี่เลี้ยงอนุมัติคำขอ';
    case 'mentor_rejected':
      return 'พี่เลี้ยงไม่อนุมัติคำขอ';
    case 'mentor_revision_requested':
      return 'พี่เลี้ยงขอข้อมูลเพิ่มเติม';
    case 'teacher_acknowledged':
      return 'ครูนิเทศรับทราบ';
    default:
      return eventType;
  }
}

type AttTab = 'attendance' | 'missions' | 'special_days' | 'corrections';

export function AttendancePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    currentUser,
    activeRound,
    attendance,
    attendanceMessages,
    attendanceHistory,
    offsiteMissions,
    specialDays,
    corrections,
    mentorMatches,
    teacherMatches,
    branches,
    getActiveMentorMatch,
    getActiveTeacherMatch,
    getBranchById,
    getProfileById,
    checkInAttendance,
    checkOutAttendance,
    reviewOffsiteAttendance,
    teacherAcknowledgeAttendance,
    addAttendanceMessage,
    createOffsiteMission,
    cancelOffsiteMission,
    addCompanySpecialDay,
    deleteCompanySpecialDay,
    configureMentorSchedule,
    submitAttendanceCorrection,
    reviewAttendanceCorrection,
    toast,
  } = useApp();

  const [tab, setTab] = useState<AttTab>('attendance');
  const todayStr = useMemo(() => getBangkokTodayIso(), []);

  // Live Bangkok clock
  const [nowText, setNowText] = useState(() =>
    new Date().toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      dateStyle: 'medium',
      timeStyle: 'medium',
    })
  );
  const [nowHourMin, setNowHourMin] = useState(() =>
    new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = new Date();
      setNowText(
        now.toLocaleString('th-TH', {
          timeZone: 'Asia/Bangkok',
          dateStyle: 'medium',
          timeStyle: 'medium',
        })
      );
      setNowHourMin(
        now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // GPS state
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracyM: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsUnavailable, setGpsUnavailable] = useState(false);
  const [gpsUnavailableReason, setGpsUnavailableReason] = useState('');

  // Check-in form state
  const [selectedMissionId, setSelectedMissionId] = useState<string>('');
  const [workMode, setWorkMode] = useState<WorkMode>('onsite');
  const [workModeDetail, setWorkModeDetail] = useState('');
  const [locationName, setLocationName] = useState('');
  const [province, setProvince] = useState('');
  const [taskDetail, setTaskDetail] = useState('');
  const [offsiteReason, setOffsiteReason] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submittingCheckIn, setSubmittingCheckIn] = useState(false);
  const checkInFileRef = useRef<HTMLInputElement>(null);

  // Check-out modal state (for offsite / special checkout!)
  const [checkOutModalOpen, setCheckOutModalOpen] = useState(false);
  const [outMode, setOutMode] = useState<WorkMode>('offsite');
  const [outModeDetail, setOutModeDetail] = useState('');
  const [outLocationName, setOutLocationName] = useState('');
  const [outProvince, setOutProvince] = useState('');
  const [outTaskDetail, setOutTaskDetail] = useState('');
  const [outReason, setOutReason] = useState('');
  const [outGpsUnavailable, setOutGpsUnavailable] = useState(false);
  const [outGpsReason, setOutGpsReason] = useState('');
  const [outFile, setOutFile] = useState<File | null>(null);
  const [submittingCheckOut, setSubmittingCheckOut] = useState(false);
  const outFileRef = useRef<HTMLInputElement>(null);

  // Record Detail Modal state
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);
  const [signedInUrl, setSignedInUrl] = useState<string | null>(null);
  const [signedOutUrl, setSignedOutUrl] = useState<string | null>(null);
  const [signedMsgUrls, setSignedMsgUrls] = useState<Record<string, string>>({});
  const [reviewNote, setReviewNote] = useState('');
  const [reviewFile, setReviewFile] = useState<File | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [teacherComment, setTeacherComment] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyFile, setReplyFile] = useState<File | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);
  const reviewFileRef = useRef<HTMLInputElement>(null);
  const replyFileRef = useRef<HTMLInputElement>(null);

  // Mission Modal state (mentor / admin)
  const [missionModalOpen, setMissionModalOpen] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mDesc, setMDesc] = useState('');
  const [mStudentIds, setMStudentIds] = useState<string[]>([]);
  const [mStartDate, setMStartDate] = useState(todayStr);
  const [mEndDate, setMEndDate] = useState(todayStr);
  const [mStartTime, setMStartTime] = useState('08:30');
  const [mEndTime, setMEndTime] = useState('16:30');
  const [mBreakMin, setMBreakMin] = useState(60);
  const [mLocName, setMLocName] = useState('');
  const [mProvince, setMProvince] = useState('กรุงเทพมหานคร');
  const [mCoords, setMCoords] = useState<LatLngValue | null>(null);
  const [mRadius, setMRadius] = useState(200);
  const [mResponsible, setMResponsible] = useState('');
  const [mDocFile, setMDocFile] = useState<File | null>(null);
  const [mBusy, setMBusy] = useState(false);

  // Special Day form state
  const [sdBranchId, setSdBranchId] = useState('');
  const [sdMatchId, setSdMatchId] = useState('');
  const [sdDate, setSdDate] = useState(todayStr);
  const [sdType, setSdType] = useState<'holiday' | 'working'>('holiday');
  const [sdTitle, setSdTitle] = useState('');
  const [sdNote, setSdNote] = useState('');
  const [sdBusy, setSdBusy] = useState(false);

  // Correction Modal state
  const [corrOpen, setCorrOpen] = useState(false);
  const yesterdayStr = useMemo(() => {
    const [y, m, d] = todayStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    dt.setDate(dt.getDate() - 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }, [todayStr]);
  const [corrDate, setCorrDate] = useState(yesterdayStr);
  const [corrIn, setCorrIn] = useState(`${yesterdayStr}T08:30`);
  const [corrOut, setCorrOut] = useState(`${yesterdayStr}T16:30`);
  const [corrReason, setCorrReason] = useState('');

  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isTeacher = currentUser?.role === 'teacher';
  const isAdmin = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);
  const canReviewOffsite = isMentor || isAdmin;

  // Open detail modal via ?recordId= from notification bell
  useEffect(() => {
    const qId = searchParams.get('recordId');
    if (qId && attendance.some((a) => a.id === qId)) {
      setActiveRecordId(qId);
    }
    if (searchParams.get('missionId')) {
      setTab('missions');
    }
  }, [searchParams, attendance]);

  const openRecordDetail = useCallback(
    (id: string) => {
      setActiveRecordId(id);
      const next = new URLSearchParams(searchParams);
      next.set('recordId', id);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const closeRecordDetail = useCallback(() => {
    setActiveRecordId(null);
    if (searchParams.has('recordId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('recordId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Role-visible attendance records
  const visibleAttendance = useMemo(() => {
    if (!currentUser) return [];
    const list = [...attendance].sort((a, b) => (b.workDate || '').localeCompare(a.workDate || ''));
    if (isAdmin) return list;
    if (isStudent) return list.filter((a) => a.studentId === currentUser.id);
    if (isMentor) {
      const matchedIds = new Set(
        mentorMatches.filter((m) => m.mentorId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
      );
      return list.filter((a) => matchedIds.has(a.studentId));
    }
    if (isTeacher) {
      const matchedIds = new Set(
        teacherMatches.filter((m) => m.teacherId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
      );
      return list.filter((a) => matchedIds.has(a.studentId));
    }
    return [];
  }, [currentUser, attendance, isAdmin, isStudent, isMentor, isTeacher, mentorMatches, teacherMatches]);

  // Student active match & branch
  const mentorMatch = useMemo(
    () => (currentUser && isStudent ? getActiveMentorMatch(currentUser.id) : undefined),
    [currentUser, isStudent, getActiveMentorMatch]
  );
  const branch = useMemo(
    () => (mentorMatch ? getBranchById(mentorMatch.companyBranchId) : undefined),
    [mentorMatch, getBranchById]
  );

  // Active missions for today (student)
  const todayStudentMissions = useMemo(() => {
    if (!currentUser || !isStudent) return [];
    return offsiteMissions.filter(
      (m) =>
        m.status === 'active' &&
        m.studentIds.includes(currentUser.id) &&
        m.startDate <= todayStr &&
        m.endDate >= todayStr
    );
  }, [currentUser, isStudent, offsiteMissions, todayStr]);

  const selectedMission = useMemo(
    () => todayStudentMissions.find((m) => m.id === selectedMissionId) ?? null,
    [todayStudentMissions, selectedMissionId]
  );

  // Default branch for special day form
  const myMentorMatches = useMemo(
    () =>
      isMentor && currentUser
        ? mentorMatches.filter((m) => m.mentorId === currentUser.id && m.status === 'accepted')
        : isAdmin
        ? mentorMatches.filter((m) => m.status === 'accepted')
        : [],
    [isMentor, isAdmin, currentUser, mentorMatches]
  );

  useEffect(() => {
    if (!sdBranchId && myMentorMatches.length > 0) {
      setSdBranchId(myMentorMatches[0].companyBranchId);
    } else if (!sdBranchId && isAdmin && branches.length > 0) {
      setSdBranchId(branches[0].id);
    }
  }, [sdBranchId, myMentorMatches, isAdmin, branches]);

  // Today record & open unclosed record (supports overnight shifts from yesterday!)
  const todayRecord = useMemo(
    () =>
      currentUser && isStudent
        ? attendance.find((a) => a.studentId === currentUser.id && a.workDate === todayStr)
        : undefined,
    [currentUser, isStudent, attendance, todayStr]
  );

  const openRecord = useMemo(
    () =>
      currentUser && isStudent
        ? attendance
            .filter((a) => a.studentId === currentUser.id && Boolean(a.checkInAt) && !a.checkOutAt)
            .sort((a, b) => (b.checkInAt || '').localeCompare(a.checkInAt || ''))[0]
        : undefined,
    [currentUser, isStudent, attendance]
  );

  const forgottenRecord = openRecord && openRecord.workDate < todayStr ? openRecord : undefined;

  // Smart Attendance metrics for student
  const smartStats = useMemo(() => {
    if (!currentUser || !isStudent) return null;
    const myRecs = attendance.filter(
      (a) => a.studentId === currentUser.id && (!activeRound || a.roundId === activeRound.id)
    );
    let approvedMin = 0;
    let pendingMin = 0;
    let overtimeMin = 0;
    myRecs.forEach((r) => {
      const bd = computeAttendanceBreakdownLocal(r);
      approvedMin += bd.approvedMinutes;
      pendingMin += bd.pendingMinutes;
      overtimeMin += bd.overtimeMinutes;
    });
    const requiredHours = activeRound?.requiredHours ?? 320;
    const approvedHours = approvedMin / 60;
    const pct = Math.min(100, Math.round((approvedHours / Math.max(1, requiredHours)) * 100));

    const { startIso, endIso } = getWeekBoundsIso(todayStr);
    let weekApprovedMin = 0;
    let weekPendingMin = 0;
    myRecs
      .filter((r) => r.workDate >= startIso && r.workDate <= endIso)
      .forEach((r) => {
        const bd = computeAttendanceBreakdownLocal(r);
        weekApprovedMin += bd.approvedMinutes;
        weekPendingMin += bd.pendingMinutes;
      });

    // Pace check vs round progress
    let behindPlan = false;
    if (activeRound?.startDate && activeRound?.endDate) {
      const s = new Date(activeRound.startDate).getTime();
      const e = new Date(activeRound.endDate).getTime();
      const nowMs = Date.now();
      if (e > s && nowMs > s) {
        const elapsedRatio = Math.min(1, (nowMs - s) / (e - s));
        if (elapsedRatio > 0.2 && approvedHours < requiredHours * elapsedRatio * 0.7) {
          behindPlan = true;
        }
      }
    }

    return {
      approvedMin,
      pendingMin,
      overtimeMin,
      requiredHours,
      pct,
      weekApprovedMin,
      weekPendingMin,
      weekRange: `${formatThaiDate(startIso)} – ${formatThaiDate(endIso)}`,
      behindPlan,
    };
  }, [currentUser, isStudent, attendance, activeRound, todayStr]);

  // Active target pin (mission pin overrides company pin when selected!)
  const targetPin = useMemo(() => {
    if (selectedMission && isValidPin(selectedMission.latitude, selectedMission.longitude)) {
      return {
        lat: selectedMission.latitude!,
        lng: selectedMission.longitude!,
        radiusM: selectedMission.geofenceRadiusM || 200,
        label: selectedMission.locationName || 'ภารกิจนอกสถานที่',
        isMission: true,
      };
    }
    if (branch && isValidPin(branch.latitude, branch.longitude)) {
      return {
        lat: branch.latitude!,
        lng: branch.longitude!,
        radiusM: branch.geofenceRadiusM || 100,
        label: branch.companyName || 'สถานประกอบการ',
        isMission: false,
      };
    }
    return null;
  }, [selectedMission, branch]);

  const distanceM =
    coords && targetPin
      ? Math.round(haversineDistanceMeters(coords.lat, coords.lng, targetPin.lat, targetPin.lng))
      : undefined;
  const accuracyTooLow = coords ? coords.accuracyM > MAX_ACCEPTABLE_ACCURACY_M : false;
  const isInsideRadius = distanceM !== undefined && targetPin ? distanceM <= targetPin.radiusM : false;
  const requiresOffsiteForm =
    workMode !== 'onsite' ||
    gpsUnavailable ||
    accuracyTooLow ||
    !targetPin ||
    (coords !== null && !isInsideRadius);

  // Active detail record & signed URLs
  const activeRecord = useMemo(
    () => (activeRecordId ? visibleAttendance.find((a) => a.id === activeRecordId) ?? null : null),
    [activeRecordId, visibleAttendance]
  );

  const activeMessages = useMemo(
    () =>
      activeRecord
        ? attendanceMessages
            .filter((m) => m.attendanceId === activeRecord.id)
            .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        : [],
    [activeRecord, attendanceMessages]
  );

  const activeHistory = useMemo(
    () =>
      activeRecord
        ? attendanceHistory
            .filter((h) => h.attendanceId === activeRecord.id)
            .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
        : [],
    [activeRecord, attendanceHistory]
  );

  useEffect(() => {
    let cancelled = false;
    setSignedInUrl(null);
    setSignedOutUrl(null);
    if (!activeRecord || !supabase) return;
    if (activeRecord.proofPath) {
      supabase.storage
        .from(STORAGE_BUCKETS.attendanceEvidence)
        .createSignedUrl(activeRecord.proofPath, 3600)
        .then(({ data }) => {
          if (!cancelled && data?.signedUrl) setSignedInUrl(data.signedUrl);
        })
        .catch(() => {});
    }
    if (activeRecord.checkoutProofPath) {
      supabase.storage
        .from(STORAGE_BUCKETS.attendanceEvidence)
        .createSignedUrl(activeRecord.checkoutProofPath, 3600)
        .then(({ data }) => {
          if (!cancelled && data?.signedUrl) setSignedOutUrl(data.signedUrl);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [activeRecord?.id, activeRecord?.proofPath, activeRecord?.checkoutProofPath]);

  useEffect(() => {
    let cancelled = false;
    setSignedMsgUrls({});
    const withFiles = activeMessages.filter((m) => Boolean(m.attachmentPath));
    if (!withFiles.length || !supabase) return;
    const client = supabase;
    Promise.all(
      withFiles.map(async (m) => {
        try {
          const { data } = await client.storage
            .from(STORAGE_BUCKETS.attendanceEvidence)
            .createSignedUrl(m.attachmentPath!, 3600);
          return [m.id, data?.signedUrl ?? ''] as const;
        } catch {
          return [m.id, ''] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const map: Record<string, string> = {};
      pairs.forEach(([k, v]) => {
        if (v) map[k] = v;
      });
      setSignedMsgUrls(map);
    });
    return () => {
      cancelled = true;
    };
  }, [activeMessages]);

  useEffect(() => {
    setReviewNote('');
    setReviewFile(null);
    setReplyBody('');
    setReplyFile(null);
    setTeacherComment(activeRecord?.teacherComment ?? '');
  }, [activeRecord?.id]);

  // Pending offsite alert count for mentors/admins
  const pendingReviewCount = useMemo(
    () =>
      visibleAttendance.filter(
        (a) =>
          a.approvalStatus === 'pending' ||
          a.approvalStatus === 'revision_requested' ||
          a.checkoutApprovalStatus === 'pending' ||
          a.checkoutApprovalStatus === 'revision_requested'
      ).length,
    [visibleAttendance]
  );

  // Inverted legacy holiday detector for mentors/admins
  const invertedMatches = useMemo(
    () => myMentorMatches.filter((m) => isHolidayDaysLikelyInverted(m)),
    [myMentorMatches]
  );

  if (!currentUser) return null;

  const locateGps = () => {
    setLocating(true);
    setGpsError(null);
    if (!navigator.geolocation) {
      setLocating(false);
      setCoords(null);
      setGpsError('อุปกรณ์ไม่รองรับ GPS — สามารถเปิดใช้ตัวเลือก "ไม่สามารถตรวจสอบพิกัด GPS ได้" เพื่อส่งคำขอพิจารณา');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy),
        };
        setCoords(next);
        setGpsUnavailable(false);
        setLocating(false);
        if (next.accuracyM > MAX_ACCEPTABLE_ACCURACY_M) {
          toast('warning', `ความแม่นยำ GPS ต่ำ (±${next.accuracyM} ม.)`, 'สามารถกดอัปเดตใหม่ หรือส่งคำขอให้พี่เลี้ยงตรวจสอบได้');
        } else {
          toast('success', `อ่านพิกัด GPS สำเร็จ (±${next.accuracyM} ม.)`);
        }
      },
      (err) => {
        setLocating(false);
        setCoords(null);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('เบราว์เซอร์ไม่ได้รับอนุญาตให้เข้าถึงตำแหน่ง — กรุณาเปิด Location หรือส่งคำขอลงเวลาแบบไม่สามารถตรวจสอบพิกัดได้');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError('ไม่สามารถระบุตำแหน่ง GPS ได้ — สามารถส่งคำขอแบบไม่สามารถตรวจสอบพิกัดได้เพื่อให้พี่เลี้ยงอนุมัติ');
        } else {
          setGpsError('หมดเวลาค้นหาสัญญาณ GPS — ลองใหม่อีกครั้ง หรือส่งคำขอพิเศษพร้อมเหตุผล');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const pickFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (f: File | null) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_EVIDENCE_TYPES.includes(file.type)) {
      toast('error', 'รองรับเฉพาะไฟล์ JPG, PNG, WEBP หรือ PDF เท่านั้น');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      toast('error', 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB');
      e.target.value = '';
      return;
    }
    setter(file);
  };

  const handleCheckIn = async () => {
    if (submittingCheckIn) return;
    if (gpsUnavailable && !gpsUnavailableReason.trim()) {
      toast('warning', 'กรุณาระบุเหตุผลที่ไม่สามารถเข้าถึงพิกัด GPS ได้');
      return;
    }
    if (requiresOffsiteForm && !gpsUnavailable && workMode !== 'assigned_task' && !offsiteReason.trim() && !taskDetail.trim()) {
      toast('warning', 'กรุณาระบุเหตุผลหรือรายละเอียดงานที่ปฏิบัติงานนอกสถานที่');
      return;
    }

    setSubmittingCheckIn(true);
    try {
      const effectiveMode: WorkMode =
        workMode === 'onsite' && (requiresOffsiteForm || gpsUnavailable) ? 'offsite' : workMode;
      const res = await checkInAttendance({
        lat: gpsUnavailable ? undefined : coords?.lat,
        lng: gpsUnavailable ? undefined : coords?.lng,
        accuracyM: gpsUnavailable ? undefined : coords?.accuracyM,
        distanceM,
        isOffsite: requiresOffsiteForm,
        workMode: effectiveMode,
        workModeDetail: workMode === 'other' ? workModeDetail.trim() : undefined,
        locationName: locationName.trim() || selectedMission?.locationName || branch?.companyName,
        province: province.trim() || selectedMission?.province || branch?.province,
        taskDetail: taskDetail.trim() || undefined,
        offsiteReason: offsiteReason.trim() || undefined,
        proofFile,
        gpsUnavailable,
        gpsUnavailableReason: gpsUnavailable ? gpsUnavailableReason.trim() : undefined,
        offsiteMissionId: selectedMission?.id,
      });
      if (res.ok) {
        setOffsiteReason('');
        setTaskDetail('');
        setWorkModeDetail('');
        setProofFile(null);
        setGpsUnavailable(false);
        setGpsUnavailableReason('');
        if (checkInFileRef.current) checkInFileRef.current.value = '';
      }
    } finally {
      setSubmittingCheckIn(false);
    }
  };

  // Click Check-Out button: NEVER blocked by distance or pending check-in approval!
  const handleQuickCheckOutClick = () => {
    if (!openRecord) return;
    const isOutOutside =
      !coords ||
      accuracyTooLow ||
      (targetPin && coords && haversineDistanceMeters(coords.lat, coords.lng, targetPin.lat, targetPin.lng) > targetPin.radiusM);
    if (isOutOutside) {
      setOutMode(openRecord.workMode && openRecord.workMode !== 'onsite' ? openRecord.workMode : 'offsite');
      setOutLocationName(openRecord.locationName || '');
      setOutProvince(openRecord.province || '');
      setOutGpsUnavailable(!coords);
      setCheckOutModalOpen(true);
      return;
    }
    void submitCheckOut(false);
  };

  const submitCheckOut = async (asOffsite: boolean) => {
    if (!openRecord || submittingCheckOut) return;
    if (asOffsite && outGpsUnavailable && !outGpsReason.trim() && !outReason.trim()) {
      toast('warning', 'กรุณาระบุเหตุผลที่ไม่สามารถระบุพิกัดหรือออกงานนอกพื้นที่ได้');
      return;
    }
    setSubmittingCheckOut(true);
    try {
      const res = await checkOutAttendance(
        openRecord.id,
        asOffsite && outGpsUnavailable ? undefined : coords?.lat,
        asOffsite && outGpsUnavailable ? undefined : coords?.lng,
        asOffsite && outGpsUnavailable ? undefined : coords?.accuracyM,
        asOffsite
          ? {
              isOffsite: true,
              workMode: outMode,
              workModeDetail: outMode === 'other' ? outModeDetail.trim() : undefined,
              locationName: outLocationName.trim() || undefined,
              province: outProvince.trim() || undefined,
              taskDetail: outTaskDetail.trim() || undefined,
              offsiteReason: outReason.trim() || undefined,
              proofFile: outFile,
              gpsUnavailable: outGpsUnavailable,
              gpsUnavailableReason: outGpsUnavailable ? outGpsReason.trim() : undefined,
            }
          : undefined
      );
      if (res.ok) {
        setCheckOutModalOpen(false);
        setOutReason('');
        setOutTaskDetail('');
        setOutFile(null);
        setOutGpsUnavailable(false);
        setOutGpsReason('');
        if (outFileRef.current) outFileRef.current.value = '';
      }
    } finally {
      setSubmittingCheckOut(false);
    }
  };

  const handleReviewDecision = async (decision: 'approved' | 'rejected' | 'revision_requested') => {
    if (!activeRecord || reviewBusy) return;
    if ((decision === 'rejected' || decision === 'revision_requested') && !reviewNote.trim()) {
      toast('warning', 'กรุณาระบุเหตุผลหรือข้อมูลเพิ่มเติมที่ต้องการ');
      return;
    }
    setReviewBusy(true);
    try {
      const res = await reviewOffsiteAttendance(activeRecord.id, decision, reviewNote.trim() || undefined, reviewFile);
      if (res.ok) {
        setReviewNote('');
        setReviewFile(null);
        if (reviewFileRef.current) reviewFileRef.current.value = '';
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const handleTeacherAck = async () => {
    if (!activeRecord || reviewBusy) return;
    setReviewBusy(true);
    try {
      await teacherAcknowledgeAttendance(activeRecord.id, teacherComment.trim() || undefined);
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRecord || replyBusy) return;
    if (!replyBody.trim() && !replyFile) {
      toast('warning', 'กรุณาพิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง');
      return;
    }
    setReplyBusy(true);
    try {
      const res = await addAttendanceMessage(activeRecord.id, replyBody.trim(), replyFile);
      if (res.ok) {
        setReplyBody('');
        setReplyFile(null);
        if (replyFileRef.current) replyFileRef.current.value = '';
      }
    } finally {
      setReplyBusy(false);
    }
  };

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mBusy) return;
    if (!mTitle.trim() || !mLocName.trim() || mStudentIds.length === 0) {
      toast('warning', 'กรุณากรอกชื่อภารกิจ สถานที่ และเลือกนักศึกษาอย่างน้อย 1 คน');
      return;
    }
    if (mEndDate < mStartDate) {
      toast('warning', 'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น');
      return;
    }
    setMBusy(true);
    try {
      const res = await createOffsiteMission({
        title: mTitle.trim(),
        description: mDesc.trim(),
        studentIds: mStudentIds,
        startDate: mStartDate,
        endDate: mEndDate,
        workStartTime: mStartTime,
        workEndTime: mEndTime,
        breakMinutes: mBreakMin,
        locationName: mLocName.trim(),
        province: mProvince.trim(),
        latitude: mCoords?.lat ?? null,
        longitude: mCoords?.lng ?? null,
        geofenceRadiusM: mRadius,
        responsiblePerson: mResponsible.trim(),
        file: mDocFile,
      });
      if (res.ok) {
        setMissionModalOpen(false);
        setMTitle('');
        setMDesc('');
        setMStudentIds([]);
        setMLocName('');
        setMCoords(null);
        setMResponsible('');
        setMDocFile(null);
      }
    } finally {
      setMBusy(false);
    }
  };

  const handleAddSpecialDay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sdBranchId || !sdTitle.trim() || sdBusy) return;
    setSdBusy(true);
    try {
      const res = await addCompanySpecialDay({
        companyBranchId: sdBranchId,
        mentorMatchId: sdMatchId || undefined,
        dayDate: sdDate,
        dayType: sdType,
        title: sdTitle.trim(),
        note: sdNote.trim() || undefined,
      });
      if (res.ok) {
        setSdTitle('');
        setSdNote('');
      }
    } finally {
      setSdBusy(false);
    }
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submitAttendanceCorrection({
      workDate: corrDate,
      requestedCheckIn: corrIn,
      requestedCheckOut: corrOut,
      reason: corrReason,
    });
    if (res.ok) {
      setCorrOpen(false);
      setCorrReason('');
    } else {
      toast('error', res.message);
    }
  };

  const handleFixInvertedSchedule = async (matchId: string) => {
    const m = mentorMatches.find((x) => x.id === matchId);
    if (!m) return;
    await configureMentorSchedule(matchId, {
      shiftType: m.shiftType,
      workStartTime: m.workStartTime || '08:30',
      workEndTime: m.workEndTime || '16:30',
      breakMinutes: m.breakMinutes ?? 60,
      breakStartTime: m.breakStartTime || '12:00',
      breakEndTime: m.breakEndTime || '13:00',
      holidayDays: [0, 6],
      lateGraceMinutes: m.lateGraceMinutes ?? 15,
    });
  };

  // Smart reminder text
  const reminderText = useMemo(() => {
    if (!isStudent || !mentorMatch || todayRecord?.checkOutAt) return null;
    if (!openRecord && nowHourMin >= '07:45' && nowHourMin <= (mentorMatch.workStartTime || '08:30')) {
      return `ใกล้ถึงเวลาเข้างาน (${mentorMatch.workStartTime} น.) อย่าลืมลงเวลาเข้างานวันนี้`;
    }
    if (openRecord && nowHourMin >= '16:00' && nowHourMin <= '23:59') {
      return `ใกล้ถึงหรือเลยเวลาเลิกงาน (${mentorMatch.workEndTime} น.) กรุณาลงเวลาออกงานเมื่อเสร็จสิ้นภารกิจ`;
    }
    return null;
  }, [isStudent, mentorMatch, todayRecord?.checkOutAt, openRecord, nowHourMin]);

  const activeBd = activeRecord ? computeAttendanceBreakdownLocal(activeRecord) : null;
  const activeStudent = activeRecord ? getProfileById(activeRecord.studentId) : undefined;
  const activeTeacherMatch = activeRecord ? getActiveTeacherMatch(activeRecord.studentId) : undefined;
  const activeMentorMatch = activeRecord ? getActiveMentorMatch(activeRecord.studentId) : undefined;
  const canMentorDecideThis =
    Boolean(activeRecord) &&
    activeRecord!.studentId !== currentUser.id &&
    (isAdmin || (isMentor && activeMentorMatch?.mentorId === currentUser.id));
  const canTeacherAckThis =
    Boolean(activeRecord) &&
    isTeacher &&
    activeTeacherMatch?.teacherId === currentUser.id;

  return (
    <div className="space-y-6">
      <PageHeader
        title="ลงเวลาฝึกงาน (Smart GPS Attendance)"
        subtitle="รองรับงานนอกสถานที่และต่างจังหวัดไม่จำกัดระยะทาง คำนวณนาทีปฏิบัติงานจริงตามช่วงพัก ภารกิจล่วงหน้า และแจ้งเตือนเรียลไทม์"
        actions={
          <div className="flex flex-wrap gap-2">
            {isStudent && (
              <button
                type="button"
                disabled={!mentorMatch}
                onClick={() => setCorrOpen(true)}
                className="px-3.5 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                ส่งคำขอแก้ไขเวลา
              </button>
            )}
            {(isMentor || isAdmin) && (
              <button
                type="button"
                onClick={() => setMissionModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus size={14} /> สร้างภารกิจนอกสถานที่
              </button>
            )}
          </div>
        }
      />

      {/* Alert Banners */}
      {isStudent && !mentorMatch && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-[#D97706] shrink-0 mt-0.5" />
            <p className="text-sm text-[#92400E]">
              <strong>ปิดการลงเวลาชั่วคราว:</strong> คุณยังไม่ได้จับคู่กับพี่เลี้ยงสถานประกอบการ กรุณาจับคู่ก่อนเริ่มลงเวลา
            </p>
          </div>
          <Link to="/matching" className="px-3.5 py-2 rounded-lg bg-[#D97706] text-white text-xs font-semibold whitespace-nowrap">
            ไปหน้าจับคู่พี่เลี้ยง
          </Link>
        </div>
      )}

      {isStudent && forgottenRecord && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-[#B91C1C]">
            <BellRing size={18} className="shrink-0 mt-0.5" />
            <span>
              <strong>ลืมลงเวลาออกงาน:</strong> คุณมีรายการเข้างานวันที่ {formatThaiDate(forgottenRecord.workDate)} เวลา{' '}
              {formatThaiTime(forgottenRecord.checkInAt)} น. ที่ยังไม่ได้ลงเวลาออก (รองรับกะข้ามวัน)
            </span>
          </div>
          <button
            type="button"
            onClick={handleQuickCheckOutClick}
            className="px-3.5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            ลงเวลาออกงานรายการนี้
          </button>
        </div>
      )}

      {canReviewOffsite && pendingReviewCount > 0 && (
        <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] px-4 py-3 text-sm text-[#9D174D] flex items-center gap-2.5">
          <BellRing size={17} className="shrink-0 text-[#DB2777]" />
          <span>
            มีคำขอลงเวลานอกสถานที่รอพิจารณา <strong>{pendingReviewCount} รายการ</strong> กรุณากดดูรายละเอียดในตารางเพื่ออนุมัติ ปฏิเสธ หรือขอข้อมูลเพิ่มเติม
          </span>
        </div>
      )}

      {invertedMatches.length > 0 && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-[#D97706]" />
            <span>
              ตรวจพบตารางงาน {invertedMatches.length} รายการที่ตั้งค่าให้ <strong>จันทร์–ศุกร์เป็นวันหยุด</strong> (อาจเกิดจากการตั้งค่าแบบเดิม) ต้องการเปลี่ยนกลับเป็นมาตรฐานทำงาน จ–ศ และหยุด ส–อา หรือไม่?
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleFixInvertedSchedule(invertedMatches[0].id)}
            className="px-3 py-1.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white font-semibold cursor-pointer whitespace-nowrap"
          >
            แก้ไขเป็น จ–ศ ทำงาน
          </button>
        </div>
      )}

      {reminderText && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E40AF] flex items-center gap-2">
          <BellRing size={14} className="shrink-0" />
          <span>{reminderText}</span>
        </div>
      )}

      {/* Smart Attendance Summary Cards (Student) */}
      {isStudent && smartStats && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#5B677D]">
              <span>ความคืบหน้าชั่วโมงฝึกงาน</span>
              <span className="font-bold text-[#2563EB]">{smartStats.pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
              <div className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#EC4899]" style={{ width: `${smartStats.pct}%` }} />
            </div>
            <div className="text-xs text-[#172033] font-semibold">
              {formatMinutesThai(smartStats.approvedMin)} / {smartStats.requiredHours} ชม.
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
            <div className="text-xs text-[#5B677D]">สรุปสัปดาห์นี้ ({smartStats.weekRange})</div>
            <div className="text-base font-bold text-[#15803D] mt-1">{formatMinutesThai(smartStats.weekApprovedMin)}</div>
            <div className="text-[11px] text-[#B45309] mt-0.5">
              รออนุมัติ {formatMinutesThai(smartStats.weekPendingMin)}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
            <div className="text-xs text-[#5B677D]">ชั่วโมงที่รออนุมัติสะสม</div>
            <div className="text-base font-bold text-[#B45309] mt-1">{formatMinutesThai(smartStats.pendingMin)}</div>
            <div className="text-[11px] text-[#64748B] mt-0.5">ล่วงเวลาสะสม {formatMinutesThai(smartStats.overtimeMin)}</div>
          </div>

          <div className={`rounded-xl border p-4 ${smartStats.behindPlan ? 'border-[#FECACA] bg-[#FEF2F2]' : 'border-[#BBF7D0] bg-[#F0FDF4]'}`}>
            <div className="text-xs font-medium text-[#5B677D]">สถานะแผนชั่วโมงสะสม</div>
            <div className={`text-sm font-bold mt-1 ${smartStats.behindPlan ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
              {smartStats.behindPlan ? 'ต่ำกว่าแผนที่กำหนด' : 'เป็นไปตามแผน'}
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">
              {mentorMatch?.isScheduleConfigured ? 'ใช้ตารางงานที่พี่เลี้ยงตั้งค่า' : 'ใช้ค่าเริ่มต้น (จ–ศ 08:30–16:30)'}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E6EAF2] pb-2">
        {[
          { key: 'attendance' as AttTab, label: 'ลงเวลา & ประวัติ' },
          { key: 'missions' as AttTab, label: `ภารกิจนอกสถานที่ (${offsiteMissions.filter((m) => m.status === 'active').length})` },
          { key: 'special_days' as AttTab, label: `วันหยุด/วันทำงานพิเศษ (${specialDays.length})` },
          { key: 'corrections' as AttTab, label: `คำขอแก้ไขเวลา (${corrections.length})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              tab === t.key
                ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
                : 'text-[#5B677D] hover:bg-[#F8FAFC]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Attendance & History */}
      {tab === 'attendance' && (
        <div className="space-y-6">
          {isStudent && (
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 grid lg:grid-cols-2 gap-6">
              {/* Left: GPS & 3-Pin Map */}
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#172033]">บันทึกเวลาวันนี้ ({formatThaiDate(todayStr)})</h2>
                    {mentorMatch && branch && (
                      <p className="text-xs text-[#5B677D] mt-1">
                        {branch.companyName} ({branch.branchName}) · {SHIFT_LABELS[mentorMatch.shiftType]}{' '}
                        {mentorMatch.workStartTime}–{mentorMatch.workEndTime} น. · พัก {mentorMatch.breakStartTime || '12:00'}–
                        {mentorMatch.breakEndTime || '13:00'} ({mentorMatch.breakMinutes} นาที)
                      </p>
                    )}
                    {mentorMatch && !mentorMatch.isScheduleConfigured && (
                      <p className="text-[11px] text-[#B45309] mt-0.5">
                        * ยังใช้ตารางเริ่มต้น จ–ศ 08:30–16:30 น. (รอพี่เลี้ยงกำหนดตารางจริง)
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                    {nowText}
                  </span>
                </div>

                {/* Smart Work Location picker (if student has pre-assigned missions today) */}
                {todayStudentMissions.length > 0 && (
                  <div className="rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] p-3 space-y-1.5">
                    <label className="block text-xs font-semibold text-[#5B21B6]">
                      Smart Work Location — เลือกสถานที่ตามภารกิจที่ได้รับมอบหมายวันนี้
                    </label>
                    <select
                      value={selectedMissionId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedMissionId(val);
                        if (val) {
                          const m = todayStudentMissions.find((x) => x.id === val);
                          setWorkMode('assigned_task');
                          if (m) {
                            setLocationName(m.locationName);
                            setProvince(m.province);
                            setTaskDetail(m.title);
                          }
                        } else {
                          setWorkMode('onsite');
                        }
                      }}
                      className="w-full rounded-lg border border-[#C4B5FD] bg-white px-3 py-1.5 text-xs text-[#172033]"
                    >
                      <option value="">สถานประกอบการหลัก ({branch?.companyName ?? 'ปกติ'})</option>
                      {todayStudentMissions.map((m) => (
                        <option key={m.id} value={m.id}>
                          ภารกิจ: {m.title} ({m.locationName} {m.province})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={locateGps}
                    disabled={locating}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {locating ? <Loader2 size={15} className="animate-spin" /> : <Crosshair size={15} />}
                    {locating ? 'กำลังอ่านพิกัด...' : coords ? 'อัปเดตตำแหน่ง' : 'ดึงพิกัด GPS ปัจจุบัน'}
                  </button>
                  {coords && (
                    <a
                      href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#2563EB]"
                    >
                      <ExternalLink size={13} /> เปิด Google Maps
                    </a>
                  )}
                  {gpsError && (
                    <button
                      type="button"
                      onClick={locateGps}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E6EAF2] text-xs font-medium text-[#334155] cursor-pointer"
                    >
                      <RefreshCw size={12} /> ลองใหม่
                    </button>
                  )}
                </div>

                {gpsError && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]">
                    {gpsError}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                    <p className="text-[10px] text-[#7A869A]">พิกัดปัจจุบัน</p>
                    <p className="font-mono font-semibold text-[#172033] mt-0.5 truncate">
                      {coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'ยังไม่ได้ดึงพิกัด'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                    <p className="text-[10px] text-[#7A869A]">ความแม่นยำ GPS</p>
                    <p className={`font-mono font-semibold mt-0.5 ${accuracyTooLow ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                      {coords ? `±${coords.accuracyM} ม.` : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                    <p className="text-[10px] text-[#7A869A]">ระยะห่างจากจุดหมาย / รัศมี</p>
                    <p className={`font-mono font-semibold mt-0.5 ${distanceM === undefined ? 'text-[#5B677D]' : isInsideRadius ? 'text-[#059669]' : 'text-[#DB2777]'}`}>
                      {distanceM !== undefined
                        ? `${formatDistanceSmart(distanceM)} / ${formatDistanceSmart(targetPin?.radiusM)}`
                        : `— / ${formatDistanceSmart(targetPin?.radiusM ?? 100)}`}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                    <p className="text-[10px] text-[#7A869A]">สถานะพื้นที่</p>
                    <p className={`font-semibold mt-0.5 ${!targetPin ? 'text-[#B45309]' : !coords ? 'text-[#5B677D]' : accuracyTooLow ? 'text-[#D97706]' : isInsideRadius ? 'text-[#059669]' : 'text-[#DB2777]'}`}>
                      {!targetPin
                        ? 'ยังไม่ปักหมุด'
                        : !coords
                        ? 'รออ่านพิกัด'
                        : accuracyTooLow
                        ? 'ความแม่นยำต่ำ (ส่งตรวจได้)'
                        : isInsideRadius
                        ? 'อยู่ในพื้นที่'
                        : 'นอกพื้นที่ (ส่งคำขอได้)'}
                    </p>
                  </div>
                </div>

                {/* 3-Pin Leaflet Map */}
                <LocationPickerMap
                  mode="dual"
                  companyCoords={branch && isValidPin(branch.latitude, branch.longitude) ? { lat: branch.latitude!, lng: branch.longitude! } : null}
                  studentCoords={coords ? { lat: coords.lat, lng: coords.lng } : null}
                  missionCoords={
                    selectedMission && isValidPin(selectedMission.latitude, selectedMission.longitude)
                      ? { lat: selectedMission.latitude!, lng: selectedMission.longitude! }
                      : null
                  }
                  missionRadiusM={selectedMission?.geofenceRadiusM}
                  missionLabel={selectedMission?.locationName}
                  studentAccuracyM={coords?.accuracyM ?? null}
                  radiusM={branch?.geofenceRadiusM || 100}
                  companyLabel={branch?.companyName || 'สถานประกอบการ'}
                  studentLabel="ตำแหน่งของคุณ"
                  heightClass="h-64"
                />
              </div>

              {/* Right: Check-In / Offsite Form & Always-Available Check-Out */}
              <div className="flex flex-col justify-between gap-4 bg-pastel-hero rounded-xl border border-[#E6EAF2] p-5">
                <div className="space-y-3.5">
                  {/* Today / Open record time readout */}
                  <div className="grid grid-cols-2 gap-3 bg-white rounded-lg border border-[#E6EAF2] p-3.5">
                    <div>
                      <p className="text-[11px] text-[#7A869A]">เข้างานล่าสุด</p>
                      <p className="font-mono text-base font-bold text-[#172033]">
                        {formatThaiTime(openRecord?.checkInAt ?? todayRecord?.checkInAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#7A869A]">ออกงานวันนี้</p>
                      <p className="font-mono text-base font-bold text-[#172033]">
                        {formatThaiTime(todayRecord?.checkOutAt)}
                      </p>
                    </div>
                  </div>

                  {/* Completed summary for today */}
                  {todayRecord?.checkInAt && todayRecord?.checkOutAt && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-white p-3.5 text-xs space-y-1.5">
                      {(() => {
                        const bd = computeAttendanceBreakdownLocal(todayRecord);
                        return (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[#172033]">ลงเวลาวันนี้เรียบร้อยแล้ว</span>
                              <StatusText
                                tone={
                                  todayRecord.approvalStatus === 'rejected'
                                    ? 'red'
                                    : todayRecord.approvalStatus === 'pending' || todayRecord.checkoutApprovalStatus === 'pending'
                                    ? 'amber'
                                    : 'green'
                                }
                                label={
                                  todayRecord.approvalStatus === 'rejected'
                                    ? 'ไม่อนุมัติ'
                                    : todayRecord.approvalStatus === 'pending' || todayRecord.checkoutApprovalStatus === 'pending'
                                    ? 'รอพี่เลี้ยงอนุมัติ'
                                    : 'รับรองแล้ว'
                                }
                              />
                            </div>
                            <div className="text-[#475569]">
                              เวลาจริง: <strong>{formatMinutesThai(bd.actualMinutes)}</strong> · หักพักจริง:{' '}
                              <strong>{bd.breakAppliedMinutes} นาที</strong> · สุทธิ:{' '}
                              <strong className="text-[#2563EB]">{formatMinutesThai(bd.netMinutes)}</strong>
                            </div>
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => openRecordDetail(todayRecord.id)}
                                className="text-[#2563EB] font-semibold hover:underline cursor-pointer"
                              >
                                ดูรายละเอียด
                              </button>
                              <button
                                type="button"
                                onClick={() => setCorrOpen(true)}
                                className="text-[#DB2777] font-semibold hover:underline cursor-pointer"
                              >
                                ส่งคำขอแก้ไขเวลา
                              </button>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {/* Check-in work mode & offsite details (shown when NOT checked in yet) */}
                  {!openRecord && !todayRecord?.checkInAt && (
                    <div className="space-y-3 bg-white rounded-lg border border-[#E6EAF2] p-3.5 text-xs">
                      <div>
                        <label className="block font-semibold text-[#172033] mb-1">รูปแบบการปฏิบัติงาน</label>
                        <select
                          value={workMode}
                          onChange={(e) => setWorkMode(e.target.value as WorkMode)}
                          className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs bg-white"
                        >
                          {WORK_MODE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {workMode === 'other' && (
                        <input
                          type="text"
                          value={workModeDetail}
                          onChange={(e) => setWorkModeDetail(e.target.value)}
                          placeholder="ระบุรูปแบบการปฏิบัติงานเพิ่มเติม..."
                          className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                        />
                      )}

                      <label className="flex items-start gap-2 text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={gpsUnavailable}
                          onChange={(e) => setGpsUnavailable(e.target.checked)}
                          className="rounded border-[#CBD5E1] mt-0.5"
                        />
                        <span>ไม่สามารถเข้าถึงพิกัด GPS ได้ (ส่งคำขอแบบพิเศษพร้อมเหตุผลเพื่อให้พี่เลี้ยงอนุมัติ)</span>
                      </label>

                      {gpsUnavailable && (
                        <input
                          type="text"
                          value={gpsUnavailableReason}
                          onChange={(e) => setGpsUnavailableReason(e.target.value)}
                          placeholder="ระบุเหตุผลที่ไม่สามารถระบุพิกัดได้ *"
                          className="w-full rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs"
                        />
                      )}

                      {requiresOffsiteForm && (
                        <div className="space-y-2.5 pt-2 border-t border-[#FBCFE8]">
                          <div className="text-[11px] font-semibold text-[#BE185D]">
                            ข้อมูลการลงเวลานอกสถานที่ (ไม่จำกัดระยะทาง — บันทึกเวลาจริงจากเซิร์ฟเวอร์ทันที)
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={locationName}
                              onChange={(e) => setLocationName(e.target.value)}
                              placeholder="ชื่อสถานที่ปฏิบัติงาน"
                              className="rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                            />
                            <input
                              list="si-thai-provinces"
                              value={province}
                              onChange={(e) => setProvince(e.target.value)}
                              placeholder="จังหวัด"
                              className="rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                            />
                            <datalist id="si-thai-provinces">
                              {THAI_PROVINCES.map((p) => (
                                <option key={p} value={p} />
                              ))}
                            </datalist>
                          </div>
                          <input
                            type="text"
                            value={taskDetail}
                            onChange={(e) => setTaskDetail(e.target.value)}
                            placeholder="รายละเอียดงานที่ได้รับมอบหมาย"
                            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                          />
                          <textarea
                            rows={2}
                            value={offsiteReason}
                            onChange={(e) => setOffsiteReason(e.target.value)}
                            placeholder="เหตุผลที่ปฏิบัติงานนอกพื้นที่ *"
                            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] font-medium text-[#334155] cursor-pointer">
                              <Upload size={13} />
                              {proofFile ? 'เปลี่ยนหลักฐาน' : 'แนบรูปภาพ / PDF (ไม่บังคับ)'}
                              <input
                                ref={checkInFileRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp,application/pdf"
                                className="hidden"
                                onChange={(e) => pickFile(e, setProofFile)}
                              />
                            </label>
                            {proofFile && (
                              <span className="inline-flex items-center gap-1 text-[#059669] truncate max-w-[180px]">
                                <Paperclip size={12} /> {proofFile.name}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProofFile(null);
                                    if (checkInFileRef.current) checkInFileRef.current.value = '';
                                  }}
                                  className="text-[#DC2626] cursor-pointer"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <p className="text-[11px] text-[#5B677D] flex items-start gap-1.5">
                    <Info size={13} className="shrink-0 mt-0.5 text-[#2563EB]" />
                    <span>
                      ระบบบันทึกพิกัดเฉพาะขณะกดลงเวลา (ไม่ติดตามตลอดเวลา) และบันทึกความแม่นยำ GPS เพื่อการตรวจสอบ ทั้งนี้พิกัดผ่านเว็บเบราว์เซอร์ไม่สามารถป้องกันการปลอมแปลงได้ 100%
                    </span>
                  </p>
                </div>

                {/* Action Buttons */}
                <div className="grid sm:grid-cols-2 gap-3 pt-2">
                  <button
                    type="button"
                    disabled={submittingCheckIn || !mentorMatch || Boolean(openRecord) || Boolean(todayRecord?.checkInAt)}
                    onClick={handleCheckIn}
                    className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Clock size={16} />
                    {submittingCheckIn
                      ? 'กำลังบันทึก...'
                      : requiresOffsiteForm
                      ? 'ส่งคำขอเข้างานนอกสถานที่'
                      : 'ลงเวลาเข้างาน'}
                  </button>
                  <button
                    type="button"
                    disabled={submittingCheckOut || !openRecord}
                    onClick={handleQuickCheckOutClick}
                    className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Clock size={16} />
                    {submittingCheckOut ? 'กำลังบันทึก...' : 'ลงเวลาออกงาน'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Attendance History Table */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EAF2] flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#172033]">ประวัติการลงเวลาฝึกงาน ({visibleAttendance.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">วันที่</th>
                    {!isStudent && <th className="py-3 px-4 font-semibold">นักศึกษา</th>}
                    <th className="py-3 px-4 font-semibold">รูปแบบ / สถานที่</th>
                    <th className="py-3 px-4 font-semibold">เข้า–ออก</th>
                    <th className="py-3 px-4 font-semibold">ระยะห่าง / GPS</th>
                    <th className="py-3 px-4 font-semibold text-right">เวลาปฏิบัติงานสุทธิ</th>
                    <th className="py-3 px-4 font-semibold">สถานะ</th>
                    <th className="py-3 px-4 font-semibold text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EAF2]">
                  {visibleAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-xs text-[#7A869A]">
                        ยังไม่มีประวัติการลงเวลาฝึกงาน
                      </td>
                    </tr>
                  ) : (
                    visibleAttendance.map((a) => {
                      const bd = computeAttendanceBreakdownLocal(a);
                      const pending =
                        a.approvalStatus === 'pending' ||
                        a.approvalStatus === 'revision_requested' ||
                        a.checkoutApprovalStatus === 'pending' ||
                        a.checkoutApprovalStatus === 'revision_requested';
                      const rejected = a.approvalStatus === 'rejected' || a.checkoutApprovalStatus === 'rejected';
                      const modeMeta = WORK_MODE_MAP[a.workMode ?? (a.isOffsite ? 'offsite' : 'onsite')];
                      return (
                        <tr
                          key={a.id}
                          onClick={() => openRecordDetail(a.id)}
                          className="hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <td className="py-3 px-4 font-medium whitespace-nowrap">{formatThaiDate(a.workDate)}</td>
                          {!isStudent && (
                            <td className="py-3 px-4 whitespace-nowrap">{getProfileById(a.studentId)?.fullName}</td>
                          )}
                          <td className="py-3 px-4 text-xs">
                            <div className="font-medium text-[#172033]">{modeMeta?.short ?? 'ในสถานที่'}</div>
                            {(a.locationName || a.province) && (
                              <div className="text-[11px] text-[#64748B] truncate max-w-[180px]">
                                {a.locationName} {a.province ? `(${a.province})` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                            {formatThaiTime(a.checkInAt)} – {formatThaiTime(a.checkOutAt)}
                          </td>
                          <td className="py-3 px-4 text-xs text-[#5B677D] whitespace-nowrap font-mono">
                            {a.gpsUnavailable ? 'ไม่พบ GPS' : formatDistanceSmart(a.distanceM)}
                            {a.checkInAccuracyM !== undefined ? ` (±${a.checkInAccuracyM}ม.)` : ''}
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold text-[#1D4ED8] text-right whitespace-nowrap">
                            {a.checkOutAt ? formatMinutesThai(bd.netMinutes) : 'กำลังฝึกงาน'}
                            {a.checkOutAt && bd.breakAppliedMinutes > 0 && (
                              <div className="text-[10px] font-normal text-[#64748B]">
                                (พัก {bd.breakAppliedMinutes} นาที)
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <StatusText
                              tone={rejected ? 'red' : pending ? 'amber' : a.status === 'late' ? 'amber' : a.isOffsite ? 'blue' : 'green'}
                              label={
                                rejected
                                  ? 'ไม่อนุมัติ'
                                  : a.approvalStatus === 'revision_requested'
                                  ? 'รอข้อมูลเพิ่ม'
                                  : pending
                                  ? 'รออนุมัติ'
                                  : a.status === 'late'
                                  ? 'มาสาย'
                                  : a.isOffsite
                                  ? 'นอกสถานที่ (อนุมัติ)'
                                  : a.checkOutAt
                                  ? bd.netMinutes < bd.scheduledMinutes
                                    ? 'ชั่วโมงไม่ครบ'
                                    : 'ปกติ'
                                  : 'กำลังฝึกงาน'
                              }
                            />
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <span className="text-xs font-semibold text-[#2563EB]">ดูรายละเอียด →</span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Pre-assigned Offsite Missions */}
      {tab === 'missions' && (
        <div className="space-y-4">
          {offsiteMissions.length === 0 ? (
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-10 text-center text-sm text-[#64748B]">
              ยังไม่มีภารกิจนอกสถานที่ที่มอบหมาย
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {offsiteMissions.map((m) => (
                <div key={m.id} className="bg-white rounded-xl border border-[#E6EAF2] p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#172033]">{m.title}</h3>
                      <p className="text-[#5B677D] mt-0.5">
                        {formatThaiDate(m.startDate)} – {formatThaiDate(m.endDate)} · {m.workStartTime}–{m.workEndTime} น.
                      </p>
                    </div>
                    <StatusText
                      tone={m.status === 'active' ? 'blue' : m.status === 'completed' ? 'green' : 'gray'}
                      label={m.status === 'active' ? 'กำลังใช้งาน' : m.status === 'completed' ? 'เสร็จสิ้น' : 'ยกเลิกแล้ว'}
                    />
                  </div>
                  <div className="text-[#334155] flex items-center gap-1.5">
                    <MapPin size={14} className="text-[#7C3AED] shrink-0" />
                    <span>
                      {m.locationName} {m.province ? `(${m.province})` : ''} · รัศมี {m.geofenceRadiusM} ม.
                    </span>
                    {isValidPin(m.latitude, m.longitude) && (
                      <a
                        href={`https://www.google.com/maps?q=${m.latitude},${m.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#2563EB] hover:underline ml-1"
                      >
                        แผนที่
                      </a>
                    )}
                  </div>
                  {m.description && <p className="text-[#475569]">{m.description}</p>}
                  <div className="text-[#64748B]">
                    ผู้รับผิดชอบ: {m.responsiblePerson || '—'} · นักศึกษา {m.studentIds.length} คน
                  </div>
                  {(isMentor || isAdmin) && m.status === 'active' && (m.mentorId === currentUser.id || isAdmin) && (
                    <div className="pt-2 border-t border-[#F1F5F9] flex justify-end">
                      <button
                        type="button"
                        onClick={() => void cancelOffsiteMission(m.id)}
                        className="text-[#DC2626] font-semibold hover:underline cursor-pointer"
                      >
                        ยกเลิกภารกิจ
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Special Holidays / Override Working Days */}
      {tab === 'special_days' && (
        <div className="grid lg:grid-cols-5 gap-6">
          {(isMentor || isAdmin) && (
            <form
              onSubmit={handleAddSpecialDay}
              className="lg:col-span-2 bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3 text-xs h-fit"
            >
              <h3 className="text-sm font-bold text-[#172033]">เพิ่มวันหยุดนักขัตฤกษ์ / วันทำงานพิเศษ</h3>
              <div>
                <label className="block font-medium text-[#172033] mb-1">สาขาสถานประกอบการ</label>
                <select
                  required
                  value={sdBranchId}
                  onChange={(e) => setSdBranchId(e.target.value)}
                  className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.companyName} ({b.branchName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#172033] mb-1">เฉพาะนักศึกษา (ไม่บังคับ)</label>
                <select
                  value={sdMatchId}
                  onChange={(e) => setSdMatchId(e.target.value)}
                  className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 bg-white"
                >
                  <option value="">ทุกนักศึกษาในสาขานี้</option>
                  {myMentorMatches.map((m) => (
                    <option key={m.id} value={m.id}>
                      {getProfileById(m.studentId)?.fullName ?? m.studentId}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-[#172033] mb-1">วันที่</label>
                  <input
                    type="date"
                    required
                    value={sdDate}
                    onChange={(e) => setSdDate(e.target.value)}
                    className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#172033] mb-1">ประเภท</label>
                  <select
                    value={sdType}
                    onChange={(e) => setSdType(e.target.value as 'holiday' | 'working')}
                    className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 bg-white"
                  >
                    <option value="holiday">วันหยุดพิเศษ</option>
                    <option value="working">วันทำงานพิเศษ</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                required
                value={sdTitle}
                onChange={(e) => setSdTitle(e.target.value)}
                placeholder="ชื่อวัน เช่น วันสงกรานต์ / ออกบูธวันเสาร์"
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
              />
              <input
                type="text"
                value={sdNote}
                onChange={(e) => setSdNote(e.target.value)}
                placeholder="หมายเหตุ (ไม่บังคับ)"
                className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
              />
              <button
                type="submit"
                disabled={sdBusy}
                className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer"
              >
                {sdBusy ? 'กำลังบันทึก...' : 'บันทึกวันพิเศษ'}
              </button>
            </form>
          )}

          <div className={`${isMentor || isAdmin ? 'lg:col-span-3' : 'lg:col-span-5'} bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3`}>
            <h3 className="text-sm font-bold text-[#172033]">รายการวันหยุดนักขัตฤกษ์และวันทำงานพิเศษ</h3>
            {specialDays.length === 0 ? (
              <p className="text-xs text-[#64748B] py-4">ยังไม่มีรายการวันพิเศษ (ระบบใช้วันทำงาน/วันหยุดตามตารางรายสัปดาห์)</p>
            ) : (
              <div className="divide-y divide-[#F1F5F9]">
                {specialDays.map((s) => (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <CalendarDays size={14} className={s.dayType === 'holiday' ? 'text-[#64748B]' : 'text-[#15803D]'} />
                        <span className="font-semibold text-[#172033]">{formatThaiDate(s.dayDate)}</span>
                        <span className="font-medium text-[#334155]">— {s.title}</span>
                      </div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        {s.dayType === 'holiday' ? 'กำหนดเป็นวันหยุด' : 'กำหนดเป็นวันทำงานจริง'}
                        {s.note ? ` · ${s.note}` : ''}
                      </div>
                    </div>
                    {(isAdmin || s.createdBy === currentUser.id) && (
                      <button
                        type="button"
                        onClick={() => void deleteCompanySpecialDay(s.id)}
                        className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        aria-label="ลบ"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Retroactive Corrections */}
      {tab === 'corrections' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
          <h2 className="text-base font-semibold text-[#172033] mb-3">คำขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วันตามนโยบายฐานข้อมูล)</h2>
          {corrections.length === 0 ? (
            <p className="text-xs text-[#7A869A]">ยังไม่มีคำขอแก้ไขเวลาย้อนหลัง</p>
          ) : (
            <div className="divide-y divide-[#E6EAF2]">
              {corrections.map((c) => (
                <div key={c.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#172033]">
                      {getProfileById(c.studentId)?.fullName} · วันที่ {formatThaiDate(c.workDate)}
                    </p>
                    <p className="text-xs text-[#5B677D] mt-0.5">
                      เวลาที่ขอ: <span className="font-mono">{c.requestedCheckIn.slice(11, 16)}–{c.requestedCheckOut.slice(11, 16)} น.</span> · เหตุผล: {c.reason}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.status === 'submitted' && canReviewOffsite ? (
                      <>
                        <button
                          type="button"
                          onClick={() => reviewAttendanceCorrection(c.id, 'approved', 'อนุมัติตามเหตุผล')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
                        >
                          <Check size={13} /> อนุมัติ
                        </button>
                        <button
                          type="button"
                          onClick={() => reviewAttendanceCorrection(c.id, 'rejected', 'หลักฐานไม่เพียงพอ')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                        >
                          <X size={13} /> ไม่อนุมัติ
                        </button>
                      </>
                    ) : (
                      <StatusText
                        tone={c.status === 'approved' ? 'green' : c.status === 'rejected' ? 'red' : 'amber'}
                        label={c.status === 'approved' ? 'อนุมัติแล้ว' : c.status === 'rejected' ? 'ไม่อนุมัติ' : 'รอพี่เลี้ยงอนุมัติ'}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Offsite Check-Out Modal */}
      <Modal
        open={checkOutModalOpen}
        title="ลงเวลาออกงานนอกสถานที่"
        onClose={() => !submittingCheckOut && setCheckOutModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-[#1E40AF]">
            ระบบจะบันทึกเวลาออกงานจริงจากเซิร์ฟเวอร์ทันที (แม้คำขอเข้างานยังรออนุมัติหรืออยู่นอกรัศมีหลายร้อยกิโลเมตร) เพื่อไม่ให้เวลาปฏิบัติงานคลาดเคลื่อน
          </div>
          <select
            value={outMode}
            onChange={(e) => setOutMode(e.target.value as WorkMode)}
            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2 bg-white"
          >
            {WORK_MODE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {outMode === 'other' && (
            <input
              type="text"
              value={outModeDetail}
              onChange={(e) => setOutModeDetail(e.target.value)}
              placeholder="ระบุรายละเอียดเพิ่มเติม..."
              className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
            />
          )}
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={outLocationName}
              onChange={(e) => setOutLocationName(e.target.value)}
              placeholder="ชื่อสถานที่ออกงาน"
              className="rounded-lg border border-[#E6EAF2] px-3 py-2"
            />
            <input
              list="si-thai-provinces-out"
              value={outProvince}
              onChange={(e) => setOutProvince(e.target.value)}
              placeholder="จังหวัด"
              className="rounded-lg border border-[#E6EAF2] px-3 py-2"
            />
            <datalist id="si-thai-provinces-out">
              {THAI_PROVINCES.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>
          <input
            type="text"
            value={outTaskDetail}
            onChange={(e) => setOutTaskDetail(e.target.value)}
            placeholder="งานที่ปฏิบัติ"
            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
          />
          <textarea
            rows={2}
            value={outReason}
            onChange={(e) => setOutReason(e.target.value)}
            placeholder="เหตุผลที่ออกงานนอกสถานที่"
            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
          />
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={outGpsUnavailable}
              onChange={(e) => setOutGpsUnavailable(e.target.checked)}
              className="rounded border-[#CBD5E1] mt-0.5"
            />
            <span>ไม่สามารถเข้าถึงพิกัด GPS ขณะออกงานได้</span>
          </label>
          {outGpsUnavailable && (
            <input
              type="text"
              value={outGpsReason}
              onChange={(e) => setOutGpsReason(e.target.value)}
              placeholder="ระบุเหตุผลที่ไม่มี GPS *"
              className="w-full rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2"
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] cursor-pointer">
              <Upload size={13} /> {outFile ? outFile.name : 'แนบรูป / PDF (ไม่บังคับ)'}
              <input
                ref={outFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => pickFile(e, setOutFile)}
              />
            </label>
            <button
              type="button"
              disabled={submittingCheckOut}
              onClick={() => void submitCheckOut(true)}
              className="px-4 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white font-semibold cursor-pointer"
            >
              {submittingCheckOut ? 'กำลังบันทึก...' : 'ยืนยันลงเวลาออกงาน'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Attendance Detail Modal */}
      <Modal
        open={Boolean(activeRecord)}
        title="รายละเอียดการลงเวลาฝึกงาน"
        onClose={closeRecordDetail}
        maxWidth="max-w-2xl"
      >
        {activeRecord && activeBd && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-[#E6EAF2] bg-[#F8FAFC] p-3.5">
              <div>
                <div className="text-[10px] text-[#64748B]">เวลาปฏิบัติงานจริง</div>
                <div className="font-bold text-[#172033] mt-0.5">{formatMinutesThai(activeBd.actualMinutes)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">เวลาพักที่หักจริง</div>
                <div className="font-bold text-[#172033] mt-0.5">{activeBd.breakAppliedMinutes} นาที</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">สุทธิ (รับรอง/รออนุมัติ)</div>
                <div className="font-bold text-[#2563EB] mt-0.5">{formatMinutesThai(activeBd.netMinutes)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">ชั่วโมงตามตาราง / ล่วงเวลา</div>
                <div className="font-bold text-[#7E22CE] mt-0.5">
                  {formatMinutesThai(activeBd.scheduledMinutes)} / +{activeBd.overtimeMinutes} น.
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 rounded-xl border border-[#E6EAF2] p-3.5">
              <div><strong>นักศึกษา:</strong> {activeStudent?.fullName ?? '—'}</div>
              <div><strong>วันที่:</strong> {formatThaiDate(activeRecord.workDate)}</div>
              <div><strong>เข้างาน:</strong> {formatThaiTime(activeRecord.checkInAt)} น.</div>
              <div><strong>ออกงาน:</strong> {formatThaiTime(activeRecord.checkOutAt)} น.</div>
              <div><strong>รูปแบบเข้างาน:</strong> {WORK_MODE_MAP[activeRecord.workMode ?? 'onsite']?.label ?? '—'}</div>
              <div><strong>สถานที่/จังหวัด:</strong> {activeRecord.locationName || '—'} {activeRecord.province ? `(${activeRecord.province})` : ''}</div>
              <div><strong>ระยะห่างเข้างาน:</strong> {activeRecord.gpsUnavailable ? 'ไม่พบ GPS' : formatDistanceSmart(activeRecord.distanceM)}</div>
              <div><strong>ความแม่นยำ GPS:</strong> {activeRecord.checkInAccuracyM ? `±${activeRecord.checkInAccuracyM} ม.` : '—'}</div>
              {activeRecord.offsiteReason && (
                <div className="sm:col-span-2"><strong>เหตุผลนอกสถานที่:</strong> {activeRecord.offsiteReason}</div>
              )}
              {activeRecord.isCheckoutOffsite && (
                <div className="sm:col-span-2 pt-2 border-t border-[#F1F5F9]">
                  <strong>ข้อมูลออกงานนอกสถานที่:</strong> {activeRecord.checkoutLocationName || '—'} {activeRecord.checkoutProvince ? `(${activeRecord.checkoutProvince})` : ''} · {activeRecord.checkoutOffsiteReason || '—'}
                </div>
              )}
              {activeRecord.locationWarning && (
                <div className="sm:col-span-2 text-[#B45309] bg-[#FFFBEB] rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                  <ShieldAlert size={13} /> {activeRecord.locationWarning}
                </div>
              )}
            </div>

            {/* Map inside detail modal */}
            {(isValidPin(activeRecord.companyLat, activeRecord.companyLng) || isValidPin(activeRecord.checkInLat, activeRecord.checkInLng)) && (
              <LocationPickerMap
                mode="dual"
                companyCoords={
                  isValidPin(activeRecord.companyLat, activeRecord.companyLng)
                    ? { lat: activeRecord.companyLat!, lng: activeRecord.companyLng! }
                    : null
                }
                studentCoords={
                  isValidPin(activeRecord.checkInLat, activeRecord.checkInLng)
                    ? { lat: activeRecord.checkInLat!, lng: activeRecord.checkInLng! }
                    : null
                }
                studentAccuracyM={activeRecord.checkInAccuracyM ?? null}
                radiusM={activeRecord.allowedRadiusM || 100}
                companyLabel="สถานที่อ้างอิง"
                studentLabel="จุดลงเวลาเข้า"
                heightClass="h-48"
              />
            )}

            {/* Evidence previews */}
            {(signedInUrl || signedOutUrl) && (
              <div className="grid sm:grid-cols-2 gap-3">
                {signedInUrl && (
                  <div className="rounded-lg border border-[#E6EAF2] p-2.5 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold">หลักฐานเข้างาน</span>
                      <a href={signedInUrl} target="_blank" rel="noreferrer" className="text-[#2563EB] inline-flex items-center gap-1 hover:underline">
                        <Download size={12} /> เปิดไฟล์
                      </a>
                    </div>
                    {activeRecord.proofMime === 'application/pdf' ? (
                      <div className="flex items-center gap-2 text-[#475569]"><FileText size={16} className="text-[#DC2626]" /> {activeRecord.proofName || 'เอกสาร PDF'}</div>
                    ) : (
                      <img src={signedInUrl} alt="หลักฐานเข้างาน" className="max-h-40 w-full object-contain rounded bg-[#F8FAFC]" />
                    )}
                  </div>
                )}
                {signedOutUrl && (
                  <div className="rounded-lg border border-[#E6EAF2] p-2.5 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold">หลักฐานออกงาน</span>
                      <a href={signedOutUrl} target="_blank" rel="noreferrer" className="text-[#2563EB] inline-flex items-center gap-1 hover:underline">
                        <Download size={12} /> เปิดไฟล์
                      </a>
                    </div>
                    {activeRecord.checkoutProofMime === 'application/pdf' ? (
                      <div className="flex items-center gap-2 text-[#475569]"><FileText size={16} className="text-[#DC2626]" /> {activeRecord.checkoutProofName || 'เอกสาร PDF'}</div>
                    ) : (
                      <img src={signedOutUrl} alt="หลักฐานออกงาน" className="max-h-40 w-full object-contain rounded bg-[#F8FAFC]" />
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Mentor / Admin Review Box */}
            {canMentorDecideThis && (
              <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3.5 space-y-2.5">
                <div className="font-semibold text-[#9D174D]">การพิจารณาของพี่เลี้ยง</div>
                <textarea
                  rows={2}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="ระบุเหตุผล ข้อความตอบกลับ หรือข้อมูลเพิ่มเติมที่ต้องการ..."
                  className="w-full rounded-lg border border-[#F9A8D4] bg-white px-3 py-2 text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1 text-[#9D174D] font-medium cursor-pointer">
                    <Paperclip size={13} /> {reviewFile ? reviewFile.name : 'แนบรูป/เอกสารตอบกลับ (ไม่บังคับ)'}
                    <input
                      ref={reviewFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      onChange={(e) => pickFile(e, setReviewFile)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={reviewBusy}
                      onClick={() => void handleReviewDecision('approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#16A34A] text-white font-semibold cursor-pointer"
                    >
                      <Check size={13} /> อนุมัติ
                    </button>
                    <button
                      type="button"
                      disabled={reviewBusy}
                      onClick={() => void handleReviewDecision('revision_requested')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DB2777] text-white font-semibold cursor-pointer"
                    >
                      <Info size={13} /> ขอข้อมูลเพิ่ม
                    </button>
                    <button
                      type="button"
                      disabled={reviewBusy}
                      onClick={() => void handleReviewDecision('rejected')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DC2626] text-white font-semibold cursor-pointer"
                    >
                      <XCircle size={13} /> ปฏิเสธ
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Teacher Acknowledge Only Box */}
            {canTeacherAckThis && (
              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2.5">
                <div className="font-semibold text-[#1E40AF]">รับทราบโดยครูนิเทศ (ไม่สามารถอนุมัติแทนพี่เลี้ยง)</div>
                <textarea
                  rows={2}
                  value={teacherComment}
                  onChange={(e) => setTeacherComment(e.target.value)}
                  placeholder="แสดงความคิดเห็นหรือคำแนะนำ..."
                  className="w-full rounded-lg border border-[#BFDBFE] bg-white px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={reviewBusy}
                  onClick={() => void handleTeacherAck()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
                >
                  <CheckCircle2 size={14} /> {activeRecord.teacherAcknowledged ? 'อัปเดตความเห็นครูนิเทศ' : 'รับทราบ'}
                </button>
              </div>
            )}

            {/* Conversation Messages */}
            <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-2.5">
              <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                <MessageSquare size={14} className="text-[#DB2777]" /> ข้อความตอบกลับ ({activeMessages.length})
              </div>
              {activeMessages.length === 0 ? (
                <div className="text-[#64748B]">ยังไม่มีข้อความเพิ่มเติม</div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activeMessages.map((m) => (
                    <div key={m.id} className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                      <div className="flex justify-between text-[10px] text-[#64748B] mb-1">
                        <strong className="text-[#172033]">{getProfileById(m.senderId)?.fullName ?? m.senderRole}</strong>
                        <span>{formatThaiDate(m.createdAt)} {formatThaiTime(m.createdAt)}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-[#334155]">{m.body}</p>
                      {m.attachmentPath && signedMsgUrls[m.id] && (
                        <a href={signedMsgUrls[m.id]} target="_blank" rel="noreferrer" className="text-[#2563EB] inline-flex items-center gap-1 mt-1 hover:underline">
                          <Paperclip size={11} /> {m.attachmentName || 'ไฟล์แนบ'}
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={handleSendReply} className="flex gap-2 pt-2 border-t border-[#E6EAF2]">
                <input
                  type="text"
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="พิมพ์ข้อความตอบกลับ..."
                  className="flex-1 rounded-lg border border-[#E6EAF2] px-3 py-1.5 text-xs"
                />
                <label className="px-2.5 py-1.5 rounded-lg border border-[#E6EAF2] cursor-pointer flex items-center">
                  <Paperclip size={14} className="text-[#5B677D]" />
                  <input
                    ref={replyFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="hidden"
                    onChange={(e) => pickFile(e, setReplyFile)}
                  />
                </label>
                <button
                  type="submit"
                  disabled={replyBusy}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer"
                >
                  <Send size={12} /> ส่ง
                </button>
              </form>
            </div>

            {/* History Timeline */}
            <div className="rounded-xl border border-[#E6EAF2] p-3.5 space-y-2">
              <div className="font-semibold text-[#172033] flex items-center gap-1.5">
                <History size={14} className="text-[#2563EB]" /> ประวัติการดำเนินการ
              </div>
              {activeHistory.length === 0 ? (
                <div className="text-[#64748B]">ยังไม่มีประวัติเพิ่มเติม</div>
              ) : (
                <ol className="space-y-1.5 border-l-2 border-[#DBEAFE] pl-3 ml-1">
                  {activeHistory.map((h) => (
                    <li key={h.id}>
                      <span className="font-semibold text-[#172033]">{getHistoryLabel(h.eventType)}</span>
                      <span className="text-[#64748B] ml-1.5">
                        {formatThaiDate(h.createdAt)} {formatThaiTime(h.createdAt)}
                      </span>
                      {h.note && <div className="text-[#475569]">{h.note}</div>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Create Offsite Mission Modal */}
      <Modal
        open={missionModalOpen}
        title="สร้างภารกิจนอกสถานที่ล่วงหน้า"
        onClose={() => !mBusy && setMissionModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateMission} className="space-y-3 text-xs">
          <input
            type="text"
            required
            value={mTitle}
            onChange={(e) => setMTitle(e.target.value)}
            placeholder="ชื่อภารกิจ เช่น ออกบูธงานมหกรรมอาชีพ *"
            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
          />
          <textarea
            rows={2}
            value={mDesc}
            onChange={(e) => setMDesc(e.target.value)}
            placeholder="รายละเอียดงานที่มอบหมาย"
            className="w-full rounded-lg border border-[#E6EAF2] px-3 py-2"
          />
          <div>
            <label className="block font-semibold text-[#172033] mb-1">เลือกนักศึกษา (เลือกได้หลายคน) *</label>
            <div className="flex flex-wrap gap-2">
              {myMentorMatches.map((m) => {
                const st = getProfileById(m.studentId);
                const checked = mStudentIds.includes(m.studentId);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setMStudentIds((prev) =>
                        prev.includes(m.studentId) ? prev.filter((id) => id !== m.studentId) : [...prev, m.studentId]
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                      checked
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                        : 'bg-white border-[#E6EAF2] text-[#475569]'
                    }`}
                  >
                    {st?.fullName ?? m.studentId}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-[10px] text-[#64748B] mb-0.5">วันเริ่มต้น</label>
              <input type="date" required value={mStartDate} onChange={(e) => setMStartDate(e.target.value)} className="w-full rounded-lg border border-[#E6EAF2] px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-[10px] text-[#64748B] mb-0.5">วันสิ้นสุด</label>
              <input type="date" required min={mStartDate} value={mEndDate} onChange={(e) => setMEndDate(e.target.value)} className="w-full rounded-lg border border-[#E6EAF2] px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-[10px] text-[#64748B] mb-0.5">เริ่มงาน</label>
              <input type="time" value={mStartTime} onChange={(e) => setMStartTime(e.target.value)} className="w-full rounded-lg border border-[#E6EAF2] px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-[10px] text-[#64748B] mb-0.5">เลิกงาน</label>
              <input type="time" value={mEndTime} onChange={(e) => setMEndTime(e.target.value)} className="w-full rounded-lg border border-[#E6EAF2] px-2.5 py-1.5" />
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-2">
            <input type="text" required value={mLocName} onChange={(e) => setMLocName(e.target.value)} placeholder="ชื่อสถานที่ *" className="rounded-lg border border-[#E6EAF2] px-3 py-2" />
            <input list="si-thai-provinces-m" value={mProvince} onChange={(e) => setMProvince(e.target.value)} placeholder="จังหวัด" className="rounded-lg border border-[#E6EAF2] px-3 py-2" />
            <datalist id="si-thai-provinces-m">
              {THAI_PROVINCES.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            <input type="number" min={30} max={50000} value={mRadius} onChange={(e) => setMRadius(Number(e.target.value))} placeholder="รัศมี (ม.)" className="rounded-lg border border-[#E6EAF2] px-3 py-2" />
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            <input type="text" value={mResponsible} onChange={(e) => setMResponsible(e.target.value)} placeholder="ผู้รับผิดชอบหน้างาน" className="rounded-lg border border-[#E6EAF2] px-3 py-2" />
            <input type="number" min={0} max={180} value={mBreakMin} onChange={(e) => setMBreakMin(Number(e.target.value))} placeholder="เวลาพัก (นาที)" className="rounded-lg border border-[#E6EAF2] px-3 py-2" />
          </div>
          <LocationPickerMap
            value={mCoords}
            onChange={(c) => setMCoords(c)}
            radiusM={mRadius}
            onRadiusChange={setMRadius}
            pinLabel="สถานที่ภารกิจ"
            heightClass="h-52"
          />
          <div className="flex items-center justify-between pt-2 border-t border-[#E6EAF2]">
            <label className="inline-flex items-center gap-1.5 text-[#334155] cursor-pointer">
              <Upload size={13} /> {mDocFile ? mDocFile.name : 'แนบเอกสารประกอบ (ไม่บังคับ)'}
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => pickFile(e, setMDocFile)} />
            </label>
            <button type="submit" disabled={mBusy} className="px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer">
              {mBusy ? 'กำลังบันทึก...' : 'มอบหมายภารกิจ'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Retroactive Correction Modal */}
      <Modal open={corrOpen} title="ส่งคำขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วัน)" onClose={() => setCorrOpen(false)}>
        <form onSubmit={handleCorrectionSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-[#172033] mb-1">วันที่ต้องการแก้ไข</label>
            <input type="date" required value={corrDate} onChange={(e) => setCorrDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#172033] mb-1">เวลาเข้า</label>
              <input type="datetime-local" required value={corrIn} onChange={(e) => setCorrIn(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]" />
            </div>
            <div>
              <label className="block font-medium text-[#172033] mb-1">เวลาออก</label>
              <input type="datetime-local" required value={corrOut} onChange={(e) => setCorrOut(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]" />
            </div>
          </div>
          <div>
            <label className="block font-medium text-[#172033] mb-1">เหตุผลการขอแก้ไข</label>
            <textarea required rows={3} value={corrReason} onChange={(e) => setCorrReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer">
            ส่งคำขอให้พี่เลี้ยงอนุมัติ
          </button>
        </form>
      </Modal>
    </div>
  );
}

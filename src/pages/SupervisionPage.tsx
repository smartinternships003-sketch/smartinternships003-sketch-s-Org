import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Paperclip,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatThaiDate, formatThaiTime } from '../data/constants';
import { MAX_UPLOAD_BYTES } from '../lib/supabase';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import type { SupervisionEvidenceItem, SupervisionItem } from '../types';

type FilterTab = 'all' | 'upcoming' | 'reschedule_requested' | 'completed';

const ALLOWED_EVIDENCE_MIMES = ['image/jpeg', 'image/png', 'application/pdf'];

function toDatetimeLocalValue(iso?: string): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 7 * 86400000);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date(Date.now() + 7 * 86400000);
    return new Date(fallback.getTime() - fallback.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function getSafeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SupervisionPage() {
  const {
    currentUser,
    activeRound,
    teacherMatches,
    mentorMatches,
    supervisions,
    supervisionsLoadError,
    isLoadingData,
    refreshAllData,
    getProfileById,
    getBranchById,
    scheduleSupervision,
    rescheduleSupervision,
    respondSupervision,
    recordSupervisionResult,
    getSupervisionEvidenceSignedUrl,
    toast,
  } = useApp();

  const [filterTab, setFilterTab] = useState<FilterTab>('all');

  // Create Supervision Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [mode, setMode] = useState<'onsite' | 'online'>('onsite');
  const [scheduledAt, setScheduledAt] = useState(() => toDatetimeLocalValue());
  const [locationOrLink, setLocationOrLink] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Student Reschedule Request Modal
  const [rescheduleReqTarget, setRescheduleReqTarget] = useState<SupervisionItem | null>(null);
  const [rescheduleNote, setRescheduleNote] = useState('');
  const [rescheduleReqError, setRescheduleReqError] = useState<string | null>(null);
  const [isRespondingId, setIsRespondingId] = useState<string | null>(null);

  // Teacher Reschedule Modal
  const [teacherRescheduleTarget, setTeacherRescheduleTarget] = useState<SupervisionItem | null>(null);
  const [newMode, setNewMode] = useState<'onsite' | 'online'>('onsite');
  const [newScheduledAt, setNewScheduledAt] = useState(() => toDatetimeLocalValue());
  const [newLocationOrLink, setNewLocationOrLink] = useState('');
  const [teacherRescheduleError, setTeacherRescheduleError] = useState<string | null>(null);
  const [isUpdatingSchedule, setIsUpdatingSchedule] = useState(false);

  // Record Outcome Modal
  const [resultTarget, setResultTarget] = useState<SupervisionItem | null>(null);
  const [summary, setSummary] = useState('');
  const [strengths, setStrengths] = useState('');
  const [recs, setRecs] = useState('');
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [resultError, setResultError] = useState<string | null>(null);
  const [isSavingResult, setIsSavingResult] = useState(false);
  const evidenceInputRef = useRef<HTMLInputElement | null>(null);

  // Signed URL Evidence Viewer Modal
  const [previewItem, setPreviewItem] = useState<{
    name: string;
    mime?: string;
    url: string | null;
    loading: boolean;
    error: string | null;
    path: string;
  } | null>(null);

  const isTeacher = currentUser?.role === 'teacher';
  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isAdmin = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);

  // Strictly derive selectable students from accepted, active teacher_student_matches in current round
  const matchedStudents = useMemo(() => {
    if (!currentUser || !isTeacher) return [];
    const seen = new Set<string>();
    return teacherMatches
      .filter(
        (m) =>
          m.teacherId === currentUser.id &&
          m.status === 'accepted' &&
          !m.endedAt &&
          (!activeRound || m.roundId === activeRound.id)
      )
      .map((match) => {
        if (seen.has(match.studentId)) return null;
        seen.add(match.studentId);
        const profile = getProfileById(match.studentId);
        const activeMentor = mentorMatches.find(
          (mm) =>
            mm.studentId === match.studentId &&
            mm.roundId === match.roundId &&
            mm.status === 'accepted' &&
            !mm.endedAt
        );
        const mentorProfile = activeMentor ? getProfileById(activeMentor.mentorId) : undefined;
        const branch = activeMentor ? getBranchById(activeMentor.companyBranchId) : undefined;
        return {
          studentId: match.studentId,
          roundId: match.roundId,
          fullName: profile?.fullName || 'ไม่พบชื่อนักศึกษา',
          studentCode: profile?.studentCode || '',
          studyGroup: profile?.studyGroup || '',
          mentorName: mentorProfile?.fullName || '',
          companyName: branch?.companyName || '',
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [activeRound, currentUser, getBranchById, getProfileById, isTeacher, mentorMatches, teacherMatches]);

  // Keep studentId synced with valid matched student when modal opens (fixes stale '' bug)
  useEffect(() => {
    if (!createOpen) return;
    if (matchedStudents.length === 0) {
      setStudentId('');
      return;
    }
    const stillValid = matchedStudents.some((s) => s.studentId === studentId);
    if (!stillValid) {
      setStudentId(matchedStudents[0].studentId);
    }
  }, [createOpen, matchedStudents, studentId]);

  const scopedSupervisions = useMemo(() => {
    if (!currentUser) return [];
    return [...supervisions]
      .filter((sup) => {
        if (isAdmin) return true;
        if (isTeacher) return sup.teacherId === currentUser.id;
        if (isStudent) return sup.studentId === currentUser.id;
        if (isMentor) {
          if (sup.mentorId === currentUser.id) return true;
          return mentorMatches.some(
            (mm) =>
              mm.mentorId === currentUser.id &&
              mm.studentId === sup.studentId &&
              mm.roundId === sup.roundId &&
              mm.status === 'accepted' &&
              !mm.endedAt
          );
        }
        return false;
      })
      .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());
  }, [currentUser, isAdmin, isMentor, isStudent, isTeacher, mentorMatches, supervisions]);

  const counts = useMemo(() => {
    const completed = scopedSupervisions.filter((s) => Boolean(s.completedAt)).length;
    const rescheduleRequested = scopedSupervisions.filter(
      (s) => !s.completedAt && s.studentStatus === 'reschedule_requested'
    ).length;
    const upcoming = scopedSupervisions.filter((s) => !s.completedAt).length;
    return {
      all: scopedSupervisions.length,
      upcoming,
      reschedule_requested: rescheduleRequested,
      completed,
    };
  }, [scopedSupervisions]);

  const filteredSupervisions = useMemo(() => {
    if (filterTab === 'upcoming') return scopedSupervisions.filter((s) => !s.completedAt);
    if (filterTab === 'reschedule_requested') {
      return scopedSupervisions.filter(
        (s) => !s.completedAt && s.studentStatus === 'reschedule_requested'
      );
    }
    if (filterTab === 'completed') return scopedSupervisions.filter((s) => Boolean(s.completedAt));
    return scopedSupervisions;
  }, [filterTab, scopedSupervisions]);

  if (!currentUser) return null;

  const openCreateModal = () => {
    setCreateError(null);
    setMode('onsite');
    setScheduledAt(toDatetimeLocalValue());
    setLocationOrLink('');
    setStudentId(matchedStudents[0]?.studentId ?? '');
    setCreateOpen(true);
  };

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setCreateError(null);

    if (!studentId) {
      setCreateError('กรุณาเลือกนักศึกษาที่จับคู่แล้ว');
      return;
    }
    if (!locationOrLink.trim()) {
      setCreateError(mode === 'online' ? 'กรุณาระบุลิงก์ห้องประชุมออนไลน์' : 'กรุณาระบุสถานที่เข้าพบนิเทศ');
      return;
    }

    setIsCreating(true);
    try {
      const res = await scheduleSupervision({ studentId, mode, scheduledAt, locationOrLink });
      if (!res.ok) {
        setCreateError(res.error || 'นัดหมายนิเทศไม่สำเร็จ');
        return;
      }
      setCreateOpen(false);
      setLocationOrLink('');
      setCreateError(null);
    } finally {
      setIsCreating(false);
    }
  };

  const handleStudentConfirm = async (sup: SupervisionItem) => {
    if (isRespondingId) return;
    setIsRespondingId(sup.id);
    try {
      await respondSupervision(sup.id, 'confirmed');
    } finally {
      setIsRespondingId(null);
    }
  };

  const handleStudentRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleReqTarget || isRespondingId) return;
    setRescheduleReqError(null);
    if (!rescheduleNote.trim()) {
      setRescheduleReqError('กรุณาระบุเวลาที่สะดวกและเหตุผลในการขอเลื่อนนัดหมาย');
      return;
    }
    setIsRespondingId(rescheduleReqTarget.id);
    try {
      const res = await respondSupervision(
        rescheduleReqTarget.id,
        'reschedule_requested',
        rescheduleNote
      );
      if (!res.ok) {
        setRescheduleReqError(res.error || 'ส่งคำขอเปลี่ยนเวลาไม่สำเร็จ');
        return;
      }
      setRescheduleReqTarget(null);
      setRescheduleNote('');
    } finally {
      setIsRespondingId(null);
    }
  };

  const openTeacherReschedule = (sup: SupervisionItem) => {
    setTeacherRescheduleTarget(sup);
    setNewMode(sup.mode);
    setNewScheduledAt(toDatetimeLocalValue(sup.scheduledAt));
    setNewLocationOrLink(sup.locationOrLink);
    setTeacherRescheduleError(null);
  };

  const handleTeacherRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherRescheduleTarget || isUpdatingSchedule) return;
    setTeacherRescheduleError(null);
    setIsUpdatingSchedule(true);
    try {
      const res = await rescheduleSupervision(teacherRescheduleTarget.id, {
        mode: newMode,
        scheduledAt: newScheduledAt,
        locationOrLink: newLocationOrLink,
      });
      if (!res.ok) {
        setTeacherRescheduleError(res.error || 'ปรับเวลานัดหมายไม่สำเร็จ');
        return;
      }
      setTeacherRescheduleTarget(null);
    } finally {
      setIsUpdatingSchedule(false);
    }
  };

  const handleEvidencePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;

    const valid: File[] = [];
    for (const f of picked) {
      if (f.size > MAX_UPLOAD_BYTES) {
        toast('error', `ไฟล์ "${f.name}" มีขนาดเกิน 5 MB`);
        continue;
      }
      if (!ALLOWED_EVIDENCE_MIMES.includes(f.type)) {
        toast('error', `รองรับเฉพาะ JPG, PNG และ PDF เท่านั้น (${f.name})`);
        continue;
      }
      valid.push(f);
    }
    if (valid.length > 0) {
      setPickedFiles((prev) => [...prev, ...valid]);
    }
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resultTarget || isSavingResult) return;
    setResultError(null);
    if (!summary.trim()) {
      setResultError('กรุณากรอกสรุปผลการนิเทศ');
      return;
    }

    setIsSavingResult(true);
    try {
      const res = await recordSupervisionResult(
        resultTarget.id,
        summary,
        strengths,
        recs,
        pickedFiles,
        resultTarget.evidenceFiles ?? []
      );
      if (!res.ok) {
        setResultError(res.error || 'บันทึกผลการนิเทศไม่สำเร็จ');
        return;
      }
      setResultTarget(null);
      setPickedFiles([]);
    } finally {
      setIsSavingResult(false);
    }
  };

  const handleOpenEvidence = async (ev: SupervisionEvidenceItem) => {
    if (!ev.path) {
      toast('warning', 'รายการนี้เป็นชื่อไฟล์เดิมที่ไม่มีพาธจัดเก็บบนระบบ');
      return;
    }
    setPreviewItem({
      name: ev.name,
      mime: ev.mime,
      path: ev.path,
      url: null,
      loading: true,
      error: null,
    });
    const res = await getSupervisionEvidenceSignedUrl(ev.path);
    setPreviewItem((prev) =>
      prev && prev.path === ev.path
        ? {
            ...prev,
            url: res.url,
            loading: false,
            error: res.error ?? null,
          }
        : prev
    );
  };

  const selectedStudentMeta = matchedStudents.find((s) => s.studentId === studentId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="การนิเทศการฝึกงาน"
        subtitle="นัดหมายนิเทศแบบเข้าพบหรือออนไลน์ แจ้งเตือนนักศึกษาและพี่เลี้ยงอัตโนมัติ เลื่อนนัดหมาย บันทึกผลพร้อมแนบหลักฐาน และดูประวัติย้อนหลัง"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAllData()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer whitespace-nowrap"
            >
              <RefreshCw size={14} /> รีเฟรช
            </button>
            {isTeacher && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus size={15} /> นัดหมายนิเทศใหม่
              </button>
            )}
          </div>
        }
      />

      {/* Summary & Filter Tabs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(
          [
            { key: 'all', label: 'นัดหมายทั้งหมด', value: counts.all, accent: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]' },
            { key: 'upcoming', label: 'รอดำเนินการ', value: counts.upcoming, accent: 'border-[#E6EAF2] bg-white text-[#172033]' },
            { key: 'reschedule_requested', label: 'ขอเลื่อนนัดหมาย', value: counts.reschedule_requested, accent: 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]' },
            { key: 'completed', label: 'บันทึกผลแล้ว', value: counts.completed, accent: 'border-[#FBCFE8] bg-[#FDF2F8] text-[#DB2777]' },
          ] as Array<{ key: FilterTab; label: string; value: number; accent: string }>
        ).map((card) => {
          const active = filterTab === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setFilterTab(card.key)}
              className={`rounded-xl border p-4 text-left transition cursor-pointer ${card.accent} ${
                active ? 'ring-2 ring-[#2563EB]/30' : 'hover:opacity-90'
              }`}
            >
              <p className="text-xs font-medium opacity-80">{card.label}</p>
              <p className="text-2xl font-bold mt-1">{card.value}</p>
            </button>
          );
        })}
      </div>

      {/* Error State */}
      {supervisionsLoadError && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-[#B91C1C]">
            <AlertCircle size={18} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">ไม่สามารถโหลดข้อมูลการนิเทศได้</p>
              <p className="text-xs text-[#991B1B] mt-0.5">{supervisionsLoadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshAllData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#FECACA] text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer shrink-0"
          >
            <RefreshCw size={13} /> ลองอีกครั้ง
          </button>
        </div>
      )}

      {/* Teacher Match Readiness Banner */}
      {isTeacher && matchedStudents.length === 0 && !isLoadingData && (
        <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#9D174D] space-y-0.5">
            <p className="font-semibold text-sm">ยังไม่มีนักศึกษาที่จับคู่สำเร็จในรอบการฝึกงานปัจจุบัน</p>
            <p>กรุณาจับคู่นักศึกษาให้มีสถานะยืนยันแล้ว (accepted) ก่อนจึงจะสามารถนัดหมายนิเทศได้</p>
          </div>
          <Link
            to="/matching"
            className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold whitespace-nowrap"
          >
            ไปที่ระบบจับคู่
          </Link>
        </div>
      )}

      {/* Loading State */}
      {isLoadingData && scopedSupervisions.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-10 flex flex-col items-center justify-center text-sm text-[#5B677D] gap-2">
          <Loader2 size={22} className="animate-spin text-[#2563EB]" />
          <p>กำลังโหลดข้อมูลการนิเทศฝึกงาน...</p>
        </div>
      ) : filteredSupervisions.length === 0 ? (
        /* Empty State */
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-10 flex flex-col items-center justify-center text-center gap-2">
          <History size={28} className="text-[#94A3B8]" />
          <p className="text-sm font-semibold text-[#172033]">
            {filterTab === 'all' ? 'ยังไม่มีรายการนัดหมายนิเทศ' : 'ไม่พบรายการในตัวกรองนี้'}
          </p>
          <p className="text-xs text-[#5B677D] max-w-md">
            {isTeacher
              ? 'กดปุ่ม “นัดหมายนิเทศใหม่” เพื่อสร้างกำหนดการนิเทศให้นักศึกษาที่คุณดูแล ระบบจะแจ้งเตือนนักศึกษาและพี่เลี้ยงอัตโนมัติ'
              : isStudent
              ? 'เมื่อครูนิเทศนัดหมายการนิเทศ รายการจะแสดงที่นี่เพื่อให้คุณยืนยันหรือขอปรับเวลาได้'
              : isMentor
              ? 'เมื่อครูนิเทศนัดหมายการนิเทศนักศึกษาที่คุณดูแล รายการจะแสดงที่นี่อัตโนมัติ'
              : 'ยังไม่มีข้อมูลการนิเทศในรอบปัจจุบัน'}
          </p>
          {isTeacher && matchedStudents.length > 0 && filterTab === 'all' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus size={15} /> นัดหมายนิเทศใหม่
            </button>
          )}
        </div>
      ) : (
        /* Supervision List */
        <div className="space-y-4">
          {filteredSupervisions.map((sup) => {
            const student = getProfileById(sup.studentId);
            const teacher = getProfileById(sup.teacherId);
            const mentor = sup.mentorId ? getProfileById(sup.mentorId) : undefined;
            const meetingUrl = getSafeExternalUrl(sup.locationOrLink);
            const evidenceList: SupervisionEvidenceItem[] =
              sup.evidenceFiles && sup.evidenceFiles.length > 0
                ? sup.evidenceFiles
                : sup.evidenceNames.map((n) => ({ name: n }));

            return (
              <div key={sup.id} className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
                      {sup.mode === 'online' ? (
                        <Video size={16} className="text-[#DB2777]" />
                      ) : (
                        <MapPin size={16} className="text-[#2563EB]" />
                      )}
                      นิเทศครั้งที่ {sup.visitNumber} ({sup.mode === 'online' ? 'ออนไลน์' : 'เข้าพบสถานที่จริง'})
                    </h2>
                    <p className="text-xs text-[#5B677D] mt-0.5">
                      นักศึกษา: <strong className="text-[#334155]">{student?.fullName ?? 'ไม่ระบุชื่อ'}</strong>
                      {student?.studentCode ? ` (${student.studentCode})` : ''}
                      {' · '}ครูนิเทศ: {teacher?.fullName ?? 'ไม่ระบุชื่อ'}
                      {mentor ? ` · พี่เลี้ยง: ${mentor.fullName}` : ''}
                    </p>
                  </div>
                  <StatusText
                    tone={
                      sup.completedAt
                        ? 'green'
                        : sup.studentStatus === 'confirmed'
                        ? 'blue'
                        : sup.studentStatus === 'reschedule_requested'
                        ? 'amber'
                        : 'gray'
                    }
                    label={
                      sup.completedAt
                        ? 'บันทึกผลเรียบร้อย'
                        : sup.studentStatus === 'confirmed'
                        ? 'นักศึกษายืนยันแล้ว'
                        : sup.studentStatus === 'reschedule_requested'
                        ? 'ขอเลื่อนนัดหมาย'
                        : 'รอนักศึกษายืนยัน'
                    }
                  />
                </div>

                <div className="text-xs text-[#334155] space-y-1.5 pt-2 border-t border-[#E6EAF2]">
                  <p>
                    วันเวลา: <strong>{formatThaiDate(sup.scheduledAt)} เวลา {formatThaiTime(sup.scheduledAt)} น.</strong>
                  </p>
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span>{sup.mode === 'online' ? 'ลิงก์ห้องประชุม:' : 'สถานที่:'}</span>
                    {meetingUrl ? (
                      <a
                        href={meetingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium break-all"
                      >
                        {sup.locationOrLink} <ExternalLink size={12} />
                      </a>
                    ) : (
                      <span className="break-all">{sup.locationOrLink}</span>
                    )}
                  </p>
                  <p className={sup.mentorNotified ? 'text-[#047857]' : 'text-[#64748B]'}>
                    {sup.mentorId
                      ? sup.mentorNotified
                        ? `แจ้งเตือนพี่เลี้ยงสถานประกอบการแล้ว (${mentor?.fullName ?? 'พี่เลี้ยง'})`
                        : 'รอแจ้งเตือนพี่เลี้ยงสถานประกอบการ'
                      : 'ยังไม่ได้จับคู่พี่เลี้ยงในรอบนี้ (แจ้งเตือนนักศึกษาแล้ว)'}
                  </p>
                  {sup.rescheduleNote && (
                    <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[#92400E]">
                      <strong>หมายเหตุขอเลื่อนจากนักศึกษา:</strong> {sup.rescheduleNote}
                    </div>
                  )}
                </div>

                {sup.completedAt && (
                  <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] text-xs space-y-1.5">
                    <p className="text-[#475569]">
                      บันทึกผลเมื่อ: {formatThaiDate(sup.completedAt)} เวลา {formatThaiTime(sup.completedAt)} น.
                    </p>
                    <p><strong>สรุปผล:</strong> {sup.summary || '-'}</p>
                    <p><strong>จุดเด่น:</strong> {sup.strengths || '-'}</p>
                    <p><strong>ข้อเสนอแนะ:</strong> {sup.recommendations || '-'}</p>

                    {evidenceList.length > 0 && (
                      <div className="pt-2 border-t border-[#E6EAF2] space-y-1.5">
                        <p className="font-semibold text-[#334155] flex items-center gap-1">
                          <Paperclip size={13} /> หลักฐานการนิเทศ ({evidenceList.length} ไฟล์)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {evidenceList.map((ev, idx) => (
                            <button
                              key={`${sup.id}-ev-${idx}`}
                              type="button"
                              onClick={() => void handleOpenEvidence(ev)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-medium cursor-pointer"
                            >
                              {ev.mime?.startsWith('image/') ? (
                                <ImageIcon size={13} />
                              ) : (
                                <FileText size={13} />
                              )}
                              <span className="max-w-[200px] truncate">{ev.name}</span>
                              {ev.size ? <span className="opacity-70">({formatBytes(ev.size)})</span> : null}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!sup.completedAt && (isStudent || isTeacher) && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E6EAF2]">
                    {isStudent && sup.studentId === currentUser.id && (
                      <>
                        {sup.studentStatus !== 'confirmed' && (
                          <button
                            type="button"
                            disabled={isRespondingId === sup.id}
                            onClick={() => void handleStudentConfirm(sup)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                          >
                            {isRespondingId === sup.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Check size={13} />
                            )}
                            ยืนยันเวลานิเทศ
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isRespondingId === sup.id}
                          onClick={() => {
                            setRescheduleReqTarget(sup);
                            setRescheduleNote(sup.rescheduleNote || '');
                            setRescheduleReqError(null);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-xs font-semibold text-[#5B677D] cursor-pointer"
                        >
                          <Clock size={13} /> ขอเปลี่ยนเวลา
                        </button>
                      </>
                    )}
                    {isTeacher && sup.teacherId === currentUser.id && (
                      <>
                        <button
                          type="button"
                          onClick={() => openTeacherReschedule(sup)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
                        >
                          <CalendarClock size={13} /> ปรับเวลานัดหมาย
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResultTarget(sup);
                            setSummary(sup.summary || '');
                            setStrengths(sup.strengths || '');
                            setRecs(sup.recommendations || '');
                            setPickedFiles([]);
                            setResultError(null);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                        >
                          <Check size={13} /> บันทึกผลการนิเทศ
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Supervision Modal */}
      <Modal
        open={createOpen}
        title="นัดหมายนิเทศการฝึกงาน"
        onClose={() => {
          if (!isCreating) setCreateOpen(false);
        }}
      >
        <form onSubmit={handleSchedule} className="space-y-3.5">
          {createError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{createError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">
              นักศึกษา (เฉพาะที่จับคู่ยืนยันแล้วในรอบปัจจุบัน)
            </label>
            {matchedStudents.length === 0 ? (
              <div className="rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] px-3 py-2.5 text-xs text-[#9D174D]">
                ยังไม่มีนักศึกษาที่จับคู่สำเร็จในรอบปัจจุบัน กรุณาไปที่หน้า{' '}
                <Link to="/matching" className="underline font-semibold" onClick={() => setCreateOpen(false)}>
                  ระบบจับคู่
                </Link>
              </div>
            ) : (
              <>
                <select
                  required
                  value={studentId}
                  onChange={(e) => {
                    setStudentId(e.target.value);
                    setCreateError(null);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="">-- เลือกนักศึกษาที่จับคู่แล้ว --</option>
                  {matchedStudents.map((s) => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.fullName}
                      {s.studentCode ? ` (${s.studentCode})` : ''}
                      {s.studyGroup ? ` · ${s.studyGroup}` : ''}
                    </option>
                  ))}
                </select>
                {selectedStudentMeta && (
                  <p className="text-[11px] text-[#5B677D] mt-1">
                    {selectedStudentMeta.mentorName
                      ? `พี่เลี้ยง: ${selectedStudentMeta.mentorName}${
                          selectedStudentMeta.companyName ? ` (${selectedStudentMeta.companyName})` : ''
                        }`
                      : 'นักศึกษารายนี้ยังไม่มีพี่เลี้ยงที่ยืนยันในรอบปัจจุบัน (ระบบจะแจ้งเตือนนักศึกษาก่อน)'}
                  </p>
                )}
              </>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">รูปแบบการนิเทศ</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'onsite' | 'online')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="onsite">เข้าพบ ณ สถานประกอบการ</option>
              <option value="online">ออนไลน์ (วิดีโอคอล)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">วันและเวลานัดหมาย</label>
            <input
              type="datetime-local"
              required
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">
              {mode === 'online' ? 'ลิงก์ห้องประชุม (Google Meet / Zoom / Teams)' : 'สถานที่ / ห้องประชุม'}
            </label>
            <input
              required
              placeholder={mode === 'online' ? 'https://meet.google.com/...' : 'เช่น ห้องประชุมชั้น 2 สำนักงานใหญ่'}
              value={locationOrLink}
              onChange={(e) => setLocationOrLink(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>

          <button
            type="submit"
            disabled={isCreating || matchedStudents.length === 0 || !studentId}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {isCreating ? (
              <>
                <Loader2 size={16} className="animate-spin" /> กำลังสร้างนัดหมาย...
              </>
            ) : (
              'สร้างนัดหมายและแจ้งเตือน'
            )}
          </button>
        </form>
      </Modal>

      {/* Student Reschedule Request Modal */}
      <Modal
        open={Boolean(rescheduleReqTarget)}
        title="ขอเปลี่ยนเวลานิเทศ"
        onClose={() => {
          if (!isRespondingId) setRescheduleReqTarget(null);
        }}
      >
        <form onSubmit={handleStudentRescheduleSubmit} className="space-y-3.5">
          {rescheduleReqError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {rescheduleReqError}
            </div>
          )}
          <textarea
            rows={3}
            required
            placeholder="ระบุวันเวลาที่สะดวกและเหตุผล..."
            value={rescheduleNote}
            onChange={(e) => setRescheduleNote(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <button
            type="submit"
            disabled={Boolean(isRespondingId)}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {isRespondingId ? <Loader2 size={15} className="animate-spin" /> : null}
            ส่งคำขอเปลี่ยนเวลา
          </button>
        </form>
      </Modal>

      {/* Teacher Reschedule Modal */}
      <Modal
        open={Boolean(teacherRescheduleTarget)}
        title="ปรับวันและเวลานัดหมายนิเทศ"
        onClose={() => {
          if (!isUpdatingSchedule) setTeacherRescheduleTarget(null);
        }}
      >
        <form onSubmit={handleTeacherRescheduleSubmit} className="space-y-3.5">
          {teacherRescheduleTarget?.rescheduleNote && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
              <strong>คำขอจากนักศึกษา:</strong> {teacherRescheduleTarget.rescheduleNote}
            </div>
          )}
          {teacherRescheduleError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {teacherRescheduleError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">รูปแบบการนิเทศ</label>
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as 'onsite' | 'online')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="onsite">เข้าพบ ณ สถานประกอบการ</option>
              <option value="online">ออนไลน์ (วิดีโอคอล)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">วันและเวลาใหม่</label>
            <input
              type="datetime-local"
              required
              value={newScheduledAt}
              onChange={(e) => setNewScheduledAt(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">
              {newMode === 'online' ? 'ลิงก์ห้องประชุม' : 'สถานที่ / ห้องประชุม'}
            </label>
            <input
              required
              value={newLocationOrLink}
              onChange={(e) => setNewLocationOrLink(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <button
            type="submit"
            disabled={isUpdatingSchedule}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {isUpdatingSchedule ? <Loader2 size={15} className="animate-spin" /> : null}
            บันทึกกำหนดการใหม่และแจ้งเตือน
          </button>
        </form>
      </Modal>

      {/* Record Result Modal */}
      <Modal
        open={Boolean(resultTarget)}
        title="บันทึกผลการนิเทศ"
        onClose={() => {
          if (!isSavingResult) setResultTarget(null);
        }}
      >
        <form onSubmit={handleSaveResult} className="space-y-3.5">
          {resultError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {resultError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">สรุปผลการเข้าพบ/สนทนา *</label>
            <textarea
              rows={2}
              required
              placeholder="สรุปผลการเข้าพบ/สนทนา"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">จุดเด่นของนักศึกษา</label>
            <textarea
              rows={2}
              placeholder="จุดเด่นของนักศึกษา"
              value={strengths}
              onChange={(e) => setStrengths(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">ข้อเสนอแนะเพื่อพัฒนา</label>
            <textarea
              rows={2}
              placeholder="ข้อเสนอแนะเพื่อพัฒนา"
              value={recs}
              onChange={(e) => setRecs(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1">
              แนบภาพถ่าย/หลักฐานการนิเทศ (JPG, PNG, PDF ไม่เกิน 5 MB ต่อไฟล์)
            </label>
            <input
              ref={evidenceInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,application/pdf"
              onChange={handleEvidencePick}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => evidenceInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] text-[#DB2777] text-xs font-semibold cursor-pointer"
            >
              <Upload size={14} /> เลือกไฟล์หลักฐาน
            </button>
            {pickedFiles.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {pickedFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] text-xs"
                  >
                    <span className="truncate text-[#334155]">
                      {file.name} <span className="text-[#64748B]">({formatBytes(file.size)})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[#DC2626] hover:text-[#B91C1C] cursor-pointer shrink-0"
                      aria-label={`ลบไฟล์ ${file.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="submit"
            disabled={isSavingResult}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {isSavingResult ? (
              <>
                <Loader2 size={16} className="animate-spin" /> กำลังอัปโหลดและบันทึกผล...
              </>
            ) : (
              'บันทึกผลการนิเทศ'
            )}
          </button>
        </form>
      </Modal>

      {/* Signed URL Evidence Preview Modal */}
      <Modal
        open={Boolean(previewItem)}
        title={previewItem?.name || 'หลักฐานการนิเทศ'}
        onClose={() => setPreviewItem(null)}
      >
        {previewItem && (
          <div className="space-y-3">
            {previewItem.loading ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#5B677D]">
                <Loader2 size={22} className="animate-spin text-[#2563EB]" />
                <span>กำลังสร้างลิงก์ปลอดภัยสำหรับเปิดดูไฟล์...</span>
              </div>
            ) : previewItem.error || !previewItem.url ? (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#B91C1C] space-y-2">
                <p className="font-semibold">ไม่สามารถเปิดไฟล์หลักฐานได้</p>
                <p>{previewItem.error || 'ไม่พบไฟล์หรือไม่มีสิทธิ์เข้าถึง'}</p>
              </div>
            ) : (
              <>
                {(previewItem.mime?.startsWith('image/') ||
                  /\.(jpg|jpeg|png)$/i.test(previewItem.name)) && (
                  <img
                    src={previewItem.url}
                    alt={previewItem.name}
                    className="w-full max-h-[60vh] object-contain rounded-lg border border-[#E6EAF2] bg-[#F8FAFC]"
                  />
                )}
                {(previewItem.mime === 'application/pdf' || /\.pdf$/i.test(previewItem.name)) && (
                  <iframe
                    src={previewItem.url}
                    title={previewItem.name}
                    className="w-full h-[60vh] rounded-lg border border-[#E6EAF2]"
                  />
                )}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
                  <a
                    href={previewItem.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
                  >
                    <ExternalLink size={13} /> เปิดในแท็บใหม่ / ดาวน์โหลด
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewItem(null)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E6EAF2] text-xs font-semibold text-[#5B677D] cursor-pointer"
                  >
                    <X size={13} /> ปิด
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

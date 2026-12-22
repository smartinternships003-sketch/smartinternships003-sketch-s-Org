import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Building2,
  Check,
  Clock,
  Eye,
  GraduationCap,
  History,
  Loader2,
  QrCode,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useApp } from '../context/AppContext';
import { DAY_LABELS_TH, SHIFT_LABELS, formatThaiDate } from '../data/constants';
import { canApproveMatchRequest, canCancelMatchRequest } from '../lib/rbac';
import { Modal, PageHeader, StatusText, VerifiedBadge } from '../components/ui/Common';
import type { MatchRequest, MatchingStudentCandidate, ShiftType } from '../types';

type MatchingTabKey = 'student_mentor' | 'student_teacher' | 'mentor_home' | 'teacher_home' | 'admin_mentor' | 'admin_teacher' | 'invite' | 'history';

export function MatchingPage() {
  const {
    currentUser,
    profiles,
    branches,
    matchRequests,
    teacherMatches,
    mentorMatches,
    inviteCodes,
    matchHistory,
    getProfileById,
    getBranchById,
    createMatchRequest,
    respondMatchRequest,
    createInviteCode,
    redeemInviteCode,
    configureMentorSchedule,
    searchStudentsForMatching,
    toast,
  } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isTeacher = currentUser?.role === 'teacher';
  const isAdminRole = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);

  const defaultTab: MatchingTabKey = isTeacher
    ? 'teacher_home'
    : isMentor
    ? 'mentor_home'
    : isAdminRole
    ? 'admin_mentor'
    : 'student_mentor';

  const [tab, setTab] = useState<MatchingTabKey>(defaultTab);
  const [search, setSearch] = useState('');
  const [teacherCandidates, setTeacherCandidates] = useState<MatchingStudentCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [redeemInput, setRedeemInput] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Teacher confirm request modal
  const [confirmStudent, setConfirmStudent] = useState<MatchingStudentCandidate | null>(null);
  const [teacherReqMsg, setTeacherReqMsg] = useState('');

  // Student confirm internship request modal
  const [confirmMentor, setConfirmMentor] = useState<{ mentorId: string; mentorName: string; branchId?: string; branchLabel: string } | null>(null);
  const [studentReqMsg, setStudentReqMsg] = useState('');

  // Request detail modal (opened directly from notification ?requestId=... or clicking a request)
  const [detailRequest, setDetailRequest] = useState<MatchRequest | null>(null);

  // Reject reason modal
  const [rejectTarget, setRejectTarget] = useState<MatchRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Schedule modal (mentor-only)
  const [scheduleModalId, setScheduleModalId] = useState<string | null>(null);
  const [shiftType, setShiftType] = useState<ShiftType>('normal');
  const [workStart, setWorkStart] = useState('08:30');
  const [workEnd, setWorkEnd] = useState('16:30');
  const [breakMinutes, setBreakMinutes] = useState(60);
  const [breakStart, setBreakStart] = useState('12:00');
  const [breakEnd, setBreakEnd] = useState('13:00');
  const [lateGrace, setLateGrace] = useState(15);
  const [holidays, setHolidays] = useState<number[]>([0, 6]);

  // Keep active tab valid for the current role
  const allowedTabs = useMemo<Array<{ key: MatchingTabKey; label: string }>>(() => {
    if (isTeacher) {
      return [
        { key: 'teacher_home', label: 'จับคู่นักศึกษา' },
        { key: 'invite', label: 'รหัสเชิญ & QR Code' },
        { key: 'history', label: 'ประวัติการจับคู่' },
      ];
    }
    if (isMentor) {
      return [
        { key: 'mentor_home', label: 'สถานประกอบการ & คำขอฝึกงาน' },
        { key: 'invite', label: 'รหัสเชิญ & QR Code' },
        { key: 'history', label: 'ประวัติการจับคู่' },
      ];
    }
    if (isAdminRole) {
      return [
        { key: 'admin_mentor', label: 'ภาพรวมพี่เลี้ยง / สถานประกอบการ' },
        { key: 'admin_teacher', label: 'ภาพรวมครูนิเทศ' },
        { key: 'history', label: 'ประวัติการจับคู่' },
      ];
    }
    // Student
    return [
      { key: 'student_mentor', label: 'ค้นหาสถานประกอบการ' },
      { key: 'student_teacher', label: 'คำขอจากครูนิเทศ' },
      { key: 'invite', label: 'กรอกรหัสเชิญ' },
      { key: 'history', label: 'ประวัติการจับคู่' },
    ];
  }, [isAdminRole, isMentor, isTeacher]);

  const activeTab: MatchingTabKey = allowedTabs.some((t) => t.key === tab)
    ? tab
    : allowedTabs[0].key;

  // Deep-link from notification bell: /matching?requestId=<uuid>
  useEffect(() => {
    const reqId = searchParams.get('requestId');
    if (!reqId || matchRequests.length === 0) return;
    const found = matchRequests.find((r) => r.id === reqId);
    if (!found) return;

    setDetailRequest(found);
    if (isStudent) {
      setTab(found.matchType === 'teacher_student' ? 'student_teacher' : 'student_mentor');
    } else if (isTeacher) {
      setTab('teacher_home');
    } else if (isMentor) {
      setTab('mentor_home');
    } else if (isAdminRole) {
      setTab(found.matchType === 'teacher_student' ? 'admin_teacher' : 'admin_mentor');
    }
    // Clean URL param after opening modal so closing it won't re-open
    const next = new URLSearchParams(searchParams);
    next.delete('requestId');
    setSearchParams(next, { replace: true });
  }, [isAdminRole, isMentor, isStudent, isTeacher, matchRequests, searchParams, setSearchParams]);

  // Safe minimal student directory search for Teachers via SECURITY DEFINER RPC
  useEffect(() => {
    if (!currentUser || !isTeacher || activeTab !== 'teacher_home') return;
    let cancelled = false;
    setLoadingCandidates(true);
    searchStudentsForMatching(search)
      .then((list) => {
        if (!cancelled) setTeacherCandidates(list);
      })
      .finally(() => {
        if (!cancelled) setLoadingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUser, isTeacher, search, searchStudentsForMatching]);

  if (!currentUser) return null;

  const myAcceptedMentorMatch = isStudent
    ? mentorMatches.find((m) => m.studentId === currentUser.id && m.status === 'accepted')
    : undefined;
  const myAcceptedTeacherMatch = isStudent
    ? teacherMatches.find((t) => t.studentId === currentUser.id && t.status === 'accepted')
    : undefined;

  const mentorBranch = isMentor ? getBranchById(currentUser.companyBranchId) : undefined;
  const visibleMentorMatches = mentorMatches.filter((m) => {
    if (m.status !== 'accepted') return false;
    if (isStudent) return m.studentId === currentUser.id;
    if (isMentor) return m.mentorId === currentUser.id;
    return true;
  });
  const visibleTeacherMatches = teacherMatches.filter((t) => {
    if (t.status !== 'accepted') return false;
    if (isStudent) return t.studentId === currentUser.id;
    if (isTeacher) return t.teacherId === currentUser.id;
    return true;
  });

  const approvedMentors = profiles.filter(
    (p) =>
      p.role === 'mentor' &&
      p.accountStatus === 'approved' &&
      (p.fullName.toLowerCase().includes(search.toLowerCase()) ||
        (getBranchById(p.companyBranchId)?.companyName ?? '').toLowerCase().includes(search.toLowerCase()) ||
        (getBranchById(p.companyBranchId)?.branchName ?? '').toLowerCase().includes(search.toLowerCase()))
  );

  const visibleInvites = inviteCodes.filter((inv) => {
    if (isTeacher) return inv.matchType === 'teacher_student' && inv.ownerId === currentUser.id;
    if (isMentor) return inv.matchType === 'mentor_student' && inv.ownerId === currentUser.id;
    return true;
  });

  const pageTitle = isTeacher
    ? 'ระบบจับคู่นักศึกษา'
    : isMentor
    ? 'ระบบจับคู่นักศึกษาฝึกงาน'
    : isAdminRole
    ? 'ภาพรวมการจับคู่ทั้งระบบ'
    : 'ระบบจับคู่สถานที่ฝึกงานและครูนิเทศ';

  const pageSubtitle = isTeacher
    ? 'ค้นหานักศึกษา ส่งคำขอเป็นครูนิเทศ ติดตามสถานะการตอบรับ และดูสถานที่ฝึกงานของนักศึกษาในความดูแล'
    : isMentor
    ? 'พิจารณาคำขอเข้าฝึกงานจากนักศึกษา จัดการตารางเวลางาน และสร้างรหัสเชิญประจำสาขา'
    : isAdminRole
    ? 'ตรวจสอบสถานะและประวัติการจับคู่ทั้งหมด การย้ายสถานประกอบการหรือเปลี่ยนครูนิเทศดำเนินการผ่านศูนย์ผู้ดูแลระบบพร้อมบันทึก Audit Log'
    : 'ค้นหาสถานประกอบการเพื่อส่งคำขอฝึกงาน และตอบรับคำขอจากครูนิเทศ (นักศึกษาไม่สามารถอนุมัติคำขอเข้าฝึกงานของตนเองได้)';

  const pendingTeacherReqCountForStudent = matchRequests.filter(
    (r) => r.matchType === 'teacher_student' && r.targetId === currentUser.id && r.status === 'pending'
  ).length;

  const toggleHoliday = (day: number) => {
    setHolidays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const openScheduleModal = (matchId: string) => {
    const m = mentorMatches.find((x) => x.id === matchId);
    if (!m || m.mentorId !== currentUser.id) return;
    setShiftType(m.shiftType);
    setWorkStart(m.workStartTime || '08:30');
    setWorkEnd(m.workEndTime || '16:30');
    setBreakMinutes(m.breakMinutes ?? 60);
    setBreakStart(m.breakStartTime || '12:00');
    setBreakEnd(m.breakEndTime || '13:00');
    setLateGrace(m.lateGraceMinutes ?? 15);
    setHolidays(Array.isArray(m.holidayDays) && m.holidayDays.length > 0 ? m.holidayDays : [0, 6]);
    setScheduleModalId(matchId);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModalId || busyKey) return;
    setBusyKey(`sched:${scheduleModalId}`);
    try {
      await configureMentorSchedule(scheduleModalId, {
        shiftType,
        workStartTime: workStart,
        workEndTime: workEnd,
        breakMinutes,
        breakStartTime: breakStart,
        breakEndTime: breakEnd,
        holidayDays: holidays,
        lateGraceMinutes: lateGrace,
      });
      setScheduleModalId(null);
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmTeacherRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmStudent || busyKey) return;
    setBusyKey(`req-t:${confirmStudent.id}`);
    try {
      const res = await createMatchRequest(
        'teacher_student',
        confirmStudent.id,
        confirmStudent.id,
        undefined,
        teacherReqMsg.trim() || undefined
      );
      if (res.ok) {
        setConfirmStudent(null);
        setTeacherReqMsg('');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmMentorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmMentor || busyKey) return;
    setBusyKey(`req-m:${confirmMentor.mentorId}`);
    try {
      const res = await createMatchRequest(
        'mentor_student',
        confirmMentor.mentorId,
        currentUser.id,
        confirmMentor.branchId,
        studentReqMsg.trim() || undefined
      );
      if (res.ok) {
        setConfirmMentor(null);
        setStudentReqMsg('');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRespond = async (requestId: string, action: 'accepted' | 'rejected' | 'cancelled', note?: string) => {
    if (busyKey) return;
    setBusyKey(`resp:${requestId}:${action}`);
    try {
      const res = await respondMatchRequest(requestId, action, note);
      if (res.ok) {
        if (detailRequest?.id === requestId) setDetailRequest(null);
        if (rejectTarget?.id === requestId) {
          setRejectTarget(null);
          setRejectReason('');
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (rejectTarget.matchType === 'mentor_student' && !rejectReason.trim()) {
      toast('error', 'กรุณาระบุเหตุผลในการปฏิเสธคำขอเข้าฝึกงาน');
      return;
    }
    await handleRespond(rejectTarget.id, 'rejected', rejectReason.trim() || 'ปฏิเสธคำขอจับคู่');
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey) return;
    setBusyKey('redeem');
    try {
      const res = await redeemInviteCode(redeemInput);
      if (res.ok) {
        toast('success', res.message);
        setRedeemInput('');
      } else {
        toast('error', res.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateInvite = async (type: 'mentor_student' | 'teacher_student') => {
    if (busyKey) return;
    setBusyKey(`invite:${type}`);
    try {
      await createInviteCode(type, type === 'mentor_student' ? currentUser.companyBranchId ?? branches[0]?.id : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* SINGLE Back button lives inside PageHeader */}
      <PageHeader
        title={pageTitle}
        subtitle={pageSubtitle}
        actions={
          isAdminRole ? (
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              จัดการย้ายคู่ / ตรวจสอบในหน้า Admin
            </button>
          ) : undefined
        }
      />

      {/* Role Policy Notice */}
      {isStudent && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/70 px-4 py-3 text-xs text-[#1E40AF] flex items-start gap-2">
          <ShieldAlert size={15} className="shrink-0 mt-0.5" />
          <span>
            คุณสามารถส่งคำขอเข้าฝึกงานไปยังสถานประกอบการ ยกเลิกคำขอที่ยังไม่ถูกอนุมัติ และตอบรับ/ปฏิเสธคำขอจากครูนิเทศได้ การอนุมัติรับเข้าฝึกงานต้องดำเนินการโดยพี่เลี้ยงสถานประกอบการเท่านั้น
          </span>
        </div>
      )}

      {/* Role-Specific Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {allowedTabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === item.key ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D] hover:text-[#172033]'
            }`}
          >
            <span>{item.label}</span>
            {item.key === 'student_teacher' && pendingTeacherReqCountForStudent > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#DB2777] text-white text-[10px] font-bold tabular-nums">
                {pendingTeacherReqCountForStudent}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ================================================================= */}
      {/* STUDENT: My Mentor + Search Companies + My Internship Requests    */}
      {/* ================================================================= */}
      {isStudent && activeTab === 'student_mentor' && (
        <div className="space-y-6">
          {/* Student summary cards: My Mentor & My Teacher */}
          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#5B677D] flex items-center gap-1.5">
                <Building2 size={14} className="text-[#2563EB]" /> พี่เลี้ยง / สถานประกอบการของฉัน
              </p>
              {myAcceptedMentorMatch ? (
                <>
                  <p className="text-sm font-bold text-[#172033] flex items-center gap-1">
                    {getProfileById(myAcceptedMentorMatch.mentorId)?.fullName || 'พี่เลี้ยง'}
                    <VerifiedBadge verified={getProfileById(myAcceptedMentorMatch.mentorId)?.isVerified} size={14} />
                  </p>
                  <p className="text-xs text-[#5B677D]">
                    {getBranchById(myAcceptedMentorMatch.companyBranchId)?.companyName} ({getBranchById(myAcceptedMentorMatch.companyBranchId)?.branchName})
                  </p>
                  <p className="text-[11px] text-[#7A869A]">
                    {SHIFT_LABELS[myAcceptedMentorMatch.shiftType]} {myAcceptedMentorMatch.workStartTime}–{myAcceptedMentorMatch.workEndTime} น.
                  </p>
                </>
              ) : (
                <p className="text-xs text-[#7A869A]">ยังไม่มีสถานประกอบการที่อนุมัติแล้ว</p>
              )}
            </div>

            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-1.5">
              <p className="text-xs font-semibold text-[#5B677D] flex items-center gap-1.5">
                <GraduationCap size={14} className="text-[#DB2777]" /> ครูนิเทศของฉัน
              </p>
              {myAcceptedTeacherMatch ? (
                <>
                  <p className="text-sm font-bold text-[#172033] flex items-center gap-1">
                    {getProfileById(myAcceptedTeacherMatch.teacherId)?.fullName || 'ครูนิเทศ'}
                    <VerifiedBadge verified={getProfileById(myAcceptedTeacherMatch.teacherId)?.isVerified} size={14} />
                  </p>
                  <p className="text-xs text-[#5B677D]">
                    ยืนยันตั้งแต่ {formatThaiDate(myAcceptedTeacherMatch.startedAt)}
                  </p>
                </>
              ) : (
                <p className="text-xs text-[#7A869A]">
                  ยังไม่มีครูนิเทศที่ยืนยันแล้ว {pendingTeacherReqCountForStudent > 0 ? `(มีคำขอรอตอบรับ ${pendingTeacherReqCountForStudent} รายการ)` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
              <h2 className="text-base font-semibold text-[#172033] mb-3">ค้นหาสถานประกอบการและส่งคำขอเข้าฝึกงาน</h2>
              <div className="relative mb-4">
                <Search size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อบริษัท สาขา หรือชื่อพี่เลี้ยง..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              {approvedMentors.length === 0 ? (
                <p className="text-xs text-[#7A869A] py-4">ไม่พบสถานประกอบการที่ผ่านการอนุมัติตามคำค้นหา</p>
              ) : (
                <div className="divide-y divide-[#E6EAF2]">
                  {approvedMentors.map((m) => {
                    const br = getBranchById(m.companyBranchId);
                    const pendingReq = matchRequests.find(
                      (r) =>
                        r.matchType === 'mentor_student' &&
                        r.requesterId === currentUser.id &&
                        r.targetId === m.id &&
                        r.status === 'pending'
                    );
                    const alreadyMatched = Boolean(myAcceptedMentorMatch);
                    return (
                      <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-sm font-semibold text-[#172033]">
                            <span className="truncate">{m.fullName}</span>
                            <VerifiedBadge verified={m.isVerified} size={14} />
                          </div>
                          <p className="text-xs text-[#5B677D] truncate">
                            {br ? `${br.companyName} · ${br.branchName}` : m.jobTitle || 'พี่เลี้ยงสถานประกอบการ'}
                          </p>
                        </div>
                        {pendingReq ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1 rounded-lg">
                              <Clock size={12} /> รอพี่เลี้ยงพิจารณา
                            </span>
                            <button
                              type="button"
                              disabled={busyKey === `resp:${pendingReq.id}:cancelled`}
                              onClick={() => handleRespond(pendingReq.id, 'cancelled')}
                              className="px-2 py-1 rounded-lg border border-[#E6EAF2] text-[11px] font-semibold text-[#5B677D] hover:text-[#DC2626] cursor-pointer disabled:opacity-50"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : alreadyMatched ? (
                          <span className="text-[11px] font-semibold text-[#059669] shrink-0">จับคู่แล้ว</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmMentor({
                                mentorId: m.id,
                                mentorName: m.fullName,
                                branchId: m.companyBranchId,
                                branchLabel: br ? `${br.companyName} · ${br.branchName}` : m.jobTitle || 'สถานประกอบการ',
                              });
                              setStudentReqMsg('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Send size={12} /> ส่งคำขอเข้าฝึกงาน
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <RequestsList
              title="สถานะคำขอเข้าฝึกงานของฉัน"
              requests={matchRequests.filter((r) => r.matchType === 'mentor_student' && r.studentId === currentUser.id)}
              currentUser={currentUser}
              busyKey={busyKey}
              onView={setDetailRequest}
              onAccept={(r) => handleRespond(r.id, 'accepted')}
              onReject={(r) => {
                setRejectTarget(r);
                setRejectReason('');
              }}
              onCancel={(r) => handleRespond(r.id, 'cancelled')}
              getProfileById={getProfileById}
              getBranchById={getBranchById}
            />
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* STUDENT: Incoming Requests from Teachers                          */}
      {/* ================================================================= */}
      {isStudent && activeTab === 'student_teacher' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-2">
            <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
              <GraduationCap size={18} className="text-[#DB2777]" /> ครูนิเทศของฉัน
            </h2>
            {myAcceptedTeacherMatch ? (
              <div className="p-3.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] space-y-1">
                <p className="text-sm font-semibold text-[#172033] flex items-center gap-1">
                  {getProfileById(myAcceptedTeacherMatch.teacherId)?.fullName || 'ครูนิเทศ'}
                  <VerifiedBadge verified={getProfileById(myAcceptedTeacherMatch.teacherId)?.isVerified} size={14} />
                </p>
                <p className="text-xs text-[#047857]">
                  จับคู่สำเร็จเมื่อ {formatThaiDate(myAcceptedTeacherMatch.startedAt)} · ระบบสร้างห้องแชตให้อัตโนมัติแล้ว
                </p>
              </div>
            ) : (
              <p className="text-xs text-[#5B677D] leading-relaxed">
                เมื่อครูนิเทศส่งคำขอมาถึงคุณ รายการจะแสดงทางด้านขวา คุณสามารถกดเปิดอ่านรายละเอียดและกดยืนยันหรือปฏิเสธคำขอได้
              </p>
            )}
          </div>

          <RequestsList
            title="คำขอจากครูนิเทศ"
            requests={matchRequests.filter((r) => r.matchType === 'teacher_student' && r.studentId === currentUser.id)}
            currentUser={currentUser}
            busyKey={busyKey}
            onView={setDetailRequest}
            onAccept={(r) => handleRespond(r.id, 'accepted')}
            onReject={(r) => {
              setRejectTarget(r);
              setRejectReason('');
            }}
            onCancel={(r) => handleRespond(r.id, 'cancelled')}
            getProfileById={getProfileById}
            getBranchById={getBranchById}
          />
        </div>
      )}

      {/* ================================================================= */}
      {/* MENTOR: My Company + Incoming Student Requests + Supervised       */}
      {/* ================================================================= */}
      {isMentor && activeTab === 'mentor_home' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-1">
            <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
              <Building2 size={18} className="text-[#2563EB]" /> สถานประกอบการของฉัน
            </h2>
            {mentorBranch ? (
              <p className="text-sm text-[#334155]">
                <span className="font-semibold">{mentorBranch.companyName}</span> · {mentorBranch.branchName} — {mentorBranch.address}
              </p>
            ) : (
              <p className="text-xs text-[#B45309]">
                ยังไม่ได้เชื่อมโยงสาขาสถานประกอบการที่อนุมัติแล้ว กรุณาอัปเดตในหน้าโปรไฟล์ก่อนอนุมัติรับนักศึกษา
              </p>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <RequestsList
              title="คำขอเข้าฝึกงานจากนักศึกษา"
              requests={matchRequests.filter((r) => r.matchType === 'mentor_student' && r.targetId === currentUser.id)}
              currentUser={currentUser}
              busyKey={busyKey}
              onView={setDetailRequest}
              onAccept={(r) => handleRespond(r.id, 'accepted')}
              onReject={(r) => {
                setRejectTarget(r);
                setRejectReason('');
              }}
              onCancel={(r) => handleRespond(r.id, 'cancelled')}
              getProfileById={getProfileById}
              getBranchById={getBranchById}
            />

            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
              <h2 className="text-base font-semibold text-[#172033] mb-3 flex items-center gap-2">
                <Users size={18} className="text-[#059669]" /> นักศึกษาในความดูแล ({visibleMentorMatches.length})
              </h2>
              {visibleMentorMatches.length === 0 ? (
                <p className="text-xs text-[#7A869A] py-4">ยังไม่มีนักศึกษาที่ได้รับการอนุมัติเข้าฝึกงาน</p>
              ) : (
                <div className="divide-y divide-[#E6EAF2]">
                  {visibleMentorMatches.map((m) => {
                    const stu = getProfileById(m.studentId);
                    const tMatch = teacherMatches.find((t) => t.studentId === m.studentId && t.status === 'accepted');
                    const tea = tMatch ? getProfileById(tMatch.teacherId) : undefined;
                    return (
                      <div key={m.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-[#172033]">{stu?.fullName || 'นักศึกษา'}</p>
                            <p className="text-xs text-[#5B677D]">
                              {SHIFT_LABELS[m.shiftType]} {m.workStartTime}–{m.workEndTime} น. · พัก {m.breakMinutes} นาที
                            </p>
                            <p className="text-[11px] text-[#7A869A]">
                              วันหยุด: {m.holidayDays.length ? m.holidayDays.map((d) => DAY_LABELS_TH[d]).join(', ') : 'ไม่ระบุ'}
                            </p>
                            <p className="text-[11px] text-[#DB2777] mt-0.5">
                              ครูนิเทศที่เกี่ยวข้อง: {tea ? tea.fullName : 'ยังไม่จับคู่ครูนิเทศ'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => openScheduleModal(m.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-xs font-semibold cursor-pointer self-start whitespace-nowrap"
                          >
                            <Settings2 size={14} /> ตั้งค่าเวลา/กะ/วันหยุด
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TEACHER: Search Students + Send Request + Pending + Supervised    */}
      {/* (NO mentor/company matching tab!)                                 */}
      {/* ================================================================= */}
      {isTeacher && activeTab === 'teacher_home' && (
        <div className="space-y-6">
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
              <h2 className="text-base font-semibold text-[#172033] mb-1">ค้นหานักศึกษาเพื่อขอเป็นครูนิเทศ</h2>
              <p className="text-[11px] text-[#7A869A] mb-3">
                ค้นหาได้จากชื่อ รหัสนักศึกษา สาขาวิชา หรือกลุ่มเรียน (แสดงเฉพาะข้อมูลที่จำเป็นก่อนนักศึกษาตอบรับ)
              </p>
              <div className="relative mb-4">
                <Search size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อ รหัสนักศึกษา สาขาวิชา หรือกลุ่มเรียน..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              {loadingCandidates ? (
                <p className="text-xs text-[#7A869A] py-4 flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin" /> กำลังค้นหารายชื่อนักศึกษา...
                </p>
              ) : teacherCandidates.length === 0 ? (
                <p className="text-xs text-[#7A869A] py-4">ไม่พบนักศึกษาที่ตรงกับคำค้นหา</p>
              ) : (
                <div className="divide-y divide-[#E6EAF2]">
                  {teacherCandidates.map((s) => {
                    const pendingReq = matchRequests.find(
                      (r) =>
                        r.matchType === 'teacher_student' &&
                        r.requesterId === currentUser.id &&
                        r.studentId === s.id &&
                        r.status === 'pending'
                    );
                    const matchedWithMe = teacherMatches.some(
                      (t) => t.teacherId === currentUser.id && t.studentId === s.id && t.status === 'accepted'
                    );
                    const matchedWithOther =
                      !matchedWithMe && teacherMatches.some((t) => t.studentId === s.id && t.status === 'accepted');

                    return (
                      <div key={s.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-sm font-semibold text-[#172033]">
                            <span className="truncate">{s.fullName}</span>
                            <VerifiedBadge verified={s.isVerified} size={14} />
                          </div>
                          <p className="text-xs text-[#5B677D]">
                            {s.studentCode || '—'} · {s.department || '—'} · {s.studyLevel || '—'}
                            {s.studyGroup ? ` · ${s.studyGroup}` : ''}
                          </p>
                        </div>

                        {matchedWithMe ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] bg-[#ECFDF5] px-2.5 py-1 rounded-lg shrink-0 self-start sm:self-center">
                            <UserCheck size={13} /> ดูแลอยู่แล้ว
                          </span>
                        ) : matchedWithOther ? (
                          <span className="text-[11px] font-medium text-[#7A869A] shrink-0 self-start sm:self-center">
                            มีครูนิเทศแล้ว
                          </span>
                        ) : pendingReq ? (
                          <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1 rounded-lg">
                              <Clock size={12} /> รอนักศึกษาตอบรับ
                            </span>
                            <button
                              type="button"
                              disabled={busyKey === `resp:${pendingReq.id}:cancelled`}
                              onClick={() => handleRespond(pendingReq.id, 'cancelled')}
                              className="px-2 py-1 rounded-lg border border-[#E6EAF2] text-[11px] font-semibold text-[#5B677D] hover:text-[#DC2626] cursor-pointer disabled:opacity-50"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmStudent(s);
                              setTeacherReqMsg('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                          >
                            <Send size={12} /> ขอเป็นครูนิเทศ
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <RequestsList
              title="คำขอที่รอตอบรับ / ประวัติคำขอ"
              requests={matchRequests.filter(
                (r) =>
                  r.matchType === 'teacher_student' &&
                  (r.requesterId === currentUser.id || r.targetId === currentUser.id)
              )}
              currentUser={currentUser}
              busyKey={busyKey}
              onView={setDetailRequest}
              onAccept={(r) => handleRespond(r.id, 'accepted')}
              onReject={(r) => {
                setRejectTarget(r);
                setRejectReason('');
              }}
              onCancel={(r) => handleRespond(r.id, 'cancelled')}
              getProfileById={getProfileById}
              getBranchById={getBranchById}
            />
          </div>

          {/* Supervised Students + their Workplace & Mentor (Read-only!) */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3 flex items-center gap-2">
              <Users size={18} className="text-[#1D4ED8]" /> นักศึกษาในความดูแล ({visibleTeacherMatches.length})
            </h2>
            {visibleTeacherMatches.length === 0 ? (
              <p className="text-xs text-[#7A869A] py-4">ยังไม่มีนักศึกษาที่ตอบรับเป็นนักศึกษาในความดูแล</p>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {visibleTeacherMatches.map((t) => {
                  const stu = getProfileById(t.studentId);
                  const mMatch = mentorMatches.find((m) => m.studentId === t.studentId && m.status === 'accepted');
                  const men = mMatch ? getProfileById(mMatch.mentorId) : undefined;
                  const br = mMatch ? getBranchById(mMatch.companyBranchId) : undefined;
                  return (
                    <div key={t.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#172033] flex items-center gap-1">
                          {stu?.fullName || 'นักศึกษา'}
                          <VerifiedBadge verified={stu?.isVerified} size={14} />
                        </p>
                        <p className="text-xs text-[#5B677D]">
                          {stu?.studentCode ? `${stu.studentCode} · ` : ''}
                          {stu?.department || '—'} · {stu?.studyLevel || '—'}
                          {stu?.studyGroup ? ` · ${stu.studyGroup}` : ''}
                        </p>
                        <p className="text-xs text-[#1E40AF] mt-1">
                          สถานประกอบการ/พี่เลี้ยง:{' '}
                          {mMatch
                            ? `${br ? `${br.companyName} (${br.branchName})` : 'สถานประกอบการ'} — ${men?.fullName || 'พี่เลี้ยง'}`
                            : 'ยังไม่ได้รับการอนุมัติสถานที่ฝึกงานจากพี่เลี้ยง'}
                        </p>
                      </div>
                      <StatusText tone="blue" label={`ยืนยันเมื่อ ${formatThaiDate(t.startedAt)}`} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ADMIN / SUPER ADMIN: Read-only Overviews                          */}
      {/* ================================================================= */}
      {isAdminRole && activeTab === 'admin_mentor' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">
              การจับคู่พี่เลี้ยง / สถานประกอบการที่ใช้งานอยู่ ({visibleMentorMatches.length})
            </h2>
            {visibleMentorMatches.length === 0 ? (
              <p className="text-xs text-[#7A869A] py-4">ยังไม่มีรายการจับคู่พี่เลี้ยง</p>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {visibleMentorMatches.map((m) => {
                  const stu = getProfileById(m.studentId);
                  const men = getProfileById(m.mentorId);
                  const br = getBranchById(m.companyBranchId);
                  return (
                    <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#172033]">
                          {stu?.fullName || 'นักศึกษา'} ⇄ {men?.fullName || 'พี่เลี้ยง'}
                        </p>
                        <p className="text-xs text-[#5B677D]">
                          {br?.companyName} ({br?.branchName}) · {SHIFT_LABELS[m.shiftType]} {m.workStartTime}–{m.workEndTime} น.
                        </p>
                      </div>
                      <StatusText tone="green" label="อนุมัติแล้ว" />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <RequestsList
            title="คำขอเข้าฝึกงานทั้งหมด"
            requests={matchRequests.filter((r) => r.matchType === 'mentor_student')}
            currentUser={currentUser}
            busyKey={busyKey}
            onView={setDetailRequest}
            onAccept={() => {}}
            onReject={() => {}}
            onCancel={() => {}}
            getProfileById={getProfileById}
            getBranchById={getBranchById}
          />
        </div>
      )}

      {isAdminRole && activeTab === 'admin_teacher' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">
              การจับคู่ครูนิเทศ–นักศึกษาที่ใช้งานอยู่ ({visibleTeacherMatches.length})
            </h2>
            {visibleTeacherMatches.length === 0 ? (
              <p className="text-xs text-[#7A869A] py-4">ยังไม่มีรายการจับคู่ครูนิเทศ</p>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {visibleTeacherMatches.map((t) => {
                  const stu = getProfileById(t.studentId);
                  const tea = getProfileById(t.teacherId);
                  return (
                    <div key={t.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#172033]">
                          {tea?.fullName || 'ครูนิเทศ'} ดูแล {stu?.fullName || 'นักศึกษา'}
                        </p>
                        <p className="text-xs text-[#5B677D]">
                          {stu?.department || '—'} · {stu?.studyLevel || '—'}
                          {stu?.studyGroup ? ` · ${stu.studyGroup}` : ''}
                        </p>
                      </div>
                      <StatusText tone="blue" label={`ยืนยันเมื่อ ${formatThaiDate(t.startedAt)}`} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <RequestsList
            title="คำขอจับคู่ครูนิเทศทั้งหมด"
            requests={matchRequests.filter((r) => r.matchType === 'teacher_student')}
            currentUser={currentUser}
            busyKey={busyKey}
            onView={setDetailRequest}
            onAccept={() => {}}
            onReject={() => {}}
            onCancel={() => {}}
            getProfileById={getProfileById}
            getBranchById={getBranchById}
          />
        </div>
      )}

      {/* ================================================================= */}
      {/* INVITE CODES & QR CODE (ROLE-SCOPED)                              */}
      {/* ================================================================= */}
      {activeTab === 'invite' && (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-4">
            {isStudent ? (
              <>
                <h2 className="text-base font-semibold text-[#172033]">กรอกรหัสเชิญจับคู่</h2>
                <p className="text-xs text-[#5B677D]">
                  การกรอกรหัสเชิญจะสร้างคำขอสถานะ “รอพิจารณา” เพื่อให้พี่เลี้ยงหรือครูนิเทศยืนยัน ไม่สามารถอนุมัติอัตโนมัติได้
                </p>
                <form onSubmit={handleRedeem} className="space-y-3">
                  <input
                    required
                    value={redeemInput}
                    onChange={(e) => setRedeemInput(e.target.value)}
                    placeholder="เช่น IC-MEN-6921"
                    className="w-full px-3 py-2 text-sm font-mono uppercase rounded-lg border border-[#E6EAF2]"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === 'redeem'}
                    className="w-full py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {busyKey === 'redeem' ? 'กำลังส่งคำขอ...' : 'ส่งคำขอด้วยรหัสเชิญ'}
                  </button>
                </form>
              </>
            ) : (
              <div className="space-y-2.5">
                <h2 className="text-base font-semibold text-[#172033]">
                  {isTeacher ? 'สร้างรหัสเชิญสำหรับครูนิเทศ' : 'สร้างรหัสเชิญสำหรับพี่เลี้ยง'}
                </h2>
                <p className="text-xs text-[#5B677D]">
                  เฉพาะบัญชีที่ได้รับการยืนยันตัวตนแล้วเท่านั้นจึงสามารถสร้างรหัสเชิญและ QR Code ได้
                </p>
                {isMentor && (
                  <button
                    type="button"
                    disabled={!currentUser.companyBranchId || busyKey === 'invite:mentor_student'}
                    onClick={() => handleCreateInvite('mentor_student')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <QrCode size={14} /> {busyKey === 'invite:mentor_student' ? 'กำลังสร้าง...' : 'สร้าง QR สำหรับพี่เลี้ยง'}
                  </button>
                )}
                {isTeacher && (
                  <button
                    type="button"
                    disabled={busyKey === 'invite:teacher_student'}
                    onClick={() => handleCreateInvite('teacher_student')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] text-[#BE185D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <QrCode size={14} /> {busyKey === 'invite:teacher_student' ? 'กำลังสร้าง...' : 'สร้าง QR สำหรับครูนิเทศ'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
            {visibleInvites.length === 0 ? (
              <div className="sm:col-span-2 bg-white rounded-xl border border-[#E6EAF2] p-8 text-center text-xs text-[#7A869A]">
                ยังไม่มีรหัสเชิญที่เปิดใช้งาน
              </div>
            ) : (
              visibleInvites.map((inv) => (
                <div key={inv.id} className="bg-white rounded-xl border border-[#E6EAF2] p-5 flex flex-col items-center text-center gap-3">
                  <div className="p-3 bg-white rounded-xl border border-[#E6EAF2]">
                    <QRCodeSVG
                      value={`smart-internship://invite/${inv.code}`}
                      size={132}
                      fgColor={inv.matchType === 'mentor_student' ? '#1D4ED8' : '#BE185D'}
                    />
                  </div>
                  <div>
                    <p className="font-mono text-base font-bold text-[#172033]">{inv.code}</p>
                    <p className="text-xs text-[#5B677D] mt-0.5">
                      {inv.matchType === 'mentor_student' ? 'จับคู่พี่เลี้ยง' : 'จับคู่ครูนิเทศ'} · ใช้แล้ว{' '}
                      <span className="tabular-nums">{inv.usedCount}/{inv.maxUses}</span>
                    </p>
                    <p className="text-[11px] text-[#7A869A] mt-0.5">
                      หมดอายุ {formatThaiDate(inv.expiresAt)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MATCH HISTORY                                                     */}
      {/* ================================================================= */}
      {activeTab === 'history' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
          <h2 className="text-base font-semibold text-[#172033] mb-4 flex items-center gap-2">
            <History size={18} className="text-[#2563EB]" />
            ประวัติการจับคู่และการเปลี่ยนแปลง
          </h2>
          {matchHistory.length === 0 ? (
            <p className="text-xs text-[#7A869A] py-4">ยังไม่มีประวัติการจับคู่</p>
          ) : (
            <div className="divide-y divide-[#E6EAF2]">
              {matchHistory.map((h) => (
                <div key={h.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#172033]">
                      {h.matchType === 'mentor_student' ? 'พี่เลี้ยง' : 'ครูนิเทศ'}: {h.partnerName}
                    </div>
                    <p className="text-xs text-[#5B677D] mt-0.5">{h.note}</p>
                  </div>
                  <div className="text-xs text-[#7A869A] whitespace-nowrap">
                    {h.actorName} · {formatThaiDate(h.createdAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODALS                                                            */}
      {/* ================================================================= */}
      {/* Teacher Confirm Request Modal */}
      <Modal
        open={Boolean(confirmStudent)}
        title="ยืนยันการส่งคำขอเป็นครูนิเทศ"
        onClose={() => !busyKey && setConfirmStudent(null)}
        maxWidth="max-w-md"
      >
        {confirmStudent && (
          <form onSubmit={handleConfirmTeacherRequest} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#FDF2F8] border border-[#FBCFE8] space-y-1 text-xs text-[#9D174D]">
              <p className="font-semibold text-sm text-[#172033]">{confirmStudent.fullName}</p>
              <p>
                {confirmStudent.studentCode || '—'} · {confirmStudent.department || '—'} · {confirmStudent.studyLevel || '—'}
                {confirmStudent.studyGroup ? ` · ${confirmStudent.studyGroup}` : ''}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">ข้อความถึงนักศึกษา (ไม่บังคับ)</label>
              <textarea
                rows={3}
                value={teacherReqMsg}
                onChange={(e) => setTeacherReqMsg(e.target.value)}
                placeholder="เช่น ขอเป็นครูนิเทศดูแลการฝึกงานในภาคเรียนนี้ครับ/ค่ะ"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => setConfirmStudent(null)}
                className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={Boolean(busyKey)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {busyKey ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                {busyKey ? 'กำลังส่งคำขอ...' : 'ยืนยันส่งคำขอ'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Student Confirm Internship Request Modal */}
      <Modal
        open={Boolean(confirmMentor)}
        title="ยืนยันการส่งคำขอเข้าฝึกงาน"
        onClose={() => !busyKey && setConfirmMentor(null)}
        maxWidth="max-w-md"
      >
        {confirmMentor && (
          <form onSubmit={handleConfirmMentorRequest} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] space-y-1 text-xs text-[#1E40AF]">
              <p className="font-semibold text-sm text-[#172033]">{confirmMentor.mentorName}</p>
              <p>{confirmMentor.branchLabel}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1">ข้อความถึงพี่เลี้ยง (ไม่บังคับ)</label>
              <textarea
                rows={3}
                value={studentReqMsg}
                onChange={(e) => setStudentReqMsg(e.target.value)}
                placeholder="แนะนำตัวสั้น ๆ หรือแจ้งวันที่เริ่มฝึกงาน..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => setConfirmMentor(null)}
                className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={Boolean(busyKey)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {busyKey ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                {busyKey ? 'กำลังส่งคำขอ...' : 'ยืนยันส่งคำขอ'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Request Detail Modal (also opened directly from notification bell) */}
      <Modal
        open={Boolean(detailRequest)}
        title="รายละเอียดคำขอจับคู่"
        onClose={() => !busyKey && setDetailRequest(null)}
        maxWidth="max-w-md"
      >
        {detailRequest && (() => {
          const reqUser = getProfileById(detailRequest.requesterId);
          const tgtUser = getProfileById(detailRequest.targetId);
          const branch = getBranchById(detailRequest.companyBranchId);
          const canApprove = canApproveMatchRequest(detailRequest, currentUser);
          const canCancel = canCancelMatchRequest(detailRequest, currentUser);
          return (
            <div className="space-y-4 text-sm">
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] space-y-1.5 text-xs">
                <p><strong>ประเภท:</strong> {detailRequest.matchType === 'teacher_student' ? 'คำขอเป็นครูนิเทศ' : 'คำขอเข้าฝึกงาน'}</p>
                <p><strong>ผู้ส่งคำขอ:</strong> {reqUser?.fullName || 'ผู้ใช้งาน'}</p>
                <p><strong>ผู้รับคำขอ:</strong> {tgtUser?.fullName || 'ผู้ใช้งาน'}</p>
                {branch && <p><strong>สถานประกอบการ:</strong> {branch.companyName} ({branch.branchName})</p>}
                <p><strong>วันที่ส่ง:</strong> {formatThaiDate(detailRequest.createdAt)}</p>
                <p>
                  <strong>สถานะ:</strong>{' '}
                  <StatusText
                    tone={detailRequest.status === 'accepted' ? 'green' : detailRequest.status === 'pending' ? 'amber' : 'red'}
                    label={
                      detailRequest.status === 'accepted'
                        ? 'ยืนยันแล้ว'
                        : detailRequest.status === 'pending'
                        ? detailRequest.matchType === 'teacher_student'
                          ? 'รอนักศึกษาตอบรับ'
                          : 'รอพี่เลี้ยงพิจารณา'
                        : detailRequest.status === 'cancelled'
                        ? 'ยกเลิกแล้ว'
                        : 'ปฏิเสธแล้ว'
                    }
                  />
                </p>
              </div>
              <div className="text-xs text-[#334155] whitespace-pre-wrap leading-relaxed">
                <p className="font-semibold text-[#172033] mb-1">ข้อความ:</p>
                {detailRequest.message || '—'}
              </div>
              {detailRequest.responseNote && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                  <strong>เหตุผล/หมายเหตุ:</strong> {detailRequest.responseNote}
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
                {detailRequest.status === 'pending' && canApprove && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => handleRespond(detailRequest.id, 'accepted')}
                      className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Check size={14} /> {detailRequest.matchType === 'teacher_student' ? 'ยืนยันตอบรับ' : 'อนุมัติคำขอ'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => {
                        setRejectTarget(detailRequest);
                        setRejectReason('');
                      }}
                      className="inline-flex items-center gap-1 px-4 py-2 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <X size={14} /> ปฏิเสธ
                    </button>
                  </>
                )}
                {detailRequest.status === 'pending' && canCancel && (
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => handleRespond(detailRequest.id, 'cancelled')}
                    className="px-4 py-2 rounded-lg border border-[#E6EAF2] text-[#5B677D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    ยกเลิกคำขอ
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailRequest(null)}
                  className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
                >
                  ปิด
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        title="ระบุเหตุผลการปฏิเสธคำขอ"
        onClose={() => !busyKey && setRejectTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRejectSubmit} className="space-y-4">
          <textarea
            required={rejectTarget?.matchType === 'mentor_student'}
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="กรุณาระบุเหตุผลเพื่อให้ผู้ส่งคำขอรับทราบ..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={() => setRejectTarget(null)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={Boolean(busyKey)}
              className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {busyKey ? 'กำลังบันทึก...' : 'ยืนยันปฏิเสธคำขอ'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Mentor Schedule Modal */}
      <Modal
        open={Boolean(scheduleModalId)}
        title="ตั้งค่าเวลาทำงาน กะ และวันหยุด"
        onClose={() => !busyKey && setScheduleModalId(null)}
      >
        <form onSubmit={handleSaveSchedule} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">รูปแบบกะการทำงาน</label>
            <select
              value={shiftType}
              onChange={(e) => setShiftType(e.target.value as ShiftType)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="normal">เวลาปกติ</option>
              <option value="shift">กะทำงาน</option>
              <option value="overnight">กะข้ามวัน</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เวลาเข้างาน</label>
              <input
                type="time"
                value={workStart}
                onChange={(e) => setWorkStart(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เวลาออกงาน</label>
              <input
                type="time"
                value={workEnd}
                onChange={(e) => setWorkEnd(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เวลาพัก (นาที)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เริ่มพัก</label>
              <input
                type="time"
                value={breakStart}
                onChange={(e) => setBreakStart(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">สิ้นสุดพัก</label>
              <input
                type="time"
                value={breakEnd}
                onChange={(e) => setBreakEnd(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">ผ่อนผันการมาสาย (นาที)</label>
            <input
              type="number"
              min={0}
              max={120}
              value={lateGrace}
              onChange={(e) => setLateGrace(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums"
            />
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[#172033]">
                กำหนดวันทำงาน / วันหยุดประจำสัปดาห์ (กดเพื่อสลับ)
              </label>
              <button
                type="button"
                onClick={() => setHolidays([0, 6])}
                className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                ค่าเริ่มต้น จ–ศ (หยุด ส–อา)
              </button>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((dayIdx) => {
                const isHoliday = holidays.includes(dayIdx);
                return (
                  <button
                    key={dayIdx}
                    type="button"
                    onClick={() => toggleHoliday(dayIdx)}
                    className={`px-2 py-2 rounded-lg text-[11px] font-semibold border cursor-pointer text-center transition-colors ${
                      isHoliday
                        ? 'bg-[#E2E8F0] border-[#94A3B8] text-[#475569]'
                        : 'bg-[#DCFCE7] border-[#4ADE80] text-[#15803D]'
                    }`}
                  >
                    <div>{DAY_LABELS_TH[dayIdx]}</div>
                    <div className="text-[10px] font-normal mt-0.5">{isHoliday ? 'วันหยุด' : 'ทำงาน'}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[#5B677D]">
              วันทำงาน:{' '}
              <strong className="text-[#15803D]">
                {[1, 2, 3, 4, 5, 6, 0]
                  .filter((d) => !holidays.includes(d))
                  .map((d) => DAY_LABELS_TH[d])
                  .join(', ') || 'ไม่มี'}
              </strong>{' '}
              · วันหยุด:{' '}
              <strong className="text-[#475569]">
                {[1, 2, 3, 4, 5, 6, 0]
                  .filter((d) => holidays.includes(d))
                  .map((d) => DAY_LABELS_TH[d])
                  .join(', ') || 'ไม่มี'}
              </strong>
            </p>
          </div>
          <button
            type="submit"
            disabled={Boolean(busyKey)}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
          >
            {busyKey ? 'กำลังบันทึก...' : 'บันทึกและเปิดสิทธิ์การลงเวลา'}
          </button>
        </form>
      </Modal>
    </div>
  );
}

function RequestsList({
  title,
  requests,
  currentUser,
  busyKey,
  onView,
  onAccept,
  onReject,
  onCancel,
  getProfileById,
  getBranchById,
}: {
  title: string;
  requests: MatchRequest[];
  currentUser: NonNullable<ReturnType<typeof useApp>['currentUser']>;
  busyKey: string | null;
  onView: (r: MatchRequest) => void;
  onAccept: (r: MatchRequest) => void;
  onReject: (r: MatchRequest) => void;
  onCancel: (r: MatchRequest) => void;
  getProfileById: ReturnType<typeof useApp>['getProfileById'];
  getBranchById: ReturnType<typeof useApp>['getBranchById'];
}) {
  return (
    <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
      <h2 className="text-base font-semibold text-[#172033] mb-3">{title}</h2>
      <div className="divide-y divide-[#E6EAF2]">
        {requests.length === 0 && (
          <p className="text-xs text-[#5B677D] py-4">ยังไม่มีคำขอจับคู่ในหมวดนี้</p>
        )}
        {requests.map((r) => {
          const reqUser = getProfileById(r.requesterId);
          const tgtUser = getProfileById(r.targetId);
          const br = getBranchById(r.companyBranchId);
          const canApprove = canApproveMatchRequest(r, currentUser);
          const canCancel = canCancelMatchRequest(r, currentUser);

          return (
            <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#172033]">
                    {reqUser?.fullName || 'ผู้ส่งคำขอ'} → {tgtUser?.fullName || 'ผู้รับคำขอ'}
                  </p>
                  {br && (
                    <p className="text-[11px] text-[#2563EB] mt-0.5">
                      {br.companyName} ({br.branchName})
                    </p>
                  )}
                  <p className="text-xs text-[#5B677D] mt-0.5 line-clamp-2">{r.message}</p>
                  {r.responseNote && (
                    <p className="text-[11px] text-[#B91C1C] mt-0.5">เหตุผล/หมายเหตุ: {r.responseNote}</p>
                  )}
                </div>
                <StatusText
                  tone={r.status === 'accepted' ? 'green' : r.status === 'pending' ? 'amber' : 'red'}
                  label={
                    r.status === 'accepted'
                      ? 'ยืนยันแล้ว'
                      : r.status === 'pending'
                      ? r.matchType === 'teacher_student'
                        ? 'รอนักศึกษาตอบรับ'
                        : 'รอพี่เลี้ยงพิจารณา'
                      : r.status === 'cancelled'
                      ? 'ยกเลิกคำขอ'
                      : 'ปฏิเสธ'
                  }
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onView(r)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#334155] text-xs font-semibold cursor-pointer"
                >
                  <Eye size={13} /> รายละเอียด
                </button>
                {r.status === 'pending' && canApprove && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => onAccept(r)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Check size={13} /> {r.matchType === 'teacher_student' ? 'ยืนยันตอบรับ' : 'อนุมัติคำขอ'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => onReject(r)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <X size={13} /> ปฏิเสธ
                    </button>
                  </>
                )}
                {r.status === 'pending' && canCancel && (
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => onCancel(r)}
                    className="px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-[#5B677D] hover:text-[#DC2626] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    ยกเลิกคำขอ
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

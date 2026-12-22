import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, Check, History, QrCode, Search, Settings2, ShieldAlert, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DAY_LABELS_TH, SHIFT_LABELS, formatThaiDate } from '../data/constants';
import { canApproveMatchRequest, canCancelMatchRequest } from '../lib/rbac';
import { Modal, PageHeader, StatusText, VerifiedBadge } from '../components/ui/Common';
import type { MatchingStudentCandidate, MatchType, ShiftType } from '../types';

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

  const [tab, setTab] = useState<'mentor' | 'teacher' | 'invite' | 'history'>(
    currentUser?.role === 'teacher' ? 'teacher' : 'mentor'
  );
  const [search, setSearch] = useState('');
  const [teacherCandidates, setTeacherCandidates] = useState<MatchingStudentCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [redeemInput, setRedeemInput] = useState('');

  // Reject reason modal (required when mentor rejects an internship request)
  const [rejectModalId, setRejectModalId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Schedule modal (mentor-only)
  const [scheduleModalId, setScheduleModalId] = useState<string | null>(null);
  const [shiftType, setShiftType] = useState<ShiftType>('normal');
  const [workStart, setWorkStart] = useState('08:30');
  const [workEnd, setWorkEnd] = useState('17:30');
  const [breakMinutes, setBreakMinutes] = useState(60);
  const [holidays, setHolidays] = useState<number[]>([0, 6]);

  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isTeacher = currentUser?.role === 'teacher';
  const isAdminRole = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);

  // Safe minimal student directory search for Teachers via SECURITY DEFINER RPC
  useEffect(() => {
    if (!currentUser || tab !== 'teacher') return;
    if (!isTeacher && !isAdminRole) return;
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
  }, [currentUser, isAdminRole, isTeacher, search, searchStudentsForMatching, tab]);

  if (!currentUser) return null;

  const mentors = profiles.filter(
    (p) =>
      p.role === 'mentor' &&
      p.accountStatus === 'approved' &&
      (p.fullName.toLowerCase().includes(search.toLowerCase()) ||
        (getBranchById(p.companyBranchId)?.companyName ?? '').toLowerCase().includes(search.toLowerCase()))
  );

  const toggleHoliday = (day: number) => {
    setHolidays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const openScheduleModal = (matchId: string) => {
    const m = mentorMatches.find((x) => x.id === matchId);
    if (!m || m.mentorId !== currentUser.id) return;
    setShiftType(m.shiftType);
    setWorkStart(m.workStartTime);
    setWorkEnd(m.workEndTime);
    setBreakMinutes(m.breakMinutes);
    setHolidays(m.holidayDays);
    setScheduleModalId(matchId);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModalId) return;
    await configureMentorSchedule(scheduleModalId, {
      shiftType,
      workStartTime: workStart,
      workEndTime: workEnd,
      breakMinutes,
      holidayDays: holidays,
    });
    setScheduleModalId(null);
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await redeemInviteCode(redeemInput);
    if (res.ok) {
      toast('success', res.message);
      setRedeemInput('');
    } else {
      toast('error', res.message);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalId) return;
    if (!rejectReason.trim()) {
      toast('error', 'กรุณาระบุเหตุผลในการปฏิเสธคำขอ');
      return;
    }
    await respondMatchRequest(rejectModalId, 'rejected', rejectReason.trim());
    setRejectModalId(null);
    setRejectReason('');
  };

  const visibleRequests = (type: MatchType) =>
    matchRequests.filter((r) => r.matchType === type);

  const visibleMentorMatches = mentorMatches.filter((m) => m.status === 'accepted');
  const visibleTeacherMatches = teacherMatches.filter((t) => t.status === 'accepted');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B677D] hover:text-[#1D4ED8] cursor-pointer"
        >
          <ArrowLeft size={14} /> ย้อนกลับ
        </button>
        <PageHeader
          title="ระบบจับคู่ครูนิเทศและพี่เลี้ยง"
          subtitle="คำขอฝึกงานต้องได้รับการอนุมัติจากพี่เลี้ยงที่มีสิทธิ์เท่านั้น (นักศึกษาไม่สามารถอนุมัติคำขอฝึกงานของตนเองได้)"
        />
      </div>

      {/* Role Policy Notice */}
      {isStudent && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/70 px-4 py-3 text-xs text-[#1E40AF] flex items-start gap-2">
          <ShieldAlert size={15} className="shrink-0 mt-0.5" />
          <span>
            สิทธิ์ของคุณ: ส่งคำขอเข้าฝึกงานไปยังพี่เลี้ยง ยกเลิกคำขอที่ยังไม่ถูกอนุมัติ และตอบรับ/ปฏิเสธคำขอจากอาจารย์นิเทศเท่านั้น การอนุมัติรับเข้าฝึกงานต้องดำเนินการโดยสถานประกอบการ
          </span>
        </div>
      )}

      {/* Interactive Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {[
          { key: 'mentor', label: 'จับคู่พี่เลี้ยง / สถานประกอบการ' },
          { key: 'teacher', label: 'จับคู่ครูนิเทศ' },
          { key: 'invite', label: 'รหัสเชิญ & QR Code' },
          { key: 'history', label: 'ประวัติการจับคู่' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key as typeof tab)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === item.key ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D] hover:text-[#172033]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* ---------- MENTOR MATCHING ---------- */}
      {tab === 'mentor' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">การจับคู่พี่เลี้ยงที่ได้รับการอนุมัติแล้ว</h2>
            {visibleMentorMatches.length === 0 ? (
              <p className="text-xs text-[#7A869A] py-3">ยังไม่มีการจับคู่พี่เลี้ยงที่ได้รับการอนุมัติ</p>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {visibleMentorMatches.map((m) => {
                  const stu = getProfileById(m.studentId);
                  const men = getProfileById(m.mentorId);
                  const br = getBranchById(m.companyBranchId);
                  const canEditSchedule = isMentor && m.mentorId === currentUser.id;
                  return (
                    <div key={m.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                          <span>{stu?.fullName || 'นักศึกษา'}</span>
                          <span className="text-[#94A3B8] font-normal">⇄</span>
                          <span>{men?.fullName || 'พี่เลี้ยง'}</span>
                          <VerifiedBadge verified={men?.isVerified} size={14} />
                        </div>
                        <p className="text-xs text-[#5B677D] mt-0.5">
                          {br?.companyName} ({br?.branchName}) · {SHIFT_LABELS[m.shiftType]} {m.workStartTime}–{m.workEndTime} น. · พัก {m.breakMinutes} นาที
                        </p>
                        <p className="text-xs text-[#7A869A] mt-0.5">
                          วันหยุด: {m.holidayDays.length ? m.holidayDays.map((d) => DAY_LABELS_TH[d]).join(', ') : 'ไม่ระบุ'}
                        </p>
                      </div>
                      {canEditSchedule && (
                        <button
                          type="button"
                          onClick={() => openScheduleModal(m.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-xs font-semibold cursor-pointer self-start md:self-center whitespace-nowrap"
                        >
                          <Settings2 size={14} />
                          ตั้งค่าเวลา/กะ/วันหยุด
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Search Mentors (students only can send requests) */}
            {isStudent ? (
              <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
                <h2 className="text-base font-semibold text-[#172033] mb-3">ค้นหาพี่เลี้ยง / สถานประกอบการ</h2>
                <div className="relative mb-4">
                  <Search size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ค้นหาชื่อพี่เลี้ยงหรือชื่อบริษัท..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                  />
                </div>
                {mentors.length === 0 ? (
                  <p className="text-xs text-[#7A869A] py-4">ไม่พบพี่เลี้ยงที่ผ่านการอนุมัติตามคำค้นหา</p>
                ) : (
                  <div className="divide-y divide-[#E6EAF2]">
                    {mentors.map((m) => {
                      const br = getBranchById(m.companyBranchId);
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
                          <button
                            type="button"
                            onClick={() =>
                              createMatchRequest('mentor_student', m.id, currentUser.id, m.companyBranchId)
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            ส่งคำขอฝึกงาน
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-2">
                <h2 className="text-base font-semibold text-[#172033]">ขั้นตอนการพิจารณาคำขอฝึกงาน</h2>
                <p className="text-xs text-[#5B677D] leading-relaxed">
                  {isMentor
                    ? 'คำขอเข้าฝึกงานจากนักศึกษาจะปรากฏทางด้านขวา เฉพาะบัญชีพี่เลี้ยงที่ได้รับการยืนยันและเชื่อมโยงสาขาสถานประกอบการแล้วเท่านั้นจึงสามารถอนุมัติหรือปฏิเสธคำขอได้'
                    : 'ผู้ดูแลระบบและอาจารย์นิเทศสามารถตรวจสอบสถานะการจับคู่ได้ที่นี่ แต่ไม่สามารถอนุมัติการรับเข้าฝึกงานแทนสถานประกอบการได้'}
                </p>
              </div>
            )}

            {/* Pending Requests with STRICT Role-Based Action Buttons */}
            <RequestsList
              title="คำขอจับคู่พี่เลี้ยง"
              requests={visibleRequests('mentor_student')}
              currentUser={currentUser}
              onAccept={(id) => respondMatchRequest(id, 'accepted')}
              onReject={(id) => {
                setRejectModalId(id);
                setRejectReason('');
              }}
              onCancel={(id) => respondMatchRequest(id, 'cancelled')}
              getProfileById={getProfileById}
            />
          </div>
        </div>
      )}

      {/* ---------- TEACHER MATCHING ---------- */}
      {tab === 'teacher' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">ความสัมพันธ์ครูนิเทศ–นักศึกษาที่ใช้งานอยู่</h2>
            {visibleTeacherMatches.length === 0 ? (
              <p className="text-xs text-[#7A869A] py-3">ยังไม่มีการจับคู่ครูนิเทศที่ได้รับการยืนยัน</p>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {visibleTeacherMatches.map((t) => {
                  const stu = getProfileById(t.studentId);
                  const tea = getProfileById(t.teacherId);
                  return (
                    <div key={t.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                          <span>{tea?.fullName || 'อาจารย์นิเทศ'}</span>
                          <VerifiedBadge verified={tea?.isVerified} size={14} />
                          <span className="text-[#94A3B8] font-normal">ดูแล</span>
                          <span>{stu?.fullName || 'นักศึกษา'}</span>
                        </div>
                        <p className="text-xs text-[#5B677D] mt-0.5">
                          {stu?.department} · {stu?.studyLevel}
                          {stu?.studyGroup ? ` · ${stu.studyGroup}` : ''} · เริ่ม {formatThaiDate(t.startedAt)}
                        </p>
                      </div>
                      <StatusText tone="blue" label="ยืนยันแล้ว" />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {isTeacher ? (
              <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
                <h2 className="text-base font-semibold text-[#172033] mb-1">ค้นหานักศึกษาเพื่อส่งคำขอเป็นครูนิเทศ</h2>
                <p className="text-[11px] text-[#7A869A] mb-3">
                  แสดงเฉพาะข้อมูลที่จำเป็นสำหรับการส่งคำขอจับคู่ ข้อมูลติดต่อส่วนตัวจะเข้าถึงได้หลังนักศึกษาตอบรับแล้วเท่านั้น
                </p>
                <div className="relative mb-4">
                  <Search size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ค้นหาชื่อ รหัสนักศึกษา หรือกลุ่มเรียน..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                  />
                </div>
                {loadingCandidates ? (
                  <p className="text-xs text-[#7A869A] py-4">กำลังค้นหารายชื่อนักศึกษา...</p>
                ) : teacherCandidates.length === 0 ? (
                  <p className="text-xs text-[#7A869A] py-4">ไม่พบนักศึกษาที่ตรงกับคำค้นหา</p>
                ) : (
                  <div className="divide-y divide-[#E6EAF2]">
                    {teacherCandidates.map((s) => (
                      <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-1 text-sm font-semibold text-[#172033]">
                            <span>{s.fullName}</span>
                            <VerifiedBadge verified={s.isVerified} size={14} />
                          </div>
                          <p className="text-xs text-[#5B677D]">
                            {s.studentCode || '—'} · {s.department || '—'} · {s.studyLevel || '—'}
                            {s.studyGroup ? ` · ${s.studyGroup}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => createMatchRequest('teacher_student', s.id, s.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          ขอเป็นครูนิเทศ
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-2">
                <h2 className="text-base font-semibold text-[#172033]">คำขอจับคู่อาจารย์นิเทศ</h2>
                <p className="text-xs text-[#5B677D] leading-relaxed">
                  อาจารย์นิเทศจะเป็นผู้ส่งคำขอจับคู่เข้ามายังนักศึกษา เมื่อได้รับคำขอ นักศึกษาสามารถกดตอบรับหรือปฏิเสธได้จากรายการด้านขวา
                </p>
              </div>
            )}

            <RequestsList
              title="คำขอจับคู่ครูนิเทศ"
              requests={visibleRequests('teacher_student')}
              currentUser={currentUser}
              onAccept={(id) => respondMatchRequest(id, 'accepted')}
              onReject={(id) => {
                setRejectModalId(id);
                setRejectReason('');
              }}
              onCancel={(id) => respondMatchRequest(id, 'cancelled')}
              getProfileById={getProfileById}
            />
          </div>
        </div>
      )}

      {/* ---------- INVITE CODES & REAL QR CODE ---------- */}
      {tab === 'invite' && (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-4">
            {isStudent ? (
              <>
                <h2 className="text-base font-semibold text-[#172033]">กรอกรหัสเชิญจับคู่</h2>
                <p className="text-xs text-[#5B677D]">
                  การกรอกรหัสเชิญจะสร้างคำขอสถานะ “รอพิจารณา” เพื่อให้พี่เลี้ยงหรืออาจารย์ยืนยัน ไม่สามารถอนุมัติอัตโนมัติได้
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
                    className="w-full py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                  >
                    ส่งคำขอด้วยรหัสเชิญ
                  </button>
                </form>
              </>
            ) : (
              <div className="space-y-2.5">
                <h2 className="text-base font-semibold text-[#172033]">สร้างรหัสเชิญและ QR Code</h2>
                <p className="text-xs text-[#5B677D]">
                  เฉพาะบัญชีที่ได้รับการยืนยันแล้วเท่านั้นจึงสามารถสร้างรหัสเชิญให้นักศึกษาส่งคำขอจับคู่ได้
                </p>
                {isMentor && (
                  <button
                    type="button"
                    disabled={!currentUser.companyBranchId}
                    onClick={() => createInviteCode('mentor_student', currentUser.companyBranchId ?? branches[0]?.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <QrCode size={14} /> สร้าง QR สำหรับพี่เลี้ยง
                  </button>
                )}
                {isTeacher && (
                  <button
                    type="button"
                    onClick={() => createInviteCode('teacher_student')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] text-[#BE185D] text-xs font-semibold cursor-pointer"
                  >
                    <QrCode size={14} /> สร้าง QR สำหรับครูนิเทศ
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
            {inviteCodes.length === 0 ? (
              <div className="sm:col-span-2 bg-white rounded-xl border border-[#E6EAF2] p-8 text-center text-xs text-[#7A869A]">
                ยังไม่มีรหัสเชิญที่เปิดใช้งาน
              </div>
            ) : (
              inviteCodes.map((inv) => (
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

      {/* ---------- MATCH HISTORY ---------- */}
      {tab === 'history' && (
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

      {/* Reject Reason Modal */}
      <Modal
        open={Boolean(rejectModalId)}
        title="ระบุเหตุผลการปฏิเสธคำขอ"
        onClose={() => setRejectModalId(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRejectSubmit} className="space-y-4">
          <textarea
            required
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="กรุณาระบุเหตุผลเพื่อให้ผู้ส่งคำขอรับทราบ..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRejectModalId(null)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
            >
              ยืนยันปฏิเสธคำขอ
            </button>
          </div>
        </form>
      </Modal>

      {/* Mentor Schedule Modal */}
      <Modal
        open={Boolean(scheduleModalId)}
        title="ตั้งค่าเวลาทำงาน กะ และวันหยุด"
        onClose={() => setScheduleModalId(null)}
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
            <label className="block text-xs font-medium text-[#172033] mb-2">วันหยุดประจำสัปดาห์ (เลือกได้หลายวัน)</label>
            <div className="flex flex-wrap gap-2">
              {DAY_LABELS_TH.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleHoliday(idx)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    holidays.includes(idx)
                      ? 'bg-[#FDF2F8] border-[#F472B6] text-[#BE185D]'
                      : 'bg-white border-[#E6EAF2] text-[#5B677D]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
          >
            บันทึกและเปิดสิทธิ์การลงเวลา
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
  onAccept,
  onReject,
  onCancel,
  getProfileById,
}: {
  title: string;
  requests: ReturnType<typeof useApp>['matchRequests'];
  currentUser: NonNullable<ReturnType<typeof useApp>['currentUser']>;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onCancel: (id: string) => void;
  getProfileById: ReturnType<typeof useApp>['getProfileById'];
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
          const canApprove = canApproveMatchRequest(r, currentUser);
          const canCancel = canCancelMatchRequest(r, currentUser);

          return (
            <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#172033]">
                    {reqUser?.fullName || 'ผู้ส่งคำขอ'} → {tgtUser?.fullName || 'ผู้รับคำขอ'}
                  </p>
                  <p className="text-xs text-[#5B677D] mt-0.5">{r.message}</p>
                  {r.responseNote && (
                    <p className="text-[11px] text-[#B91C1C] mt-0.5">เหตุผล/หมายเหตุ: {r.responseNote}</p>
                  )}
                </div>
                <StatusText
                  tone={r.status === 'accepted' ? 'green' : r.status === 'pending' ? 'amber' : 'red'}
                  label={
                    r.status === 'accepted'
                      ? 'อนุมัติแล้ว'
                      : r.status === 'pending'
                      ? 'รอพิจารณา'
                      : r.status === 'cancelled'
                      ? 'ยกเลิกคำขอ'
                      : 'ปฏิเสธ'
                  }
                />
              </div>

              {r.status === 'pending' && (canApprove || canCancel) && (
                <div className="flex flex-wrap gap-2">
                  {canApprove && (
                    <>
                      <button
                        type="button"
                        onClick={() => onAccept(r.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Check size={13} /> อนุมัติคำขอ
                      </button>
                      <button
                        type="button"
                        onClick={() => onReject(r.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                      >
                        <X size={13} /> ปฏิเสธ
                      </button>
                    </>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      onClick={() => onCancel(r.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-[#5B677D] text-xs font-semibold cursor-pointer"
                    >
                      ยกเลิกคำขอ
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

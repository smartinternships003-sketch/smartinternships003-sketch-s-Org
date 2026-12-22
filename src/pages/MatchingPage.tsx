import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { QrCode, Search, Check, X, Settings2, History } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DAY_LABELS_TH, SHIFT_LABELS, formatThaiDate } from '../data/constants';
import { Modal, PageHeader, StatusText, VerifiedBadge } from '../components/ui/Common';
import type { MatchType, ShiftType } from '../types';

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
    toast,
  } = useApp();

  const [tab, setTab] = useState<'mentor' | 'teacher' | 'invite' | 'history'>(
    currentUser?.role === 'teacher' ? 'teacher' : 'mentor'
  );
  const [search, setSearch] = useState('');
  const [redeemInput, setRedeemInput] = useState('');
  const [scheduleModalId, setScheduleModalId] = useState<string | null>(null);
  const [shiftType, setShiftType] = useState<ShiftType>('normal');
  const [workStart, setWorkStart] = useState('08:30');
  const [workEnd, setWorkEnd] = useState('17:30');
  const [breakMinutes, setBreakMinutes] = useState(60);
  const [holidays, setHolidays] = useState<number[]>([0, 6]);

  if (!currentUser) return null;

  const mentors = profiles.filter(
    (p) =>
      p.role === 'mentor' &&
      (p.fullName.includes(search) ||
        (getBranchById(p.companyBranchId)?.companyName ?? '').includes(search))
  );

  const students = profiles.filter(
    (p) =>
      p.role === 'student' &&
      (p.fullName.includes(search) || (p.studentCode ?? '').includes(search))
  );

  const toggleHoliday = (day: number) => {
    setHolidays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const openScheduleModal = (matchId: string) => {
    const m = mentorMatches.find((x) => x.id === matchId);
    if (m) {
      setShiftType(m.shiftType);
      setWorkStart(m.workStartTime);
      setWorkEnd(m.workEndTime);
      setBreakMinutes(m.breakMinutes);
      setHolidays(m.holidayDays);
    }
    setScheduleModalId(matchId);
  };

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModalId) return;
    configureMentorSchedule(scheduleModalId, {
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
      setRedeemInput('');
    } else {
      toast('error', res.message);
    }
  };

  const visibleRequests = (type: MatchType) =>
    matchRequests.filter((r) => r.matchType === type);

  return (
    <div>
      <PageHeader
        title="ระบบจับคู่ครูนิเทศและพี่เลี้ยง"
        subtitle="แยกความสัมพันธ์ระหว่างครูนิเทศและพี่เลี้ยงสถานประกอบการออกจากกันอย่างเด็ดขาด เปลี่ยนฝ่ายหนึ่งไม่กระทบอีกฝ่ายและไม่เสียชั่วโมงเดิม"
      />

      {/* Interactive Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg mb-6 w-fit">
        {[
          { key: 'mentor', label: 'จับคู่พี่เลี้ยง (Mentor)' },
          { key: 'teacher', label: 'จับคู่ครูนิเทศ (Teacher)' },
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
            <h2 className="text-base font-semibold text-[#172033] mb-3">การจับคู่พี่เลี้ยงที่ใช้งานอยู่</h2>
            <div className="divide-y divide-[#E6EAF2]">
              {mentorMatches
                .filter((m) => m.status === 'accepted')
                .map((m) => {
                  const stu = getProfileById(m.studentId);
                  const men = getProfileById(m.mentorId);
                  const br = getBranchById(m.companyBranchId);
                  return (
                    <div key={m.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                          <span>{stu?.fullName}</span>
                          <span className="text-[#94A3B8] font-normal">⇄</span>
                          <span>{men?.fullName}</span>
                          <VerifiedBadge verified={men?.isVerified} size={14} />
                        </div>
                        <p className="text-xs text-[#5B677D] mt-0.5">
                          {br?.companyName} ({br?.branchName}) · {SHIFT_LABELS[m.shiftType]} {m.workStartTime}–{m.workEndTime} น. · พัก {m.breakMinutes} นาที
                        </p>
                        <p className="text-xs text-[#7A869A] mt-0.5">
                          วันหยุด: {m.holidayDays.length ? m.holidayDays.map((d) => DAY_LABELS_TH[d]).join(', ') : 'ไม่ระบุ'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openScheduleModal(m.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-xs font-semibold cursor-pointer self-start md:self-center whitespace-nowrap"
                      >
                        <Settings2 size={14} />
                        ตั้งค่าเวลา/กะ/วันหยุด
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Search Mentors */}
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
                          {br ? `${br.companyName} · ${br.branchName}` : m.jobTitle}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          createMatchRequest(
                            'mentor_student',
                            m.id,
                            currentUser.id,
                            m.companyBranchId
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        ส่งคำขอ
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pending Requests */}
            <RequestsList
              title="คำขอจับคู่พี่เลี้ยง"
              requests={visibleRequests('mentor_student')}
              onRespond={respondMatchRequest}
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
            <div className="divide-y divide-[#E6EAF2]">
              {teacherMatches
                .filter((t) => t.status === 'accepted')
                .map((t) => {
                  const stu = getProfileById(t.studentId);
                  const tea = getProfileById(t.teacherId);
                  return (
                    <div key={t.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                          <span>{tea?.fullName}</span>
                          <VerifiedBadge verified={tea?.isVerified} size={14} />
                          <span className="text-[#94A3B8] font-normal">ดูแล</span>
                          <span>{stu?.fullName}</span>
                        </div>
                        <p className="text-xs text-[#5B677D] mt-0.5">
                          {stu?.department} · {stu?.studyLevel} · เริ่ม {formatThaiDate(t.startedAt)}
                        </p>
                      </div>
                      <StatusText tone="blue" label="เข้าถึงและนิเทศได้" />
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
              <h2 className="text-base font-semibold text-[#172033] mb-3">ค้นหานักศึกษาเพื่อส่งคำขอเป็นครูนิเทศ</h2>
              <div className="relative mb-4">
                <Search size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อหรือรหัสนักศึกษา..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div className="divide-y divide-[#E6EAF2]">
                {students.map((s) => (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1 text-sm font-semibold text-[#172033]">
                        <span>{s.fullName}</span>
                        <VerifiedBadge verified={s.isVerified} size={14} />
                      </div>
                      <p className="text-xs text-[#5B677D]">
                        {s.studentCode} · {s.department} · {s.studyLevel}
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
            </div>

            <RequestsList
              title="คำขอจับคู่ครูนิเทศ"
              requests={visibleRequests('teacher_student')}
              onRespond={respondMatchRequest}
              getProfileById={getProfileById}
            />
          </div>
        </div>
      )}

      {/* ---------- INVITE CODES & REAL QR CODE ---------- */}
      {tab === 'invite' && (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#172033]">เชื่อมต่อด้วยรหัสเชิญ</h2>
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
                ยืนยันรหัสเชิญ
              </button>
            </form>
            <div className="pt-4 border-t border-[#E6EAF2] space-y-2">
              <p className="text-xs font-medium text-[#5B677D]">สร้างรหัสเชิญและ QR Code ใหม่</p>
              <button
                type="button"
                onClick={() => createInviteCode('mentor_student', branches[0]?.id)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
              >
                <QrCode size={14} /> สร้าง QR สำหรับพี่เลี้ยง
              </button>
              <button
                type="button"
                onClick={() => createInviteCode('teacher_student')}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] text-[#BE185D] text-xs font-semibold cursor-pointer"
              >
                <QrCode size={14} /> สร้าง QR สำหรับครูนิเทศ
              </button>
            </div>
          </div>

          <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
            {inviteCodes.map((inv) => (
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
            ))}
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
        </div>
      )}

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
  onRespond,
  getProfileById,
}: {
  title: string;
  requests: ReturnType<typeof useApp>['matchRequests'];
  onRespond: ReturnType<typeof useApp>['respondMatchRequest'];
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
          return (
            <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#172033]">
                    {reqUser?.fullName} → {tgtUser?.fullName}
                  </p>
                  <p className="text-xs text-[#5B677D] mt-0.5">{r.message}</p>
                </div>
                <StatusText
                  tone={r.status === 'accepted' ? 'green' : r.status === 'pending' ? 'amber' : 'red'}
                  label={
                    r.status === 'accepted'
                      ? 'ยืนยันแล้ว'
                      : r.status === 'pending'
                      ? 'รอยืนยัน'
                      : r.status === 'cancelled'
                      ? 'ยกเลิกแล้ว'
                      : 'ปฏิเสธแล้ว'
                  }
                />
              </div>
              {r.status === 'pending' && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onRespond(r.id, 'accepted')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check size={13} /> ยืนยัน
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespond(r.id, 'rejected')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                  >
                    <X size={13} /> ปฏิเสธ
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespond(r.id, 'cancelled')}
                    className="px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-[#5B677D] text-xs font-semibold cursor-pointer"
                  >
                    ยกเลิกคำขอ
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

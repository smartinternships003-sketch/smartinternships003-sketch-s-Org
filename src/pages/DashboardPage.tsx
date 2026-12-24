import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  AreaChart,
  Area,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  BookOpen,
  ClipboardList,
  Users,
  ShieldCheck,
  MapPin,
  Building2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ACCOUNT_STATUS_LABELS,
  DEPARTMENTS,
  ROLE_LABELS,
  SHIFT_LABELS,
  formatThaiDate,
} from '../data/constants';
import { UserAvatar, VerifiedBadge } from '../components/ui/Common';

export function DashboardPage() {
  const {
    currentUser,
    profiles,
    activeRound,
    rounds,
    branches,
    attendance,
    dailyLogs,
    tasks,
    taskAssignments,
    leaves,
    leaveCancellationRequests,
    mentorMatches,
    teacherMatches,
    supervisions,
    matchRequests,
    checklist,
    getActiveMentorMatch,
    getActiveTeacherMatch,
    getAccumulatedHours,
    getProfileById,
    getBranchById,
    announcements,
  } = useApp();

  if (!currentUser) return null;

  const studentHoursData = useMemo(
    () =>
      attendance
        .filter((a) => (currentUser.role === 'student' ? a.studentId === currentUser.id : true))
        .slice(0, 7)
        .reverse()
        .map((a) => ({
          date: formatThaiDate(a.workDate),
          hours: a.netHours,
        })),
    [attendance, currentUser.id, currentUser.role]
  );

  const deptDistribution = useMemo(
    () =>
      DEPARTMENTS.map((d) => ({
        name: d.length > 10 ? d.slice(0, 10) + '…' : d,
        count: profiles.filter((p) => p.role === 'student' && p.department === d).length || 0,
      })),
    [profiles]
  );

  // ---------------- STUDENT DASHBOARD (System 7: Internship Progress) ----------------
  if (currentUser.role === 'student') {
    const mentorMatch = getActiveMentorMatch(currentUser.id);
    const teacherMatch = getActiveTeacherMatch(currentUser.id);
    const mentor = mentorMatch ? getProfileById(mentorMatch.mentorId) : undefined;
    const teacher = teacherMatch ? getProfileById(teacherMatch.teacherId) : undefined;
    const branch = mentorMatch ? getBranchById(mentorMatch.companyBranchId) : undefined;

    const reqHours = activeRound?.requiredHours ?? 320;
    const totalHours = getAccumulatedHours(currentUser.id);
    const remainingHours = Math.max(0, Number((reqHours - totalHours).toFixed(2)));
    const percent = Math.min(100, Math.round((totalHours / reqHours) * 100));
    const pendingTasks = taskAssignments.filter(
      (ta) => ta.studentId === currentUser.id && ['assigned', 'in_progress', 'revision_requested', 'late'].includes(ta.status)
    ).length;
    const myLogsCount = dailyLogs.filter((l) => l.studentId === currentUser.id).length;
    const completedDocs = checklist.filter((c) => c.studentId === currentUser.id && c.isCompleted).length;
    const totalDocs = checklist.filter((c) => c.studentId === currentUser.id).length || 1;
    const nextSupervision = supervisions.find((s) => s.studentId === currentUser.id && !s.completedAt);

    return (
      <div className="space-y-6">
        {/* Welcome Banner */}
        <div className="bg-pastel-hero rounded-xl border border-[#E6EAF2] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <UserAvatar src={currentUser.avatarUrl} name={currentUser.fullName} size="lg" />
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-xl font-bold text-[#172033]">{currentUser.fullName}</h1>
                <VerifiedBadge verified={currentUser.isVerified} size={18} />
              </div>
              <p className="text-xs text-[#5B677D] mt-0.5 flex flex-wrap gap-x-2">
                <span>{currentUser.department}</span>
                <span aria-hidden="true">·</span>
                <span>{currentUser.studyLevel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{currentUser.studentCode}</span>
              </p>
            </div>
          </div>
          <Link
            to="/attendance"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold whitespace-nowrap shrink-0"
          >
            <Clock size={16} />
            ไปหน้าลงเวลาฝึกงาน
          </Link>
        </div>

        {/* Missing Mentor Warning Banner */}
        {!mentorMatch && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-[#D97706] shrink-0 mt-0.5" />
              <div className="text-sm text-[#92400E]">
                <strong className="font-semibold">ยังไม่ได้จับคู่พี่เลี้ยงสถานประกอบการ</strong> — ระบบปิดปุ่มลงเวลาไว้ชั่วคราว กรุณาส่งคำขอจับคู่พี่เลี้ยงหรือใช้รหัสเชิญจากสถานประกอบการ
              </div>
            </div>
            <Link
              to="/matching"
              className="px-3.5 py-2 rounded-lg bg-[#D97706] text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              จับคู่พี่เลี้ยงทันที
            </Link>
          </div>
        )}

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="ชั่วโมงฝึกงานสะสม"
            value={`${totalHours}`}
            sub={`เป้าหมาย ${reqHours} ชม.`}
            accent="blue"
          />
          <KpiCard
            label="ชั่วโมงคงเหลือ"
            value={`${remainingHours}`}
            sub={`ความสำเร็จ ${percent}%`}
            accent="pink"
          />
          <KpiCard
            label="งานที่ยังไม่ได้ส่ง"
            value={`${pendingTasks}`}
            sub={`บันทึกแล้ว ${myLogsCount} วัน`}
            accent="blue"
            to="/tasks?filter=unsubmitted"
          />
          <KpiCard
            label="เอกสารฝึกงาน"
            value={`${completedDocs}/${totalDocs}`}
            sub={activeRound?.name ?? 'ยังไม่มีรอบฝึกงาน'}
            accent="pink"
          />
        </div>

        {/* Progress Bar + Chart */}
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-xl border border-[#E6EAF2] p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#172033]">ชั่วโมงฝึกงานสุทธิรายวัน</h2>
                <p className="text-xs text-[#5B677D]">คำนวณอัตโนมัติหลังหักเวลาพักตามตารางงาน</p>
              </div>
              <Link to="/reports" className="text-xs font-medium text-[#2563EB] hover:underline">
                ดูรายงานทั้งหมด
              </Link>
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={studentHoursData}>
                  <defs>
                    <linearGradient id="hoursFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#F472B6" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EAF2" />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#5B677D' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#5B677D' }} domain={[0, 10]} />
                  <Tooltip />
                  <Area type="monotone" dataKey="hours" name="ชั่วโมงสุทธิ" stroke="#2563EB" strokeWidth={2.2} fill="url(#hoursFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Matching Summary Panel */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#172033]">สถานะการจับคู่</h2>
                <Link to="/matching" className="text-xs font-medium text-[#2563EB] hover:underline">
                  จัดการ
                </Link>
              </div>

              <div className="pb-4 border-b border-[#E6EAF2]">
                <p className="text-xs text-[#5B677D] mb-1">พี่เลี้ยงสถานประกอบการ</p>
                {mentor && branch ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                      <span>{mentor.fullName}</span>
                      <VerifiedBadge verified={mentor.isVerified} size={14} />
                    </div>
                    <p className="text-xs text-[#5B677D]">{branch.companyName}</p>
                    <p className="text-xs text-[#5B677D]">
                      {SHIFT_LABELS[mentorMatch!.shiftType]} · {mentorMatch!.workStartTime}–{mentorMatch!.workEndTime} น.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-[#D97706]">ยังไม่ได้จับคู่</p>
                )}
              </div>

              <div className="pb-4 border-b border-[#E6EAF2]">
                <p className="text-xs text-[#5B677D] mb-1">ครูนิเทศ (แยกอิสระจากพี่เลี้ยง)</p>
                {teacher ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-[#172033]">
                      <span>{teacher.fullName}</span>
                      <VerifiedBadge verified={teacher.isVerified} size={14} />
                    </div>
                    <p className="text-xs text-[#5B677D]">{teacher.department}</p>
                  </div>
                ) : (
                  <p className="text-xs text-[#5B677D]">ยังไม่มีครูนิเทศ (เริ่มฝึกงานกับพี่เลี้ยงได้)</p>
                )}
              </div>

              <div>
                <p className="text-xs text-[#5B677D] mb-1">นัดหมายนิเทศถัดไป</p>
                {nextSupervision ? (
                  <p className="text-xs font-medium text-[#172033]">
                    ครั้งที่ {nextSupervision.visitNumber} · {formatThaiDate(nextSupervision.scheduledAt)} ({nextSupervision.mode === 'onsite' ? 'เข้าพบ' : 'ออนไลน์'})
                  </p>
                ) : (
                  <p className="text-xs text-[#5B677D]">ยังไม่มีนัดหมาย</p>
                )}
              </div>
            </div>

            <div className="text-xs text-[#5B677D] pt-2 border-t border-[#E6EAF2]">
              ความคืบหน้ารอบนี้: <strong className="font-mono text-[#1D4ED8] tabular-nums">{percent}%</strong>
              <div className="h-2 mt-1.5 rounded-full bg-[#F1F5F9] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#38BDF8] to-[#EC4899]"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Announcements + Past Round History */}
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">ประกาศจากวิทยาลัย</h2>
            <div className="divide-y divide-[#E6EAF2]">
              {announcements.map((a) => (
                <div key={a.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="text-sm font-semibold text-[#172033]">{a.title}</div>
                  <p className="text-xs text-[#5B677D] mt-1 leading-relaxed">{a.body}</p>
                  <p className="text-[11px] text-[#7A869A] mt-1.5">
                    {a.authorName} · {formatThaiDate(a.publishedAt)}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
            <h2 className="text-base font-semibold text-[#172033] mb-3">ประวัติรอบการฝึกงาน</h2>
            <div className="divide-y divide-[#E6EAF2]">
              {rounds.map((r) => (
                <div key={r.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#172033]">{r.name}</div>
                    <p className="text-xs text-[#5B677D] mt-0.5">
                      {formatThaiDate(r.startDate)} – {formatThaiDate(r.endDate)} · เกณฑ์ {r.requiredHours} ชม.
                    </p>
                  </div>
                  <span className={`text-xs font-semibold whitespace-nowrap ${r.isClosed ? 'text-[#5B677D]' : 'text-[#047857]'}`}>
                    {r.isClosed ? 'ปิดรอบแล้ว' : 'กำลังดำเนินการ'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------- MENTOR DASHBOARD ----------------
  if (currentUser.role === 'mentor') {
    const myPendingMatches = matchRequests.filter((r) => r.matchType === 'mentor_student' && r.status === 'pending').length;
    const pendingLogs = dailyLogs.filter((l) => l.status === 'submitted').length;
    const myTaskIds = new Set(tasks.filter((t) => t.mentorId === currentUser.id).map((t) => t.id));
    const pendingTasks = taskAssignments.filter(
      (ta) => myTaskIds.has(ta.taskId) && (ta.status === 'submitted' || ta.status === 'resubmitted')
    ).length;
    const myAcceptedStudentIds = new Set(
      mentorMatches.filter((m) => m.mentorId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
    );
    const isMyStudentLeave = (lv: typeof leaves[number]) =>
      lv.mentorId === currentUser.id || myAcceptedStudentIds.has(lv.studentId);
    const pendingLeaves = leaves.filter(
      (lv) =>
        !lv.isCancelled &&
        lv.mentorStatus === 'submitted' &&
        lv.cancelRequestStatus !== 'pending' &&
        isMyStudentLeave(lv)
    ).length;
    const pendingCancelLeaves = leaves.filter(
      (lv) =>
        !lv.isCancelled &&
        lv.cancelRequestStatus === 'pending' &&
        isMyStudentLeave(lv)
    );

    return (
      <div className="space-y-6">
        <RoleBanner user={currentUser} actionTo="/tasks" actionLabel="มอบหมายงานใหม่" />

        {pendingTasks > 0 && (
          <div className="rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] to-[#FDF2F8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ClipboardList size={20} className="text-[#2563EB] shrink-0 mt-0.5" />
              <div className="text-sm text-[#1E3A8A]">
                <strong className="font-semibold">
                  มีงานที่นักศึกษาส่งแล้วรอตรวจ {pendingTasks} รายการ
                </strong>{' '}
                — กดเพื่อเปิดดูผลงาน ตรวจงาน และให้คะแนนได้ทันที
              </div>
            </div>
            <Link
              to="/tasks?filter=submitted"
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center shadow-xs"
            >
              ดูงานที่รอตรวจ ({pendingTasks})
            </Link>
          </div>
        )}

        {pendingCancelLeaves.length > 0 && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-[#D97706] shrink-0 mt-0.5" />
              <div className="text-sm text-[#92400E]">
                <strong className="font-semibold">
                  มีคำขอยกเลิกใบลารอพิจารณา {pendingCancelLeaves.length} รายการ
                </strong>{' '}
                — กรุณาเปิดพิจารณาเพื่ออนุมัติหรือไม่อนุมัติการยกเลิก (การอนุมัติใบลาเดิมจะถูกระงับชั่วคราว)
              </div>
            </div>
            <Link
              to={
                pendingCancelLeaves.length === 1
                  ? `/leave?leaveId=${pendingCancelLeaves[0].id}&tab=cancel`
                  : '/leave?view=cancel_pending'
              }
              className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              พิจารณาคำขอยกเลิก ({pendingCancelLeaves.length})
            </Link>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <KpiCard label="คำขอจับคู่รออนุมัติ" value={`${myPendingMatches}`} sub="ระบบจับคู่พี่เลี้ยง" accent="pink" to="/matching" />
          <KpiCard label="บันทึกประจำวันรอตรวจ" value={`${pendingLogs}`} sub="พร้อมลงนามรับรอง" accent="blue" to="/logs" />
          <KpiCard label="งานที่นักศึกษาส่งแล้ว" value={`${pendingTasks}`} sub="รอตรวจและให้คะแนน" accent="blue" to="/tasks?filter=submitted" />
          <KpiCard label="ใบลารอพิจารณา" value={`${pendingLeaves}`} sub="คลิกเพื่อเปิดรายการรออนุมัติ" accent="pink" to="/leave?view=pending" />
          <KpiCard
            label="คำขอยกเลิกใบลา"
            value={`${pendingCancelLeaves.length}`}
            sub={pendingCancelLeaves.length > 0 ? 'รอพี่เลี้ยงพิจารณา' : 'ไม่มีคำขอค้าง'}
            accent="pink"
            to={
              pendingCancelLeaves.length === 1
                ? `/leave?leaveId=${pendingCancelLeaves[0].id}&tab=cancel`
                : '/leave?view=cancel_pending'
            }
          />
        </div>

        <QuickActionsGrid
          items={[
            { to: '/matching', title: 'จัดการนักศึกษาฝึกงาน', desc: 'ยืนยันคำขอ ตั้งเวลาเข้า–ออก กะ และวันหยุด', icon: Users },
            { to: '/attendance', title: 'ตรวจลงเวลา / แก้เวลาย้อนหลัง', desc: 'อนุมัติรายการนอกพื้นที่และคำขอแก้ไขไม่เกิน 3 วัน', icon: Clock },
            { to: '/logs', title: 'ตรวจบันทึกประจำวัน', desc: 'ให้ข้อเสนอแนะและลงลายมือชื่อรับรอง', icon: BookOpen },
            { to: '/tasks', title: 'มอบหมายและตรวจงาน', desc: 'ให้คะแนน ตรวจเวอร์ชัน และอนุมัติขยายเวลา', icon: ClipboardList },
          ]}
        />
      </div>
    );
  }

  // ---------------- TEACHER DASHBOARD ----------------
  if (currentUser.role === 'teacher') {
    const myTeacherStudentIds = new Set(
      teacherMatches.filter((m) => m.teacherId === currentUser.id && m.status === 'accepted').map((m) => m.studentId)
    );
    const supervisedCount = profiles.filter((p) => p.role === 'student' && myTeacherStudentIds.has(p.id)).length;
    const upcomingVisits = supervisions.filter((s) => s.teacherId === currentUser.id && !s.completedAt).length;
    const unackLeaves = leaves.filter(
      (l) =>
        !l.isCancelled &&
        l.mentorStatus === 'approved' &&
        !l.teacherAcknowledged &&
        (l.teacherId === currentUser.id || myTeacherStudentIds.has(l.studentId))
    ).length;
    const unackCancelLeaveIds = new Set(
      leaveCancellationRequests
        .filter((c) => !c.teacherAcknowledged && (c.teacherId === currentUser.id || myTeacherStudentIds.has(c.studentId)))
        .map((c) => c.leaveId)
    );

    const myTeacherTaskIds = new Set(tasks.filter((t) => t.mentorId === currentUser.id).map((t) => t.id));
    const pendingTeacherTasks = taskAssignments.filter(
      (ta) => myTeacherTaskIds.has(ta.taskId) && (ta.status === 'submitted' || ta.status === 'resubmitted')
    ).length;

    return (
      <div className="space-y-6">
        <RoleBanner user={currentUser} actionTo="/supervision" actionLabel="นัดหมายนิเทศ" />

        {pendingTeacherTasks > 0 && (
          <div className="rounded-xl border border-[#FBCFE8] bg-gradient-to-r from-[#FDF2F8] to-[#EFF6FF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ClipboardList size={20} className="text-[#DB2777] shrink-0 mt-0.5" />
              <div className="text-sm text-[#831843]">
                <strong className="font-semibold">
                  มีงานนิเทศที่นักศึกษาส่งแล้วรอตรวจ {pendingTeacherTasks} รายการ
                </strong>{' '}
                — กดเพื่อเปิดดูผลงาน ตรวจงาน และให้คะแนน
              </div>
            </div>
            <Link
              to="/tasks?filter=submitted"
              className="px-4 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center shadow-xs"
            >
              ดูงานที่รอตรวจ ({pendingTeacherTasks})
            </Link>
          </div>
        )}

        {unackCancelLeaveIds.size > 0 && (
          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-[#2563EB] shrink-0 mt-0.5" />
              <div className="text-sm text-[#1E40AF]">
                <strong className="font-semibold">
                  มีคำขอยกเลิกใบลารอครูนิเทศรับทราบ {unackCancelLeaveIds.size} รายการ
                </strong>{' '}
                — กดเพื่อดูรายละเอียดและบันทึกรับทราบ
              </div>
            </div>
            <Link
              to="/leave?view=cancel_teacher_ack"
              className="px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              ดูคำขอยกเลิก ({unackCancelLeaveIds.size})
            </Link>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <KpiCard label="นักศึกษาในความดูแล" value={`${supervisedCount}`} sub={activeRound?.name ?? 'ยังไม่มีรอบฝึกงาน'} accent="blue" to="/matching" />
          <KpiCard label="งานนิเทศรอตรวจ" value={`${pendingTeacherTasks}`} sub="คลิกเพื่อดูและให้คะแนน" accent="pink" to="/tasks?filter=submitted" />
          <KpiCard label="กำหนดนิเทศที่รออยู่" value={`${upcomingVisits}`} sub="ออนไลน์และเข้าพบ" accent="pink" to="/supervision" />
          <KpiCard label="ใบลารอรับทราบ" value={`${unackLeaves}`} sub="คลิกเพื่อดูและรับทราบ" accent="blue" to="/leave?view=teacher_ack" />
          <KpiCard label="เกณฑ์ประเมินครูนิเทศ" value="100" sub="คะแนนเต็ม" accent="pink" to="/evaluation" />
        </div>

        <QuickActionsGrid
          items={[
            { to: '/matching', title: 'จับคู่นักศึกษา', desc: 'ส่งคำขอหรือสร้างรหัส QR Code สำหรับครูนิเทศ', icon: Users },
            { to: '/tasks', title: 'งานนิเทศและติดตามผลงาน', desc: 'มอบหมายงานนิเทศและติดตามงานจากสถานประกอบการ', icon: ClipboardList },
            { to: '/supervision', title: 'ตารางและบันทึกผลนิเทศ', desc: 'นัดหมายออนไลน์/เข้าพบ และแนบหลักฐาน', icon: MapPin },
            { to: '/evaluation', title: 'แบบประเมินครูนิเทศ', desc: 'ให้คะแนนตามเกณฑ์วิทยาลัยและ Export PDF', icon: ShieldCheck },
          ]}
        />
      </div>
    );
  }

  // ---------------- ADMIN / SUPER ADMIN DASHBOARD ----------------
  const pendingUsers = profiles.filter((p) => p.accountStatus === 'pending_approval').length;
  const studentCount = profiles.filter((p) => p.role === 'student').length;

  return (
    <div className="space-y-6">
      <RoleBanner user={currentUser} actionTo="/admin" actionLabel="เปิดศูนย์จัดการระบบ" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="บัญชีรอการอนุมัติ" value={`${pendingUsers}`} sub="โปรไฟล์ครบ 100%" accent="pink" />
        <KpiCard label="นักศึกษาทั้งหมด" value={`${studentCount}`} sub="7 สาขาวิชา" accent="blue" />
        <KpiCard label="สถานประกอบการ/สาขา" value={`${branches.length}`} sub="รองรับหลายสาขา" accent="blue" />
        <KpiCard label="งานทั้งหมดในระบบ" value={`${tasks.length}`} sub={activeRound?.name ?? 'ยังไม่มีรอบฝึกงาน'} accent="pink" />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-[#E6EAF2] p-5">
          <h2 className="text-base font-semibold text-[#172033] mb-1">จำนวนนักศึกษาแยกตาม 7 สาขาวิชา</h2>
          <p className="text-xs text-[#5B677D] mb-4">ข้อมูลเฉพาะวิทยาลัยพณิชยการอินทราชัย</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6EAF2" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5B677D' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#5B677D' }} />
                <Tooltip />
                <Bar dataKey="count" name="นักศึกษา (คน)" fill="#38BDF8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#172033]">บัญชีรอตรวจสอบล่าสุด</h2>
            <Link to="/admin" className="text-xs font-medium text-[#2563EB] hover:underline">
              จัดการทั้งหมด
            </Link>
          </div>
          <div className="divide-y divide-[#E6EAF2]">
            {profiles
              .filter((p) => p.accountStatus === 'pending_approval')
              .map((p) => (
                <div key={p.id} className="py-3 first:pt-0">
                  <div className="text-sm font-semibold text-[#172033]">{p.fullName}</div>
                  <p className="text-xs text-[#5B677D]">
                    {ROLE_LABELS[p.role]} · โปรไฟล์ {p.profileCompletion}% · {ACCOUNT_STATUS_LABELS[p.accountStatus]}
                  </p>
                </div>
              ))}
            {pendingUsers === 0 && (
              <p className="text-xs text-[#5B677D] py-4">ไม่มีบัญชีค้างตรวจสอบ</p>
            )}
          </div>
          <Link
            to="/admin"
            className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg border border-[#E6EAF2] text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
          >
            <Building2 size={14} />
            จัดการผู้ใช้และสถานประกอบการ
          </Link>
        </div>
      </div>
    </div>
  );
}

function RoleBanner({
  user,
  actionTo,
  actionLabel,
}: {
  user: NonNullable<ReturnType<typeof useApp>['currentUser']>;
  actionTo: string;
  actionLabel: string;
}) {
  return (
    <div className="bg-pastel-hero rounded-xl border border-[#E6EAF2] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <UserAvatar src={user.avatarUrl} name={user.fullName} size="lg" />
        <div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <h1 className="text-xl font-bold text-[#172033]">{user.fullName}</h1>
            <VerifiedBadge verified={user.isVerified} size={18} />
          </div>
          <p className="text-xs text-[#5B677D] mt-0.5">
            {ROLE_LABELS[user.role]}
            {user.isSuperAdmin ? ' · Super Admin' : ''}
            {user.academicPosition ? ` · ${user.academicPosition}` : user.jobTitle ? ` · ${user.jobTitle}` : ''}
          </p>
        </div>
      </div>
      <Link
        to={actionTo}
        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold whitespace-nowrap shrink-0"
      >
        {actionLabel}
        <ArrowRight size={16} />
      </Link>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  accent,
  to,
}: {
  label: string;
  value: string;
  sub: string;
  accent: 'blue' | 'pink';
  to?: string;
}) {
  const inner = (
    <>
      <p className="text-xs font-medium text-[#5B677D]">{label}</p>
      <p
        className={`text-2xl sm:text-3xl font-bold mt-1.5 font-mono tabular-nums ${
          accent === 'blue' ? 'text-[#1D4ED8]' : 'text-[#BE185D]'
        }`}
      >
        {value}
      </p>
      <p className="text-xs text-[#7A869A] mt-1">{sub}</p>
    </>
  );
  if (to) {
    return (
      <Link
        to={to}
        className="block bg-white rounded-xl border border-[#E6EAF2] hover:border-[#93C5FD] hover:shadow-sm p-4 sm:p-5 transition-all cursor-pointer"
      >
        {inner}
      </Link>
    );
  }
  return <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 sm:p-5">{inner}</div>;
}

function QuickActionsGrid({
  items,
}: {
  items: Array<{
    to: string;
    title: string;
    desc: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }>;
}) {
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.to}
            to={item.to}
            className="bg-white rounded-xl border border-[#E6EAF2] hover:border-[#93C5FD] p-5 transition-colors flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
              <Icon size={18} />
            </div>
            <div className="text-sm font-semibold text-[#172033]">{item.title}</div>
            <p className="text-xs text-[#5B677D] leading-relaxed">{item.desc}</p>
          </Link>
        );
      })}
    </div>
  );
}

import React, { useState } from 'react';
import { Plus, Check, X, CalendarDays } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { REVIEW_STATUS_LABELS, formatThaiDate } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import type { LeaveRequest } from '../types';

export function LeavePage() {
  const {
    currentUser,
    leaves,
    attendance,
    getProfileById,
    submitLeaveRequest,
    mentorReviewLeave,
    teacherAcknowledgeLeave,
    toast,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [leaveType, setLeaveType] = useState<'sick' | 'personal'>('sick');
  const [durationType, setDurationType] = useState<LeaveRequest['durationType']>('full_day');
  const todayIso = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [reason, setReason] = useState('');
  const [evidenceName, setEvidenceName] = useState<string | undefined>();

  if (!currentUser) return null;

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateUploadFile(f);
    if (err) {
      toast('error', err);
      return;
    }
    setEvidenceName(f.name);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitLeaveRequest({ leaveType, durationType, startDate, endDate, reason, evidenceName });
    setOpen(false);
    setReason('');
    setEvidenceName(undefined);
  };

  // Build real current month calendar cells
  const now = new Date();
  const calYear = now.getFullYear();
  const calMonth = now.getMonth();
  const monthLabel = now.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
  const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
  const daysInMonth = Array.from({ length: totalDays }, (_, i) => i + 1);
  const startOffset = new Date(calYear, calMonth, 1).getDay();

  return (
    <div className="space-y-6">
      <PageHeader
        title="การลาฝึกงานและปฏิทิน"
        subtitle="รองรับลาป่วย ลากิจ เต็มวันและครึ่งวัน แนบหลักฐาน พี่เลี้ยงอนุมัติ ครูนิเทศรับทราบ และแสดงในปฏิทินอัตโนมัติ"
        actions={
          currentUser.role === 'student' && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus size={15} /> ยื่นใบลา
            </button>
          )
        }
      />

      {/* Calendar preview */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
        <h2 className="text-base font-semibold text-[#172033] mb-3 flex items-center gap-2">
          <CalendarDays size={18} className="text-[#DB2777]" />
          ปฏิทินการฝึกงาน {monthLabel}
        </h2>
        <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-medium text-[#5B677D] mb-2">
          {['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'].map((d) => (
            <div key={d} className="py-1">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: startOffset }).map((_, i) => (
            <div key={`empty-${i}`} className="h-14 rounded-lg bg-[#F8FAFC]" />
          ))}
          {daysInMonth.map((day) => {
            const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const hasLeave = leaves.find((l) => l.startDate <= iso && l.endDate >= iso);
            const hasAtt = attendance.find((a) => a.workDate === iso);
            return (
              <div
                key={day}
                className={`h-14 rounded-lg border p-1.5 flex flex-col justify-between text-xs ${
                  hasLeave
                    ? 'bg-[#FDF2F8] border-[#F9A8D4]'
                    : hasAtt
                    ? 'bg-[#EFF6FF] border-[#BFDBFE]'
                    : 'bg-white border-[#E6EAF2]'
                }`}
              >
                <span className="font-mono tabular-nums font-medium text-[#172033]">{day}</span>
                {hasLeave ? (
                  <span className="text-[10px] font-semibold text-[#BE185D] truncate">
                    {hasLeave.leaveType === 'sick' ? 'ลาป่วย' : 'ลากิจ'}
                  </span>
                ) : hasAtt ? (
                  <span className="text-[10px] font-medium text-[#1D4ED8] truncate">
                    {hasAtt.netHours} ชม.
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Leave requests list */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] divide-y divide-[#E6EAF2]">
        {leaves.map((lv) => (
          <div key={lv.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#172033]">
                <span>{lv.leaveType === 'sick' ? 'ลาป่วย' : 'ลากิจ'}</span>
                <span className="text-[#94A3B8] font-normal">·</span>
                <span className="font-normal text-[#5B677D] text-xs">
                  {lv.durationType === 'full_day'
                    ? 'เต็มวัน'
                    : lv.durationType === 'half_day_morning'
                    ? 'ครึ่งวันเช้า'
                    : 'ครึ่งวันบ่าย'}
                </span>
                <span className="text-[#94A3B8] font-normal">·</span>
                <span className="text-xs font-normal text-[#5B677D]">
                  {getProfileById(lv.studentId)?.fullName}
                </span>
              </div>
              <p className="text-xs text-[#5B677D]">
                วันที่ {formatThaiDate(lv.startDate)}
                {lv.endDate !== lv.startDate ? ` – ${formatThaiDate(lv.endDate)}` : ''} · {lv.reason}
              </p>
              {lv.evidenceName && <p className="text-xs text-[#2563EB]">หลักฐาน: {lv.evidenceName}</p>}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <StatusText
                  tone={lv.mentorStatus === 'approved' ? 'green' : lv.mentorStatus === 'rejected' ? 'red' : 'amber'}
                  label={`พี่เลี้ยง: ${REVIEW_STATUS_LABELS[lv.mentorStatus]}`}
                />
                <StatusText
                  tone={lv.teacherAcknowledged ? 'blue' : 'gray'}
                  label={lv.teacherAcknowledged ? 'ครูนิเทศ: รับทราบแล้ว' : 'ครูนิเทศ: รอรับทราบ'}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              {(currentUser.role === 'mentor' || currentUser.role === 'admin') && lv.mentorStatus === 'submitted' && (
                <>
                  <button
                    type="button"
                    onClick={() => mentorReviewLeave(lv.id, 'approved', 'อนุมัติใบลา')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check size={13} /> อนุมัติ
                  </button>
                  <button
                    type="button"
                    onClick={() => mentorReviewLeave(lv.id, 'rejected', 'ไม่อนุมัติ')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                  >
                    <X size={13} /> ไม่อนุมัติ
                  </button>
                </>
              )}
              {(currentUser.role === 'teacher' || currentUser.role === 'admin') && !lv.teacherAcknowledged && (
                <button
                  type="button"
                  onClick={() => teacherAcknowledgeLeave(lv.id)}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                >
                  ครูนิเทศกดรับทราบ
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Create Leave Modal */}
      <Modal open={open} title="ยื่นใบลาฝึกงาน" onClose={() => setOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">ประเภทการลา</label>
              <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as 'sick' | 'personal')} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="sick">ลาป่วย</option>
                <option value="personal">ลากิจ</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">ช่วงเวลา</label>
              <select value={durationType} onChange={(e) => setDurationType(e.target.value as LeaveRequest['durationType'])} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="full_day">เต็มวัน</option>
                <option value="half_day_morning">ครึ่งวันเช้า</option>
                <option value="half_day_afternoon">ครึ่งวันบ่าย</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">ตั้งแต่วันที่</label>
              <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">ถึงวันที่</label>
              <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">เหตุผลการลา</label>
            <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">แนบหลักฐาน (ใบรับรองแพทย์ / อื่นๆ สูงสุด 5 MB)</label>
            <input type="file" onChange={handleFile} className="text-xs text-[#5B677D]" />
            {evidenceName && <p className="text-xs text-[#2563EB] mt-1">{evidenceName}</p>}
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer">
            ยื่นใบลา
          </button>
        </form>
      </Modal>
    </div>
  );
}

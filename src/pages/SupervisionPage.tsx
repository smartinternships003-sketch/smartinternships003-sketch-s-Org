import React, { useState } from 'react';
import { Plus, Video, MapPin, Check, Clock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatThaiDate, formatThaiTime } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import type { SupervisionItem } from '../types';

export function SupervisionPage() {
  const {
    currentUser,
    profiles,
    supervisions,
    getProfileById,
    scheduleSupervision,
    respondSupervision,
    recordSupervisionResult,
    toast,
  } = useApp();

  const [createOpen, setCreateOpen] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [mode, setMode] = useState<'onsite' | 'online'>('onsite');
  const [scheduledAt, setScheduledAt] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  const [locationOrLink, setLocationOrLink] = useState('');

  const [rescheduleTarget, setRescheduleTarget] = useState<SupervisionItem | null>(null);
  const [rescheduleNote, setRescheduleNote] = useState('');

  const [resultTarget, setResultTarget] = useState<SupervisionItem | null>(null);
  const [summary, setSummary] = useState('');
  const [strengths, setStrengths] = useState('');
  const [recs, setRecs] = useState('');
  const [evFiles, setEvFiles] = useState<string[]>([]);

  if (!currentUser) return null;

  const isTeacher = currentUser.role === 'teacher' || currentUser.role === 'admin';
  const students = profiles.filter((p) => p.role === 'student');

  const handleSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    scheduleSupervision({ studentId, mode, scheduledAt, locationOrLink });
    setCreateOpen(false);
    setLocationOrLink('');
  };

  const handleEvidence = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    for (const f of picked) {
      const err = validateUploadFile(f);
      if (err) {
        toast('error', err);
        return;
      }
    }
    setEvFiles((prev) => [...prev, ...picked.map((f) => f.name)]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="การนิเทศการฝึกงาน"
        subtitle="นัดหมายนิเทศแบบเข้าพบหรือออนไลน์ แจ้งเตือนพี่เลี้ยงอัตโนมัติ บันทึกผลการนิเทศพร้อมแนบหลักฐาน และดูประวัติย้อนหลัง"
        actions={
          isTeacher && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus size={15} /> นัดหมายนิเทศใหม่
            </button>
          )
        }
      />

      <div className="space-y-4">
        {supervisions.map((sup) => (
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
                  นักศึกษา: {getProfileById(sup.studentId)?.fullName} · ครูนิเทศ: {getProfileById(sup.teacherId)?.fullName}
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

            <div className="text-xs text-[#334155] space-y-1 pt-2 border-t border-[#E6EAF2]">
              <p>วันเวลา: <strong>{formatThaiDate(sup.scheduledAt)} เวลา {formatThaiTime(sup.scheduledAt)} น.</strong></p>
              <p>สถานที่ / ลิงก์: {sup.locationOrLink}</p>
              <p className="text-[#047857]">
                {sup.mentorNotified ? 'แจ้งเตือนพี่เลี้ยงสถานประกอบการแล้ว' : 'รอแจ้งเตือนพี่เลี้ยง'}
              </p>
              {sup.rescheduleNote && <p className="text-[#B45309]">หมายเหตุขอเลื่อน: {sup.rescheduleNote}</p>}
            </div>

            {sup.completedAt && (
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] text-xs space-y-1">
                <p><strong>สรุปผล:</strong> {sup.summary}</p>
                <p><strong>จุดเด่น:</strong> {sup.strengths}</p>
                <p><strong>ข้อเสนอแนะ:</strong> {sup.recommendations}</p>
                {sup.evidenceNames.length > 0 && (
                  <p className="text-[#2563EB]">หลักฐาน: {sup.evidenceNames.join(', ')}</p>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E6EAF2]">
              {currentUser.role === 'student' && !sup.completedAt && (
                <>
                  <button
                    type="button"
                    onClick={() => respondSupervision(sup.id, 'confirmed')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check size={13} /> ยืนยันเวลานิเทศ
                  </button>
                  <button
                    type="button"
                    onClick={() => setRescheduleTarget(sup)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-xs font-semibold text-[#5B677D] cursor-pointer"
                  >
                    <Clock size={13} /> ขอเปลี่ยนเวลา
                  </button>
                </>
              )}
              {isTeacher && !sup.completedAt && (
                <button
                  type="button"
                  onClick={() => {
                    setResultTarget(sup);
                    setSummary('');
                    setStrengths('');
                    setRecs('');
                    setEvFiles([]);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                >
                  บันทึกผลการนิเทศ
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Create Supervision Modal */}
      <Modal open={createOpen} title="นัดหมายนิเทศการฝึกงาน" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleSchedule} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium mb-1">นักศึกษา</label>
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
              {students.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">รูปแบบการนิเทศ</label>
            <select value={mode} onChange={(e) => setMode(e.target.value as 'onsite' | 'online')} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
              <option value="onsite">เข้าพบ ณ สถานประกอบการ</option>
              <option value="online">ออนไลน์ (วิดีโอคอล)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">วันและเวลานัดหมาย</label>
            <input type="datetime-local" required value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{mode === 'online' ? 'ลิงก์ห้องประชุม' : 'สถานที่ / ห้องประชุม'}</label>
            <input required value={locationOrLink} onChange={(e) => setLocationOrLink(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer">
            สร้างนัดหมายและแจ้งเตือนพี่เลี้ยง
          </button>
        </form>
      </Modal>

      {/* Reschedule Modal */}
      <Modal open={Boolean(rescheduleTarget)} title="ขอเปลี่ยนเวลานิเทศ" onClose={() => setRescheduleTarget(null)}>
        <div className="space-y-3.5">
          <textarea
            rows={3}
            placeholder="ระบุเวลาที่สะดวกและเหตุผล..."
            value={rescheduleNote}
            onChange={(e) => setRescheduleNote(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <button
            type="button"
            onClick={() => {
              if (!rescheduleTarget) return;
              respondSupervision(rescheduleTarget.id, 'reschedule_requested', rescheduleNote);
              setRescheduleTarget(null);
            }}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer"
          >
            ส่งคำขอเปลี่ยนเวลา
          </button>
        </div>
      </Modal>

      {/* Result Modal */}
      <Modal open={Boolean(resultTarget)} title="บันทึกผลการนิเทศ" onClose={() => setResultTarget(null)}>
        <div className="space-y-3.5">
          <textarea rows={2} placeholder="สรุปผลการเข้าพบ/สนทนา" value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          <textarea rows={2} placeholder="จุดเด่นของนักศึกษา" value={strengths} onChange={(e) => setStrengths(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          <textarea rows={2} placeholder="ข้อเสนอแนะเพื่อพัฒนา" value={recs} onChange={(e) => setRecs(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          <div>
            <label className="block text-xs font-medium mb-1">แนบภาพถ่าย/หลักฐานการนิเทศ (ไม่เกิน 5 MB)</label>
            <input type="file" multiple onChange={handleEvidence} className="text-xs text-[#5B677D]" />
            {evFiles.length > 0 && <p className="text-xs text-[#2563EB] mt-1">{evFiles.join(', ')}</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              if (!resultTarget) return;
              recordSupervisionResult(resultTarget.id, summary, strengths, recs, evFiles);
              setResultTarget(null);
            }}
            className="w-full py-2.5 rounded-lg bg-[#059669] text-white text-sm font-semibold cursor-pointer"
          >
            บันทึกผลการนิเทศ
          </button>
        </div>
      </Modal>
    </div>
  );
}

import React, { useState } from 'react';
import { Plus, Paperclip, History, Check, RotateCcw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { REVIEW_STATUS_LABELS, formatThaiDate } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { Modal, PageHeader, SignaturePad, StatusText } from '../components/ui/Common';
import type { DailyLog } from '../types';

export function DailyLogsPage() {
  const { currentUser, dailyLogs, saveDailyLog, reviewDailyLog, getProfileById, toast } = useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [logDate, setLogDate] = useState(new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState('');
  const [skills, setSkills] = useState('');
  const [problems, setProblems] = useState('');
  const [solutions, setSolutions] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | undefined>();

  const [historyLog, setHistoryLog] = useState<DailyLog | null>(null);
  const [reviewLog, setReviewLog] = useState<DailyLog | null>(null);
  const [feedback, setFeedback] = useState('');
  const [mentorSig, setMentorSig] = useState<string | undefined>();

  if (!currentUser) return null;

  const isStudent = currentUser.role === 'student';

  const openNew = () => {
    setEditingId(undefined);
    setLogDate(new Date().toISOString().slice(0, 10));
    setSummary('');
    setSkills('');
    setProblems('');
    setSolutions('');
    setFiles([]);
    setSignature(undefined);
    setEditorOpen(true);
  };

  const openEdit = (log: DailyLog) => {
    setEditingId(log.id);
    setLogDate(log.logDate);
    setSummary(log.summary);
    setSkills(log.skillsLearned);
    setProblems(log.problems);
    setSolutions(log.solutions);
    setFiles(log.attachmentNames);
    setSignature(log.studentSignature);
    setEditorOpen(true);
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    for (const f of picked) {
      const err = validateUploadFile(f);
      if (err) {
        toast('error', err);
        return;
      }
    }
    setFiles((prev) => [...prev, ...picked.map((f) => f.name)]);
  };

  const submitForm = (submit: boolean) => {
    if (!summary.trim()) {
      toast('error', 'กรุณากรอกรายละเอียดงานประจำวัน');
      return;
    }
    saveDailyLog({
      id: editingId,
      logDate,
      summary,
      skillsLearned: skills,
      problems,
      solutions,
      attachmentNames: files,
      studentSignature: signature,
      submit,
    });
    setEditorOpen(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="บันทึกการฝึกงานประจำวัน"
        subtitle="จดบันทึกรายละเอียดงาน ทักษะที่ได้รับ ปัญหา แนบรูปภาพ/ไฟล์ (ไม่เกิน 5 MB) พร้อมลายเซ็นรับรองและประวัติการแก้ไข"
        actions={
          isStudent && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus size={15} /> เพิ่มบันทึกประจำวัน
            </button>
          )
        }
      />

      <div className="space-y-4">
        {dailyLogs.map((log) => (
          <div key={log.id} className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#172033]">
                  {formatThaiDate(log.logDate)}
                  {!isStudent && (
                    <span className="text-[#5B677D] font-normal"> · {getProfileById(log.studentId)?.fullName}</span>
                  )}
                </h2>
                <p className="text-xs text-[#7A869A] mt-0.5">
                  ฉบับปรับปรุงที่ {log.revisionNumber} · อัปเดต {formatThaiDate(log.updatedAt)}
                </p>
              </div>
              <StatusText
                tone={
                  log.status === 'approved'
                    ? 'green'
                    : log.status === 'submitted'
                    ? 'blue'
                    : log.status === 'revision_requested'
                    ? 'amber'
                    : 'gray'
                }
                label={REVIEW_STATUS_LABELS[log.status]}
              />
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-sm pt-2 border-t border-[#E6EAF2]">
              <div>
                <p className="text-xs font-medium text-[#5B677D] mb-1">รายละเอียดงานที่ปฏิบัติ</p>
                <p className="text-[#172033] leading-relaxed">{log.summary}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-[#5B677D] mb-1">ทักษะที่ได้รับ</p>
                <p className="text-[#172033] leading-relaxed">{log.skillsLearned || '—'}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-[#5B677D] mb-1">ปัญหา / อุปสรรค</p>
                <p className="text-[#172033] leading-relaxed">{log.problems || '—'}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-[#5B677D] mb-1">แนวทางแก้ไข</p>
                <p className="text-[#172033] leading-relaxed">{log.solutions || '—'}</p>
              </div>
            </div>

            {log.attachmentNames.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#2563EB]">
                {log.attachmentNames.map((name) => (
                  <span key={name} className="inline-flex items-center gap-1">
                    <Paperclip size={13} /> {name}
                  </span>
                ))}
              </div>
            )}

            {log.mentorFeedback && (
              <div className="p-3 rounded-lg bg-[#EFF6FF] text-xs text-[#1E3A8A]">
                <strong>ข้อเสนอแนะพี่เลี้ยง:</strong> {log.mentorFeedback}
              </div>
            )}

            <div className="pt-2 border-t border-[#E6EAF2] flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setHistoryLog(log)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-xs font-medium text-[#5B677D] hover:text-[#172033] cursor-pointer"
              >
                <History size={13} /> ประวัติการแก้ไข ({log.revisions.length})
              </button>
              {isStudent && log.status !== 'approved' && (
                <button
                  type="button"
                  onClick={() => openEdit(log)}
                  className="px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
                >
                  แก้ไขบันทึก
                </button>
              )}
              {(currentUser.role === 'mentor' || currentUser.role === 'admin') && log.status === 'submitted' && (
                <button
                  type="button"
                  onClick={() => {
                    setReviewLog(log);
                    setFeedback(log.mentorFeedback ?? '');
                    setMentorSig(undefined);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                >
                  ตรวจสอบและลงนามรับรอง
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Add/Edit Modal */}
      <Modal
        open={editorOpen}
        title={editingId ? 'แก้ไขบันทึกประจำวัน' : 'เพิ่มบันทึกประจำวัน'}
        onClose={() => setEditorOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">วันที่ปฏิบัติงาน</label>
            <input
              type="date"
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">รายละเอียดงานประจำวัน</label>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">ทักษะที่ได้รับ</label>
            <textarea
              rows={2}
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ปัญหาที่พบ</label>
              <textarea
                rows={2}
                value={problems}
                onChange={(e) => setProblems(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">แนวทางแก้ไข</label>
              <textarea
                rows={2}
                value={solutions}
                onChange={(e) => setSolutions(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">
              แนบรูปภาพ / ไฟล์หลักฐาน (จำกัดไม่เกิน 5 MB ต่อไฟล์)
            </label>
            <input type="file" multiple onChange={handleFilePick} className="text-xs text-[#5B677D]" />
            {files.length > 0 && (
              <p className="text-xs text-[#2563EB] mt-1">ไฟล์แนบ: {files.join(', ')}</p>
            )}
          </div>
          <SignaturePad label="ลายเซ็นรับรองของนักศึกษา" value={signature} onChange={setSignature} />
          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              onClick={() => submitForm(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] text-xs font-semibold cursor-pointer"
            >
              บันทึกฉบับร่าง
            </button>
            <button
              type="button"
              onClick={() => submitForm(true)}
              className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              ส่งให้พี่เลี้ยงตรวจสอบ
            </button>
          </div>
        </div>
      </Modal>

      {/* Revision History Modal */}
      <Modal
        open={Boolean(historyLog)}
        title="ประวัติการแก้ไขบันทึก"
        onClose={() => setHistoryLog(null)}
      >
        <div className="divide-y divide-[#E6EAF2]">
          {historyLog?.revisions.map((rev) => (
            <div key={rev.revisionNumber} className="py-3 first:pt-0">
              <p className="text-xs font-semibold text-[#1D4ED8]">
                ฉบับที่ {rev.revisionNumber} · {rev.editedBy} · {formatThaiDate(rev.editedAt)}
              </p>
              <p className="text-sm text-[#172033] mt-1">{rev.summary}</p>
              <p className="text-xs text-[#5B677D] mt-0.5">ทักษะ: {rev.skillsLearned || '—'}</p>
            </div>
          ))}
        </div>
      </Modal>

      {/* Mentor Review Modal */}
      <Modal
        open={Boolean(reviewLog)}
        title="ตรวจบันทึกประจำวันและลงนามรับรอง"
        onClose={() => setReviewLog(null)}
      >
        <div className="space-y-4">
          <p className="text-sm text-[#172033]">{reviewLog?.summary}</p>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">ข้อเสนอแนะพี่เลี้ยง</label>
            <textarea
              rows={3}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <SignaturePad label="ลายมือชื่อพี่เลี้ยงรับรอง" value={mentorSig} onChange={setMentorSig} />
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (!reviewLog) return;
                reviewDailyLog(reviewLog.id, 'revision_requested', feedback, mentorSig);
                setReviewLog(null);
              }}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw size={14} /> ส่งกลับแก้ไข
            </button>
            <button
              type="button"
              onClick={() => {
                if (!reviewLog) return;
                reviewDailyLog(reviewLog.id, 'approved', feedback, mentorSig);
                setReviewLog(null);
              }}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
            >
              <Check size={14} /> อนุมัติบันทึก
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

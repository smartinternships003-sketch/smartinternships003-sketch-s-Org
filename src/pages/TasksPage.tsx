import React, { useState } from 'react';
import { Plus, Upload, Check, RotateCcw, Clock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PRIORITY_LABELS, formatThaiDate } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import type { TaskAssignment, TaskItem } from '../types';

export function TasksPage() {
  const {
    currentUser,
    profiles,
    tasks,
    taskAssignments,
    getProfileById,
    createTask,
    submitTaskVersion,
    requestTaskExtension,
    reviewTaskSubmission,
    reviewTaskExtension,
    toast,
  } = useApp();

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskItem['priority']>('medium');
  const [dueAt, setDueAt] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  const [maxScore, setMaxScore] = useState(20);
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);

  const [submitTarget, setSubmitTarget] = useState<TaskAssignment | null>(null);
  const [subNote, setSubNote] = useState('');
  const [subFiles, setSubFiles] = useState<string[]>([]);

  const [extTarget, setExtTarget] = useState<TaskAssignment | null>(null);
  const [extDate, setExtDate] = useState(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 16));
  const [extReason, setExtReason] = useState('');

  const [reviewTarget, setReviewTarget] = useState<TaskAssignment | null>(null);
  const [score, setScore] = useState(18);
  const [feedback, setFeedback] = useState('');

  if (!currentUser) return null;

  const isMentor = currentUser.role === 'mentor' || currentUser.role === 'admin';
  const students = profiles.filter((p) => p.role === 'student');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStudents.length === 0) {
      toast('error', 'กรุณาเลือกนักศึกษาอย่างน้อย 1 คน');
      return;
    }
    createTask({
      title,
      description,
      priority,
      dueAt,
      maxScore,
      assignedStudentIds: selectedStudents,
    });
    setTitle('');
    setDescription('');
    setCreateOpen(false);
  };

  const handlePickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    for (const f of picked) {
      const err = validateUploadFile(f);
      if (err) {
        toast('error', err);
        return;
      }
    }
    setSubFiles((prev) => [...prev, ...picked.map((f) => f.name)]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="มอบหมายงานและส่งงาน"
        subtitle="รองรับการมอบหมายรายบุคคลหรือกลุ่ม การส่งงานหลายเวอร์ชัน สถานะส่งล่าช้า การขอขยายเวลา และการตรวจให้คะแนน"
        actions={
          isMentor && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus size={15} /> มอบหมายงานใหม่
            </button>
          )
        }
      />

      <div className="space-y-4">
        {taskAssignments.map((ta) => {
          const task = tasks.find((t) => t.id === ta.taskId);
          if (!task) return null;
          const stu = getProfileById(ta.studentId);
          const effectiveDue = ta.extendedDueAt ?? task.dueAt;
          const latestVer = ta.versions[ta.versions.length - 1];

          return (
            <div key={ta.id} className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#172033]">{task.title}</h2>
                  <p className="text-xs text-[#5B677D] mt-0.5 flex flex-wrap gap-x-2">
                    <span>ความสำคัญ: {PRIORITY_LABELS[task.priority]}</span>
                    <span aria-hidden="true">·</span>
                    <span>ครบกำหนด {formatThaiDate(effectiveDue)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">คะแนนเต็ม {task.maxScore}</span>
                    {isMentor && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>นักศึกษา: {stu?.fullName}</span>
                      </>
                    )}
                  </p>
                </div>
                <StatusText
                  tone={
                    ta.status === 'approved'
                      ? 'green'
                      : ta.status === 'submitted'
                      ? 'blue'
                      : ta.status === 'revision_requested'
                      ? 'amber'
                      : 'gray'
                  }
                  label={
                    ta.status === 'approved'
                      ? `อนุมัติแล้ว (${ta.latestScore ?? 0}/${task.maxScore})`
                      : ta.status === 'submitted'
                      ? 'รอพี่เลี้ยงตรวจ'
                      : ta.status === 'revision_requested'
                      ? 'ส่งกลับแก้ไข'
                      : 'กำลังดำเนินการ'
                  }
                />
              </div>

              <p className="text-sm text-[#334155] leading-relaxed">{task.description}</p>

              {/* Version history */}
              {ta.versions.length > 0 && (
                <div className="pt-3 border-t border-[#E6EAF2] space-y-2">
                  <p className="text-xs font-semibold text-[#5B677D]">
                    ประวัติการส่งงาน ({ta.versions.length} เวอร์ชัน)
                  </p>
                  {ta.versions.map((v) => (
                    <div key={v.versionNumber} className="text-xs bg-[#F8FAFC] rounded-lg p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#172033]">
                          เวอร์ชัน {v.versionNumber} · {formatThaiDate(v.submittedAt)}
                          {v.isLate && <span className="ml-2 text-[#B91C1C]">(ส่งล่าช้า)</span>}
                        </span>
                        {v.score !== undefined && (
                          <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                            {v.score}/{task.maxScore} คะแนน
                          </span>
                        )}
                      </div>
                      <p className="text-[#5B677D]">{v.note}</p>
                      {v.fileNames.length > 0 && (
                        <p className="text-[#2563EB]">ไฟล์: {v.fileNames.join(', ')}</p>
                      )}
                      {v.feedback && (
                        <p className="text-[#1E3A8A]"><strong>ข้อเสนอแนะ:</strong> {v.feedback}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Extension request status */}
              {ta.extensionRequest && (
                <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    คำขอขยายเวลาถึง {formatThaiDate(ta.extensionRequest.requestedDueAt)} — {ta.extensionRequest.reason}
                  </span>
                  {isMentor && ta.extensionRequest.status === 'submitted' ? (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => reviewTaskExtension(ta.id, 'approved')}
                        className="px-2.5 py-1 rounded bg-[#059669] text-white font-semibold cursor-pointer"
                      >
                        อนุมัติขยายเวลา
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewTaskExtension(ta.id, 'rejected')}
                        className="px-2.5 py-1 rounded border border-[#FECACA] bg-white text-[#B91C1C] font-semibold cursor-pointer"
                      >
                        ปฏิเสธ
                      </button>
                    </div>
                  ) : (
                    <span className="font-semibold">
                      {ta.extensionRequest.status === 'approved' ? 'อนุมัติแล้ว' : ta.extensionRequest.status === 'rejected' ? 'ปฏิเสธแล้ว' : 'รอพิจารณา'}
                    </span>
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-[#E6EAF2] flex flex-wrap gap-2">
                {currentUser.role === 'student' && ta.status !== 'approved' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitTarget(ta);
                        setSubNote('');
                        setSubFiles([]);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Upload size={13} /> {ta.versions.length > 0 ? 'ส่งเวอร์ชันแก้ไข' : 'ส่งงาน'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setExtTarget(ta)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] text-xs font-semibold text-[#5B677D] cursor-pointer"
                    >
                      <Clock size={13} /> ขอขยายเวลา
                    </button>
                  </>
                )}
                {isMentor && latestVer && ta.status === 'submitted' && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(ta);
                      setScore(task.maxScore);
                      setFeedback('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#DB2777] text-white text-xs font-semibold cursor-pointer"
                  >
                    ตรวจงานและให้คะแนน
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Task Modal */}
      <Modal open={createOpen} title="มอบหมายงานใหม่" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">หัวข้องาน</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">รายละเอียด</label>
            <textarea required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ความสำคัญ</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskItem['priority'])} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="low">ต่ำ</option>
                <option value="medium">ปานกลาง</option>
                <option value="high">สูง</option>
                <option value="urgent">เร่งด่วน</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">คะแนนเต็ม</label>
              <input type="number" min={1} value={maxScore} onChange={(e) => setMaxScore(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">วันครบกำหนด</label>
            <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1.5">มอบหมายให้นักศึกษา (เลือกได้หลายคน)</label>
            <div className="space-y-1.5 max-h-36 overflow-y-auto border border-[#E6EAF2] rounded-lg p-2.5">
              {students.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedStudents.includes(s.id)}
                    onChange={() =>
                      setSelectedStudents((prev) =>
                        prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                      )
                    }
                  />
                  {s.fullName} ({s.department})
                </label>
              ))}
            </div>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer">
            บันทึกการมอบหมายงาน
          </button>
        </form>
      </Modal>

      {/* Submit Task Modal */}
      <Modal open={Boolean(submitTarget)} title="ส่งงาน (สร้างเวอร์ชันใหม่)" onClose={() => setSubmitTarget(null)}>
        <div className="space-y-4">
          <textarea
            rows={3}
            placeholder="บันทึกข้อความถึงพี่เลี้ยง..."
            value={subNote}
            onChange={(e) => setSubNote(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <div>
            <label className="block text-xs font-medium mb-1">แนบไฟล์งาน (สูงสุด 5 MB ต่อไฟล์)</label>
            <input type="file" multiple onChange={handlePickFile} className="text-xs text-[#5B677D]" />
            {subFiles.length > 0 && <p className="text-xs text-[#2563EB] mt-1">{subFiles.join(', ')}</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              if (!submitTarget) return;
              submitTaskVersion(submitTarget.id, subNote, subFiles);
              setSubmitTarget(null);
            }}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer"
          >
            ยืนยันการส่งงาน
          </button>
        </div>
      </Modal>

      {/* Extension Request Modal */}
      <Modal open={Boolean(extTarget)} title="ขอขยายกำหนดส่งงาน" onClose={() => setExtTarget(null)}>
        <div className="space-y-3.5">
          <input type="datetime-local" value={extDate} onChange={(e) => setExtDate(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          <textarea rows={3} placeholder="ระบุเหตุผลที่ขอขยายเวลา..." value={extReason} onChange={(e) => setExtReason(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          <button
            type="button"
            onClick={() => {
              if (!extTarget) return;
              requestTaskExtension(extTarget.id, extDate, extReason);
              setExtTarget(null);
            }}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold cursor-pointer"
          >
            ส่งคำขอขยายเวลา
          </button>
        </div>
      </Modal>

      {/* Review Task Modal */}
      <Modal open={Boolean(reviewTarget)} title="ตรวจงานและให้คะแนน" onClose={() => setReviewTarget(null)}>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">คะแนนที่ได้</label>
            <input type="number" min={0} value={score} onChange={(e) => setScore(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">ข้อเสนอแนะ</label>
            <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (!reviewTarget) return;
                reviewTaskSubmission(reviewTarget.id, 'revision_requested', score, feedback);
                setReviewTarget(null);
              }}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw size={14} /> ส่งกลับแก้ไข
            </button>
            <button
              type="button"
              onClick={() => {
                if (!reviewTarget) return;
                reviewTaskSubmission(reviewTarget.id, 'approved', score, feedback);
                setReviewTarget(null);
              }}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
            >
              <Check size={14} /> อนุมัติงาน
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

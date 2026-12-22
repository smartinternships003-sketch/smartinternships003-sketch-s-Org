import React, { useState } from 'react';
import { Printer, CheckCircle2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { COLLEGE_NAME_TH, formatThaiDate, getGradeLabel } from '../data/constants';
import { printCurrentPageA4 } from '../lib/exportUtils';
import { PageHeader, SignaturePad } from '../components/ui/Common';

export function EvaluationPage() {
  const {
    currentUser,
    profiles,
    evalCriteria,
    evaluations,
    activeRound,
    getProfileById,
    saveEvaluation,
  } = useApp();

  const [selectedStudentId, setSelectedStudentId] = useState(
    currentUser?.role === 'student' ? currentUser.id : ''
  );
  const [evaluatorRole, setEvaluatorRole] = useState<'mentor' | 'teacher'>(
    currentUser?.role === 'teacher' ? 'teacher' : 'mentor'
  );
  const existing = evaluations.find(
    (e) => e.studentId === selectedStudentId && e.evaluatorRole === evaluatorRole
  );
  const [scores, setScores] = useState<Record<string, number>>(existing?.scores ?? {});
  const [comments, setComments] = useState(existing?.comments ?? '');
  const [signature, setSignature] = useState<string | undefined>(existing?.signatureDataUrl);

  if (!currentUser) return null;

  const canEdit =
    currentUser.role === 'admin' ||
    (currentUser.role === 'mentor' && evaluatorRole === 'mentor') ||
    (currentUser.role === 'teacher' && evaluatorRole === 'teacher');

  const activeCriteria = evalCriteria.filter((c) => c.evaluatorRole === evaluatorRole && c.isActive);
  const maxPossible = activeCriteria.reduce((s, c) => s + c.maxScore, 0) || 100;
  const currentTotal = activeCriteria.reduce((s, c) => s + (scores[c.id] ?? existing?.scores[c.id] ?? 0), 0);
  const pct = Number(((currentTotal / maxPossible) * 100).toFixed(2));
  const student = getProfileById(selectedStudentId);

  const handleRoleSwitch = (next: 'mentor' | 'teacher') => {
    setEvaluatorRole(next);
    const ex = evaluations.find((e) => e.studentId === selectedStudentId && e.evaluatorRole === next);
    setScores(ex?.scores ?? {});
    setComments(ex?.comments ?? '');
    setSignature(ex?.signatureDataUrl);
  };

  return (
    <div className="space-y-6">
      <div className="no-print">
        <PageHeader
          title="แบบประเมินผลการฝึกงาน"
          subtitle="ให้คะแนนตามเกณฑ์ที่ผู้ดูแลระบบกำหนด สรุปผลอัตโนมัติ ลงลายมือชื่อรับรอง และส่งออก PDF ขนาด A4"
          actions={
            <button
              type="button"
              onClick={printCurrentPageA4}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Printer size={15} /> พิมพ์ / Export PDF (A4)
            </button>
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div className="flex gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => handleRoleSwitch('mentor')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer ${
                evaluatorRole === 'mentor' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              แบบประเมินพี่เลี้ยง
            </button>
            <button
              type="button"
              onClick={() => handleRoleSwitch('teacher')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer ${
                evaluatorRole === 'teacher' ? 'bg-white text-[#BE185D] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              แบบประเมินครูนิเทศ
            </button>
          </div>

          {currentUser.role !== 'student' && (
            <select
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
            >
              {profiles
                .filter((p) => p.role === 'student')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.department})
                  </option>
                ))}
            </select>
          )}
        </div>
      </div>

      {/* Printable A4 Evaluation Sheet */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 sm:p-8 print-sheet space-y-6">
        <div className="text-center border-b border-[#E6EAF2] pb-4">
          <h2 className="text-lg font-bold text-[#172033]">{COLLEGE_NAME_TH}</h2>
          <p className="text-sm font-medium text-[#334155]">
            แบบประเมินผลการฝึกงานโดย{evaluatorRole === 'mentor' ? 'พี่เลี้ยงสถานประกอบการ' : 'ครูนิเทศ'} · {activeRound?.name ?? 'ยังไม่มีรอบฝึกงาน'}
          </p>
          <p className="text-xs text-[#5B677D] mt-1">
            นักศึกษา: <strong>{student?.fullName}</strong> · สาขา{student?.department} · ระดับ {student?.studyLevel}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-y border-[#E6EAF2] text-xs text-[#5B677D]">
                <th className="py-2.5 px-3 text-left font-semibold">หมวด / หัวข้อการประเมิน</th>
                <th className="py-2.5 px-3 text-right font-semibold w-24">คะแนนเต็ม</th>
                <th className="py-2.5 px-3 text-right font-semibold w-32">คะแนนที่ได้</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EAF2]">
              {activeCriteria.map((c) => {
                const val = scores[c.id] ?? existing?.scores[c.id] ?? 0;
                return (
                  <tr key={c.id}>
                    <td className="py-3 px-3">
                      <div className="font-medium text-[#172033]">{c.title}</div>
                      <div className="text-xs text-[#7A869A]">{c.category}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#5B677D]">
                      {c.maxScore}
                    </td>
                    <td className="py-3 px-3 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          min={0}
                          max={c.maxScore}
                          value={val}
                          onChange={(e) =>
                            setScores((prev) => ({
                              ...prev,
                              [c.id]: Math.min(c.maxScore, Math.max(0, Number(e.target.value))),
                            }))
                          }
                          className="w-20 px-2 py-1 text-right font-mono tabular-nums rounded border border-[#E6EAF2]"
                        />
                      ) : (
                        <span className="font-mono font-semibold tabular-nums text-[#172033]">{val}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-pastel-hero border-y border-[#E6EAF2] font-semibold">
                <td className="py-3 px-3">สรุปผลคะแนนรวม</td>
                <td className="py-3 px-3 text-right font-mono tabular-nums">{maxPossible}</td>
                <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1D4ED8]">
                  {currentTotal} ({pct}%)
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>ผลการประเมิน:</span>
          <strong className={pct >= 50 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
            {getGradeLabel(pct)}
          </strong>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#172033] mb-1">ความเห็นและข้อเสนอแนะเพิ่มเติม</label>
          {canEdit ? (
            <textarea
              rows={3}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          ) : (
            <p className="text-sm text-[#334155]">{existing?.comments || '—'}</p>
          )}
        </div>

        {canEdit ? (
          <div className="no-print">
            <SignaturePad
              label={`ลายมือชื่อ${evaluatorRole === 'mentor' ? 'พี่เลี้ยง' : 'ครูนิเทศ'}ผู้ประเมิน`}
              value={signature}
              onChange={setSignature}
            />
          </div>
        ) : (
          <div className="pt-4 text-xs text-[#5B677D]">
            อัปเดตล่าสุด: {existing ? formatThaiDate(existing.updatedAt) : 'ยังไม่มีการประเมิน'}
          </div>
        )}

        {/* Print-only signature block */}
        <div className="hidden print-only pt-8 grid grid-cols-2 gap-8 text-center text-xs">
          <div className="space-y-8">
            <p>ลงชื่อ....................................................ผู้ประเมิน</p>
            <p>({evaluatorRole === 'mentor' ? 'พี่เลี้ยงสถานประกอบการ' : 'ครูนิเทศ'})</p>
          </div>
          <div className="space-y-8">
            <p>ลงชื่อ....................................................นักศึกษา</p>
            <p>({student?.fullName})</p>
          </div>
        </div>

        {canEdit && (
          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#E6EAF2] no-print">
            <button
              type="button"
              onClick={() =>
                saveEvaluation({
                  studentId: selectedStudentId,
                  evaluatorRole,
                  scores,
                  comments,
                  signatureDataUrl: signature,
                  finalize: false,
                })
              }
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] text-xs font-semibold cursor-pointer"
            >
              บันทึกร่าง
            </button>
            <button
              type="button"
              onClick={() =>
                saveEvaluation({
                  studentId: selectedStudentId,
                  evaluatorRole,
                  scores,
                  comments,
                  signatureDataUrl: signature,
                  finalize: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              <CheckCircle2 size={15} /> ยืนยันผลการประเมิน
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

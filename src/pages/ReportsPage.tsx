import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { FileSpreadsheet, FileText, Printer, CheckSquare, Square, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { computeAttendanceBreakdownLocal, formatMinutesThai } from '../lib/attendance';
import {
  COLLEGE_NAME_EN,
  COLLEGE_NAME_TH,
  DEPARTMENTS,
  formatThaiDate,
} from '../data/constants';
import { exportToCSV, exportToExcel, printCurrentPageA4 } from '../lib/exportUtils';
import { validateUploadFile } from '../lib/supabase';
import { PageHeader } from '../components/ui/Common';

export function ReportsPage() {
  const {
    profiles,
    attendance,
    leaves,
    tasks,
    taskAssignments,
    evaluations,
    supervisions,
    checklist,
    activeRound,
    getProfileById,
    getAccumulatedHours,
    toggleChecklistItem,
    toast,
  } = useApp();

  const [deptFilter, setDeptFilter] = useState('all');
  const [reportType, setReportType] = useState<'attendance' | 'leave' | 'tasks' | 'evaluation' | 'supervision'>('attendance');

  const students = profiles.filter(
    (p) => p.role === 'student' && (deptFilter === 'all' || p.department === deptFilter)
  );

  const chartData = students.map((s) => ({
    name: s.fullName.replace(/^(น\.ส\.|นาย)\s*/, '').split(' ')[0],
    hours: getAccumulatedHours(s.id),
  }));

  const buildRows = () => {
    if (reportType === 'attendance') {
      return attendance.map((a) => {
        const st = getProfileById(a.studentId);
        const bd = computeAttendanceBreakdownLocal(a);
        return {
          วันที่: a.workDate,
          นักศึกษา: st?.fullName ?? a.studentId,
          กลุ่มเรียน: st?.studyGroup ?? '',
          กะการทำงาน: a.shiftType,
          เวลาพักที่หักจริง_นาที: bd.breakAppliedMinutes,
          เวลาปฏิบัติงานจริง: formatMinutesThai(bd.actualMinutes),
          เวลาสุทธิ: formatMinutesThai(bd.netMinutes),
          ชั่วโมงสุทธิ: Number((bd.netMinutes / 60).toFixed(2)),
          นอกพื้นที่: a.isOffsite ? 'ใช่' : 'ไม่',
          จังหวัด: a.province ?? '',
          สถานะ: a.status,
          สถานะอนุมัติ: a.approvalStatus ?? 'approved',
        };
      });
    }
    if (reportType === 'leave') {
      return leaves
        .filter((l) => !l.isCancelled)
        .map((l) => {
          const st = getProfileById(l.studentId);
          return {
            นักศึกษา: st?.fullName ?? l.studentId,
            กลุ่มเรียน: st?.studyGroup ?? '',
            ประเภท:
              l.leaveType === 'sick' ? 'ลาป่วย' : l.leaveType === 'other' ? 'ลาอื่น ๆ' : 'ลากิจ',
            เริ่มวันที่: l.startDate,
            ถึงวันที่: l.endDate,
            เหตุผล: l.reason,
            สถานะพี่เลี้ยง: l.mentorStatus,
            ครูรับทราบ: l.teacherAcknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ',
          };
        });
    }
    if (reportType === 'tasks') {
      return taskAssignments.map((ta) => {
        const task = tasks.find((t) => t.id === ta.taskId);
        const st = getProfileById(ta.studentId);
        return {
          หัวข้องาน: task?.title ?? ta.taskId,
          นักศึกษา: st?.fullName ?? ta.studentId,
          กลุ่มเรียน: st?.studyGroup ?? '',
          สถานะ: ta.status,
          จำนวนเวอร์ชันส่งงาน: ta.versions.length,
          คะแนนล่าสุด: ta.latestScore ?? 'ยังไม่ให้คะแนน',
          คะแนนเต็ม: task?.maxScore ?? 0,
        };
      });
    }
    if (reportType === 'evaluation') {
      return evaluations.map((e) => {
        const st = getProfileById(e.studentId);
        return {
          นักศึกษา: st?.fullName ?? e.studentId,
          กลุ่มเรียน: st?.studyGroup ?? '',
          ผู้ประเมิน: e.evaluatorRole === 'mentor' ? 'พี่เลี้ยง' : 'ครูนิเทศ',
          คะแนนรวม: e.totalScore,
          เต็ม: e.maxPossibleScore,
          ร้อยละ: e.percentage,
          ผลการประเมิน: e.resultLabel,
        };
      });
    }
    return supervisions.map((s) => {
      const st = getProfileById(s.studentId);
      return {
        ครั้งที่: s.visitNumber,
        นักศึกษา: st?.fullName ?? s.studentId,
        กลุ่มเรียน: st?.studyGroup ?? '',
        รูปแบบ: s.mode === 'online' ? 'ออนไลน์' : 'เข้าพบ',
        วันเวลา: s.scheduledAt,
        สถานะนักศึกษา: s.studentStatus,
        สรุปผล: s.summary ?? 'ยังไม่บันทึกผล',
      };
    });
  };

  const handleExportExcel = () => {
    exportToExcel(buildRows(), `smart_internship_${reportType}_${activeRound?.academicYear ?? 'all'}.xlsx`, reportType);
    toast('success', 'ส่งออกไฟล์ Excel เรียบร้อยแล้ว');
  };

  const handleExportCsv = () => {
    exportToCSV(buildRows(), `smart_internship_${reportType}_${activeRound?.academicYear ?? 'all'}.csv`);
    toast('success', 'ส่งออกไฟล์ CSV เรียบร้อยแล้ว');
  };

  const handleDocUpload = (docId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateUploadFile(f);
    if (err) {
      toast('error', err);
      return;
    }
    toggleChecklistItem(docId, f.name);
  };

  return (
    <div className="space-y-6">
      <div className="no-print space-y-6">
        <PageHeader
          title="รายงาน เอกสาร และ Checklist"
          subtitle="ส่งออก Excel / CSV / PDF และพิมพ์เอกสารขนาด A4 พร้อมหัวกระดาษวิทยาลัยและช่องลงลายมือชื่อ 3 ฝ่าย"
          actions={
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold cursor-pointer"
              >
                <FileSpreadsheet size={15} className="text-[#059669]" /> Excel
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold cursor-pointer"
              >
                <FileText size={15} className="text-[#2563EB]" /> CSV
              </button>
              <button
                type="button"
                onClick={printCurrentPageA4}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                <Printer size={15} /> พิมพ์ A4 / PDF
              </button>
            </div>
          }
        />

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            {[
              { k: 'attendance', l: 'เวลาเข้า–ออกและชั่วโมง' },
              { k: 'leave', l: 'การลา' },
              { k: 'tasks', l: 'งานที่มอบหมาย' },
              { k: 'evaluation', l: 'ผลประเมิน' },
              { k: 'supervision', l: 'การนิเทศ' },
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setReportType(t.k as typeof reportType)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  reportType === t.k ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
                }`}
              >
                {t.l}
              </button>
            ))}
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-[#E6EAF2] bg-white"
          >
            <option value="all">ทุกสาขาวิชา (7 สาขา)</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        {/* Chart */}
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
          <h2 className="text-base font-semibold text-[#172033] mb-3">สถิติชั่วโมงฝึกงานสะสมรายบุคคล</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6EAF2" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#5B677D' }} />
                <YAxis tick={{ fontSize: 12, fill: '#5B677D' }} />
                <Tooltip />
                <Bar dataKey="hours" name="ชั่วโมงสะสม" fill="#F472B6" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Official Printable A4 Report Sheet */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 sm:p-8 print-sheet space-y-6">
        <div className="text-center border-b-2 border-[#172033] pb-4">
          <h2 className="text-lg font-bold text-[#172033]">{COLLEGE_NAME_TH}</h2>
          <p className="text-xs text-[#5B677D]">{COLLEGE_NAME_EN} · รายงานสรุปผลการฝึกอาชีพ ({activeRound?.name ?? 'ยังไม่มีรอบฝึกงาน'})</p>
          <p className="text-xs text-[#5B677D] mt-1">
            วันที่ออกเอกสาร: {formatThaiDate(new Date().toISOString())}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-y border-[#E6EAF2] text-[#334155]">
                <th className="py-2.5 px-3 font-semibold">รหัส</th>
                <th className="py-2.5 px-3 font-semibold">ชื่อ–นามสกุล</th>
                <th className="py-2.5 px-3 font-semibold">สาขาวิชา / ระดับ / กลุ่มเรียน</th>
                <th className="py-2.5 px-3 font-semibold text-right">ชั่วโมงสะสม</th>
                <th className="py-2.5 px-3 font-semibold text-right">ร้อยละ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EAF2]">
              {students.map((s) => {
                const reqHrs = activeRound?.requiredHours ?? 320;
                const hrs = getAccumulatedHours(s.id);
                const pct = Math.min(100, Math.round((hrs / reqHrs) * 100));
                return (
                  <tr key={s.id}>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{s.studentCode}</td>
                    <td className="py-2.5 px-3 font-medium">{s.fullName}</td>
                    <td className="py-2.5 px-3 text-[#5B677D]">
                      {s.department} · {s.studyLevel}
                      {s.studyGroup ? ` · ${s.studyGroup}` : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{hrs} / {reqHrs}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#1D4ED8]">{pct}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 3-Party Signature Block */}
        <div className="pt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 text-center text-xs text-[#334155]">
          <div className="space-y-8">
            <p>ลงชื่อ..........................................</p>
            <div>
              <p className="font-semibold">(..........................................)</p>
              <p className="text-[#5B677D] mt-0.5">นักศึกษาผู้เข้ารับการฝึกงาน</p>
            </div>
          </div>
          <div className="space-y-8">
            <p>ลงชื่อ..........................................</p>
            <div>
              <p className="font-semibold">(..........................................)</p>
              <p className="text-[#5B677D] mt-0.5">พี่เลี้ยงสถานประกอบการ</p>
            </div>
          </div>
          <div className="space-y-8">
            <p>ลงชื่อ..........................................</p>
            <div>
              <p className="font-semibold">(..........................................)</p>
              <p className="text-[#5B677D] mt-0.5">ครูนิเทศประจำวิทยาลัย</p>
            </div>
          </div>
        </div>
      </div>

      {/* Document Checklist */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 no-print">
        <h2 className="text-base font-semibold text-[#172033] mb-3">Checklist เอกสารฝึกงาน</h2>
        <div className="divide-y divide-[#E6EAF2]">
          {checklist.map((doc) => (
            <div key={doc.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => toggleChecklistItem(doc.id)}
                className="flex items-start gap-2.5 text-left cursor-pointer"
              >
                {doc.isCompleted ? (
                  <CheckSquare size={18} className="text-[#059669] shrink-0 mt-0.5" />
                ) : (
                  <Square size={18} className="text-[#94A3B8] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-medium text-[#172033]">
                    <span className="font-mono text-xs text-[#2563EB] mr-1.5">{doc.docCode}</span>
                    {doc.docTitle}
                  </p>
                  {doc.fileName && <p className="text-xs text-[#047857] mt-0.5">ไฟล์: {doc.fileName}</p>}
                </div>
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-xs font-medium text-[#334155] cursor-pointer self-start sm:self-center shrink-0">
                <Upload size={13} /> แนบไฟล์
                <input type="file" className="hidden" onChange={(e) => handleDocUpload(doc.id, e)} />
              </label>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

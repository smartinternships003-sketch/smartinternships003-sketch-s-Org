import React, { useState } from 'react';
import { CheckCircle2, MailCheck, ShieldAlert, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  ACCOUNT_STATUS_LABELS,
  DEPARTMENTS,
  ROLE_LABELS,
  STUDY_LEVELS,
} from '../data/constants';
import { PageHeader, SignaturePad, UserAvatar, VerifiedBadge } from '../components/ui/Common';
import type { DepartmentName, StudyLevel } from '../types';

export function ProfilePage() {
  const { currentUser, branches, updateCurrentProfile, resendVerificationEmail, logout, toast } = useApp();
  if (!currentUser) return null;

  const [fullName, setFullName] = useState(currentUser.fullName);
  const [phone, setPhone] = useState(currentUser.phone);
  const [lineId, setLineId] = useState(currentUser.lineId ?? '');
  const [studentCode, setStudentCode] = useState(currentUser.studentCode ?? '');
  const [department, setDepartment] = useState<DepartmentName>(currentUser.department ?? DEPARTMENTS[0]);
  const [studyLevel, setStudyLevel] = useState<StudyLevel>(currentUser.studyLevel ?? 'ปวส.2');
  const [studyGroup, setStudyGroup] = useState(currentUser.studyGroup ?? '');
  const [emergencyContactName, setEmergencyContactName] = useState(currentUser.emergencyContactName ?? '');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(currentUser.emergencyContactPhone ?? '');
  const [employeeCode, setEmployeeCode] = useState(currentUser.employeeCode ?? '');
  const [academicPosition, setAcademicPosition] = useState(currentUser.academicPosition ?? '');
  const [companyBranchId, setCompanyBranchId] = useState(currentUser.companyBranchId ?? branches[0]?.id ?? '');
  const [jobTitle, setJobTitle] = useState(currentUser.jobTitle ?? '');
  const [signatureDataUrl, setSignatureDataUrl] = useState(currentUser.signatureDataUrl);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateCurrentProfile({
      fullName,
      phone,
      lineId,
      studentCode,
      department,
      studyLevel,
      studyGroup,
      emergencyContactName,
      emergencyContactPhone,
      employeeCode,
      academicPosition,
      companyBranchId,
      jobTitle,
      signatureDataUrl,
    });
  };

  return (
    <div className="max-w-4xl mx-auto">
      <PageHeader
        title="โปรไฟล์และการยืนยันตัวตน"
        subtitle="เมื่อกรอกข้อมูลครบ 100% และยืนยันอีเมลแล้ว ระบบจะส่งคำขออนุมัติไปยังผู้ดูแลระบบอัตโนมัติ"
      />

      {/* Profile Header & Completion Card */}
      <div className="bg-pastel-hero rounded-xl border border-[#E6EAF2] p-6 mb-6 flex flex-col sm:flex-row sm:items-center gap-5">
        <UserAvatar src={currentUser.avatarUrl} name={currentUser.fullName} size="xl" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-[#172033]">{currentUser.fullName}</h2>
            <VerifiedBadge verified={currentUser.isVerified} size={18} />
          </div>
          <p className="text-xs text-[#5B677D] mt-0.5 flex flex-wrap items-center gap-2">
            <span>{ROLE_LABELS[currentUser.role]}</span>
            <span aria-hidden="true">·</span>
            <span>{currentUser.email}</span>
            <span aria-hidden="true">·</span>
            <span className={currentUser.isVerified ? 'text-[#2563EB] font-semibold' : 'text-[#B45309] font-semibold'}>
              {ACCOUNT_STATUS_LABELS[currentUser.accountStatus]}
            </span>
          </p>

          <div className="mt-4">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-[#172033]">ความสมบูรณ์ของโปรไฟล์</span>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                {currentUser.profileCompletion}%
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-white border border-[#E6EAF2] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#38BDF8] to-[#EC4899] transition-all duration-300"
                style={{ width: `${currentUser.profileCompletion}%` }}
              />
            </div>
          </div>
        </div>
        <div className="shrink-0">
          {currentUser.emailVerified ? (
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#047857]">
              <MailCheck size={16} />
              ยืนยันอีเมลแล้ว
            </div>
          ) : (
            <button
              type="button"
              onClick={() => resendVerificationEmail(currentUser.email)}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              ส่งอีเมลยืนยันอีกครั้ง
            </button>
          )}
        </div>
      </div>

      {currentUser.adminReviewNote && (
        <div className="mb-6 p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3">
          <ShieldAlert size={18} className="text-[#D97706] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E]">
            <strong>หมายเหตุจากผู้ดูแลระบบ:</strong> {currentUser.adminReviewNote}
          </div>
        </div>
      )}

      {/* Edit Form */}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-xl border border-[#E6EAF2] p-6 space-y-5"
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">ชื่อ–นามสกุล</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">เบอร์โทรศัพท์</label>
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">LINE ID</label>
            <input
              value={lineId}
              onChange={(e) => setLineId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>

          {currentUser.role === 'student' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">รหัสนักศึกษา</label>
                <input
                  value={studentCode}
                  onChange={(e) => setStudentCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">สาขาวิชา</label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value as DepartmentName)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">ระดับชั้น</label>
                <select
                  value={studyLevel}
                  onChange={(e) => setStudyLevel(e.target.value as StudyLevel)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  {STUDY_LEVELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">กลุ่มเรียน</label>
                <input
                  value={studyGroup}
                  onChange={(e) => setStudyGroup(e.target.value)}
                  placeholder="เช่น สทศ.2/1"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">ชื่อผู้ติดต่อฉุกเฉิน</label>
                <input
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">เบอร์ติดต่อฉุกเฉิน</label>
                <input
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
            </>
          )}

          {(currentUser.role === 'teacher' || currentUser.role === 'admin') && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">รหัสบุคลากร</label>
                <input
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">สาขาวิชาที่สังกัด</label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value as DepartmentName)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#172033] mb-1">ตำแหน่งทางวิชาการ / บริหาร</label>
                <input
                  value={academicPosition}
                  onChange={(e) => setAcademicPosition(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
            </>
          )}

          {currentUser.role === 'mentor' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">สถานประกอบการ / สาขา</label>
                <select
                  value={companyBranchId}
                  onChange={(e) => setCompanyBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.companyName} — {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">ตำแหน่งงาน</label>
                <input
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
            </>
          )}
        </div>

        <SignaturePad
          label="ลายมือชื่อดิจิทัลประจำตัว (ใช้รับรองบันทึกประจำวันและแบบประเมิน)"
          value={signatureDataUrl}
          onChange={setSignatureDataUrl}
        />

        <div className="pt-2 flex items-center justify-between gap-4 border-t border-[#E6EAF2]">
          <p className="text-xs text-[#5B677D]">
            ไม่สามารถแก้ไขบทบาทหรือสถานะรับรองได้ด้วยตนเอง (ป้องกันการยกระดับสิทธิ์)
          </p>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <CheckCircle2 size={16} />
            บันทึกข้อมูลโปรไฟล์
          </button>
        </div>
      </form>

      {/* Session Management */}
      <div className="mt-6 bg-white rounded-xl border border-[#E6EAF2] p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#172033] flex items-center gap-2">
              <ShieldCheck size={18} className="text-[#2563EB]" />
              การจัดการเซสชัน (Session Management)
            </h3>
            <p className="text-xs text-[#5B677D] mt-0.5">
              สถานะการเชื่อมต่อ:{' '}
              <strong>{isSupabaseConfigured ? 'Supabase Auth Session' : 'ยังไม่ได้เชื่อมต่อ Supabase'}</strong>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                if (supabase) {
                  await supabase.auth.refreshSession();
                }
                toast('success', 'ต่ออายุเซสชันเรียบร้อยแล้ว');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <RefreshCw size={13} /> รีเฟรชเซสชัน
            </button>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <LogOut size={13} /> ออกจากระบบ
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

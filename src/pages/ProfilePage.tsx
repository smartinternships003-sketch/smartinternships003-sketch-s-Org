import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock,
  LogOut,
  MailCheck,
  MapPin,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { isValidUuid, nullableText } from '../lib/uuid';
import {
  ACCOUNT_STATUS_LABELS,
  DEPARTMENTS,
  ROLE_LABELS,
  STUDY_LEVELS,
} from '../data/constants';
import { PageHeader, SignaturePad, StatusText, UserAvatar, VerifiedBadge } from '../components/ui/Common';
import { LocationPickerMap, type LatLngValue } from '../components/maps/LocationPickerMap';
import type { DepartmentName, StudyLevel } from '../types';

function hasValidPin(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

export function ProfilePage() {
  const {
    currentUser,
    branches,
    companyJoinRequests,
    updateCurrentProfile,
    submitCompanyRequest,
    requestJoinCompany,
    updateCompanyBranchLocation,
    resendVerificationEmail,
    logout,
    toast,
  } = useApp();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(currentUser?.fullName ?? '');
  const [phone, setPhone] = useState(currentUser?.phone ?? '');
  const [lineId, setLineId] = useState(currentUser?.lineId ?? '');
  const [studentCode, setStudentCode] = useState(currentUser?.studentCode ?? '');
  const [department, setDepartment] = useState<DepartmentName | ''>(currentUser?.department ?? '');
  const [studyLevel, setStudyLevel] = useState<StudyLevel | ''>(currentUser?.studyLevel ?? '');
  const [studyGroup, setStudyGroup] = useState(currentUser?.studyGroup ?? '');
  const [emergencyContactName, setEmergencyContactName] = useState(currentUser?.emergencyContactName ?? '');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(currentUser?.emergencyContactPhone ?? '');
  const [employeeCode, setEmployeeCode] = useState(currentUser?.employeeCode ?? '');
  const [academicPosition, setAcademicPosition] = useState(currentUser?.academicPosition ?? '');
  const [jobTitle, setJobTitle] = useState(currentUser?.jobTitle ?? '');

  // Mentor company free-text & map pin fields
  const [companyNameInput, setCompanyNameInput] = useState(currentUser?.companyNameInput ?? '');
  const [businessType, setBusinessType] = useState(currentUser?.businessType ?? '');
  const [companyAddressInput, setCompanyAddressInput] = useState(currentUser?.companyAddressInput ?? '');
  const [branchName, setBranchName] = useState('สำนักงานใหญ่');
  const [province, setProvince] = useState('กรุงเทพมหานคร');
  const [companyPhone, setCompanyPhone] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [pinCoords, setPinCoords] = useState<LatLngValue | null>(null);
  const [radiusM, setRadiusM] = useState(100);
  const [submittingCompany, setSubmittingCompany] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const [joiningBranchId, setJoiningBranchId] = useState<string | null>(null);

  const [signatureDataUrl, setSignatureDataUrl] = useState<string | undefined>(currentUser?.signatureDataUrl);
  const [saving, setSaving] = useState(false);

  const linkedBranch = useMemo(() => {
    if (!currentUser) return undefined;
    if (currentUser.companyBranchId) {
      return branches.find((b) => b.id === currentUser.companyBranchId);
    }
    return branches.find((b) => b.createdBy === currentUser.id);
  }, [branches, currentUser]);

  const myJoinRequests = useMemo(() => {
    if (!currentUser) return [];
    return companyJoinRequests.filter((r) => r.requesterId === currentUser.id);
  }, [companyJoinRequests, currentUser]);

  // Sync form state whenever latest profile loads from Supabase
  useEffect(() => {
    if (!currentUser) return;
    setFullName(currentUser.fullName ?? '');
    setPhone(currentUser.phone ?? '');
    setLineId(currentUser.lineId ?? '');
    setStudentCode(currentUser.studentCode ?? '');
    setDepartment(currentUser.department ?? '');
    setStudyLevel(currentUser.studyLevel ?? '');
    setStudyGroup(currentUser.studyGroup ?? '');
    setEmergencyContactName(currentUser.emergencyContactName ?? '');
    setEmergencyContactPhone(currentUser.emergencyContactPhone ?? '');
    setEmployeeCode(currentUser.employeeCode ?? '');
    setAcademicPosition(currentUser.academicPosition ?? '');
    setJobTitle(currentUser.jobTitle ?? '');
    setCompanyNameInput(currentUser.companyNameInput ?? '');
    setBusinessType(currentUser.businessType ?? '');
    setCompanyAddressInput(currentUser.companyAddressInput ?? '');
    setSignatureDataUrl(currentUser.signatureDataUrl);
  }, [currentUser]);

  // Sync linked branch location info once available
  useEffect(() => {
    if (!linkedBranch) return;
    if (!companyNameInput) setCompanyNameInput(linkedBranch.companyName);
    if (!businessType && linkedBranch.businessType) setBusinessType(linkedBranch.businessType);
    if (!companyAddressInput && linkedBranch.address) setCompanyAddressInput(linkedBranch.address);
    setBranchName(linkedBranch.branchName || 'สำนักงานใหญ่');
    if (linkedBranch.province) setProvince(linkedBranch.province);
    if (linkedBranch.phone) setCompanyPhone(linkedBranch.phone);
    setRadiusM(linkedBranch.geofenceRadiusM || 100);
    if (hasValidPin(linkedBranch.latitude, linkedBranch.longitude)) {
      setPinCoords({ lat: linkedBranch.latitude!, lng: linkedBranch.longitude! });
    } else {
      setPinCoords(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedBranch?.id, linkedBranch?.latitude, linkedBranch?.longitude, linkedBranch?.geofenceRadiusM]);

  if (!currentUser) return null;

  // Live company name suggestions (NEVER auto-link!)
  const matchingBranches = useMemo(() => {
    const q = companyNameInput.trim().toLowerCase();
    if (!q || q.length < 2) return [];
    return branches
      .filter((b) => {
        if (linkedBranch && b.id === linkedBranch.id) return false;
        return `${b.companyName} ${b.branchName} ${b.province}`.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [branches, companyNameInput, linkedBranch]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      toast('error', 'กรุณากรอกชื่อ–นามสกุล');
      return;
    }
    if (!phone.trim()) {
      toast('error', 'กรุณากรอกเบอร์โทรศัพท์');
      return;
    }

    const commonUpdates = {
      fullName: fullName.trim(),
      phone: phone.trim(),
      lineId: nullableText(lineId) ?? undefined,
      signatureDataUrl: nullableText(signatureDataUrl) ?? undefined,
    };

    let roleUpdates: Parameters<typeof updateCurrentProfile>[0] = commonUpdates;

    if (currentUser.role === 'student') {
      // studyGroup is FREE-TEXT (stored in profiles.study_group_text, NOT UUID!)
      roleUpdates = {
        ...commonUpdates,
        studentCode: nullableText(studentCode) ?? undefined,
        department: department || undefined,
        studyLevel: studyLevel || undefined,
        studyGroup: nullableText(studyGroup) ?? undefined,
        emergencyContactName: nullableText(emergencyContactName) ?? undefined,
        emergencyContactPhone: nullableText(emergencyContactPhone) ?? undefined,
      };
    } else if (currentUser.role === 'teacher') {
      roleUpdates = {
        ...commonUpdates,
        employeeCode: nullableText(employeeCode) ?? undefined,
        department: department || undefined,
        academicPosition: nullableText(academicPosition) ?? undefined,
      };
    } else if (currentUser.role === 'mentor') {
      // Mentor saves free-text company inputs directly — NEVER pass company name into UUID column!
      const safeBranchId =
        currentUser.companyBranchId && isValidUuid(currentUser.companyBranchId)
          ? currentUser.companyBranchId
          : undefined;
      roleUpdates = {
        ...commonUpdates,
        companyBranchId: safeBranchId,
        jobTitle: nullableText(jobTitle) ?? undefined,
        companyNameInput: nullableText(companyNameInput) ?? undefined,
        businessType: nullableText(businessType) ?? undefined,
        companyAddressInput: nullableText(companyAddressInput) ?? undefined,
      };
    } else {
      // Admin / Super Admin does NOT send companyBranchId, studyGroup, or student fields
      roleUpdates = {
        ...commonUpdates,
        employeeCode: nullableText(employeeCode) ?? undefined,
        department: department || undefined,
        academicPosition: nullableText(academicPosition) ?? undefined,
      };
    }

    setSaving(true);
    try {
      await updateCurrentProfile(roleUpdates);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitNewCompany = async () => {
    if (!companyNameInput.trim()) {
      toast('error', 'กรุณากรอกชื่อสถานประกอบการ');
      return;
    }
    if (!companyAddressInput.trim()) {
      toast('error', 'กรุณากรอกที่อยู่สถานประกอบการ');
      return;
    }
    setSubmittingCompany(true);
    try {
      const res = await submitCompanyRequest({
        companyName: companyNameInput.trim(),
        branchName: branchName.trim() || 'สำนักงานใหญ่',
        businessType: nullableText(businessType) ?? undefined,
        address: companyAddressInput.trim(),
        province: nullableText(province) ?? undefined,
        phone: nullableText(companyPhone) ?? undefined,
        latitude: pinCoords?.lat ?? null,
        longitude: pinCoords?.lng ?? null,
        geofenceRadiusM: radiusM || 100,
      });
      if (res.ok) {
        // Also persist free-text company profile fields so completion updates immediately
        await updateCurrentProfile({
          companyNameInput: companyNameInput.trim(),
          businessType: nullableText(businessType) ?? undefined,
          companyAddressInput: companyAddressInput.trim(),
          jobTitle: nullableText(jobTitle) ?? undefined,
        });
      }
    } finally {
      setSubmittingCompany(false);
    }
  };

  const handleJoinExistingBranch = async (branchId: string) => {
    setJoiningBranchId(branchId);
    try {
      const res = await requestJoinCompany({
        branchId,
        jobTitle: nullableText(jobTitle) ?? undefined,
        note: `ส่งคำขอจากหน้าโปรไฟล์ (${companyNameInput.trim()})`,
      });
      if (res.ok) {
        setShowSuggestions(false);
      }
    } finally {
      setJoiningBranchId(null);
    }
  };

  const handleSaveBranchLocation = async () => {
    if (!linkedBranch) return;
    if (!pinCoords) {
      toast('error', 'กรุณาปักหมุดตำแหน่งสถานประกอบการบนแผนที่ก่อนบันทึก');
      return;
    }
    setSavingLocation(true);
    try {
      await updateCompanyBranchLocation({
        branchId: linkedBranch.id,
        latitude: pinCoords.lat,
        longitude: pinCoords.lng,
        address: nullableText(companyAddressInput) ?? undefined,
        radiusM: radiusM || 100,
        note: 'พี่เลี้ยงอัปเดตตำแหน่งจากหน้าโปรไฟล์',
      });
    } finally {
      setSavingLocation(false);
    }
  };

  const branchPinIsSet = linkedBranch ? hasValidPin(linkedBranch.latitude, linkedBranch.longitude) : false;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B677D] hover:text-[#1D4ED8] cursor-pointer"
        >
          <ArrowLeft size={14} /> ย้อนกลับ
        </button>
        <PageHeader
          title="โปรไฟล์และการยืนยันตัวตน"
          subtitle="เมื่อกรอกข้อมูลครบ 100% และยืนยันอีเมลแล้ว ระบบจะส่งคำขออนุมัติไปยังผู้ดูแลระบบอัตโนมัติ"
        />
      </div>

      {/* Profile Header & Completion Card */}
      <div className="bg-pastel-hero rounded-xl border border-[#E6EAF2] p-6 flex flex-col sm:flex-row sm:items-center gap-5">
        <UserAvatar src={currentUser.avatarUrl} name={currentUser.fullName || currentUser.email} size="xl" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-[#172033]">
              {currentUser.fullName || currentUser.email}
            </h2>
            <VerifiedBadge verified={currentUser.isVerified} size={18} />
          </div>
          <p className="text-xs text-[#5B677D] mt-0.5 flex flex-wrap items-center gap-2">
            <span>
              {currentUser.isSuperAdmin
                ? `${ROLE_LABELS[currentUser.role]}สูงสุด (Super Admin)`
                : ROLE_LABELS[currentUser.role]}
            </span>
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

          {currentUser.role === 'mentor' && (
            <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#E6EAF2]">
                สถานะบริษัท:{' '}
                {linkedBranch ? (
                  <StatusText
                    tone={
                      linkedBranch.approvalStatus === 'approved'
                        ? 'green'
                        : linkedBranch.approvalStatus === 'rejected'
                        ? 'red'
                        : 'amber'
                    }
                    label={
                      linkedBranch.approvalStatus === 'approved'
                        ? 'อนุมัติแล้ว'
                        : linkedBranch.approvalStatus === 'rejected'
                        ? 'ไม่อนุมัติ'
                        : 'รอผู้ดูแลตรวจสอบ'
                    }
                  />
                ) : (
                  <strong className="text-[#5B677D]">ยังไม่ผูกสาขา</strong>
                )}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#E6EAF2]">
                พิกัดแผนที่:{' '}
                {!branchPinIsSet ? (
                  <strong className="text-[#B45309]">ยังไม่ปักหมุด</strong>
                ) : linkedBranch?.locationVerified ? (
                  <strong className="text-[#059669]">ยืนยันพิกัดแล้ว</strong>
                ) : (
                  <strong className="text-[#2563EB]">รอผู้ดูแลตรวจสอบพิกัด</strong>
                )}
              </span>
            </div>
          )}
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
        <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3">
          <ShieldAlert size={18} className="text-[#D97706] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E]">
            <strong>หมายเหตุจากผู้ดูแลระบบ:</strong> {currentUser.adminReviewNote}
          </div>
        </div>
      )}

      {/* Main Profile Edit Form */}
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
                  onChange={(e) => setDepartment(e.target.value as DepartmentName | '')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="">— เลือกสาขาวิชา —</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">ระดับชั้น</label>
                <select
                  value={studyLevel}
                  onChange={(e) => setStudyLevel(e.target.value as StudyLevel | '')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="">— เลือกระดับชั้น —</option>
                  {STUDY_LEVELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  กลุ่มเรียน (พิมพ์ระบุเองได้)
                </label>
                <input
                  type="text"
                  maxLength={50}
                  value={studyGroup}
                  onChange={(e) => setStudyGroup(e.target.value)}
                  placeholder="เช่น สด.21, สด.22, สด.11, บช.21, กต.21"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                />
                <p className="text-[11px] text-[#7A869A] mt-1">
                  สามารถพิมพ์ชื่อกลุ่มเรียนของตนเองได้อย่างอิสระ (ตัวอย่างข้างต้นเป็นเพียงคำแนะนำ)
                </p>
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
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  {currentUser.role === 'admin' ? 'สาขาวิชาที่สังกัด (ไม่บังคับ)' : 'สาขาวิชาที่สังกัด'}
                </label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value as DepartmentName | '')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="">— ไม่ระบุ —</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  {currentUser.role === 'admin' ? 'ตำแหน่งทางวิชาการ / บริหาร (ไม่บังคับ)' : 'ตำแหน่งทางวิชาการ / บริหาร'}
                </label>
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
                <label className="block text-xs font-medium text-[#172033] mb-1">ตำแหน่งงาน</label>
                <input
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="เช่น ผู้จัดการฝ่ายบุคคล / พี่เลี้ยงสายงานบัญชี"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div className="relative">
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  ชื่อสถานประกอบการ (พิมพ์เองได้)
                </label>
                <input
                  value={companyNameInput}
                  onChange={(e) => {
                    setCompanyNameInput(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => window.setTimeout(() => setShowSuggestions(false), 180)}
                  placeholder="พิมพ์ชื่อบริษัท / หน่วยงาน..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                />
                {showSuggestions && matchingBranches.length > 0 && (
                  <div className="absolute z-20 mt-1 inset-x-0 rounded-xl border border-[#E6EAF2] bg-white shadow-lg overflow-hidden">
                    <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E6EAF2] text-[10px] font-semibold text-[#5B677D]">
                      พบบริษัทที่ใกล้เคียงในระบบ (ไม่เชื่อมอัตโนมัติ — กดส่งคำขอเข้าร่วมได้)
                    </div>
                    <div className="divide-y divide-[#F1F5F9] max-h-56 overflow-y-auto">
                      {matchingBranches.map((b) => {
                        const existingReq = myJoinRequests.find((r) => r.companyBranchId === b.id);
                        return (
                          <div key={b.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[#EFF6FF]/40">
                            <div className="min-w-0">
                              <p className="font-semibold text-[#172033] truncate">{b.companyName}</p>
                              <p className="text-[11px] text-[#5B677D] truncate">
                                {b.branchName}{b.province ? ` · ${b.province}` : ''}
                              </p>
                            </div>
                            {existingReq ? (
                              <StatusText
                                tone={
                                  existingReq.status === 'approved'
                                    ? 'green'
                                    : existingReq.status === 'rejected'
                                    ? 'red'
                                    : 'amber'
                                }
                                label={
                                  existingReq.status === 'approved'
                                    ? 'อนุมัติแล้ว'
                                    : existingReq.status === 'rejected'
                                    ? 'ถูกปฏิเสธ'
                                    : 'ส่งคำขอแล้ว'
                                }
                              />
                            ) : (
                              <button
                                type="button"
                                disabled={joiningBranchId === b.id}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleJoinExistingBranch(b.id)}
                                className="px-2.5 py-1 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                {joiningBranchId === b.id ? 'กำลังส่ง...' : 'ขอเข้าร่วม'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">ประเภทกิจการ</label>
                <input
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  placeholder="เช่น ค้าปลีก / สำนักงานบัญชี / เทคโนโลยีสารสนเทศ"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#172033] mb-1">ที่อยู่สถานประกอบการ</label>
                <textarea
                  rows={2}
                  value={companyAddressInput}
                  onChange={(e) => setCompanyAddressInput(e.target.value)}
                  placeholder="เลขที่ อาคาร ถนน แขวง/ตำบล เขต/อำเภอ รหัสไปรษณีย์"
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

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-[#E6EAF2]">
          <p className="text-xs text-[#5B677D]">
            ไม่สามารถแก้ไขบทบาทหรือสถานะรับรองได้ด้วยตนเอง (ป้องกันการยกระดับสิทธิ์)
          </p>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <CheckCircle2 size={16} />
            {saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูลโปรไฟล์'}
          </button>
        </div>
      </form>

      {/* Mentor Company Registration & Real Map Pinning Section */}
      {currentUser.role === 'mentor' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[#172033] flex items-center gap-2">
                <Building2 size={18} className="text-[#DB2777]" />
                ปักหมุดที่ตั้งสถานประกอบการบนแผนที่จริง
              </h3>
              <p className="text-xs text-[#5B677D] mt-0.5">
                ค้นหาที่อยู่ กดใช้ตำแหน่งปัจจุบัน หรือคลิก/ลากหมุดบนแผนที่เพื่อกำหนดพิกัดจริงสำหรับการลงเวลา GPS (รัศมีเริ่มต้น 100 เมตร)
              </p>
            </div>
            {linkedBranch && (
              <div className="text-xs text-right space-y-0.5 shrink-0">
                <p className="font-semibold text-[#172033]">{linkedBranch.companyName}</p>
                <p className="text-[#5B677D]">{linkedBranch.branchName}</p>
              </div>
            )}
          </div>

          {myJoinRequests.length > 0 && (
            <div className="rounded-xl bg-[#EFF6FF]/60 border border-[#BFDBFE] p-3.5 space-y-2">
              <p className="text-xs font-semibold text-[#1D4ED8] flex items-center gap-1.5">
                <Clock size={14} /> ประวัติคำขอเข้าร่วมสถานประกอบการของคุณ
              </p>
              <div className="space-y-1.5">
                {myJoinRequests.map((req) => {
                  const reqBranch = branches.find((b) => b.id === req.companyBranchId);
                  return (
                  <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#334155]">
                      {reqBranch ? `${reqBranch.companyName} — ${reqBranch.branchName}` : req.companyBranchId}
                    </span>
                    <StatusText
                      tone={req.status === 'approved' ? 'green' : req.status === 'rejected' ? 'red' : 'amber'}
                      label={
                        req.status === 'approved'
                          ? 'อนุมัติแล้ว'
                          : req.status === 'rejected'
                          ? `ไม่อนุมัติ${req.reviewNote ? ` (${req.reviewNote})` : ''}`
                          : 'รอผู้ดูแลอนุมัติ'
                      }
                    />
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ชื่อสาขา</label>
              <input
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="เช่น สำนักงานใหญ่ / สาขาสุขุมวิท"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">จังหวัด</label>
              <input
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                placeholder="เช่น กรุงเทพมหานคร"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เบอร์ติดต่อสาขา</label>
              <input
                value={companyPhone}
                onChange={(e) => setCompanyPhone(e.target.value)}
                placeholder="เช่น 02-xxx-xxxx"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
          </div>

          <LocationPickerMap
            mode="picker"
            value={pinCoords}
            radiusM={radiusM}
            onRadiusChange={setRadiusM}
            onChange={(coords, resolvedAddress) => {
              setPinCoords(coords);
              if (resolvedAddress && !companyAddressInput.trim()) {
                setCompanyAddressInput(resolvedAddress);
              }
            }}
            heightClass="h-80"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E6EAF2]">
            <p className="text-[11px] text-[#5B677D]">
              การแก้ไขพิกัดโดยพี่เลี้ยงจะรีเซ็ตสถานะเป็น <strong>“รอผู้ดูแลตรวจสอบพิกัด”</strong> เพื่อป้องกันการแก้ไขพิกัดโดยไม่ตรวจสอบ
            </p>
            <div className="flex flex-wrap gap-2">
              {linkedBranch && (
                <button
                  type="button"
                  disabled={!pinCoords || savingLocation}
                  onClick={handleSaveBranchLocation}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <MapPin size={14} />
                  {savingLocation ? 'กำลังบันทึกพิกัด...' : 'อัปเดตตำแหน่งสาขาบนแผนที่'}
                </button>
              )}
              <button
                type="button"
                disabled={submittingCompany}
                onClick={handleSubmitNewCompany}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <Send size={14} />
                {submittingCompany ? 'กำลังส่งคำขอ...' : 'ส่งคำขอเพิ่มสถานประกอบการใหม่'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Session Management */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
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

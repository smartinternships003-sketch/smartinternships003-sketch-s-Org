import React, { useEffect, useState } from 'react';
import {
  Check,
  RotateCcw,
  Ban,
  Upload,
  Download,
  Building2,
  Plus,
  Lock,
  ArrowLeftRight,
  Settings,
  MapPin,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ACCOUNT_STATUS_LABELS,
  DEPARTMENTS,
  ROLE_SHORT_LABELS,
  STUDY_LEVELS,
  formatThaiDate,
} from '../data/constants';
import { exportJsonBackup, parseSpreadsheetFile } from '../lib/exportUtils';
import { Modal, PageHeader, StatusText, VerifiedBadge } from '../components/ui/Common';
import { LocationPickerMap, type LatLngValue } from '../components/maps/LocationPickerMap';
import { AdminTicketsTab } from '../components/admin/AdminTicketsTab';
import { AdminManagementTab } from '../components/admin/AdminManagementTab';
import type { CompanyBranch, DepartmentName, StudyLevel, SuspiciousMatchItem, UserRole } from '../types';

export function AdminPage() {
  const {
    currentUser,
    profiles,
    branches,
    companyJoinRequests,
    getProfileById,
    getBranchById,
    rounds,
    studyGroups,
    centralSettings,
    evalCriteria,
    auditLogs,
    adminUpdateUserStatus,
    adminAddBranch,
    updateCompanyBranchLocation,
    adminReviewCompanyBranch,
    adminReviewCompanyJoinRequest,
    adminAddRound,
    adminCloseRound,
    adminAddStudyGroup,
    adminSaveSettings,
    adminAddCriterion,
    adminToggleCriterion,
    adminTransferMentor,
    adminReassignTeacher,
    adminImportUsers,
    getSuspiciousMatches,
    canAccessAdminPanel,
    hasAdminPerm,
    pendingAdminTicketCount,
    toast,
  } = useApp();

  const currentBeYear = String(new Date().getFullYear() + 543);
  type AdminTabKey =
    | 'tickets'
    | 'admins'
    | 'users'
    | 'companies'
    | 'groups'
    | 'rounds'
    | 'transfer'
    | 'suspicious'
    | 'criteria'
    | 'settings'
    | 'audit';
  const [tab, setTab] = useState<AdminTabKey>('tickets');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchNote, setBatchNote] = useState('');
  const [suspiciousMatches, setSuspiciousMatches] = useState<SuspiciousMatchItem[]>([]);
  const [loadingSuspicious, setLoadingSuspicious] = useState(false);
  const [suspiciousLoaded, setSuspiciousLoaded] = useState(false);

  // Study Groups form (real data loaded from Supabase via AppContext)
  const [sgDept, setSgDept] = useState<DepartmentName>(DEPARTMENTS[0]);
  const [sgLevel, setSgLevel] = useState<StudyLevel>('ปวส.2');
  const [sgRoom, setSgRoom] = useState('');
  const [sgYear, setSgYear] = useState(currentBeYear);

  // Central Settings form (synced with Supabase system_settings)
  const [settingMaxUploadMb, setSettingMaxUploadMb] = useState(centralSettings.maxUploadMb);
  const [settingRetroDays, setSettingRetroDays] = useState(centralSettings.maxRetroactiveDays);
  const [settingGeoRadius, setSettingGeoRadius] = useState(centralSettings.defaultGeofenceRadiusM);
  const [settingDefaultHours, setSettingDefaultHours] = useState(centralSettings.defaultRequiredHours);

  useEffect(() => {
    setSettingMaxUploadMb(centralSettings.maxUploadMb);
    setSettingRetroDays(centralSettings.maxRetroactiveDays);
    setSettingGeoRadius(centralSettings.defaultGeofenceRadiusM);
    setSettingDefaultHours(centralSettings.defaultRequiredHours);
  }, [centralSettings]);

  // Company form
  const [compName, setCompName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchAddr, setBranchAddr] = useState('');
  const [branchProvince, setBranchProvince] = useState('');
  const [branchPhone, setBranchPhone] = useState('');
  const [branchCoords, setBranchCoords] = useState<LatLngValue | null>(null);
  const [branchRadius, setBranchRadius] = useState<number>(centralSettings.defaultGeofenceRadiusM || 100);

  // Edit pin modal for existing branch
  const [editingBranch, setEditingBranch] = useState<CompanyBranch | null>(null);
  const [editPinCoords, setEditPinCoords] = useState<LatLngValue | null>(null);
  const [editPinRadius, setEditPinRadius] = useState<number>(100);
  const [savingPin, setSavingPin] = useState(false);
  const [reviewingBranchId, setReviewingBranchId] = useState<string | null>(null);
  const [reviewingJoinId, setReviewingJoinId] = useState<string | null>(null);

  // Round form
  const [roundName, setRoundName] = useState('');
  const [roundYear, setRoundYear] = useState(currentBeYear);
  const [roundStart, setRoundStart] = useState('');
  const [roundEnd, setRoundEnd] = useState('');
  const [reqHours, setReqHours] = useState(centralSettings.defaultRequiredHours);

  // Transfer form (no hardcoded IDs or reasons)
  const [trStudent, setTrStudent] = useState('');
  const [trMentor, setTrMentor] = useState('');
  const [trBranch, setTrBranch] = useState('');
  const [trTeacher, setTrTeacher] = useState('');
  const [trReason, setTrReason] = useState('');

  // Criterion form
  const [crRole, setCrRole] = useState<'mentor' | 'teacher'>('mentor');
  const [crCategory, setCrCategory] = useState('');
  const [crTitle, setCrTitle] = useState('');
  const [crMax, setCrMax] = useState(10);

  const canViewTicketsTab =
    hasAdminPerm('manage_tickets') ||
    currentUser?.role === 'admin' ||
    Boolean(currentUser?.isSuperAdmin);

  const pendingJoinCount = companyJoinRequests.filter((r) => r.status === 'pending').length;
  const pendingBranchCount = branches.filter((b) => b.approvalStatus === 'pending').length;

  const allowedTabs: Array<{ k: AdminTabKey; l: string }> = [
    ...(canViewTicketsTab
      ? [{ k: 'tickets' as AdminTabKey, l: `เรื่องร้องเรียน (${pendingAdminTicketCount})` }]
      : []),
    ...(hasAdminPerm('manage_admins')
      ? [{ k: 'admins' as AdminTabKey, l: 'จัดการผู้ดูแลระบบ' }]
      : []),
    ...(hasAdminPerm('manage_users') || hasAdminPerm('approve_accounts')
      ? [{ k: 'users' as AdminTabKey, l: 'ผู้ใช้งาน & อนุมัติ' }]
      : []),
    ...(hasAdminPerm('manage_companies')
      ? [{
          k: 'companies' as AdminTabKey,
          l: `สถานประกอบการ & สาขา${pendingBranchCount + pendingJoinCount > 0 ? ` (${pendingBranchCount + pendingJoinCount})` : ''}`,
        }]
      : []),
    ...(hasAdminPerm('manage_students') || hasAdminPerm('manage_rounds')
      ? [{ k: 'groups' as AdminTabKey, l: 'กลุ่มเรียน & ปีการศึกษา' }]
      : []),
    ...(hasAdminPerm('manage_rounds')
      ? [{ k: 'rounds' as AdminTabKey, l: 'รอบฝึกงาน' }]
      : []),
    ...(hasAdminPerm('manage_students') || hasAdminPerm('manage_teachers')
      ? [{ k: 'transfer' as AdminTabKey, l: 'เปลี่ยนครู / ย้ายบริษัท' }]
      : []),
    ...(hasAdminPerm('manage_students') || currentUser?.isSuperAdmin
      ? [{ k: 'suspicious' as AdminTabKey, l: 'ตรวจสอบการจับคู่ผิดปกติ' }]
      : []),
    ...(hasAdminPerm('manage_settings')
      ? [
          { k: 'criteria' as AdminTabKey, l: 'เกณฑ์ประเมิน' },
          { k: 'settings' as AdminTabKey, l: 'ตั้งค่ากลางระบบ' },
        ]
      : []),
    ...(hasAdminPerm('manage_admins')
      ? [{ k: 'audit' as AdminTabKey, l: 'Audit Log' }]
      : []),
  ];

  const activeTab: AdminTabKey = allowedTabs.some((item) => item.k === tab)
    ? tab
    : allowedTabs[0]?.k ?? 'tickets';

  const loadSuspiciousMatches = async () => {
    setLoadingSuspicious(true);
    try {
      const items = await getSuspiciousMatches();
      setSuspiciousMatches(items);
      setSuspiciousLoaded(true);
    } finally {
      setLoadingSuspicious(false);
    }
  };

  useEffect(() => {
    if (
      activeTab === 'suspicious' &&
      !suspiciousLoaded &&
      (hasAdminPerm('manage_students') || currentUser?.isSuperAdmin)
    ) {
      loadSuspiciousMatches();
    }
  }, [activeTab, currentUser?.isSuperAdmin, suspiciousLoaded]);

  if (!currentUser || !canAccessAdminPanel) {
    return (
      <div>
        <PageHeader title="ไม่มีสิทธิ์เข้าถึง" subtitle="หน้านี้สงวนไว้สำหรับผู้ดูแลระบบ (Admin / Super Admin) เท่านั้น" />
      </div>
    );
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleImportSpreadsheet = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await parseSpreadsheetFile(file);
      const mapped = rows.map((r) => ({
        email: r.email || r['อีเมล'] || '',
        fullName: r.full_name || r['ชื่อ-นามสกุล'] || r['ชื่อ'] || '',
        role: (r.role || 'student') as UserRole,
        department: (r.department || r['สาขาวิชา']) as DepartmentName | undefined,
        studyLevel: (r.study_level || r['ระดับชั้น']) as StudyLevel | undefined,
        studentCode: r.student_code || r['รหัสนักศึกษา'],
      }));
      const res = await adminImportUsers(mapped);
      if (res.ok) {
        toast('success', 'นำเข้าข้อมูลผู้ใช้สำเร็จ', res.message);
      } else {
        toast('error', 'นำเข้าข้อมูลไม่สำเร็จ', res.message);
      }
    } catch {
      toast('error', 'ไม่สามารถอ่านไฟล์ได้', 'รองรับเฉพาะไฟล์ .xlsx และ .csv');
    }
    e.target.value = '';
  };

  const handleBackup = () => {
    exportJsonBackup(
      { exportedAt: new Date().toISOString(), profiles, branches, rounds, evalCriteria, auditLogs },
      `smart_internship_backup_${new Date().toISOString().slice(0, 10)}.json`
    );
    toast('success', 'ดาวน์โหลดไฟล์สำรองข้อมูล JSON แล้ว');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="ศูนย์บริหารจัดการระบบ (Administration)"
        subtitle="อนุมัติบัญชีแบบกลุ่ม นำเข้า Excel/CSV จัดการสถานประกอบการ รอบฝึกงาน การย้ายฝ่าย เกณฑ์ประเมิน สำรองข้อมูล และ Audit Log"
        actions={
          <button
            type="button"
            onClick={handleBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download size={14} /> สำรองข้อมูล (JSON)
          </button>
        }
      />

      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {allowedTabs.map((item) => (
          <button
            key={item.k}
            type="button"
            onClick={() => setTab(item.k)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              activeTab === item.k ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
            }`}
          >
            {item.l}
          </button>
        ))}
      </div>

      {/* SUPPORT TICKETS CENTER */}
      {activeTab === 'tickets' && canViewTicketsTab && <AdminTicketsTab />}

      {/* 2-LEVEL ADMIN MANAGEMENT */}
      {activeTab === 'admins' && hasAdminPerm('manage_admins') && <AdminManagementTab />}

      {/* USERS & BATCH VERIFICATION */}
      {activeTab === 'users' && (hasAdminPerm('manage_users') || hasAdminPerm('approve_accounts')) && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
          <div className="p-4 border-b border-[#E6EAF2] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={batchNote}
                onChange={(e) => setBatchNote(e.target.value)}
                placeholder="หมายเหตุ (ถ้ามี)..."
                className="px-3 py-1.5 text-xs rounded-lg border border-[#E6EAF2] w-48"
              />
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  adminUpdateUserStatus(selectedIds, 'approved', batchNote);
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
              >
                <Check size={13} /> อนุมัติ ({selectedIds.length})
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  adminUpdateUserStatus(selectedIds, 'revision_requested', batchNote || 'กรุณาแก้ไขข้อมูลให้ครบถ้วน');
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] disabled:opacity-40 text-[#B45309] text-xs font-semibold cursor-pointer"
              >
                <RotateCcw size={13} /> ส่งกลับแก้ไข
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  adminUpdateUserStatus(selectedIds, 'suspended', batchNote || 'ระงับชั่วคราว');
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] disabled:opacity-40 text-[#B91C1C] text-xs font-semibold cursor-pointer"
              >
                <Ban size={13} /> ระงับบัญชี
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer whitespace-nowrap">
              <Upload size={14} /> Import Excel / CSV
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleImportSpreadsheet} />
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
                <tr>
                  <th className="py-3 px-4 w-10"></th>
                  <th className="py-3 px-4 font-semibold">ชื่อ–นามสกุล</th>
                  <th className="py-3 px-4 font-semibold">บทบาท</th>
                  <th className="py-3 px-4 font-semibold">สาขาวิชา / ระดับ / กลุ่มเรียน</th>
                  <th className="py-3 px-4 font-semibold text-right">โปรไฟล์</th>
                  <th className="py-3 px-4 font-semibold">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EAF2]">
                {profiles.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-[#7A869A]">
                      ยังไม่มีข้อมูลผู้ใช้งานในระบบ
                    </td>
                  </tr>
                ) : (
                  profiles.map((p) => (
                    <tr key={p.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={() => toggleSelect(p.id)}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1 font-medium text-[#172033]">
                          <span>{p.fullName}</span>
                          <VerifiedBadge verified={p.isVerified} size={14} />
                        </div>
                        <p className="text-xs text-[#7A869A]">{p.email}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">{ROLE_SHORT_LABELS[p.role]}</td>
                      <td className="py-3 px-4 text-xs text-[#5B677D]">
                        {p.department
                          ? `${p.department}${p.studyLevel ? ` · ${p.studyLevel}` : ''}${p.studyGroup ? ` · ${p.studyGroup}` : ''}`
                          : p.studyGroup || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{p.profileCompletion}%</td>
                      <td className="py-3 px-4">
                        <StatusText
                          tone={
                            p.accountStatus === 'approved'
                              ? 'green'
                              : p.accountStatus === 'pending_approval'
                              ? 'blue'
                              : p.accountStatus === 'revision_requested'
                              ? 'amber'
                              : p.accountStatus === 'suspended'
                              ? 'red'
                              : 'gray'
                          }
                          label={ACCOUNT_STATUS_LABELS[p.accountStatus]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COMPANIES & DEPARTMENTS */}
      {activeTab === 'companies' && hasAdminPerm('manage_companies') && (
        <div className="space-y-6">
          {/* Pending Mentor Join Requests Queue */}
          {companyJoinRequests.length > 0 && (
            <div className="bg-white rounded-xl border border-[#BFDBFE] overflow-hidden">
              <div className="px-5 py-3.5 bg-[#EFF6FF]/60 border-b border-[#BFDBFE] flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#1E40AF]">
                  คำขอเข้าร่วมสถานประกอบการจากพี่เลี้ยง ({pendingJoinCount} รอพิจารณา)
                </h2>
              </div>
              <div className="divide-y divide-[#E6EAF2]">
                {companyJoinRequests.map((req) => {
                  const mentorProfile = getProfileById(req.requesterId);
                  const branchInfo = getBranchById(req.companyBranchId);
                  return (
                  <div key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs">
                      <p className="font-semibold text-[#172033]">
                        {mentorProfile?.fullName || mentorProfile?.email || 'พี่เลี้ยง'} →{' '}
                        {branchInfo ? `${branchInfo.companyName} (${branchInfo.branchName})` : req.companyBranchId}
                      </p>
                      <p className="text-[#5B677D]">
                        {req.jobTitle ? `ตำแหน่ง: ${req.jobTitle} · ` : ''}
                        {req.note || 'ไม่มีหมายเหตุ'} · {formatThaiDate(req.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {req.status === 'pending' ? (
                        <>
                          <button
                            type="button"
                            disabled={reviewingJoinId === req.id}
                            onClick={async () => {
                              setReviewingJoinId(req.id);
                              try {
                                await adminReviewCompanyJoinRequest({
                                  requestId: req.id,
                                  status: 'approved',
                                  note: 'อนุมัติคำขอเข้าร่วมสาขา',
                                });
                              } finally {
                                setReviewingJoinId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Check size={13} /> อนุมัติ
                          </button>
                          <button
                            type="button"
                            disabled={reviewingJoinId === req.id}
                            onClick={async () => {
                              setReviewingJoinId(req.id);
                              try {
                                await adminReviewCompanyJoinRequest({
                                  requestId: req.id,
                                  status: 'rejected',
                                  note: 'ข้อมูลไม่ตรงกับสถานประกอบการ',
                                });
                              } finally {
                                setReviewingJoinId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <X size={13} /> ปฏิเสธ
                          </button>
                        </>
                      ) : (
                        <StatusText
                          tone={req.status === 'approved' ? 'green' : 'red'}
                          label={req.status === 'approved' ? 'อนุมัติแล้ว' : 'ปฏิเสธแล้ว'}
                        />
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-4">
              <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
                <Building2 size={18} className="text-[#2563EB]" /> เพิ่มสถานประกอบการ / สาขาใหม่
              </h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await adminAddBranch({
                    companyName: compName.trim(),
                    branchName: branchName.trim(),
                    address: branchAddr.trim(),
                    province: branchProvince.trim(),
                    latitude: branchCoords?.lat ?? null,
                    longitude: branchCoords?.lng ?? null,
                    geofenceRadiusM: branchRadius || 100,
                    phone: branchPhone.trim(),
                  });
                  setCompName('');
                  setBranchName('');
                  setBranchAddr('');
                  setBranchProvince('');
                  setBranchPhone('');
                  setBranchCoords(null);
                  setBranchRadius(100);
                }}
                className="space-y-3"
              >
                <input required value={compName} onChange={(e) => setCompName(e.target.value)} placeholder="ชื่อบริษัท / องค์กร" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
                <input required value={branchName} onChange={(e) => setBranchName(e.target.value)} placeholder="ชื่อสาขา" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
                <input required value={branchAddr} onChange={(e) => setBranchAddr(e.target.value)} placeholder="ที่อยู่สาขา" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
                <div className="grid grid-cols-2 gap-3">
                  <input required value={branchProvince} onChange={(e) => setBranchProvince(e.target.value)} placeholder="จังหวัด" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
                  <input value={branchPhone} onChange={(e) => setBranchPhone(e.target.value)} placeholder="เบอร์ติดต่อ" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
                </div>

                <LocationPickerMap
                  mode="picker"
                  value={branchCoords}
                  radiusM={branchRadius}
                  onRadiusChange={setBranchRadius}
                  onChange={(coords, resolvedAddress) => {
                    setBranchCoords(coords);
                    if (resolvedAddress && !branchAddr.trim()) setBranchAddr(resolvedAddress);
                  }}
                  heightClass="h-64"
                />

                <button type="submit" className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer">
                  <Plus size={14} /> บันทึกสถานประกอบการ
                </button>
              </form>

              <div className="pt-4 border-t border-[#E6EAF2]">
                <h3 className="text-sm font-semibold text-[#172033] mb-2">7 สาขาวิชาของวิทยาลัยพณิชยการอินทราชัย</h3>
                <ul className="space-y-1 text-xs text-[#334155]">
                  {DEPARTMENTS.map((d, idx) => (
                    <li key={d}>{idx + 1}. {d}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 divide-y divide-[#E6EAF2] max-h-[820px] overflow-y-auto">
              {branches.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#7A869A]">ยังไม่มีข้อมูลสถานประกอบการในระบบ</p>
              ) : (
                branches.map((b) => {
                  const hasPin =
                    typeof b.latitude === 'number' &&
                    typeof b.longitude === 'number' &&
                    !(b.latitude === 0 && b.longitude === 0);
                  return (
                    <div key={b.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#172033]">{b.companyName}</div>
                          <p className="text-xs text-[#2563EB] font-medium">{b.branchName}</p>
                        </div>
                        <StatusText
                          tone={
                            b.approvalStatus === 'approved'
                              ? 'green'
                              : b.approvalStatus === 'rejected'
                              ? 'red'
                              : 'amber'
                          }
                          label={
                            b.approvalStatus === 'approved'
                              ? 'อนุมัติแล้ว'
                              : b.approvalStatus === 'rejected'
                              ? 'ไม่อนุมัติ'
                              : 'รอตรวจสอบ'
                          }
                        />
                      </div>
                      <p className="text-xs text-[#5B677D]">
                        {b.address}{b.province ? ` · ${b.province}` : ''}{b.phone ? ` · โทร. ${b.phone}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <span className={b.locationVerified ? 'text-[#059669] font-semibold' : 'text-[#B45309] font-semibold'}>
                          {!hasPin
                            ? 'ยังไม่ปักหมุดพิกัด'
                            : b.locationVerified
                            ? `ยืนยันพิกัดแล้ว (รัศมี ${b.geofenceRadiusM} ม.)`
                            : `รอตรวจพิกัด (รัศมี ${b.geofenceRadiusM} ม.)`}
                        </span>
                        {hasPin && (
                          <a
                            href={`https://www.google.com/maps?q=${b.latitude},${b.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-mono"
                          >
                            {b.latitude!.toFixed(5)}, {b.longitude!.toFixed(5)} <ExternalLink size={10} />
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBranch(b);
                            setEditPinCoords(hasPin ? { lat: b.latitude!, lng: b.longitude! } : null);
                            setEditPinRadius(b.geofenceRadiusM || 100);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[11px] font-semibold text-[#334155] cursor-pointer"
                        >
                          <MapPin size={12} /> แก้ไขหมุด / รัศมี
                        </button>
                        <button
                          type="button"
                          disabled={reviewingBranchId === b.id}
                          onClick={async () => {
                            setReviewingBranchId(b.id);
                            try {
                              await adminReviewCompanyBranch({
                                branchId: b.id,
                                approvalStatus: 'approved',
                                locationVerified: hasPin,
                                note: 'ผู้ดูแลระบบอนุมัติสถานประกอบการ',
                              });
                            } finally {
                              setReviewingBranchId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#059669] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck size={12} /> {hasPin ? 'อนุมัติ + ยืนยันพิกัด' : 'อนุมัติบริษัท'}
                        </button>
                        {b.approvalStatus !== 'rejected' && (
                          <button
                            type="button"
                            disabled={reviewingBranchId === b.id}
                            onClick={async () => {
                              setReviewingBranchId(b.id);
                              try {
                                await adminReviewCompanyBranch({
                                  branchId: b.id,
                                  approvalStatus: 'rejected',
                                  locationVerified: false,
                                  note: 'ข้อมูลไม่ครบถ้วนหรือพิกัดไม่ถูกต้อง',
                                });
                              } finally {
                                setReviewingBranchId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#FECACA] text-[#B91C1C] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <X size={12} /> ไม่อนุมัติ
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <Modal
            open={Boolean(editingBranch)}
            title={editingBranch ? `แก้ไขพิกัดแผนที่: ${editingBranch.companyName} (${editingBranch.branchName})` : ''}
            onClose={() => !savingPin && setEditingBranch(null)}
            maxWidth="max-w-2xl"
          >
            {editingBranch && (
              <div className="space-y-4">
                <LocationPickerMap
                  mode="picker"
                  value={editPinCoords}
                  radiusM={editPinRadius}
                  onRadiusChange={setEditPinRadius}
                  onChange={(coords) => setEditPinCoords(coords)}
                  confirming={savingPin}
                  confirmLabel="บันทึกและยืนยันพิกัดนี้"
                  onConfirm={async () => {
                    if (!editPinCoords) return;
                    setSavingPin(true);
                    try {
                      const res = await updateCompanyBranchLocation({
                        branchId: editingBranch.id,
                        latitude: editPinCoords.lat,
                        longitude: editPinCoords.lng,
                        radiusM: editPinRadius,
                        verify: true,
                        note: 'ผู้ดูแลระบบปรับและยืนยันพิกัดจากหน้าจัดการบริษัท',
                      });
                      if (res.ok) setEditingBranch(null);
                    } finally {
                      setSavingPin(false);
                    }
                  }}
                  heightClass="h-80"
                />
              </div>
            )}
          </Modal>
        </div>
      )}

      {/* ROUNDS */}
      {activeTab === 'rounds' && hasAdminPerm('manage_rounds') && (
        <div className="grid lg:grid-cols-2 gap-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await adminAddRound({
                name: roundName.trim(),
                academicYear: roundYear.trim(),
                startDate: roundStart,
                endDate: roundEnd,
                requiredHours: reqHours,
              });
              setRoundName('');
              setRoundStart('');
              setRoundEnd('');
            }}
            className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3"
          >
            <h2 className="text-base font-semibold text-[#172033]">เปิดรอบการฝึกงานใหม่</h2>
            <input required value={roundName} onChange={(e) => setRoundName(e.target.value)} placeholder={`ชื่อรอบ เช่น ภาคเรียนที่ 1/${currentBeYear}`} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <div className="grid grid-cols-2 gap-3">
              <input required value={roundYear} onChange={(e) => setRoundYear(e.target.value)} placeholder="ปีการศึกษา (พ.ศ.)" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
              <input required type="number" min={1} value={reqHours} onChange={(e) => setReqHours(Number(e.target.value))} placeholder="ชั่วโมงเกณฑ์" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input required type="date" value={roundStart} onChange={(e) => setRoundStart(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
              <input required type="date" value={roundEnd} onChange={(e) => setRoundEnd(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">เปิดรอบฝึกงาน</button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 divide-y divide-[#E6EAF2]">
            {rounds.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#7A869A]">ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน</p>
            ) : (
              rounds.map((r) => (
                <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#172033]">{r.name}</div>
                    <p className="text-xs text-[#5B677D]">
                      {formatThaiDate(r.startDate)} – {formatThaiDate(r.endDate)} · เกณฑ์ {r.requiredHours} ชม.
                    </p>
                  </div>
                  {r.isClosed ? (
                    <StatusText tone="gray" label="ปิดรอบแล้ว" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => adminCloseRound(r.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Lock size={12} /> ปิดรอบ
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* INDEPENDENT TRANSFER */}
      {activeTab === 'transfer' && (hasAdminPerm('manage_students') || hasAdminPerm('manage_teachers')) && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 space-y-5 max-w-3xl">
          <div>
            <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
              <ArrowLeftRight size={18} className="text-[#DB2777]" /> เปลี่ยนครูนิเทศ หรือ ย้ายสถานประกอบการแบบแยกอิสระ
            </h2>
            <p className="text-xs text-[#5B677D] mt-1">
              การเปลี่ยนพี่เลี้ยงไม่กระทบครูนิเทศ และการเปลี่ยนครูนิเทศไม่กระทบพี่เลี้ยง ชั่วโมงฝึกงานเดิมยังคงอยู่ครบถ้วน
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">นักศึกษา</label>
              <select value={trStudent} onChange={(e) => setTrStudent(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="">— เลือกนักศึกษา —</option>
                {profiles.filter((p) => p.role === 'student').map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">เหตุผลในการปรับเปลี่ยน</label>
              <input value={trReason} onChange={(e) => setTrReason(e.target.value)} placeholder="ระบุเหตุผลในการย้าย/เปลี่ยน..." className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-5 pt-3 border-t border-[#E6EAF2]">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[#1D4ED8]">ย้ายพี่เลี้ยง / สถานประกอบการ</h3>
              <select value={trMentor} onChange={(e) => setTrMentor(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="">— เลือกพี่เลี้ยง —</option>
                {profiles.filter((p) => p.role === 'mentor').map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}
              </select>
              <select value={trBranch} onChange={(e) => setTrBranch(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="">— เลือกสาขาสถานประกอบการ —</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.companyName} — {b.branchName}</option>)}
              </select>
              <button
                type="button"
                disabled={!trStudent || !trMentor || !trBranch || !trReason.trim()}
                onClick={async () => {
                  await adminTransferMentor(trStudent, trMentor, trBranch, trReason.trim());
                  setTrReason('');
                }}
                className="w-full py-2 rounded-lg bg-[#2563EB] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
              >
                ยืนยันย้ายสถานประกอบการ
              </button>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[#BE185D]">เปลี่ยนครูนิเทศ</h3>
              <select value={trTeacher} onChange={(e) => setTrTeacher(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option value="">— เลือกครูนิเทศ —</option>
                {profiles.filter((p) => p.role === 'teacher').map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
              </select>
              <button
                type="button"
                disabled={!trStudent || !trTeacher || !trReason.trim()}
                onClick={async () => {
                  await adminReassignTeacher(trStudent, trTeacher, trReason.trim());
                  setTrReason('');
                }}
                className="w-full py-2 rounded-lg bg-[#DB2777] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
              >
                ยืนยันเปลี่ยนครูนิเทศ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUSPICIOUS LEGACY MATCHES REVIEW (NON-DESTRUCTIVE) */}
      {activeTab === 'suspicious' && (hasAdminPerm('manage_students') || currentUser.isSuperAdmin) && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
          <div className="p-4 border-b border-[#E6EAF2] flex flex-wrap items-center justify-between gap-3 bg-[#FFFBEB]/60">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-[#92400E] flex items-center gap-2">
                <AlertTriangle size={16} /> ตรวจสอบการจับคู่ผิดปกติ / ข้อมูลเดิม
              </h2>
              <p className="text-[11px] text-[#92400E]/80">
                แสดงรายการจับคู่ที่อาจไม่มีคำขอที่พี่เลี้ยงยืนยัน, จับคู่ซ้ำซ้อน หรือพี่เลี้ยงยังไม่ผ่านการยืนยัน ระบบจะไม่ลบข้อมูลเดิมโดยอัตโนมัติ
              </p>
            </div>
            <button
              type="button"
              disabled={loadingSuspicious}
              onClick={loadSuspiciousMatches}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FDE68A] bg-white hover:bg-[#FFFBEB] text-xs font-semibold text-[#92400E] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={loadingSuspicious ? 'animate-spin' : ''} /> ตรวจสอบอีกครั้ง
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
                <tr>
                  <th className="py-3 px-4 font-semibold">นักศึกษา</th>
                  <th className="py-3 px-4 font-semibold">พี่เลี้ยง</th>
                  <th className="py-3 px-4 font-semibold">สถานประกอบการ / สาขา</th>
                  <th className="py-3 px-4 font-semibold">สาเหตุที่ถูกแจ้งเตือน</th>
                  <th className="py-3 px-4 font-semibold">วันที่สร้างรายการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EAF2]">
                {loadingSuspicious ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-[#7A869A]">
                      กำลังตรวจสอบข้อมูลการจับคู่...
                    </td>
                  </tr>
                ) : suspiciousMatches.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-[#059669] font-medium">
                      ไม่พบรายการจับคู่ผิดปกติในระบบ
                    </td>
                  </tr>
                ) : (
                  suspiciousMatches.map((m) => {
                    const student = getProfileById(m.studentId);
                    const mentor = getProfileById(m.mentorId);
                    const branch = getBranchById(m.companyBranchId);
                    return (
                      <tr key={m.matchId} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4 text-xs">
                          <p className="font-semibold text-[#172033]">{student?.fullName || m.studentId}</p>
                          {student?.studentCode && <p className="text-[#7A869A]">{student.studentCode}</p>}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <p className="font-medium text-[#172033]">{mentor?.fullName || m.mentorId}</p>
                          {mentor && (
                            <span className={mentor.isVerified ? 'text-[#059669]' : 'text-[#B45309]'}>
                              {mentor.isVerified ? 'ยืนยันตัวตนแล้ว' : 'ยังไม่ยืนยันตัวตน'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#5B677D]">
                          {branch ? `${branch.companyName} — ${branch.branchName}` : m.companyBranchId}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#B45309] font-medium">{m.reason}</td>
                        <td className="py-3 px-4 text-xs text-[#5B677D] whitespace-nowrap">
                          {formatThaiDate(m.createdAt)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EVALUATION CRITERIA */}
      {activeTab === 'criteria' && hasAdminPerm('manage_settings') && (
        <div className="grid lg:grid-cols-2 gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              adminAddCriterion({ evaluatorRole: crRole, category: crCategory, title: crTitle, maxScore: crMax, isActive: true });
              setCrTitle('');
            }}
            className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3"
          >
            <h2 className="text-base font-semibold text-[#172033]">เพิ่มเกณฑ์การประเมิน</h2>
            <select value={crRole} onChange={(e) => setCrRole(e.target.value as 'mentor' | 'teacher')} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
              <option value="mentor">แบบประเมินพี่เลี้ยง</option>
              <option value="teacher">แบบประเมินครูนิเทศ</option>
            </select>
            <input required value={crCategory} onChange={(e) => setCrCategory(e.target.value)} placeholder="หมวดหมู่" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <input required value={crTitle} onChange={(e) => setCrTitle(e.target.value)} placeholder="หัวข้อเกณฑ์การให้คะแนน" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <input type="number" min={1} max={100} value={crMax} onChange={(e) => setCrMax(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            <button type="submit" className="w-full py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">เพิ่มเกณฑ์</button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 divide-y divide-[#E6EAF2]">
            {evalCriteria.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#7A869A]">ยังไม่มีเกณฑ์การประเมินในระบบ</p>
            ) : (
              evalCriteria.map((c) => (
                <div key={c.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-[#172033]">{c.title}</p>
                    <p className="text-xs text-[#5B677D]">
                      {c.evaluatorRole === 'mentor' ? 'พี่เลี้ยง' : 'ครูนิเทศ'} · {c.category} · {c.maxScore} คะแนน
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => adminToggleCriterion(c.id)}
                    className={`text-xs font-semibold cursor-pointer ${c.isActive ? 'text-[#059669]' : 'text-[#94A3B8]'}`}
                  >
                    {c.isActive ? 'เปิดใช้' : 'ปิดไว้'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* STUDY GROUPS & ACADEMIC YEARS */}
      {activeTab === 'groups' && (hasAdminPerm('manage_students') || hasAdminPerm('manage_rounds')) && (
        <div className="grid lg:grid-cols-2 gap-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await adminAddStudyGroup({
                department: sgDept,
                level: sgLevel,
                roomCode: sgRoom.trim(),
                year: sgYear.trim(),
              });
              setSgRoom('');
            }}
            className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3"
          >
            <h2 className="text-base font-semibold text-[#172033]">เพิ่มกลุ่มเรียน / ปีการศึกษา</h2>
            <select value={sgDept} onChange={(e) => setSgDept(e.target.value as DepartmentName)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <select value={sgLevel} onChange={(e) => setSgLevel(e.target.value as StudyLevel)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                {STUDY_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <input value={sgYear} onChange={(e) => setSgYear(e.target.value)} placeholder="ปีการศึกษา พ.ศ." className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
            <input required value={sgRoom} onChange={(e) => setSgRoom(e.target.value)} placeholder="รหัสห้อง/กลุ่มเรียน เช่น บช.2/1" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <button type="submit" className="w-full py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">
              เพิ่มกลุ่มเรียน
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 divide-y divide-[#E6EAF2]">
            {studyGroups.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#7A869A]">ยังไม่มีข้อมูลกลุ่มเรียนในระบบ</p>
            ) : (
              studyGroups.map((g) => (
                <div key={g.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#172033]">{g.roomCode} · {g.level}</p>
                    <p className="text-xs text-[#5B677D]">{g.department}</p>
                  </div>
                  {g.year ? <span className="text-xs font-mono text-[#1D4ED8] tabular-nums">ปีการศึกษา {g.year}</span> : null}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* CENTRAL SETTINGS */}
      {activeTab === 'settings' && hasAdminPerm('manage_settings') && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await adminSaveSettings({
              maxUploadMb: settingMaxUploadMb,
              maxRetroactiveDays: settingRetroDays,
              defaultGeofenceRadiusM: settingGeoRadius,
              defaultRequiredHours: settingDefaultHours,
            });
          }}
          className="bg-white rounded-xl border border-[#E6EAF2] p-6 max-w-2xl space-y-4"
        >
          <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
            <Settings size={18} className="text-[#2563EB]" /> ตั้งค่ากลางระบบ Smart Internship
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ขนาดไฟล์อัปโหลดสูงสุด (MB)</label>
              <input type="number" min={1} max={5} value={settingMaxUploadMb} onChange={(e) => setSettingMaxUploadMb(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
              <p className="text-[11px] text-[#7A869A] mt-0.5">นโยบายความปลอดภัย Private Bucket จำกัดไม่เกิน 5 MB</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ขอแก้เวลาย้อนหลังได้สูงสุด (วัน)</label>
              <input type="number" min={1} max={3} value={settingRetroDays} onChange={(e) => setSettingRetroDays(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">รัศมี GPS มาตรฐาน (เมตร)</label>
              <input type="number" min={50} max={2000} value={settingGeoRadius} onChange={(e) => setSettingGeoRadius(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">ชั่วโมงฝึกงานเกณฑ์มาตรฐาน (ชม.)</label>
              <input type="number" min={100} max={1000} value={settingDefaultHours} onChange={(e) => setSettingDefaultHours(Number(e.target.value))} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] tabular-nums" />
            </div>
          </div>
          <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer">
            บันทึกการตั้งค่ากลาง
          </button>
        </form>
      )}

      {/* AUDIT LOG */}
      {activeTab === 'audit' && hasAdminPerm('manage_admins') && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
          <div className="divide-y divide-[#E6EAF2]">
            {auditLogs.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#7A869A]">ยังไม่มีประวัติ Audit Log ในระบบ</p>
            ) : (
              auditLogs.map((a) => (
                <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-[#172033]">{a.summary}</p>
                    <p className="text-xs text-[#7A869A] font-mono">
                      {a.tableName} · {a.action} · โดย {a.actorName}
                    </p>
                  </div>
                  <span className="text-xs text-[#5B677D] whitespace-nowrap">{formatThaiDate(a.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  History,
  Pencil,
  Search,
  Shield,
  ShieldAlert,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ACCOUNT_STATUS_LABELS, ROLE_SHORT_LABELS } from '../../data/constants';
import {
  ADMIN_PERMISSION_DEFS,
  ADMIN_PERMISSION_LABEL_MAP,
  formatBangkokDateTime,
} from '../../lib/tickets';
import { Modal, StatusText, UserAvatar, VerifiedBadge } from '../ui/Common';
import type { AdminPermissionKey, Profile } from '../../types';

export function AdminManagementTab() {
  const {
    currentUser,
    profiles,
    ticketsReady,
    myAdminPermissions,
    adminPermissionsList,
    adminRoleHistory,
    getProfileById,
    grantAdminPermissions,
    revokeAdminPermissions,
    toast,
  } = useApp();

  const isCallerSuperAdmin = Boolean(currentUser?.isSuperAdmin);
  const callerCanGrantKey = (key: AdminPermissionKey) =>
    isCallerSuperAdmin || myAdminPermissions.includes(key);

  // Add/Edit Admin Modal
  const [appointOpen, setAppointOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<Profile | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<Profile | null>(null);
  const [selectedPerms, setSelectedPerms] = useState<AdminPermissionKey[]>([]);
  const [appointNote, setAppointNote] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Revoke Modal
  const [revokeTarget, setRevokeTarget] = useState<Profile | null>(null);
  const [revokeNote, setRevokeNote] = useState('');
  const [isRevoking, setIsRevoking] = useState(false);

  const activeAdminRows = useMemo(() => {
    const byUserId = new Map(adminPermissionsList.map((ap) => [ap.userId, ap]));
    const rows: Array<{
      profile: Profile;
      level: 'super_admin' | 'admin';
      permissions: AdminPermissionKey[];
      grantedBy?: string;
      grantedAt?: string;
      note?: string;
    }> = [];

    for (const p of profiles) {
      if (p.isSuperAdmin) {
        rows.push({
          profile: p,
          level: 'super_admin',
          permissions: ADMIN_PERMISSION_DEFS.map((d) => d.key),
          grantedAt: p.createdAt,
        });
        continue;
      }
      const ap = byUserId.get(p.id);
      if (ap && ap.isActive) {
        rows.push({
          profile: p,
          level: 'admin',
          permissions: ap.permissions,
          grantedBy: ap.grantedBy,
          grantedAt: ap.grantedAt,
          note: ap.note,
        });
      } else if (!ap && p.role === 'admin' && p.accountStatus === 'approved' && p.emailVerified) {
        // Legacy verified role='admin' before explicit permission row
        rows.push({
          profile: p,
          level: 'admin',
          permissions: ADMIN_PERMISSION_DEFS.map((d) => d.key),
          grantedAt: p.createdAt,
        });
      }
    }

    return rows.sort((a, b) => {
      if (a.level !== b.level) return a.level === 'super_admin' ? -1 : 1;
      return a.profile.fullName.localeCompare(b.profile.fullName, 'th');
    });
  }, [adminPermissionsList, profiles]);

  const candidateUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return profiles
      .filter((p) => {
        if (p.isSuperAdmin || p.id === currentUser?.id) return false;
        if (!q) return true;
        return `${p.fullName} ${p.email} ${p.studentCode ?? ''} ${p.employeeCode ?? ''}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 12);
  }, [currentUser?.id, profiles, userSearch]);

  if (!currentUser) return null;

  const togglePerm = (key: AdminPermissionKey) => {
    if (!callerCanGrantKey(key)) return;
    setSelectedPerms((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const openAppointModal = () => {
    setEditingUser(null);
    setSelectedTarget(null);
    setUserSearch('');
    setSelectedPerms([]);
    setAppointNote('');
    setAppointOpen(true);
  };

  const openEditModal = (profile: Profile, currentPerms: AdminPermissionKey[]) => {
    setEditingUser(profile);
    setSelectedTarget(profile);
    setSelectedPerms(currentPerms);
    setAppointNote('');
    setAppointOpen(true);
  };

  const isEligibleTarget = (p: Profile) => {
    if (p.isSuperAdmin) return { ok: false, reason: 'เป็น Super Admin อยู่แล้ว' };
    if (!p.emailVerified) return { ok: false, reason: 'ยังไม่ได้ยืนยันอีเมล' };
    if (p.accountStatus === 'suspended') return { ok: false, reason: 'บัญชีถูกระงับ' };
    return { ok: true, reason: '' };
  };

  const handleOpenConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTarget) {
      toast('error', 'กรุณาเลือกผู้ใช้งานที่ต้องการแต่งตั้ง');
      return;
    }
    const elig = isEligibleTarget(selectedTarget);
    if (!elig.ok) {
      toast('error', 'ไม่สามารถแต่งตั้งบัญชีนี้ได้', elig.reason);
      return;
    }
    if (selectedPerms.length === 0) {
      toast('error', 'กรุณาเลือกสิทธิ์อย่างน้อย 1 รายการ');
      return;
    }
    setConfirmSaveOpen(true);
  };

  const handleConfirmGrant = async () => {
    if (!selectedTarget || isSaving) return;
    setIsSaving(true);
    try {
      const res = await grantAdminPermissions(selectedTarget.id, selectedPerms, appointNote);
      if (res.ok) {
        setConfirmSaveOpen(false);
        setAppointOpen(false);
        setEditingUser(null);
        setSelectedTarget(null);
        setSelectedPerms([]);
        setAppointNote('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget || isRevoking) return;
    setIsRevoking(true);
    try {
      const res = await revokeAdminPermissions(revokeTarget.id, revokeNote);
      if (res.ok) {
        setRevokeTarget(null);
        setRevokeNote('');
      }
    } finally {
      setIsRevoking(false);
    }
  };

  return (
    <div className="space-y-6">
      {ticketsReady === false && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-[#D97706] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E] space-y-1">
            <p className="font-semibold">ยังไม่ได้ติดตั้งตารางสิทธิ์ผู้ดูแลระบบใน Supabase</p>
            <p>
              กรุณารันไฟล์ <span className="font-mono font-semibold">supabase/migrations/0008_tickets_and_admin_permissions.sql</span> ใน Supabase SQL Editor เพื่อเปิดใช้งานระบบแต่งตั้งและจัดการสิทธิ์ผู้ดูแลระบบ 2 ระดับ
            </p>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[#172033] flex items-center gap-2">
            <Shield size={18} className="text-[#2563EB]" /> รายชื่อผู้ดูแลระบบ (2 ระดับ)
          </h2>
          <p className="text-xs text-[#5B677D]">
            การแต่งตั้งหรือถอดถอนสิทธิ์ Admin จะไม่ลบบัญชีผู้ใช้ ไม่เปลี่ยนบทบาทเดิม และรักษาประวัติการฝึกงานไว้ครบถ้วน
          </p>
        </div>
        <button
          type="button"
          onClick={openAppointModal}
          disabled={ticketsReady === false}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <UserPlus size={15} /> แต่งตั้งผู้ดูแลระบบใหม่
        </button>
      </div>

      {/* Admins List */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
              <tr>
                <th className="py-3 px-4 font-semibold">ผู้ดูแลระบบ</th>
                <th className="py-3 px-4 font-semibold">ระดับสิทธิ์</th>
                <th className="py-3 px-4 font-semibold">สิทธิ์ที่ได้รับ</th>
                <th className="py-3 px-4 font-semibold">สถานะบัญชี</th>
                <th className="py-3 px-4 font-semibold">วันที่แต่งตั้ง / โดย</th>
                <th className="py-3 px-4 font-semibold text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EAF2]">
              {activeAdminRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-[#7A869A]">
                    ยังไม่มีผู้ดูแลระบบในรายการ
                  </td>
                </tr>
              ) : (
                activeAdminRows.map(({ profile, level, permissions, grantedBy, grantedAt }) => {
                  const granter = grantedBy ? getProfileById(grantedBy) : undefined;
                  const canModify =
                    level !== 'super_admin' && profile.id !== currentUser.id && ticketsReady !== false;
                  return (
                    <tr key={profile.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar
                            src={profile.avatarUrl}
                            name={profile.fullName || profile.email}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="font-semibold text-[#172033] text-xs sm:text-sm truncate">
                                {profile.fullName || profile.email}
                              </span>
                              <VerifiedBadge verified={profile.isVerified} size={13} />
                            </div>
                            <p className="text-[11px] text-[#7A869A] truncate">{profile.email}</p>
                            <p className="text-[10px] text-[#94A3B8]">
                              บทบาทเดิม: {ROLE_SHORT_LABELS[profile.role]}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {level === 'super_admin' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FDF2F8] text-[#BE185D] border border-[#FBCFE8]">
                            <ShieldAlert size={12} /> Super Admin
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                            <Shield size={12} /> Admin
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 max-w-[300px]">
                        {level === 'super_admin' ? (
                          <span className="text-xs font-medium text-[#BE185D]">สิทธิ์ทั้งหมดในระบบ</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {permissions.map((perm) => (
                              <span
                                key={perm}
                                className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[#334155] text-[10px] font-medium"
                              >
                                {ADMIN_PERMISSION_LABEL_MAP[perm] ?? perm}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusText
                          tone={profile.accountStatus === 'approved' ? 'green' : profile.accountStatus === 'suspended' ? 'red' : 'amber'}
                          label={ACCOUNT_STATUS_LABELS[profile.accountStatus]}
                        />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#5B677D] whitespace-nowrap">
                        <p>{formatBangkokDateTime(grantedAt)}</p>
                        <p className="text-[11px] text-[#94A3B8]">
                          {level === 'super_admin' ? 'ผู้ดูแลระบบหลัก' : granter ? `โดย ${granter.fullName}` : '—'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {canModify ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(profile, permissions)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
                            >
                              <Pencil size={12} /> แก้ไขสิทธิ์
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeTarget(profile);
                                setRevokeNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                            >
                              <UserMinus size={12} /> ถอดถอน
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">
                            {level === 'super_admin' ? 'ป้องกันการแก้ไข' : 'บัญชีของคุณ'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Role History */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E6EAF2]">
          <h3 className="text-sm font-semibold text-[#172033] flex items-center gap-2">
            <History size={16} className="text-[#DB2777]" /> ประวัติการแต่งตั้ง / ปรับสิทธิ์ / ถอดถอนผู้ดูแลระบบ
          </h3>
        </div>
        <div className="divide-y divide-[#E6EAF2]">
          {adminRoleHistory.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#7A869A]">ยังไม่มีประวัติการเปลี่ยนแปลงสิทธิ์ผู้ดูแลระบบ</p>
          ) : (
            adminRoleHistory.map((h) => {
              const target = getProfileById(h.targetUserId);
              const actor = h.actorId ? getProfileById(h.actorId) : undefined;
              const actionLabel =
                h.action === 'granted' ? 'แต่งตั้งเป็นผู้ดูแลระบบ' : h.action === 'updated' ? 'ปรับปรุงสิทธิ์' : 'ถอดถอนสิทธิ์';
              return (
                <div key={h.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <p className="text-xs sm:text-sm font-medium text-[#172033]">
                      <span className="font-semibold">{actionLabel}</span> ·{' '}
                      {target?.fullName || target?.email || 'ผู้ใช้งาน'}
                    </p>
                    {h.newPermissions.length > 0 && (
                      <p className="text-[11px] text-[#5B677D]">
                        สิทธิ์ใหม่: {h.newPermissions.map((k) => ADMIN_PERMISSION_LABEL_MAP[k] ?? k).join(', ')}
                      </p>
                    )}
                    {h.note && <p className="text-[11px] text-[#7A869A]">หมายเหตุ: {h.note}</p>}
                  </div>
                  <div className="text-[11px] text-[#7A869A] sm:text-right whitespace-nowrap">
                    <p>{formatBangkokDateTime(h.createdAt)}</p>
                    <p>โดย {actor?.fullName || 'ระบบ'}</p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Appoint / Edit Permissions Modal */}
      <Modal
        open={appointOpen}
        title={editingUser ? `แก้ไขสิทธิ์ผู้ดูแลระบบ: ${editingUser.fullName || editingUser.email}` : 'แต่งตั้งผู้ดูแลระบบใหม่'}
        onClose={() => !isSaving && setAppointOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleOpenConfirmSave} className="space-y-5">
          {!editingUser && (
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-[#172033]">
                1. ค้นหาและเลือกผู้ใช้งานที่มีอยู่แล้วในระบบ
              </label>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="ค้นหาจากชื่อ-นามสกุล อีเมล รหัสนักศึกษา หรือรหัสบุคลากร..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div className="max-h-56 overflow-y-auto border border-[#E6EAF2] rounded-lg divide-y divide-[#E6EAF2]">
                {candidateUsers.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[#7A869A]">ไม่พบบัญชีที่ตรงกับการค้นหา</p>
                ) : (
                  candidateUsers.map((p) => {
                    const elig = isEligibleTarget(p);
                    const picked = selectedTarget?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!elig.ok}
                        onClick={() => {
                          setSelectedTarget(p);
                          const existing = adminPermissionsList.find((x) => x.userId === p.id && x.isActive);
                          setSelectedPerms(existing ? existing.permissions : []);
                        }}
                        className={`w-full text-left p-3 flex items-center justify-between gap-3 transition-colors ${
                          picked
                            ? 'bg-[#EFF6FF]'
                            : elig.ok
                            ? 'hover:bg-[#F8FAFC] cursor-pointer'
                            : 'bg-[#F8FAFC]/70 opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar src={p.avatarUrl} name={p.fullName || p.email} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#172033] truncate">
                              {p.fullName || p.email}
                            </p>
                            <p className="text-[11px] text-[#7A869A] truncate">
                              {p.email} · {ROLE_SHORT_LABELS[p.role]}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {elig.ok ? (
                            <StatusText tone="green" label="ยืนยันอีเมลแล้ว" />
                          ) : (
                            <StatusText tone="red" label={elig.reason} />
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {selectedTarget && (
            <div className="p-3 rounded-lg bg-[#EFF6FF]/70 border border-[#BFDBFE] text-xs text-[#1E3A8A]">
              เลือกบัญชี: <strong>{selectedTarget.fullName || selectedTarget.email}</strong> ({selectedTarget.email}) — บทบาทเดิม &ldquo;{ROLE_SHORT_LABELS[selectedTarget.role]}&rdquo; และประวัติการฝึกงานจะยังอยู่ครบถ้วน
            </div>
          )}

          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-[#172033]">
              {editingUser ? 'เลือกสิทธิ์ผู้ดูแลระบบ' : '2. เลือกสิทธิ์ที่ต้องการมอบหมาย'}
            </label>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {ADMIN_PERMISSION_DEFS.map((def) => {
                const allowed = callerCanGrantKey(def.key);
                const checked = selectedPerms.includes(def.key);
                return (
                  <label
                    key={def.key}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border transition-colors ${
                      checked
                        ? 'bg-[#EFF6FF]/60 border-[#93C5FD]'
                        : 'bg-white border-[#E6EAF2]'
                    } ${allowed ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!allowed}
                      onChange={() => togglePerm(def.key)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#172033]">{def.label}</p>
                      <p className="text-[11px] text-[#5B677D]">{def.description}</p>
                      {!allowed && (
                        <p className="text-[10px] text-[#DC2626] mt-0.5">คุณไม่มีสิทธิ์มอบสิทธิ์นี้</p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">หมายเหตุ (ไม่บังคับ)</label>
            <input
              value={appointNote}
              onChange={(e) => setAppointNote(e.target.value)}
              placeholder="เช่น แต่งตั้งให้ดูแลเรื่องร้องเรียนประจำภาคเรียนที่ 1"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              onClick={() => setAppointOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={!selectedTarget || selectedPerms.length === 0}
              className="px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
            >
              ตรวจสอบและยืนยัน
            </button>
          </div>
        </form>
      </Modal>

      {/* Summary Confirmation Modal before RPC Save */}
      <Modal
        open={confirmSaveOpen}
        title="ยืนยันการมอบสิทธิ์ผู้ดูแลระบบ"
        onClose={() => !isSaving && setConfirmSaveOpen(false)}
        maxWidth="max-w-md"
      >
        {selectedTarget && (
          <div className="space-y-4">
            <div className="text-xs text-[#334155] space-y-2">
              <p>
                <strong>ผู้ได้รับแต่งตั้ง:</strong> {selectedTarget.fullName || selectedTarget.email}
              </p>
              <p>
                <strong>อีเมล:</strong> {selectedTarget.email}
              </p>
              <div>
                <strong>สิทธิ์ที่ได้รับ ({selectedPerms.length} รายการ):</strong>
                <ul className="list-disc list-inside mt-1 space-y-0.5 text-[#1D4ED8]">
                  {selectedPerms.map((k) => (
                    <li key={k}>{ADMIN_PERMISSION_LABEL_MAP[k] ?? k}</li>
                  ))}
                </ul>
              </div>
              {appointNote.trim() && (
                <p>
                  <strong>หมายเหตุ:</strong> {appointNote.trim()}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setConfirmSaveOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
              >
                ย้อนกลับแก้ไข
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleConfirmGrant}
                className="px-5 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {isSaving ? 'กำลังบันทึก...' : 'ยืนยันบันทึกสิทธิ์'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Revoke Admin Confirmation Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        title="ยืนยันการถอดถอนสิทธิ์ผู้ดูแลระบบ"
        onClose={() => !isRevoking && setRevokeTarget(null)}
        maxWidth="max-w-md"
      >
        {revokeTarget && (
          <div className="space-y-4">
            <p className="text-sm text-[#334155]">
              คุณต้องการถอดถอนสิทธิ์ผู้ดูแลระบบของ{' '}
              <strong>{revokeTarget.fullName || revokeTarget.email}</strong> ใช่หรือไม่?
            </p>
            <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
              การถอดถอนจะลบเฉพาะสิทธิ์ผู้ดูแลระบบเท่านั้น บัญชีผู้ใช้งาน บทบาทเดิม ({ROLE_SHORT_LABELS[revokeTarget.role]}) และประวัติการฝึกงานจะยังคงอยู่ตามปกติ
            </div>
            <input
              value={revokeNote}
              onChange={(e) => setRevokeNote(e.target.value)}
              placeholder="เหตุผลในการถอดถอน (ไม่บังคับ)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isRevoking}
                onClick={() => setRevokeTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isRevoking}
                onClick={handleConfirmRevoke}
                className="px-5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {isRevoking ? 'กำลังถอดถอน...' : 'ยืนยันถอดถอนสิทธิ์'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

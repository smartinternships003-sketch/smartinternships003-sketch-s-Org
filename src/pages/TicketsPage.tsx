import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronRight,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Ticket as TicketIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ROLE_SHORT_LABELS } from '../data/constants';
import {
  TICKET_CATEGORIES,
  TICKET_STATUS_META,
  TICKET_STATUS_ORDER,
  formatBangkokDateTime,
} from '../lib/tickets';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import { MultiImagePicker } from '../components/tickets/MultiImagePicker';
import { TicketStatusBadge } from '../components/tickets/TicketStatusBadge';
import type { ConfidentialReport, TicketCategory, TicketStatus } from '../types';

export function TicketsPage() {
  const {
    currentUser,
    tickets,
    ticketsReady,
    ticketsError,
    confidentialReports,
    hasAdminPerm,
    getProfileById,
    refreshAllData,
    createTicket,
    submitConfidentialReport,
    adminRespondReport,
    toast,
  } = useApp();
  const navigate = useNavigate();

  const isTicketAdmin = hasAdminPerm('manage_tickets');

  const [createOpen, setCreateOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<TicketCategory>(TICKET_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeReport, setActiveReport] = useState<ConfidentialReport | null>(null);
  const [replyStatus, setReplyStatus] = useState<ConfidentialReport['status']>('reviewing');
  const [replyText, setReplyText] = useState('');
  const [isReplyingReport, setIsReplyingReport] = useState(false);

  const [confOpen, setConfOpen] = useState(false);
  const [confMode, setConfMode] = useState<'normal' | 'confidential' | 'anonymous'>('confidential');
  const [confCategory, setConfCategory] = useState<string>(TICKET_CATEGORIES[6]);
  const [confSubject, setConfSubject] = useState('');
  const [confDetails, setConfDetails] = useState('');
  const [confError, setConfError] = useState<string | null>(null);
  const [isSubmittingConf, setIsSubmittingConf] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TicketStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TicketCategory>('all');
  const [scopeOverride, setScopeOverride] = useState<'mine' | 'all' | null>(null);

  const effectiveScope: 'mine' | 'all' = scopeOverride ?? (isTicketAdmin ? 'all' : 'mine');

  useEffect(() => {
    refreshAllData();
  }, [refreshAllData]);

  const handleManualRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await refreshAllData();
    } finally {
      setIsRefreshing(false);
    }
  };

  const filteredTickets = useMemo(() => {
    if (!currentUser) return [];
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (!isTicketAdmin || effectiveScope === 'mine') {
        if (t.reporterId !== currentUser.id) return false;
      }
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (q) {
        const reporterName = getProfileById(t.reporterId)?.fullName ?? '';
        const haystack = `${t.ticketNumber} ${t.subject} ${t.category} ${t.description} ${reporterName}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, currentUser, effectiveScope, getProfileById, isTicketAdmin, search, statusFilter, tickets]);

  const visibleConfidentialReports = useMemo(() => {
    if (!currentUser) return [];
    const q = search.trim().toLowerCase();
    return confidentialReports.filter((r) => {
      if (!isTicketAdmin || effectiveScope === 'mine') {
        if (r.reporterId !== currentUser.id) return false;
      }
      if (!q) return true;
      return `${r.subject} ${r.category} ${r.details} ${r.reporterName}`.toLowerCase().includes(q);
    });
  }, [confidentialReports, currentUser, effectiveScope, isTicketAdmin, search]);

  const myStats = useMemo(() => {
    if (!currentUser) return { total: 0, active: 0, waiting: 0, resolved: 0 };
    const base = tickets.filter((t) =>
      isTicketAdmin && effectiveScope === 'all' ? true : t.reporterId === currentUser.id
    );
    return {
      total: base.length,
      active: base.filter((t) => ['pending', 'acknowledged', 'in_progress', 'reopened'].includes(t.status)).length,
      waiting: base.filter((t) => t.status === 'waiting_for_user').length,
      resolved: base.filter((t) => t.status === 'resolved' || t.status === 'closed').length,
    };
  }, [currentUser, effectiveScope, isTicketAdmin, tickets]);

  if (!currentUser) return null;

  const resetForm = () => {
    setSubject('');
    setCategory(TICKET_CATEGORIES[0]);
    setDescription('');
    setFiles([]);
    setFormError(null);
    setUploadStatus(null);
  };

  const handleCloseModal = () => {
    if (isSubmitting) return;
    resetForm();
    setCreateOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    if (!subject.trim()) {
      setFormError('กรุณาระบุหัวข้อเรื่องร้องเรียน');
      return;
    }
    if (!description.trim()) {
      setFormError('กรุณาระบุรายละเอียดของปัญหา');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createTicket({
        subject,
        category,
        description,
        files,
        onUploadProgress: (current, total, fileName) => {
          setUploadStatus(`กำลังอัปโหลดรูปที่ ${current}/${total}: ${fileName}`);
        },
      });
      setUploadStatus(null);
      if (!res.ok) {
        setFormError(res.error || 'ส่งเรื่องไม่สำเร็จ');
        return;
      }
      resetForm();
      setCreateOpen(false);
      if (res.ticketId) {
        navigate(`/tickets/${res.ticketId}`);
      }
    } finally {
      setIsSubmitting(false);
      setUploadStatus(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="ร้องเรียนและแจ้งปัญหา"
        subtitle="ส่งเรื่องร้องเรียนหรือแจ้งปัญหาการใช้งานระบบ แนบรูปภาพหลักฐาน และติดตามการตอบกลับกับผู้ดูแลระบบได้แบบเรียลไทม์"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer whitespace-nowrap"
            >
              <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} /> รีเฟรช
            </button>
            <button
              type="button"
              onClick={() => {
                setConfError(null);
                setConfOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] text-[#9D174D] text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock size={15} /> ส่งเรื่องลับ / ไม่ระบุตัวตน
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus size={16} /> ส่งเรื่องร้องเรียน / แจ้งปัญหา
            </button>
          </div>
        }
      />

      {(ticketsReady === false || ticketsError) && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-[#D97706] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E] space-y-1">
            <p className="font-semibold">
              {ticketsReady === false
                ? 'ยังไม่ได้ติดตั้งตารางระบบร้องเรียนใน Supabase'
                : 'เกิดข้อผิดพลาดในการโหลดรายการเรื่องร้องเรียน'}
            </p>
            <p>{ticketsError}</p>
            {ticketsReady === false && (
              <p>
                กรุณารันไฟล์ <span className="font-mono font-semibold">supabase/migrations/0008_tickets_and_admin_permissions.sql</span> และ{' '}
                <span className="font-mono font-semibold">0009_sync_email_verified_and_report_alerts.sql</span> ใน Supabase SQL Editor
              </p>
            )}
          </div>
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
          <p className="text-xs text-[#5B677D]">ทั้งหมด</p>
          <p className="text-2xl font-bold text-[#172033] mt-1 tabular-nums">{myStats.total}</p>
        </div>
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
          <p className="text-xs text-[#5B677D]">กำลังดำเนินการ / รอรับเรื่อง</p>
          <p className="text-2xl font-bold text-[#2563EB] mt-1 tabular-nums">{myStats.active}</p>
        </div>
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
          <p className="text-xs text-[#5B677D]">รอข้อมูลเพิ่มเติม</p>
          <p className="text-2xl font-bold text-[#DB2777] mt-1 tabular-nums">{myStats.waiting}</p>
        </div>
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-4">
          <p className="text-xs text-[#5B677D]">แก้ไขแล้ว / ปิดเรื่อง</p>
          <p className="text-2xl font-bold text-[#059669] mt-1 tabular-nums">{myStats.resolved}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาเลขที่เรื่อง หัวข้อ รายละเอียด หรือชื่อผู้แจ้ง..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | TicketCategory)}
            className="px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
          >
            <option value="all">ทุกประเภทเรื่อง</option>
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TicketStatus)}
            className="px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
          >
            <option value="all">ทุกสถานะ</option>
            {TICKET_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {TICKET_STATUS_META[s].label}
              </option>
            ))}
          </select>
        </div>

        {isTicketAdmin && (
          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setScopeOverride('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                effectiveScope === 'all' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              เรื่องทั้งหมด (สิทธิ์แอดมิน)
            </button>
            <button
              type="button"
              onClick={() => setScopeOverride('mine')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                effectiveScope === 'mine' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              เรื่องที่ฉันส่ง
            </button>
          </div>
        )}
      </div>

      {/* Ticket List */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        {filteredTickets.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#DBEAFE] to-[#FCE7F3] flex items-center justify-center text-[#1D4ED8]">
              <TicketIcon size={22} />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#172033]">ยังไม่มีเรื่องร้องเรียนที่ตรงกับเงื่อนไข</p>
              <p className="text-xs text-[#7A869A] mt-1">
                กดปุ่ม &ldquo;ส่งเรื่องร้องเรียน / แจ้งปัญหา&rdquo; ด้านบนเมื่อพบปัญหาการใช้งานหรือมีข้อเสนอแนะ
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E6EAF2]">
            {filteredTickets.map((t) => {
              const reporter = getProfileById(t.reporterId);
              const assigned = t.assignedAdminId ? getProfileById(t.assignedAdminId) : undefined;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => navigate(`/tickets/${t.id}`)}
                  className="w-full text-left p-4 sm:p-5 hover:bg-gradient-to-r hover:from-[#EFF6FF]/60 hover:to-[#FDF2F8]/60 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] px-2 py-0.5 rounded">
                        {t.ticketNumber}
                      </span>
                      <TicketStatusBadge status={t.status} />
                      <span className="text-xs text-[#5B677D]">{t.category}</span>
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-[#172033] truncate">
                      {t.subject}
                    </h3>
                    <p className="text-xs text-[#5B677D] line-clamp-1">{t.description}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#7A869A]">
                      <span>
                        ผู้แจ้ง: {reporter?.fullName || 'ผู้ใช้งาน'} ({ROLE_SHORT_LABELS[t.reporterRole]})
                      </span>
                      <span>อัปเดต: {formatBangkokDateTime(t.updatedAt)}</span>
                      {assigned && <span>ผู้รับผิดชอบ: {assigned.fullName}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] shrink-0">
                    <MessageSquareText size={15} />
                    <span>ดูรายละเอียด & ตอบกลับ</span>
                    <ChevronRight size={15} />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Ticket Modal */}
      <Modal
        open={createOpen}
        title="ส่งเรื่องร้องเรียน / แจ้งปัญหา"
        onClose={handleCloseModal}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              หัวข้อเรื่องร้องเรียน <span className="text-[#DC2626]">*</span>
            </label>
            <input
              required
              maxLength={200}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="เช่น ไม่สามารถกดลงเวลาเข้าฝึกงานได้"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              ประเภทเรื่องร้องเรียน <span className="text-[#DC2626]">*</span>
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            >
              {TICKET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              รายละเอียดของปัญหา <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              required
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="อธิบายรายละเอียดเหตุการณ์ วันเวลา ข้อความแจ้งเตือน หรือขั้นตอนที่ทำให้เกิดปัญหา..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>

          <MultiImagePicker
            files={files}
            onChange={setFiles}
            onError={(msg) => toast('error', 'แนบรูปภาพไม่สำเร็จ', msg)}
            disabled={isSubmitting}
            uploadStatus={uploadStatus}
          />

          <div className="p-3 rounded-lg bg-[#EFF6FF]/70 border border-[#BFDBFE] text-[11px] text-[#1E40AF]">
            รูปภาพหลักฐานจะถูกจัดเก็บในพื้นที่จัดเก็บส่วนตัว (Private Storage) เข้าถึงได้เฉพาะคุณและผู้ดูแลระบบที่มีสิทธิ์เท่านั้น
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleCloseModal}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#172033] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isSubmitting || ticketsReady === false}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Send size={14} />
              {isSubmitting ? 'กำลังส่งเรื่อง...' : 'ส่งเรื่อง'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Legacy Confidential Reports */}
      {visibleConfidentialReports.length > 0 && (
        <div className="bg-white rounded-xl border border-[#FBCFE8] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#FBCFE8] bg-[#FDF2F8]/60">
            <h3 className="text-sm font-semibold text-[#9D174D] flex items-center gap-2">
              <ShieldAlert size={16} /> เรื่องร้องเรียนแบบลับ / ไม่ระบุตัวตน ({visibleConfidentialReports.length})
            </h3>
            <p className="text-[11px] text-[#9D174D]/80 mt-0.5">
              รวมเรื่องร้องเรียนแบบลับ แบบไม่ระบุตัวตน และรายการเดิม สามารถกดเปิดอ่าน{isTicketAdmin ? 'และบันทึกการตอบกลับได้' : 'รายละเอียดและดูคำตอบกลับได้'}
            </p>
          </div>
          <div className="divide-y divide-[#E6EAF2]">
            {visibleConfidentialReports.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setActiveReport(r);
                  setReplyStatus(r.status === 'open' ? 'reviewing' : r.status);
                  setReplyText(r.adminResponse ?? '');
                }}
                className="w-full text-left p-4 hover:bg-[#FDF2F8]/40 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#172033]">{r.subject}</span>
                    <StatusText
                      tone={r.status === 'resolved' ? 'green' : r.status === 'reviewing' ? 'amber' : r.status === 'closed' ? 'gray' : 'pink'}
                      label={r.status === 'resolved' ? 'แก้ไขแล้ว' : r.status === 'reviewing' ? 'กำลังตรวจสอบ' : r.status === 'closed' ? 'ปิดเรื่อง' : 'เปิดเรื่อง'}
                    />
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#FDF2F8] text-[#9D174D]">
                      {r.isAnonymous || r.complaintType === 'anonymous'
                        ? 'ไม่ระบุตัวตน'
                        : r.complaintType === 'normal'
                        ? 'ปกติ'
                        : 'แบบลับ'}
                    </span>
                  </div>
                  <p className="text-xs text-[#5B677D]">
                    {r.category} · {r.isAnonymous || r.complaintType === 'anonymous' ? 'ไม่เปิดเผยตัวตน' : r.reporterName} · {formatBangkokDateTime(r.createdAt)}
                  </p>
                  <p className="text-xs text-[#334155] line-clamp-1">{r.details}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DB2777] shrink-0">
                  อ่านรายละเอียด <ChevronRight size={14} />
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Legacy Confidential Report Detail Modal */}
      <Modal
        open={Boolean(activeReport)}
        title={activeReport ? `เรื่องร้องเรียนแบบลับ: ${activeReport.subject}` : ''}
        onClose={() => setActiveReport(null)}
        maxWidth="max-w-lg"
      >
        {activeReport && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!isTicketAdmin || isReplyingReport) return;
              setIsReplyingReport(true);
              try {
                await adminRespondReport(activeReport.id, replyStatus, replyText.trim());
                setActiveReport(null);
              } finally {
                setIsReplyingReport(false);
              }
            }}
            className="space-y-4"
          >
            <div className="text-xs text-[#5B677D] space-y-1">
              <p><strong>ประเภท:</strong> {activeReport.category}</p>
              <p>
                <strong>ระดับความเป็นส่วนตัว:</strong>{' '}
                {activeReport.isAnonymous || activeReport.complaintType === 'anonymous'
                  ? 'ไม่ระบุตัวตน'
                  : activeReport.complaintType === 'normal'
                  ? 'ปกติ'
                  : 'แบบลับ'}
              </p>
              <p>
                <strong>ผู้แจ้ง:</strong>{' '}
                {activeReport.isAnonymous || activeReport.complaintType === 'anonymous'
                  ? 'ไม่เปิดเผยตัวตน'
                  : activeReport.reporterName}
              </p>
              <p><strong>วันที่ส่ง:</strong> {formatBangkokDateTime(activeReport.createdAt)}</p>
            </div>
            <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] text-sm text-[#172033] whitespace-pre-wrap leading-relaxed">
              {activeReport.details}
            </div>
            {isTicketAdmin ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#172033] mb-1">สถานะการดำเนินการ</label>
                  <select
                    value={replyStatus}
                    onChange={(e) => setReplyStatus(e.target.value as ConfidentialReport['status'])}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                  >
                    <option value="open">เปิดเรื่อง</option>
                    <option value="reviewing">กำลังตรวจสอบ</option>
                    <option value="resolved">แก้ไขแล้ว</option>
                    <option value="closed">ปิดเรื่อง</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172033] mb-1">
                    ข้อความตอบกลับ <span className="text-[#DC2626]">*</span>
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="พิมพ์ข้อความตอบกลับผู้แจ้งเรื่อง..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={isReplyingReport}
                    onClick={() => setActiveReport(null)}
                    className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isReplyingReport}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {isReplyingReport ? 'กำลังบันทึก...' : 'บันทึกการตอบกลับ'}
                  </button>
                </div>
              </>
            ) : (
              <>
                {activeReport.adminResponse && (
                  <div className="p-3.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] whitespace-pre-wrap">
                    <p className="font-semibold mb-1">การตอบกลับจากผู้ดูแลระบบ:</p>
                    {activeReport.adminResponse}
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveReport(null)}
                    className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </Modal>

      {/* Confidential / Anonymous Complaint Modal */}
      <Modal
        open={confOpen}
        title="ส่งเรื่องร้องเรียนแบบลับ / ไม่ระบุตัวตน"
        onClose={() => !isSubmittingConf && setConfOpen(false)}
        maxWidth="max-w-xl"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (isSubmittingConf) return;
            setConfError(null);
            if (!confSubject.trim()) {
              setConfError('กรุณาระบุหัวข้อเรื่องร้องเรียน');
              return;
            }
            if (!confDetails.trim()) {
              setConfError('กรุณาระบุรายละเอียดของเรื่องร้องเรียน');
              return;
            }
            setIsSubmittingConf(true);
            try {
              const res = await submitConfidentialReport({
                category: confCategory,
                subject: confSubject.trim(),
                details: confDetails.trim(),
                isAnonymous: confMode === 'anonymous',
                complaintType: confMode,
              });
              if (!res.ok) {
                setConfError(res.error || 'ส่งเรื่องร้องเรียนไม่สำเร็จ');
                return;
              }
              setConfSubject('');
              setConfDetails('');
              setConfCategory(TICKET_CATEGORIES[6]);
              setConfMode('confidential');
              setConfOpen(false);
            } finally {
              setIsSubmittingConf(false);
            }
          }}
          className="space-y-4"
        >
          {confError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {confError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-2">
              รูปแบบความเป็นส่วนตัว <span className="text-[#DC2626]">*</span>
            </label>
            <div className="grid sm:grid-cols-3 gap-2">
              {[
                {
                  key: 'normal' as const,
                  title: 'ปกติ',
                  desc: 'แสดงชื่อผู้แจ้งตามปกติ',
                },
                {
                  key: 'confidential' as const,
                  title: 'แบบลับ',
                  desc: 'เห็นเฉพาะผู้ดูแลที่มีสิทธิ์',
                },
                {
                  key: 'anonymous' as const,
                  title: 'ไม่ระบุตัวตน',
                  desc: 'ไม่บันทึกชื่อและรหัสบัญชี',
                },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setConfMode(opt.key)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    confMode === opt.key
                      ? 'border-[#DB2777] bg-[#FDF2F8] text-[#9D174D]'
                      : 'border-[#E6EAF2] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <p className="text-xs font-semibold">{opt.title}</p>
                  <p className="text-[11px] opacity-80 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              ประเภทเรื่องร้องเรียน <span className="text-[#DC2626]">*</span>
            </label>
            <select
              value={confCategory}
              onChange={(e) => setConfCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            >
              {TICKET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              หัวข้อเรื่องร้องเรียน <span className="text-[#DC2626]">*</span>
            </label>
            <input
              required
              maxLength={200}
              value={confSubject}
              onChange={(e) => setConfSubject(e.target.value)}
              placeholder="ระบุหัวข้อเรื่องโดยย่อ"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              รายละเอียด <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              required
              rows={5}
              value={confDetails}
              onChange={(e) => setConfDetails(e.target.value)}
              placeholder="อธิบายเหตุการณ์หรือข้อมูลที่ต้องการแจ้ง..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
            />
          </div>

          {confMode === 'anonymous' ? (
            <div className="p-3 rounded-lg bg-[#FDF2F8] border border-[#FBCFE8] text-[11px] text-[#9D174D] space-y-1">
              <p className="font-semibold">การคุ้มครองความเป็นส่วนตัวแบบไม่ระบุตัวตน</p>
              <p>
                ระบบจะไม่บันทึกชื่อ อีเมล หรือรหัสผู้ใช้ของคุณลงในรายการเรื่องร้องเรียนและประวัติการใช้งาน (Audit Log) ผู้ดูแลระบบและ Super Admin จะไม่สามารถดูชื่อผู้แจ้งจากหน้าจอ, API หรือฐานข้อมูลได้
              </p>
              <p className="opacity-85">
                หมายเหตุ: เนื่องจากไม่เก็บตัวตนผู้ส่ง เรื่องนี้จึงไม่ปรากฏในรายการติดตามส่วนตัวของคุณ และไม่สามารถแจ้งผลกลับรายบุคคลได้ รวมถึงไม่สามารถรับประกันการปกปิดในระดับบันทึกการเชื่อมต่อของโครงสร้างพื้นฐานเซิร์ฟเวอร์ภายนอก
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-[#EFF6FF]/70 border border-[#BFDBFE] text-[11px] text-[#1E40AF]">
              {confMode === 'confidential'
                ? 'เรื่องร้องเรียนแบบลับจะเข้าถึงได้เฉพาะตัวคุณและผู้ดูแลระบบที่มีสิทธิ์จัดการเรื่องร้องเรียนเท่านั้น'
                : 'เรื่องนี้จะบันทึกชื่อผู้แจ้งเพื่อให้ผู้ดูแลระบบสามารถติดต่อและแจ้งผลการดำเนินการกลับได้'}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isSubmittingConf}
              onClick={() => setConfOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#172033] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isSubmittingConf}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Lock size={14} />
              {isSubmittingConf ? 'กำลังส่งเรื่อง...' : 'ส่งเรื่อง'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

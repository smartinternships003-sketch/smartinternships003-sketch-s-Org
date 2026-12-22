import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  Search,
  Ticket as TicketIcon,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ROLE_SHORT_LABELS } from '../../data/constants';
import {
  TICKET_CATEGORIES,
  TICKET_STATUS_META,
  TICKET_STATUS_ORDER,
  formatBangkokDateTime,
} from '../../lib/tickets';
import { TicketStatusBadge } from '../tickets/TicketStatusBadge';
import type { TicketCategory, TicketStatus } from '../../types';

export function AdminTicketsTab() {
  const {
    tickets,
    ticketsReady,
    getProfileById,
    transitionTicketStatus,
    toast,
  } = useApp();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TicketStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TicketCategory>('all');
  const [sortBy, setSortBy] = useState<'updated_desc' | 'created_desc' | 'created_asc'>('updated_desc');
  const [busyId, setBusyId] = useState<string | null>(null);

  const statusCounts = useMemo(() => {
    const counts: Record<TicketStatus, number> = {
      pending: 0,
      acknowledged: 0,
      in_progress: 0,
      waiting_for_user: 0,
      resolved: 0,
      closed: 0,
      reopened: 0,
    };
    for (const t of tickets) {
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }, [tickets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (q) {
        const reporter = getProfileById(t.reporterId);
        const hay = `${t.ticketNumber} ${t.subject} ${t.category} ${t.description} ${reporter?.fullName ?? ''} ${reporter?.email ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'created_asc') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === 'created_desc') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
    });
  }, [categoryFilter, getProfileById, search, sortBy, statusFilter, tickets]);

  const handleQuickAcknowledge = async (e: React.MouseEvent, ticketId: string, ticketNumber: string) => {
    e.stopPropagation();
    if (busyId) return;
    setBusyId(ticketId);
    try {
      const res = await transitionTicketStatus({
        ticketId,
        newStatus: 'acknowledged',
        note: 'ผู้ดูแลระบบรับเรื่องเรียบร้อยแล้ว',
      });
      if (res.ok) {
        toast('success', `รับเรื่อง ${ticketNumber} แล้ว`);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {ticketsReady === false && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-[#D97706] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E] space-y-1">
            <p className="font-semibold">ยังไม่ได้ติดตั้งตารางระบบเรื่องร้องเรียนใน Supabase</p>
            <p>
              กรุณารันไฟล์ <span className="font-mono font-semibold">supabase/migrations/0008_tickets_and_admin_permissions.sql</span> ใน Supabase SQL Editor ก่อนใช้งานศูนย์รับเรื่องร้องเรียน
            </p>
          </div>
        </div>
      )}

      {/* Status KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {TICKET_STATUS_ORDER.map((status) => {
          const meta = TICKET_STATUS_META[status];
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(active ? 'all' : status)}
              className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                active
                  ? `${meta.bgClass} ${meta.borderClass} ring-2 ring-[#93C5FD]`
                  : 'bg-white border-[#E6EAF2] hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                <span className="text-[11px] font-medium text-[#5B677D] truncate">{meta.label}</span>
              </div>
              <p className={`text-xl font-bold mt-1 tabular-nums ${active ? meta.textClass : 'text-[#172033]'}`}>
                {statusCounts[status]}
              </p>
            </button>
          );
        })}
      </div>

      {/* Filters & Sorting */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-4 flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาเลขที่เรื่อง หัวข้อ ผู้แจ้ง หรืออีเมล..."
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
        <div className="inline-flex items-center gap-1.5">
          <ArrowUpDown size={14} className="text-[#7A869A] shrink-0" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
          >
            <option value="updated_desc">อัปเดตล่าสุดก่อน</option>
            <option value="created_desc">ส่งเรื่องใหม่สุดก่อน</option>
            <option value="created_asc">ส่งเรื่องเก่าสุดก่อน</option>
          </select>
        </div>
      </div>

      {/* Tickets Table */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <TicketIcon size={28} className="mx-auto text-[#CBD5E1]" />
            <p className="text-sm font-medium text-[#5B677D]">ไม่พบเรื่องร้องเรียนที่ตรงกับตัวกรอง</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
                <tr>
                  <th className="py-3 px-4 font-semibold">เลขที่เรื่อง</th>
                  <th className="py-3 px-4 font-semibold">หัวข้อ & ประเภท</th>
                  <th className="py-3 px-4 font-semibold">ผู้แจ้ง</th>
                  <th className="py-3 px-4 font-semibold">ผู้รับผิดชอบ</th>
                  <th className="py-3 px-4 font-semibold">สถานะ</th>
                  <th className="py-3 px-4 font-semibold">อัปเดตล่าสุด</th>
                  <th className="py-3 px-4 font-semibold text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EAF2]">
                {filtered.map((t) => {
                  const reporter = getProfileById(t.reporterId);
                  const assigned = t.assignedAdminId ? getProfileById(t.assignedAdminId) : undefined;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => navigate(`/tickets/${t.id}`)}
                      className="hover:bg-[#EFF6FF]/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#1D4ED8] whitespace-nowrap">
                        {t.ticketNumber}
                      </td>
                      <td className="py-3.5 px-4 max-w-[280px]">
                        <p className="font-semibold text-[#172033] truncate">{t.subject}</p>
                        <p className="text-xs text-[#7A869A] truncate">{t.category}</p>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="text-xs font-medium text-[#172033]">
                          {reporter?.fullName || reporter?.email || 'ผู้ใช้งาน'}
                        </p>
                        <p className="text-[11px] text-[#7A869A]">{ROLE_SHORT_LABELS[t.reporterRole]}</p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#5B677D] whitespace-nowrap">
                        {assigned ? assigned.fullName : 'ยังไม่มอบหมาย'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <TicketStatusBadge status={t.status} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#5B677D] whitespace-nowrap">
                        {formatBangkokDateTime(t.lastMessageAt)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {t.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === t.id}
                              onClick={(e) => handleQuickAcknowledge(e, t.id, t.ticketNumber)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 size={12} /> รับเรื่อง
                            </button>
                          )}
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#2563EB]">
                            เปิดดู <ChevronRight size={14} />
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  CalendarOff,
  CheckCheck,
  ClipboardList,
  Clock,
  LifeBuoy,
  Link2,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatBangkokDateTime } from '../lib/tickets';
import { PageHeader } from '../components/ui/Common';
import type { NotificationItem } from '../types';

type NotificationFilter = 'all' | 'unread' | 'ticket' | 'chat' | 'internship';

const CATEGORY_META: Record<
  NotificationItem['category'],
  { label: string; icon: React.ComponentType<{ size?: number; className?: string }>; bg: string; color: string }
> = {
  matching: { label: 'ระบบจับคู่', icon: Link2, bg: 'bg-[#EFF6FF]', color: 'text-[#2563EB]' },
  attendance: { label: 'ลงเวลาฝึกงาน', icon: Clock, bg: 'bg-[#ECFDF5]', color: 'text-[#059669]' },
  task: { label: 'งานและส่งงาน', icon: ClipboardList, bg: 'bg-[#EFF6FF]', color: 'text-[#1D4ED8]' },
  leave: { label: 'การลาฝึกงาน', icon: CalendarOff, bg: 'bg-[#FFFBEB]', color: 'text-[#D97706]' },
  supervision: { label: 'การนิเทศ', icon: MapPin, bg: 'bg-[#F5F3FF]', color: 'text-[#7C3AED]' },
  verification: { label: 'การยืนยันตัวตน', icon: ShieldCheck, bg: 'bg-[#ECFDF5]', color: 'text-[#059669]' },
  chat: { label: 'แชตและข้อความ', icon: MessageSquare, bg: 'bg-[#EFF6FF]', color: 'text-[#2563EB]' },
  ticket: { label: 'ร้องเรียน / แจ้งปัญหา', icon: LifeBuoy, bg: 'bg-[#FDF2F8]', color: 'text-[#DB2777]' },
  system: { label: 'แจ้งเตือนระบบ', icon: Bell, bg: 'bg-[#F1F5F9]', color: 'text-[#475569]' },
};

export function NotificationsPage() {
  const navigate = useNavigate();
  const {
    currentUser,
    notifications,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
    refreshAllData,
  } = useApp();

  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'unread') return !n.isRead;
      if (filter === 'ticket') return n.category === 'ticket';
      if (filter === 'chat') return n.category === 'chat';
      if (filter === 'internship') {
        return !['ticket', 'chat'].includes(n.category);
      }
      return true;
    });
  }, [filter, notifications]);

  if (!currentUser) return null;

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await refreshAllData();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleOpenNotification = (n: NotificationItem) => {
    if (!n.isRead) {
      markNotificationRead(n.id);
    }
    const targetPath = n.linkPath || (n.ticketId ? `/tickets/${n.ticketId}` : '');
    if (targetPath) {
      navigate(targetPath);
    }
  };

  const filterOptions: { key: NotificationFilter; label: string; count?: number }[] = [
    { key: 'all', label: 'ทั้งหมด', count: notifications.length },
    { key: 'unread', label: 'ยังไม่อ่าน', count: unreadNotificationCount },
    {
      key: 'ticket',
      label: 'ร้องเรียน / แจ้งปัญหา',
      count: notifications.filter((n) => n.category === 'ticket').length,
    },
    {
      key: 'chat',
      label: 'แชต',
      count: notifications.filter((n) => n.category === 'chat').length,
    },
    {
      key: 'internship',
      label: 'ระบบฝึกงาน',
      count: notifications.filter((n) => !['ticket', 'chat'].includes(n.category)).length,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="การแจ้งเตือน"
        subtitle="ติดตามการแจ้งเตือนทั้งหมดแบบเรียลไทม์ แยกออกจากหน้าแชตและหน้าร้องเรียนอย่างชัดเจน"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer whitespace-nowrap"
            >
              <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} /> รีเฟรช
            </button>
            {unreadNotificationCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <CheckCheck size={14} /> อ่านทั้งหมดแล้ว
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {filterOptions.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(item.key)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
              filter === item.key ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D] hover:text-[#172033]'
            }`}
          >
            {item.label}
            {typeof item.count === 'number' && item.count > 0 && (
              <span className={`ml-1.5 tabular-nums ${filter === item.key ? 'text-[#DB2777]' : 'text-[#7A869A]'}`}>
                ({item.count})
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E6EAF2] flex items-center justify-between gap-2 bg-gradient-to-r from-[#EFF6FF]/50 to-[#FDF2F8]/50">
          <h2 className="text-sm font-semibold text-[#172033] flex items-center gap-2">
            <Bell size={16} className="text-[#DB2777]" />
            รายการแจ้งเตือน
            {unreadNotificationCount > 0 && (
              <span className="text-xs font-medium text-[#DB2777]">
                · ยังไม่อ่าน {unreadNotificationCount} รายการ
              </span>
            )}
          </h2>
        </div>

        {filteredNotifications.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#DBEAFE] to-[#FCE7F3] flex items-center justify-center text-[#1D4ED8]">
              <Bell size={22} />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#172033]">
                {filter === 'unread' ? 'อ่านการแจ้งเตือนครบทั้งหมดแล้ว' : 'ยังไม่มีการแจ้งเตือนในหมวดนี้'}
              </p>
              <p className="text-xs text-[#7A869A] mt-1">
                เมื่อมีการอัปเดตเกี่ยวกับการฝึกงาน แชต หรือเรื่องร้องเรียน ระบบจะแจ้งเตือนที่นี่ทันที
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E6EAF2]">
            {filteredNotifications.map((n) => {
              const meta = CATEGORY_META[n.category] ?? CATEGORY_META.system;
              const Icon = meta.icon;
              const targetPath = n.linkPath || (n.ticketId ? `/tickets/${n.ticketId}` : '');
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleOpenNotification(n)}
                  className={`w-full text-left p-4 sm:p-5 flex items-start gap-3.5 transition-colors cursor-pointer hover:bg-[#F8FAFC] ${
                    n.isRead ? 'bg-white' : 'bg-[#EFF6FF]/55'
                  }`}
                >
                  <div className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center mt-0.5 ${meta.bg}`}>
                    <Icon size={17} className={meta.color} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {!n.isRead && (
                          <span className="w-2 h-2 rounded-full bg-[#DB2777] shrink-0" aria-label="ยังไม่อ่าน" />
                        )}
                        <span className="text-sm font-semibold text-[#172033]">{n.title}</span>
                      </div>
                      <span className="text-[11px] text-[#7A869A] whitespace-nowrap">
                        {formatBangkokDateTime(n.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#5B677D] leading-relaxed">{n.body}</p>
                    <div className="flex flex-wrap items-center gap-3 pt-0.5">
                      <span className={`text-[11px] font-medium ${meta.color}`}>{meta.label}</span>
                      {targetPath && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB]">
                          เปิดดูรายการ <ArrowRight size={12} />
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

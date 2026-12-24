import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Clock,
  BookOpen,
  ClipboardList,
  CalendarOff,
  Award,
  MessageSquare,
  FileBarChart2,
  ShieldCheck,
  MapPin,
  Link2,
  Bell,
  UserCircle2,
  LogOut,
  Menu,
  X,
  GraduationCap,
  LifeBuoy,
  CheckCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { COLLEGE_NAME_TH, ROLE_SHORT_LABELS } from '../../data/constants';
import { formatBangkokDateTime } from '../../lib/tickets';
import { UserAvatar, VerifiedBadge } from '../ui/Common';
import type { NotificationItem } from '../../types';

interface NavEntry {
  to: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  adminOnly?: boolean;
  hideForRoles?: Array<'student' | 'mentor' | 'teacher' | 'admin'>;
}

const NAV_ITEMS: NavEntry[] = [
  { to: '/', label: 'หน้าหลัก', icon: LayoutDashboard },
  { to: '/matching', label: 'ระบบจับคู่', icon: Link2 },
  { to: '/attendance', label: 'ลงเวลาฝึกงาน', icon: Clock },
  { to: '/logs', label: 'บันทึกประจำวัน', icon: BookOpen },
  { to: '/tasks', label: 'งานและส่งงาน', icon: ClipboardList },
  { to: '/leave', label: 'การลาฝึกงาน', icon: CalendarOff },
  { to: '/supervision', label: 'การนิเทศ', icon: MapPin, hideForRoles: ['mentor'] },
  { to: '/evaluation', label: 'ประเมินผล', icon: Award },
  { to: '/notifications', label: 'การแจ้งเตือน', icon: Bell },
  { to: '/chat', label: 'แชตและประกาศ', icon: MessageSquare },
  { to: '/tickets', label: 'ร้องเรียน / แจ้งปัญหา', icon: LifeBuoy },
  { to: '/reports', label: 'รายงานและเอกสาร', icon: FileBarChart2 },
  { to: '/admin', label: 'ผู้ดูแลระบบ', icon: ShieldCheck, adminOnly: true },
  { to: '/profile', label: 'โปรไฟล์และการยืนยัน', icon: UserCircle2 },
];

export function AppLayout({ children }: { children: React.ReactNode }) {
  const {
    currentUser,
    logout,
    notifications,
    unreadNotificationCount,
    pendingAdminTicketCount,
    markNotificationRead,
    markAllNotificationsRead,
    activeRound,
    canAccessAdminPanel,
    isAdminDelegate,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const bellWrapperRef = useRef<HTMLDivElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!bellOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (bellWrapperRef.current && !bellWrapperRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBellOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [bellOpen]);

  if (!currentUser) return null;

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.adminOnly && !canAccessAdminPanel) return false;
    if (item.hideForRoles && item.hideForRoles.includes(currentUser.role) && !currentUser.isSuperAdmin) {
      return false;
    }
    return true;
  }).map((item) => {
    if (item.to === '/matching' && currentUser.role === 'teacher') {
      return { ...item, label: 'จับคู่นักศึกษา' };
    }
    if (item.to === '/tasks') {
      if (currentUser.role === 'student') return { ...item, label: 'งานที่ได้รับมอบหมาย' };
      if (currentUser.role === 'mentor') return { ...item, label: 'มอบหมายงานและตรวจงาน' };
      if (currentUser.role === 'teacher') return { ...item, label: 'งานนิเทศและติดตามผลงาน' };
      if (currentUser.role === 'admin') return { ...item, label: 'ภาพรวมและตรวจสอบงาน' };
    }
    return item;
  });

  const recentNotifications = notifications.slice(0, 8);

  const handleOpenNotification = (n: NotificationItem) => {
    if (!n.isRead) {
      markNotificationRead(n.id);
    }
    setBellOpen(false);
    if (n.linkPath) {
      navigate(n.linkPath);
    } else if (n.ticketId) {
      navigate(`/tickets/${n.ticketId}`);
    } else if (n.category === 'leave') {
      navigate('/leave?view=cancel_pending');
    } else if (n.category === 'task') {
      navigate('/tasks');
    } else {
      navigate('/notifications');
    }
  };

  const bottomNav = [
    { to: '/', label: 'หน้าหลัก', icon: LayoutDashboard },
    { to: '/attendance', label: 'ลงเวลา', icon: Clock },
    { to: '/tasks', label: currentUser.role === 'student' ? 'ส่งงาน' : 'งาน', icon: ClipboardList },
    { to: '/chat', label: 'แชต', icon: MessageSquare },
    { to: '/profile', label: 'โปรไฟล์', icon: UserCircle2 },
  ];

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#E6EAF2]">
      <div className="px-5 py-4 border-b border-[#E6EAF2] flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#38BDF8] to-[#F472B6] flex items-center justify-center text-white shrink-0">
          <GraduationCap size={20} />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-[#172033] truncate">Smart Internship</div>
          <div className="text-[11px] text-[#5B677D] truncate">{COLLEGE_NAME_TH}</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active =
            item.to === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.to);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-gradient-to-r from-[#EFF6FF] to-[#FDF2F8] text-[#1D4ED8]'
                  : 'text-[#5B677D] hover:bg-[#F8FAFC] hover:text-[#172033]'
              }`}
            >
              <Icon size={18} className={active ? 'text-[#2563EB]' : 'text-[#7A869A]'} />
              <span className="truncate">{item.label}</span>
              {item.to === '/notifications' && unreadNotificationCount > 0 && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#DC2626] text-white text-[10px] font-bold tabular-nums">
                  {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                </span>
              )}
              {item.to === '/admin' && pendingAdminTicketCount > 0 && (
                <span
                  title="เรื่องร้องเรียนใหม่ / รอรับเรื่อง"
                  className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#DB2777] text-white text-[10px] font-bold tabular-nums"
                >
                  {pendingAdminTicketCount > 99 ? '99+' : pendingAdminTicketCount}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#E6EAF2]">
        <div className="flex items-center gap-2.5 p-2 rounded-lg bg-[#F8FAFC]">
          <UserAvatar src={currentUser.avatarUrl} name={currentUser.fullName || currentUser.email} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-xs font-semibold text-[#172033] truncate">
                {currentUser.fullName || currentUser.email}
              </span>
              <VerifiedBadge verified={currentUser.isVerified} size={13} />
            </div>
            <p className="text-[11px] text-[#5B677D] truncate">
              {ROLE_SHORT_LABELS[currentUser.role]}
              {currentUser.isSuperAdmin
                ? ' · Super Admin'
                : isAdminDelegate && currentUser.role !== 'admin'
                ? ' · Admin'
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="p-1.5 rounded-md text-[#5B677D] hover:text-[#DC2626] hover:bg-white transition-colors cursor-pointer shrink-0"
            title="ออกจากระบบ"
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#172033]">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {SidebarContent}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-[#0F172A]/40 no-print"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end p-2 border-b border-[#E6EAF2]">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-2 text-[#5B677D] hover:text-[#172033] cursor-pointer"
                aria-label="ปิดเมนู"
              >
                <X size={20} />
              </button>
            </div>
            <div className="h-[calc(100%-53px)]">{SidebarContent}</div>
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur border-b border-[#E6EAF2] px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 rounded-lg text-[#5B677D] hover:bg-[#F1F5F9] cursor-pointer"
              aria-label="เปิดเมนู"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0 flex items-center gap-2 text-xs sm:text-sm text-[#5B677D] truncate">
              <span className="font-semibold text-[#172033] truncate">
                {activeRound ? activeRound.name : 'ยังไม่มีรอบฝึกงาน'}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">·</span>
              <span className="hidden sm:inline truncate">{COLLEGE_NAME_TH}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Header Bell Dropdown with Red Unread Numeric Badge */}
            <div ref={bellWrapperRef} className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((prev) => !prev)}
                className="relative p-2 rounded-lg text-[#5B677D] hover:text-[#172033] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                aria-label="การแจ้งเตือน"
                aria-expanded={bellOpen}
              >
                <Bell size={18} />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs ring-2 ring-white">
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl bg-white border border-[#E6EAF2] shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-[#E6EAF2] flex items-center justify-between gap-2 bg-[#F8FAFC]">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#172033]">การแจ้งเตือน</span>
                      {unreadNotificationCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#DC2626] text-white text-[10px] font-bold tabular-nums">
                          {unreadNotificationCount}
                        </span>
                      )}
                    </div>
                    {unreadNotificationCount > 0 && (
                      <button
                        type="button"
                        onClick={() => markAllNotificationsRead()}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        <CheckCheck size={13} /> อ่านทั้งหมด
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-[#F1F5F9]">
                    {recentNotifications.length === 0 ? (
                      <div className="py-10 text-center text-xs text-[#7A869A]">
                        ยังไม่มีการแจ้งเตือนในขณะนี้
                      </div>
                    ) : (
                      recentNotifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleOpenNotification(n)}
                          className={`w-full text-left px-4 py-3 hover:bg-[#EFF6FF]/50 transition-colors cursor-pointer flex items-start gap-2.5 ${
                            n.isRead ? 'bg-white' : 'bg-[#FDF2F8]/40'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                              n.isRead ? 'bg-[#CBD5E1]' : 'bg-[#DC2626]'
                            }`}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className={`text-xs truncate ${n.isRead ? 'font-medium text-[#334155]' : 'font-bold text-[#172033]'}`}>
                              {n.title}
                            </p>
                            <p className="text-[11px] text-[#5B677D] line-clamp-2 leading-snug">
                              {n.body}
                            </p>
                            <p className="text-[10px] text-[#94A3B8]">
                              {formatBangkokDateTime(n.createdAt)}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>

                  <div className="px-4 py-2.5 border-t border-[#E6EAF2] bg-[#F8FAFC] text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setBellOpen(false);
                        navigate('/notifications');
                      }}
                      className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                    >
                      ดูการแจ้งเตือนทั้งหมด
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="hidden sm:flex items-center gap-2 pl-2 pr-1 py-1 rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer"
            >
              <span className="text-xs font-medium text-[#172033] whitespace-nowrap truncate max-w-[160px]">
                {currentUser.fullName || currentUser.email}
              </span>
              <VerifiedBadge verified={currentUser.isVerified} size={14} />
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 pb-20 lg:pb-8 max-w-[1400px] w-full mx-auto">
          {children}
        </main>
      </div>

      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white/95 backdrop-blur border-t border-[#E6EAF2] grid grid-cols-5 no-print">
        {bottomNav.map((item) => {
          const Icon = item.icon;
          const active =
            item.to === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.to);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium whitespace-nowrap ${
                active ? 'text-[#2563EB]' : 'text-[#5B677D]'
              }`}
            >
              <Icon size={18} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

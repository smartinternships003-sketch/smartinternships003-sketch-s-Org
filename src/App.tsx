/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertCircle, LogOut, RefreshCw } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { AppLayout } from './components/layout/AppLayout';
import { ToastContainer } from './components/ui/Common';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProfilePage } from './pages/ProfilePage';
import { MatchingPage } from './pages/MatchingPage';
import { AttendancePage } from './pages/AttendancePage';
import { DailyLogsPage } from './pages/DailyLogsPage';
import { TasksPage } from './pages/TasksPage';
import { LeavePage } from './pages/LeavePage';
import { SupervisionPage } from './pages/SupervisionPage';
import { EvaluationPage } from './pages/EvaluationPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ChatPage } from './pages/ChatPage';
import { ReportsPage } from './pages/ReportsPage';
import { AdminPage } from './pages/AdminPage';
import { TicketsPage } from './pages/TicketsPage';
import { TicketDetailPage } from './pages/TicketDetailPage';

const MIGRATION_FILES = [
  'supabase/migrations/0001_initial_schema.sql',
  'supabase/migrations/0002_rls_and_storage.sql',
  'supabase/migrations/0003_triggers_and_realtime.sql',
  'supabase/migrations/0004_has_super_admin_rpc.sql',
  'supabase/migrations/0005_grants_authenticated.sql',
  'supabase/migrations/0006_fix_signup_and_email_confirm_triggers.sql',
  'supabase/migrations/0007_profile_uuid_safety.sql',
  'supabase/migrations/0008_tickets_and_admin_permissions.sql',
  'supabase/migrations/0009_sync_email_verified_and_report_alerts.sql',
  'supabase/migrations/0010_study_group_company_geo_attendance_tickets.sql',
  'supabase/migrations/0011_strict_rbac_matching_and_anonymous_complaints.sql',
  'supabase/migrations/0012_fix_matching_enums_chat_and_realtime.sql',
  'supabase/migrations/0013_leave_management_upgrade.sql',
  'supabase/migrations/0014_smart_attendance_offsite_missions_schedule.sql',
  'supabase/migrations/0015_leave_approval_flow_and_notifications.sql',
  'supabase/migrations/0016_leave_cancellation_requests.sql',
  'supabase/migrations/0017_fix_leave_cancellation_mentor_review.sql',
  'supabase/migrations/0018_fix_mentor_cancel_teacher_ack_guard.sql',
  'supabase/migrations/0019_tasks_upgrade_rls_storage_notifications.sql',
  'supabase/migrations/0020_fix_task_submissions_grants_and_upgrade.sql',
  'supabase/migrations/0021_task_multi_format_10mb_links.sql',
  'supabase/migrations/0022_task_review_edit_and_info_request.sql',
  'supabase/migrations/0023_fix_task_storage_access_and_mp4.sql',
  'supabase/migrations/0024_fix_storage_schema_and_task_files.sql',
  'supabase/migrations/0025_fix_supervisions_rls_and_workflow.sql',
];

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'เกิดข้อผิดพลาดที่ไม่คาดคิด' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#E6EAF2] p-6 space-y-4 shadow-sm">
            <div className="flex items-start gap-3">
              <AlertCircle size={22} className="text-[#DC2626] shrink-0 mt-0.5" />
              <div>
                <h1 className="text-base font-bold text-[#172033]">ไม่สามารถแสดงผลหน้าเว็บได้</h1>
                <p className="text-xs text-[#5B677D] mt-1">{this.state.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
            >
              <RefreshCw size={15} /> โหลดหน้าเว็บใหม่
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppRoutes() {
  const {
    isAuthenticated,
    currentUser,
    isLoadingData,
    isRecoveryMode,
    dbSchemaReady,
    dbError,
    refreshAllData,
    logout,
  } = useApp();

  if (!isAuthenticated || isRecoveryMode) {
    return (
      <>
        <AuthPage />
        <ToastContainer />
      </>
    );
  }

  if (isLoadingData && !currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
        <div className="bg-white rounded-2xl border border-[#E6EAF2] px-6 py-5 flex items-center gap-3 text-sm text-[#5B677D] shadow-sm">
          <RefreshCw size={18} className="animate-spin text-[#2563EB]" />
          <span>กำลังโหลดข้อมูลจากฐานข้อมูล...</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
        <div className="w-full max-w-lg bg-white rounded-2xl border border-[#E6EAF2] p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertCircle size={22} className="text-[#D97706] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="text-base font-bold text-[#172033]">
                {dbSchemaReady === false
                  ? 'ยังไม่ได้ติดตั้งโครงสร้างฐานข้อมูลใน Supabase'
                  : 'ยังโหลดข้อมูลโปรไฟล์ผู้ใช้งานไม่สำเร็จ'}
              </h1>
              <p className="text-xs text-[#5B677D] leading-relaxed">
                {dbError ||
                  'พบบัญชีที่เข้าสู่ระบบอยู่ แต่ยังไม่มีข้อมูลในตาราง public.profiles กรุณาตรวจสอบว่าได้รัน SQL Migrations ครบแล้ว และยืนยันอีเมลเรียบร้อย'}
              </p>
            </div>
          </div>

          {dbSchemaReady === false && (
            <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] space-y-1.5">
              <p className="font-semibold">รันไฟล์ต่อไปนี้ใน Supabase SQL Editor ตามลำดับ:</p>
              <ol className="list-decimal list-inside font-mono space-y-0.5">
                {MIGRATION_FILES.map((file) => (
                  <li key={file}>{file}</li>
                ))}
              </ol>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => refreshAllData()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw size={14} /> ลองโหลดใหม่
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#172033] text-xs font-semibold cursor-pointer"
            >
              <LogOut size={14} /> ออกจากระบบ
            </button>
          </div>
        </div>
        <ToastContainer />
      </div>
    );
  }

  return (
    <>
      <AppLayout>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/matching" element={<MatchingPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/logs" element={<DailyLogsPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/leave" element={<LeavePage />} />
          <Route path="/supervision" element={<SupervisionPage />} />
          <Route path="/evaluation" element={<EvaluationPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/communication" element={<Navigate to="/chat" replace />} />
          <Route path="/tickets" element={<TicketsPage />} />
          <Route path="/tickets/:ticketId" element={<TicketDetailPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route
            path="/admin"
            element={
              <RequireAdminRoute>
                <AdminPage />
              </RequireAdminRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppLayout>
      <ToastContainer />
    </>
  );
}

function RequireAdminRoute({ children }: { children: React.ReactNode }) {
  const { canAccessAdminPanel } = useApp();
  if (!canAccessAdminPanel) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-3">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center">
          <AlertCircle size={24} />
        </div>
        <h1 className="text-lg font-bold text-[#172033]">ไม่มีสิทธิ์เข้าถึงหน้านี้</h1>
        <p className="text-xs text-[#5B677D]">
          หน้าศูนย์บริหารจัดการระบบสงวนไว้สำหรับผู้ดูแลระบบ (Admin) และผู้ดูแลระบบสูงสุด (Super Admin) เท่านั้น
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

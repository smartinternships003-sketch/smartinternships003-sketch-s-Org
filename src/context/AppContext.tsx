import React, { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react';
import type {
  AccountStatus,
  AdminPermissionKey,
  AdminPermissionRecord,
  AdminRoleHistoryItem,
  Announcement,
  AttendanceCorrection,
  AttendanceHistoryItem,
  AttendanceMessage,
  AttendanceRecord,
  AuditLogItem,
  ChatMessage,
  ChatRoom,
  CompanyBranch,
  CompanyJoinRequest,
  CompanySpecialDay,
  ConfidentialReport,
  DailyLog,
  DepartmentName,
  DocumentChecklistItem,
  EvaluationCriterion,
  EvaluationRecord,
  InternshipRound,
  LeaveCancellationRequest,
  LeaveMessage,
  LeaveRequest,
  LeaveStatusHistoryItem,
  LeaveType,
  MatchHistoryItem,
  MatchInviteCode,
  MatchRequest,
  MatchType,
  MatchingStudentCandidate,
  MentorMatch,
  OffsiteMission,
  SuspiciousMatchItem,
  NotificationItem,
  Profile,
  ReviewStatus,
  ShiftType,
  StudyLevel,
  SupervisionEvidenceItem,
  SupervisionItem,
  TaskAssignment,
  TaskAttachment,
  TaskExtensionRequest,
  TaskItem,
  TaskLinkItem,
  TaskSubmissionFormat,
  TaskSubmissionVersion,
  TeacherMatch,
  Ticket,
  TicketCategory,
  TicketStatus,
  ToastMessage,
  UserRole,
  WorkMode,
} from '../types';
import { calculateNetHours, calculateProfileCompletion, getGradeLabel } from '../data/constants';
import {
  MAX_UPLOAD_BYTES,
  STORAGE_BUCKETS,
  TASK_MAX_FILES,
  TASK_MAX_UPLOAD_BYTES,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import { computeAttendanceBreakdownLocal } from '../lib/attendance';
import { isValidUuid, nullableText, nullableUuid, requireUuid } from '../lib/uuid';
import { uploadTicketEvidenceImages } from '../lib/tickets';

interface RegisterPayload {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  role: UserRole;
  department?: DepartmentName;
  studyLevel?: StudyLevel;
  studentCode?: string;
}

export interface StudyGroupItem {
  id: string;
  department: DepartmentName;
  level: StudyLevel;
  roomCode: string;
  year: string;
}

export interface CentralSettings {
  maxUploadMb: number;
  maxRetroactiveDays: number;
  defaultGeofenceRadiusM: number;
  defaultRequiredHours: number;
}

interface AppContextValue {
  isSupabaseReady: boolean;
  isLoadingData: boolean;
  dbSchemaReady: boolean | null;
  dbError: string | null;
  hasSuperAdmin: boolean | null;
  isAuthenticated: boolean;
  isRecoveryMode: boolean;
  currentUser: Profile | null;
  profiles: Profile[];
  branches: CompanyBranch[];
  companyJoinRequests: CompanyJoinRequest[];
  rounds: InternshipRound[];
  studyGroups: StudyGroupItem[];
  centralSettings: CentralSettings;
  activeRound: InternshipRound | null;
  teacherMatches: TeacherMatch[];
  mentorMatches: MentorMatch[];
  matchRequests: MatchRequest[];
  inviteCodes: MatchInviteCode[];
  matchHistory: MatchHistoryItem[];
  attendance: AttendanceRecord[];
  attendanceMessages: AttendanceMessage[];
  attendanceHistory: AttendanceHistoryItem[];
  offsiteMissions: OffsiteMission[];
  specialDays: CompanySpecialDay[];
  corrections: AttendanceCorrection[];
  dailyLogs: DailyLog[];
  tasks: TaskItem[];
  taskAssignments: TaskAssignment[];
  leaves: LeaveRequest[];
  leaveCancellationRequests: LeaveCancellationRequest[];
  leaveMessages: LeaveMessage[];
  leaveHistory: LeaveStatusHistoryItem[];
  evalCriteria: EvaluationCriterion[];
  evaluations: EvaluationRecord[];
  notifications: NotificationItem[];
  chatRooms: ChatRoom[];
  chatMessages: ChatMessage[];
  announcements: Announcement[];
  confidentialReports: ConfidentialReport[];
  supervisions: SupervisionItem[];
  supervisionsLoadError: string | null;
  checklist: DocumentChecklistItem[];
  auditLogs: AuditLogItem[];
  ticketsReady: boolean | null;
  ticketsError: string | null;
  tickets: Ticket[];
  myAdminPermissions: AdminPermissionKey[];
  isAdminDelegate: boolean;
  canAccessAdminPanel: boolean;
  adminPermissionsList: AdminPermissionRecord[];
  adminRoleHistory: AdminRoleHistoryItem[];
  toasts: ToastMessage[];

  // Helpers
  toast: (type: ToastMessage['type'], title: string, description?: string) => void;
  dismissToast: (id: string) => void;
  refreshAllData: () => Promise<void>;
  getProfileById: (id?: string) => Profile | undefined;
  getBranchById: (id?: string) => CompanyBranch | undefined;
  getActiveMentorMatch: (studentId: string) => MentorMatch | undefined;
  getActiveTeacherMatch: (studentId: string) => TeacherMatch | undefined;
  getAccumulatedHours: (studentId: string) => number;
  hasAdminPerm: (key: AdminPermissionKey) => boolean;
  unreadNotificationCount: number;
  pendingAdminTicketCount: number;

  // Auth & Profile
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (payload: RegisterPayload) => Promise<{ ok: boolean; error?: string; isFirstSuperAdmin?: boolean }>;
  logout: () => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  updateCurrentProfile: (updates: Partial<Profile>) => Promise<{ ok: boolean; error?: string }>;
  clearRecoveryMode: () => void;

  // Admin
  adminUpdateUserStatus: (userIds: string[], status: AccountStatus, note?: string) => Promise<void>;
  adminAddBranch: (branch: Omit<CompanyBranch, 'id' | 'companyId' | 'approvalStatus' | 'locationVerified'>) => Promise<void>;
  submitCompanyRequest: (payload: {
    companyName: string;
    branchName?: string;
    businessType?: string;
    address: string;
    province?: string;
    phone?: string;
    email?: string;
    latitude?: number | null;
    longitude?: number | null;
    geofenceRadiusM?: number;
  }) => Promise<{ ok: boolean; companyId?: string; branchId?: string; approvalStatus?: string; error?: string }>;
  requestJoinCompany: (payload: {
    branchId: string;
    jobTitle?: string;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateCompanyBranchLocation: (payload: {
    branchId: string;
    latitude: number;
    longitude: number;
    address?: string;
    radiusM?: number;
    verify?: boolean;
    note?: string;
  }) => Promise<{ ok: boolean; locationVerified?: boolean; error?: string }>;
  adminReviewCompanyBranch: (payload: {
    branchId: string;
    approvalStatus: 'approved' | 'rejected' | 'pending';
    locationVerified: boolean;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  adminReviewCompanyJoinRequest: (payload: {
    requestId: string;
    status: 'approved' | 'rejected';
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  adminAddRound: (round: Omit<InternshipRound, 'id' | 'isClosed'>) => Promise<void>;
  adminCloseRound: (roundId: string) => Promise<void>;
  adminAddStudyGroup: (group: Omit<StudyGroupItem, 'id'>) => Promise<void>;
  adminSaveSettings: (settings: CentralSettings) => Promise<void>;
  adminAddCriterion: (criterion: Omit<EvaluationCriterion, 'id'>) => Promise<void>;
  adminToggleCriterion: (id: string) => Promise<void>;
  adminTransferMentor: (studentId: string, newMentorId: string, newBranchId: string, reason: string) => Promise<void>;
  adminReassignTeacher: (studentId: string, newTeacherId: string, reason: string) => Promise<void>;
  adminImportUsers: (rows: Array<{ email: string; fullName: string; role: UserRole; department?: DepartmentName; studyLevel?: StudyLevel; studentCode?: string }>) => Promise<{ ok: boolean; message: string }>;

  // Independent Matching (STRICT server-side RPCs)
  createMatchRequest: (type: MatchType, targetId: string, studentId: string, branchId?: string, message?: string) => Promise<{ ok: boolean; requestId?: string; error?: string }>;
  respondMatchRequest: (requestId: string, action: 'accepted' | 'rejected' | 'cancelled', note?: string) => Promise<{ ok: boolean; error?: string }>;
  createInviteCode: (type: MatchType, branchId?: string) => Promise<MatchInviteCode | null>;
  redeemInviteCode: (code: string) => Promise<{ ok: boolean; message: string }>;
  configureMentorSchedule: (
    matchId: string,
    cfg: {
      shiftType: ShiftType;
      workStartTime: string;
      workEndTime: string;
      breakMinutes: number;
      breakStartTime?: string;
      breakEndTime?: string;
      holidayDays: number[];
      lateGraceMinutes?: number;
    }
  ) => Promise<void>;
  searchStudentsForMatching: (query: string) => Promise<MatchingStudentCandidate[]>;
  getSuspiciousMatches: () => Promise<SuspiciousMatchItem[]>;

  // Special days & Offsite Missions
  addCompanySpecialDay: (payload: {
    companyBranchId: string;
    mentorMatchId?: string;
    dayDate: string;
    dayType: 'holiday' | 'working';
    title: string;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  deleteCompanySpecialDay: (id: string) => Promise<{ ok: boolean; error?: string }>;
  createOffsiteMission: (payload: {
    title: string;
    description: string;
    studentIds: string[];
    startDate: string;
    endDate: string;
    workStartTime: string;
    workEndTime: string;
    breakMinutes: number;
    locationName: string;
    province: string;
    latitude?: number | null;
    longitude?: number | null;
    geofenceRadiusM?: number;
    responsiblePerson?: string;
    file?: File | null;
  }) => Promise<{ ok: boolean; missionId?: string; error?: string }>;
  cancelOffsiteMission: (missionId: string) => Promise<{ ok: boolean; error?: string }>;

  // Attendance
  checkInAttendance: (payload: {
    lat?: number;
    lng?: number;
    accuracyM?: number;
    distanceM?: number;
    isOffsite: boolean;
    workMode?: WorkMode;
    workModeDetail?: string;
    locationName?: string;
    province?: string;
    taskDetail?: string;
    offsiteReason?: string;
    proofFile?: File | null;
    gpsUnavailable?: boolean;
    gpsUnavailableReason?: string;
    offsiteMissionId?: string;
  }) => Promise<{ ok: boolean; error?: string; warning?: string; recordId?: string }>;
  checkOutAttendance: (
    recordId: string,
    lat?: number,
    lng?: number,
    accuracyM?: number,
    opts?: {
      isOffsite?: boolean;
      workMode?: WorkMode;
      workModeDetail?: string;
      locationName?: string;
      province?: string;
      taskDetail?: string;
      offsiteReason?: string;
      proofFile?: File | null;
      gpsUnavailable?: boolean;
      gpsUnavailableReason?: string;
    }
  ) => Promise<{ ok: boolean; error?: string; netMinutes?: number; actualMinutes?: number }>;
  reviewOffsiteAttendance: (
    attendanceId: string,
    decision: 'approved' | 'rejected' | 'revision_requested',
    note?: string,
    file?: File | null
  ) => Promise<{ ok: boolean; error?: string }>;
  teacherAcknowledgeAttendance: (attendanceId: string, comment?: string) => Promise<{ ok: boolean; error?: string }>;
  addAttendanceMessage: (attendanceId: string, body: string, file?: File | null) => Promise<{ ok: boolean; error?: string }>;
  submitAttendanceCorrection: (payload: { workDate: string; requestedCheckIn: string; requestedCheckOut: string; reason: string }) => Promise<{ ok: boolean; message: string }>;
  reviewAttendanceCorrection: (id: string, status: ReviewStatus, mentorNote: string) => Promise<void>;

  // Daily Logs
  saveDailyLog: (payload: { id?: string; logDate: string; summary: string; skillsLearned: string; problems: string; solutions: string; attachmentNames: string[]; studentSignature?: string; submit: boolean }) => Promise<void>;
  reviewDailyLog: (logId: string, status: ReviewStatus, feedback: string, mentorSignature?: string) => Promise<void>;

  // Tasks
  tasksLoadError: string | null;
  createTask: (payload: {
    title: string;
    description: string;
    priority: TaskItem['priority'];
    assignmentMode: 'individual' | 'group';
    groupName?: string;
    dueAt: string;
    maxScore: number;
    allowedFormats: TaskSubmissionFormat[];
    allowResubmission: boolean;
    files?: File[];
    assignedStudentIds: string[];
    onProgress?: (percent: number, label: string) => void;
  }) => Promise<{ ok: boolean; taskId?: string; error?: string }>;
  markTaskInProgress: (assignmentId: string) => Promise<{ ok: boolean; error?: string }>;
  submitTaskVersion: (
    assignmentId: string,
    payload: {
      note: string;
      submissionUrl?: string;
      submissionLinks?: TaskLinkItem[];
      files?: File[];
      existingFiles?: TaskAttachment[];
      onProgress?: (percent: number, label: string) => void;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  requestTaskExtension: (
    assignmentId: string,
    requestedDueAt: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }>;
  updateTaskDetails: (
    taskId: string,
    payload: {
      title: string;
      description: string;
      priority: TaskItem['priority'];
      dueAt: string;
      maxScore: number;
      allowResubmission: boolean;
      groupName?: string;
      existingAttachments?: TaskAttachment[];
      newFiles?: File[];
      onProgress?: (percent: number, label: string) => void;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  reviewTaskSubmission: (
    assignmentId: string,
    status: 'approved' | 'revision_requested' | 'info_requested',
    score: number | null,
    feedback: string,
    feedbackFiles?: File[],
    onProgress?: (percent: number, label: string) => void,
    feedbackLinks?: TaskLinkItem[]
  ) => Promise<{ ok: boolean; error?: string }>;
  reviewTaskExtension: (
    assignmentId: string,
    status: 'approved' | 'rejected',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  getTaskFileSignedUrl: (bucket: 'task-attachments' | 'task-submissions', path: string) => Promise<string | null>;
  getTaskFileSignedUrlResult: (
    bucket: 'task-attachments' | 'task-submissions',
    path: string
  ) => Promise<{ url: string | null; error?: string; expiresAt?: number }>;
  triggerUpcomingTaskReminders: () => Promise<void>;

  // Leave
  submitLeaveRequest: (payload: {
    leaveType: LeaveType;
    durationType: LeaveRequest['durationType'];
    startDate: string;
    endDate: string;
    reason: string;
    contactInfo?: string;
    file?: File | null;
  }) => Promise<{ ok: boolean; leaveId?: string; error?: string }>;
  updateOrCancelLeave: (
    leaveId: string,
    action: 'edit' | 'cancel',
    payload?: { reason?: string; contactInfo?: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  mentorReviewLeave: (
    leaveId: string,
    status: 'approved' | 'rejected' | 'revision_requested',
    note: string,
    file?: File | null
  ) => Promise<{ ok: boolean; error?: string }>;
  teacherAcknowledgeLeave: (leaveId: string, comment?: string) => Promise<{ ok: boolean; error?: string }>;
  requestLeaveCancellation: (
    leaveId: string,
    payload?: { reason?: string; file?: File | null }
  ) => Promise<{ ok: boolean; cancelRequestId?: string; error?: string }>;
  mentorReviewLeaveCancellation: (
    cancelRequestId: string,
    decision: 'approved' | 'rejected',
    note: string,
    file?: File | null,
    leaveId?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  teacherAcknowledgeLeaveCancellation: (
    cancelRequestId: string,
    comment?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  addLeaveMessage: (leaveId: string, body: string, file?: File | null) => Promise<{ ok: boolean; error?: string }>;

  // Evaluation
  saveEvaluation: (payload: { studentId: string; evaluatorRole: 'mentor' | 'teacher'; scores: Record<string, number>; comments: string; signatureDataUrl?: string; finalize: boolean }) => Promise<void>;

  // Notifications, Chat, Announcements, Confidential
  markAllNotificationsRead: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  sendChatMessage: (roomId: string, content: string, fileName?: string, fileType?: string) => Promise<void>;
  createAnnouncement: (title: string, body: string, targetRoles: UserRole[], isPinned: boolean) => Promise<void>;
  submitConfidentialReport: (payload: { category: string; subject: string; details: string; isAnonymous: boolean; complaintType?: 'normal' | 'confidential' | 'anonymous' }) => Promise<{ ok: boolean; error?: string }>;
  adminRespondReport: (id: string, status: ConfidentialReport['status'], response: string) => Promise<void>;

  // Checklist
  toggleChecklistItem: (id: string, fileName?: string) => Promise<void>;

  // Supervision
  scheduleSupervision: (payload: {
    studentId: string;
    mode: 'onsite' | 'online';
    scheduledAt: string;
    locationOrLink: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  rescheduleSupervision: (
    id: string,
    payload: { mode: 'onsite' | 'online'; scheduledAt: string; locationOrLink: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  respondSupervision: (
    id: string,
    status: 'confirmed' | 'reschedule_requested',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  recordSupervisionResult: (
    id: string,
    summary: string,
    strengths: string,
    recommendations: string,
    evidenceFiles?: File[],
    existingEvidence?: SupervisionEvidenceItem[]
  ) => Promise<{ ok: boolean; error?: string }>;
  getSupervisionEvidenceSignedUrl: (path: string) => Promise<{ url: string | null; error?: string }>;

  // Support Tickets & Granular Admin Management
  refreshTickets: () => Promise<void>;
  refreshAdminPermissions: () => Promise<void>;
  createTicket: (payload: {
    subject: string;
    category: TicketCategory;
    description: string;
    files?: File[];
    onUploadProgress?: (current: number, total: number, fileName: string) => void;
  }) => Promise<{ ok: boolean; ticketId?: string; ticketNumber?: string; error?: string; uploadErrors?: string[] }>;
  sendTicketMessage: (payload: {
    ticketId: string;
    body: string;
    messageType?: 'reply' | 'info_request' | 'reopen';
    files?: File[];
    onUploadProgress?: (current: number, total: number, fileName: string) => void;
  }) => Promise<{ ok: boolean; messageId?: string; error?: string; uploadErrors?: string[] }>;
  transitionTicketStatus: (payload: {
    ticketId: string;
    newStatus: TicketStatus;
    assignedAdminId?: string | null;
    note?: string;
    problemSummary?: string;
    solutionDetails?: string;
    resolutionMessage?: string;
    files?: File[];
    onUploadProgress?: (current: number, total: number, fileName: string) => void;
  }) => Promise<{ ok: boolean; error?: string; uploadErrors?: string[] }>;
  assignTicketAdmin: (ticketId: string, assignedAdminId: string | null) => Promise<{ ok: boolean; error?: string }>;
  grantAdminPermissions: (
    targetUserId: string,
    permissions: AdminPermissionKey[],
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  revokeAdminPermissions: (targetUserId: string, note?: string) => Promise<{ ok: boolean; error?: string }>;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_SETTINGS: CentralSettings = {
  maxUploadMb: 5,
  maxRetroactiveDays: 3,
  defaultGeofenceRadiusM: 250,
  defaultRequiredHours: 320,
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const isSupabaseReady = isSupabaseConfigured && supabase !== null;

  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dbSchemaReady, setDbSchemaReady] = useState<boolean | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [hasSuperAdmin, setHasSuperAdmin] = useState<boolean | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // Strictly real database state — ZERO fictional/mock defaults
  const [deptIdToName, setDeptIdToName] = useState<Record<string, DepartmentName>>({});
  const [deptNameToId, setDeptNameToId] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [branches, setBranches] = useState<CompanyBranch[]>([]);
  const [companyJoinRequests, setCompanyJoinRequests] = useState<CompanyJoinRequest[]>([]);
  const [rounds, setRounds] = useState<InternshipRound[]>([]);
  const [studyGroups, setStudyGroups] = useState<StudyGroupItem[]>([]);
  const [centralSettings, setCentralSettings] = useState<CentralSettings>(DEFAULT_SETTINGS);
  const [teacherMatches, setTeacherMatches] = useState<TeacherMatch[]>([]);
  const [mentorMatches, setMentorMatches] = useState<MentorMatch[]>([]);
  const [matchRequests, setMatchRequests] = useState<MatchRequest[]>([]);
  const [inviteCodes, setInviteCodes] = useState<MatchInviteCode[]>([]);
  const [matchHistory, setMatchHistory] = useState<MatchHistoryItem[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [attendanceMessages, setAttendanceMessages] = useState<AttendanceMessage[]>([]);
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceHistoryItem[]>([]);
  const [offsiteMissions, setOffsiteMissions] = useState<OffsiteMission[]>([]);
  const [specialDays, setSpecialDays] = useState<CompanySpecialDay[]>([]);
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskAssignments, setTaskAssignments] = useState<TaskAssignment[]>([]);
  const [tasksLoadError, setTasksLoadError] = useState<string | null>(null);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [leaveCancellationRequests, setLeaveCancellationRequests] = useState<LeaveCancellationRequest[]>([]);
  const [leaveMessages, setLeaveMessages] = useState<LeaveMessage[]>([]);
  const [leaveHistory, setLeaveHistory] = useState<LeaveStatusHistoryItem[]>([]);
  const [evalCriteria, setEvalCriteria] = useState<EvaluationCriterion[]>([]);
  const [evaluations, setEvaluations] = useState<EvaluationRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [chatRooms, setChatRooms] = useState<ChatRoom[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [confidentialReports, setConfidentialReports] = useState<ConfidentialReport[]>([]);
  const [supervisions, setSupervisions] = useState<SupervisionItem[]>([]);
  const [supervisionsLoadError, setSupervisionsLoadError] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<DocumentChecklistItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [ticketsReady, setTicketsReady] = useState<boolean | null>(null);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [myAdminPermissions, setMyAdminPermissions] = useState<AdminPermissionKey[]>([]);
  const [isAdminDelegate, setIsAdminDelegate] = useState(false);
  const [adminPermissionsList, setAdminPermissionsList] = useState<AdminPermissionRecord[]>([]);
  const [adminRoleHistory, setAdminRoleHistory] = useState<AdminRoleHistoryItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toast = useCallback((type: ToastMessage['type'], title: string, description?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const requireClient = useCallback(() => {
    if (!supabase) {
      toast('error', 'ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase', 'กรุณาตั้งค่า VITE_SUPABASE_URL และ VITE_SUPABASE_PUBLISHABLE_KEY ในไฟล์ .env');
      return null;
    }
    return supabase;
  }, [toast]);

  const checkSuperAdminExists = useCallback(async () => {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.rpc('has_super_admin');
      if (error) {
        const msg = error.message || '';
        const code = error.code || '';
        if (
          code === 'PGRST202' ||
          code === 'PGRST205' ||
          code === '42883' ||
          code === '42P01' ||
          msg.includes('schema cache') ||
          msg.includes('does not exist')
        ) {
          setDbSchemaReady(false);
          setDbError('ยังไม่พบตารางหรือฟังก์ชันฐานข้อมูลใน Supabase (กรุณารัน SQL Migrations 0001–0004)');
        } else {
          setDbError(msg);
        }
        return;
      }
      setDbSchemaReady(true);
      setDbError(null);
      if (typeof data === 'boolean') {
        setHasSuperAdmin(data);
      }
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Supabase ได้');
    }
  }, []);

  const resetAllState = useCallback(() => {
    setProfiles([]);
    setBranches([]);
    setRounds([]);
    setStudyGroups([]);
    setTeacherMatches([]);
    setMentorMatches([]);
    setMatchRequests([]);
    setInviteCodes([]);
    setMatchHistory([]);
    setAttendance([]);
    setCorrections([]);
    setDailyLogs([]);
    setTasks([]);
    setTaskAssignments([]);
    setTasksLoadError(null);
    setLeaves([]);
    setLeaveCancellationRequests([]);
    setLeaveMessages([]);
    setLeaveHistory([]);
    setEvalCriteria([]);
    setEvaluations([]);
    setNotifications([]);
    setChatRooms([]);
    setChatMessages([]);
    setAnnouncements([]);
    setConfidentialReports([]);
    setSupervisions([]);
    setSupervisionsLoadError(null);
    setChecklist([]);
    setAuditLogs([]);
    setTicketsReady(null);
    setTicketsError(null);
    setTickets([]);
    setMyAdminPermissions([]);
    setIsAdminDelegate(false);
    setAdminPermissionsList([]);
    setAdminRoleHistory([]);
  }, []);

  const mapTicketRow = (t: Record<string, unknown>): Ticket => ({
    id: String(t.id),
    ticketNumber: String(t.ticket_number ?? ''),
    reporterId: String(t.reporter_id),
    reporterRole: (t.reporter_role as UserRole) ?? 'student',
    subject: String(t.subject ?? ''),
    category: (t.category as TicketCategory) ?? 'อื่น ๆ',
    description: String(t.description ?? ''),
    status: (t.status as TicketStatus) ?? 'pending',
    assignedAdminId: t.assigned_admin_id ? String(t.assigned_admin_id) : undefined,
    problemSummary: t.problem_summary ? String(t.problem_summary) : undefined,
    solutionDetails: t.solution_details ? String(t.solution_details) : undefined,
    resolutionMessage: t.resolution_message ? String(t.resolution_message) : undefined,
    resolvedAt: t.resolved_at ? String(t.resolved_at) : undefined,
    resolvedBy: t.resolved_by ? String(t.resolved_by) : undefined,
    closedAt: t.closed_at ? String(t.closed_at) : undefined,
    closedBy: t.closed_by ? String(t.closed_by) : undefined,
    reopenedAt: t.reopened_at ? String(t.reopened_at) : undefined,
    lastMessageAt: String(t.last_message_at ?? t.updated_at ?? t.created_at),
    createdAt: String(t.created_at),
    updatedAt: String(t.updated_at ?? t.created_at),
  });

  const isMissingTableError = (err: { code?: string; message?: string } | null | undefined) => {
    if (!err) return false;
    const code = err.code || '';
    const msg = err.message || '';
    return (
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      code === '42P01' ||
      msg.includes('schema cache') ||
      msg.includes('does not exist')
    );
  };

  const refreshTickets = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('tickets')
      .select('*')
      .order('last_message_at', { ascending: false });
    if (error) {
      if (isMissingTableError(error)) {
        setTicketsReady(false);
        setTicketsError(
          'ยังไม่พบตารางระบบร้องเรียนใน Supabase กรุณารัน supabase/migrations/0008_tickets_and_admin_permissions.sql'
        );
      } else {
        setTicketsError(error.message || 'ไม่สามารถโหลดรายการเรื่องร้องเรียนได้');
      }
      return;
    }
    setTicketsReady(true);
    setTicketsError(null);
    setTickets((data ?? []).map((row) => mapTicketRow(row as Record<string, unknown>)));
  }, []);

  const refreshAdminPermissions = useCallback(async () => {
    if (!supabase) return;
    const [myRes, listRes, histRes] = await Promise.all([
      supabase.rpc('get_my_admin_permissions'),
      supabase.from('admin_permissions').select('*').order('granted_at', { ascending: false }),
      supabase.from('admin_role_history').select('*').order('created_at', { ascending: false }).limit(100),
    ]);

    if (myRes.error && isMissingTableError(myRes.error)) {
      setMyAdminPermissions([]);
      setIsAdminDelegate(false);
      setAdminPermissionsList([]);
      setAdminRoleHistory([]);
      return;
    }

    if (myRes.data && typeof myRes.data === 'object') {
      const d = myRes.data as { is_super_admin?: boolean; is_admin_delegate?: boolean; permissions?: unknown };
      const perms = Array.isArray(d.permissions) ? (d.permissions as AdminPermissionKey[]) : [];
      setMyAdminPermissions(perms);
      setIsAdminDelegate(Boolean(d.is_admin_delegate));
    }

    if (!listRes.error) {
      setAdminPermissionsList(
        (listRes.data ?? []).map((ap: Record<string, unknown>) => ({
          userId: String(ap.user_id),
          permissions: Array.isArray(ap.permissions) ? (ap.permissions as AdminPermissionKey[]) : [],
          isActive: Boolean(ap.is_active),
          grantedBy: ap.granted_by ? String(ap.granted_by) : undefined,
          grantedAt: String(ap.granted_at),
          revokedBy: ap.revoked_by ? String(ap.revoked_by) : undefined,
          revokedAt: ap.revoked_at ? String(ap.revoked_at) : undefined,
          note: ap.note ? String(ap.note) : undefined,
          updatedAt: String(ap.updated_at ?? ap.granted_at),
        }))
      );
    }

    if (!histRes.error) {
      setAdminRoleHistory(
        (histRes.data ?? []).map((h: Record<string, unknown>) => ({
          id: String(h.id),
          targetUserId: String(h.target_user_id),
          actorId: h.actor_id ? String(h.actor_id) : undefined,
          action: (h.action as AdminRoleHistoryItem['action']) ?? 'granted',
          previousPermissions: Array.isArray(h.previous_permissions)
            ? (h.previous_permissions as AdminPermissionKey[])
            : [],
          newPermissions: Array.isArray(h.new_permissions) ? (h.new_permissions as AdminPermissionKey[]) : [],
          note: h.note ? String(h.note) : undefined,
          createdAt: String(h.created_at),
        }))
      );
    }
  }, []);

  const refreshAllData = useCallback(async () => {
    if (!supabase) return;
    setIsLoadingData(true);
    try {
      const [
        deptsRes,
        profRes,
        compRes,
        brRes,
        acadRes,
        roundsRes,
        groupsRes,
        tsmRes,
        msmRes,
        mrRes,
        invRes,
        mhRes,
        attRes,
        corrRes,
        logsRes,
        tasksRes,
        taRes,
        tsRes,
        terRes,
        leavesRes,
        critRes,
        evalRes,
        notifRes,
        roomsRes,
        msgsRes,
        annRes,
        confRes,
        supRes,
        docRes,
        audRes,
        setRes,
      ] = await Promise.all([
        supabase.from('departments').select('id, name_th'),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('companies').select('*'),
        supabase.from('company_branches').select('*').order('created_at', { ascending: false }),
        supabase.from('academic_years').select('id, year_be, semester'),
        supabase.from('internship_rounds').select('*').order('start_date', { ascending: false }),
        supabase.from('study_groups').select('*').order('created_at', { ascending: false }),
        supabase.from('teacher_student_matches').select('*'),
        supabase.from('mentor_student_matches').select('*'),
        supabase.from('match_requests').select('*').order('created_at', { ascending: false }),
        supabase.from('match_invite_codes').select('*').order('created_at', { ascending: false }),
        supabase.from('match_history').select('*').order('created_at', { ascending: false }),
        supabase.from('attendance_records').select('*').order('work_date', { ascending: false }),
        supabase.from('attendance_corrections').select('*').order('created_at', { ascending: false }),
        supabase.from('daily_logs').select('*').order('log_date', { ascending: false }),
        supabase.from('tasks').select('*').order('created_at', { ascending: false }),
        supabase.from('task_assignments').select('*').order('created_at', { ascending: false }),
        supabase.from('task_submissions').select('*').order('version_number', { ascending: true }),
        supabase.from('task_extension_requests').select('*').order('created_at', { ascending: false }),
        supabase.from('leave_requests').select('*').order('created_at', { ascending: false }),
        supabase.from('evaluation_criteria').select('*').order('sort_order', { ascending: true }),
        supabase.from('evaluations').select('*'),
        supabase.from('notifications').select('*').order('created_at', { ascending: false }),
        supabase.from('chat_rooms').select('*').order('created_at', { ascending: false }),
        supabase.from('chat_messages').select('*').order('created_at', { ascending: true }),
        supabase.from('announcements').select('*').order('published_at', { ascending: false }),
        supabase.from('confidential_reports').select('*').order('created_at', { ascending: false }),
        supabase.from('supervisions').select('*').order('scheduled_at', { ascending: false }),
        supabase.from('document_checklists').select('*').order('doc_code', { ascending: true }),
        supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('system_settings').select('key, value').eq('key', 'general').maybeSingle(),
      ]);

      const firstSchemaError = [profRes.error, deptsRes.error].find(Boolean);
      if (firstSchemaError) {
        const code = firstSchemaError.code || '';
        const msg = firstSchemaError.message || '';
        if (
          code === 'PGRST205' ||
          code === 'PGRST202' ||
          code === '42P01' ||
          msg.includes('schema cache') ||
          msg.includes('does not exist')
        ) {
          setDbSchemaReady(false);
          setDbError('ยังไม่พบตารางข้อมูลใน Supabase (กรุณารัน SQL Migrations 0001–0004)');
        } else {
          setDbError(msg);
        }
      } else {
        setDbSchemaReady(true);
        setDbError(null);
      }

      const dMap: Record<string, DepartmentName> = {};
      const dRev: Record<string, string> = {};
      (deptsRes.data ?? []).forEach((d: { id: string; name_th: DepartmentName }) => {
        dMap[d.id] = d.name_th;
        dRev[d.name_th] = d.id;
      });
      setDeptIdToName(dMap);
      setDeptNameToId(dRev);

      const compMap: Record<string, Record<string, unknown>> = {};
      (compRes.data ?? []).forEach((c: Record<string, unknown>) => {
        compMap[String(c.id)] = c;
      });

      const sgIdToCode: Record<string, string> = {};
      (groupsRes.data ?? []).forEach((g: Record<string, unknown>) => {
        sgIdToCode[String(g.id)] = String(g.room_code ?? '');
      });

      const acadMap: Record<string, string> = {};
      (acadRes.data ?? []).forEach((a: { id: string; year_be: number; semester: number }) => {
        acadMap[a.id] = `${a.semester}/${a.year_be}`;
      });

      const mappedProfiles: Profile[] = (profRes.data ?? []).map((p: Record<string, unknown>) => {
        const textGroup = p.study_group_text ? String(p.study_group_text).trim() : '';
        const legacyGroupCode = p.study_group_id ? sgIdToCode[String(p.study_group_id)] ?? '' : '';
        return {
          id: String(p.id),
          email: String(p.email ?? ''),
          role: (p.role as UserRole) ?? 'student',
          isSuperAdmin: Boolean(p.is_super_admin),
          accountStatus: (p.account_status as AccountStatus) ?? 'incomplete',
          isVerified: Boolean(p.is_verified),
          emailVerified: Boolean(p.email_verified_at),
          profileCompletion: Number(p.profile_completion ?? 0),
          fullName: String(p.full_name ?? ''),
          phone: String(p.phone ?? ''),
          avatarUrl: p.avatar_url ? String(p.avatar_url) : undefined,
          signatureDataUrl: p.signature_url ? String(p.signature_url) : undefined,
          lineId: p.line_id ? String(p.line_id) : undefined,
          studentCode: p.student_code ? String(p.student_code) : undefined,
          department: p.department_id ? dMap[String(p.department_id)] : undefined,
          studyLevel: p.study_level as StudyLevel | undefined,
          studyGroup: textGroup || legacyGroupCode || undefined,
          emergencyContactName: p.emergency_contact_name ? String(p.emergency_contact_name) : undefined,
          emergencyContactPhone: p.emergency_contact_phone ? String(p.emergency_contact_phone) : undefined,
          employeeCode: p.employee_code ? String(p.employee_code) : undefined,
          academicPosition: p.academic_position ? String(p.academic_position) : undefined,
          companyBranchId: p.company_branch_id ? String(p.company_branch_id) : undefined,
          companyNameInput: p.company_name_input ? String(p.company_name_input) : undefined,
          businessType: p.business_type ? String(p.business_type) : undefined,
          companyAddressInput: p.company_address_input ? String(p.company_address_input) : undefined,
          jobTitle: p.job_title ? String(p.job_title) : undefined,
          adminReviewNote: p.admin_review_note ? String(p.admin_review_note) : undefined,
          createdAt: String(p.created_at ?? new Date().toISOString()),
        };
      });
      setProfiles(mappedProfiles);

      const pName = (id?: unknown) =>
        mappedProfiles.find((u) => u.id === String(id ?? ''))?.fullName ?? '';

      setBranches(
        (brRes.data ?? []).map((b: Record<string, unknown>) => {
          const comp = compMap[String(b.company_id)] ?? {};
          const rawLat = b.latitude !== null && b.latitude !== undefined ? Number(b.latitude) : null;
          const rawLng = b.longitude !== null && b.longitude !== undefined ? Number(b.longitude) : null;
          const isZero =
            rawLat !== null && rawLng !== null && Math.abs(rawLat) < 0.0001 && Math.abs(rawLng) < 0.0001;
          return {
            id: String(b.id),
            companyId: String(b.company_id),
            companyName: String(comp.name ?? ''),
            businessType: comp.business_type ? String(comp.business_type) : undefined,
            branchName: String(b.branch_name ?? ''),
            address: String(b.address ?? ''),
            province: String(b.province ?? 'กรุงเทพมหานคร'),
            latitude: rawLat !== null && !isZero ? rawLat : null,
            longitude: rawLng !== null && !isZero ? rawLng : null,
            geofenceRadiusM: Number(b.geofence_radius_meters ?? b.geofence_radius_m ?? 100),
            phone: String(b.phone ?? ''),
            approvalStatus: (comp.approval_status as CompanyBranch['approvalStatus']) ?? 'approved',
            reviewNote: comp.review_note ? String(comp.review_note) : undefined,
            locationVerified: Boolean(b.location_verified),
            locationUpdatedAt: b.location_updated_at ? String(b.location_updated_at) : undefined,
            locationUpdatedBy: b.location_updated_by ? String(b.location_updated_by) : undefined,
            createdBy: comp.created_by ? String(comp.created_by) : undefined,
          };
        })
      );

      // Load company join requests safely (table added in migration 0010)
      supabase
        .from('company_join_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .then(({ data: jrData, error: jrErr }) => {
          if (!jrErr && jrData) {
            setCompanyJoinRequests(
              jrData.map((r: Record<string, unknown>) => ({
                id: String(r.id),
                requesterId: String(r.requester_id),
                companyId: String(r.company_id),
                companyBranchId: String(r.company_branch_id),
                jobTitle: r.job_title ? String(r.job_title) : undefined,
                note: r.note ? String(r.note) : undefined,
                status: (r.status as CompanyJoinRequest['status']) ?? 'pending',
                reviewNote: r.review_note ? String(r.review_note) : undefined,
                createdAt: String(r.created_at),
              }))
            );
          }
        });

      setRounds(
        (roundsRes.data ?? []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          name: String(r.name),
          academicYear: acadMap[String(r.academic_year_id)] ?? '',
          startDate: String(r.start_date),
          endDate: String(r.end_date),
          requiredHours: Number(r.required_hours ?? 320),
          isClosed: Boolean(r.is_closed),
        }))
      );

      setStudyGroups(
        (groupsRes.data ?? []).map((g: Record<string, unknown>) => ({
          id: String(g.id),
          department: dMap[String(g.department_id)] ?? 'เทคโนโลยีธุรกิจดิจิทัล',
          level: g.level as StudyLevel,
          roomCode: String(g.room_code),
          year: acadMap[String(g.academic_year_id)] ?? '',
        }))
      );

      setTeacherMatches(
        (tsmRes.data ?? []).map((m: Record<string, unknown>) => ({
          id: String(m.id),
          teacherId: String(m.teacher_id),
          studentId: String(m.student_id),
          roundId: String(m.round_id),
          status: m.status as TeacherMatch['status'],
          startedAt: String(m.started_at),
          endedAt: m.ended_at ? String(m.ended_at) : undefined,
          endReason: m.end_reason ? String(m.end_reason) : undefined,
        }))
      );

      setMentorMatches(
        (msmRes.data ?? []).map((m: Record<string, unknown>) => {
          const isCfg = Boolean(m.schedule_configured ?? m.is_schedule_configured);
          const rawHolidays = Array.isArray(m.holiday_days)
            ? (m.holiday_days as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
            : [];
          return {
            id: String(m.id),
            mentorId: String(m.mentor_id),
            studentId: String(m.student_id),
            companyBranchId: String(m.company_branch_id),
            roundId: String(m.round_id),
            status: m.status as MentorMatch['status'],
            shiftType: (m.shift_type as ShiftType) ?? 'normal',
            workStartTime: String(m.work_start_time ?? '08:30').slice(0, 5),
            workEndTime: String(m.work_end_time ?? '16:30').slice(0, 5),
            breakMinutes: Number(m.break_minutes ?? 60),
            breakStartTime: m.break_start_time ? String(m.break_start_time).slice(0, 5) : '12:00',
            breakEndTime: m.break_end_time ? String(m.break_end_time).slice(0, 5) : '13:00',
            lateGraceMinutes: m.late_grace_minutes !== null && m.late_grace_minutes !== undefined ? Number(m.late_grace_minutes) : 15,
            holidayDays: rawHolidays.length > 0 ? rawHolidays : isCfg ? [] : [0, 6],
            isScheduleConfigured: isCfg,
            startedAt: String(m.started_at),
            endedAt: m.ended_at ? String(m.ended_at) : undefined,
            endReason: m.end_reason ? String(m.end_reason) : undefined,
          };
        })
      );

      setMatchRequests(
        (mrRes.data ?? []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          matchType: r.match_type as MatchType,
          requesterId: String(r.requester_id),
          targetId: String(r.target_id),
          studentId: String(r.student_id),
          companyBranchId: r.company_branch_id ? String(r.company_branch_id) : undefined,
          roundId: String(r.round_id),
          status: r.status as MatchRequest['status'],
          message: String(r.message ?? ''),
          responseNote: r.response_note ? String(r.response_note) : undefined,
          createdAt: String(r.created_at),
        }))
      );

      setInviteCodes(
        (invRes.data ?? []).map((i: Record<string, unknown>) => ({
          id: String(i.id),
          code: String(i.code),
          matchType: i.match_type as MatchType,
          ownerId: String(i.owner_id),
          companyBranchId: i.company_branch_id ? String(i.company_branch_id) : undefined,
          roundId: String(i.round_id),
          expiresAt: String(i.expires_at),
          usedCount: Number(i.used_count ?? 0),
          maxUses: Number(i.max_uses ?? 20),
          isActive: Boolean(i.is_active),
        }))
      );

      setMatchHistory(
        (mhRes.data ?? []).map((h: Record<string, unknown>) => ({
          id: String(h.id),
          matchType: h.match_type as MatchType,
          studentId: String(h.student_id),
          partnerName: pName(h.partner_id),
          action: h.action as MatchHistoryItem['action'],
          note: String(h.note ?? ''),
          actorName: pName(h.actor_id),
          createdAt: String(h.created_at),
        }))
      );

      setAttendance(
        (attRes.data ?? []).map((a: Record<string, unknown>) => ({
          id: String(a.id),
          studentId: String(a.student_id),
          mentorMatchId: String(a.mentor_match_id),
          roundId: String(a.round_id),
          companyBranchId: a.company_branch_id ? String(a.company_branch_id) : undefined,
          workDate: String(a.work_date),
          shiftType: (a.shift_type as ShiftType) ?? 'normal',
          checkInAt: a.check_in_at ? String(a.check_in_at) : undefined,
          checkOutAt: a.check_out_at ? String(a.check_out_at) : undefined,
          checkInLat: a.check_in_lat !== null && a.check_in_lat !== undefined ? Number(a.check_in_lat) : undefined,
          checkInLng: a.check_in_lng !== null && a.check_in_lng !== undefined ? Number(a.check_in_lng) : undefined,
          checkInAccuracyM:
            a.check_in_accuracy_m !== null && a.check_in_accuracy_m !== undefined
              ? Number(a.check_in_accuracy_m)
              : undefined,
          checkOutLat: a.check_out_lat !== null && a.check_out_lat !== undefined ? Number(a.check_out_lat) : undefined,
          checkOutLng: a.check_out_lng !== null && a.check_out_lng !== undefined ? Number(a.check_out_lng) : undefined,
          checkOutAccuracyM:
            a.check_out_accuracy_m !== null && a.check_out_accuracy_m !== undefined
              ? Number(a.check_out_accuracy_m)
              : undefined,
          companyLat: a.company_lat !== null && a.company_lat !== undefined ? Number(a.company_lat) : undefined,
          companyLng: a.company_lng !== null && a.company_lng !== undefined ? Number(a.company_lng) : undefined,
          allowedRadiusM:
            a.allowed_radius_m !== null && a.allowed_radius_m !== undefined
              ? Number(a.allowed_radius_m)
              : undefined,
          distanceM:
            a.check_in_distance_m !== null && a.check_in_distance_m !== undefined
              ? Number(a.check_in_distance_m)
              : undefined,
          checkoutDistanceM:
            a.checkout_distance_m !== null && a.checkout_distance_m !== undefined
              ? Number(a.checkout_distance_m)
              : undefined,
          isWithinGeofence:
            typeof a.is_within_geofence === 'boolean' ? a.is_within_geofence : undefined,
          locationWarning: a.location_warning ? String(a.location_warning) : undefined,
          isOffsite: Boolean(a.is_offsite),
          offsiteReason: a.offsite_reason ? String(a.offsite_reason) : undefined,
          workMode: a.work_mode ? (a.work_mode as WorkMode) : undefined,
          workModeDetail: a.work_mode_detail ? String(a.work_mode_detail) : undefined,
          locationName: a.location_name ? String(a.location_name) : undefined,
          province: a.province ? String(a.province) : undefined,
          taskDetail: a.task_detail ? String(a.task_detail) : undefined,
          gpsUnavailable: Boolean(a.gps_unavailable),
          gpsUnavailableReason: a.gps_unavailable_reason ? String(a.gps_unavailable_reason) : undefined,
          proofPath: a.proof_path ? String(a.proof_path) : undefined,
          proofName: a.proof_name ? String(a.proof_name) : undefined,
          proofMime: a.proof_mime ? String(a.proof_mime) : undefined,
          isCheckoutOffsite: Boolean(a.is_checkout_offsite),
          checkoutWorkMode: a.checkout_work_mode ? (a.checkout_work_mode as WorkMode) : undefined,
          checkoutWorkModeDetail: a.checkout_work_mode_detail ? String(a.checkout_work_mode_detail) : undefined,
          checkoutLocationName: a.checkout_location_name ? String(a.checkout_location_name) : undefined,
          checkoutProvince: a.checkout_province ? String(a.checkout_province) : undefined,
          checkoutTaskDetail: a.checkout_task_detail ? String(a.checkout_task_detail) : undefined,
          checkoutOffsiteReason: a.checkout_offsite_reason ? String(a.checkout_offsite_reason) : undefined,
          checkoutProofPath: a.checkout_proof_path ? String(a.checkout_proof_path) : undefined,
          checkoutProofName: a.checkout_proof_name ? String(a.checkout_proof_name) : undefined,
          checkoutProofMime: a.checkout_proof_mime ? String(a.checkout_proof_mime) : undefined,
          checkoutGpsUnavailable: Boolean(a.checkout_gps_unavailable),
          checkoutGpsUnavailableReason: a.checkout_gps_unavailable_reason
            ? String(a.checkout_gps_unavailable_reason)
            : undefined,
          checkoutApprovalStatus: a.checkout_approval_status
            ? (a.checkout_approval_status as AttendanceRecord['checkoutApprovalStatus'])
            : undefined,
          offsiteMissionId: a.offsite_mission_id ? String(a.offsite_mission_id) : undefined,
          breakMinutes: Number(a.break_minutes ?? 60),
          breakMinutesApplied:
            a.break_minutes_applied !== null && a.break_minutes_applied !== undefined
              ? Number(a.break_minutes_applied)
              : undefined,
          actualMinutes:
            a.actual_minutes !== null && a.actual_minutes !== undefined ? Number(a.actual_minutes) : undefined,
          netMinutes: a.net_minutes !== null && a.net_minutes !== undefined ? Number(a.net_minutes) : undefined,
          scheduledMinutes:
            a.scheduled_minutes !== null && a.scheduled_minutes !== undefined
              ? Number(a.scheduled_minutes)
              : undefined,
          approvedMinutes:
            a.approved_minutes !== null && a.approved_minutes !== undefined ? Number(a.approved_minutes) : undefined,
          pendingMinutes:
            a.pending_minutes !== null && a.pending_minutes !== undefined ? Number(a.pending_minutes) : undefined,
          overtimeMinutes:
            a.overtime_minutes !== null && a.overtime_minutes !== undefined ? Number(a.overtime_minutes) : undefined,
          isOutsideSchedule: Boolean(a.is_outside_schedule),
          scheduledStartTime: a.scheduled_start_time ? String(a.scheduled_start_time).slice(0, 5) : undefined,
          scheduledEndTime: a.scheduled_end_time ? String(a.scheduled_end_time).slice(0, 5) : undefined,
          breakStartTime: a.break_start_time ? String(a.break_start_time).slice(0, 5) : undefined,
          breakEndTime: a.break_end_time ? String(a.break_end_time).slice(0, 5) : undefined,
          netHours: Number(a.net_hours ?? 0),
          status: (a.status as AttendanceRecord['status']) ?? 'present',
          approvalStatus: a.approval_status
            ? (a.approval_status as AttendanceRecord['approvalStatus'])
            : undefined,
          mentorNote: a.mentor_note ? String(a.mentor_note) : undefined,
          approvedBy: a.approved_by ? String(a.approved_by) : undefined,
          approvedAt: a.approved_at ? String(a.approved_at) : undefined,
          teacherAcknowledged: Boolean(a.teacher_acknowledged),
          teacherAcknowledgedAt: a.teacher_acknowledged_at ? String(a.teacher_acknowledged_at) : undefined,
          teacherComment: a.teacher_comment ? String(a.teacher_comment) : undefined,
        }))
      );

      setCorrections(
        (corrRes.data ?? []).map((c: Record<string, unknown>) => ({
          id: String(c.id),
          studentId: String(c.student_id),
          mentorId: String(c.mentor_id),
          workDate: String(c.work_date),
          requestedCheckIn: String(c.requested_check_in),
          requestedCheckOut: String(c.requested_check_out),
          reason: String(c.reason ?? ''),
          status: (c.status as ReviewStatus) ?? 'submitted',
          mentorNote: c.mentor_note ? String(c.mentor_note) : undefined,
          createdAt: String(c.created_at),
        }))
      );

      setDailyLogs(
        (logsRes.data ?? []).map((l: Record<string, unknown>) => ({
          id: String(l.id),
          studentId: String(l.student_id),
          mentorId: l.mentor_id ? String(l.mentor_id) : undefined,
          roundId: String(l.round_id),
          logDate: String(l.log_date),
          summary: String(l.summary ?? ''),
          skillsLearned: String(l.skills_learned ?? ''),
          problems: String(l.problems ?? ''),
          solutions: String(l.solutions ?? ''),
          attachmentNames: Array.isArray(l.attachments) ? (l.attachments as string[]) : [],
          studentSignature: l.student_signature_url ? String(l.student_signature_url) : undefined,
          mentorSignature: l.mentor_signature_url ? String(l.mentor_signature_url) : undefined,
          status: (l.status as ReviewStatus) ?? 'draft',
          mentorFeedback: l.mentor_feedback ? String(l.mentor_feedback) : undefined,
          revisionNumber: Number(l.revision_number ?? 1),
          revisions: [],
          updatedAt: String(l.updated_at),
        }))
      );

      const taskErr = [tasksRes.error, taRes.error].find(Boolean);
      if (taskErr) {
        console.warn('tasks fetch error:', taskErr.message);
        setTasksLoadError(taskErr.message);
      } else {
        setTasksLoadError(null);
      }

      const parseStorageRef = (
        rawPathInput: string,
        rawBucketInput: string
      ): { path: string; bucket?: TaskAttachment['bucket'] } => {
        let p = rawPathInput.trim().replace(/^\/+/, '');
        let b: TaskAttachment['bucket'] =
          rawBucketInput === 'task-attachments' || rawBucketInput === 'task-submissions'
            ? rawBucketInput
            : undefined;
        // Handle full legacy Supabase Storage URLs if any were stored
        const urlMatch = p.match(/\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/?#]+)\/([^?#]+)/i);
        if (urlMatch) {
          const matchedBucket = urlMatch[1];
          if (matchedBucket === 'task-attachments' || matchedBucket === 'task-submissions') {
            b = matchedBucket;
          }
          p = urlMatch[2].replace(/^\/+/, '');
        }
        // Strip redundant bucket prefix if accidentally stored inside path
        if (p.startsWith('task-submissions/')) {
          b = b ?? 'task-submissions';
          p = p.slice('task-submissions/'.length).replace(/^\/+/, '');
        } else if (p.startsWith('task-attachments/')) {
          b = b ?? 'task-attachments';
          p = p.slice('task-attachments/'.length).replace(/^\/+/, '');
        }
        return { path: p, bucket: b };
      };

      const normalizeTaskAttachments = (raw: unknown): TaskAttachment[] => {
        if (!Array.isArray(raw)) return [];
        return raw
          .map((item): TaskAttachment | null => {
            if (typeof item === 'string' && item.trim()) {
              const trimmed = item.trim();
              const isLikelyPath = trimmed.includes('/') && !/^https?:\/\//i.test(trimmed);
              const parsed = isLikelyPath ? parseStorageRef(trimmed, '') : null;
              const baseName = trimmed.split('/').pop() || trimmed;
              return { name: baseName, path: parsed?.path || undefined, bucket: parsed?.bucket };
            }
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const rawPath = String(
                obj.path ?? obj.file_path ?? obj.storagePath ?? obj.storage_path ?? ''
              ).trim();
              const rawBucket = String(obj.bucket ?? obj.bucket_name ?? '').trim();
              const parsed = rawPath ? parseStorageRef(rawPath, rawBucket) : { path: '', bucket: undefined };
              const explicitBucket: TaskAttachment['bucket'] =
                rawBucket === 'task-attachments' || rawBucket === 'task-submissions'
                  ? rawBucket
                  : parsed.bucket;
              const name = String(
                obj.name ?? obj.fileName ?? obj.file_name ?? (parsed.path ? parsed.path.split('/').pop() : '') ?? ''
              ).trim();
              if (!name && !parsed.path) return null;
              const mimeRaw = String(obj.mime ?? obj.contentType ?? obj.content_type ?? obj.type ?? '').trim();
              const sizeRaw = obj.size ?? obj.file_size;
              return {
                path: parsed.path || undefined,
                bucket: explicitBucket,
                name: name || parsed.path.split('/').pop() || 'ไฟล์แนบ',
                mime: mimeRaw || undefined,
                size:
                  sizeRaw !== undefined && sizeRaw !== null && Number.isFinite(Number(sizeRaw))
                    ? Number(sizeRaw)
                    : undefined,
              };
            }
            return null;
          })
          .filter((x): x is TaskAttachment => Boolean(x));
      };

      const assignedIdsByTask = new Map<string, string[]>();
      (taRes.data ?? []).forEach((ta: Record<string, unknown>) => {
        const tid = String(ta.task_id);
        const sid = String(ta.student_id);
        const arr = assignedIdsByTask.get(tid) ?? [];
        if (!arr.includes(sid)) arr.push(sid);
        assignedIdsByTask.set(tid, arr);
      });

      const normalizeTaskLinks = (raw: unknown, fallbackUrl?: unknown): TaskLinkItem[] => {
        const result: TaskLinkItem[] = [];
        if (Array.isArray(raw)) {
          raw.forEach((item) => {
            if (typeof item === 'string' && /^https?:\/\//i.test(item.trim())) {
              result.push({ url: item.trim(), label: item.trim() });
            } else if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const url = String(obj.url ?? '').trim();
              if (/^https?:\/\//i.test(url)) {
                const label = obj.label ? String(obj.label).trim() : '';
                result.push({ url, label: label || url });
              }
            }
          });
        }
        const legacy = fallbackUrl ? String(fallbackUrl).trim() : '';
        if (result.length === 0 && /^https?:\/\//i.test(legacy)) {
          result.push({ url: legacy, label: legacy });
        }
        return result;
      };

      const versionsByAssignment = new Map<string, TaskSubmissionVersion[]>();
      if (tsRes.error) {
        console.warn('task_submissions fetch error:', tsRes.error.message);
        setTasksLoadError((prev) =>
          prev ? prev : `ไม่สามารถโหลดข้อมูลผลงานที่ส่งได้ (task_submissions): ${tsRes.error.message}`
        );
      } else {
        (tsRes.data ?? []).forEach((s: Record<string, unknown>) => {
          const aid = String(s.assignment_id);
          const files = normalizeTaskAttachments(s.files);
          const feedbackAttachments = normalizeTaskAttachments(s.feedback_attachments);
          const submissionLinks = normalizeTaskLinks(s.submission_links, s.submission_url);
          const feedbackLinks = normalizeTaskLinks(s.feedback_links);
          const raRaw = String(s.review_action ?? '').trim();
          const reviewAction =
            raRaw === 'approved' || raRaw === 'revision_requested' || raRaw === 'info_requested'
              ? raRaw
              : undefined;
          const arr = versionsByAssignment.get(aid) ?? [];
          arr.push({
            id: s.id ? String(s.id) : undefined,
            versionNumber: Number(s.version_number ?? 1),
            note: String(s.note ?? ''),
            submissionUrl: s.submission_url ? String(s.submission_url) : submissionLinks[0]?.url,
            submissionLinks,
            files,
            fileNames: files.map((f) => f.name),
            isLate: Boolean(s.is_late),
            submittedAt: String(s.submitted_at ?? s.created_at ?? new Date().toISOString()),
            score: s.score !== null && s.score !== undefined ? Number(s.score) : undefined,
            feedback: s.feedback ? String(s.feedback) : undefined,
            feedbackAttachments,
            feedbackLinks,
            reviewedBy: s.reviewed_by ? String(s.reviewed_by) : undefined,
            reviewedAt: s.reviewed_at ? String(s.reviewed_at) : undefined,
            reviewAction,
            status: (s.status as ReviewStatus) ?? 'submitted',
          });
          versionsByAssignment.set(aid, arr);
        });
      }

      const extByAssignment = new Map<string, TaskExtensionRequest[]>();
      if (terRes.error) {
        console.warn('task_extension_requests fetch error:', terRes.error.message);
      } else {
        (terRes.data ?? []).forEach((e: Record<string, unknown>) => {
          const aid = String(e.assignment_id);
          const arr = extByAssignment.get(aid) ?? [];
          arr.push({
            id: e.id ? String(e.id) : undefined,
            requestedDueAt: String(e.requested_due_at),
            reason: String(e.reason ?? ''),
            status: (e.status as ReviewStatus) ?? 'submitted',
            mentorNote: e.mentor_note ? String(e.mentor_note) : undefined,
            reviewerId: e.reviewer_id ? String(e.reviewer_id) : undefined,
            reviewedAt: e.reviewed_at ? String(e.reviewed_at) : undefined,
            createdAt: e.created_at ? String(e.created_at) : undefined,
          });
          extByAssignment.set(aid, arr);
        });
      }

      const allFormats: TaskSubmissionFormat[] = [
        'text',
        'image',
        'pdf',
        'word',
        'excel',
        'powerpoint',
        'txt',
        'zip',
        'link',
      ];

      setTasks(
        (tasksRes.data ?? []).map((t: Record<string, unknown>) => {
          const tid = String(t.id);
          const stuIds = assignedIdsByTask.get(tid) ?? [];
          const rawFormats = Array.isArray(t.allowed_formats)
            ? (t.allowed_formats as string[]).filter((f): f is TaskSubmissionFormat =>
                allFormats.includes(f as TaskSubmissionFormat)
              )
            : allFormats;
          const ownerRoleRaw = String(t.owner_role ?? '').toLowerCase();
          return {
            id: tid,
            mentorId: String(t.mentor_id),
            ownerRole: ownerRoleRaw === 'teacher' ? 'teacher' : 'mentor',
            roundId: String(t.round_id),
            title: String(t.title),
            description: String(t.description ?? ''),
            priority: (t.priority as TaskItem['priority']) ?? 'medium',
            assignmentMode:
              String(t.assignment_mode ?? '') === 'group' || stuIds.length > 1 ? 'group' : 'individual',
            groupName: t.group_name ? String(t.group_name) : undefined,
            dueAt: String(t.due_at),
            maxScore: Number(t.max_score ?? 10),
            allowedFormats: rawFormats.length > 0 ? rawFormats : allFormats,
            allowResubmission: t.allow_resubmission !== false,
            attachments: normalizeTaskAttachments(t.attachments),
            assignedStudentIds: stuIds,
            createdAt: String(t.created_at),
          };
        })
      );

      setTaskAssignments(
        (taRes.data ?? []).map((ta: Record<string, unknown>) => {
          const aid = String(ta.id);
          const exts = extByAssignment.get(aid) ?? [];
          const pendingOrLatestExt = exts.find((x) => x.status === 'submitted') ?? exts[0];
          const versions = (versionsByAssignment.get(aid) ?? []).sort(
            (a, b) => a.versionNumber - b.versionNumber
          );
          return {
            id: aid,
            taskId: String(ta.task_id),
            studentId: String(ta.student_id),
            status: (ta.status as TaskAssignment['status']) ?? 'assigned',
            extendedDueAt: ta.extended_due_at ? String(ta.extended_due_at) : undefined,
            latestScore:
              ta.latest_score !== null && ta.latest_score !== undefined
                ? Number(ta.latest_score)
                : undefined,
            versions,
            extensionRequest: pendingOrLatestExt,
            extensionRequests: exts,
            createdAt: ta.created_at ? String(ta.created_at) : undefined,
            updatedAt: ta.updated_at ? String(ta.updated_at) : undefined,
          };
        })
      );

      setLeaves(
        (leavesRes.data ?? []).map((lv: Record<string, unknown>) => ({
          id: String(lv.id),
          studentId: String(lv.student_id),
          mentorId: lv.mentor_id ? String(lv.mentor_id) : undefined,
          teacherId: lv.teacher_id ? String(lv.teacher_id) : undefined,
          roundId: String(lv.round_id),
          leaveType: ((lv.leave_type as LeaveType) ?? 'sick'),
          durationType: (lv.duration_type as LeaveRequest['durationType']) ?? 'full_day',
          startDate: String(lv.start_date),
          endDate: String(lv.end_date),
          reason: String(lv.reason ?? ''),
          contactInfo: lv.contact_info ? String(lv.contact_info) : undefined,
          leaveDays: lv.leave_days !== null && lv.leave_days !== undefined ? Number(lv.leave_days) : undefined,
          leaveHours: lv.leave_hours !== null && lv.leave_hours !== undefined ? Number(lv.leave_hours) : undefined,
          evidencePath: lv.evidence_path ? String(lv.evidence_path) : undefined,
          evidenceName: lv.evidence_file_name
            ? String(lv.evidence_file_name)
            : lv.evidence_path
            ? String(lv.evidence_path)
            : undefined,
          evidenceMimeType: lv.evidence_mime_type ? String(lv.evidence_mime_type) : undefined,
          evidenceFileSize: lv.evidence_file_size ? Number(lv.evidence_file_size) : undefined,
          mentorStatus: (lv.mentor_status as ReviewStatus) ?? 'submitted',
          mentorNote: lv.mentor_note ? String(lv.mentor_note) : undefined,
          mentorReviewedAt: lv.mentor_reviewed_at ? String(lv.mentor_reviewed_at) : undefined,
          teacherAcknowledged: Boolean(lv.teacher_acknowledged),
          teacherAcknowledgedAt: lv.teacher_acknowledged_at ? String(lv.teacher_acknowledged_at) : undefined,
          teacherComment: lv.teacher_comment ? String(lv.teacher_comment) : undefined,
          isCancelled: Boolean(lv.is_cancelled),
          cancelledAt: lv.cancelled_at ? String(lv.cancelled_at) : undefined,
          cancelRequestStatus: (lv.cancel_request_status as LeaveRequest['cancelRequestStatus']) ?? (lv.is_cancelled ? 'approved' : 'none'),
          activeCancelRequestId: lv.active_cancel_request_id ? String(lv.active_cancel_request_id) : undefined,
          hasAttendanceConflict: Boolean(lv.has_attendance_conflict),
          conflictNote: lv.conflict_note ? String(lv.conflict_note) : undefined,
          createdAt: String(lv.created_at),
        }))
      );

      // Load optional leave_messages & leave_status_history gracefully (works even before 0013 is run)
      const [leaveMsgRes, leaveHistRes] = await Promise.all([
        supabase.from('leave_messages').select('*').order('created_at', { ascending: true }),
        supabase.from('leave_status_history').select('*').order('created_at', { ascending: true }),
      ]);
      if (!leaveMsgRes.error) {
        setLeaveMessages(
          (leaveMsgRes.data ?? []).map((m: Record<string, unknown>) => ({
            id: String(m.id),
            leaveId: String(m.leave_id),
            senderId: String(m.sender_id),
            senderRole: String(m.sender_role ?? ''),
            body: String(m.body ?? ''),
            attachmentPath: m.attachment_path ? String(m.attachment_path) : undefined,
            attachmentName: m.attachment_name ? String(m.attachment_name) : undefined,
            attachmentMime: m.attachment_mime ? String(m.attachment_mime) : undefined,
            attachmentSize: m.attachment_size ? Number(m.attachment_size) : undefined,
            createdAt: String(m.created_at),
          }))
        );
      }
      if (!leaveHistRes.error) {
        setLeaveHistory(
          (leaveHistRes.data ?? []).map((h: Record<string, unknown>) => ({
            id: String(h.id),
            leaveId: String(h.leave_id),
            actorId: h.actor_id ? String(h.actor_id) : undefined,
            eventType: String(h.event_type ?? ''),
            oldStatus: h.old_status ? String(h.old_status) : undefined,
            newStatus: h.new_status ? String(h.new_status) : undefined,
            note: h.note ? String(h.note) : undefined,
            createdAt: String(h.created_at),
          }))
        );
      }

      // Load optional leave_cancellation_requests gracefully (works even before 0016 is run)
      const leaveCancelRes = await supabase
        .from('leave_cancellation_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (leaveCancelRes.error) {
        console.warn('leave_cancellation_requests fetch error:', leaveCancelRes.error.message);
      } else {
        setLeaveCancellationRequests(
          (leaveCancelRes.data ?? []).map((c: Record<string, unknown>) => ({
            id: String(c.id),
            leaveId: String(c.leave_id),
            studentId: String(c.student_id),
            mentorId: c.mentor_id ? String(c.mentor_id) : undefined,
            teacherId: c.teacher_id ? String(c.teacher_id) : undefined,
            originalMentorStatus: String(c.original_mentor_status ?? 'submitted'),
            reason: c.reason ? String(c.reason) : undefined,
            evidencePath: c.evidence_path ? String(c.evidence_path) : undefined,
            evidenceName: c.evidence_name ? String(c.evidence_name) : undefined,
            evidenceMime: c.evidence_mime ? String(c.evidence_mime) : undefined,
            evidenceSize: c.evidence_size ? Number(c.evidence_size) : undefined,
            status: (c.status as LeaveCancellationRequest['status']) ?? 'pending',
            reviewerId: c.reviewer_id ? String(c.reviewer_id) : undefined,
            reviewNote: c.review_note ? String(c.review_note) : undefined,
            reviewAttachmentPath: c.review_attachment_path ? String(c.review_attachment_path) : undefined,
            reviewAttachmentName: c.review_attachment_name ? String(c.review_attachment_name) : undefined,
            reviewAttachmentMime: c.review_attachment_mime ? String(c.review_attachment_mime) : undefined,
            reviewAttachmentSize: c.review_attachment_size ? Number(c.review_attachment_size) : undefined,
            reviewedAt: c.reviewed_at ? String(c.reviewed_at) : undefined,
            teacherAcknowledged: Boolean(c.teacher_acknowledged),
            teacherAcknowledgedAt: c.teacher_acknowledged_at ? String(c.teacher_acknowledged_at) : undefined,
            teacherComment: c.teacher_comment ? String(c.teacher_comment) : undefined,
            createdAt: String(c.created_at),
            updatedAt: String(c.updated_at ?? c.created_at),
          }))
        );
      }

      // Load optional migration-0014 tables gracefully (works even before 0014 is run)
      const [specRes, missRes, missStuRes, attMsgRes, attHistRes] = await Promise.all([
        supabase.from('company_special_days').select('*').order('day_date', { ascending: true }),
        supabase.from('offsite_missions').select('*').order('start_date', { ascending: false }),
        supabase.from('offsite_mission_students').select('mission_id, student_id'),
        supabase.from('attendance_messages').select('*').order('created_at', { ascending: true }),
        supabase.from('attendance_history').select('*').order('created_at', { ascending: true }),
      ]);
      if (!specRes.error) {
        setSpecialDays(
          (specRes.data ?? []).map((s: Record<string, unknown>) => ({
            id: String(s.id),
            companyBranchId: String(s.company_branch_id),
            mentorMatchId: s.mentor_match_id ? String(s.mentor_match_id) : undefined,
            dayDate: String(s.day_date),
            dayType: (s.day_type as 'holiday' | 'working') ?? 'holiday',
            title: String(s.title ?? ''),
            note: s.note ? String(s.note) : undefined,
            createdBy: s.created_by ? String(s.created_by) : undefined,
            createdAt: String(s.created_at),
          }))
        );
      }
      if (!missRes.error) {
        const stuByMission = new Map<string, string[]>();
        if (!missStuRes.error) {
          (missStuRes.data ?? []).forEach((ms: Record<string, unknown>) => {
            const mId = String(ms.mission_id);
            const list = stuByMission.get(mId) ?? [];
            list.push(String(ms.student_id));
            stuByMission.set(mId, list);
          });
        }
        setOffsiteMissions(
          (missRes.data ?? []).map((m: Record<string, unknown>) => ({
            id: String(m.id),
            mentorId: String(m.mentor_id),
            companyBranchId: String(m.company_branch_id),
            roundId: String(m.round_id),
            title: String(m.title ?? ''),
            description: String(m.description ?? ''),
            startDate: String(m.start_date),
            endDate: String(m.end_date),
            workStartTime: String(m.work_start_time ?? '08:30').slice(0, 5),
            workEndTime: String(m.work_end_time ?? '16:30').slice(0, 5),
            breakMinutes: Number(m.break_minutes ?? 60),
            breakStartTime: String(m.break_start_time ?? '12:00').slice(0, 5),
            breakEndTime: String(m.break_end_time ?? '13:00').slice(0, 5),
            locationName: String(m.location_name ?? ''),
            province: String(m.province ?? ''),
            latitude: m.latitude !== null && m.latitude !== undefined ? Number(m.latitude) : null,
            longitude: m.longitude !== null && m.longitude !== undefined ? Number(m.longitude) : null,
            geofenceRadiusM: Number(m.geofence_radius_m ?? 200),
            responsiblePerson: String(m.responsible_person ?? ''),
            docPath: m.doc_path ? String(m.doc_path) : undefined,
            docName: m.doc_name ? String(m.doc_name) : undefined,
            docMime: m.doc_mime ? String(m.doc_mime) : undefined,
            status: (m.status as OffsiteMission['status']) ?? 'active',
            studentIds: stuByMission.get(String(m.id)) ?? [],
            createdAt: String(m.created_at),
          }))
        );
      }
      if (!attMsgRes.error) {
        setAttendanceMessages(
          (attMsgRes.data ?? []).map((m: Record<string, unknown>) => ({
            id: String(m.id),
            attendanceId: String(m.attendance_id),
            senderId: String(m.sender_id),
            senderRole: String(m.sender_role ?? ''),
            body: String(m.body ?? ''),
            attachmentPath: m.attachment_path ? String(m.attachment_path) : undefined,
            attachmentName: m.attachment_name ? String(m.attachment_name) : undefined,
            attachmentMime: m.attachment_mime ? String(m.attachment_mime) : undefined,
            createdAt: String(m.created_at),
          }))
        );
      }
      if (!attHistRes.error) {
        setAttendanceHistory(
          (attHistRes.data ?? []).map((h: Record<string, unknown>) => ({
            id: String(h.id),
            attendanceId: String(h.attendance_id),
            actorId: h.actor_id ? String(h.actor_id) : undefined,
            eventType: String(h.event_type ?? ''),
            note: h.note ? String(h.note) : undefined,
            meta: (h.meta as Record<string, unknown>) ?? undefined,
            createdAt: String(h.created_at),
          }))
        );
      }

      setEvalCriteria(
        (critRes.data ?? []).map((c: Record<string, unknown>) => ({
          id: String(c.id),
          evaluatorRole: (c.evaluator_role as 'mentor' | 'teacher') ?? 'mentor',
          category: String(c.category),
          title: String(c.title),
          maxScore: Number(c.max_score ?? 10),
          isActive: Boolean(c.is_active),
        }))
      );

      setEvaluations(
        (evalRes.data ?? []).map((e: Record<string, unknown>) => ({
          id: String(e.id),
          studentId: String(e.student_id),
          evaluatorId: String(e.evaluator_id),
          evaluatorRole: (e.evaluator_role as 'mentor' | 'teacher') ?? 'mentor',
          roundId: String(e.round_id),
          scores: {},
          totalScore: Number(e.total_score ?? 0),
          maxPossibleScore: Number(e.max_possible_score ?? 100),
          percentage: Number(e.percentage ?? 0),
          resultLabel: String(e.result_label ?? ''),
          comments: String(e.comments ?? ''),
          signatureDataUrl: e.signature_url ? String(e.signature_url) : undefined,
          isFinalized: Boolean(e.is_finalized),
          updatedAt: String(e.updated_at),
        }))
      );

      setNotifications(
        (notifRes.data ?? []).map((n: Record<string, unknown>) => ({
          id: String(n.id),
          userId: String(n.user_id),
          title: String(n.title),
          body: String(n.body),
          category: (n.category as NotificationItem['category']) ?? 'system',
          isRead: Boolean(n.is_read),
          createdAt: String(n.created_at),
          linkPath: n.link_path ? String(n.link_path) : undefined,
          ticketId: n.ticket_id ? String(n.ticket_id) : undefined,
          eventType: n.event_type ? String(n.event_type) : undefined,
        }))
      );

      setChatRooms(
        (roomsRes.data ?? []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          title: String(r.title),
          studentId: String(r.student_id),
          mentorId: r.mentor_id ? String(r.mentor_id) : undefined,
          teacherId: r.teacher_id ? String(r.teacher_id) : undefined,
          roomType: (r.room_type as ChatRoom['roomType']) ?? 'group',
        }))
      );

      setChatMessages(
        (msgsRes.data ?? []).map((m: Record<string, unknown>) => {
          const sender = mappedProfiles.find((u) => u.id === String(m.sender_id));
          return {
            id: String(m.id),
            roomId: String(m.room_id),
            senderId: String(m.sender_id),
            senderName: sender?.fullName ?? '',
            senderRole: sender?.role ?? 'student',
            content: String(m.content ?? ''),
            fileName: m.file_name ? String(m.file_name) : undefined,
            fileType: m.file_type ? String(m.file_type) : undefined,
            createdAt: String(m.created_at),
          };
        })
      );

      setAnnouncements(
        (annRes.data ?? []).map((a: Record<string, unknown>) => ({
          id: String(a.id),
          title: String(a.title),
          body: String(a.body),
          authorName: pName(a.author_id) || 'ผู้ดูแลระบบ',
          targetRoles: (a.target_roles as UserRole[]) ?? ['student', 'mentor', 'teacher', 'admin'],
          isPinned: Boolean(a.is_pinned),
          publishedAt: String(a.published_at),
        }))
      );

      setConfidentialReports(
        (confRes.data ?? []).map((r: Record<string, unknown>) => {
          const isAnon = Boolean(r.is_anonymous);
          return {
            id: String(r.id),
            reporterId: isAnon ? null : r.reporter_id ? String(r.reporter_id) : null,
            reporterName: isAnon ? 'ไม่เปิดเผยตัวตน' : pName(r.reporter_id),
            category: String(r.category),
            subject: String(r.subject),
            details: String(r.details),
            isAnonymous: isAnon,
            complaintType:
              (r.complaint_type as ConfidentialReport['complaintType']) ??
              (isAnon ? 'anonymous' : 'confidential'),
            status: (r.status as ConfidentialReport['status']) ?? 'open',
            adminResponse: r.admin_response ? String(r.admin_response) : undefined,
            createdAt: String(r.created_at),
          };
        })
      );

      if (supRes.error) {
        console.error('[Supervisions Fetch Error]', {
          code: supRes.error.code,
          message: supRes.error.message,
          details: supRes.error.details,
          hint: supRes.error.hint,
        });
        setSupervisionsLoadError(supRes.error.message || 'ไม่สามารถโหลดข้อมูลการนิเทศได้');
      } else {
        setSupervisionsLoadError(null);
      }

      setSupervisions(
        (supRes.data ?? []).map((s: Record<string, unknown>) => {
          const rawEv = Array.isArray(s.evidence_files) ? s.evidence_files : [];
          const evidenceFiles: SupervisionEvidenceItem[] = rawEv
            .map((entry): SupervisionEvidenceItem | null => {
              if (typeof entry === 'string') {
                const trimmed = entry.trim();
                return trimmed ? { name: trimmed } : null;
              }
              if (entry && typeof entry === 'object') {
                const obj = entry as Record<string, unknown>;
                const name = String(obj.name ?? obj.file_name ?? obj.path ?? '').trim();
                const path = obj.path ? String(obj.path).trim() : undefined;
                if (!name && !path) return null;
                return {
                  name: name || (path ? path.split('/').pop() || 'ไฟล์หลักฐาน' : 'ไฟล์หลักฐาน'),
                  path: path || undefined,
                  mime: obj.mime ? String(obj.mime) : undefined,
                  size: typeof obj.size === 'number' ? obj.size : undefined,
                };
              }
              return null;
            })
            .filter((x): x is SupervisionEvidenceItem => Boolean(x));

          return {
            id: String(s.id),
            teacherId: String(s.teacher_id),
            studentId: String(s.student_id),
            mentorId: s.mentor_id ? String(s.mentor_id) : undefined,
            roundId: String(s.round_id),
            visitNumber: Number(s.visit_number ?? 1),
            mode: (s.mode as 'onsite' | 'online') ?? 'onsite',
            scheduledAt: String(s.scheduled_at),
            locationOrLink: String(s.location_or_link ?? ''),
            studentStatus: (s.student_status as SupervisionItem['studentStatus']) ?? 'pending',
            rescheduleNote: s.reschedule_note ? String(s.reschedule_note) : undefined,
            mentorNotified: Boolean(s.mentor_notified_at),
            summary: s.summary ? String(s.summary) : undefined,
            strengths: s.strengths ? String(s.strengths) : undefined,
            recommendations: s.recommendations ? String(s.recommendations) : undefined,
            evidenceNames: evidenceFiles.map((e) => e.name),
            evidenceFiles,
            completedAt: s.completed_at ? String(s.completed_at) : undefined,
          };
        })
      );

      setChecklist(
        (docRes.data ?? []).map((d: Record<string, unknown>) => ({
          id: String(d.id),
          studentId: String(d.student_id),
          docCode: String(d.doc_code),
          docTitle: String(d.doc_title),
          isRequired: Boolean(d.is_required),
          isCompleted: Boolean(d.is_completed),
          fileName: d.file_path ? String(d.file_path) : undefined,
          updatedAt: String(d.updated_at),
        }))
      );

      setAuditLogs(
        (audRes.data ?? []).map((a: Record<string, unknown>) => ({
          id: String(a.id),
          actorName: pName(a.actor_id) || 'ระบบ',
          action: String(a.action),
          tableName: String(a.table_name),
          summary: a.summary ? String(a.summary) : `${a.action} (${a.table_name})`,
          createdAt: String(a.created_at),
        }))
      );

      if (setRes.data?.value && typeof setRes.data.value === 'object') {
        const v = setRes.data.value as Record<string, unknown>;
        setCentralSettings({
          maxUploadMb: Number(v.max_upload_mb ?? 5),
          maxRetroactiveDays: Number(v.max_retroactive_days ?? 3),
          defaultGeofenceRadiusM: Number(v.default_geofence_radius_m ?? 250),
          defaultRequiredHours: Number(v.default_required_hours ?? 320),
        });
      }

      // Gracefully load migration 0008 tables so missing 0008 doesn't break core dashboard
      await Promise.all([refreshTickets(), refreshAdminPermissions()]);
    } finally {
      setIsLoadingData(false);
    }
  }, [refreshAdminPermissions, refreshTickets]);

  // Boot Supabase session & auth state listener
  useEffect(() => {
    if (!supabase) return;
    checkSuperAdminExists();
    supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) {
        setCurrentUserId(data.session.user.id);
        setIsAuthenticated(true);
        refreshAllData();
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryMode(true);
      }
      if (session?.user) {
        setCurrentUserId(session.user.id);
        setIsAuthenticated(true);
        refreshAllData();
      } else {
        setCurrentUserId(null);
        setIsAuthenticated(false);
        resetAllState();
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [checkSuperAdminExists, refreshAllData, resetAllState]);

  // Realtime subscriptions for notifications, chat, tickets, companies, attendance & polling fallback
  useEffect(() => {
    const client = supabase;
    if (!client || !isAuthenticated) return;
    const channel = client
      .channel('smart-internship-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_rooms' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_requests' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_student_matches' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mentor_student_matches' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, () => {
        refreshTickets();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'confidential_reports' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_branches' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_join_requests' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_records' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_messages' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_history' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'offsite_missions' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_special_days' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_messages' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_status_history' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_cancellation_requests' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_assignments' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_submissions' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_extension_requests' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supervisions' }, () => {
        refreshAllData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_permissions' }, () => {
        refreshAdminPermissions();
      })
      .subscribe();

    // Polling fallback in case Realtime websocket drops temporarily
    const pollTimer = window.setInterval(() => {
      refreshAllData();
      refreshTickets();
    }, 25000);

    return () => {
      window.clearInterval(pollTimer);
      client.removeChannel(channel);
    };
  }, [isAuthenticated, refreshAdminPermissions, refreshAllData, refreshTickets]);

  const activeRound = useMemo(() => rounds.find((r) => !r.isClosed) ?? rounds[0] ?? null, [rounds]);
  const currentUser = useMemo(
    () => (isAuthenticated && currentUserId ? profiles.find((p) => p.id === currentUserId) ?? null : null),
    [isAuthenticated, profiles, currentUserId]
  );

  const getProfileById = useCallback((id?: string) => profiles.find((p) => p.id === id), [profiles]);
  const getBranchById = useCallback((id?: string) => branches.find((b) => b.id === id), [branches]);

  const getActiveMentorMatch = useCallback(
    (studentId: string) =>
      mentorMatches.find(
        (m) =>
          m.studentId === studentId &&
          (!activeRound || m.roundId === activeRound.id) &&
          m.status === 'accepted' &&
          !m.endedAt
      ),
    [mentorMatches, activeRound]
  );

  const getActiveTeacherMatch = useCallback(
    (studentId: string) =>
      teacherMatches.find(
        (m) =>
          m.studentId === studentId &&
          (!activeRound || m.roundId === activeRound.id) &&
          m.status === 'accepted' &&
          !m.endedAt
      ),
    [teacherMatches, activeRound]
  );

  const getAccumulatedHours = useCallback(
    (studentId: string) => {
      const totalApprovedMin = attendance
        .filter((a) => a.studentId === studentId && (!activeRound || a.roundId === activeRound.id))
        .reduce((sum, a) => sum + computeAttendanceBreakdownLocal(a).approvedMinutes, 0);
      return Number((totalApprovedMin / 60).toFixed(2));
    },
    [attendance, activeRound]
  );

  const hasAdminPerm = useCallback(
    (key: AdminPermissionKey): boolean => {
      if (!currentUser) return false;
      if (currentUser.isSuperAdmin && currentUser.accountStatus === 'approved' && currentUser.emailVerified) {
        return true;
      }
      if (myAdminPermissions.includes(key)) return true;
      // Fallback before migration 0008 is applied so existing verified admin keeps access
      if (
        ticketsReady === false &&
        currentUser.role === 'admin' &&
        currentUser.accountStatus === 'approved' &&
        currentUser.emailVerified
      ) {
        return true;
      }
      return false;
    },
    [currentUser, myAdminPermissions, ticketsReady]
  );

  const canAccessAdminPanel = useMemo(() => {
    if (!currentUser) return false;
    return (
      Boolean(currentUser.isSuperAdmin) ||
      currentUser.role === 'admin' ||
      myAdminPermissions.length > 0
    );
  }, [currentUser, myAdminPermissions]);

  const unreadNotificationCount = useMemo(() => {
    if (!currentUser) return 0;
    return notifications.filter((n) => !n.isRead && n.userId === currentUser.id).length;
  }, [notifications, currentUser]);

  const pendingAdminTicketCount = useMemo(() => {
    if (!currentUser) return 0;
    const isTicketAdmin =
      Boolean(currentUser.isSuperAdmin) ||
      currentUser.role === 'admin' ||
      myAdminPermissions.includes('manage_tickets');
    if (!isTicketAdmin) return 0;
    return (
      tickets.filter((t) => t.status === 'pending' || t.status === 'reopened').length +
      confidentialReports.filter((r) => r.status === 'open').length
    );
  }, [confidentialReports, currentUser, myAdminPermissions, tickets]);

  // --- Auth Actions ---
  const login = useCallback(
    async (email: string, password: string) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };
      const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return { ok: false, error: error.message };
      toast('success', 'เข้าสู่ระบบสำเร็จ');
      return { ok: true };
    },
    [requireClient, toast]
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };

      const { data: existsAdmin } = await client.rpc('has_super_admin');
      const isFirst = existsAdmin === false;

      // Never allow sending role=admin from client after first user (DB trigger enforces this too)
      const safeRole = isFirst ? 'admin' : payload.role === 'admin' ? 'student' : payload.role;

      const { error } = await client.auth.signUp({
        email: payload.email.trim(),
        password: payload.password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            full_name: payload.fullName.trim(),
            phone: payload.phone.trim(),
            role: safeRole,
            department: payload.department,
            study_level: payload.studyLevel,
            student_code: payload.studentCode,
          },
        },
      });
      if (error) return { ok: false, error: error.message };
      toast(
        'success',
        'สมัครสมาชิกสำเร็จ — กรุณายืนยันอีเมล',
        isFirst
          ? 'บัญชีแรกของคุณจะได้รับสิทธิ์ผู้ดูแลระบบสูงสุด (Super Admin) ทันทีหลังยืนยันอีเมล'
          : 'ตรวจสอบกล่องจดหมายเพื่อยืนยันอีเมลก่อนเข้าใช้งาน'
      );
      await checkSuperAdminExists();
      return { ok: true, isFirstSuperAdmin: isFirst };
    },
    [checkSuperAdminExists, requireClient, toast]
  );

  const logout = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    setIsAuthenticated(false);
    setCurrentUserId(null);
    resetAllState();
    toast('info', 'ออกจากระบบแล้ว');
  }, [resetAllState, toast]);

  const resendVerificationEmail = useCallback(
    async (email: string) => {
      const client = requireClient();
      if (!client) return;
      const { error } = await client.auth.resend({ type: 'signup', email });
      if (error) toast('error', 'ส่งอีเมลยืนยันไม่สำเร็จ', error.message);
      else toast('success', 'ส่งอีเมลยืนยันอีกครั้งแล้ว');
    },
    [requireClient, toast]
  );

  const clearRecoveryMode = useCallback(() => setIsRecoveryMode(false), []);

  const updateCurrentProfile = useCallback(
    async (updates: Partial<Profile>): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) {
        return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนบันทึกข้อมูลโปรไฟล์' };
      }

      // Guard caller ID itself
      const userIdCheck = requireUuid(currentUser.id, 'บัญชีผู้ใช้งาน');
      if (!userIdCheck.ok) {
        toast('error', 'บันทึกโปรไฟล์ไม่สำเร็จ', userIdCheck.error);
        return { ok: false, error: userIdCheck.error };
      }

      // Build merged view strictly for computing role-specific completion (never mutates role/privileges)
      const merged: Profile = {
        ...currentUser,
        fullName: updates.fullName !== undefined ? updates.fullName.trim() : currentUser.fullName,
        phone: updates.phone !== undefined ? updates.phone.trim() : currentUser.phone,
        lineId: updates.lineId !== undefined ? (nullableText(updates.lineId) ?? undefined) : currentUser.lineId,
        signatureDataUrl:
          updates.signatureDataUrl !== undefined
            ? (nullableText(updates.signatureDataUrl) ?? undefined)
            : currentUser.signatureDataUrl,
        studentCode:
          currentUser.role === 'student' && updates.studentCode !== undefined
            ? (nullableText(updates.studentCode) ?? undefined)
            : currentUser.studentCode,
        department:
          (currentUser.role === 'student' || currentUser.role === 'teacher' || currentUser.role === 'admin') &&
          updates.department !== undefined
            ? (updates.department || undefined)
            : currentUser.department,
        studyLevel:
          currentUser.role === 'student' && updates.studyLevel !== undefined
            ? (updates.studyLevel || undefined)
            : currentUser.studyLevel,
        studyGroup:
          currentUser.role === 'student' && updates.studyGroup !== undefined
            ? (nullableText(updates.studyGroup) ?? undefined)
            : currentUser.studyGroup,
        emergencyContactName:
          currentUser.role === 'student' && updates.emergencyContactName !== undefined
            ? (nullableText(updates.emergencyContactName) ?? undefined)
            : currentUser.emergencyContactName,
        emergencyContactPhone:
          currentUser.role === 'student' && updates.emergencyContactPhone !== undefined
            ? (nullableText(updates.emergencyContactPhone) ?? undefined)
            : currentUser.emergencyContactPhone,
        employeeCode:
          (currentUser.role === 'teacher' || currentUser.role === 'admin') && updates.employeeCode !== undefined
            ? (nullableText(updates.employeeCode) ?? undefined)
            : currentUser.employeeCode,
        academicPosition:
          (currentUser.role === 'teacher' || currentUser.role === 'admin') && updates.academicPosition !== undefined
            ? (nullableText(updates.academicPosition) ?? undefined)
            : currentUser.academicPosition,
        companyBranchId:
          currentUser.role === 'mentor' && updates.companyBranchId !== undefined
            ? (nullableUuid(updates.companyBranchId) ?? undefined)
            : currentUser.companyBranchId,
        companyNameInput:
          currentUser.role === 'mentor' && updates.companyNameInput !== undefined
            ? (nullableText(updates.companyNameInput) ?? undefined)
            : currentUser.companyNameInput,
        businessType:
          currentUser.role === 'mentor' && updates.businessType !== undefined
            ? (nullableText(updates.businessType) ?? undefined)
            : currentUser.businessType,
        companyAddressInput:
          currentUser.role === 'mentor' && updates.companyAddressInput !== undefined
            ? (nullableText(updates.companyAddressInput) ?? undefined)
            : currentUser.companyAddressInput,
        jobTitle:
          currentUser.role === 'mentor' && updates.jobTitle !== undefined
            ? (nullableText(updates.jobTitle) ?? undefined)
            : currentUser.jobTitle,
      };

      // Validate role-specific UUID fields explicitly before sending anything to Supabase
      let departmentUuid: string | null = null;
      if (currentUser.role === 'student' || currentUser.role === 'teacher' || currentUser.role === 'admin') {
        if (merged.department) {
          const mappedDeptId = deptNameToId[merged.department];
          if (!isValidUuid(mappedDeptId)) {
            const msg = 'ไม่พบรหัส UUID ของสาขาวิชาในฐานข้อมูล กรุณารีเฟรชหน้าเว็บแล้วลองใหม่';
            toast('error', 'บันทึกโปรไฟล์ไม่สำเร็จ', msg);
            return { ok: false, error: msg };
          }
          departmentUuid = mappedDeptId;
        }
      }

      let branchUuid: string | null = null;
      if (currentUser.role === 'mentor' && updates.companyBranchId !== undefined) {
        const rawBranch = typeof updates.companyBranchId === 'string' ? updates.companyBranchId.trim() : '';
        if (rawBranch) {
          const check = requireUuid(rawBranch, 'สถานประกอบการ / สาขา');
          if (!check.ok) {
            toast('error', 'บันทึกโปรไฟล์ไม่สำเร็จ', check.error);
            return { ok: false, error: check.error };
          }
          branchUuid = check.value;
        }
      } else if (currentUser.role === 'mentor') {
        branchUuid = nullableUuid(currentUser.companyBranchId);
      }

      const completion = calculateProfileCompletion(merged);

      // Strictly role-scoped update payload — NEVER sends role, is_super_admin, is_verified,
      // email_verified_at, verified_at, or verified_by from client!
      const payload: Record<string, unknown> = {
        full_name: merged.fullName,
        phone: nullableText(merged.phone),
        line_id: nullableText(merged.lineId),
        signature_url: nullableText(merged.signatureDataUrl),
        profile_completion: completion,
      };

      if (currentUser.role === 'student') {
        payload.student_code = nullableText(merged.studentCode);
        payload.department_id = departmentUuid;
        payload.study_level = merged.studyLevel || null;
        // Free-text study group stored in TEXT column (never send text to study_group_id UUID column!)
        payload.study_group_text = nullableText(merged.studyGroup);
        payload.emergency_contact_name = nullableText(merged.emergencyContactName);
        payload.emergency_contact_phone = nullableText(merged.emergencyContactPhone);
      } else if (currentUser.role === 'teacher') {
        payload.employee_code = nullableText(merged.employeeCode);
        payload.department_id = departmentUuid;
        payload.academic_position = nullableText(merged.academicPosition);
      } else if (currentUser.role === 'mentor') {
        payload.company_branch_id = branchUuid;
        payload.company_name_input = nullableText(merged.companyNameInput);
        payload.business_type = nullableText(merged.businessType);
        payload.company_address_input = nullableText(merged.companyAddressInput);
        payload.job_title = nullableText(merged.jobTitle);
      } else {
        // Admin / Super Admin: does NOT touch company_branch_id, student fields, or require round/department
        payload.employee_code = nullableText(merged.employeeCode);
        payload.department_id = departmentUuid;
        payload.academic_position = nullableText(merged.academicPosition);
      }

      // Only transition incomplete/revision_requested -> pending_approval when 100% + email confirmed.
      // Never downgrade or overwrite an already-approved account (incl. Super Admin).
      if (
        completion === 100 &&
        currentUser.emailVerified &&
        (currentUser.accountStatus === 'incomplete' || currentUser.accountStatus === 'revision_requested')
      ) {
        payload.account_status = 'pending_approval';
      }

      const { error } = await client
        .from('profiles')
        .update(payload)
        .eq('id', userIdCheck.value);

      if (error) {
        toast('error', 'บันทึกโปรไฟล์ไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      await refreshAllData();
      toast('success', 'บันทึกข้อมูลโปรไฟล์เรียบร้อย', `ความสมบูรณ์ของโปรไฟล์ ${completion}%`);
      return { ok: true };
    },
    [currentUser, deptNameToId, refreshAllData, requireClient, toast]
  );

  // --- Admin ---
  const adminUpdateUserStatus = useCallback(
    async (userIds: string[], status: AccountStatus, note?: string) => {
      const client = requireClient();
      if (!client || !currentUser || currentUser.role !== 'admin') return;
      const validIds = userIds.filter(isValidUuid);
      if (validIds.length === 0) {
        toast('error', 'ไม่พบรหัสบัญชีผู้ใช้งานที่ถูกต้อง');
        return;
      }
      const { error } = await client
        .from('profiles')
        .update({
          account_status: status,
          is_verified: status === 'approved',
          verified_at: status === 'approved' ? new Date().toISOString() : null,
          verified_by: nullableUuid(currentUser.id),
          admin_review_note: nullableText(note),
        })
        .in('id', validIds);
      if (error) toast('error', 'อัปเดตสถานะไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', `อัปเดตสถานะ ${validIds.length} บัญชีแล้ว`);
      }
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const adminAddBranch = useCallback(
    async (branch: Omit<CompanyBranch, 'id' | 'companyId' | 'approvalStatus' | 'locationVerified'>) => {
      const client = requireClient();
      if (!client) return;
      const validLat =
        branch.latitude !== null &&
        branch.longitude !== null &&
        !(Math.abs(branch.latitude) < 0.0001 && Math.abs(branch.longitude) < 0.0001);
      const radius = Math.max(30, Math.min(5000, branch.geofenceRadiusM || 100));

      const { data: comp, error: cErr } = await client
        .from('companies')
        .upsert(
          {
            name: branch.companyName,
            business_type: nullableText(branch.businessType),
            approval_status: 'approved',
          },
          { onConflict: 'name' }
        )
        .select('id')
        .single();
      if (cErr || !comp) {
        toast('error', 'เพิ่มสถานประกอบการไม่สำเร็จ', cErr?.message);
        return;
      }
      const { error } = await client.from('company_branches').insert({
        company_id: comp.id,
        branch_name: branch.branchName,
        address: branch.address,
        province: branch.province,
        latitude: validLat ? branch.latitude : null,
        longitude: validLat ? branch.longitude : null,
        geofence_radius_m: radius,
        geofence_radius_meters: radius,
        location_verified: validLat,
        location_updated_at: validLat ? new Date().toISOString() : null,
        location_updated_by: validLat && currentUser ? currentUser.id : null,
        phone: branch.phone,
      });
      if (error) toast('error', 'เพิ่มสาขาไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เพิ่มสถานประกอบการ/สาขาเรียบร้อย');
      }
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const submitCompanyRequest = useCallback(
    async (payload: {
      companyName: string;
      branchName?: string;
      businessType?: string;
      address: string;
      province?: string;
      phone?: string;
      email?: string;
      latitude?: number | null;
      longitude?: number | null;
      geofenceRadiusM?: number;
    }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
      const hasPin =
        typeof payload.latitude === 'number' &&
        typeof payload.longitude === 'number' &&
        !(Math.abs(payload.latitude) < 0.0001 && Math.abs(payload.longitude) < 0.0001);

      const { data, error } = await client.rpc('submit_company_request', {
        p_company_name: payload.companyName.trim(),
        p_branch_name: payload.branchName?.trim() || 'สำนักงานใหญ่',
        p_business_type: nullableText(payload.businessType),
        p_address: payload.address.trim(),
        p_province: payload.province?.trim() || 'กรุงเทพมหานคร',
        p_phone: nullableText(payload.phone),
        p_email: nullableText(payload.email),
        p_latitude: hasPin ? payload.latitude : null,
        p_longitude: hasPin ? payload.longitude : null,
        p_geofence_radius_m: Math.max(30, Math.min(5000, payload.geofenceRadiusM ?? 100)),
      });
      if (error) {
        const msg = isMissingTableError(error)
          ? 'กรุณารัน supabase/migrations/0010_study_group_company_geo_attendance_tickets.sql ใน Supabase SQL Editor ก่อนใช้งานฟีเจอร์นี้'
          : error.message;
        toast('error', 'ส่งข้อมูลสถานประกอบการไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      await refreshAllData();
      const result = (data ?? {}) as { company_id?: string; branch_id?: string; approval_status?: string };
      toast(
        'success',
        result.approval_status === 'approved'
          ? 'บันทึกสถานประกอบการเรียบร้อยแล้ว'
          : 'ส่งคำขอเพิ่มสถานประกอบการใหม่แล้ว รอผู้ดูแลระบบตรวจสอบ'
      );
      return {
        ok: true,
        companyId: result.company_id,
        branchId: result.branch_id,
        approvalStatus: result.approval_status,
      };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const requestJoinCompany = useCallback(
    async (payload: { branchId: string; jobTitle?: string; note?: string }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
      const check = requireUuid(payload.branchId, 'สาขาสถานประกอบการ');
      if (!check.ok) return { ok: false, error: check.error };
      const { error } = await client.rpc('request_join_company', {
        p_branch_id: check.value,
        p_job_title: nullableText(payload.jobTitle),
        p_note: nullableText(payload.note),
      });
      if (error) {
        toast('error', 'ส่งคำขอเข้าร่วมไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ส่งคำขอเข้าร่วมสถานประกอบการแล้ว รอผู้ดูแลระบบอนุมัติ');
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const updateCompanyBranchLocation = useCallback(
    async (payload: {
      branchId: string;
      latitude: number;
      longitude: number;
      address?: string;
      radiusM?: number;
      verify?: boolean;
      note?: string;
    }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
      const check = requireUuid(payload.branchId, 'สาขาสถานประกอบการ');
      if (!check.ok) return { ok: false, error: check.error };
      const { data, error } = await client.rpc('update_company_branch_location', {
        p_branch_id: check.value,
        p_latitude: payload.latitude,
        p_longitude: payload.longitude,
        p_address: nullableText(payload.address),
        p_radius_m: Math.max(30, Math.min(5000, payload.radiusM ?? 100)),
        p_verify: Boolean(payload.verify),
        p_note: nullableText(payload.note),
      });
      if (error) {
        toast('error', 'บันทึกพิกัดไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      const verified = Boolean((data as { location_verified?: boolean } | null)?.location_verified);
      toast(
        'success',
        verified
          ? 'บันทึกและยืนยันพิกัดสถานประกอบการแล้ว'
          : 'บันทึกพิกัดและรัศมีแล้ว (รอผู้ดูแลระบบตรวจสอบ)'
      );
      return { ok: true, locationVerified: verified };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const adminReviewCompanyBranch = useCallback(
    async (payload: {
      branchId: string;
      approvalStatus: 'approved' | 'rejected' | 'pending';
      locationVerified: boolean;
      note?: string;
    }) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const check = requireUuid(payload.branchId, 'สาขาสถานประกอบการ');
      if (!check.ok) return { ok: false, error: check.error };
      const { error } = await client.rpc('admin_review_company_branch', {
        p_branch_id: check.value,
        p_approval_status: payload.approvalStatus,
        p_location_verified: payload.locationVerified,
        p_note: nullableText(payload.note),
      });
      if (error) {
        toast('error', 'บันทึกผลการตรวจสอบไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'บันทึกผลการตรวจสอบสถานประกอบการเรียบร้อยแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const adminReviewCompanyJoinRequest = useCallback(
    async (payload: { requestId: string; status: 'approved' | 'rejected'; note?: string }) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const check = requireUuid(payload.requestId, 'คำขอเข้าร่วม');
      if (!check.ok) return { ok: false, error: check.error };
      const { error } = await client.rpc('admin_review_company_join_request', {
        p_request_id: check.value,
        p_status: payload.status,
        p_note: nullableText(payload.note),
      });
      if (error) {
        toast('error', 'พิจารณาคำขอเข้าร่วมไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', payload.status === 'approved' ? 'อนุมัติคำขอเข้าร่วมแล้ว' : 'ปฏิเสธคำขอเข้าร่วมแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const adminAddRound = useCallback(
    async (round: Omit<InternshipRound, 'id' | 'isClosed'>) => {
      const client = requireClient();
      if (!client) return;
      const yearNum = Number(round.academicYear) || new Date().getFullYear() + 543;
      const { data: acad, error: aErr } = await client
        .from('academic_years')
        .upsert({ year_be: yearNum, semester: 1, is_current: true }, { onConflict: 'year_be' })
        .select('id')
        .single();
      if (aErr || !acad) {
        toast('error', 'เพิ่มปีการศึกษาไม่สำเร็จ', aErr?.message);
        return;
      }
      const { error } = await client.from('internship_rounds').insert({
        name: round.name,
        academic_year_id: acad.id,
        start_date: round.startDate,
        end_date: round.endDate,
        required_hours: round.requiredHours,
      });
      if (error) toast('error', 'เปิดรอบฝึกงานไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เปิดรอบการฝึกงานเรียบร้อย');
      }
    },
    [refreshAllData, requireClient, toast]
  );

  const adminCloseRound = useCallback(
    async (roundId: string) => {
      const client = requireClient();
      if (!client || !currentUser) return;
      const roundCheck = requireUuid(roundId, 'รอบการฝึกงาน');
      if (!roundCheck.ok) {
        toast('error', 'ปิดรอบไม่สำเร็จ', roundCheck.error);
        return;
      }
      const { error } = await client
        .from('internship_rounds')
        .update({ is_closed: true, closed_at: new Date().toISOString(), closed_by: nullableUuid(currentUser.id) })
        .eq('id', roundCheck.value);
      if (error) toast('error', 'ปิดรอบไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('warning', 'ปิดรอบฝึกงานเรียบร้อยแล้ว');
      }
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const adminAddStudyGroup = useCallback(
    async (group: Omit<StudyGroupItem, 'id'>) => {
      const client = requireClient();
      if (!client) return;
      const deptCheck = requireUuid(deptNameToId[group.department], 'สาขาวิชา');
      if (!deptCheck.ok) {
        toast('error', 'เพิ่มกลุ่มเรียนไม่สำเร็จ', deptCheck.error);
        return;
      }
      const { error } = await client.from('study_groups').insert({
        department_id: deptCheck.value,
        level: group.level,
        room_code: group.roomCode.trim(),
      });
      if (error) toast('error', 'เพิ่มกลุ่มเรียนไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เพิ่มกลุ่มเรียนเรียบร้อย');
      }
    },
    [deptNameToId, refreshAllData, requireClient, toast]
  );

  const adminSaveSettings = useCallback(
    async (settings: CentralSettings) => {
      const client = requireClient();
      if (!client || !currentUser) return;
      const { error } = await client.from('system_settings').upsert({
        key: 'general',
        value: {
          max_upload_mb: settings.maxUploadMb,
          max_retroactive_days: settings.maxRetroactiveDays,
          default_geofence_radius_m: settings.defaultGeofenceRadiusM,
          default_required_hours: settings.defaultRequiredHours,
        },
        updated_by: currentUser.id,
      });
      if (error) toast('error', 'บันทึกตั้งค่าไม่สำเร็จ', error.message);
      else {
        setCentralSettings(settings);
        toast('success', 'บันทึกการตั้งค่ากลางเรียบร้อย');
      }
    },
    [currentUser, requireClient, toast]
  );

  const adminAddCriterion = useCallback(
    async (criterion: Omit<EvaluationCriterion, 'id'>) => {
      const client = requireClient();
      if (!client) return;
      const { error } = await client.from('evaluation_criteria').insert({
        evaluator_role: criterion.evaluatorRole,
        category: criterion.category,
        title: criterion.title,
        max_score: criterion.maxScore,
        is_active: criterion.isActive,
      });
      if (error) toast('error', 'เพิ่มเกณฑ์ประเมินไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เพิ่มเกณฑ์ประเมินเรียบร้อย');
      }
    },
    [refreshAllData, requireClient, toast]
  );

  const adminToggleCriterion = useCallback(
    async (id: string) => {
      const client = requireClient();
      if (!client) return;
      const curr = evalCriteria.find((c) => c.id === id);
      if (!curr) return;
      const { error } = await client
        .from('evaluation_criteria')
        .update({ is_active: !curr.isActive })
        .eq('id', id);
      if (error) toast('error', 'แก้ไขสถานะเกณฑ์ไม่สำเร็จ', error.message);
      else await refreshAllData();
    },
    [evalCriteria, refreshAllData, requireClient, toast]
  );

  const adminTransferMentor = useCallback(
    async (studentId: string, newMentorId: string, newBranchId: string, reason: string) => {
      const client = requireClient();
      if (!client || !activeRound) {
        if (!activeRound) toast('warning', 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน');
        return;
      }
      const sCheck = requireUuid(studentId, 'นักศึกษา');
      const mCheck = requireUuid(newMentorId, 'พี่เลี้ยง');
      const bCheck = requireUuid(newBranchId, 'สาขาสถานประกอบการ');
      const rCheck = requireUuid(activeRound.id, 'รอบการฝึกงาน');
      if (!sCheck.ok || !mCheck.ok || !bCheck.ok || !rCheck.ok) {
        const err = !sCheck.ok ? sCheck.error : !mCheck.ok ? mCheck.error : !bCheck.ok ? bCheck.error : !rCheck.ok ? rCheck.error : '';
        toast('error', 'ย้ายพี่เลี้ยงไม่สำเร็จ', err);
        return;
      }
      const { error } = await client.rpc('admin_transfer_mentor_secure', {
        p_student_id: sCheck.value,
        p_new_mentor_id: mCheck.value,
        p_new_branch_id: bCheck.value,
        p_round_id: rCheck.value,
        p_reason: reason.trim(),
      });
      if (error) toast('error', 'ย้ายพี่เลี้ยงไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'ย้ายสถานประกอบการ/พี่เลี้ยงสำเร็จ', 'ข้อมูลชั่วโมงเดิมและครูนิเทศยังคงอยู่ครบถ้วน');
      }
    },
    [activeRound, refreshAllData, requireClient, toast]
  );

  const adminReassignTeacher = useCallback(
    async (studentId: string, newTeacherId: string, reason: string) => {
      const client = requireClient();
      if (!client || !activeRound) {
        if (!activeRound) toast('warning', 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน');
        return;
      }
      const sCheck = requireUuid(studentId, 'นักศึกษา');
      const tCheck = requireUuid(newTeacherId, 'ครูนิเทศ');
      const rCheck = requireUuid(activeRound.id, 'รอบการฝึกงาน');
      if (!sCheck.ok || !tCheck.ok || !rCheck.ok) {
        const err = !sCheck.ok ? sCheck.error : !tCheck.ok ? tCheck.error : !rCheck.ok ? rCheck.error : '';
        toast('error', 'เปลี่ยนครูนิเทศไม่สำเร็จ', err);
        return;
      }
      const { error } = await client.rpc('admin_reassign_teacher_secure', {
        p_student_id: sCheck.value,
        p_new_teacher_id: tCheck.value,
        p_round_id: rCheck.value,
        p_reason: reason.trim(),
      });
      if (error) toast('error', 'เปลี่ยนครูนิเทศไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เปลี่ยนครูนิเทศสำเร็จ', 'ความสัมพันธ์กับพี่เลี้ยงและชั่วโมงเดิมไม่เปลี่ยนแปลง');
      }
    },
    [activeRound, refreshAllData, requireClient, toast]
  );

  const adminImportUsers = useCallback(
    async (rows: Array<{ email: string; fullName: string; role: UserRole; department?: DepartmentName; studyLevel?: StudyLevel; studentCode?: string }>) => {
      const client = requireClient();
      if (!client) return { ok: false, message: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { data, error } = await client.functions.invoke('import-users', { body: { rows } });
      if (error) return { ok: false, message: error.message };
      await refreshAllData();
      return { ok: true, message: `นำเข้าผ่าน Edge Function สำเร็จ (${data?.results?.length ?? 0} รายการ)` };
    },
    [refreshAllData, requireClient]
  );

  // --- Independent Matching (STRICT server-side RPCs) ---
  const createMatchRequest = useCallback(
    async (
      type: MatchType,
      targetId: string,
      studentId: string,
      branchId?: string,
      message?: string
    ): Promise<{ ok: boolean; requestId?: string; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser || !activeRound) {
        const msg = !activeRound
          ? 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน กรุณาให้ผู้ดูแลระบบเปิดรอบการฝึกงานก่อน'
          : 'กรุณาเข้าสู่ระบบก่อนส่งคำขอจับคู่';
        toast('warning', 'ยังไม่สามารถส่งคำขอได้', msg);
        return { ok: false, error: msg };
      }
      const targetCheck = requireUuid(targetId, 'ผู้รับคำขอ');
      const studentCheck = requireUuid(studentId, 'นักศึกษา');
      const roundCheck = requireUuid(activeRound.id, 'รอบการฝึกงาน');
      if (!targetCheck.ok || !studentCheck.ok || !roundCheck.ok) {
        const err = !targetCheck.ok
          ? targetCheck.error
          : !studentCheck.ok
          ? studentCheck.error
          : !roundCheck.ok
          ? roundCheck.error
          : 'ข้อมูลไม่ถูกต้อง';
        toast('error', 'ส่งคำขอไม่สำเร็จ', err);
        return { ok: false, error: err };
      }
      const { data, error } = await client.rpc('create_match_request_secure', {
        p_match_type: type,
        p_target_id: targetCheck.value,
        p_student_id: studentCheck.value,
        p_company_branch_id: nullableUuid(branchId),
        p_round_id: roundCheck.value,
        p_message: nullableText(message),
      });
      if (error) {
        toast('error', 'ส่งคำขอไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        type === 'teacher_student'
          ? 'ส่งคำขอเป็นครูนิเทศแล้ว'
          : 'ส่งคำขอเข้าฝึกงานเรียบร้อย',
        type === 'teacher_student' ? 'สถานะ: รอนักศึกษาตอบรับ' : 'สถานะ: รอพี่เลี้ยงพิจารณา'
      );
      return { ok: true, requestId: data ? String(data) : undefined };
    },
    [activeRound, currentUser, refreshAllData, requireClient, toast]
  );

  const respondMatchRequest = useCallback(
    async (
      requestId: string,
      action: 'accepted' | 'rejected' | 'cancelled',
      note?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const reqCheck = requireUuid(requestId, 'คำขอจับคู่');
      if (!reqCheck.ok) {
        toast('error', 'ดำเนินการไม่สำเร็จ', reqCheck.error);
        return { ok: false, error: reqCheck.error };
      }
      const { error } = await client.rpc('respond_match_request_secure', {
        p_request_id: reqCheck.value,
        p_action: action,
        p_note: nullableText(note),
      });
      if (error) {
        toast('error', 'ดำเนินการไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        action === 'accepted'
          ? 'ยืนยันการจับคู่เรียบร้อยแล้ว'
          : action === 'rejected'
          ? 'ปฏิเสธคำขอเรียบร้อยแล้ว'
          : 'ยกเลิกคำขอเรียบร้อยแล้ว',
        action === 'accepted' ? 'ระบบสร้างห้องแชตให้อัตโนมัติแล้ว' : undefined
      );
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const createInviteCode = useCallback(
    async (type: MatchType, branchId?: string) => {
      const client = requireClient();
      if (!client || !currentUser || !activeRound) {
        if (!activeRound) toast('warning', 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน');
        return null;
      }
      const code = `IC-${type === 'teacher_student' ? 'TEA' : 'MEN'}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const { data, error } = await client
        .from('match_invite_codes')
        .insert({
          code,
          match_type: type,
          owner_id: currentUser.id,
          company_branch_id: nullableUuid(branchId),
          round_id: activeRound.id,
          expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
        })
        .select('*')
        .single();
      if (error || !data) {
        toast('error', 'สร้างรหัสเชิญไม่สำเร็จ', error?.message);
        return null;
      }
      await refreshAllData();
      toast('success', 'สร้างรหัสเชิญและ QR Code แล้ว', code);
      return {
        id: String(data.id),
        code,
        matchType: type,
        ownerId: currentUser.id,
        companyBranchId: branchId,
        roundId: activeRound.id,
        expiresAt: String(data.expires_at),
        usedCount: 0,
        maxUses: Number(data.max_uses ?? 20),
        isActive: true,
      };
    },
    [activeRound, currentUser, refreshAllData, requireClient, toast]
  );

  const redeemInviteCode = useCallback(
    async (rawCode: string) => {
      const client = requireClient();
      if (!client) return { ok: false, message: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('redeem_match_invite', { p_code: rawCode.trim() });
      if (error) return { ok: false, message: error.message };
      await refreshAllData();
      return { ok: true, message: 'ส่งคำขอจับคู่ด้วยรหัสเชิญเรียบร้อย' };
    },
    [refreshAllData, requireClient]
  );

  const configureMentorSchedule = useCallback(
    async (
      matchId: string,
      cfg: {
        shiftType: ShiftType;
        workStartTime: string;
        workEndTime: string;
        breakMinutes: number;
        breakStartTime?: string;
        breakEndTime?: string;
        holidayDays: number[];
        lateGraceMinutes?: number;
      }
    ) => {
      const client = requireClient();
      if (!client) return;
      const check = requireUuid(matchId, 'รายการจับคู่พี่เลี้ยง');
      if (!check.ok) {
        toast('error', 'บันทึกตารางเวลาไม่สำเร็จ', check.error);
        return;
      }
      // Prefer v2 RPC from migration 0014; fall back gracefully to legacy RPC before 0014 runs
      const { error } = await client.rpc('configure_mentor_schedule_v2', {
        p_match_id: check.value,
        p_shift_type: cfg.shiftType,
        p_work_start_time: cfg.workStartTime,
        p_work_end_time: cfg.workEndTime,
        p_break_minutes: cfg.breakMinutes,
        p_break_start_time: cfg.breakStartTime || '12:00',
        p_break_end_time: cfg.breakEndTime || '13:00',
        p_holiday_days: cfg.holidayDays,
        p_late_grace_minutes: cfg.lateGraceMinutes ?? 15,
      });
      if (error && (error.code === 'PGRST202' || error.message.includes('configure_mentor_schedule_v2'))) {
        const legacy = await client.rpc('configure_mentor_schedule_secure', {
          p_match_id: check.value,
          p_shift_type: cfg.shiftType,
          p_work_start_time: cfg.workStartTime,
          p_work_end_time: cfg.workEndTime,
          p_break_minutes: cfg.breakMinutes,
          p_holiday_days: cfg.holidayDays,
        });
        if (legacy.error) {
          toast('error', 'บันทึกตารางเวลาไม่สำเร็จ', legacy.error.message);
          return;
        }
      } else if (error) {
        toast('error', 'บันทึกตารางเวลาไม่สำเร็จ', error.message);
        return;
      }
      await refreshAllData();
      toast('success', 'บันทึกตารางเวลางาน วันหยุด และเวลาพักแล้ว');
    },
    [refreshAllData, requireClient, toast]
  );

  const searchStudentsForMatching = useCallback(
    async (query: string): Promise<MatchingStudentCandidate[]> => {
      const client = requireClient();
      if (!client) return [];
      const { data, error } = await client.rpc('search_students_for_matching', {
        p_query: query.trim(),
      });
      if (error || !Array.isArray(data)) return [];
      return data.map((row: Record<string, unknown>) => ({
        id: String(row.id),
        fullName: String(row.full_name ?? ''),
        studentCode: row.student_code ? String(row.student_code) : undefined,
        department: row.department_name ? String(row.department_name) : undefined,
        studyLevel: row.study_level ? String(row.study_level) : undefined,
        studyGroup: row.study_group_text ? String(row.study_group_text) : undefined,
        isVerified: Boolean(row.is_verified),
      }));
    },
    [requireClient]
  );

  const getSuspiciousMatches = useCallback(async (): Promise<SuspiciousMatchItem[]> => {
    const client = requireClient();
    if (!client) return [];
    const { data, error } = await client.rpc('get_suspicious_matches');
    if (error || !Array.isArray(data)) return [];
    return data.map((row: Record<string, unknown>) => ({
      matchId: String(row.match_id),
      studentId: String(row.student_id),
      mentorId: String(row.mentor_id),
      companyBranchId: String(row.company_branch_id),
      roundId: String(row.round_id),
      reason: String(row.reason ?? ''),
      createdAt: String(row.created_at ?? ''),
    }));
  }, [requireClient]);

  // Helper for private attendance-evidence upload (images + PDF up to 10 MB)
  const uploadAttendanceFile = useCallback(
    async (file: File): Promise<{ path: string; name: string; mime: string; size: number } | { error: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { error: 'กรุณาเข้าสู่ระบบ' };
      const allowedMime = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
      if (!allowedMime.includes(file.type)) {
        return { error: 'รองรับเฉพาะไฟล์ JPG, PNG, WEBP หรือ PDF เท่านั้น' };
      }
      if (file.size > 10 * 1024 * 1024) {
        return { error: 'ไฟล์ต้องมีขนาดไม่เกิน 10 MB' };
      }
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'pdf'].includes(ext) ? ext : 'jpg';
      const storagePath = `${currentUser.id}/${crypto.randomUUID()}.${safeExt}`;
      const { error: upErr } = await client.storage
        .from(STORAGE_BUCKETS.attendanceEvidence)
        .upload(storagePath, file, { contentType: file.type, upsert: false });
      if (upErr) return { error: upErr.message };
      return { path: storagePath, name: file.name, mime: file.type, size: file.size };
    },
    [currentUser, requireClient]
  );

  // --- Special Days & Offsite Missions ---
  const addCompanySpecialDay = useCallback(
    async (payload: {
      companyBranchId: string;
      mentorMatchId?: string;
      dayDate: string;
      dayType: 'holiday' | 'working';
      title: string;
      note?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('upsert_company_special_day_secure', {
        p_company_branch_id: payload.companyBranchId,
        p_day_date: payload.dayDate,
        p_day_type: payload.dayType,
        p_title: payload.title.trim(),
        p_note: nullableText(payload.note),
        p_mentor_match_id: nullableUuid(payload.mentorMatchId),
      });
      if (error) {
        toast('error', 'บันทึกวันพิเศษไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'บันทึกวันหยุด/วันทำงานพิเศษเรียบร้อย');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const deleteCompanySpecialDay = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('delete_company_special_day_secure', { p_id: id });
      if (error) {
        toast('error', 'ลบรายการไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ลบรายการวันพิเศษแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const createOffsiteMission = useCallback(
    async (payload: {
      title: string;
      description: string;
      studentIds: string[];
      startDate: string;
      endDate: string;
      workStartTime: string;
      workEndTime: string;
      breakMinutes: number;
      locationName: string;
      province: string;
      latitude?: number | null;
      longitude?: number | null;
      geofenceRadiusM?: number;
      responsiblePerson?: string;
      file?: File | null;
    }): Promise<{ ok: boolean; missionId?: string; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let docPath: string | null = null;
      let docName: string | null = null;
      let docMime: string | null = null;
      if (payload.file) {
        const up = await uploadAttendanceFile(payload.file);
        if ('error' in up) {
          toast('error', 'อัปโหลดเอกสารประกอบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        docPath = up.path;
        docName = up.name;
        docMime = up.mime;
      }
      const { data, error } = await client.rpc('create_offsite_mission_secure', {
        p_title: payload.title.trim(),
        p_description: payload.description.trim(),
        p_student_ids: payload.studentIds,
        p_start_date: payload.startDate,
        p_end_date: payload.endDate,
        p_work_start_time: payload.workStartTime,
        p_work_end_time: payload.workEndTime,
        p_break_minutes: payload.breakMinutes,
        p_location_name: payload.locationName.trim(),
        p_province: payload.province.trim(),
        p_latitude: typeof payload.latitude === 'number' ? payload.latitude : null,
        p_longitude: typeof payload.longitude === 'number' ? payload.longitude : null,
        p_geofence_radius_m: payload.geofenceRadiusM ?? 200,
        p_responsible_person: nullableText(payload.responsiblePerson),
        p_doc_path: docPath,
        p_doc_name: docName,
        p_doc_mime: docMime,
      });
      if (error) {
        toast('error', 'สร้างภารกิจนอกสถานที่ไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'มอบหมายภารกิจนอกสถานที่สำเร็จ', 'ระบบแจ้งเตือนนักศึกษาและครูนิเทศแล้ว');
      return { ok: true, missionId: data ? String(data) : undefined };
    },
    [refreshAllData, requireClient, toast, uploadAttendanceFile]
  );

  const cancelOffsiteMission = useCallback(
    async (missionId: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('cancel_offsite_mission_secure', { p_mission_id: missionId });
      if (error) {
        toast('error', 'ยกเลิกภารกิจไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ยกเลิกภารกิจนอกสถานที่แล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  // --- Attendance V2 (Unlimited offsite distance, 8 work modes, no-GPS fallback, independent checkout) ---
  const checkInAttendance = useCallback(
    async (payload: {
      lat?: number;
      lng?: number;
      accuracyM?: number;
      distanceM?: number;
      isOffsite: boolean;
      workMode?: WorkMode;
      workModeDetail?: string;
      locationName?: string;
      province?: string;
      taskDetail?: string;
      offsiteReason?: string;
      proofFile?: File | null;
      gpsUnavailable?: boolean;
      gpsUnavailableReason?: string;
      offsiteMissionId?: string;
    }): Promise<{ ok: boolean; error?: string; warning?: string; recordId?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนลงเวลา' };
      const match = getActiveMentorMatch(currentUser.id);
      if (!match) {
        const msg = 'กรุณาจับคู่กับพี่เลี้ยงสถานประกอบการที่อนุมัติแล้วก่อนลงเวลา';
        toast('error', 'ยังไม่สามารถลงเวลาได้', msg);
        return { ok: false, error: msg };
      }

      let uploaded: { path: string; name: string; mime: string; size: number } | null = null;
      if (payload.proofFile) {
        const up = await uploadAttendanceFile(payload.proofFile);
        if ('error' in up) {
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        uploaded = up;
      }

      const mode: WorkMode = payload.workMode ?? (payload.isOffsite ? 'offsite' : 'onsite');
      const { data, error } = await client.rpc('record_attendance_check_in_v2', {
        p_lat: typeof payload.lat === 'number' ? payload.lat : null,
        p_lng: typeof payload.lng === 'number' ? payload.lng : null,
        p_accuracy_m: typeof payload.accuracyM === 'number' ? payload.accuracyM : null,
        p_work_mode: mode,
        p_work_mode_detail: nullableText(payload.workModeDetail),
        p_location_name: nullableText(payload.locationName),
        p_province: nullableText(payload.province),
        p_task_detail: nullableText(payload.taskDetail),
        p_offsite_reason: nullableText(payload.offsiteReason),
        p_proof_path: uploaded?.path ?? null,
        p_proof_name: uploaded?.name ?? null,
        p_proof_mime: uploaded?.mime ?? null,
        p_proof_size: uploaded?.size ?? null,
        p_gps_unavailable: Boolean(payload.gpsUnavailable),
        p_gps_unavailable_reason: nullableText(payload.gpsUnavailableReason),
        p_offsite_mission_id: nullableUuid(payload.offsiteMissionId),
      });

      if (error) {
        toast('error', 'ลงเวลาเข้างานไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      await refreshAllData();
      const resObj = (data as { id?: string; warning?: string; approval_status?: string } | null) ?? {};
      if (resObj.approval_status === 'pending') {
        toast('success', 'บันทึกเวลาเข้างานจริงแล้ว (รออนุมัติ)', 'ส่งแจ้งเตือนให้พี่เลี้ยงตรวจสอบและแจ้งครูนิเทศรับทราบแล้ว');
      } else {
        toast('success', 'ลงเวลาเข้างานสำเร็จ', resObj.warning);
      }
      return { ok: true, warning: resObj.warning, recordId: resObj.id };
    },
    [currentUser, getActiveMentorMatch, refreshAllData, requireClient, toast, uploadAttendanceFile]
  );

  const checkOutAttendance = useCallback(
    async (
      recordId: string,
      lat?: number,
      lng?: number,
      accuracyM?: number,
      opts?: {
        isOffsite?: boolean;
        workMode?: WorkMode;
        workModeDetail?: string;
        locationName?: string;
        province?: string;
        taskDetail?: string;
        offsiteReason?: string;
        proofFile?: File | null;
        gpsUnavailable?: boolean;
        gpsUnavailableReason?: string;
      }
    ): Promise<{ ok: boolean; error?: string; netMinutes?: number; actualMinutes?: number }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const check = requireUuid(recordId, 'รายการลงเวลา');
      if (!check.ok) return { ok: false, error: check.error };

      let uploaded: { path: string; name: string; mime: string; size: number } | null = null;
      if (opts?.proofFile) {
        const up = await uploadAttendanceFile(opts.proofFile);
        if ('error' in up) {
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        uploaded = up;
      }

      const { data, error } = await client.rpc('record_attendance_check_out_v2', {
        p_record_id: check.value,
        p_lat: typeof lat === 'number' ? lat : null,
        p_lng: typeof lng === 'number' ? lng : null,
        p_accuracy_m: typeof accuracyM === 'number' ? accuracyM : null,
        p_is_offsite: Boolean(opts?.isOffsite),
        p_work_mode: opts?.workMode ?? null,
        p_work_mode_detail: nullableText(opts?.workModeDetail),
        p_location_name: nullableText(opts?.locationName),
        p_province: nullableText(opts?.province),
        p_task_detail: nullableText(opts?.taskDetail),
        p_offsite_reason: nullableText(opts?.offsiteReason),
        p_proof_path: uploaded?.path ?? null,
        p_proof_name: uploaded?.name ?? null,
        p_proof_mime: uploaded?.mime ?? null,
        p_gps_unavailable: Boolean(opts?.gpsUnavailable),
        p_gps_unavailable_reason: nullableText(opts?.gpsUnavailableReason),
      });
      if (error) {
        toast('error', 'ลงเวลาออกงานไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      const resObj = (data as { net_minutes?: number; actual_minutes?: number; is_checkout_offsite?: boolean } | null) ?? {};
      toast(
        'success',
        resObj.is_checkout_offsite ? 'บันทึกเวลาออกงานนอกสถานที่แล้ว (รออนุมัติ)' : 'ลงเวลาออกงานสำเร็จ'
      );
      return { ok: true, netMinutes: resObj.net_minutes, actualMinutes: resObj.actual_minutes };
    },
    [refreshAllData, requireClient, toast, uploadAttendanceFile]
  );

  const reviewOffsiteAttendance = useCallback(
    async (
      attendanceId: string,
      decision: 'approved' | 'rejected' | 'revision_requested',
      note?: string,
      file?: File | null
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const check = requireUuid(attendanceId, 'รายการลงเวลา');
      if (!check.ok) return { ok: false, error: check.error };
      let uploaded: { path: string; name: string; mime: string } | null = null;
      if (file) {
        const up = await uploadAttendanceFile(file);
        if ('error' in up) {
          toast('error', 'อัปโหลดไฟล์แนบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        uploaded = up;
      }
      const { error } = await client.rpc('review_offsite_attendance_v2', {
        p_attendance_id: check.value,
        p_decision: decision,
        p_note: nullableText(note),
        p_attachment_path: uploaded?.path ?? null,
        p_attachment_name: uploaded?.name ?? null,
        p_attachment_mime: uploaded?.mime ?? null,
      });
      if (error) {
        toast('error', 'บันทึกผลการพิจารณาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        decision === 'approved'
          ? 'อนุมัติการลงเวลานอกสถานที่แล้ว'
          : decision === 'revision_requested'
          ? 'ส่งคำขอข้อมูลเพิ่มเติมแล้ว'
          : 'ไม่อนุมัติการลงเวลานอกสถานที่แล้ว'
      );
      return { ok: true };
    },
    [refreshAllData, requireClient, toast, uploadAttendanceFile]
  );

  const teacherAcknowledgeAttendance = useCallback(
    async (attendanceId: string, comment?: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('teacher_acknowledge_attendance_secure', {
        p_attendance_id: attendanceId,
        p_comment: nullableText(comment),
      });
      if (error) {
        toast('error', 'บันทึกการรับทราบไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'รับทราบข้อมูลการลงเวลาแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const addAttendanceMessage = useCallback(
    async (attendanceId: string, body: string, file?: File | null): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let uploaded: { path: string; name: string; mime: string } | null = null;
      if (file) {
        const up = await uploadAttendanceFile(file);
        if ('error' in up) {
          toast('error', 'อัปโหลดไฟล์แนบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        uploaded = up;
      }
      const { error } = await client.rpc('add_attendance_message_secure', {
        p_attendance_id: attendanceId,
        p_body: body.trim(),
        p_attachment_path: uploaded?.path ?? null,
        p_attachment_name: uploaded?.name ?? null,
        p_attachment_mime: uploaded?.mime ?? null,
      });
      if (error) {
        toast('error', 'ส่งข้อความไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ส่งข้อความเรียบร้อย');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast, uploadAttendanceFile]
  );

  const submitAttendanceCorrection = useCallback(
    async (payload: { workDate: string; requestedCheckIn: string; requestedCheckOut: string; reason: string }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, message: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const match = getActiveMentorMatch(currentUser.id);
      if (!match) return { ok: false, message: 'ยังไม่มีพี่เลี้ยงสถานประกอบการ' };
      const { error } = await client.from('attendance_corrections').insert({
        student_id: currentUser.id,
        mentor_id: match.mentorId,
        work_date: payload.workDate,
        requested_check_in: payload.requestedCheckIn,
        requested_check_out: payload.requestedCheckOut,
        reason: payload.reason,
      });
      if (error) return { ok: false, message: error.message };
      await refreshAllData();
      toast('success', 'ส่งคำขอแก้ไขเวลาย้อนหลังแล้ว');
      return { ok: true, message: 'ส่งคำขอสำเร็จ' };
    },
    [currentUser, getActiveMentorMatch, refreshAllData, requireClient, toast]
  );

  const reviewAttendanceCorrection = useCallback(
    async (id: string, status: ReviewStatus, mentorNote: string) => {
      const client = requireClient();
      if (!client) return;
      const { error } = await client
        .from('attendance_corrections')
        .update({ status, mentor_note: mentorNote, reviewed_at: new Date().toISOString() })
        .eq('id', id);
      if (error) toast('error', 'ดำเนินการไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'อัปเดตคำขอแก้ไขเวลาแล้ว');
      }
    },
    [refreshAllData, requireClient, toast]
  );

  // --- Daily Logs ---
  const saveDailyLog = useCallback(
    async (payload: { id?: string; logDate: string; summary: string; skillsLearned: string; problems: string; solutions: string; attachmentNames: string[]; studentSignature?: string; submit: boolean }) => {
      const client = requireClient();
      if (!client || !currentUser || !activeRound) return;
      const row = {
        student_id: currentUser.id,
        mentor_id: nullableUuid(getActiveMentorMatch(currentUser.id)?.mentorId),
        round_id: activeRound.id,
        log_date: payload.logDate,
        summary: payload.summary,
        skills_learned: payload.skillsLearned,
        problems: payload.problems,
        solutions: payload.solutions,
        attachments: payload.attachmentNames,
        student_signature_url: nullableText(payload.studentSignature),
        status: payload.submit ? 'submitted' : 'draft',
        submitted_at: payload.submit ? new Date().toISOString() : null,
      };
      const existingLogId = nullableUuid(payload.id);
      const { error } = existingLogId
        ? await client.from('daily_logs').update(row).eq('id', existingLogId)
        : await client.from('daily_logs').insert(row);
      if (error) toast('error', 'บันทึกประจำวันไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', payload.submit ? 'ส่งบันทึกประจำวันแล้ว' : 'บันทึกฉบับร่างแล้ว');
      }
    },
    [activeRound, currentUser, getActiveMentorMatch, refreshAllData, requireClient, toast]
  );

  const reviewDailyLog = useCallback(
    async (logId: string, status: ReviewStatus, feedback: string, mentorSignature?: string) => {
      const client = requireClient();
      if (!client) return;
      const { error } = await client
        .from('daily_logs')
        .update({ status, mentor_feedback: feedback, mentor_signature_url: mentorSignature ?? null, reviewed_at: new Date().toISOString() })
        .eq('id', logId);
      if (error) toast('error', 'ตรวจบันทึกไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'บันทึกผลการตรวจสอบเรียบร้อย');
      }
    },
    [refreshAllData, requireClient, toast]
  );

  // --- Tasks (Atomic RPCs + Real Private Storage 10MB/10 files + Multi-Links + Progress) ---
  const inferTaskMimeType = (file: File): string => {
    if (file.type && file.type.trim() !== '') return file.type;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const map: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain',
      csv: 'text/csv',
      zip: 'application/zip',
      mp4: 'video/mp4',
      webm: 'video/webm',
      mov: 'video/quicktime',
    };
    return map[ext] || 'application/octet-stream';
  };

  const uploadTaskFiles = useCallback(
    async (
      bucket: 'task-attachments' | 'task-submissions',
      files: File[],
      onProgress?: (percent: number, label: string) => void
    ): Promise<{ ok: true; items: TaskAttachment[] } | { ok: false; error: string }> => {
      if (!files.length) return { ok: true, items: [] };
      if (files.length > TASK_MAX_FILES) {
        return { ok: false, error: `สามารถแนบไฟล์ได้ไม่เกิน ${TASK_MAX_FILES} ไฟล์ต่อการส่งหนึ่งครั้ง` };
      }
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนอัปโหลดไฟล์' };
      const uploaded: TaskAttachment[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (file.size > TASK_MAX_UPLOAD_BYTES) {
          return {
            ok: false,
            error: `ไฟล์ "${file.name}" มีขนาดเกิน 10 MB (${(file.size / 1024 / 1024).toFixed(2)} MB)`,
          };
        }
        onProgress?.(
          Math.round((i / files.length) * 80),
          `กำลังอัปโหลดไฟล์ (${i + 1}/${files.length}): ${file.name}`
        );
        const contentType = inferTaskMimeType(file);
        const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
        const safePath = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: upErr } = await client.storage.from(bucket).upload(safePath, file, {
          contentType,
          upsert: false,
        });
        if (upErr) {
          return { ok: false, error: `อัปโหลด "${file.name}" ไม่สำเร็จ: ${upErr.message}` };
        }
        uploaded.push({
          path: safePath,
          bucket,
          name: file.name,
          mime: contentType,
          size: file.size,
        });
        onProgress?.(
          Math.round(((i + 1) / files.length) * 80),
          `อัปโหลดสำเร็จ (${i + 1}/${files.length}): ${file.name}`
        );
      }
      return { ok: true, items: uploaded };
    },
    [currentUser, requireClient]
  );

  const mapStorageSignedUrlError = (rawMessage?: string, bucket?: string): string => {
    const msg = (rawMessage || '').trim();
    const lower = msg.toLowerCase();
    if (!msg) return 'ไม่สามารถสร้างลิงก์เปิดไฟล์ได้ กรุณาลองใหม่อีกครั้ง';
    if (lower.includes('database schema is invalid') || lower.includes('incompatible') || lower.includes('databaseinvalidobjectdefinition')) {
      return 'ระบบจัดเก็บไฟล์ Supabase Storage แจ้งข้อผิดพลาด Schema/Policy ไม่ตรงกัน (กรุณารัน supabase/migrations/0024_fix_storage_schema_and_task_files.sql และตรวจด้วย supabase/diagnostics/check_task_storage_schema.sql)';
    }
    if (lower.includes('bucket not found')) {
      return `ไม่พบพื้นที่จัดเก็บไฟล์ (${bucket || 'storage'}) กรุณาตรวจสอบการตั้งค่า Supabase Storage`;
    }
    if (lower.includes('object not found') || lower.includes('not found') || lower.includes('404')) {
      return 'ไม่พบไฟล์ในระบบจัดเก็บ หรือบัญชีของคุณไม่มีสิทธิ์เข้าถึงไฟล์นี้ (ตรวจสอบ Storage Policy ใน Migration 0024)';
    }
    if (lower.includes('row-level security') || lower.includes('permission') || lower.includes('unauthorized') || lower.includes('403')) {
      return 'คุณไม่มีสิทธิ์เข้าถึงไฟล์นี้ตามสิทธิ์ของบทบาท (กรุณาตรวจสอบการรัน Migration 0024)';
    }
    if (lower.includes('jwt') || lower.includes('expired') || lower.includes('token')) {
      return 'เซสชันการเข้าสู่ระบบหมดอายุ กรุณากดลองใหม่หรือเข้าสู่ระบบอีกครั้ง';
    }
    if (lower.includes('fetch') || lower.includes('network') || lower.includes('timeout')) {
      return 'เชื่อมต่อระบบจัดเก็บไฟล์ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่';
    }
    return `ไม่สามารถเปิดไฟล์ได้: ${msg}`;
  };

  const getTaskFileSignedUrlResult = useCallback(
    async (
      bucket: 'task-attachments' | 'task-submissions',
      path: string
    ): Promise<{ url: string | null; error?: string; expiresAt?: number }> => {
      const client = requireClient();
      if (!client) {
        return { url: null, error: 'ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase' };
      }
      let effBucket: 'task-attachments' | 'task-submissions' = bucket;
      let cleanPath = String(path || '').trim().replace(/^\/+/, '');
      // Strip full URL or redundant bucket prefix safely
      const urlMatch = cleanPath.match(/\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/?#]+)\/([^?#]+)/i);
      if (urlMatch) {
        if (urlMatch[1] === 'task-attachments' || urlMatch[1] === 'task-submissions') {
          effBucket = urlMatch[1];
        }
        cleanPath = urlMatch[2].replace(/^\/+/, '');
      }
      if (cleanPath.startsWith('task-submissions/')) {
        effBucket = 'task-submissions';
        cleanPath = cleanPath.slice('task-submissions/'.length).replace(/^\/+/, '');
      } else if (cleanPath.startsWith('task-attachments/')) {
        effBucket = 'task-attachments';
        cleanPath = cleanPath.slice('task-attachments/'.length).replace(/^\/+/, '');
      }
      if (!cleanPath) {
        return { url: null, error: 'ไม่พบตำแหน่งจัดเก็บไฟล์ (file_path ว่างเปล่า)' };
      }
      try {
        const ttlSeconds = 3600;
        let { data, error } = await client.storage.from(effBucket).createSignedUrl(cleanPath, ttlSeconds);

        // Retry once with decoded path ONLY if a legacy percent-encoded path returned "not found"
        if (
          (error || !data?.signedUrl) &&
          cleanPath.includes('%') &&
          (error?.message || '').toLowerCase().includes('not found')
        ) {
          try {
            const decoded = decodeURIComponent(cleanPath).replace(/^\/+/, '');
            if (decoded && decoded !== cleanPath) {
              const retryRes = await client.storage.from(effBucket).createSignedUrl(decoded, ttlSeconds);
              data = retryRes.data;
              error = retryRes.error;
            }
          } catch {
            // Keep original error
          }
        }

        if (error || !data?.signedUrl) {
          const reason = mapStorageSignedUrlError(error?.message, effBucket);
          console.warn('[Storage SignedUrl Error]', {
            bucket: effBucket,
            path: cleanPath,
            errorName: error?.name,
            statusCode: (error as { statusCode?: unknown } | null)?.statusCode,
            message: error?.message,
          });
          return { url: null, error: reason };
        }
        return {
          url: data.signedUrl,
          // Mark client expiry 5 minutes early so we auto-refresh before expiration
          expiresAt: Date.now() + (ttlSeconds - 300) * 1000,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[Storage SignedUrl Exception]', { bucket: effBucket, path: cleanPath, message });
        return { url: null, error: mapStorageSignedUrlError(message, effBucket) };
      }
    },
    [requireClient]
  );

  const getTaskFileSignedUrl = useCallback(
    async (bucket: 'task-attachments' | 'task-submissions', path: string): Promise<string | null> => {
      const res = await getTaskFileSignedUrlResult(bucket, path);
      return res.url;
    },
    [getTaskFileSignedUrlResult]
  );

  const createTask = useCallback(
    async (payload: {
      title: string;
      description: string;
      priority: TaskItem['priority'];
      assignmentMode: 'individual' | 'group';
      groupName?: string;
      dueAt: string;
      maxScore: number;
      allowedFormats: TaskSubmissionFormat[];
      allowResubmission: boolean;
      files?: File[];
      assignedStudentIds: string[];
      onProgress?: (percent: number, label: string) => void;
    }): Promise<{ ok: boolean; taskId?: string; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const validStudents = payload.assignedStudentIds.filter(isValidUuid);
      if (validStudents.length === 0) {
        return { ok: false, error: 'กรุณาเลือกนักศึกษาอย่างน้อย 1 คน' };
      }

      let attachments: TaskAttachment[] = [];
      if (payload.files && payload.files.length > 0) {
        const up = await uploadTaskFiles('task-attachments', payload.files, payload.onProgress);
        if (!up.ok) {
          toast('error', 'อัปโหลดไฟล์ประกอบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        attachments = up.items;
      }

      payload.onProgress?.(90, 'กำลังบันทึกการมอบหมายงาน...');
      const isoDue = payload.dueAt ? new Date(payload.dueAt).toISOString() : null;
      const { data, error } = await client.rpc('create_task_secure', {
        p_title: payload.title.trim(),
        p_description: payload.description.trim(),
        p_priority: payload.priority,
        p_due_at: isoDue,
        p_max_score: payload.maxScore,
        p_assignment_mode: payload.assignmentMode,
        p_group_name: nullableText(payload.groupName),
        p_allowed_formats:
          payload.allowedFormats.length > 0
            ? payload.allowedFormats
            : ['text', 'image', 'pdf', 'word', 'excel', 'powerpoint', 'txt', 'zip', 'link'],
        p_allow_resubmission: payload.allowResubmission,
        p_attachments: attachments,
        p_assigned_student_ids: validStudents,
        p_round_id: activeRound?.id ?? null,
      });
      if (error) {
        toast('error', 'มอบหมายงานไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      payload.onProgress?.(100, 'มอบหมายงานสำเร็จ');
      await refreshAllData();
      toast('success', 'มอบหมายงานเรียบร้อย', 'ระบบส่งแจ้งเตือนไปยังนักศึกษาที่เลือกแล้ว');
      return { ok: true, taskId: data ? String(data) : undefined };
    },
    [activeRound, currentUser, refreshAllData, requireClient, toast, uploadTaskFiles]
  );

  const markTaskInProgress = useCallback(
    async (assignmentId: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('mark_task_in_progress_secure', {
        p_assignment_id: assignmentId,
      });
      if (error) {
        toast('error', 'อัปเดตสถานะไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'เปลี่ยนสถานะเป็นกำลังดำเนินการแล้ว');
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const submitTaskVersion = useCallback(
    async (
      assignmentId: string,
      payload: {
        note: string;
        submissionUrl?: string;
        submissionLinks?: TaskLinkItem[];
        files?: File[];
        existingFiles?: TaskAttachment[];
        onProgress?: (percent: number, label: string) => void;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };

      const existingCount = payload.existingFiles?.length ?? 0;
      const newCount = payload.files?.length ?? 0;
      if (existingCount + newCount > TASK_MAX_FILES) {
        const msg = `สามารถแนบไฟล์ได้ไม่เกิน ${TASK_MAX_FILES} ไฟล์ต่อการส่งหนึ่งครั้ง`;
        toast('error', 'จำนวนไฟล์เกินกำหนด', msg);
        return { ok: false, error: msg };
      }

      const cleanLinks: TaskLinkItem[] = (payload.submissionLinks ?? [])
        .map((l) => ({ url: l.url.trim(), label: (l.label || '').trim() || l.url.trim() }))
        .filter((l) => /^https?:\/\//i.test(l.url));
      if (cleanLinks.length === 0 && payload.submissionUrl && /^https?:\/\//i.test(payload.submissionUrl.trim())) {
        cleanLinks.push({ url: payload.submissionUrl.trim(), label: payload.submissionUrl.trim() });
      }

      let uploadedFiles: TaskAttachment[] = [...(payload.existingFiles ?? [])];
      if (payload.files && payload.files.length > 0) {
        const up = await uploadTaskFiles('task-submissions', payload.files, payload.onProgress);
        if (!up.ok) {
          toast('error', 'อัปโหลดไฟล์งานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        uploadedFiles = [...uploadedFiles, ...up.items];
      }

      payload.onProgress?.(90, 'กำลังบันทึกการส่งงาน...');
      const { error } = await client.rpc('submit_task_version_secure', {
        p_assignment_id: assignmentId,
        p_note: payload.note.trim(),
        p_files: uploadedFiles,
        p_submission_url: cleanLinks[0]?.url ?? nullableText(payload.submissionUrl),
        p_submission_links: cleanLinks,
      });
      if (error) {
        toast('error', 'ส่งงานไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      payload.onProgress?.(100, 'ส่งงานสำเร็จ');
      await refreshAllData();
      toast('success', 'ส่งงานเรียบร้อยแล้ว', 'ระบบบันทึกวันเวลาและแจ้งเตือนผู้มอบหมายงานแล้ว');
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast, uploadTaskFiles]
  );

  const requestTaskExtension = useCallback(
    async (
      assignmentId: string,
      requestedDueAt: string,
      reason: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const isoDue = requestedDueAt ? new Date(requestedDueAt).toISOString() : null;
      const { error } = await client.rpc('request_task_extension_secure', {
        p_assignment_id: assignmentId,
        p_requested_due_at: isoDue,
        p_reason: reason.trim(),
      });
      if (error) {
        toast('error', 'ขอขยายเวลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ส่งคำขอขยายเวลาแล้ว');
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const updateTaskDetails = useCallback(
    async (
      taskId: string,
      payload: {
        title: string;
        description: string;
        priority: TaskItem['priority'];
        dueAt: string;
        maxScore: number;
        allowResubmission: boolean;
        groupName?: string;
        existingAttachments?: TaskAttachment[];
        newFiles?: File[];
        onProgress?: (percent: number, label: string) => void;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };

      const existing = payload.existingAttachments ?? [];
      const incoming = payload.newFiles ?? [];
      if (existing.length + incoming.length > TASK_MAX_FILES) {
        const msg = `สามารถแนบไฟล์ได้ไม่เกิน ${TASK_MAX_FILES} ไฟล์`;
        toast('error', 'จำนวนไฟล์เกินกำหนด', msg);
        return { ok: false, error: msg };
      }

      let finalAttachments: TaskAttachment[] = [...existing];
      if (incoming.length > 0) {
        const up = await uploadTaskFiles('task-attachments', incoming, payload.onProgress);
        if (!up.ok) {
          toast('error', 'อัปโหลดไฟล์ประกอบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        finalAttachments = [...finalAttachments, ...up.items];
      }

      payload.onProgress?.(90, 'กำลังบันทึกรายละเอียดงาน...');
      const isoDue = payload.dueAt ? new Date(payload.dueAt).toISOString() : null;
      const { error } = await client.rpc('update_task_details_secure', {
        p_task_id: taskId,
        p_title: payload.title.trim(),
        p_description: payload.description.trim(),
        p_priority: payload.priority,
        p_due_at: isoDue,
        p_max_score: payload.maxScore,
        p_allow_resubmission: payload.allowResubmission,
        p_group_name: nullableText(payload.groupName),
        p_attachments: finalAttachments,
      });
      if (error) {
        toast('error', 'แก้ไขรายละเอียดงานไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      payload.onProgress?.(100, 'บันทึกสำเร็จ');
      await refreshAllData();
      toast('success', 'อัปเดตรายละเอียดงานเรียบร้อยแล้ว', 'ระบบแจ้งเตือนนักศึกษาที่ได้รับมอบหมายแล้ว');
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast, uploadTaskFiles]
  );

  const reviewTaskSubmission = useCallback(
    async (
      assignmentId: string,
      status: 'approved' | 'revision_requested' | 'info_requested',
      score: number | null,
      feedback: string,
      feedbackFiles?: File[],
      onProgress?: (percent: number, label: string) => void,
      feedbackLinks?: TaskLinkItem[]
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };

      const cleanFbLinks: TaskLinkItem[] = (feedbackLinks ?? [])
        .map((l) => ({ url: l.url.trim(), label: (l.label || '').trim() || l.url.trim() }))
        .filter((l) => /^https?:\/\//i.test(l.url));

      let fbAttachments: TaskAttachment[] = [];
      if (feedbackFiles && feedbackFiles.length > 0) {
        const up = await uploadTaskFiles('task-submissions', feedbackFiles, onProgress);
        if (!up.ok) {
          toast('error', 'อัปโหลดไฟล์ตอบกลับไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        fbAttachments = up.items;
      }

      onProgress?.(90, 'กำลังบันทึกผลการตรวจงาน...');
      const { error } = await client.rpc('review_task_submission_secure', {
        p_assignment_id: assignmentId,
        p_status: status,
        p_score: score,
        p_feedback: feedback.trim(),
        p_feedback_attachments: fbAttachments,
        p_feedback_links: cleanFbLinks,
      });
      if (error) {
        toast('error', 'บันทึกผลการตรวจไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      onProgress?.(100, 'บันทึกผลการตรวจเรียบร้อย');
      await refreshAllData();
      toast(
        'success',
        status === 'approved'
          ? 'บันทึกผลตรวจและให้คะแนนเรียบร้อยแล้ว'
          : status === 'info_requested'
          ? 'ส่งคำขอข้อมูล/หลักฐานเพิ่มเติมให้นักศึกษาแล้ว'
          : 'ส่งงานกลับให้นักศึกษาแก้ไขแล้ว'
      );
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast, uploadTaskFiles]
  );

  const reviewTaskExtension = useCallback(
    async (
      assignmentId: string,
      status: 'approved' | 'rejected',
      note?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('review_task_extension_secure', {
        p_assignment_id: assignmentId,
        p_status: status,
        p_note: nullableText(note),
      });
      if (error) {
        toast('error', 'อัปเดตคำขอขยายเวลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', status === 'approved' ? 'อนุมัติขยายเวลาแล้ว' : 'ปฏิเสธคำขอขยายเวลาแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const triggerUpcomingTaskReminders = useCallback(async () => {
    const client = requireClient();
    if (!client || !currentUser || currentUser.role !== 'student') return;
    await client.rpc('notify_upcoming_due_tasks');
  }, [currentUser, requireClient]);

  // --- Leaves (Strict RPC + Private Storage + Timeline + Replies) ---
  const uploadLeaveEvidenceFile = useCallback(
    async (file: File) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false as const, error: 'กรุณาเข้าสู่ระบบก่อนอัปโหลดไฟล์' };
      const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
      if (file.size > 5 * 1024 * 1024) {
        return { ok: false as const, error: 'ขนาดไฟล์ต้องไม่เกิน 5 MB' };
      }
      if (!allowed.includes(file.type)) {
        return { ok: false as const, error: 'รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP) หรือ PDF เท่านั้น' };
      }
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const path = `${currentUser.id}/${crypto.randomUUID()}.${ext}`;
      const { error } = await client.storage
        .from(STORAGE_BUCKETS.leaveEvidence)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) return { ok: false as const, error: error.message };
      return {
        ok: true as const,
        path,
        name: file.name,
        mime: file.type,
        size: file.size,
      };
    },
    [currentUser, requireClient]
  );

  const submitLeaveRequest = useCallback(
    async (payload: {
      leaveType: LeaveType;
      durationType: LeaveRequest['durationType'];
      startDate: string;
      endDate: string;
      reason: string;
      contactInfo?: string;
      file?: File | null;
    }): Promise<{ ok: boolean; leaveId?: string; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser || !activeRound) {
        const msg = !activeRound
          ? 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ'
          : 'กรุณาเข้าสู่ระบบก่อนยื่นใบลา';
        toast('warning', 'ยังไม่สามารถยื่นใบลาได้', msg);
        return { ok: false, error: msg };
      }

      const effectiveEnd = payload.durationType === 'full_day' ? payload.endDate : payload.startDate;
      if (!payload.startDate || !effectiveEnd) {
        const msg = 'กรุณาเลือกวันที่เริ่มลาและวันที่สิ้นสุดการลาให้ครบถ้วน';
        toast('error', 'ข้อมูลไม่ครบถ้วน', msg);
        return { ok: false, error: msg };
      }
      if (effectiveEnd < payload.startDate) {
        const msg = 'วันที่สิ้นสุดการลาต้องไม่ก่อนวันที่เริ่มลา';
        toast('error', 'ช่วงวันที่ไม่ถูกต้อง', msg);
        return { ok: false, error: msg };
      }
      if (!payload.reason.trim()) {
        const msg = 'กรุณาระบุเหตุผลการลา';
        toast('error', 'ข้อมูลไม่ครบถ้วน', msg);
        return { ok: false, error: msg };
      }

      let evidencePath: string | null = null;
      let evidenceName: string | null = null;
      let evidenceMime: string | null = null;
      let evidenceSize: number | null = null;

      if (payload.file) {
        const up = await uploadLeaveEvidenceFile(payload.file);
        if (!up.ok) {
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        evidencePath = up.path;
        evidenceName = up.name;
        evidenceMime = up.mime;
        evidenceSize = up.size;
      }

      const { data, error } = await client.rpc('submit_leave_request_secure', {
        p_round_id: activeRound.id,
        p_leave_type: payload.leaveType,
        p_duration_type: payload.durationType,
        p_start_date: payload.startDate,
        p_end_date: effectiveEnd,
        p_reason: payload.reason.trim(),
        p_contact_info: nullableText(payload.contactInfo),
        p_evidence_path: evidencePath,
        p_evidence_file_name: evidenceName,
        p_evidence_mime_type: evidenceMime,
        p_evidence_file_size: evidenceSize,
      });

      if (error) {
        toast('error', 'ยื่นใบลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ยื่นใบลาเรียบร้อยแล้ว', 'ส่งการแจ้งเตือนไปยังพี่เลี้ยงและครูนิเทศแล้ว');
      return { ok: true, leaveId: data ? String(data) : undefined };
    },
    [activeRound, currentUser, refreshAllData, requireClient, toast, uploadLeaveEvidenceFile]
  );

  const updateOrCancelLeave = useCallback(
    async (
      leaveId: string,
      action: 'edit' | 'cancel',
      payload?: { reason?: string; contactInfo?: string; note?: string }
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('update_or_cancel_leave_secure', {
        p_leave_id: leaveId,
        p_action: action,
        p_reason: nullableText(payload?.reason),
        p_contact_info: nullableText(payload?.contactInfo),
        p_note: nullableText(payload?.note),
      });
      if (error) {
        toast('error', action === 'cancel' ? 'ยกเลิกใบลาไม่สำเร็จ' : 'แก้ไขใบลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', action === 'cancel' ? 'ยกเลิกใบลาเรียบร้อยแล้ว' : 'อัปเดตใบลาและส่งพิจารณาใหม่แล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const mentorReviewLeave = useCallback(
    async (
      leaveId: string,
      status: 'approved' | 'rejected' | 'revision_requested',
      note: string,
      file?: File | null
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let attPath: string | null = null;
      let attName: string | null = null;
      let attMime: string | null = null;
      let attSize: number | null = null;
      if (file) {
        const up = await uploadLeaveEvidenceFile(file);
        if (!up.ok) {
          toast('error', 'อัปโหลดเอกสารไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        attPath = up.path;
        attName = up.name;
        attMime = up.mime;
        attSize = up.size;
      }

      const { error } = await client.rpc('mentor_review_leave_secure', {
        p_leave_id: leaveId,
        p_status: status,
        p_note: nullableText(note),
        p_attachment_path: attPath,
        p_attachment_name: attName,
        p_attachment_mime: attMime,
        p_attachment_size: attSize,
      });
      if (error) {
        toast('error', 'พิจารณาใบลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        status === 'approved'
          ? 'อนุมัติใบลาเรียบร้อยแล้ว'
          : status === 'rejected'
          ? 'ไม่อนุมัติใบลาเรียบร้อยแล้ว'
          : 'ส่งคำขอข้อมูลเพิ่มเติมแล้ว'
      );
      return { ok: true };
    },
    [refreshAllData, requireClient, toast, uploadLeaveEvidenceFile]
  );

  const teacherAcknowledgeLeave = useCallback(
    async (leaveId: string, comment?: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('teacher_acknowledge_leave_secure', {
        p_leave_id: leaveId,
        p_comment: nullableText(comment),
      });
      if (error) {
        toast('error', 'ดำเนินการไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ครูนิเทศรับทราบใบลาเรียบร้อยแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const requestLeaveCancellation = useCallback(
    async (
      leaveId: string,
      payload?: { reason?: string; file?: File | null }
    ): Promise<{ ok: boolean; cancelRequestId?: string; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let evPath: string | null = null;
      let evName: string | null = null;
      let evMime: string | null = null;
      let evSize: number | null = null;
      if (payload?.file) {
        const up = await uploadLeaveEvidenceFile(payload.file);
        if (!up.ok) {
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        evPath = up.path;
        evName = up.name;
        evMime = up.mime;
        evSize = up.size;
      }
      const { data, error } = await client.rpc('request_leave_cancellation_secure', {
        p_leave_id: leaveId,
        p_reason: nullableText(payload?.reason),
        p_evidence_path: evPath,
        p_evidence_name: evName,
        p_evidence_mime: evMime,
        p_evidence_size: evSize,
      });
      if (error) {
        toast('error', 'ส่งคำขอยกเลิกใบลาไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ส่งคำขอยกเลิกใบลาแล้ว', 'ระบบส่งแจ้งเตือนไปยังพี่เลี้ยงและครูนิเทศเพื่อพิจารณาแล้ว');
      return { ok: true, cancelRequestId: data ? String(data) : undefined };
    },
    [refreshAllData, requireClient, toast, uploadLeaveEvidenceFile]
  );

  const mentorReviewLeaveCancellation = useCallback(
    async (
      cancelRequestId: string,
      decision: 'approved' | 'rejected',
      note: string,
      file?: File | null,
      leaveId?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let attPath: string | null = null;
      let attName: string | null = null;
      let attMime: string | null = null;
      let attSize: number | null = null;
      if (file) {
        const up = await uploadLeaveEvidenceFile(file);
        if (!up.ok) {
          toast('error', 'อัปโหลดไฟล์แนบไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        attPath = up.path;
        attName = up.name;
        attMime = up.mime;
        attSize = up.size;
      }

      const useByLeaveFallback = !cancelRequestId && Boolean(leaveId);
      const { error } = useByLeaveFallback
        ? await client.rpc('mentor_review_leave_cancellation_by_leave_secure', {
            p_leave_id: leaveId,
            p_decision: decision,
            p_note: nullableText(note),
            p_attachment_path: attPath,
            p_attachment_name: attName,
            p_attachment_mime: attMime,
            p_attachment_size: attSize,
          })
        : await client.rpc('mentor_review_leave_cancellation_secure', {
            p_cancel_request_id: cancelRequestId,
            p_decision: decision,
            p_note: nullableText(note),
            p_attachment_path: attPath,
            p_attachment_name: attName,
            p_attachment_mime: attMime,
            p_attachment_size: attSize,
          });

      if (error) {
        toast('error', 'พิจารณาคำขอยกเลิกไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        decision === 'approved' ? 'อนุมัติการยกเลิกใบลาแล้ว' : 'ไม่อนุมัติคำขอยกเลิกใบลา',
        decision === 'approved' ? 'อัปเดตปฏิทินและยอดวันลาสะสมอัตโนมัติแล้ว' : 'คืนสถานะใบลาเดิมก่อนส่งคำขอยกเลิกแล้ว'
      );
      return { ok: true };
    },
    [refreshAllData, requireClient, toast, uploadLeaveEvidenceFile]
  );

  const teacherAcknowledgeLeaveCancellation = useCallback(
    async (cancelRequestId: string, comment?: string): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      const { error } = await client.rpc('teacher_acknowledge_leave_cancellation_secure', {
        p_cancel_request_id: cancelRequestId,
        p_comment: nullableText(comment),
      });
      if (error) {
        toast('error', 'บันทึกรับทราบไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ครูนิเทศรับทราบคำขอยกเลิกใบลาแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const addLeaveMessage = useCallback(
    async (leaveId: string, body: string, file?: File | null): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      let attPath: string | null = null;
      let attName: string | null = null;
      let attMime: string | null = null;
      let attSize: number | null = null;
      if (file) {
        const up = await uploadLeaveEvidenceFile(file);
        if (!up.ok) {
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', up.error);
          return { ok: false, error: up.error };
        }
        attPath = up.path;
        attName = up.name;
        attMime = up.mime;
        attSize = up.size;
      }
      const { error } = await client.rpc('add_leave_message_secure', {
        p_leave_id: leaveId,
        p_body: body.trim(),
        p_attachment_path: attPath,
        p_attachment_name: attName,
        p_attachment_mime: attMime,
        p_attachment_size: attSize,
      });
      if (error) {
        toast('error', 'ส่งข้อความไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast('success', 'ส่งข้อความตอบกลับเรียบร้อย');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast, uploadLeaveEvidenceFile]
  );

  // --- Evaluations ---
  const saveEvaluation = useCallback(
    async (payload: { studentId: string; evaluatorRole: 'mentor' | 'teacher'; scores: Record<string, number>; comments: string; signatureDataUrl?: string; finalize: boolean }) => {
      const client = requireClient();
      if (!client || !currentUser || !activeRound) {
        if (!activeRound) toast('warning', 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน');
        return;
      }
      const studentCheck = requireUuid(payload.studentId, 'นักศึกษา');
      if (!studentCheck.ok) {
        toast('error', 'บันทึกแบบประเมินไม่สำเร็จ', studentCheck.error);
        return;
      }
      const activeCriteria = evalCriteria.filter((c) => c.evaluatorRole === payload.evaluatorRole && c.isActive);
      const maxPossible = activeCriteria.reduce((s, c) => s + c.maxScore, 0) || 100;
      const totalScore = activeCriteria.reduce((s, c) => s + (payload.scores[c.id] ?? 0), 0);
      const percentage = Number(((totalScore / maxPossible) * 100).toFixed(2));
      const { error } = await client.from('evaluations').upsert(
        {
          student_id: studentCheck.value,
          evaluator_id: currentUser.id,
          evaluator_role: payload.evaluatorRole,
          round_id: activeRound.id,
          total_score: totalScore,
          max_possible_score: maxPossible,
          percentage,
          result_label: getGradeLabel(percentage),
          comments: payload.comments,
          signature_url: nullableText(payload.signatureDataUrl),
          is_finalized: payload.finalize,
          finalized_at: payload.finalize ? new Date().toISOString() : null,
        },
        { onConflict: 'student_id,evaluator_role,round_id' }
      );
      if (error) toast('error', 'บันทึกแบบประเมินไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', payload.finalize ? 'ยืนยันผลการประเมินเรียบร้อย' : 'บันทึกร่างแบบประเมินแล้ว');
      }
    },
    [activeRound, currentUser, evalCriteria, refreshAllData, requireClient, toast]
  );

  // --- Communication ---
  const markAllNotificationsRead = useCallback(async () => {
    const client = requireClient();
    if (!client || !currentUser) return;
    await client.from('notifications').update({ is_read: true, read_at: new Date().toISOString() }).eq('user_id', currentUser.id);
    await refreshAllData();
  }, [currentUser, refreshAllData, requireClient]);

  const markNotificationRead = useCallback(
    async (id: string) => {
      const client = requireClient();
      if (!client) return;
      await client.from('notifications').update({ is_read: true, read_at: new Date().toISOString() }).eq('id', id);
      await refreshAllData();
    },
    [refreshAllData, requireClient]
  );

  const sendChatMessage = useCallback(
    async (roomId: string, content: string, fileName?: string, fileType?: string) => {
      const client = requireClient();
      if (!client || !currentUser || (!content.trim() && !fileName)) return;
      const roomCheck = requireUuid(roomId, 'ห้องแชต');
      if (!roomCheck.ok) {
        toast('error', 'ส่งข้อความไม่สำเร็จ', roomCheck.error);
        return;
      }
      const { error } = await client.from('chat_messages').insert({
        room_id: roomCheck.value,
        sender_id: currentUser.id,
        content: content.trim(),
        file_name: nullableText(fileName),
        file_type: nullableText(fileType),
      });
      if (error) toast('error', 'ส่งข้อความไม่สำเร็จ', error.message);
      else await refreshAllData();
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const createAnnouncement = useCallback(
    async (title: string, body: string, targetRoles: UserRole[], isPinned: boolean) => {
      const client = requireClient();
      if (!client || !currentUser) return;
      const { error } = await client.from('announcements').insert({
        author_id: currentUser.id,
        title,
        body,
        target_roles: targetRoles,
        is_pinned: isPinned,
      });
      if (error) toast('error', 'เผยแพร่ประกาศไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'เผยแพร่ประกาศเรียบร้อย');
      }
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const submitConfidentialReport = useCallback(
    async (payload: {
      category: string;
      subject: string;
      details: string;
      isAnonymous: boolean;
      complaintType?: 'normal' | 'confidential' | 'anonymous';
    }): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนส่งเรื่องร้องเรียน' };
      const cType = payload.isAnonymous ? 'anonymous' : payload.complaintType ?? 'confidential';
      const { error } = await client.rpc('submit_complaint_report', {
        p_category: payload.category,
        p_subject: payload.subject,
        p_details: payload.details,
        p_complaint_type: cType,
      });
      if (error) {
        toast('error', 'ส่งเรื่องไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }
      await refreshAllData();
      toast(
        'success',
        cType === 'anonymous'
          ? 'ส่งเรื่องร้องเรียนแบบไม่ระบุตัวตนแล้ว (ระบบไม่บันทึกตัวตนผู้แจ้ง)'
          : 'ส่งเรื่องร้องเรียนแบบเป็นความลับแล้ว'
      );
      return { ok: true };
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  const adminRespondReport = useCallback(
    async (id: string, status: ConfidentialReport['status'], response: string) => {
      const client = requireClient();
      if (!client || !currentUser) return;
      const { error } = await client
        .from('confidential_reports')
        .update({ status, admin_response: response, handled_by: currentUser.id })
        .eq('id', id);
      if (error) toast('error', 'อัปเดตไม่สำเร็จ', error.message);
      else {
        await refreshAllData();
        toast('success', 'บันทึกการตอบกลับเรียบร้อย');
      }
    },
    [currentUser, refreshAllData, requireClient, toast]
  );

  // --- Checklist ---
  const toggleChecklistItem = useCallback(
    async (id: string, fileName?: string) => {
      const client = requireClient();
      if (!client) return;
      const curr = checklist.find((c) => c.id === id);
      if (!curr) return;
      const { error } = await client
        .from('document_checklists')
        .update({ is_completed: fileName ? true : !curr.isCompleted, file_path: fileName ?? curr.fileName ?? null })
        .eq('id', id);
      if (error) toast('error', 'อัปเดตเอกสารไม่สำเร็จ', error.message);
      else await refreshAllData();
    },
    [checklist, refreshAllData, requireClient, toast]
  );

  // --- Supervision ---
  const mapSupervisionRow = useCallback((s: Record<string, unknown>): SupervisionItem => {
    const rawEv = Array.isArray(s.evidence_files) ? s.evidence_files : [];
    const evidenceFiles: SupervisionEvidenceItem[] = rawEv
      .map((entry): SupervisionEvidenceItem | null => {
        if (typeof entry === 'string') {
          const trimmed = entry.trim();
          return trimmed ? { name: trimmed } : null;
        }
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          const name = String(obj.name ?? obj.file_name ?? obj.path ?? '').trim();
          const path = obj.path ? String(obj.path).trim() : undefined;
          if (!name && !path) return null;
          return {
            name: name || (path ? path.split('/').pop() || 'ไฟล์หลักฐาน' : 'ไฟล์หลักฐาน'),
            path: path || undefined,
            mime: obj.mime ? String(obj.mime) : undefined,
            size: typeof obj.size === 'number' ? obj.size : undefined,
          };
        }
        return null;
      })
      .filter((x): x is SupervisionEvidenceItem => Boolean(x));

    return {
      id: String(s.id),
      teacherId: String(s.teacher_id),
      studentId: String(s.student_id),
      mentorId: s.mentor_id ? String(s.mentor_id) : undefined,
      roundId: String(s.round_id),
      visitNumber: Number(s.visit_number ?? 1),
      mode: (s.mode as 'onsite' | 'online') ?? 'onsite',
      scheduledAt: String(s.scheduled_at),
      locationOrLink: String(s.location_or_link ?? ''),
      studentStatus: (s.student_status as SupervisionItem['studentStatus']) ?? 'pending',
      rescheduleNote: s.reschedule_note ? String(s.reschedule_note) : undefined,
      mentorNotified: Boolean(s.mentor_notified_at),
      summary: s.summary ? String(s.summary) : undefined,
      strengths: s.strengths ? String(s.strengths) : undefined,
      recommendations: s.recommendations ? String(s.recommendations) : undefined,
      evidenceNames: evidenceFiles.map((e) => e.name),
      evidenceFiles,
      completedAt: s.completed_at ? String(s.completed_at) : undefined,
    };
  }, []);

  const scheduleSupervision = useCallback(
    async (payload: {
      studentId: string;
      mode: 'onsite' | 'online';
      scheduledAt: string;
      locationOrLink: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) {
        const msg = 'กรุณาเข้าสู่ระบบก่อนนัดหมายนิเทศ';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      if (currentUser.role !== 'teacher') {
        const msg = 'เฉพาะครูนิเทศที่ได้รับมอบหมายเท่านั้นที่สามารถสร้างนัดหมายนิเทศได้';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      if (!activeRound) {
        const msg = 'ยังไม่มีรอบการฝึกงานที่เปิดใช้งาน';
        toast('warning', msg);
        return { ok: false, error: msg };
      }

      const studentCheck = requireUuid(payload.studentId, 'นักศึกษา');
      if (!studentCheck.ok) {
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', studentCheck.error);
        return { ok: false, error: studentCheck.error };
      }

      const trimmedLoc = payload.locationOrLink.trim();
      if (!trimmedLoc) {
        const msg = payload.mode === 'online' ? 'กรุณาระบุลิงก์ห้องประชุมออนไลน์' : 'กรุณาระบุสถานที่เข้าพบนิเทศ';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const parsedDate = new Date(payload.scheduledAt);
      if (Number.isNaN(parsedDate.getTime())) {
        const msg = 'กรุณาระบุวันและเวลานัดหมายให้ถูกต้อง';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      const scheduledIso = parsedDate.toISOString();

      // Strictly verify accepted, active teacher-student match in the same round
      const activeTeacherMatch = teacherMatches.find(
        (tm) =>
          tm.teacherId === currentUser.id &&
          tm.studentId === studentCheck.value &&
          tm.roundId === activeRound.id &&
          tm.status === 'accepted' &&
          !tm.endedAt
      );
      if (!activeTeacherMatch) {
        const msg = 'ไม่พบการจับคู่ที่ยืนยันแล้วระหว่างคุณกับนักศึกษาที่เลือกในรอบการฝึกงานปัจจุบัน';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const effectiveRoundId = activeTeacherMatch.roundId;
      const activeMentorMatch = mentorMatches.find(
        (mm) =>
          mm.studentId === studentCheck.value &&
          mm.roundId === effectiveRoundId &&
          mm.status === 'accepted' &&
          !mm.endedAt
      );

      const roundVisits = supervisions.filter(
        (s) => s.studentId === studentCheck.value && s.roundId === effectiveRoundId
      );
      const nextVisitNumber =
        roundVisits.reduce((max, s) => Math.max(max, s.visitNumber || 0), 0) + 1;

      const { data: insertedRow, error } = await client
        .from('supervisions')
        .insert({
          teacher_id: currentUser.id,
          student_id: studentCheck.value,
          mentor_id: nullableUuid(activeMentorMatch?.mentorId),
          round_id: effectiveRoundId,
          visit_number: nextVisitNumber,
          mode: payload.mode === 'online' ? 'online' : 'onsite',
          scheduled_at: scheduledIso,
          location_or_link: trimmedLoc,
          mentor_notified_at: activeMentorMatch ? new Date().toISOString() : null,
        })
        .select('*')
        .single();

      if (error) {
        console.error('[Supervision Insert Error]', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        const friendly =
          error.code === '42501'
            ? error.message || 'คุณไม่มีสิทธิ์สร้างนัดหมายนิเทศให้นักศึกษารายนี้'
            : error.message || 'เกิดข้อผิดพลาดในการบันทึกนัดหมายนิเทศ';
        toast('error', 'นัดหมายนิเทศไม่สำเร็จ', friendly);
        return { ok: false, error: friendly };
      }

      if (insertedRow) {
        const mapped = mapSupervisionRow(insertedRow as Record<string, unknown>);
        setSupervisions((prev) => [mapped, ...prev.filter((item) => item.id !== mapped.id)]);
      }

      // Sync latest data (including notifications created by trigger 0025)
      void refreshAllData();
      toast(
        'success',
        'สร้างนัดหมายนิเทศเรียบร้อย',
        activeMentorMatch ? 'ส่งการแจ้งเตือนถึงนักศึกษาและพี่เลี้ยงแล้ว' : 'ส่งการแจ้งเตือนถึงนักศึกษาแล้ว (ยังไม่มีพี่เลี้ยงที่จับคู่ในรอบนี้)'
      );
      return { ok: true };
    },
    [
      activeRound,
      currentUser,
      mapSupervisionRow,
      mentorMatches,
      refreshAllData,
      requireClient,
      supervisions,
      teacherMatches,
      toast,
    ]
  );

  const rescheduleSupervision = useCallback(
    async (
      id: string,
      payload: { mode: 'onsite' | 'online'; scheduledAt: string; locationOrLink: string }
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) {
        return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
      }
      if (currentUser.role !== 'teacher') {
        const msg = 'เฉพาะครูนิเทศเท่านั้นที่สามารถปรับเวลานัดหมายได้';
        toast('error', 'ปรับเวลานัดหมายไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      const trimmedLoc = payload.locationOrLink.trim();
      if (!trimmedLoc) {
        const msg = payload.mode === 'online' ? 'กรุณาระบุลิงก์ห้องประชุมออนไลน์' : 'กรุณาระบุสถานที่เข้าพบนิเทศ';
        toast('error', 'ปรับเวลานัดหมายไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }
      const parsedDate = new Date(payload.scheduledAt);
      if (Number.isNaN(parsedDate.getTime())) {
        const msg = 'กรุณาระบุวันและเวลาใหม่ให้ถูกต้อง';
        toast('error', 'ปรับเวลานัดหมายไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const { data: updatedRow, error } = await client
        .from('supervisions')
        .update({
          mode: payload.mode === 'online' ? 'online' : 'onsite',
          scheduled_at: parsedDate.toISOString(),
          location_or_link: trimmedLoc,
          student_status: 'pending',
          reschedule_note: null,
        })
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        console.error('[Supervision Reschedule Error]', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        const msg = error.message || 'ไม่สามารถปรับเวลานัดหมายได้';
        toast('error', 'ปรับเวลานัดหมายไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      if (updatedRow) {
        const mapped = mapSupervisionRow(updatedRow as Record<string, unknown>);
        setSupervisions((prev) => prev.map((item) => (item.id === mapped.id ? mapped : item)));
      }
      void refreshAllData();
      toast('success', 'อัปเดตเวลานัดหมายนิเทศแล้ว', 'แจ้งเตือนนักศึกษาและพี่เลี้ยงเรียบร้อย');
      return { ok: true };
    },
    [currentUser, mapSupervisionRow, refreshAllData, requireClient, toast]
  );

  const respondSupervision = useCallback(
    async (
      id: string,
      status: 'confirmed' | 'reschedule_requested',
      note?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) {
        return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนตอบรับการนิเทศ' };
      }
      const trimmedNote = note?.trim() ?? '';
      if (status === 'reschedule_requested' && !trimmedNote) {
        const msg = 'กรุณาระบุเวลาที่สะดวกและเหตุผลในการขอเลื่อน';
        toast('warning', msg);
        return { ok: false, error: msg };
      }

      const updatePayload: Record<string, unknown> = { student_status: status };
      if (status === 'reschedule_requested') {
        updatePayload.reschedule_note = trimmedNote;
      }

      const { data: updatedRow, error } = await client
        .from('supervisions')
        .update(updatePayload)
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        console.error('[Supervision Respond Error]', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        const msg = error.message || 'ไม่สามารถอัปเดตสถานะการนิเทศได้';
        toast('error', 'ตอบรับไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      if (updatedRow) {
        const mapped = mapSupervisionRow(updatedRow as Record<string, unknown>);
        setSupervisions((prev) => prev.map((item) => (item.id === mapped.id ? mapped : item)));
      }
      void refreshAllData();
      toast(
        'success',
        status === 'confirmed' ? 'ยืนยันเวลานิเทศเรียบร้อย' : 'ส่งคำขอเปลี่ยนเวลาเรียบร้อยแล้ว'
      );
      return { ok: true };
    },
    [currentUser, mapSupervisionRow, refreshAllData, requireClient, toast]
  );

  const recordSupervisionResult = useCallback(
    async (
      id: string,
      summary: string,
      strengths: string,
      recommendations: string,
      evidenceFiles: File[] = [],
      existingEvidence: SupervisionEvidenceItem[] = []
    ): Promise<{ ok: boolean; error?: string }> => {
      const client = requireClient();
      if (!client || !currentUser) {
        return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนบันทึกผลการนิเทศ' };
      }
      if (currentUser.role !== 'teacher') {
        const msg = 'เฉพาะครูนิเทศเท่านั้นที่สามารถบันทึกผลการนิเทศได้';
        toast('error', 'บันทึกผลไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const trimmedSummary = summary.trim();
      if (!trimmedSummary) {
        const msg = 'กรุณากรอกสรุปผลการนิเทศ';
        toast('warning', msg);
        return { ok: false, error: msg };
      }

      const allowedMimes = ['image/jpeg', 'image/png', 'application/pdf'];
      for (const file of evidenceFiles) {
        if (file.size > MAX_UPLOAD_BYTES) {
          const msg = `ไฟล์ "${file.name}" มีขนาดเกิน 5 MB`;
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', msg);
          return { ok: false, error: msg };
        }
        if (!allowedMimes.includes(file.type)) {
          const msg = `ไฟล์ "${file.name}" ไม่ใช่ JPG, PNG หรือ PDF`;
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', msg);
          return { ok: false, error: msg };
        }
      }

      const uploadedItems: SupervisionEvidenceItem[] = [...existingEvidence];
      for (const file of evidenceFiles) {
        const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
        const objectPath = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: uploadErr } = await client.storage
          .from(STORAGE_BUCKETS.supervisionEvidences)
          .upload(objectPath, file, { contentType: file.type, upsert: false });

        if (uploadErr) {
          console.error('[Supervision Evidence Upload Error]', {
            message: uploadErr.message,
            name: uploadErr.name,
            fileName: file.name,
          });
          const msg = `อัปโหลดไฟล์ "${file.name}" ไม่สำเร็จ: ${uploadErr.message}`;
          toast('error', 'อัปโหลดหลักฐานไม่สำเร็จ', msg);
          return { ok: false, error: msg };
        }

        uploadedItems.push({
          path: objectPath,
          name: file.name,
          mime: file.type,
          size: file.size,
        });
      }

      const { data: updatedRow, error } = await client
        .from('supervisions')
        .update({
          summary: trimmedSummary,
          strengths: strengths.trim(),
          recommendations: recommendations.trim(),
          evidence_files: uploadedItems,
          completed_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        console.error('[Supervision Result Save Error]', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        const msg = error.message || 'ไม่สามารถบันทึกผลการนิเทศได้';
        toast('error', 'บันทึกผลไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      if (updatedRow) {
        const mapped = mapSupervisionRow(updatedRow as Record<string, unknown>);
        setSupervisions((prev) => prev.map((item) => (item.id === mapped.id ? mapped : item)));
      }
      void refreshAllData();
      toast('success', 'บันทึกผลการนิเทศเรียบร้อย');
      return { ok: true };
    },
    [currentUser, mapSupervisionRow, refreshAllData, requireClient, toast]
  );

  const getSupervisionEvidenceSignedUrl = useCallback(
    async (path: string): Promise<{ url: string | null; error?: string }> => {
      const client = requireClient();
      if (!client) return { url: null, error: 'ไม่สามารถเชื่อมต่อระบบได้' };
      const cleanPath = path.trim().replace(/^\/+/, '');
      if (!cleanPath) return { url: null, error: 'ไม่พบตำแหน่งไฟล์หลักฐาน' };

      const { data, error } = await client.storage
        .from(STORAGE_BUCKETS.supervisionEvidences)
        .createSignedUrl(cleanPath, 300);

      if (error || !data?.signedUrl) {
        console.error('[Supervision Evidence Signed URL Error]', {
          message: error?.message,
          name: error?.name,
        });
        return {
          url: null,
          error: error?.message || 'ไม่สามารถเปิดไฟล์หลักฐานได้ กรุณาลองใหม่อีกครั้ง',
        };
      }
      return { url: data.signedUrl };
    },
    [requireClient]
  );

  // --- Support Tickets & Granular Admin Permissions Actions ---
  const createTicket = useCallback(
    async (payload: {
      subject: string;
      category: TicketCategory;
      description: string;
      files?: File[];
      onUploadProgress?: (current: number, total: number, fileName: string) => void;
    }) => {
      const client = requireClient();
      if (!client || !currentUser) {
        return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนส่งเรื่องร้องเรียน' };
      }
      const subject = payload.subject.trim();
      const description = payload.description.trim();
      if (!subject) return { ok: false, error: 'กรุณาระบุหัวข้อเรื่องร้องเรียน' };
      if (!description) return { ok: false, error: 'กรุณาระบุรายละเอียดของปัญหา' };

      const reporterCheck = requireUuid(currentUser.id, 'รหัสผู้แจ้ง');
      if (!reporterCheck.ok) {
        toast('error', 'ส่งเรื่องร้องเรียนไม่สำเร็จ', reporterCheck.error);
        return { ok: false, error: reporterCheck.error };
      }

      const { data: created, error } = await client
        .from('tickets')
        .insert({
          reporter_id: reporterCheck.value,
          reporter_role: currentUser.role,
          subject,
          category: payload.category,
          description,
        })
        .select('id, ticket_number')
        .single();

      if (error || !created) {
        const msg = isMissingTableError(error)
          ? 'ยังไม่ได้ติดตั้งตารางระบบร้องเรียน (กรุณารัน supabase/migrations/0008_tickets_and_admin_permissions.sql)'
          : error?.message || 'ไม่สามารถบันทึกเรื่องร้องเรียนได้';
        toast('error', 'ส่งเรื่องร้องเรียนไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const ticketId = String(created.id);
      const ticketNumber = String(created.ticket_number ?? '');
      let uploadErrors: string[] = [];

      if (payload.files && payload.files.length > 0) {
        const uploadRes = await uploadTicketEvidenceImages({
          ticketId,
          userId: currentUser.id,
          messageId: null,
          files: payload.files,
          onProgress: payload.onUploadProgress,
        });
        if (uploadRes.failed.length > 0) {
          uploadErrors = uploadRes.failed.map((f) => `${f.fileName}: ${f.error}`);
          toast(
            'warning',
            `ส่งเรื่อง ${ticketNumber} แล้ว แต่มีบางรูปอัปโหลดไม่สำเร็จ`,
            uploadErrors.join(' · ')
          );
        }
      }

      await refreshTickets();
      if (uploadErrors.length === 0) {
        toast('success', `ส่งเรื่องร้องเรียนสำเร็จ (${ticketNumber})`);
      }
      return { ok: true, ticketId, ticketNumber, uploadErrors };
    },
    [currentUser, refreshTickets, requireClient, toast]
  );

  const sendTicketMessage = useCallback(
    async (payload: {
      ticketId: string;
      body: string;
      messageType?: 'reply' | 'info_request' | 'reopen';
      files?: File[];
      onUploadProgress?: (current: number, total: number, fileName: string) => void;
    }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนส่งข้อความ' };
      const cleanBody = payload.body.trim();
      const files = payload.files ?? [];
      if (!cleanBody && files.length === 0) {
        return { ok: false, error: 'กรุณาพิมพ์ข้อความหรือแนบรูปภาพอย่างน้อย 1 อย่าง' };
      }
      if (!isValidUuid(payload.ticketId)) {
        return { ok: false, error: 'รหัสเรื่องร้องเรียนไม่ถูกต้อง' };
      }

      const { data: msgRow, error } = await client
        .from('ticket_messages')
        .insert({
          ticket_id: payload.ticketId,
          sender_id: currentUser.id,
          message_type: payload.messageType ?? 'reply',
          body: cleanBody,
        })
        .select('id')
        .single();

      if (error || !msgRow) {
        const msg = error?.message || 'ไม่สามารถส่งข้อความได้';
        toast('error', 'ส่งข้อความไม่สำเร็จ', msg);
        return { ok: false, error: msg };
      }

      const messageId = String(msgRow.id);
      let uploadErrors: string[] = [];

      if (files.length > 0) {
        const uploadRes = await uploadTicketEvidenceImages({
          ticketId: payload.ticketId,
          userId: currentUser.id,
          messageId,
          files,
          onProgress: payload.onUploadProgress,
        });
        if (uploadRes.failed.length > 0) {
          uploadErrors = uploadRes.failed.map((f) => `${f.fileName}: ${f.error}`);
          toast('warning', 'ส่งข้อความแล้ว แต่มีบางรูปอัปโหลดไม่สำเร็จ', uploadErrors.join(' · '));
        }
      }

      await refreshTickets();
      return { ok: true, messageId, uploadErrors };
    },
    [currentUser, refreshTickets, requireClient, toast]
  );

  const transitionTicketStatus = useCallback(
    async (payload: {
      ticketId: string;
      newStatus: TicketStatus;
      assignedAdminId?: string | null;
      note?: string;
      problemSummary?: string;
      solutionDetails?: string;
      resolutionMessage?: string;
      files?: File[];
      onUploadProgress?: (current: number, total: number, fileName: string) => void;
    }) => {
      const client = requireClient();
      if (!client || !currentUser) return { ok: false, error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
      if (!isValidUuid(payload.ticketId)) return { ok: false, error: 'รหัสเรื่องร้องเรียนไม่ถูกต้อง' };

      const { data: msgIdData, error } = await client.rpc('transition_ticket_status', {
        p_ticket_id: payload.ticketId,
        p_new_status: payload.newStatus,
        p_assigned_admin_id: nullableUuid(payload.assignedAdminId),
        p_note: nullableText(payload.note),
        p_problem_summary: nullableText(payload.problemSummary),
        p_solution_details: nullableText(payload.solutionDetails),
        p_resolution_message: nullableText(payload.resolutionMessage),
      });

      if (error) {
        toast('error', 'อัปเดตสถานะไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      let uploadErrors: string[] = [];
      const files = payload.files ?? [];
      if (files.length > 0) {
        const messageId = typeof msgIdData === 'string' && isValidUuid(msgIdData) ? msgIdData : null;
        const uploadRes = await uploadTicketEvidenceImages({
          ticketId: payload.ticketId,
          userId: currentUser.id,
          messageId,
          files,
          onProgress: payload.onUploadProgress,
        });
        if (uploadRes.failed.length > 0) {
          uploadErrors = uploadRes.failed.map((f) => `${f.fileName}: ${f.error}`);
          toast('warning', 'บันทึกสถานะแล้ว แต่มีบางรูปอัปโหลดไม่สำเร็จ', uploadErrors.join(' · '));
        }
      }

      await refreshTickets();
      return { ok: true, uploadErrors };
    },
    [currentUser, refreshTickets, requireClient, toast]
  );

  const assignTicketAdmin = useCallback(
    async (ticketId: string, assignedAdminId: string | null) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      if (!isValidUuid(ticketId)) return { ok: false, error: 'รหัสเรื่องร้องเรียนไม่ถูกต้อง' };

      const { error } = await client.rpc('assign_ticket_admin', {
        p_ticket_id: ticketId,
        p_assigned_admin_id: nullableUuid(assignedAdminId),
      });

      if (error) {
        toast('error', 'มอบหมายผู้รับผิดชอบไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      await refreshTickets();
      toast('success', 'มอบหมายผู้รับผิดชอบเรียบร้อยแล้ว');
      return { ok: true };
    },
    [refreshTickets, requireClient, toast]
  );

  const grantAdminPermissions = useCallback(
    async (targetUserId: string, permissions: AdminPermissionKey[], note?: string) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      if (!isValidUuid(targetUserId)) return { ok: false, error: 'รหัสผู้ใช้งานไม่ถูกต้อง' };
      if (permissions.length === 0) return { ok: false, error: 'กรุณาเลือกสิทธิ์อย่างน้อย 1 รายการ' };

      const { error } = await client.rpc('grant_or_update_admin_permissions', {
        p_target_user_id: targetUserId,
        p_permissions: permissions,
        p_note: nullableText(note),
      });

      if (error) {
        toast('error', 'บันทึกสิทธิ์ผู้ดูแลระบบไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      await refreshAllData();
      toast('success', 'บันทึกสิทธิ์ผู้ดูแลระบบเรียบร้อยแล้ว');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  const revokeAdminPermissions = useCallback(
    async (targetUserId: string, note?: string) => {
      const client = requireClient();
      if (!client) return { ok: false, error: 'ยังไม่ได้เชื่อมต่อ Supabase' };
      if (!isValidUuid(targetUserId)) return { ok: false, error: 'รหัสผู้ใช้งานไม่ถูกต้อง' };

      const { error } = await client.rpc('revoke_admin_permissions', {
        p_target_user_id: targetUserId,
        p_note: nullableText(note),
      });

      if (error) {
        toast('error', 'ถอดถอนสิทธิ์ไม่สำเร็จ', error.message);
        return { ok: false, error: error.message };
      }

      await refreshAllData();
      toast('success', 'ถอดถอนสิทธิ์ผู้ดูแลระบบแล้ว', 'บัญชีและประวัติการฝึกงานของผู้ใช้ยังคงอยู่ตามปกติ');
      return { ok: true };
    },
    [refreshAllData, requireClient, toast]
  );

  return (
    <AppContext.Provider
      value={{
        isSupabaseReady,
        isLoadingData,
        dbSchemaReady,
        dbError,
        hasSuperAdmin,
        isAuthenticated,
        isRecoveryMode,
        currentUser,
        profiles,
        branches,
        companyJoinRequests,
        rounds,
        studyGroups,
        centralSettings,
        activeRound,
        teacherMatches,
        mentorMatches,
        matchRequests,
        inviteCodes,
        matchHistory,
        attendance,
        attendanceMessages,
        attendanceHistory,
        offsiteMissions,
        specialDays,
        corrections,
        dailyLogs,
        tasks,
        taskAssignments,
        leaves,
        leaveCancellationRequests,
        leaveMessages,
        leaveHistory,
        evalCriteria,
        evaluations,
        notifications,
        chatRooms,
        chatMessages,
        announcements,
        confidentialReports,
        supervisions,
        supervisionsLoadError,
        checklist,
        auditLogs,
        ticketsReady,
        ticketsError,
        tickets,
        myAdminPermissions,
        isAdminDelegate,
        canAccessAdminPanel,
        adminPermissionsList,
        adminRoleHistory,
        toasts,
        toast,
        dismissToast,
        refreshAllData,
        getProfileById,
        getBranchById,
        getActiveMentorMatch,
        getActiveTeacherMatch,
        getAccumulatedHours,
        hasAdminPerm,
        unreadNotificationCount,
        pendingAdminTicketCount,
        login,
        register,
        logout,
        resendVerificationEmail,
        updateCurrentProfile,
        clearRecoveryMode,
        adminUpdateUserStatus,
        adminAddBranch,
        submitCompanyRequest,
        requestJoinCompany,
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
        createMatchRequest,
        respondMatchRequest,
        createInviteCode,
        redeemInviteCode,
        configureMentorSchedule,
        searchStudentsForMatching,
        getSuspiciousMatches,
        addCompanySpecialDay,
        deleteCompanySpecialDay,
        createOffsiteMission,
        cancelOffsiteMission,
        checkInAttendance,
        checkOutAttendance,
        reviewOffsiteAttendance,
        teacherAcknowledgeAttendance,
        addAttendanceMessage,
        submitAttendanceCorrection,
        reviewAttendanceCorrection,
        saveDailyLog,
        reviewDailyLog,
        tasksLoadError,
        createTask,
        markTaskInProgress,
        submitTaskVersion,
        requestTaskExtension,
        updateTaskDetails,
        reviewTaskSubmission,
        reviewTaskExtension,
        getTaskFileSignedUrl,
        getTaskFileSignedUrlResult,
        triggerUpcomingTaskReminders,
        submitLeaveRequest,
        updateOrCancelLeave,
        mentorReviewLeave,
        teacherAcknowledgeLeave,
        requestLeaveCancellation,
        mentorReviewLeaveCancellation,
        teacherAcknowledgeLeaveCancellation,
        addLeaveMessage,
        saveEvaluation,
        markAllNotificationsRead,
        markNotificationRead,
        sendChatMessage,
        createAnnouncement,
        submitConfidentialReport,
        adminRespondReport,
        toggleChecklistItem,
        scheduleSupervision,
        rescheduleSupervision,
        respondSupervision,
        recordSupervisionResult,
        getSupervisionEvidenceSignedUrl,
        refreshTickets,
        refreshAdminPermissions,
        createTicket,
        sendTicketMessage,
        transitionTicketStatus,
        assignTicketAdmin,
        grantAdminPermissions,
        revokeAdminPermissions,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

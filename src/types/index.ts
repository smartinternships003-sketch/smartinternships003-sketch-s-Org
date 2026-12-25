export type UserRole = 'student' | 'mentor' | 'teacher' | 'admin';

export type AccountStatus =
  | 'incomplete'
  | 'pending_approval'
  | 'approved'
  | 'revision_requested'
  | 'suspended';

export type StudyLevel = 'ปวช.1' | 'ปวช.2' | 'ปวช.3' | 'ปวส.1' | 'ปวส.2';

export type DepartmentName =
  | 'เทคโนโลยีธุรกิจดิจิทัล'
  | 'บัญชี'
  | 'เทคโนโลยีสารสนเทศ'
  | 'ธุรกิจค้าปลีก'
  | 'การตลาด'
  | 'โลจิสติกส์และซัพพลายเชน'
  | 'การท่องเที่ยว';

export type MatchType = 'teacher_student' | 'mentor_student';
export type MatchStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'ended';
export type ShiftType = 'normal' | 'shift' | 'overnight';
export type ReviewStatus = 'draft' | 'submitted' | 'approved' | 'revision_requested' | 'rejected';

export interface Profile {
  id: string;
  email: string;
  role: UserRole;
  isSuperAdmin?: boolean;
  accountStatus: AccountStatus;
  isVerified: boolean;
  emailVerified: boolean;
  profileCompletion: number;
  fullName: string;
  phone: string;
  avatarUrl?: string;
  signatureDataUrl?: string;
  lineId?: string;
  // Student fields
  studentCode?: string;
  department?: DepartmentName;
  studyLevel?: StudyLevel;
  studyGroup?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  // Teacher fields
  employeeCode?: string;
  academicPosition?: string;
  // Mentor fields
  companyId?: string;
  companyBranchId?: string;
  companyNameInput?: string;
  businessType?: string;
  companyAddressInput?: string;
  jobTitle?: string;
  adminReviewNote?: string;
  createdAt: string;
}

export interface CompanyBranch {
  id: string;
  companyId: string;
  companyName: string;
  branchName: string;
  businessType?: string;
  address: string;
  province: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number;
  phone: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  locationVerified: boolean;
  locationUpdatedAt?: string;
  locationUpdatedBy?: string;
  createdBy?: string;
}

export interface CompanyJoinRequest {
  id: string;
  requesterId: string;
  companyId: string;
  companyBranchId: string;
  jobTitle?: string;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  createdAt: string;
}

export interface CompanyLocationHistoryItem {
  id: string;
  companyId: string;
  branchId: string;
  oldLatitude?: number | null;
  oldLongitude?: number | null;
  oldAddress?: string;
  oldRadiusM?: number | null;
  newLatitude?: number | null;
  newLongitude?: number | null;
  newAddress?: string;
  newRadiusM?: number | null;
  changedBy?: string;
  note?: string;
  createdAt: string;
}

export interface TeacherMatch {
  id: string;
  teacherId: string;
  studentId: string;
  roundId: string;
  status: MatchStatus;
  startedAt: string;
  endedAt?: string;
  endReason?: string;
}

export interface MentorMatch {
  id: string;
  mentorId: string;
  studentId: string;
  companyBranchId: string;
  roundId: string;
  status: MatchStatus;
  shiftType: ShiftType;
  workStartTime: string;
  workEndTime: string;
  breakMinutes: number;
  breakStartTime?: string;
  breakEndTime?: string;
  lateGraceMinutes?: number;
  holidayDays: number[]; // 0 = อาทิตย์ .. 6 = เสาร์
  isScheduleConfigured: boolean;
  startedAt: string;
  endedAt?: string;
  endReason?: string;
}

export interface MatchRequest {
  id: string;
  matchType: MatchType;
  requesterId: string;
  targetId: string;
  studentId: string;
  companyBranchId?: string;
  roundId: string;
  status: MatchStatus;
  message: string;
  responseNote?: string;
  createdAt: string;
}

export interface MatchInviteCode {
  id: string;
  code: string;
  matchType: MatchType;
  ownerId: string;
  companyBranchId?: string;
  roundId: string;
  expiresAt: string;
  usedCount: number;
  maxUses: number;
  isActive: boolean;
}

export interface MatchHistoryItem {
  id: string;
  matchType: MatchType;
  studentId: string;
  partnerName: string;
  companyName?: string;
  action: 'requested' | 'accepted' | 'rejected' | 'cancelled' | 'transferred' | 'ended';
  note: string;
  actorName: string;
  createdAt: string;
}

export type WorkMode =
  | 'onsite'
  | 'offsite'
  | 'upcountry'
  | 'wfh'
  | 'other_branch'
  | 'training'
  | 'assigned_task'
  | 'other';

export interface CompanySpecialDay {
  id: string;
  companyBranchId: string;
  mentorMatchId?: string;
  dayDate: string;
  dayType: 'holiday' | 'working';
  title: string;
  note?: string;
  createdBy?: string;
  createdAt: string;
}

export interface OffsiteMission {
  id: string;
  mentorId: string;
  companyBranchId: string;
  roundId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  workStartTime: string;
  workEndTime: string;
  breakMinutes: number;
  breakStartTime: string;
  breakEndTime: string;
  locationName: string;
  province: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number;
  responsiblePerson: string;
  docPath?: string;
  docName?: string;
  docMime?: string;
  status: 'active' | 'completed' | 'cancelled';
  studentIds: string[];
  createdAt: string;
}

export interface AttendanceMessage {
  id: string;
  attendanceId: string;
  senderId: string;
  senderRole: string;
  body: string;
  attachmentPath?: string;
  attachmentName?: string;
  attachmentMime?: string;
  createdAt: string;
}

export interface AttendanceHistoryItem {
  id: string;
  attendanceId: string;
  actorId?: string;
  eventType: string;
  note?: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  mentorMatchId: string;
  roundId: string;
  companyBranchId?: string;
  workDate: string;
  shiftType: ShiftType;
  checkInAt?: string;
  checkOutAt?: string;
  checkInLat?: number;
  checkInLng?: number;
  checkInAccuracyM?: number;
  checkOutLat?: number;
  checkOutLng?: number;
  checkOutAccuracyM?: number;
  companyLat?: number;
  companyLng?: number;
  allowedRadiusM?: number;
  distanceM?: number;
  checkoutDistanceM?: number;
  isWithinGeofence?: boolean;
  locationWarning?: string;
  isOffsite: boolean;
  offsiteReason?: string;
  workMode?: WorkMode;
  workModeDetail?: string;
  locationName?: string;
  province?: string;
  taskDetail?: string;
  gpsUnavailable?: boolean;
  gpsUnavailableReason?: string;
  proofPath?: string;
  proofName?: string;
  proofMime?: string;
  isCheckoutOffsite?: boolean;
  checkoutWorkMode?: WorkMode;
  checkoutWorkModeDetail?: string;
  checkoutLocationName?: string;
  checkoutProvince?: string;
  checkoutTaskDetail?: string;
  checkoutOffsiteReason?: string;
  checkoutProofPath?: string;
  checkoutProofName?: string;
  checkoutProofMime?: string;
  checkoutGpsUnavailable?: boolean;
  checkoutGpsUnavailableReason?: string;
  checkoutApprovalStatus?: 'approved' | 'pending' | 'rejected' | 'revision_requested';
  offsiteMissionId?: string;
  breakMinutes: number;
  breakMinutesApplied?: number;
  actualMinutes?: number;
  netMinutes?: number;
  scheduledMinutes?: number;
  approvedMinutes?: number;
  pendingMinutes?: number;
  overtimeMinutes?: number;
  isOutsideSchedule?: boolean;
  scheduledStartTime?: string;
  scheduledEndTime?: string;
  breakStartTime?: string;
  breakEndTime?: string;
  netHours: number;
  status: 'present' | 'late' | 'offsite_pending' | 'correction_pending' | 'absent' | 'holiday' | 'leave';
  approvalStatus?: 'approved' | 'pending' | 'rejected' | 'revision_requested';
  mentorNote?: string;
  approvedBy?: string;
  approvedAt?: string;
  teacherAcknowledged?: boolean;
  teacherAcknowledgedAt?: string;
  teacherComment?: string;
}

export interface AttendanceCorrection {
  id: string;
  studentId: string;
  mentorId: string;
  workDate: string;
  requestedCheckIn: string;
  requestedCheckOut: string;
  reason: string;
  status: ReviewStatus;
  mentorNote?: string;
  createdAt: string;
}

export interface DailyLogRevision {
  revisionNumber: number;
  summary: string;
  skillsLearned: string;
  problems: string;
  editedAt: string;
  editedBy: string;
}

export interface DailyLog {
  id: string;
  studentId: string;
  mentorId?: string;
  roundId: string;
  logDate: string;
  summary: string;
  skillsLearned: string;
  problems: string;
  solutions: string;
  attachmentNames: string[];
  studentSignature?: string;
  mentorSignature?: string;
  status: ReviewStatus;
  mentorFeedback?: string;
  revisionNumber: number;
  revisions: DailyLogRevision[];
  updatedAt: string;
}

export type TaskSubmissionFormat = 'text' | 'image' | 'pdf' | 'word' | 'excel' | 'powerpoint' | 'txt' | 'zip' | 'link';

export interface TaskAttachment {
  path?: string;
  bucket?: 'task-attachments' | 'task-submissions';
  name: string;
  mime?: string;
  size?: number;
}

export interface TaskLinkItem {
  url: string;
  label?: string;
}

export interface TaskItem {
  id: string;
  mentorId: string;
  ownerRole: 'mentor' | 'teacher';
  roundId: string;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assignmentMode: 'individual' | 'group';
  groupName?: string;
  dueAt: string;
  maxScore: number;
  allowedFormats: TaskSubmissionFormat[];
  allowResubmission: boolean;
  attachments: TaskAttachment[];
  assignedStudentIds: string[];
  createdAt: string;
}

export interface TaskSubmissionVersion {
  id?: string;
  versionNumber: number;
  note: string;
  submissionUrl?: string;
  submissionLinks: TaskLinkItem[];
  fileNames: string[];
  files: TaskAttachment[];
  isLate: boolean;
  submittedAt: string;
  score?: number;
  feedback?: string;
  feedbackAttachments: TaskAttachment[];
  feedbackLinks: TaskLinkItem[];
  reviewedBy?: string;
  reviewedAt?: string;
  reviewAction?: 'approved' | 'revision_requested' | 'info_requested';
  status: ReviewStatus;
}

export interface TaskExtensionRequest {
  id?: string;
  requestedDueAt: string;
  reason: string;
  status: ReviewStatus;
  mentorNote?: string;
  reviewerId?: string;
  reviewedAt?: string;
  createdAt?: string;
}

export interface TaskAssignment {
  id: string;
  taskId: string;
  studentId: string;
  status:
    | 'assigned'
    | 'in_progress'
    | 'submitted'
    | 'resubmitted'
    | 'revision_requested'
    | 'info_requested'
    | 'approved'
    | 'late';
  extendedDueAt?: string;
  latestScore?: number;
  versions: TaskSubmissionVersion[];
  extensionRequest?: TaskExtensionRequest;
  extensionRequests?: TaskExtensionRequest[];
  createdAt?: string;
  updatedAt?: string;
}

export type LeaveType = 'sick' | 'personal' | 'other';

export interface LeaveRequest {
  id: string;
  studentId: string;
  mentorId?: string;
  teacherId?: string;
  roundId: string;
  leaveType: LeaveType;
  durationType: 'full_day' | 'half_day_morning' | 'half_day_afternoon';
  startDate: string;
  endDate: string;
  reason: string;
  contactInfo?: string;
  leaveDays?: number;
  leaveHours?: number;
  evidenceName?: string;
  evidencePath?: string;
  evidenceMimeType?: string;
  evidenceFileSize?: number;
  mentorStatus: ReviewStatus;
  mentorNote?: string;
  mentorReviewedAt?: string;
  teacherAcknowledged: boolean;
  teacherAcknowledgedAt?: string;
  teacherComment?: string;
  isCancelled?: boolean;
  cancelledAt?: string;
  cancelRequestStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  activeCancelRequestId?: string;
  hasAttendanceConflict?: boolean;
  conflictNote?: string;
  createdAt: string;
}

export interface LeaveCancellationRequest {
  id: string;
  leaveId: string;
  studentId: string;
  mentorId?: string;
  teacherId?: string;
  originalMentorStatus: string;
  reason?: string;
  evidencePath?: string;
  evidenceName?: string;
  evidenceMime?: string;
  evidenceSize?: number;
  status: 'pending' | 'approved' | 'rejected';
  reviewerId?: string;
  reviewNote?: string;
  reviewAttachmentPath?: string;
  reviewAttachmentName?: string;
  reviewAttachmentMime?: string;
  reviewAttachmentSize?: number;
  reviewedAt?: string;
  teacherAcknowledged: boolean;
  teacherAcknowledgedAt?: string;
  teacherComment?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveMessage {
  id: string;
  leaveId: string;
  senderId: string;
  senderRole: string;
  body: string;
  attachmentPath?: string;
  attachmentName?: string;
  attachmentMime?: string;
  attachmentSize?: number;
  createdAt: string;
}

export interface LeaveStatusHistoryItem {
  id: string;
  leaveId: string;
  actorId?: string;
  eventType: string;
  oldStatus?: string;
  newStatus?: string;
  note?: string;
  createdAt: string;
}

export interface EvaluationCriterion {
  id: string;
  evaluatorRole: 'mentor' | 'teacher';
  category: string;
  title: string;
  maxScore: number;
  isActive: boolean;
}

export interface EvaluationRecord {
  id: string;
  studentId: string;
  evaluatorId: string;
  evaluatorRole: 'mentor' | 'teacher';
  roundId: string;
  scores: Record<string, number>;
  totalScore: number;
  maxPossibleScore: number;
  percentage: number;
  resultLabel: string;
  comments: string;
  signatureDataUrl?: string;
  isFinalized: boolean;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  body: string;
  category:
    | 'matching'
    | 'attendance'
    | 'task'
    | 'leave'
    | 'supervision'
    | 'verification'
    | 'chat'
    | 'ticket'
    | 'system';
  isRead: boolean;
  createdAt: string;
  linkPath?: string;
  ticketId?: string;
  eventType?: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  content: string;
  fileName?: string;
  fileType?: string;
  createdAt: string;
}

export interface ChatRoom {
  id: string;
  title: string;
  studentId: string;
  mentorId?: string;
  teacherId?: string;
  roomType: 'student_mentor' | 'student_teacher' | 'group';
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  authorName: string;
  targetRoles: UserRole[];
  isPinned: boolean;
  publishedAt: string;
}

export interface ConfidentialReport {
  id: string;
  reporterId: string | null;
  reporterName: string;
  category: string;
  subject: string;
  details: string;
  isAnonymous: boolean;
  complaintType?: 'normal' | 'confidential' | 'anonymous';
  status: 'open' | 'reviewing' | 'resolved' | 'closed';
  adminResponse?: string;
  createdAt: string;
}

export interface MatchingStudentCandidate {
  id: string;
  fullName: string;
  studentCode?: string;
  department?: string;
  studyLevel?: string;
  studyGroup?: string;
  isVerified: boolean;
}

export interface SuspiciousMatchItem {
  matchId: string;
  studentId: string;
  mentorId: string;
  companyBranchId: string;
  roundId: string;
  reason: string;
  createdAt: string;
}

export interface SupervisionEvidenceItem {
  path?: string;
  name: string;
  mime?: string;
  size?: number;
}

export interface SupervisionItem {
  id: string;
  teacherId: string;
  studentId: string;
  mentorId?: string;
  roundId: string;
  visitNumber: number;
  mode: 'onsite' | 'online';
  scheduledAt: string;
  locationOrLink: string;
  studentStatus: 'pending' | 'confirmed' | 'reschedule_requested';
  rescheduleNote?: string;
  mentorNotified: boolean;
  summary?: string;
  strengths?: string;
  recommendations?: string;
  evidenceNames: string[];
  evidenceFiles?: SupervisionEvidenceItem[];
  completedAt?: string;
}

export interface DocumentChecklistItem {
  id: string;
  studentId: string;
  docCode: string;
  docTitle: string;
  isRequired: boolean;
  isCompleted: boolean;
  fileName?: string;
  updatedAt: string;
}

export interface InternshipRound {
  id: string;
  name: string;
  academicYear: string;
  startDate: string;
  endDate: string;
  requiredHours: number;
  isClosed: boolean;
}

export interface AuditLogItem {
  id: string;
  actorName: string;
  action: string;
  tableName: string;
  summary: string;
  createdAt: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export type TicketCategory =
  | 'ปัญหาการใช้งานระบบ'
  | 'ปัญหาการลงเวลาฝึกงาน'
  | 'ปัญหาบัญชีผู้ใช้งาน'
  | 'ปัญหาสถานประกอบการ'
  | 'ปัญหาการมอบหมายงาน'
  | 'ปัญหาการประเมินผล'
  | 'ร้องเรียนพฤติกรรมไม่เหมาะสม'
  | 'ข้อเสนอแนะเพื่อปรับปรุงระบบ'
  | 'อื่น ๆ';

export type TicketStatus =
  | 'pending'
  | 'acknowledged'
  | 'in_progress'
  | 'waiting_for_user'
  | 'resolved'
  | 'closed'
  | 'reopened';

export interface TicketAttachment {
  id: string;
  ticketId: string;
  messageId?: string;
  uploaderId: string;
  storagePath: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileSizeBytes: number;
  createdAt: string;
}

export interface TicketMessage {
  id: string;
  ticketId: string;
  senderId: string;
  senderRoleSnapshot: UserRole;
  isAdminMessage: boolean;
  messageType: 'reply' | 'resolution' | 'info_request' | 'reopen' | 'system';
  body: string;
  createdAt: string;
  attachments?: TicketAttachment[];
}

export interface TicketStatusHistory {
  id: string;
  ticketId: string;
  oldStatus?: TicketStatus;
  newStatus: TicketStatus;
  changedBy?: string;
  assignedAdminId?: string;
  note?: string;
  createdAt: string;
}

export interface Ticket {
  id: string;
  ticketNumber: string;
  reporterId: string;
  reporterRole: UserRole;
  subject: string;
  category: TicketCategory;
  description: string;
  status: TicketStatus;
  assignedAdminId?: string;
  problemSummary?: string;
  solutionDetails?: string;
  resolutionMessage?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  closedAt?: string;
  closedBy?: string;
  reopenedAt?: string;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export type AdminPermissionKey =
  | 'manage_tickets'
  | 'manage_users'
  | 'approve_accounts'
  | 'manage_students'
  | 'manage_teachers'
  | 'manage_companies'
  | 'manage_rounds'
  | 'manage_reports'
  | 'manage_settings'
  | 'manage_admins';

export interface AdminPermissionRecord {
  userId: string;
  permissions: AdminPermissionKey[];
  isActive: boolean;
  grantedBy?: string;
  grantedAt: string;
  revokedBy?: string;
  revokedAt?: string;
  note?: string;
  updatedAt: string;
}

export interface AdminRoleHistoryItem {
  id: string;
  targetUserId: string;
  actorId?: string;
  action: 'granted' | 'updated' | 'revoked';
  previousPermissions: AdminPermissionKey[];
  newPermissions: AdminPermissionKey[];
  note?: string;
  createdAt: string;
}


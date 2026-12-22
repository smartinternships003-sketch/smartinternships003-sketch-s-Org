import type { Profile } from '../types';

export type EffectiveRole = 'super_admin' | 'admin' | 'teacher' | 'mentor' | 'student';

export function getEffectiveRole(
  user: Profile | null | undefined,
  canAccessAdminPanel: boolean
): EffectiveRole {
  if (!user) return 'student';
  if (user.isSuperAdmin) return 'super_admin';
  if (user.role === 'admin' || canAccessAdminPanel) return 'admin';
  return user.role;
}

export const EFFECTIVE_ROLE_LABELS: Record<EffectiveRole, string> = {
  super_admin: 'ผู้ดูแลระบบสูงสุด (Super Admin)',
  admin: 'ผู้ดูแลระบบ (Admin)',
  teacher: 'อาจารย์นิเทศ',
  mentor: 'สถานประกอบการ / พี่เลี้ยง',
  student: 'นักศึกษา',
};

/**
 * Route-level RBAC matrix.
 * Note: Frontend guards are UX only — all sensitive actions are enforced by Supabase RLS & RPCs.
 */
export const ROUTE_ALLOWED_ROLES: Record<string, EffectiveRole[]> = {
  '/': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/profile': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/matching': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/attendance': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/logs': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/tasks': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/leave': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/supervision': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/evaluation': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/notifications': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/chat': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/tickets': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/reports': ['super_admin', 'admin', 'teacher', 'mentor', 'student'],
  '/admin': ['super_admin', 'admin'],
};

export function canAccessRoute(
  pathname: string,
  role: EffectiveRole,
  canAccessAdminPanel: boolean
): boolean {
  if (pathname.startsWith('/admin')) {
    return role === 'super_admin' || canAccessAdminPanel;
  }
  const matched = Object.keys(ROUTE_ALLOWED_ROLES)
    .sort((a, b) => b.length - a.length)
    .find((route) => (route === '/' ? pathname === '/' : pathname.startsWith(route)));
  if (!matched) return true;
  return ROUTE_ALLOWED_ROLES[matched].includes(role);
}

/**
 * Action-level matching checks (matching Supabase respond_match_request_secure RPC rules).
 */
export function canApproveMatchRequest(
  req: { matchType: 'mentor_student' | 'teacher_student'; requesterId: string; targetId: string; studentId: string; status: string },
  currentUser: Profile | null
): boolean {
  if (!currentUser || req.status !== 'pending') return false;
  if (req.requesterId === currentUser.id) return false;
  if (req.matchType === 'mentor_student') {
    return (
      currentUser.role === 'mentor' &&
      req.targetId === currentUser.id
    );
  }
  // teacher_student: ONLY the target student can accept/reject
  return (
    currentUser.role === 'student' &&
    req.targetId === currentUser.id &&
    req.studentId === currentUser.id
  );
}

export function canCancelMatchRequest(
  req: { requesterId: string; status: string },
  currentUser: Profile | null
): boolean {
  if (!currentUser || req.status !== 'pending') return false;
  return req.requesterId === currentUser.id;
}

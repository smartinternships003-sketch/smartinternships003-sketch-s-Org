import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured =
  Boolean(supabaseUrl) &&
  Boolean(supabasePublishableKey) &&
  !supabaseUrl.includes('YOUR_PROJECT_REF') &&
  !supabasePublishableKey.includes('YOUR_SUPABASE_PUBLISHABLE');

const canUseLocalStorage = (() => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probeKey = '__si_storage_probe__';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
})();

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: canUseLocalStorage,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB default bucket limit

export const TASK_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per file for task-attachments & task-submissions
export const TASK_MAX_FILES = 10; // Max 10 files per task submission / feedback

export const TICKET_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per image for ticket-evidence bucket

export const STORAGE_BUCKETS = {
  avatars: 'avatars',
  attendanceProofs: 'attendance-proofs',
  dailyLogs: 'daily-logs',
  taskAttachments: 'task-attachments',
  taskSubmissions: 'task-submissions',
  leaveEvidences: 'leave-evidences',
  supervisionEvidences: 'supervision-evidences',
  signatures: 'signatures',
  chatFiles: 'chat-files',
  documents: 'documents',
  ticketEvidence: 'ticket-evidence',
  attendanceEvidence: 'attendance-evidence',
  leaveEvidence: 'leave-evidence',
} as const;

export function validateUploadFile(file: File, allowedTypes?: string[]): string | null {
  if (file.size > MAX_UPLOAD_BYTES) {
    return `ไฟล์ "${file.name}" มีขนาดเกิน 5 MB (ขนาดปัจจุบัน ${(file.size / 1024 / 1024).toFixed(2)} MB)`;
  }
  if (allowedTypes && allowedTypes.length > 0 && !allowedTypes.includes(file.type)) {
    return `ไม่รองรับชนิดไฟล์ "${file.type || file.name}"`;
  }
  return null;
}

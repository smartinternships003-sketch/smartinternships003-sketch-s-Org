import { STORAGE_BUCKETS, TICKET_EVIDENCE_MAX_BYTES, supabase } from './supabase';
import { isValidUuid, nullableUuid } from './uuid';
import type {
  AdminPermissionKey,
  TicketAttachment,
  TicketCategory,
  TicketStatus,
} from '../types';

export const TICKET_MAX_IMAGES_PER_SEND = 5;
export const TICKET_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const TICKET_ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export const TICKET_CATEGORIES: TicketCategory[] = [
  'ปัญหาการใช้งานระบบ',
  'ปัญหาการลงเวลาฝึกงาน',
  'ปัญหาบัญชีผู้ใช้งาน',
  'ปัญหาสถานประกอบการ',
  'ปัญหาการมอบหมายงาน',
  'ปัญหาการประเมินผล',
  'ร้องเรียนพฤติกรรมไม่เหมาะสม',
  'ข้อเสนอแนะเพื่อปรับปรุงระบบ',
  'อื่น ๆ',
];

export const TICKET_STATUS_META: Record<
  TicketStatus,
  {
    label: string;
    tone: 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'pink';
    bgClass: string;
    textClass: string;
    borderClass: string;
    dotClass: string;
  }
> = {
  pending: {
    label: 'รอรับเรื่อง',
    tone: 'amber',
    bgClass: 'bg-[#FFFBEB]',
    textClass: 'text-[#B45309]',
    borderClass: 'border-[#FDE68A]',
    dotClass: 'bg-[#D97706]',
  },
  acknowledged: {
    label: 'รับเรื่องแล้ว',
    tone: 'blue',
    bgClass: 'bg-[#EFF6FF]',
    textClass: 'text-[#1D4ED8]',
    borderClass: 'border-[#BFDBFE]',
    dotClass: 'bg-[#2563EB]',
  },
  in_progress: {
    label: 'กำลังดำเนินการ',
    tone: 'blue',
    bgClass: 'bg-[#E0F2FE]',
    textClass: 'text-[#0369A1]',
    borderClass: 'border-[#BAE6FD]',
    dotClass: 'bg-[#0284C7]',
  },
  waiting_for_user: {
    label: 'รอข้อมูลเพิ่มเติม',
    tone: 'pink',
    bgClass: 'bg-[#FDF2F8]',
    textClass: 'text-[#BE185D]',
    borderClass: 'border-[#FBCFE8]',
    dotClass: 'bg-[#DB2777]',
  },
  resolved: {
    label: 'แก้ไขแล้ว',
    tone: 'green',
    bgClass: 'bg-[#ECFDF5]',
    textClass: 'text-[#047857]',
    borderClass: 'border-[#A7F3D0]',
    dotClass: 'bg-[#059669]',
  },
  closed: {
    label: 'ปิดเรื่อง',
    tone: 'gray',
    bgClass: 'bg-[#F1F5F9]',
    textClass: 'text-[#475569]',
    borderClass: 'border-[#E2E8F0]',
    dotClass: 'bg-[#64748B]',
  },
  reopened: {
    label: 'เปิดเรื่องอีกครั้ง',
    tone: 'red',
    bgClass: 'bg-[#FEF2F2]',
    textClass: 'text-[#B91C1C]',
    borderClass: 'border-[#FECACA]',
    dotClass: 'bg-[#DC2626]',
  },
};

export const TICKET_STATUS_ORDER: TicketStatus[] = [
  'pending',
  'acknowledged',
  'in_progress',
  'waiting_for_user',
  'resolved',
  'closed',
  'reopened',
];

export const ADMIN_PERMISSION_DEFS: Array<{
  key: AdminPermissionKey;
  label: string;
  description: string;
}> = [
  { key: 'manage_tickets', label: 'จัดการเรื่องร้องเรียน', description: 'ดู ตอบกลับ มอบหมาย และแก้ไขสถานะเรื่องร้องเรียนทั้งหมด' },
  { key: 'manage_users', label: 'จัดการผู้ใช้งาน', description: 'ดูและจัดการข้อมูลบัญชีผู้ใช้งานในระบบ' },
  { key: 'approve_accounts', label: 'อนุมัติบัญชีผู้ใช้', description: 'อนุมัติ ส่งกลับแก้ไข หรือระงับบัญชีผู้ใช้งาน' },
  { key: 'manage_students', label: 'จัดการนักศึกษา', description: 'ดูแลข้อมูลและสังกัดของนักศึกษาฝึกงาน' },
  { key: 'manage_teachers', label: 'จัดการครูนิเทศ', description: 'ดูแลข้อมูลและการมอบหมายครูนิเทศ' },
  { key: 'manage_companies', label: 'จัดการสถานประกอบการ', description: 'เพิ่ม/แก้ไขบริษัท สาขา และพิกัด GPS' },
  { key: 'manage_rounds', label: 'จัดการรอบฝึกงาน', description: 'เปิด ปิด และกำหนดเงื่อนไขรอบการฝึกงาน' },
  { key: 'manage_reports', label: 'ดูรายงานและส่งออก', description: 'เข้าถึงรายงานภาพรวมและสถิติระดับวิทยาลัย' },
  { key: 'manage_settings', label: 'ตั้งค่าระบบ', description: 'ปรับปรุงการตั้งค่ากลางและเกณฑ์การประเมิน' },
  { key: 'manage_admins', label: 'จัดการผู้ดูแลระบบ', description: 'แต่งตั้ง ปรับสิทธิ์ หรือถอดถอน Admin (ไม่สามารถแตะต้อง Super Admin)' },
];

export const ADMIN_PERMISSION_LABEL_MAP: Record<AdminPermissionKey, string> = ADMIN_PERMISSION_DEFS.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<AdminPermissionKey, string>
);

export function formatBangkokDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const datePart = d.toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('th-TH', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${datePart} เวลา ${timePart} น.`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateTicketImageFiles(
  existingCount: number,
  incomingFiles: Array<{ name: string; type: string; size: number }>,
  maxFiles = TICKET_MAX_IMAGES_PER_SEND,
  maxBytes = TICKET_EVIDENCE_MAX_BYTES
): { valid: boolean; error?: string } {
  if (existingCount + incomingFiles.length > maxFiles) {
    return {
      valid: false,
      error: `แนบรูปภาพได้สูงสุด ${maxFiles} รูปต่อครั้ง (คุณเลือกแล้ว ${existingCount + incomingFiles.length} รูป)`,
    };
  }

  for (const file of incomingFiles) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const mimeOk = (TICKET_ALLOWED_MIME_TYPES as readonly string[]).includes(file.type);
    const extOk = (TICKET_ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
    if (!mimeOk && !extOk) {
      return {
        valid: false,
        error: `ไฟล์ "${file.name}" ไม่ใช่รูปภาพที่รองรับ (รองรับเฉพาะ JPG, JPEG, PNG, WEBP)`,
      };
    }
    if (file.type && !mimeOk) {
      return {
        valid: false,
        error: `ชนิดไฟล์ "${file.name}" ไม่รองรับ (รองรับเฉพาะ JPG, JPEG, PNG, WEBP)`,
      };
    }
    if (file.size <= 0) {
      return { valid: false, error: `ไฟล์ "${file.name}" ไม่มีข้อมูล` };
    }
    if (file.size > maxBytes) {
      return {
        valid: false,
        error: `ไฟล์ "${file.name}" มีขนาด ${(file.size / (1024 * 1024)).toFixed(2)} MB เกินขีดจำกัด ${Math.round(maxBytes / (1024 * 1024))} MB`,
      };
    }
  }

  return { valid: true };
}

function getNormalizedMimeAndExt(file: File): { mime: 'image/jpeg' | 'image/png' | 'image/webp'; ext: string } {
  const lowerExt = (file.name.split('.').pop() ?? '').toLowerCase();
  if (file.type === 'image/png' || lowerExt === 'png') return { mime: 'image/png', ext: 'png' };
  if (file.type === 'image/webp' || lowerExt === 'webp') return { mime: 'image/webp', ext: 'webp' };
  return { mime: 'image/jpeg', ext: 'jpg' };
}

function generateUniqueFileToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface UploadEvidenceResult {
  uploaded: TicketAttachment[];
  failed: Array<{ fileName: string; error: string }>;
}

export async function uploadTicketEvidenceImages(params: {
  ticketId: string;
  userId: string;
  messageId?: string | null;
  files: File[];
  onProgress?: (current: number, total: number, fileName: string) => void;
}): Promise<UploadEvidenceResult> {
  const { ticketId, userId, messageId, files, onProgress } = params;
  if (!supabase) {
    return {
      uploaded: [],
      failed: files.map((f) => ({ fileName: f.name, error: 'ยังไม่ได้เชื่อมต่อ Supabase' })),
    };
  }
  if (!isValidUuid(ticketId) || !isValidUuid(userId)) {
    return {
      uploaded: [],
      failed: files.map((f) => ({ fileName: f.name, error: 'รหัสอ้างอิงไม่ถูกต้อง (UUID)' })),
    };
  }

  const uploaded: TicketAttachment[] = [];
  const failed: Array<{ fileName: string; error: string }> = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    onProgress?.(i + 1, files.length, file.name);

    const check = validateTicketImageFiles(0, [file]);
    if (!check.valid) {
      failed.push({ fileName: file.name, error: check.error || 'ไฟล์ไม่ถูกต้อง' });
      continue;
    }

    const { mime, ext } = getNormalizedMimeAndExt(file);
    const storagePath = `${ticketId}/${userId}/${generateUniqueFileToken()}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(STORAGE_BUCKETS.ticketEvidence)
      .upload(storagePath, file, {
        contentType: mime,
        upsert: false,
      });

    if (uploadErr) {
      failed.push({ fileName: file.name, error: uploadErr.message });
      continue;
    }

    const { data: row, error: dbErr } = await supabase
      .from('ticket_attachments')
      .insert({
        ticket_id: ticketId,
        message_id: nullableUuid(messageId),
        uploader_id: userId,
        storage_path: storagePath,
        file_name: file.name,
        mime_type: mime,
        file_size_bytes: file.size,
      })
      .select('*')
      .single();

    if (dbErr || !row) {
      // Best-effort cleanup of orphaned uploaded object
      await supabase.storage.from(STORAGE_BUCKETS.ticketEvidence).remove([storagePath]);
      failed.push({ fileName: file.name, error: dbErr?.message || 'ไม่สามารถบันทึกข้อมูลไฟล์แนบได้' });
      continue;
    }

    uploaded.push({
      id: String(row.id),
      ticketId: String(row.ticket_id),
      messageId: row.message_id ? String(row.message_id) : undefined,
      uploaderId: String(row.uploader_id),
      storagePath: String(row.storage_path),
      fileName: String(row.file_name),
      mimeType: row.mime_type as TicketAttachment['mimeType'],
      fileSizeBytes: Number(row.file_size_bytes),
      createdAt: String(row.created_at),
    });
  }

  return { uploaded, failed };
}

const signedUrlCache = new Map<string, { url: string; expiresAtMs: number }>();

export async function getSignedTicketImageUrl(
  storagePath: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!supabase || !storagePath) return null;
  const cached = signedUrlCache.get(storagePath);
  if (cached && cached.expiresAtMs > Date.now() + 60_000) {
    return cached.url;
  }
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKETS.ticketEvidence)
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) {
    return null;
  }
  signedUrlCache.set(storagePath, {
    url: data.signedUrl,
    expiresAtMs: Date.now() + expiresInSeconds * 1000,
  });
  return data.signedUrl;
}

export async function getSignedTicketImageUrls(
  storagePaths: string[],
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const uniquePaths = Array.from(new Set(storagePaths.filter(Boolean)));
  const missing: string[] = [];

  for (const p of uniquePaths) {
    const cached = signedUrlCache.get(p);
    if (cached && cached.expiresAtMs > Date.now() + 60_000) {
      result[p] = cached.url;
    } else {
      missing.push(p);
    }
  }

  if (!supabase || missing.length === 0) return result;

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKETS.ticketEvidence)
    .createSignedUrls(missing, expiresInSeconds);

  if (!error && Array.isArray(data)) {
    const expiresAtMs = Date.now() + expiresInSeconds * 1000;
    for (const item of data) {
      if (item.path && item.signedUrl) {
        signedUrlCache.set(item.path, { url: item.signedUrl, expiresAtMs });
        result[item.path] = item.signedUrl;
      }
    }
  }

  return result;
}

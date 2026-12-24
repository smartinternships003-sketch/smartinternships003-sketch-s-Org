import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Upload,
  Check,
  RotateCcw,
  Clock,
  Paperclip,
  ExternalLink,
  Download,
  AlertTriangle,
  RefreshCw,
  Search,
  Users,
  User as UserIcon,
  GraduationCap,
  Building2,
  ClipboardList,
  Loader2,
  Eye,
  X,
  FileText,
  Link2,
  PlayCircle,
  FileSpreadsheet,
  ListChecks,
  Edit3,
  ImagePlus,
  FileUp,
  Globe,
  Camera,
  FileArchive,
  Presentation,
  FileCode2,
  Calendar,
  History,
  MessageSquarePlus,
  FileCheck2,
  BellRing,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DEPARTMENTS, PRIORITY_LABELS, formatThaiDate, formatThaiTime } from '../data/constants';
import { TASK_MAX_FILES, TASK_MAX_UPLOAD_BYTES } from '../lib/supabase';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import type {
  TaskAssignment,
  TaskAttachment,
  TaskItem,
  TaskLinkItem,
  TaskSubmissionFormat,
} from '../types';

const ALLOWED_TASK_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
];

const ALLOWED_TASK_EXTS = [
  'jpg', 'jpeg', 'png', 'webp',
  'pdf',
  'doc', 'docx',
  'xls', 'xlsx',
  'ppt', 'pptx',
  'txt',
  'zip',
];

const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
const DOC_ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,application/zip,application/x-zip-compressed';
const ALL_TASK_ACCEPT = `${IMAGE_ACCEPT},${DOC_ACCEPT}`;

const FORMAT_OPTIONS: Array<{ value: TaskSubmissionFormat; label: string }> = [
  { value: 'text', label: 'ข้อความ' },
  { value: 'image', label: 'รูปภาพ' },
  { value: 'pdf', label: 'PDF' },
  { value: 'word', label: 'Word' },
  { value: 'excel', label: 'Excel' },
  { value: 'powerpoint', label: 'PowerPoint' },
  { value: 'txt', label: 'TXT' },
  { value: 'zip', label: 'ZIP' },
  { value: 'link', label: 'ลิงก์ผลงาน' },
];

type StatusFilter =
  | 'all'
  | 'unsubmitted'
  | 'in_progress'
  | 'due_soon'
  | 'submitted_any'
  | 'submitted'
  | 'resubmitted'
  | 'revision_requested'
  | 'approved'
  | 'overdue'
  | 'extension_requested'
  | 'issues';

function validateTaskFile(file: File): string | null {
  if (file.size > TASK_MAX_UPLOAD_BYTES) {
    return `ไฟล์ "${file.name}" มีขนาดเกิน 10 MB (ขนาดปัจจุบัน ${(file.size / 1024 / 1024).toFixed(2)} MB)`;
  }
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (file.type && ALLOWED_TASK_MIME.includes(file.type)) return null;
  if (ext && ALLOWED_TASK_EXTS.includes(ext)) return null;
  return `ไม่รองรับชนิดไฟล์ "${file.name}" (รองรับ JPG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, ZIP)`;
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

function detectLinkPlatform(url: string): { label: string; cls: string } {
  const lower = url.toLowerCase();
  if (lower.includes('drive.google.com')) {
    return { label: 'Google Drive', cls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]' };
  }
  if (lower.includes('docs.google.com')) {
    return { label: 'Google Docs', cls: 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]' };
  }
  if (lower.includes('canva.com')) {
    return { label: 'Canva', cls: 'bg-[#ECFEFF] text-[#0E7490] border-[#A5F3FC]' };
  }
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) {
    return { label: 'YouTube', cls: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]' };
  }
  return { label: 'เว็บไซต์', cls: 'bg-[#FDF2F8] text-[#9D174D] border-[#FBCFE8]' };
}

function isOverdue(ta: TaskAssignment, task: TaskItem): boolean {
  if (ta.status === 'approved' || ta.status === 'submitted' || ta.status === 'resubmitted') return false;
  const dueMs = new Date(ta.extendedDueAt ?? task.dueAt).getTime();
  return Number.isFinite(dueMs) && Date.now() > dueMs;
}

function isDueSoon(ta: TaskAssignment, task: TaskItem): boolean {
  if (ta.status === 'approved' || ta.status === 'submitted' || ta.status === 'resubmitted') return false;
  const dueMs = new Date(ta.extendedDueAt ?? task.dueAt).getTime();
  if (!Number.isFinite(dueMs)) return false;
  const diff = dueMs - Date.now();
  return diff > 0 && diff <= 48 * 3600 * 1000;
}

function hasPendingExtension(ta: TaskAssignment): boolean {
  return Boolean(ta.extensionRequest && ta.extensionRequest.status === 'submitted');
}

function isImageAttachment(att: TaskAttachment): boolean {
  const mime = (att.mime || '').toLowerCase();
  const target = (att.name || att.path || '').toLowerCase();
  return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(target);
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function getDocIconMeta(fileName = '', mime?: string): {
  label: string;
  bgCls: string;
  iconCls: string;
  badgeCls: string;
  Icon: typeof FileText;
} {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const m = (mime || '').toLowerCase();
  if (ext === 'pdf' || m === 'application/pdf') {
    return {
      label: 'PDF',
      bgCls: 'bg-[#FEF2F2] border-[#FECACA]',
      iconCls: 'text-[#DC2626]',
      badgeCls: 'bg-[#FEE2E2] text-[#B91C1C]',
      Icon: FileText,
    };
  }
  if (['doc', 'docx'].includes(ext) || m.includes('word')) {
    return {
      label: ext === 'doc' ? 'DOC' : 'DOCX',
      bgCls: 'bg-[#EFF6FF] border-[#BFDBFE]',
      iconCls: 'text-[#2563EB]',
      badgeCls: 'bg-[#DBEAFE] text-[#1D4ED8]',
      Icon: FileText,
    };
  }
  if (['xls', 'xlsx'].includes(ext) || m.includes('excel') || m.includes('spreadsheet')) {
    return {
      label: ext === 'xls' ? 'XLS' : 'XLSX',
      bgCls: 'bg-[#ECFDF5] border-[#A7F3D0]',
      iconCls: 'text-[#059669]',
      badgeCls: 'bg-[#D1FAE5] text-[#047857]',
      Icon: FileSpreadsheet,
    };
  }
  if (['ppt', 'pptx'].includes(ext) || m.includes('powerpoint') || m.includes('presentation')) {
    return {
      label: ext === 'ppt' ? 'PPT' : 'PPTX',
      bgCls: 'bg-[#FFF7ED] border-[#FED7AA]',
      iconCls: 'text-[#EA580C]',
      badgeCls: 'bg-[#FFEDD5] text-[#C2410C]',
      Icon: Presentation,
    };
  }
  if (ext === 'txt' || m === 'text/plain') {
    return {
      label: 'TXT',
      bgCls: 'bg-[#F1F5F9] border-[#CBD5E1]',
      iconCls: 'text-[#475569]',
      badgeCls: 'bg-[#E2E8F0] text-[#334155]',
      Icon: FileCode2,
    };
  }
  if (ext === 'zip' || m.includes('zip')) {
    return {
      label: 'ZIP',
      bgCls: 'bg-[#FFFBEB] border-[#FDE68A]',
      iconCls: 'text-[#D97706]',
      badgeCls: 'bg-[#FEF3C7] text-[#B45309]',
      Icon: FileArchive,
    };
  }
  return {
    label: ext ? ext.toUpperCase() : 'ไฟล์',
    bgCls: 'bg-[#EFF6FF] border-[#BFDBFE]',
    iconCls: 'text-[#2563EB]',
    badgeCls: 'bg-[#DBEAFE] text-[#1D4ED8]',
    Icon: Paperclip,
  };
}

function getAssignmentStatusMeta(ta: TaskAssignment, task: TaskItem): {
  tone: 'green' | 'blue' | 'amber' | 'red' | 'gray';
  label: string;
} {
  const latest = ta.versions[ta.versions.length - 1];
  if (ta.status === 'approved') {
    return { tone: 'green', label: `ตรวจงานแล้ว (${ta.latestScore ?? 0}/${task.maxScore})` };
  }
  if (ta.status === 'resubmitted') {
    return { tone: 'blue', label: latest?.isLate ? 'ส่งแก้ไขแล้ว (ล่าช้า)' : 'ส่งแก้ไขแล้ว · รอตรวจงาน' };
  }
  if (ta.status === 'submitted') {
    return { tone: 'blue', label: latest?.isLate ? 'ส่งงานล่าช้า · รอตรวจงาน' : 'ส่งงานแล้ว · รอตรวจงาน' };
  }
  if (ta.status === 'info_requested') {
    return { tone: 'amber', label: 'ขอข้อมูล/หลักฐานเพิ่มเติม' };
  }
  if (ta.status === 'revision_requested') {
    return { tone: 'amber', label: 'รอแก้ไข' };
  }
  if (ta.status === 'in_progress') {
    return isOverdue(ta, task)
      ? { tone: 'red', label: 'กำลังดำเนินการ (เลยกำหนด)' }
      : { tone: 'blue', label: 'กำลังดำเนินการ' };
  }
  if (ta.status === 'late' || isOverdue(ta, task)) {
    return { tone: 'red', label: 'ส่งงานล่าช้า (ยังไม่ได้ส่ง)' };
  }
  return { tone: 'gray', label: 'ยังไม่ได้ส่ง' };
}

function getStatusPlainLabel(ta: TaskAssignment, task: TaskItem): string {
  return getAssignmentStatusMeta(ta, task).label;
}

function FilePreviewList({
  files,
  onRemove,
  onReplace,
  onPreviewImage,
  disabled = false,
  accentClass = 'bg-white border-[#E6EAF2] text-[#172033]',
}: {
  files: File[];
  onRemove: (idx: number) => void;
  onReplace?: (idx: number, file: File) => void;
  onPreviewImage?: (url: string, title: string) => void;
  disabled?: boolean;
  accentClass?: string;
}) {
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIndexRef = useRef<number | null>(null);

  const previews = useMemo(
    () =>
      files.map((f, idx) => ({
        idx,
        file: f,
        isImg: isImageFile(f),
        url: isImageFile(f) ? URL.createObjectURL(f) : null,
      })),
    [files]
  );

  useEffect(() => {
    return () => {
      previews.forEach((p) => {
        if (p.url) URL.revokeObjectURL(p.url);
      });
    };
  }, [previews]);

  if (files.length === 0) return null;

  const images = previews.filter((p) => p.isImg && p.url);
  const docs = previews.filter((p) => !p.isImg || !p.url);

  const triggerReplace = (idx: number) => {
    if (disabled) return;
    replaceIndexRef.current = idx;
    if (replaceInputRef.current) {
      replaceInputRef.current.value = '';
      replaceInputRef.current.click();
    }
  };

  return (
    <div className="space-y-2.5 mt-2">
      {onReplace && (
        <input
          ref={replaceInputRef}
          type="file"
          accept={ALL_TASK_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const nextFile = e.target.files?.[0];
            const idx = replaceIndexRef.current;
            if (nextFile && idx !== null) {
              onReplace(idx, nextFile);
            }
            replaceIndexRef.current = null;
            e.target.value = '';
          }}
        />
      )}

      {images.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {images.map((p) => (
            <div
              key={`${p.file.name}-${p.file.size}-${p.idx}`}
              className="group relative rounded-xl border border-[#FBCFE8] bg-white overflow-hidden shadow-xs"
            >
              <button
                type="button"
                onClick={() => p.url && onPreviewImage?.(p.url, p.file.name)}
                className="block w-full h-24 sm:h-28 bg-[#FDF2F8] cursor-pointer overflow-hidden relative"
                title="คลิกเพื่อดูรูปขนาดใหญ่"
              >
                <img
                  src={p.url!}
                  alt={p.file.name}
                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
                <span className="absolute top-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white backdrop-blur-[1px]">
                  รูปภาพ
                </span>
              </button>
              <div className="p-2 flex items-center justify-between gap-1 bg-white border-t border-[#FCE7F3]">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium truncate text-[#172033]">{p.file.name}</div>
                  <div className="text-[10px] text-[#64748B]">{formatFileSize(p.file.size)}</div>
                </div>
                <div className="flex items-center shrink-0">
                  {onReplace && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => triggerReplace(p.idx)}
                      className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      title="เปลี่ยนรูปภาพ"
                    >
                      <RefreshCw size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemove(p.idx)}
                    className="p-1.5 rounded-lg hover:bg-[#FEF2F2] text-[#DC2626] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    title="ลบรูปภาพนี้"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {docs.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {docs.map((p) => {
            const docMeta = getDocIconMeta(p.file.name, p.file.type);
            const DocIcon = docMeta.Icon;
            return (
              <div
                key={`${p.file.name}-${p.file.size}-${p.idx}`}
                className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-[11px] shadow-xs transition hover:border-[#BFDBFE] ${accentClass}`}
              >
                <div
                  className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${docMeta.bgCls}`}
                >
                  <DocIcon size={18} className={docMeta.iconCls} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate text-[#172033]">{p.file.name}</div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold leading-none ${docMeta.badgeCls}`}>
                      {docMeta.label}
                    </span>
                    <span className="text-[10px] text-[#64748B]">{formatFileSize(p.file.size)}</span>
                  </div>
                </div>
                <div className="flex items-center shrink-0">
                  {onReplace && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => triggerReplace(p.idx)}
                      className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      title="เปลี่ยนไฟล์"
                    >
                      <RefreshCw size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemove(p.idx)}
                    className="p-1.5 rounded-lg hover:bg-[#FEF2F2] text-[#DC2626] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    title="ลบไฟล์นี้"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MultiAttachmentComposer({
  files,
  onChangeFiles,
  existingFiles = [],
  onRemoveExisting,
  links,
  onChangeLinks,
  linkDraft,
  onChangeLinkDraft,
  linkLabelDraft,
  onChangeLinkLabelDraft,
  onError,
  onPreviewImage,
  accent = 'blue',
  disabled = false,
  maxFiles = TASK_MAX_FILES,
  existingLabel = 'ไฟล์จากเวอร์ชันก่อนหน้า (คงไว้ในการส่งครั้งนี้)',
}: {
  files: File[];
  onChangeFiles: React.Dispatch<React.SetStateAction<File[]>>;
  existingFiles?: TaskAttachment[];
  onRemoveExisting?: (idx: number) => void;
  links: TaskLinkItem[];
  onChangeLinks: React.Dispatch<React.SetStateAction<TaskLinkItem[]>>;
  linkDraft: string;
  onChangeLinkDraft: (val: string) => void;
  linkLabelDraft: string;
  onChangeLinkLabelDraft: (val: string) => void;
  onError: (msg: string) => void;
  onPreviewImage?: (url: string, title: string) => void;
  accent?: 'blue' | 'pink';
  disabled?: boolean;
  maxFiles?: number;
  existingLabel?: string;
}) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const [linkOpen, setLinkOpen] = useState(links.length > 0);
  const [dragging, setDragging] = useState(false);

  const totalCount = existingFiles.length + files.length;
  const newImageCount = files.filter(isImageFile).length;
  const newDocCount = files.length - newImageCount;
  const totalAttachmentsCount = totalCount + links.length;

  useEffect(() => {
    if (links.length > 0) setLinkOpen(true);
  }, [links.length]);

  const appendFiles = (incoming: File[]) => {
    if (disabled || incoming.length === 0) return;
    let remaining = Math.max(0, maxFiles - (existingFiles.length + files.length));
    if (remaining <= 0) {
      onError(`แนบไฟล์ได้สูงสุด ${maxFiles} ไฟล์ต่อครั้ง`);
      return;
    }
    const accepted: File[] = [];
    for (const f of incoming) {
      const err = validateTaskFile(f);
      if (err) {
        onError(err);
        continue;
      }
      if (remaining <= 0) {
        onError(`แนบไฟล์ได้สูงสุด ${maxFiles} ไฟล์ต่อครั้ง (บางไฟล์ไม่ถูกเพิ่ม)`);
        break;
      }
      accepted.push(f);
      remaining -= 1;
    }
    if (accepted.length > 0) {
      onChangeFiles((prev) => [...prev, ...accepted]);
    }
  };

  const handleReplaceFile = (idx: number, nextFile: File) => {
    if (disabled) return;
    const err = validateTaskFile(nextFile);
    if (err) {
      onError(err);
      return;
    }
    onChangeFiles((prev) => prev.map((f, i) => (i === idx ? nextFile : f)));
  };

  const handleAddLink = () => {
    if (disabled) return;
    const trimmed = linkDraft.trim();
    if (!trimmed) {
      onError('กรุณาวางลิงก์ที่ต้องการแนบ');
      return;
    }
    if (!isSafeHttpUrl(trimmed)) {
      onError('ลิงก์ต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น');
      return;
    }
    if (links.some((l) => l.url.trim().toLowerCase() === trimmed.toLowerCase())) {
      onError('ลิงก์นี้ถูกเพิ่มไว้แล้ว');
      return;
    }
    if (links.length >= 20) {
      onError('แนบลิงก์ได้สูงสุด 20 ลิงก์ต่อครั้ง');
      return;
    }
    onChangeLinks((prev) => [
      ...prev,
      { url: trimmed, label: linkLabelDraft.trim() || undefined },
    ]);
    onChangeLinkDraft('');
    onChangeLinkLabelDraft('');
  };

  const accentPreviewCls =
    accent === 'pink'
      ? 'bg-white border-[#FBCFE8] text-[#9D174D]'
      : 'bg-white border-[#E6EAF2] text-[#172033]';

  return (
    <div className="space-y-3">
      {/* Completely hidden native file inputs (no "Choose Files" / "No file chosen") */}
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept={IMAGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onChange={(e) => {
          appendFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onChange={(e) => {
          appendFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept={DOC_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onChange={(e) => {
          appendFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />

      {/* Google Classroom-style Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-[#172033]">
          เพิ่มหรือสร้างงานแนบ
          {totalAttachmentsCount > 0 && (
            <span className="ml-2 font-normal text-[11px] text-[#64748B]">
              ({[
                newImageCount > 0 ? `รูปภาพ ${newImageCount}` : '',
                newDocCount > 0 ? `เอกสาร ${newDocCount}` : '',
                existingFiles.length > 0 ? `ไฟล์เดิม ${existingFiles.length}` : '',
                links.length > 0 ? `ลิงก์ ${links.length}` : '',
              ]
                .filter(Boolean)
                .join(' · ')})
            </span>
          )}
        </div>
        <span className="text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
          {totalCount}/{maxFiles} ไฟล์ · สูงสุด 10 MB/ไฟล์
        </span>
      </div>

      {/* 4 Clear Action Buttons: Pink Image, Blue Document, Purple Link, Sky Camera */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => imageInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] active:scale-[0.98] disabled:opacity-50 px-3 py-2.5 text-[#DB2777] font-semibold transition cursor-pointer disabled:cursor-not-allowed shadow-xs"
        >
          <ImagePlus size={16} className="shrink-0 text-[#DB2777]" />
          <span className="text-xs whitespace-nowrap">เพิ่มรูปภาพ</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => docInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] active:scale-[0.98] disabled:opacity-50 px-3 py-2.5 text-[#2563EB] font-semibold transition cursor-pointer disabled:cursor-not-allowed shadow-xs"
        >
          <FileUp size={16} className="shrink-0 text-[#2563EB]" />
          <span className="text-xs whitespace-nowrap">เพิ่มไฟล์เอกสาร</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setLinkOpen(true);
            setTimeout(() => linkInputRef.current?.focus(), 60);
          }}
          className={`flex items-center justify-center gap-1.5 rounded-xl border active:scale-[0.98] disabled:opacity-50 px-3 py-2.5 font-semibold transition cursor-pointer disabled:cursor-not-allowed shadow-xs ${
            linkOpen
              ? 'border-[#C4B5FD] bg-[#EDE9FE] text-[#6D28D9]'
              : 'border-[#DDD6FE] bg-[#F5F3FF] hover:bg-[#EDE9FE] text-[#7C3AED]'
          }`}
        >
          <Link2 size={16} className="shrink-0 text-[#7C3AED]" />
          <span className="text-xs whitespace-nowrap">เพิ่มลิงก์</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => cameraInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] hover:bg-[#E0F2FE] active:scale-[0.98] disabled:opacity-50 px-3 py-2.5 text-[#0284C7] font-semibold transition cursor-pointer disabled:cursor-not-allowed shadow-xs"
        >
          <Camera size={16} className="shrink-0 text-[#0284C7]" />
          <span className="text-xs whitespace-nowrap">ถ่ายภาพ</span>
        </button>
      </div>

      {/* Collapsible Purple Link Input Panel (Hidden until "เพิ่มลิงก์" clicked or links exist) */}
      {linkOpen && (
        <div className="rounded-xl border border-[#DDD6FE] bg-[#F5F3FF]/80 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6D28D9]">
              <Link2 size={13} className="text-[#7C3AED]" />
              แนบลิงก์ (Google Drive, Google Docs, Canva, YouTube, เว็บไซต์)
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10px] text-[#6D28D9] tabular-nums">{links.length}/20</span>
              {links.length === 0 && !linkDraft.trim() && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setLinkOpen(false)}
                  className="text-[10px] text-[#64748B] hover:text-[#172033] cursor-pointer"
                >
                  ซ่อน
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              ref={linkInputRef}
              type="text"
              inputMode="url"
              disabled={disabled}
              placeholder="วางลิงก์ที่ขึ้นต้นด้วย https://..."
              value={linkDraft}
              onChange={(e) => onChangeLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddLink();
                }
              }}
              className="sm:col-span-6 px-3 py-2 text-xs rounded-lg border border-[#C4B5FD] bg-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/25 focus:border-[#7C3AED]"
            />
            <input
              type="text"
              disabled={disabled}
              placeholder="ชื่อคำอธิบาย (ไม่บังคับ)"
              value={linkLabelDraft}
              onChange={(e) => onChangeLinkLabelDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddLink();
                }
              }}
              className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-[#C4B5FD] bg-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/25 focus:border-[#7C3AED]"
            />
            <button
              type="button"
              disabled={disabled}
              onClick={handleAddLink}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
            >
              <Plus size={14} /> เพิ่ม
            </button>
          </div>
        </div>
      )}

      {/* Existing Files (Pre-review edit / resubmit) */}
      {existingFiles.length > 0 && onRemoveExisting && (
        <div className="space-y-1.5">
          <div className="font-medium text-[#172033] text-[11px]">{existingLabel}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {existingFiles.map((att, idx) => {
              const docMeta = getDocIconMeta(att.name || att.path, att.mime);
              const isImg = isImageAttachment(att);
              const IconComp = isImg ? ImagePlus : docMeta.Icon;
              return (
                <div
                  key={`${att.path || att.name}-${idx}`}
                  className="flex items-center gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-2 text-[11px] text-[#334155]"
                >
                  <div
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                      isImg ? 'bg-[#FDF2F8] border-[#FBCFE8]' : docMeta.bgCls
                    }`}
                  >
                    <IconComp size={15} className={isImg ? 'text-[#DB2777]' : docMeta.iconCls} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate text-[#172033]">{att.name}</div>
                    {att.size ? (
                      <div className="text-[10px] text-[#64748B]">{formatFileSize(att.size)}</div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveExisting(idx)}
                    className="p-1 rounded-lg hover:bg-[#FEF2F2] text-[#DC2626] disabled:opacity-40 cursor-pointer shrink-0"
                    title="นำออกจากการส่งครั้งนี้"
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected New Files Preview */}
      <FilePreviewList
        files={files}
        disabled={disabled}
        onRemove={(idx) => onChangeFiles((prev) => prev.filter((_, i) => i !== idx))}
        onReplace={handleReplaceFile}
        onPreviewImage={onPreviewImage}
        accentClass={accentPreviewCls}
      />

      {/* Added Links List (kept visible cleanly even outside draft panel) */}
      {links.length > 0 && (
        <div className="space-y-1.5">
          {links.map((item, idx) => {
            const platform = detectLinkPlatform(item.url);
            return (
              <div
                key={`${item.url}-${idx}`}
                className="flex items-center gap-2 rounded-xl border border-[#E9D5FF] bg-white px-2.5 py-2 text-[11px] shadow-xs"
              >
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${platform.cls}`}
                >
                  <Globe size={10} /> {platform.label}
                </span>
                <div className="min-w-0 flex-1">
                  {item.label && (
                    <div className="font-semibold text-[#172033] truncate">{item.label}</div>
                  )}
                  <a
                    href={isSafeHttpUrl(item.url) ? item.url : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#2563EB] hover:underline truncate block"
                  >
                    {item.url}
                  </a>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChangeLinks((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg hover:bg-[#FEF2F2] text-[#DC2626] disabled:opacity-40 cursor-pointer shrink-0"
                  title="ลบลิงก์นี้"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Drag-and-drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !dragging) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) appendFiles(Array.from(e.dataTransfer.files ?? []));
        }}
        className={`rounded-xl border-2 border-dashed px-4 py-3.5 text-center transition ${
          disabled
            ? 'border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]'
            : dragging
            ? 'border-[#2563EB] bg-gradient-to-r from-[#EFF6FF] to-[#FDF2F8] text-[#1D4ED8]'
            : 'border-[#CBD5E1] bg-[#F8FAFC]/80 hover:border-[#93C5FD] text-[#64748B]'
        }`}
      >
        <div className="inline-flex items-center justify-center gap-1.5 text-[11px] font-medium">
          <Upload size={14} className={dragging ? 'text-[#2563EB]' : 'text-[#94A3B8]'} />
          <span>ลากรูปภาพหรือไฟล์เอกสารมาวางที่นี่ได้เลย (เพิ่มต่อเนื่องได้ทีละรอบ)</span>
        </div>
        <div className="text-[10px] mt-1 text-[#94A3B8]">
          รองรับ JPG, JPEG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT และ ZIP
        </div>
      </div>
    </div>
  );
}

function UploadProgressBar({ percent, label }: { percent: number; label: string }) {
  if (!label) return null;
  return (
    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-[#1D4ED8]">
        <span className="truncate">{label}</span>
        <span className="tabular-nums ml-2">{percent}%</span>
      </div>
      <div className="w-full h-2 rounded-full bg-white overflow-hidden border border-[#BFDBFE]">
        <div
          className="h-full bg-gradient-to-r from-[#2563EB] to-[#DB2777] transition-all duration-200"
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
    </div>
  );
}

export function TasksPage() {
  const {
    currentUser,
    profiles,
    branches,
    tasks,
    taskAssignments,
    mentorMatches,
    teacherMatches,
    isLoadingData,
    tasksLoadError,
    refreshAllData,
    getProfileById,
    getBranchById,
    createTask,
    markTaskInProgress,
    submitTaskVersion,
    requestTaskExtension,
    updateTaskDetails,
    reviewTaskSubmission,
    reviewTaskExtension,
    getTaskFileSignedUrl,
    triggerUpcomingTaskReminders,
    toast,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sourceTab, setSourceTab] = useState<'all' | 'mentor' | 'teacher'>('all');
  const [teacherViewTab, setTeacherViewTab] = useState<'mine' | 'monitor'>('mine');
  const [ownerDisplayMode, setOwnerDisplayMode] = useState<'assignments' | 'roster'>('assignments');

  // Admin filters
  const [adminStudent, setAdminStudent] = useState('all');
  const [adminDept, setAdminDept] = useState('all');
  const [adminStudyGroup, setAdminStudyGroup] = useState('all');
  const [adminBranch, setAdminBranch] = useState('all');
  const [adminTeacher, setAdminTeacher] = useState('all');
  const [adminOwnerRole, setAdminOwnerRole] = useState<'all' | 'mentor' | 'teacher'>('all');

  // Modals
  const [detailAssignmentId, setDetailAssignmentId] = useState<string | null>(null);
  const [detailScrollToHistory, setDetailScrollToHistory] = useState(false);
  const historySectionRef = useRef<HTMLDivElement | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<TaskItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPriority, setEditPriority] = useState<TaskItem['priority']>('medium');
  const [editDueAt, setEditDueAt] = useState('');
  const [editMaxScore, setEditMaxScore] = useState(20);
  const [editAllowResub, setEditAllowResub] = useState(true);
  const [editGroupName, setEditGroupName] = useState('');
  const [editExistingAttachments, setEditExistingAttachments] = useState<TaskAttachment[]>([]);
  const [editNewFiles, setEditNewFiles] = useState<File[]>([]);
  const editFileRef = useRef<HTMLInputElement | null>(null);
  const [submitTarget, setSubmitTarget] = useState<{
    ta: TaskAssignment;
    task: TaskItem;
    isPreReviewEdit: boolean;
  } | null>(null);
  const [extTarget, setExtTarget] = useState<{ ta: TaskAssignment; task: TaskItem } | null>(null);
  const [reviewTarget, setReviewTarget] = useState<{ ta: TaskAssignment; task: TaskItem } | null>(null);
  const [scoreInput, setScoreInput] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const submitInFlightRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState<{ percent: number; label: string }>({
    percent: 0,
    label: '',
  });
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);

  // Create form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskItem['priority']>('medium');
  const [assignmentMode, setAssignmentMode] = useState<'individual' | 'group'>('individual');
  const [groupName, setGroupName] = useState('');
  const [dueAt, setDueAt] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  const [maxScore, setMaxScore] = useState(20);
  const [allowedFormats, setAllowedFormats] = useState<TaskSubmissionFormat[]>([
    'text',
    'image',
    'pdf',
    'word',
    'excel',
    'powerpoint',
    'txt',
    'zip',
    'link',
  ]);
  const [allowResubmission, setAllowResubmission] = useState(true);
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [createFiles, setCreateFiles] = useState<File[]>([]);
  const createFileRef = useRef<HTMLInputElement | null>(null);

  // Submit form state
  const [subNote, setSubNote] = useState('');
  const [subLinks, setSubLinks] = useState<TaskLinkItem[]>([]);
  const [subLinkDraft, setSubLinkDraft] = useState('');
  const [subLinkLabelDraft, setSubLinkLabelDraft] = useState('');
  const [subFiles, setSubFiles] = useState<File[]>([]);
  const [subExistingFiles, setSubExistingFiles] = useState<TaskAttachment[]>([]);

  // Extension form state
  const [extDate, setExtDate] = useState(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 16));
  const [extReason, setExtReason] = useState('');
  const [extReviewNote, setExtReviewNote] = useState('');

  // Review form state
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [feedbackFiles, setFeedbackFiles] = useState<File[]>([]);
  const [feedbackLinks, setFeedbackLinks] = useState<TaskLinkItem[]>([]);
  const [feedbackLinkDraft, setFeedbackLinkDraft] = useState('');
  const [feedbackLinkLabelDraft, setFeedbackLinkLabelDraft] = useState('');

  const isStudent = currentUser?.role === 'student';
  const isMentor = currentUser?.role === 'mentor';
  const isTeacher = currentUser?.role === 'teacher';
  const isAdmin = currentUser?.role === 'admin' || Boolean(currentUser?.isSuperAdmin);
  const canCreate = isMentor || isTeacher;

  // Trigger deduplicated due-soon notifications once per visit for students
  useEffect(() => {
    if (isStudent) {
      triggerUpcomingTaskReminders().catch(() => {
        /* non-fatal */
      });
    }
  }, [isStudent, triggerUpcomingTaskReminders]);

  // Read URL params (?assignmentId=... or ?filter=...)
  useEffect(() => {
    const aid = searchParams.get('assignmentId');
    if (aid) setDetailAssignmentId(aid);
    const f = searchParams.get('filter') as StatusFilter | null;
    if (
      f &&
      [
        'all',
        'unsubmitted',
        'in_progress',
        'due_soon',
        'submitted_any',
        'submitted',
        'resubmitted',
        'revision_requested',
        'approved',
        'overdue',
        'extension_requested',
        'issues',
      ].includes(f)
    ) {
      setStatusFilter(f);
    }
  }, [searchParams]);

  // Strictly matched students for task creation
  const matchedStudentsForCreator = useMemo(() => {
    if (!currentUser) return [];
    if (isMentor) {
      const ids = new Set(
        mentorMatches
          .filter((m) => m.mentorId === currentUser.id && m.status === 'accepted')
          .map((m) => m.studentId)
      );
      return profiles.filter((p) => p.role === 'student' && ids.has(p.id));
    }
    if (isTeacher) {
      const ids = new Set(
        teacherMatches
          .filter((m) => m.teacherId === currentUser.id && m.status === 'accepted')
          .map((m) => m.studentId)
      );
      return profiles.filter((p) => p.role === 'student' && ids.has(p.id));
    }
    return [];
  }, [currentUser, isMentor, isTeacher, mentorMatches, profiles, teacherMatches]);

  // Scope visible assignments by role (defense in depth on top of Supabase RLS!)
  const scopedItems = useMemo(() => {
    if (!currentUser) return [];
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const myTeacherStudentIds = new Set(
      teacherMatches
        .filter((m) => m.teacherId === currentUser.id && m.status === 'accepted')
        .map((m) => m.studentId)
    );

    const rows = taskAssignments
      .map((ta) => {
        const task = taskMap.get(ta.taskId);
        if (!task) return null;
        return { ta, task };
      })
      .filter((x): x is { ta: TaskAssignment; task: TaskItem } => Boolean(x));

    if (isStudent) return rows.filter((r) => r.ta.studentId === currentUser.id);
    if (isMentor) return rows.filter((r) => r.task.mentorId === currentUser.id);
    if (isTeacher) {
      return rows.filter(
        (r) => r.task.mentorId === currentUser.id || myTeacherStudentIds.has(r.ta.studentId)
      );
    }
    return rows;
  }, [currentUser, isMentor, isStudent, isTeacher, taskAssignments, tasks, teacherMatches]);

  // Admin study group & student dropdown options
  const allStudentsList = useMemo(
    () => profiles.filter((p) => p.role === 'student').sort((a, b) => a.fullName.localeCompare(b.fullName, 'th')),
    [profiles]
  );

  const studyGroupOptions = useMemo(() => {
    const set = new Set<string>();
    allStudentsList.forEach((s) => {
      if (s.studyGroup && s.studyGroup.trim()) set.add(s.studyGroup.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [allStudentsList]);

  // Apply role-specific tabs, search & filters
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedItems.filter(({ ta, task }) => {
      if (isStudent && sourceTab !== 'all' && task.ownerRole !== sourceTab) return false;
      if (isTeacher) {
        if (teacherViewTab === 'mine' && task.mentorId !== currentUser?.id) return false;
        if (teacherViewTab === 'monitor' && !(task.ownerRole === 'mentor' && task.mentorId !== currentUser?.id)) {
          return false;
        }
      }
      if (isAdmin) {
        if (adminOwnerRole !== 'all' && task.ownerRole !== adminOwnerRole) return false;
        if (adminStudent !== 'all' && ta.studentId !== adminStudent) return false;
        const stu = getProfileById(ta.studentId);
        if (adminDept !== 'all' && stu?.department !== adminDept) return false;
        if (adminStudyGroup !== 'all' && (stu?.studyGroup || '').trim() !== adminStudyGroup) return false;
        if (adminBranch !== 'all') {
          const mm = mentorMatches.find((m) => m.studentId === ta.studentId && m.status === 'accepted');
          if (!mm || mm.companyBranchId !== adminBranch) return false;
        }
        if (adminTeacher !== 'all') {
          const tm = teacherMatches.find((m) => m.studentId === ta.studentId && m.status === 'accepted');
          if (!tm || tm.teacherId !== adminTeacher) return false;
        }
      }

      if (statusFilter === 'unsubmitted' && !['assigned', 'in_progress', 'late'].includes(ta.status)) {
        return false;
      }
      if (statusFilter === 'in_progress' && ta.status !== 'in_progress') return false;
      if (statusFilter === 'due_soon' && !isDueSoon(ta, task)) return false;
      if (statusFilter === 'submitted_any' && ta.versions.length === 0) return false;
      if (statusFilter === 'submitted' && !['submitted', 'resubmitted'].includes(ta.status)) return false;
      if (statusFilter === 'resubmitted' && ta.status !== 'resubmitted') return false;
      if (statusFilter === 'revision_requested' && !['revision_requested', 'info_requested'].includes(ta.status)) {
        return false;
      }
      if (statusFilter === 'approved' && ta.status !== 'approved') return false;
      const latestSub = ta.versions[ta.versions.length - 1];
      if (statusFilter === 'overdue' && !(isOverdue(ta, task) || Boolean(latestSub?.isLate))) return false;
      if (statusFilter === 'extension_requested' && !hasPendingExtension(ta)) return false;
      if (
        statusFilter === 'issues' &&
        !(
          isOverdue(ta, task) ||
          ['revision_requested', 'info_requested'].includes(ta.status) ||
          hasPendingExtension(ta)
        )
      ) {
        return false;
      }

      if (q) {
        const stu = getProfileById(ta.studentId);
        const owner = getProfileById(task.mentorId);
        const mm = mentorMatches.find((m) => m.studentId === ta.studentId && m.status === 'accepted');
        const br = mm ? getBranchById(mm.companyBranchId) : undefined;
        const hay = `${task.title} ${task.description} ${task.groupName || ''} ${stu?.fullName || ''} ${stu?.studentCode || ''} ${stu?.studyGroup || ''} ${owner?.fullName || ''} ${br?.companyName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    adminBranch,
    adminDept,
    adminOwnerRole,
    adminStudent,
    adminStudyGroup,
    adminTeacher,
    currentUser?.id,
    getBranchById,
    getProfileById,
    isAdmin,
    isStudent,
    isTeacher,
    mentorMatches,
    scopedItems,
    searchQuery,
    sourceTab,
    statusFilter,
    teacherMatches,
    teacherViewTab,
  ]);

  // Task-grouped roster for Mentors & Teachers (shows submitted vs unsubmitted per task!)
  const taskRoster = useMemo(() => {
    const map = new Map<string, { task: TaskItem; items: Array<{ ta: TaskAssignment; task: TaskItem }> }>();
    filteredItems.forEach((row) => {
      const existing = map.get(row.task.id);
      if (existing) {
        existing.items.push(row);
      } else {
        map.set(row.task.id, { task: row.task, items: [row] });
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.task.createdAt).getTime() - new Date(a.task.createdAt).getTime()
    );
  }, [filteredItems]);

  // Summary statistics
  const stats = useMemo(() => {
    const base = isTeacher
      ? scopedItems.filter((r) =>
          teacherViewTab === 'mine'
            ? r.task.mentorId === currentUser?.id
            : r.task.ownerRole === 'mentor' && r.task.mentorId !== currentUser?.id
        )
      : scopedItems;

    let unsubmitted = 0;
    let dueSoon = 0;
    let submittedAny = 0;
    let waitingReview = 0;
    let revision = 0;
    let approved = 0;
    let overdue = 0;
    let extensions = 0;
    let earnedScore = 0;
    let totalMaxScore = 0;

    for (const { ta, task } of base) {
      totalMaxScore += task.maxScore;
      if (ta.latestScore !== undefined) earnedScore += ta.latestScore;
      if (ta.versions.length > 0) submittedAny += 1;
      if (['assigned', 'in_progress', 'late'].includes(ta.status)) unsubmitted += 1;
      if (isDueSoon(ta, task)) dueSoon += 1;
      const latestSub = ta.versions[ta.versions.length - 1];
      if (ta.status === 'submitted' || ta.status === 'resubmitted') waitingReview += 1;
      if (ta.status === 'revision_requested' || ta.status === 'info_requested') revision += 1;
      if (ta.status === 'approved') approved += 1;
      if (isOverdue(ta, task) || Boolean(latestSub?.isLate)) overdue += 1;
      if (hasPendingExtension(ta)) extensions += 1;
    }

    return {
      total: base.length,
      unsubmitted,
      dueSoon,
      submittedAny,
      waitingReview,
      revision,
      approved,
      overdue,
      extensions,
      earnedScore: Number(earnedScore.toFixed(2)),
      totalMaxScore: Number(totalMaxScore.toFixed(2)),
    };
  }, [currentUser?.id, isTeacher, scopedItems, teacherViewTab]);

  // Active detail record
  const detailItem = useMemo(() => {
    if (!detailAssignmentId) return null;
    return scopedItems.find((r) => r.ta.id === detailAssignmentId) ?? null;
  }, [detailAssignmentId, scopedItems]);

  // Live synced review item (pulls latest submissions after realtime refresh)
  const liveReviewItem = useMemo(() => {
    if (!reviewTarget) return null;
    return scopedItems.find((r) => r.ta.id === reviewTarget.ta.id) ?? reviewTarget;
  }, [reviewTarget, scopedItems]);

  // Resolve signed URLs lazily when opening detail or review modal
  const ensureSignedUrl = useCallback(
    async (bucket: 'task-attachments' | 'task-submissions', path?: string) => {
      if (!path) return;
      const key = `${bucket}:${path}`;
      if (signedUrls[key]) return;
      const url = await getTaskFileSignedUrl(bucket, path);
      if (url) setSignedUrls((prev) => ({ ...prev, [key]: url }));
    },
    [getTaskFileSignedUrl, signedUrls]
  );

  useEffect(() => {
    const active = detailItem ?? liveReviewItem;
    if (!active) return;
    active.task.attachments.forEach((a) => {
      if (a.path) ensureSignedUrl('task-attachments', a.path);
    });
    active.ta.versions.forEach((v) => {
      v.files.forEach((f) => {
        if (f.path) ensureSignedUrl('task-submissions', f.path);
      });
      v.feedbackAttachments.forEach((f) => {
        if (f.path) ensureSignedUrl('task-submissions', f.path);
      });
    });
  }, [detailItem, liveReviewItem, ensureSignedUrl]);

  // Scroll to submission history when opened via "ดูผลงานที่นักศึกษาส่ง" / "ดูประวัติการส่งงาน"
  useEffect(() => {
    if (detailItem && detailScrollToHistory) {
      const t = window.setTimeout(() => {
        historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setDetailScrollToHistory(false);
      }, 150);
      return () => window.clearTimeout(t);
    }
  }, [detailItem, detailScrollToHistory]);

  if (!currentUser) return null;

  const pageTitle = isStudent
    ? 'งานที่ได้รับมอบหมาย'
    : isMentor
    ? 'มอบหมายงานและตรวจงาน'
    : isTeacher
    ? 'งานนิเทศและติดตามผลงาน'
    : 'ภาพรวมและตรวจสอบการมอบหมายงาน';

  const pageSubtitle = isStudent
    ? 'ดูรายละเอียดงาน ส่งผลงานได้หลายรูปแบบ แก้ไขก่อนตรวจ ติดตามสถานะ คะแนนสะสม และขอขยายเวลาส่งงาน'
    : isMentor
    ? 'มอบหมายงานรายบุคคลหรือรายกลุ่มให้นักศึกษาในความดูแล ตรวจผลงาน ให้คะแนน และพิจารณาขยายเวลา'
    : isTeacher
    ? 'มอบหมายงานด้านวิชาการและติดตามงานจากสถานประกอบการแบบอ่านอย่างเดียว'
    : 'ตรวจสอบภาพรวมการมอบหมายงาน กรองตามนักศึกษา สาขา กลุ่มเรียน สถานประกอบการ และส่งออกรายงาน (อ่านอย่างเดียว)';

  const openCreateModal = () => {
    setTitle('');
    setDescription('');
    setPriority('medium');
    setAssignmentMode('individual');
    setGroupName('');
    setDueAt(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
    setMaxScore(20);
    setAllowedFormats(['text', 'image', 'pdf', 'word', 'excel', 'powerpoint', 'txt', 'zip', 'link']);
    setAllowResubmission(true);
    setSelectedStudents([]);
    setCreateFiles([]);
    setUploadProgress({ percent: 0, label: '' });
    if (createFileRef.current) createFileRef.current.value = '';
    setCreateOpen(true);
  };

  const openSubmitModal = (ta: TaskAssignment, task: TaskItem) => {
    const latestVer = ta.versions[ta.versions.length - 1];
    const isPreReviewEdit =
      Boolean(latestVer) &&
      (ta.status === 'submitted' || ta.status === 'resubmitted') &&
      !latestVer.reviewedAt;

    setSubmitTarget({ ta, task, isPreReviewEdit });
    if (isPreReviewEdit && latestVer) {
      setSubNote(latestVer.note || '');
      const initialLinks =
        latestVer.submissionLinks && latestVer.submissionLinks.length > 0
          ? latestVer.submissionLinks
          : latestVer.submissionUrl
          ? [{ url: latestVer.submissionUrl }]
          : [];
      setSubLinks(initialLinks);
      setSubExistingFiles(latestVer.files ?? []);
    } else {
      setSubNote('');
      setSubLinks([]);
      setSubExistingFiles([]);
    }
    setSubLinkDraft('');
    setSubLinkLabelDraft('');
    setSubFiles([]);
    setUploadProgress({ percent: 0, label: '' });
  };

  const handlePickFiles = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: React.Dispatch<React.SetStateAction<File[]>>,
    currentCount = 0
  ) => {
    const picked = Array.from(e.target.files ?? []);
    let remaining = Math.max(0, TASK_MAX_FILES - currentCount);
    if (remaining <= 0) {
      toast('error', `แนบไฟล์ได้สูงสุด ${TASK_MAX_FILES} ไฟล์ต่อครั้ง`);
      e.target.value = '';
      return;
    }
    const valid: File[] = [];
    for (const f of picked) {
      const err = validateTaskFile(f);
      if (err) {
        toast('error', err);
      } else if (remaining <= 0) {
        toast('error', `แนบไฟล์ได้สูงสุด ${TASK_MAX_FILES} ไฟล์ต่อครั้ง`);
        break;
      } else {
        valid.push(f);
        remaining -= 1;
      }
    }
    if (valid.length > 0) setter((prev) => [...prev, ...valid]);
    e.target.value = '';
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStudents.length === 0) {
      toast('error', 'กรุณาเลือกนักศึกษาอย่างน้อย 1 คน');
      return;
    }
    if (allowedFormats.length === 0) {
      toast('error', 'กรุณาเลือกรูปแบบการส่งงานอย่างน้อย 1 รูปแบบ');
      return;
    }
    setBusy(true);
    setUploadProgress({ percent: 0, label: createFiles.length > 0 ? 'กำลังเตรียมไฟล์...' : 'กำลังบันทึก...' });
    try {
      const res = await createTask({
        title,
        description,
        priority,
        assignmentMode: selectedStudents.length > 1 ? 'group' : assignmentMode,
        groupName,
        dueAt,
        maxScore,
        allowedFormats,
        allowResubmission,
        files: createFiles,
        assignedStudentIds: selectedStudents,
        onProgress: (percent, label) => setUploadProgress({ percent, label }),
      });
      if (res.ok) {
        setCreateOpen(false);
        setUploadProgress({ percent: 0, label: '' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitTarget || busy || submitInFlightRef.current) return;

    // Auto-include link still typed in the draft box
    let finalLinks = [...subLinks];
    const draftTrim = subLinkDraft.trim();
    if (draftTrim) {
      if (!isSafeHttpUrl(draftTrim)) {
        toast('error', 'ลิงก์ผลงานต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น');
        return;
      }
      if (!finalLinks.some((l) => l.url.trim().toLowerCase() === draftTrim.toLowerCase())) {
        finalLinks.push({ url: draftTrim, label: subLinkLabelDraft.trim() || undefined });
      }
    }

    if (
      !subNote.trim() &&
      subFiles.length === 0 &&
      subExistingFiles.length === 0 &&
      finalLinks.length === 0
    ) {
      toast('error', 'กรุณากรอกข้อความ แนบรูปภาพ แนบไฟล์ หรือเพิ่มลิงก์ผลงานอย่างน้อย 1 รายการ');
      return;
    }
    if (subExistingFiles.length + subFiles.length > TASK_MAX_FILES) {
      toast('error', `แนบไฟล์ได้สูงสุด ${TASK_MAX_FILES} ไฟล์ต่อครั้ง`);
      return;
    }
    if (finalLinks.some((l) => !isSafeHttpUrl(l.url))) {
      toast('error', 'ลิงก์ผลงานทุกลิงก์ต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น');
      return;
    }

    submitInFlightRef.current = true;
    setBusy(true);
    setUploadProgress({
      percent: 0,
      label: subFiles.length > 0 ? `กำลังเตรียมอัปโหลด 0/${subFiles.length} ไฟล์...` : 'กำลังบันทึกการส่งงาน...',
    });
    try {
      const res = await submitTaskVersion(submitTarget.ta.id, {
        note: subNote,
        submissionUrl: finalLinks[0]?.url || '',
        submissionLinks: finalLinks,
        files: subFiles,
        existingFiles: subExistingFiles,
        onProgress: (percent, label) => setUploadProgress({ percent, label }),
      });
      if (res.ok) {
        setSubmitTarget(null);
        setSubNote('');
        setSubLinks([]);
        setSubLinkDraft('');
        setSubLinkLabelDraft('');
        setSubFiles([]);
        setSubExistingFiles([]);
        setUploadProgress({ percent: 0, label: '' });
      }
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleRequestExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extTarget) return;
    if (!extReason.trim()) {
      toast('error', 'กรุณาระบุเหตุผลที่ขอขยายเวลา');
      return;
    }
    setBusy(true);
    try {
      const res = await requestTaskExtension(extTarget.ta.id, extDate, extReason);
      if (res.ok) {
        setExtTarget(null);
        setExtReason('');
      }
    } finally {
      setBusy(false);
    }
  };

  const openDetailAt = (assignmentId: string, scrollHistory = false) => {
    setDetailScrollToHistory(scrollHistory);
    setDetailAssignmentId(assignmentId);
  };

  const openReviewModal = (ta: TaskAssignment, task: TaskItem) => {
    const latestVer = ta.versions[ta.versions.length - 1];
    const initialScore =
      latestVer?.score !== undefined
        ? String(latestVer.score)
        : ta.latestScore !== undefined
        ? String(ta.latestScore)
        : '';
    setReviewTarget({ ta, task });
    setScoreInput(initialScore);
    setScore(initialScore !== '' ? Number(initialScore) : task.maxScore);
    setFeedback(latestVer?.feedback ?? '');
    setFeedbackFiles([]);
    setFeedbackLinks(latestVer?.feedbackLinks ?? []);
    setFeedbackLinkDraft('');
    setFeedbackLinkLabelDraft('');
    setUploadProgress({ percent: 0, label: '' });
  };

  const openEditTaskModal = (task: TaskItem) => {
    setEditTarget(task);
    setEditTitle(task.title);
    setEditDescription(task.description);
    setEditPriority(task.priority);
    const dueDateObj = new Date(task.dueAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    const localDue = Number.isFinite(dueDateObj.getTime())
      ? `${dueDateObj.getFullYear()}-${pad(dueDateObj.getMonth() + 1)}-${pad(dueDateObj.getDate())}T${pad(dueDateObj.getHours())}:${pad(dueDateObj.getMinutes())}`
      : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16);
    setEditDueAt(localDue);
    setEditMaxScore(task.maxScore);
    setEditAllowResub(task.allowResubmission);
    setEditGroupName(task.groupName || '');
    setEditExistingAttachments(task.attachments ?? []);
    setEditNewFiles([]);
    setUploadProgress({ percent: 0, label: '' });
  };

  const handleSaveEditTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || busy || submitInFlightRef.current) return;
    if (!editTitle.trim() || !editDescription.trim()) {
      toast('error', 'กรุณาระบุหัวข้องานและรายละเอียดงานให้ครบถ้วน');
      return;
    }
    if (!Number.isFinite(editMaxScore) || editMaxScore <= 0) {
      toast('error', 'คะแนนเต็มต้องมากกว่า 0');
      return;
    }
    submitInFlightRef.current = true;
    setBusy(true);
    setUploadProgress({ percent: 0, label: editNewFiles.length > 0 ? 'กำลังอัปโหลดไฟล์ประกอบ...' : 'กำลังบันทึก...' });
    try {
      const res = await updateTaskDetails(editTarget.id, {
        title: editTitle,
        description: editDescription,
        priority: editPriority,
        dueAt: editDueAt,
        maxScore: editMaxScore,
        allowResubmission: editAllowResub,
        groupName: editGroupName,
        existingAttachments: editExistingAttachments,
        newFiles: editNewFiles,
        onProgress: (percent, label) => setUploadProgress({ percent, label }),
      });
      if (res.ok) {
        setEditTarget(null);
        setEditNewFiles([]);
        setUploadProgress({ percent: 0, label: '' });
      }
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleReview = async (status: 'approved' | 'revision_requested' | 'info_requested') => {
    if (!liveReviewItem || busy || submitInFlightRef.current) return;
    const { ta, task } = liveReviewItem;

    const trimmedScore = scoreInput.trim();
    let parsedScore: number | null = null;
    if (trimmedScore !== '') {
      const num = Number(trimmedScore);
      if (!Number.isFinite(num) || num < 0 || num > task.maxScore) {
        toast('error', `คะแนนต้องอยู่ระหว่าง 0 ถึง ${task.maxScore}`);
        return;
      }
      parsedScore = num;
    }

    if (status === 'approved' && parsedScore === null) {
      toast('error', `กรุณากรอกคะแนน (0 – ${task.maxScore}) ก่อนบันทึกผลตรวจ`);
      return;
    }
    if (status === 'revision_requested' && !feedback.trim()) {
      toast('error', 'กรุณาระบุสิ่งที่นักศึกษาต้องแก้ไขก่อนส่งงานกลับ');
      return;
    }
    if (status === 'info_requested' && !feedback.trim()) {
      toast('error', 'กรุณาระบุข้อมูลหรือหลักฐานที่ต้องการให้นักศึกษาส่งเพิ่มเติม');
      return;
    }

    let finalFeedbackLinks = [...feedbackLinks];
    const draftTrim = feedbackLinkDraft.trim();
    if (draftTrim) {
      if (!isSafeHttpUrl(draftTrim)) {
        toast('error', 'ลิงก์ตอบกลับต้องขึ้นต้นด้วย https:// หรือ http:// เท่านั้น');
        return;
      }
      if (!finalFeedbackLinks.some((l) => l.url.trim().toLowerCase() === draftTrim.toLowerCase())) {
        finalFeedbackLinks.push({
          url: draftTrim,
          label: feedbackLinkLabelDraft.trim() || undefined,
        });
      }
    }

    submitInFlightRef.current = true;
    setBusy(true);
    setUploadProgress({
      percent: 0,
      label: feedbackFiles.length > 0 ? 'กำลังอัปโหลดไฟล์ตอบกลับ...' : 'กำลังบันทึกผลตรวจ...',
    });
    try {
      const res = await reviewTaskSubmission(
        ta.id,
        status,
        status === 'info_requested' ? null : parsedScore,
        feedback,
        feedbackFiles,
        (percent, label) => setUploadProgress({ percent, label }),
        finalFeedbackLinks
      );
      if (res.ok) {
        setReviewTarget(null);
        setScoreInput('');
        setFeedback('');
        setFeedbackFiles([]);
        setFeedbackLinks([]);
        setFeedbackLinkDraft('');
        setFeedbackLinkLabelDraft('');
        setUploadProgress({ percent: 0, label: '' });
      }
    } finally {
      submitInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'ชื่องาน',
      'ประเภทงาน',
      'รูปแบบ',
      'ผู้มอบหมาย',
      'นักศึกษา',
      'รหัสนักศึกษา',
      'สาขาวิชา',
      'กลุ่มเรียน',
      'สถานประกอบการ',
      'กำหนดส่ง',
      'สถานะ',
      'จำนวนเวอร์ชันที่ส่ง',
      'คะแนนที่ได้',
      'คะแนนเต็ม',
      'ส่งล่าสุดเมื่อ',
    ];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.map(esc).join(',')];

    filteredItems.forEach(({ ta, task }) => {
      const owner = getProfileById(task.mentorId);
      const stu = getProfileById(ta.studentId);
      const mm = mentorMatches.find((m) => m.studentId === ta.studentId && m.status === 'accepted');
      const br = mm ? getBranchById(mm.companyBranchId) : undefined;
      const latest = ta.versions[ta.versions.length - 1];
      const effectiveDue = ta.extendedDueAt ?? task.dueAt;
      lines.push(
        [
          task.title,
          task.ownerRole === 'teacher' ? 'งานครูนิเทศ' : 'งานพี่เลี้ยง',
          task.assignmentMode === 'group' ? `งานกลุ่ม${task.groupName ? ` (${task.groupName})` : ''}` : 'รายบุคคล',
          owner?.fullName || '',
          stu?.fullName || '',
          stu?.studentCode || '',
          stu?.department || '',
          stu?.studyGroup || '',
          br?.companyName || '',
          `${formatThaiDate(effectiveDue)} ${formatThaiTime(effectiveDue)}`,
          getStatusPlainLabel(ta, task),
          ta.versions.length,
          ta.latestScore ?? '',
          task.maxScore,
          latest ? `${formatThaiDate(latest.submittedAt)} ${formatThaiTime(latest.submittedAt)}` : '',
        ]
          .map(esc)
          .join(',')
      );
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smart-internship-tasks-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast('success', 'ส่งออกรายงานสรุปเรียบร้อยแล้ว');
  };

  const teachersList = profiles.filter((p) => p.role === 'teacher');

  const closeDetail = () => {
    setDetailAssignmentId(null);
    if (searchParams.has('assignmentId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('assignmentId');
      setSearchParams(next, { replace: true });
    }
  };

  const renderAttachmentChip = (
    att: TaskAttachment,
    bucket: 'task-attachments' | 'task-submissions'
  ) => {
    const key = att.path ? `${bucket}:${att.path}` : '';
    const url = key ? signedUrls[key] : '';
    const isImg = isImageAttachment(att);
    const docMeta = getDocIconMeta(att.name || att.path, att.mime);
    const DocIcon = docMeta.Icon;
    return (
      <div
        key={`${att.path || att.name}`}
        className="inline-flex items-center gap-2 rounded-lg border border-[#E6EAF2] bg-white px-2.5 py-1.5 text-xs"
      >
        <DocIcon size={14} className={`${docMeta.iconCls} shrink-0`} />
        <span className="max-w-[180px] truncate text-[#172033]">{att.name}</span>
        {att.size ? (
          <span className="text-[10px] text-[#64748B] shrink-0">{formatFileSize(att.size)}</span>
        ) : null}
        {url ? (
          <>
            {isImg && (
              <button
                type="button"
                onClick={() => setLightbox({ url, title: att.name })}
                className="text-[#DB2777] font-semibold hover:underline cursor-pointer shrink-0"
              >
                ดูรูป
              </button>
            )}
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[#2563EB] font-semibold hover:underline shrink-0"
            >
              <Download size={12} /> ดาวน์โหลด
            </a>
          </>
        ) : (
          att.path && (
            <button
              type="button"
              onClick={() => ensureSignedUrl(bucket, att.path)}
              className="text-[#2563EB] hover:underline cursor-pointer shrink-0"
            >
              โหลดลิงก์
            </button>
          )
        )}
      </div>
    );
  };

  const renderAttachmentGallery = (
    items: TaskAttachment[],
    bucket: 'task-attachments' | 'task-submissions'
  ) => {
    if (items.length === 0) return null;
    const images = items.filter(isImageAttachment);
    const docs = items.filter((a) => !isImageAttachment(a));
    return (
      <div className="space-y-2">
        {images.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {images.map((att) => {
              const key = att.path ? `${bucket}:${att.path}` : '';
              const url = key ? signedUrls[key] : '';
              return (
                <div
                  key={`${att.path || att.name}`}
                  className="rounded-lg border border-[#E6EAF2] bg-white overflow-hidden"
                >
                  {url ? (
                    <button
                      type="button"
                      onClick={() => setLightbox({ url, title: att.name })}
                      className="block w-full h-28 bg-[#F8FAFC] cursor-pointer overflow-hidden"
                      title="คลิกเพื่อดูรูปขนาดใหญ่"
                    >
                      <img src={url} alt={att.name} className="w-full h-full object-cover" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => att.path && ensureSignedUrl(bucket, att.path)}
                      className="w-full h-28 bg-[#F8FAFC] flex flex-col items-center justify-center gap-1 text-[11px] text-[#2563EB] cursor-pointer"
                    >
                      <Loader2 size={16} className="animate-spin" />
                      <span>โหลดรูปภาพ...</span>
                    </button>
                  )}
                  <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-t border-[#E6EAF2]">
                    <span className="text-[10px] text-[#334155] truncate">{att.name}</span>
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#2563EB] shrink-0 hover:underline"
                        title="เปิด/ดาวน์โหลด"
                      >
                        <Download size={12} />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {docs.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {docs.map((f) => renderAttachmentChip(f, bucket))}
          </div>
        )}
      </div>
    );
  };

  const renderLinksList = (links: TaskLinkItem[], fallbackUrl?: string) => {
    const normalized =
      links && links.length > 0
        ? links
        : fallbackUrl
        ? [{ url: fallbackUrl }]
        : [];
    const safe = normalized.filter((l) => isSafeHttpUrl(l.url));
    if (safe.length === 0) return null;
    return (
      <div className="space-y-1.5">
        {safe.map((l, idx) => {
          const platform = detectLinkPlatform(l.url);
          return (
            <a
              key={`${l.url}-${idx}`}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded-lg border border-[#E6EAF2] bg-white hover:border-[#BFDBFE] px-2.5 py-2 text-xs transition"
            >
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${platform.cls}`}
              >
                <Globe size={10} /> {platform.label}
              </span>
              <span className="min-w-0 flex-1 truncate text-[#2563EB] font-medium">
                {l.label || l.url}
              </span>
              <ExternalLink size={12} className="text-[#64748B] shrink-0" />
            </a>
          );
        })}
      </div>
    );
  };

  const renderSummaryCards = () => {
    if (isStudent) {
      const cards: Array<{ key: StatusFilter; label: string; value: number; cls: string }> = [
        { key: 'all', label: 'งานทั้งหมด', value: stats.total, cls: 'text-[#172033]' },
        { key: 'unsubmitted', label: 'งานที่ยังไม่ได้ส่ง', value: stats.unsubmitted, cls: 'text-[#475569]' },
        { key: 'due_soon', label: 'งานใกล้ครบกำหนด', value: stats.dueSoon, cls: 'text-[#DC2626]' },
        { key: 'submitted_any', label: 'ส่งงานแล้ว', value: stats.submittedAny, cls: 'text-[#2563EB]' },
        { key: 'revision_requested', label: 'งานที่ต้องแก้ไข', value: stats.revision, cls: 'text-[#D97706]' },
        { key: 'approved', label: 'ตรวจงานแล้ว', value: stats.approved, cls: 'text-[#059669]' },
      ];
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {cards.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setStatusFilter(c.key)}
              className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                statusFilter === c.key
                  ? 'border-[#2563EB] bg-gradient-to-br from-[#EFF6FF] to-[#FDF2F8]'
                  : 'border-[#E6EAF2] bg-white hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="text-[11px] text-[#5B677D] truncate">{c.label}</div>
              <div className={`text-xl font-bold tabular-nums mt-0.5 ${c.cls}`}>{c.value}</div>
            </button>
          ))}
          <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3">
            <div className="text-[11px] text-[#9D174D] truncate">คะแนนสะสม</div>
            <div className="text-lg font-bold tabular-nums text-[#DB2777] mt-0.5">
              {stats.earnedScore}/{stats.totalMaxScore}
            </div>
          </div>
        </div>
      );
    }

    const cards: Array<{ key: StatusFilter; label: string; value: number; cls: string }> = [
      { key: 'all', label: 'งานที่มอบหมายทั้งหมด', value: stats.total, cls: 'text-[#172033]' },
      { key: 'unsubmitted', label: 'ยังไม่ได้ส่ง', value: stats.unsubmitted, cls: 'text-[#475569]' },
      { key: 'submitted', label: 'รอตรวจงาน', value: stats.waitingReview, cls: 'text-[#2563EB]' },
      { key: 'overdue', label: 'ส่งล่าช้า', value: stats.overdue, cls: 'text-[#DC2626]' },
      { key: 'revision_requested', label: 'รอแก้ไข', value: stats.revision, cls: 'text-[#D97706]' },
      { key: 'approved', label: 'ตรวจงานแล้ว', value: stats.approved, cls: 'text-[#059669]' },
      { key: 'extension_requested', label: 'ขอขยายเวลา', value: stats.extensions, cls: 'text-[#DB2777]' },
    ];
    return (
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setStatusFilter(c.key)}
            className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
              statusFilter === c.key
                ? 'border-[#2563EB] bg-gradient-to-br from-[#EFF6FF] to-[#FDF2F8]'
                : 'border-[#E6EAF2] bg-white hover:bg-[#F8FAFC]'
            }`}
          >
            <div className="text-[11px] text-[#5B677D] truncate">{c.label}</div>
            <div className={`text-xl font-bold tabular-nums mt-0.5 ${c.cls}`}>{c.value}</div>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={pageTitle}
        subtitle={pageSubtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] disabled:opacity-50 text-[#9D174D] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet size={15} /> ส่งออกรายงาน (CSV)
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus size={15} /> {isTeacher ? 'มอบหมายงานนิเทศ' : 'มอบหมายงานใหม่'}
              </button>
            )}
          </div>
        }
      />

      {/* Teacher Tabs: My Supervision Tasks vs Mentor Tasks Monitoring */}
      {isTeacher && (
        <div className="flex flex-wrap gap-2 border-b border-[#E6EAF2] pb-3">
          <button
            type="button"
            onClick={() => setTeacherViewTab('mine')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              teacherViewTab === 'mine'
                ? 'bg-[#2563EB] text-white'
                : 'bg-white border border-[#E6EAF2] text-[#475569] hover:bg-[#EFF6FF]'
            }`}
          >
            งานนิเทศของฉัน
          </button>
          <button
            type="button"
            onClick={() => setTeacherViewTab('monitor')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              teacherViewTab === 'monitor'
                ? 'bg-[#DB2777] text-white'
                : 'bg-white border border-[#E6EAF2] text-[#475569] hover:bg-[#FDF2F8]'
            }`}
          >
            ติดตามงานจากพี่เลี้ยง (อ่านอย่างเดียว)
          </button>
        </div>
      )}

      {/* Pending Review Alert Banner (Mentor / Teacher) */}
      {(isMentor || (isTeacher && teacherViewTab === 'mine')) && stats.waitingReview > 0 && (
        <div className="rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] via-white to-[#FDF2F8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center shrink-0">
              <BellRing size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-[#172033]">
                มีงานที่นักศึกษาส่งแล้วรอตรวจ {stats.waitingReview} รายการ
              </div>
              <div className="text-xs text-[#5B677D] mt-0.5">
                กดปุ่มด้านขวาเพื่อกรองเฉพาะงานที่รอตรวจ เปิดดูผลงาน และให้คะแนนได้ทันที
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('submitted');
              setOwnerDisplayMode('assignments');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#DB2777] hover:from-[#1D4ED8] hover:to-[#BE185D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center shadow-xs"
          >
            <FileCheck2 size={14} /> ดูงานที่รอตรวจ ({stats.waitingReview})
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      {renderSummaryCards()}

      {/* Filters & Search */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-3.5 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่องาน นักศึกษา รหัสนักศึกษา กลุ่มเรียน หรือสถานประกอบการ..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#E6EAF2] focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          {isStudent && (
            <select
              value={sourceTab}
              onChange={(e) => setSourceTab(e.target.value as 'all' | 'mentor' | 'teacher')}
              className="px-3 py-2 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ผู้มอบหมายทั้งหมด</option>
              <option value="mentor">งานจากพี่เลี้ยง</option>
              <option value="teacher">งานจากครูนิเทศ</option>
            </select>
          )}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="px-3 py-2 text-xs rounded-lg border border-[#E6EAF2] bg-white"
          >
            <option value="all">สถานะทั้งหมด</option>
            <option value="unsubmitted">ยังไม่ได้ส่ง</option>
            <option value="in_progress">กำลังดำเนินการ</option>
            <option value="due_soon">ใกล้ครบกำหนด</option>
            <option value="submitted_any">ส่งงานแล้ว (ทั้งหมด)</option>
            <option value="submitted">รอตรวจงาน</option>
            <option value="resubmitted">ส่งแก้ไขแล้ว</option>
            <option value="revision_requested">ต้องแก้ไข</option>
            <option value="approved">ตรวจงานแล้ว</option>
            <option value="overdue">ส่งงานล่าช้า / เลยกำหนด</option>
            <option value="extension_requested">ขอขยายเวลา</option>
            {isAdmin && <option value="issues">ปัญหาการส่งงาน (เลยกำหนด/แก้ไข/ขอขยาย)</option>}
          </select>
          {(isMentor || isTeacher) && (
            <div className="inline-flex rounded-lg border border-[#E6EAF2] p-0.5 bg-[#F8FAFC] shrink-0">
              <button
                type="button"
                onClick={() => setOwnerDisplayMode('assignments')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  ownerDisplayMode === 'assignments' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
                }`}
              >
                รายรายการ
              </button>
              <button
                type="button"
                onClick={() => setOwnerDisplayMode('roster')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  ownerDisplayMode === 'roster' ? 'bg-white text-[#DB2777] shadow-xs' : 'text-[#5B677D]'
                }`}
              >
                <ListChecks size={13} /> สรุปผู้ส่ง
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => refreshAllData()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] cursor-pointer"
          >
            <RefreshCw size={13} className={isLoadingData ? 'animate-spin' : ''} /> รีเฟรช
          </button>
        </div>

        {isAdmin && (
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
            <select
              value={adminStudent}
              onChange={(e) => setAdminStudent(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกนักศึกษา</option>
              {allStudentsList.map((s) => (
                <option key={s.id} value={s.id}>{s.fullName}</option>
              ))}
            </select>
            <select
              value={adminDept}
              onChange={(e) => setAdminDept(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกสาขาวิชา</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              value={adminStudyGroup}
              onChange={(e) => setAdminStudyGroup(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกกลุ่มเรียน</option>
              {studyGroupOptions.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
            <select
              value={adminBranch}
              onChange={(e) => setAdminBranch(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกสถานประกอบการ</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.companyName}</option>
              ))}
            </select>
            <select
              value={adminTeacher}
              onChange={(e) => setAdminTeacher(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกครูนิเทศ</option>
              {teachersList.map((t) => (
                <option key={t.id} value={t.id}>{t.fullName}</option>
              ))}
            </select>
            <select
              value={adminOwnerRole}
              onChange={(e) => setAdminOwnerRole(e.target.value as 'all' | 'mentor' | 'teacher')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6EAF2] bg-white"
            >
              <option value="all">ทุกประเภทงาน</option>
              <option value="mentor">งานจากพี่เลี้ยง</option>
              <option value="teacher">งานจากครูนิเทศ</option>
            </select>
          </div>
        )}
      </div>

      {/* Explicit Error State */}
      {tasksLoadError && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-[#DC2626] shrink-0 mt-0.5" />
            <div className="text-sm text-[#991B1B]">
              <div className="font-semibold">ไม่สามารถโหลดรายการงานได้</div>
              <div className="text-xs mt-0.5">{tasksLoadError}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => refreshAllData()}
            className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer self-start sm:self-center"
          >
            ลองใหม่
          </button>
        </div>
      )}

      {/* Loading State */}
      {isLoadingData && filteredItems.length === 0 && !tasksLoadError && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-12 flex flex-col items-center justify-center gap-3 text-[#5B677D]">
          <Loader2 size={28} className="animate-spin text-[#2563EB]" />
          <p className="text-sm">กำลังโหลดรายการงาน...</p>
        </div>
      )}

      {/* Empty State */}
      {!isLoadingData && !tasksLoadError && filteredItems.length === 0 && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-12 flex flex-col items-center justify-center gap-3 text-center">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#EFF6FF] to-[#FDF2F8] flex items-center justify-center text-[#2563EB]">
            <ClipboardList size={24} />
          </div>
          <div className="text-base font-semibold text-[#172033]">
            {scopedItems.length === 0
              ? isStudent
                ? 'ยังไม่มีงานที่ได้รับมอบหมาย'
                : 'ยังไม่มีรายการงานในหมวดนี้'
              : 'ไม่พบงานที่ตรงกับเงื่อนไขการค้นหา'}
          </div>
          <p className="text-xs text-[#5B677D] max-w-md">
            {scopedItems.length === 0 && isStudent
              ? 'เมื่อพี่เลี้ยงสถานประกอบการหรือครูนิเทศมอบหมายงานให้คุณ ระบบจะแจ้งเตือนและแสดงรายการงานที่นี่อัตโนมัติ'
              : 'ลองล้างตัวกรองหรือกดรีเฟรชเพื่อดูข้อมูลล่าสุด'}
          </p>
        </div>
      )}

      {/* Mentor/Teacher Task-Grouped Submission Roster View */}
      {(isMentor || isTeacher) && ownerDisplayMode === 'roster' && taskRoster.length > 0 && (
        <div className="space-y-4">
          {taskRoster.map(({ task, items }) => {
            const submittedRows = items.filter((r) => r.ta.versions.length > 0);
            const missingRows = items.filter((r) => r.ta.versions.length === 0);
            return (
              <div key={task.id} className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
                <div className="px-4 py-3.5 bg-gradient-to-r from-[#EFF6FF] to-[#FDF2F8] border-b border-[#E6EAF2] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#172033]">{task.title}</div>
                    <div className="text-[11px] text-[#5B677D]">
                      กำหนดส่ง {formatThaiDate(task.dueAt)} {formatThaiTime(task.dueAt)} น. · คะแนนเต็ม {task.maxScore}
                      {task.assignmentMode === 'group' ? ` · งานกลุ่ม${task.groupName ? ` (${task.groupName})` : ''}` : ''}
                    </div>
                  </div>
                  <div className="text-xs font-semibold flex gap-3">
                    <span className="text-[#059669]">ส่งแล้ว {submittedRows.length}</span>
                    <span className="text-[#DC2626]">ยังไม่ส่ง {missingRows.length}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E6EAF2]">
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-[#059669]">รายชื่อผู้ส่งงานแล้ว ({submittedRows.length})</div>
                    {submittedRows.length === 0 ? (
                      <p className="text-[11px] text-[#94A3B8]">ยังไม่มีนักศึกษาส่งงาน</p>
                    ) : (
                      submittedRows.map(({ ta }) => {
                        const stu = getProfileById(ta.studentId);
                        const meta = getAssignmentStatusMeta(ta, task);
                        const canReviewRow = task.mentorId === currentUser.id && (isMentor || isTeacher);
                        return (
                          <div
                            key={ta.id}
                            className="w-full flex items-center justify-between gap-2 rounded-lg border border-[#E6EAF2] px-3 py-2 text-xs hover:bg-[#F8FAFC]"
                          >
                            <button
                              type="button"
                              onClick={() => openDetailAt(ta.id, true)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="font-medium text-[#172033] truncate">{stu?.fullName || '—'}</div>
                              <div className="mt-0.5">
                                <StatusText tone={meta.tone} label={meta.label} />
                              </div>
                            </button>
                            {canReviewRow && (
                              <button
                                type="button"
                                onClick={() => openReviewModal(ta, task)}
                                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <Check size={12} /> {ta.status === 'approved' ? 'ดูผลตรวจ' : 'ตรวจงาน'}
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-[#DC2626]">รายชื่อผู้ที่ยังไม่ได้ส่ง ({missingRows.length})</div>
                    {missingRows.length === 0 ? (
                      <p className="text-[11px] text-[#059669]">นักศึกษาส่งงานครบทุกคนแล้ว</p>
                    ) : (
                      missingRows.map(({ ta }) => {
                        const stu = getProfileById(ta.studentId);
                        const meta = getAssignmentStatusMeta(ta, task);
                        return (
                          <button
                            key={ta.id}
                            type="button"
                            onClick={() => setDetailAssignmentId(ta.id)}
                            className="w-full flex items-center justify-between gap-2 rounded-lg border border-[#E6EAF2] px-3 py-2 text-left text-xs hover:bg-[#F8FAFC] cursor-pointer"
                          >
                            <span className="font-medium text-[#172033] truncate">{stu?.fullName || '—'}</span>
                            <StatusText tone={meta.tone} label={meta.label} />
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Standard Assignment List Cards */}
      {(!(isMentor || isTeacher) || ownerDisplayMode === 'assignments') && (
        <div className="space-y-3.5">
          {filteredItems.map(({ ta, task }) => {
            const owner = getProfileById(task.mentorId);
            const stu = getProfileById(ta.studentId);
            const effectiveDue = ta.extendedDueAt ?? task.dueAt;
            const statusMeta = getAssignmentStatusMeta(ta, task);
            const isTaskOwner = task.mentorId === currentUser.id && (isMentor || isTeacher);
            const dueSoon = isDueSoon(ta, task);
            const latestVer = ta.versions[ta.versions.length - 1];
            const isPreReviewEdit =
              Boolean(latestVer) &&
              (ta.status === 'submitted' || ta.status === 'resubmitted') &&
              !latestVer.reviewedAt;
            const canSubmitThis =
              isStudent &&
              ta.studentId === currentUser.id &&
              ta.status !== 'approved' &&
              (ta.versions.length === 0 ||
                isPreReviewEdit ||
                task.allowResubmission ||
                ta.status === 'revision_requested' ||
                ta.status === 'info_requested');
            const hasSubmissionActivity =
              ta.versions.length > 0 ||
              ['submitted', 'resubmitted', 'revision_requested', 'info_requested', 'approved'].includes(ta.status);
            const canReviewThis = isTaskOwner && hasSubmissionActivity;

            return (
              <div
                key={ta.id}
                role="button"
                tabIndex={0}
                onClick={() => openDetailAt(ta.id, false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openDetailAt(ta.id, false);
                  }
                }}
                className="bg-white rounded-xl border border-[#E6EAF2] hover:border-[#93C5FD] hover:shadow-xs transition p-4 sm:p-5 space-y-3 cursor-pointer"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                      <span
                        className={
                          task.ownerRole === 'teacher'
                            ? 'inline-flex items-center gap-1 text-[#DB2777]'
                            : 'inline-flex items-center gap-1 text-[#2563EB]'
                        }
                      >
                        {task.ownerRole === 'teacher' ? <GraduationCap size={13} /> : <Building2 size={13} />}
                        {task.ownerRole === 'teacher' ? 'งานจากครูนิเทศ' : 'งานจากสถานประกอบการ'}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="inline-flex items-center gap-1 text-[#5B677D]">
                        {task.assignmentMode === 'group' ? <Users size={12} /> : <UserIcon size={12} />}
                        {task.assignmentMode === 'group'
                          ? task.groupName
                            ? `งานกลุ่ม: ${task.groupName}`
                            : `งานกลุ่ม (${task.assignedStudentIds.length} คน)`
                          : 'งานรายบุคคล'}
                      </span>
                      {dueSoon && (
                        <>
                          <span className="text-[#CBD5E1]">·</span>
                          <span className="text-[#DC2626] font-semibold">ใกล้ครบกำหนด</span>
                        </>
                      )}
                      {hasPendingExtension(ta) && (
                        <>
                          <span className="text-[#CBD5E1]">·</span>
                          <span className="text-[#DB2777] font-semibold">ขอขยายเวลา</span>
                        </>
                      )}
                    </div>

                    <div className="text-left text-base font-semibold text-[#172033] hover:text-[#2563EB]">
                      {task.title}
                    </div>

                    <p className="text-xs text-[#5B677D] flex flex-wrap gap-x-2 gap-y-0.5">
                      <span>ผู้มอบหมาย: {owner?.fullName || '—'}</span>
                      <span aria-hidden="true">·</span>
                      <span>ครบกำหนด {formatThaiDate(effectiveDue)} {formatThaiTime(effectiveDue)} น.</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">คะแนนเต็ม {task.maxScore}</span>
                      {!isStudent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#172033]">
                            นักศึกษา: {stu?.fullName || '—'}
                            {stu?.studyGroup ? ` (${stu.studyGroup})` : ''}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0 flex flex-col items-start sm:items-end gap-1">
                    <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                    {isTeacher && !isTaskOwner && (
                      <span className="text-[10px] text-[#64748B]">อ่านอย่างเดียว</span>
                    )}
                  </div>
                </div>

                <p className="text-sm text-[#334155] line-clamp-2 leading-relaxed">{task.description}</p>

                {hasPendingExtension(ta) && ta.extensionRequest && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      คำขอขยายเวลาถึง {formatThaiDate(ta.extensionRequest.requestedDueAt)} — {ta.extensionRequest.reason}
                    </span>
                    {isTaskOwner && (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => reviewTaskExtension(ta.id, 'approved', extReviewNote)}
                          className="px-2.5 py-1 rounded bg-[#059669] text-white font-semibold cursor-pointer"
                        >
                          อนุมัติขยายเวลา
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => reviewTaskExtension(ta.id, 'rejected', extReviewNote)}
                          className="px-2.5 py-1 rounded border border-[#FECACA] bg-white text-[#B91C1C] font-semibold cursor-pointer"
                        >
                          ไม่อนุมัติ
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pt-2.5 border-t border-[#E6EAF2] flex flex-wrap items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={() => openDetailAt(ta.id, false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-xs font-semibold text-[#172033] cursor-pointer"
                  >
                    <Eye size={13} /> ดูรายละเอียดงาน
                  </button>

                  {!isStudent && hasSubmissionActivity && (
                    <button
                      type="button"
                      onClick={() => openDetailAt(ta.id, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-semibold text-[#1D4ED8] cursor-pointer"
                    >
                      <FileCheck2 size={13} /> ดูผลงานที่นักศึกษาส่ง
                    </button>
                  )}

                  {canReviewThis && (
                    <button
                      type="button"
                      onClick={() => openReviewModal(ta, task)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer shadow-xs ${
                        ta.status === 'approved'
                          ? 'bg-[#059669] hover:bg-[#047857]'
                          : 'bg-[#DB2777] hover:bg-[#BE185D]'
                      }`}
                    >
                      <Check size={13} />
                      {ta.status === 'approved' ? 'ดูผลตรวจ / ปรับคะแนน' : 'ตรวจงานและให้คะแนน'}
                    </button>
                  )}

                  {isTaskOwner && (
                    <button
                      type="button"
                      onClick={() => openEditTaskModal(task)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] hover:bg-[#EDE9FE] text-xs font-semibold text-[#6D28D9] cursor-pointer"
                    >
                      <Edit3 size={13} /> แก้ไขรายละเอียดงาน
                    </button>
                  )}

                  {ta.versions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openDetailAt(ta.id, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] bg-[#F8FAFC] hover:bg-[#EFF6FF] text-xs font-semibold text-[#475569] cursor-pointer"
                    >
                      <History size={13} /> ประวัติ ({ta.versions.length})
                    </button>
                  )}

                  {isTaskOwner && hasPendingExtension(ta) && (
                    <button
                      type="button"
                      onClick={() => openDetailAt(ta.id, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-semibold text-[#B45309] cursor-pointer"
                    >
                      <Clock size={13} /> พิจารณาคำขอขยายเวลา
                    </button>
                  )}

                  {isStudent && ta.studentId === currentUser.id && (ta.status === 'assigned' || ta.status === 'late') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => markTaskInProgress(ta.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
                    >
                      <PlayCircle size={13} /> เริ่มดำเนินการ
                    </button>
                  )}

                  {canSubmitThis && (
                    <button
                      type="button"
                      onClick={() => openSubmitModal(ta, task)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer shadow-xs ${
                        ta.status === 'revision_requested'
                          ? 'bg-[#D97706] hover:bg-[#B45309]'
                          : ta.status === 'info_requested'
                          ? 'bg-[#7C3AED] hover:bg-[#6D28D9]'
                          : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                      }`}
                    >
                      {isPreReviewEdit ? <Edit3 size={13} /> : <Upload size={13} />}
                      {isPreReviewEdit
                        ? 'แก้ไขงาน (ก่อนตรวจ)'
                        : ta.status === 'revision_requested'
                        ? 'ส่งงานแก้ไข'
                        : ta.status === 'info_requested'
                        ? 'ส่งข้อมูลเพิ่มเติม'
                        : ta.versions.length > 0
                        ? 'ส่งงานแก้ไขใหม่'
                        : 'ส่งงาน'}
                    </button>
                  )}

                  {isStudent && ta.studentId === currentUser.id && ta.status !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => {
                        setExtTarget({ ta, task });
                        setExtReason('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] text-xs font-semibold text-[#9D174D] cursor-pointer"
                    >
                      <Clock size={13} /> ขอขยายเวลา
                    </button>
                  )}

                  {ta.versions.length > 0 && (
                    <span className="ml-auto text-[11px] text-[#64748B]">
                      ล่าสุด {latestVer ? `${formatThaiDate(latestVer.submittedAt)} ${formatThaiTime(latestVer.submittedAt)} น.` : ''}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Task Detail Modal */}
      <Modal
        open={Boolean(detailItem)}
        title={detailItem ? detailItem.task.title : 'รายละเอียดงาน'}
        onClose={closeDetail}
        maxWidth="max-w-3xl"
      >
        {detailItem && (() => {
          const { ta, task } = detailItem;
          const owner = getProfileById(task.mentorId);
          const stu = getProfileById(ta.studentId);
          const effectiveDue = ta.extendedDueAt ?? task.dueAt;
          const statusMeta = getAssignmentStatusMeta(ta, task);
          const isTaskOwner = task.mentorId === currentUser.id && (isMentor || isTeacher);
          const latestVer = ta.versions[ta.versions.length - 1];
          const isPreReviewEdit =
            Boolean(latestVer) &&
            (ta.status === 'submitted' || ta.status === 'resubmitted') &&
            !latestVer.reviewedAt;
          const canSubmitThis =
            isStudent &&
            ta.studentId === currentUser.id &&
            ta.status !== 'approved' &&
            (ta.versions.length === 0 || isPreReviewEdit || task.allowResubmission || ta.status === 'revision_requested');

          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6EAF2]">
                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold text-[#2563EB]">
                    {task.ownerRole === 'teacher' ? 'งานนิเทศจากครูนิเทศ' : 'งานจากสถานประกอบการ (พี่เลี้ยง)'}
                    {' · '}
                    {task.assignmentMode === 'group' ? `งานกลุ่ม${task.groupName ? ` (${task.groupName})` : ''}` : 'งานรายบุคคล'}
                  </div>
                  <div className="text-[#5B677D]">
                    ความสำคัญ: {PRIORITY_LABELS[task.priority]} · นักศึกษา: <strong className="text-[#172033]">{stu?.fullName || '—'}</strong>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasPendingExtension(ta) && <StatusText tone="amber" label="ขอขยายเวลา" />}
                  <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F8FAFC] rounded-lg p-3 border border-[#E6EAF2]">
                <div>
                  <div className="text-[10px] text-[#64748B]">ผู้มอบหมาย</div>
                  <div className="font-semibold text-[#172033] mt-0.5">{owner?.fullName || '—'}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">วันที่มอบหมาย</div>
                  <div className="font-semibold text-[#172033] mt-0.5">{formatThaiDate(task.createdAt)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">กำหนดส่ง</div>
                  <div className="font-semibold text-[#172033] mt-0.5">
                    {formatThaiDate(effectiveDue)} {formatThaiTime(effectiveDue)} น.
                    {ta.extendedDueAt && <span className="block text-[10px] text-[#059669]">(ขยายเวลาแล้ว)</span>}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748B]">คะแนนเต็ม / ที่ได้</div>
                  <div className="font-semibold text-[#DB2777] mt-0.5 tabular-nums">
                    {ta.latestScore !== undefined ? `${ta.latestScore}/${task.maxScore}` : `เต็ม ${task.maxScore}`}
                  </div>
                </div>
              </div>

              <div>
                <div className="font-semibold text-[#172033] mb-1">รายละเอียดงาน</div>
                <div className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed bg-white border border-[#E6EAF2] rounded-lg p-3">
                  {task.description}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#64748B] mb-1">รูปแบบที่อนุญาตให้ส่ง</div>
                <div className="flex flex-wrap gap-1.5">
                  {task.allowedFormats.map((f) => {
                    const label = FORMAT_OPTIONS.find((o) => o.value === f)?.label || f;
                    return (
                      <span key={f} className="px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] text-[11px] font-medium">
                        {label}
                      </span>
                    );
                  })}
                </div>
              </div>

              {task.attachments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-[#172033]">ไฟล์ประกอบจากผู้มอบหมาย</div>
                  {renderAttachmentGallery(task.attachments, 'task-attachments')}
                </div>
              )}

              {((isTeacher && task.mentorId !== currentUser.id) || isAdmin) && (
                <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[11px] text-[#1E40AF]">
                  โหมดติดตามและตรวจสอบ (อ่านอย่างเดียว) — เฉพาะผู้มอบหมายงานนี้เท่านั้นที่สามารถตรวจงานหรือแก้ไขคะแนนได้
                </div>
              )}

              {/* Submission History */}
              <div ref={historySectionRef} className="space-y-2 pt-2 border-t border-[#E6EAF2]">
                <div className="font-semibold text-[#172033]">
                  ประวัติการส่งงาน ({ta.versions.length} เวอร์ชัน — เก็บหลักฐานเดิมครบถ้วน)
                </div>
                {ta.versions.length === 0 ? (
                  <p className="text-[#64748B] py-2">ยังไม่มีการส่งงานในรายการนี้</p>
                ) : (
                  ta.versions.map((v) => (
                    <div key={v.versionNumber} className="rounded-lg border border-[#E6EAF2] bg-[#F8FAFC] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#172033]">
                          เวอร์ชัน {v.versionNumber} · {formatThaiDate(v.submittedAt)} {formatThaiTime(v.submittedAt)} น.
                          {v.isLate && <span className="ml-2 text-[#DC2626]">(ส่งงานล่าช้า)</span>}
                        </span>
                        {v.score !== undefined && (
                          <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                            {v.score}/{task.maxScore} คะแนน
                          </span>
                        )}
                      </div>
                      {v.note && <p className="text-[#334155] whitespace-pre-wrap">{v.note}</p>}
                      {renderLinksList(v.submissionLinks, v.submissionUrl)}
                      {renderAttachmentGallery(v.files, 'task-submissions')}
                      {(v.feedback ||
                        v.feedbackAttachments.length > 0 ||
                        (v.feedbackLinks && v.feedbackLinks.length > 0)) && (
                        <div className="rounded-lg bg-[#FDF2F8] border border-[#FBCFE8] p-2.5 space-y-2">
                          <div className="text-[11px] font-semibold text-[#9D174D]">
                            ข้อเสนอแนะจากผู้ตรวจ
                            {v.reviewedAt ? ` · ${formatThaiDate(v.reviewedAt)} ${formatThaiTime(v.reviewedAt)} น.` : ''}
                          </div>
                          {v.feedback && <p className="text-[#831843] whitespace-pre-wrap">{v.feedback}</p>}
                          {renderLinksList(v.feedbackLinks)}
                          {renderAttachmentGallery(v.feedbackAttachments, 'task-submissions')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Extension requests */}
              {ta.extensionRequest && (
                <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] p-3 space-y-2">
                  <div className="font-semibold text-[#92400E]">
                    คำขอขยายเวลาส่งงานถึง {formatThaiDate(ta.extensionRequest.requestedDueAt)}
                    {' · '}
                    <span className="font-bold">
                      {ta.extensionRequest.status === 'approved'
                        ? 'อนุมัติแล้ว'
                        : ta.extensionRequest.status === 'rejected'
                        ? 'ไม่อนุมัติ'
                        : 'รอพิจารณา'}
                    </span>
                  </div>
                  <p className="text-[#78350F]">{ta.extensionRequest.reason}</p>
                  {ta.extensionRequest.mentorNote && (
                    <p className="text-[#78350F] text-[11px]">หมายเหตุผู้ตรวจ: {ta.extensionRequest.mentorNote}</p>
                  )}
                  {isTaskOwner && ta.extensionRequest.status === 'submitted' && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={extReviewNote}
                        onChange={(e) => setExtReviewNote(e.target.value)}
                        placeholder="หมายเหตุ (ไม่บังคับ)..."
                        className="flex-1 px-2.5 py-1.5 rounded border border-[#FCD34D] bg-white text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => reviewTaskExtension(ta.id, 'approved', extReviewNote)}
                        className="px-3 py-1.5 rounded bg-[#059669] text-white font-semibold cursor-pointer"
                      >
                        อนุมัติขยายเวลา
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => reviewTaskExtension(ta.id, 'rejected', extReviewNote)}
                        className="px-3 py-1.5 rounded bg-[#DC2626] text-white font-semibold cursor-pointer"
                      >
                        ไม่อนุมัติ
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Actions */}
              <div className="pt-3 border-t border-[#E6EAF2] flex flex-wrap justify-end gap-2">
                {isTaskOwner && (
                  <button
                    type="button"
                    onClick={() => openEditTaskModal(task)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] hover:bg-[#EDE9FE] text-[#6D28D9] font-semibold cursor-pointer"
                  >
                    <Edit3 size={14} /> แก้ไขรายละเอียดงาน
                  </button>
                )}
                {canSubmitThis && (
                  <button
                    type="button"
                    onClick={() => openSubmitModal(ta, task)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white font-semibold cursor-pointer ${
                      ta.status === 'revision_requested'
                        ? 'bg-[#D97706] hover:bg-[#B45309]'
                        : ta.status === 'info_requested'
                        ? 'bg-[#7C3AED] hover:bg-[#6D28D9]'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                    }`}
                  >
                    {isPreReviewEdit ? <Edit3 size={14} /> : <Upload size={14} />}
                    {isPreReviewEdit
                      ? 'แก้ไขงาน (ก่อนตรวจ)'
                      : ta.status === 'revision_requested'
                      ? 'ส่งงานแก้ไข'
                      : ta.status === 'info_requested'
                      ? 'ส่งข้อมูลเพิ่มเติม'
                      : ta.versions.length > 0
                      ? 'ส่งงานแก้ไขใหม่'
                      : 'ส่งงาน'}
                  </button>
                )}
                {isTaskOwner &&
                  (ta.versions.length > 0 ||
                    ['submitted', 'resubmitted', 'revision_requested', 'info_requested', 'approved'].includes(ta.status)) && (
                    <button
                      type="button"
                      onClick={() => openReviewModal(ta, task)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white font-semibold cursor-pointer ${
                        ta.status === 'approved'
                          ? 'bg-[#059669] hover:bg-[#047857]'
                          : 'bg-[#DB2777] hover:bg-[#BE185D]'
                      }`}
                    >
                      <Check size={14} />
                      {ta.status === 'approved' ? 'ดูผลตรวจ / ปรับคะแนน' : 'ตรวจงานและให้คะแนน'}
                    </button>
                  )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Create Task Modal (Mentor / Teacher ONLY) */}
      <Modal
        open={createOpen && canCreate}
        title={isTeacher ? 'มอบหมายงานนิเทศใหม่' : 'มอบหมายงานใหม่'}
        onClose={() => setCreateOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-[#172033] mb-1">หัวข้องาน *</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#172033] mb-1">รายละเอียดงาน *</label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-[#172033] mb-1">รูปแบบการมอบหมาย</label>
              <select
                value={assignmentMode}
                onChange={(e) => setAssignmentMode(e.target.value as 'individual' | 'group')}
                className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white"
              >
                <option value="individual">รายบุคคล</option>
                <option value="group">รายกลุ่ม / หลายคน</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#172033] mb-1">ระดับความสำคัญ</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskItem['priority'])}
                className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white"
              >
                <option value="low">ต่ำ</option>
                <option value="medium">ปานกลาง</option>
                <option value="high">สูง</option>
                <option value="urgent">เร่งด่วน</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#172033] mb-1">คะแนนเต็ม *</label>
              <input
                type="number"
                min={1}
                step="0.5"
                required
                value={maxScore}
                onChange={(e) => setMaxScore(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2] tabular-nums"
              />
            </div>
          </div>

          {assignmentMode === 'group' && (
            <div>
              <label className="block font-medium text-[#172033] mb-1">ชื่อกลุ่ม (ไม่บังคับ)</label>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="เช่น ทีมการตลาด A"
                className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]"
              />
            </div>
          )}

          <div>
            <label className="block font-medium text-[#172033] mb-1">วันครบกำหนดส่ง *</label>
            <input
              type="datetime-local"
              required
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]"
            />
          </div>

          <div>
            <label className="block font-medium text-[#172033] mb-1.5">รูปแบบผลงานที่อนุญาตให้ส่ง</label>
            <div className="flex flex-wrap gap-3">
              {FORMAT_OPTIONS.map((opt) => (
                <label key={opt.value} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowedFormats.includes(opt.value)}
                    onChange={() =>
                      setAllowedFormats((prev) =>
                        prev.includes(opt.value)
                          ? prev.filter((f) => f !== opt.value)
                          : [...prev, opt.value]
                      )
                    }
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer text-[#172033]">
            <input
              type="checkbox"
              checked={allowResubmission}
              onChange={(e) => setAllowResubmission(e.target.checked)}
            />
            อนุญาตให้นักศึกษาส่งงานฉบับแก้ไขเพิ่มเติมได้
          </label>

          <div>
            <label className="block font-medium text-[#172033] mb-1.5">
              แนบไฟล์ตัวอย่าง/เอกสารประกอบ ({createFiles.length}/{TASK_MAX_FILES} ไฟล์ · สูงสุด 10 MB/ไฟล์)
            </label>
            <input
              ref={createFileRef}
              type="file"
              multiple
              accept={ALL_TASK_ACCEPT}
              onChange={(e) => handlePickFiles(e, setCreateFiles, createFiles.length)}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => createFileRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-[#2563EB] transition cursor-pointer"
            >
              <FileUp size={15} /> เลือกไฟล์ตัวอย่าง / เอกสารประกอบ
            </button>
            <p className="text-[10px] text-[#64748B] mt-1">
              รองรับ JPG, PNG, WEBP, PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT และ ZIP
            </p>
            <FilePreviewList
              files={createFiles}
              disabled={busy}
              onRemove={(idx) => setCreateFiles((prev) => prev.filter((_, i) => i !== idx))}
              onReplace={(idx, nextFile) => {
                const err = validateTaskFile(nextFile);
                if (err) toast('error', err);
                else setCreateFiles((prev) => prev.map((f, i) => (i === idx ? nextFile : f)));
              }}
              onPreviewImage={(url, name) => setLightbox({ url, title: name })}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-medium text-[#172033]">
                เลือกนักศึกษาที่จับคู่แล้ว ({matchedStudentsForCreator.length} คน) *
              </label>
              {matchedStudentsForCreator.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStudents(
                      selectedStudents.length === matchedStudentsForCreator.length
                        ? []
                        : matchedStudentsForCreator.map((s) => s.id)
                    )
                  }
                  className="text-[#2563EB] font-semibold hover:underline cursor-pointer"
                >
                  {selectedStudents.length === matchedStudentsForCreator.length ? 'ล้างทั้งหมด' : 'เลือกทั้งหมด'}
                </button>
              )}
            </div>
            {matchedStudentsForCreator.length === 0 ? (
              <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E]">
                ยังไม่มีนักศึกษาที่จับคู่สำเร็จภายใต้การดูแลของคุณ กรุณาไปที่เมนูจับคู่ก่อนมอบหมายงาน
              </div>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto border border-[#E6EAF2] rounded-lg p-2.5">
                {matchedStudentsForCreator.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-[#172033] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedStudents.includes(s.id)}
                      onChange={() =>
                        setSelectedStudents((prev) =>
                          prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                        )
                      }
                    />
                    <span>{s.fullName}</span>
                    {s.studentCode && <span className="text-[#64748B] font-mono">({s.studentCode})</span>}
                  </label>
                ))}
              </div>
            )}
          </div>

          {busy && <UploadProgressBar percent={uploadProgress.percent} label={uploadProgress.label} />}

          <button
            type="submit"
            disabled={busy || matchedStudentsForCreator.length === 0}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {busy ? 'กำลังบันทึกและแจ้งเตือนนักศึกษา...' : 'บันทึกการมอบหมายงาน'}
          </button>
        </form>
      </Modal>

      {/* Submit / Pre-Review Edit Work Modal (Student ONLY — Google Classroom style) */}
      <Modal
        open={Boolean(submitTarget) && isStudent}
        title={
          submitTarget
            ? submitTarget.isPreReviewEdit
              ? 'แก้ไขงาน (ก่อนตรวจ)'
              : submitTarget.ta.versions.length > 0
              ? 'ส่งงานแก้ไขใหม่'
              : 'ส่งงานของคุณ'
            : 'ส่งงาน'
        }
        onClose={() => {
          if (!busy) setSubmitTarget(null);
        }}
        maxWidth="max-w-2xl"
      >
        {submitTarget && (
          <form onSubmit={handleSubmitWork} noValidate className="space-y-4 text-xs">
            {/* Compact Task Header Card */}
            <div className="rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] via-white to-[#FDF2F8] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#172033] truncate">
                  {submitTarget.task.title}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569] mt-1">
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={12} className="text-[#DB2777]" />
                    กำหนดส่ง {formatThaiDate(submitTarget.ta.extendedDueAt ?? submitTarget.task.dueAt)} {formatThaiTime(submitTarget.ta.extendedDueAt ?? submitTarget.task.dueAt)} น.
                  </span>
                  <span className="font-semibold text-[#1D4ED8] tabular-nums">
                    คะแนนเต็ม {submitTarget.task.maxScore}
                  </span>
                </div>
              </div>
              <span className="self-start sm:self-center shrink-0 rounded-lg border border-[#FBCFE8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#BE185D]">
                {submitTarget.isPreReviewEdit
                  ? `แก้ไขเวอร์ชัน ${submitTarget.ta.versions.length}`
                  : `ส่งเวอร์ชัน ${submitTarget.ta.versions.length + 1}`}
              </span>
            </div>

            {/* Your Work Card */}
            <div className="rounded-xl border border-[#E6EAF2] bg-white p-3.5 space-y-3 shadow-xs">
              <MultiAttachmentComposer
                files={subFiles}
                onChangeFiles={setSubFiles}
                existingFiles={subExistingFiles}
                onRemoveExisting={(idx) =>
                  setSubExistingFiles((prev) => prev.filter((_, i) => i !== idx))
                }
                links={subLinks}
                onChangeLinks={setSubLinks}
                linkDraft={subLinkDraft}
                onChangeLinkDraft={setSubLinkDraft}
                linkLabelDraft={subLinkLabelDraft}
                onChangeLinkLabelDraft={setSubLinkLabelDraft}
                onError={(msg) => toast('error', msg)}
                onPreviewImage={(url, name) => setLightbox({ url, title: name })}
                accent="blue"
                disabled={busy}
              />
            </div>

            {/* Optional Note Card */}
            <div className="space-y-1.5">
              <label className="block font-semibold text-[#172033]">
                ข้อความถึงผู้ตรวจ / คำตอบงาน{' '}
                <span className="font-normal text-[#64748B]">(ไม่บังคับหากแนบไฟล์หรือลิงก์แล้ว)</span>
              </label>
              <textarea
                rows={3}
                disabled={busy}
                placeholder="พิมพ์คำตอบ สรุปผลงาน หรือหมายเหตุถึงพี่เลี้ยง/อาจารย์นิเทศ..."
                value={subNote}
                onChange={(e) => setSubNote(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
              />
            </div>

            <div className="text-[11px] text-[#64748B] flex items-start gap-1.5">
              <Clock size={13} className="shrink-0 mt-0.5 text-[#2563EB]" />
              <span>
                ส่งได้ทั้งข้อความ รูปภาพ ไฟล์เอกสาร และลิงก์ (เลือกอย่างเดียวหรือรวมกันก็ได้ อย่างน้อย 1 รายการ) ระบบเก็บประวัติการส่งงานทุกเวอร์ชันโดยไม่ลบหลักฐานเดิม
              </span>
            </div>

            {busy && <UploadProgressBar percent={uploadProgress.percent} label={uploadProgress.label} />}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setSubmitTarget(null)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-[#475569] text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto sm:min-w-[200px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#DB2777] hover:from-[#1D4ED8] hover:to-[#BE185D] disabled:opacity-60 text-white text-sm font-semibold shadow-sm cursor-pointer disabled:cursor-not-allowed transition"
              >
                {busy ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    กำลังอัปโหลดและส่งงาน...
                  </>
                ) : (
                  <>
                    <Upload size={16} />
                    ยืนยันการส่งงาน
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Extension Request Modal (Student ONLY) */}
      <Modal
        open={Boolean(extTarget) && isStudent}
        title="ขอขยายกำหนดส่งงาน"
        onClose={() => setExtTarget(null)}
      >
        <form onSubmit={handleRequestExtension} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-[#172033] mb-1">วันที่ต้องการขอส่งใหม่ *</label>
            <input
              type="datetime-local"
              required
              value={extDate}
              onChange={(e) => setExtDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#172033] mb-1">เหตุผลที่ขอขยายเวลา *</label>
            <textarea
              required
              rows={3}
              placeholder="ระบุเหตุผลที่ขอขยายเวลา..."
              value={extReason}
              onChange={(e) => setExtReason(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
          >
            {busy ? 'กำลังส่งคำขอ...' : 'ส่งคำขอขยายเวลา'}
          </button>
        </form>
      </Modal>

      {/* Edit Task Details Modal (Task Owner ONLY) */}
      <Modal
        open={Boolean(editTarget) && (isMentor || isTeacher)}
        title="แก้ไขรายละเอียดงาน"
        onClose={() => {
          if (!busy) setEditTarget(null);
        }}
        maxWidth="max-w-2xl"
      >
        {editTarget && (
          <form onSubmit={handleSaveEditTask} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-medium text-[#172033] mb-1">หัวข้องาน *</label>
              <input
                required
                disabled={busy}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#172033] mb-1">รายละเอียดงาน *</label>
              <textarea
                required
                disabled={busy}
                rows={4}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-[#172033] mb-1">ระดับความสำคัญ</label>
                <select
                  disabled={busy}
                  value={editPriority}
                  onChange={(e) => setEditPriority(e.target.value as TaskItem['priority'])}
                  className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="low">ต่ำ</option>
                  <option value="medium">ปานกลาง</option>
                  <option value="high">สูง</option>
                  <option value="urgent">เร่งด่วน</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#172033] mb-1">วันครบกำหนดส่ง *</label>
                <input
                  type="datetime-local"
                  required
                  disabled={busy}
                  value={editDueAt}
                  onChange={(e) => setEditDueAt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#172033] mb-1">คะแนนเต็ม *</label>
                <input
                  type="number"
                  min={1}
                  step="0.5"
                  required
                  disabled={busy}
                  value={editMaxScore}
                  onChange={(e) => setEditMaxScore(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2] tabular-nums"
                />
              </div>
            </div>
            {editTarget.assignmentMode === 'group' && (
              <div>
                <label className="block font-medium text-[#172033] mb-1">ชื่อกลุ่ม (ไม่บังคับ)</label>
                <input
                  disabled={busy}
                  value={editGroupName}
                  onChange={(e) => setEditGroupName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E6EAF2]"
                />
              </div>
            )}
            <label className="inline-flex items-center gap-2 cursor-pointer text-[#172033]">
              <input
                type="checkbox"
                disabled={busy}
                checked={editAllowResub}
                onChange={(e) => setEditAllowResub(e.target.checked)}
              />
              อนุญาตให้นักศึกษาส่งงานฉบับแก้ไขเพิ่มเติมได้
            </label>

            <div>
              <label className="block font-medium text-[#172033] mb-1.5">
                ไฟล์ประกอบงาน ({editExistingAttachments.length + editNewFiles.length}/{TASK_MAX_FILES} ไฟล์ · สูงสุด 10 MB/ไฟล์)
              </label>
              {editExistingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {editExistingAttachments.map((att, idx) => (
                    <span
                      key={`${att.path || att.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[11px] text-[#334155]"
                    >
                      <Paperclip size={11} className="text-[#2563EB]" />
                      <span className="max-w-[160px] truncate">{att.name}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setEditExistingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#DC2626] cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <input
                ref={editFileRef}
                type="file"
                multiple
                accept={ALL_TASK_ACCEPT}
                onChange={(e) =>
                  handlePickFiles(e, setEditNewFiles, editExistingAttachments.length + editNewFiles.length)
                }
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => editFileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-[#2563EB] cursor-pointer"
              >
                <FileUp size={15} /> เพิ่มไฟล์ประกอบใหม่
              </button>
              <FilePreviewList
                files={editNewFiles}
                disabled={busy}
                onRemove={(idx) => setEditNewFiles((prev) => prev.filter((_, i) => i !== idx))}
                onReplace={(idx, nextFile) => {
                  const err = validateTaskFile(nextFile);
                  if (err) toast('error', err);
                  else setEditNewFiles((prev) => prev.map((f, i) => (i === idx ? nextFile : f)));
                }}
                onPreviewImage={(url, name) => setLightbox({ url, title: name })}
              />
            </div>

            {busy && <UploadProgressBar percent={uploadProgress.percent} label={uploadProgress.label} />}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#E6EAF2] text-[#475569] font-semibold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {busy ? 'กำลังบันทึก...' : 'บันทึกการแก้ไขงาน'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Unified Review & Grade Modal (Task Owner ONLY) */}
      <Modal
        open={Boolean(liveReviewItem) && (isMentor || isTeacher)}
        title={liveReviewItem ? `ตรวจงานและให้คะแนน: ${liveReviewItem.task.title}` : 'ตรวจงาน'}
        onClose={() => {
          if (!busy) setReviewTarget(null);
        }}
        maxWidth="max-w-3xl"
      >
        {liveReviewItem && (() => {
          const { ta, task } = liveReviewItem;
          const stu = getProfileById(ta.studentId);
          const effectiveDue = ta.extendedDueAt ?? task.dueAt;
          const latestVer = ta.versions[ta.versions.length - 1];
          const statusMeta = getAssignmentStatusMeta(ta, task);

          return (
            <div className="space-y-4 text-xs">
              {/* Student & Submission Metadata Card */}
              <div className="rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] via-white to-[#FDF2F8] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#172033]">{stu?.fullName || 'ไม่ระบุชื่อนักศึกษา'}</div>
                    <div className="text-[11px] text-[#475569] mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                      {stu?.studentCode && <span className="font-mono">รหัส {stu.studentCode}</span>}
                      <span>กลุ่มเรียน: <strong>{stu?.studyGroup || '—'}</strong></span>
                      <span>สาขาวิชา: <strong>{stu?.department || '—'}</strong></span>
                    </div>
                  </div>
                  <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#E6EAF2] text-[11px]">
                  <div>
                    <div className="text-[#64748B]">คะแนนเต็ม</div>
                    <div className="font-bold text-[#1D4ED8] tabular-nums">{task.maxScore} คะแนน</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">วันกำหนดส่ง</div>
                    <div className="font-semibold text-[#172033]">
                      {formatThaiDate(effectiveDue)} {formatThaiTime(effectiveDue)} น.
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">ส่งจริงล่าสุด</div>
                    <div className="font-semibold text-[#172033]">
                      {latestVer
                        ? `${formatThaiDate(latestVer.submittedAt)} ${formatThaiTime(latestVer.submittedAt)} น.`
                        : 'ไม่พบประวัติ'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">ตรงเวลา / เวอร์ชัน</div>
                    <div className={`font-semibold ${latestVer?.isLate ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                      {latestVer
                        ? `${latestVer.isLate ? 'ส่งงานล่าช้า' : 'ส่งตรงเวลา'} · v${latestVer.versionNumber}`
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Submitted Student Work Preview (ALL versions from task_submissions) */}
              <div className="space-y-2">
                <div className="font-bold text-[#172033] flex items-center gap-1.5">
                  <FileCheck2 size={14} className="text-[#2563EB]" />
                  ผลงานที่นักศึกษาส่ง ({ta.versions.length} เวอร์ชัน)
                </div>
                {ta.versions.length === 0 ? (
                  <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-[#92400E]">
                    ยังไม่พบข้อมูลผลงานหรือไฟล์แนบในตาราง task_submissions สำหรับรายการนี้ — กรุณากดรีเฟรช หรือตรวจสอบว่าได้รัน SQL Migration 0020–0022 ใน Supabase แล้ว
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {[...ta.versions].reverse().map((v) => (
                      <div
                        key={v.versionNumber}
                        className={`rounded-xl border p-3 space-y-2 ${
                          v.versionNumber === latestVer?.versionNumber
                            ? 'border-[#93C5FD] bg-[#F8FAFC]'
                            : 'border-[#E6EAF2] bg-white opacity-90'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#172033]">
                            เวอร์ชัน {v.versionNumber}
                            {v.versionNumber === latestVer?.versionNumber && (
                              <span className="ml-1.5 rounded bg-[#DBEAFE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D4ED8]">
                                ล่าสุด
                              </span>
                            )}
                            {' · '}
                            {formatThaiDate(v.submittedAt)} {formatThaiTime(v.submittedAt)} น.
                            {v.isLate && <span className="ml-1.5 text-[#DC2626]">(ส่งล่าช้า)</span>}
                          </span>
                          {v.score !== undefined && (
                            <span className="font-mono font-bold text-[#1D4ED8] tabular-nums">
                              {v.score}/{task.maxScore}
                            </span>
                          )}
                        </div>
                        {v.note && (
                          <div className="rounded-lg bg-white border border-[#E6EAF2] p-2.5 text-sm text-[#334155] whitespace-pre-wrap">
                            {v.note}
                          </div>
                        )}
                        {renderLinksList(v.submissionLinks, v.submissionUrl)}
                        {renderAttachmentGallery(v.files, 'task-submissions')}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Grading & Feedback Form */}
              <div className="pt-3 border-t border-[#E6EAF2] space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-[#172033] mb-1">
                      คะแนนที่ได้ (0 – {task.maxScore})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={task.maxScore}
                      step="0.5"
                      disabled={busy}
                      placeholder={`0 – ${task.maxScore}`}
                      value={scoreInput}
                      onChange={(e) => setScoreInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#E6EAF2] tabular-nums disabled:bg-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-[#172033] mb-1">
                      ข้อเสนอแนะถึงนักศึกษา{' '}
                      <span className="font-normal text-[#64748B]">(บังคับเมื่อส่งแก้ไขหรือขอข้อมูลเพิ่มเติม)</span>
                    </label>
                    <textarea
                      rows={3}
                      disabled={busy}
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      placeholder="พิมพ์คำชม สิ่งที่ต้องปรับปรุง หรือหลักฐานที่ต้องการเพิ่มเติม..."
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#E6EAF2] disabled:bg-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#DB2777]/20 focus:border-[#DB2777]"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#FBCFE8] bg-[#FDF2F8]/40 p-3">
                  <div className="font-semibold text-[#9D174D] mb-2">
                    แนบรูปภาพ เอกสาร หรือลิงก์ตอบกลับ (ไม่บังคับ)
                  </div>
                  <MultiAttachmentComposer
                    files={feedbackFiles}
                    onChangeFiles={setFeedbackFiles}
                    links={feedbackLinks}
                    onChangeLinks={setFeedbackLinks}
                    linkDraft={feedbackLinkDraft}
                    onChangeLinkDraft={setFeedbackLinkDraft}
                    linkLabelDraft={feedbackLinkLabelDraft}
                    onChangeLinkLabelDraft={setFeedbackLinkLabelDraft}
                    onError={(msg) => toast('error', msg)}
                    onPreviewImage={(url, name) => setLightbox({ url, title: name })}
                    accent="pink"
                    disabled={busy}
                  />
                </div>
              </div>

              {busy && <UploadProgressBar percent={uploadProgress.percent} label={uploadProgress.label} />}

              <div className="flex flex-col sm:flex-row sm:flex-wrap justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
                <button
                  type="button"
                  disabled={busy || ta.versions.length === 0}
                  onClick={() => handleReview('info_requested')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#DDD6FE] bg-[#F5F3FF] hover:bg-[#EDE9FE] disabled:opacity-50 text-[#6D28D9] font-semibold cursor-pointer disabled:cursor-not-allowed"
                >
                  <MessageSquarePlus size={15} /> ขอข้อมูลหรือหลักฐานเพิ่มเติม
                </button>
                <button
                  type="button"
                  disabled={busy || ta.versions.length === 0}
                  onClick={() => handleReview('revision_requested')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] disabled:opacity-50 text-[#B45309] font-semibold cursor-pointer disabled:cursor-not-allowed"
                >
                  <RotateCcw size={15} /> ส่งงานกลับให้นักศึกษาแก้ไข
                </button>
                <button
                  type="button"
                  disabled={busy || ta.versions.length === 0}
                  onClick={() => handleReview('approved')}
                  className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white font-semibold cursor-pointer disabled:cursor-not-allowed shadow-xs"
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                  บันทึกผลตรวจและให้คะแนน
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Image Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="absolute -top-9 right-0 text-white hover:text-[#F9A8D4] cursor-pointer inline-flex items-center gap-1 text-xs"
            >
              <X size={16} /> ปิด
            </button>
            <img src={lightbox.url} alt={lightbox.title} className="max-h-[85vh] rounded-lg object-contain bg-white" />
          </div>
        </div>
      )}
    </div>
  );
}

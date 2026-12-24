import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Presentation,
  RefreshCw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatThaiDate, formatThaiTime } from '../../data/constants';
import type { TaskAttachment } from '../../types';

export type TaskBucket = 'task-attachments' | 'task-submissions';

export interface SignedUrlEntry {
  status: 'loading' | 'ready' | 'error';
  url?: string;
  error?: string;
  expiresAt?: number;
  retryCount?: number;
}

export type TaskFileKind =
  | 'image'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'powerpoint'
  | 'video'
  | 'text'
  | 'archive'
  | 'other';

export interface PreviewQueueItem {
  att: TaskAttachment;
  bucket: TaskBucket;
  submittedAt?: string;
  localUrl?: string;
}

export function getAttachmentBucket(att: TaskAttachment, fallback: TaskBucket): TaskBucket {
  if (att.bucket === 'task-attachments' || att.bucket === 'task-submissions') return att.bucket;
  return fallback;
}

export function makeSignedUrlKey(bucket: TaskBucket, path?: string): string {
  const clean = (path || '').trim().replace(/^\/+/, '');
  return clean ? `${bucket}:${clean}` : '';
}

export function getFileExtension(name = ''): string {
  const clean = name.split('?')[0].split('#')[0];
  const parts = clean.split('.');
  return parts.length > 1 ? (parts.pop() || '').toLowerCase() : '';
}

export function formatTaskFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0 || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function detectTaskFileKind(att: Pick<TaskAttachment, 'name' | 'path' | 'mime'>): TaskFileKind {
  const m = (att.mime || '').toLowerCase();
  const ext = getFileExtension(att.name || att.path || '');
  if (m.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (m.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(ext)) return 'video';
  if (['doc', 'docx'].includes(ext) || m.includes('wordprocessingml') || m === 'application/msword') {
    return 'word';
  }
  if (
    ['xls', 'xlsx', 'csv'].includes(ext) ||
    m.includes('spreadsheetml') ||
    m === 'application/vnd.ms-excel' ||
    m === 'text/csv'
  ) {
    return 'excel';
  }
  if (
    ['ppt', 'pptx'].includes(ext) ||
    m.includes('presentationml') ||
    m === 'application/vnd.ms-powerpoint'
  ) {
    return 'powerpoint';
  }
  if (ext === 'txt' || m === 'text/plain') return 'text';
  if (ext === 'zip' || m.includes('zip')) return 'archive';
  return 'other';
}

export function getTaskFileMeta(fileName = '', mime?: string): {
  kind: TaskFileKind;
  label: string;
  bgCls: string;
  iconCls: string;
  badgeCls: string;
  Icon: typeof FileText;
} {
  const ext = getFileExtension(fileName);
  const kind = detectTaskFileKind({ name: fileName, mime });
  switch (kind) {
    case 'image':
      return {
        kind,
        label: ext ? ext.toUpperCase() : 'IMG',
        bgCls: 'bg-[#FDF2F8] border-[#FBCFE8]',
        iconCls: 'text-[#DB2777]',
        badgeCls: 'bg-[#FCE7F3] text-[#BE185D]',
        Icon: ImageIcon,
      };
    case 'pdf':
      return {
        kind,
        label: 'PDF',
        bgCls: 'bg-[#FEF2F2] border-[#FECACA]',
        iconCls: 'text-[#DC2626]',
        badgeCls: 'bg-[#FEE2E2] text-[#B91C1C]',
        Icon: FileText,
      };
    case 'word':
      return {
        kind,
        label: ext === 'doc' ? 'DOC' : 'DOCX',
        bgCls: 'bg-[#EFF6FF] border-[#BFDBFE]',
        iconCls: 'text-[#2563EB]',
        badgeCls: 'bg-[#DBEAFE] text-[#1D4ED8]',
        Icon: FileText,
      };
    case 'excel':
      return {
        kind,
        label: ext ? ext.toUpperCase() : 'XLSX',
        bgCls: 'bg-[#ECFDF5] border-[#A7F3D0]',
        iconCls: 'text-[#059669]',
        badgeCls: 'bg-[#D1FAE5] text-[#047857]',
        Icon: FileSpreadsheet,
      };
    case 'powerpoint':
      return {
        kind,
        label: ext === 'ppt' ? 'PPT' : 'PPTX',
        bgCls: 'bg-[#FFF7ED] border-[#FED7AA]',
        iconCls: 'text-[#EA580C]',
        badgeCls: 'bg-[#FFEDD5] text-[#C2410C]',
        Icon: Presentation,
      };
    case 'video':
      return {
        kind,
        label: ext ? ext.toUpperCase() : 'VIDEO',
        bgCls: 'bg-[#F5F3FF] border-[#DDD6FE]',
        iconCls: 'text-[#7C3AED]',
        badgeCls: 'bg-[#EDE9FE] text-[#6D28D9]',
        Icon: Film,
      };
    case 'text':
      return {
        kind,
        label: 'TXT',
        bgCls: 'bg-[#F1F5F9] border-[#CBD5E1]',
        iconCls: 'text-[#475569]',
        badgeCls: 'bg-[#E2E8F0] text-[#334155]',
        Icon: FileCode2,
      };
    case 'archive':
      return {
        kind,
        label: 'ZIP',
        bgCls: 'bg-[#FFFBEB] border-[#FDE68A]',
        iconCls: 'text-[#D97706]',
        badgeCls: 'bg-[#FEF3C7] text-[#B45309]',
        Icon: FileArchive,
      };
    default:
      return {
        kind,
        label: ext ? ext.toUpperCase() : 'ไฟล์',
        bgCls: 'bg-[#EFF6FF] border-[#BFDBFE]',
        iconCls: 'text-[#2563EB]',
        badgeCls: 'bg-[#DBEAFE] text-[#1D4ED8]',
        Icon: Paperclip,
      };
  }
}

export async function downloadTaskFile(
  url: string,
  fileName: string,
  onError?: (msg: string) => void
): Promise<boolean> {
  if (!url) {
    onError?.('ยังไม่มีลิงก์สำหรับดาวน์โหลดไฟล์ กรุณากดโหลดไฟล์ใหม่');
    return false;
  }
  const safeUrl = url.startsWith('blob:') || /^https?:\/\//i.test(url) ? url : '';
  if (!safeUrl) {
    onError?.('ลิงก์ไฟล์ไม่ถูกต้อง');
    return false;
  }
  try {
    const res = await fetch(safeUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    return true;
  } catch {
    // Fallback: open signed URL directly with Supabase download header if remote
    try {
      const target =
        !safeUrl.startsWith('blob:') && !safeUrl.includes('download=')
          ? `${safeUrl}${safeUrl.includes('?') ? '&' : '?'}download=${encodeURIComponent(fileName || 'file')}`
          : safeUrl;
      const a = document.createElement('a');
      a.href = target;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = fileName || 'download';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch {
      onError?.('ไม่สามารถดาวน์โหลดไฟล์ได้ในขณะนี้ กรุณาลองกดโหลดไฟล์ใหม่');
      return false;
    }
  }
}

function isUrlExpired(entry?: SignedUrlEntry): boolean {
  if (!entry?.url) return true;
  if (!entry.expiresAt) return false;
  return Date.now() >= entry.expiresAt;
}

export function TaskAttachmentGallery({
  items,
  bucket,
  submittedAt,
  signedUrlStates,
  onRequestUrl,
  onOpenPreview,
  onToastError,
}: {
  items: TaskAttachment[];
  bucket: TaskBucket;
  submittedAt?: string;
  signedUrlStates: Record<string, SignedUrlEntry>;
  onRequestUrl: (bucket: TaskBucket, path: string, force?: boolean) => void;
  onOpenPreview: (queue: PreviewQueueItem[], startIndex: number, startFullscreen?: boolean) => void;
  onToastError?: (msg: string) => void;
}) {
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  if (items.length === 0) return null;

  const queue: PreviewQueueItem[] = items.map((att) => ({
    att,
    bucket: getAttachmentBucket(att, bucket),
    submittedAt,
  }));

  const images = queue
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => detectTaskFileKind(item.att) === 'image');
  const nonImages = queue
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => detectTaskFileKind(item.att) !== 'image');

  const handleDownload = async (item: PreviewQueueItem, key: string) => {
    const entry = key ? signedUrlStates[key] : undefined;
    if (!item.att.path) {
      onToastError?.('ไม่พบตำแหน่งจัดเก็บของไฟล์นี้');
      return;
    }
    if (!entry?.url || isUrlExpired(entry)) {
      onRequestUrl(item.bucket, item.att.path, true);
      onToastError?.('กำลังสร้างลิงก์ใหม่ กรุณารอสักครู่แล้วกดดาวน์โหลดอีกครั้ง');
      return;
    }
    setDownloadingKey(key);
    try {
      await downloadTaskFile(entry.url, item.att.name, onToastError);
    } finally {
      setDownloadingKey((curr) => (curr === key ? null : curr));
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Image Grid */}
      {images.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {images.map(({ item, idx }) => {
            const { att, bucket: effBucket } = item;
            const key = makeSignedUrlKey(effBucket, att.path);
            const entry = key ? signedUrlStates[key] : undefined;
            const meta = getTaskFileMeta(att.name || att.path, att.mime);
            const isLoading = entry?.status === 'loading';
            const isError = entry?.status === 'error';
            const url = entry?.status === 'ready' && entry.url ? entry.url : '';
            const sizeLabel = formatTaskFileSize(att.size);
            const isDownloading = downloadingKey === key;

            return (
              <div
                key={`${key || att.name}-${idx}`}
                className="rounded-xl border border-[#FBCFE8] bg-white overflow-hidden shadow-xs flex flex-col"
              >
                {url ? (
                  <button
                    type="button"
                    onClick={() => onOpenPreview(queue, idx, false)}
                    className="group relative block w-full h-36 bg-[#FDF2F8] cursor-pointer overflow-hidden"
                    title="เปิดดูรูปภาพ"
                  >
                    <img
                      src={url}
                      alt={att.name}
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      onError={() => {
                        if (att.path && (entry?.retryCount ?? 0) < 1) {
                          onRequestUrl(effBucket, att.path, true);
                        }
                      }}
                    />
                    <span className="absolute top-2 left-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {meta.label}
                    </span>
                    <span className="absolute bottom-2 right-2 rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#172033] opacity-90 group-hover:opacity-100 inline-flex items-center gap-1 shadow-xs">
                      <Eye size={11} /> เปิดดูรูป
                    </span>
                  </button>
                ) : isLoading ? (
                  <div className="w-full h-36 bg-[#FDF2F8]/60 flex flex-col items-center justify-center gap-1.5 px-3 text-center">
                    <Loader2 size={18} className="animate-spin text-[#DB2777]" />
                    <span className="text-[11px] font-medium text-[#9D174D]">กำลังสร้างลิงก์ปลอดภัย...</span>
                  </div>
                ) : isError ? (
                  <div className="w-full h-36 bg-[#FEF2F2] flex flex-col items-center justify-center gap-2 px-3 text-center">
                    <AlertTriangle size={18} className="text-[#DC2626]" />
                    <span className="text-[11px] text-[#991B1B] line-clamp-2 leading-snug">
                      {entry?.error || 'โหลดรูปภาพไม่สำเร็จ'}
                    </span>
                    {att.path && (
                      <button
                        type="button"
                        onClick={() => onRequestUrl(effBucket, att.path!, true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] px-2.5 py-1 text-[10px] font-semibold text-white cursor-pointer"
                      >
                        <RefreshCw size={11} /> โหลดไฟล์ใหม่
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="w-full h-36 bg-[#F8FAFC] flex flex-col items-center justify-center gap-2 px-3 text-center">
                    <ImageIcon size={20} className="text-[#94A3B8]" />
                    {att.path ? (
                      <button
                        type="button"
                        onClick={() => onRequestUrl(effBucket, att.path!, true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] px-2.5 py-1 text-[10px] font-semibold text-white cursor-pointer"
                      >
                        <RefreshCw size={11} /> โหลดรูปภาพ
                      </button>
                    ) : (
                      <span className="text-[10px] text-[#DC2626]">ไม่พบตำแหน่งไฟล์</span>
                    )}
                  </div>
                )}

                <div className="p-2.5 space-y-2 border-t border-[#FCE7F3] flex-1 flex flex-col justify-between">
                  <div>
                    <div
                      className="text-[11px] font-semibold text-[#172033] break-all leading-snug"
                      title={att.name}
                    >
                      {att.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[10px] text-[#64748B]">
                      {sizeLabel && <span className="font-medium tabular-nums">{sizeLabel}</span>}
                      {submittedAt && (
                        <span>
                          ส่ง {formatThaiDate(submittedAt)} {formatThaiTime(submittedAt)} น.
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {url && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenPreview(queue, idx, false)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#FDF2F8] hover:bg-[#FCE7F3] border border-[#FBCFE8] px-2 py-1 text-[10px] font-semibold text-[#BE185D] cursor-pointer"
                        >
                          <Eye size={11} /> เปิดดู
                        </button>
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => handleDownload(item, key)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] px-2 py-1 text-[10px] font-semibold text-[#1D4ED8] cursor-pointer disabled:opacity-60"
                        >
                          {isDownloading ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />}
                          ดาวน์โหลด
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenPreview(queue, idx, true)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#F8FAFC] hover:bg-[#E2E8F0] border border-[#CBD5E1] px-2 py-1 text-[10px] font-semibold text-[#334155] cursor-pointer"
                          title="เปิดเต็มหน้าจอ"
                        >
                          <Maximize2 size={11} />
                        </button>
                      </>
                    )}
                    {isError && att.path && (
                      <button
                        type="button"
                        onClick={() => onRequestUrl(effBucket, att.path!, true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] px-2 py-1 text-[10px] font-semibold text-[#DC2626] cursor-pointer"
                      >
                        <RefreshCw size={11} /> โหลดไฟล์ใหม่
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Non-Image Files (PDF, Word, Excel, PowerPoint, MP4, TXT, ZIP, Other) */}
      {nonImages.length > 0 && (
        <div className="space-y-2">
          {nonImages.map(({ item, idx }) => {
            const { att, bucket: effBucket } = item;
            const key = makeSignedUrlKey(effBucket, att.path);
            const entry = key ? signedUrlStates[key] : undefined;
            const meta = getTaskFileMeta(att.name || att.path, att.mime);
            const IconComp = meta.Icon;
            const isLoading = entry?.status === 'loading';
            const isError = entry?.status === 'error';
            const url = entry?.status === 'ready' && entry.url ? entry.url : '';
            const sizeLabel = formatTaskFileSize(att.size);
            const isDownloading = downloadingKey === key;

            return (
              <div
                key={`${key || att.name}-${idx}`}
                className={`rounded-xl border p-3 bg-white shadow-xs transition ${
                  isError ? 'border-[#FECACA] bg-[#FEF2F2]/40' : 'border-[#E6EAF2] hover:border-[#BFDBFE]'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                  <div
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${meta.bgCls}`}
                  >
                    <IconComp size={20} className={meta.iconCls} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div
                      className="text-xs font-semibold text-[#172033] break-all leading-snug"
                      title={att.name}
                    >
                      {att.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#64748B]">
                      <span className={`rounded px-1.5 py-0.5 font-bold leading-none ${meta.badgeCls}`}>
                        {meta.label}
                      </span>
                      {sizeLabel && <span className="font-medium tabular-nums text-[#334155]">{sizeLabel}</span>}
                      {submittedAt && (
                        <span>
                          · ส่งเมื่อ {formatThaiDate(submittedAt)} {formatThaiTime(submittedAt)} น.
                        </span>
                      )}
                    </div>

                    {isLoading && (
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#2563EB] pt-1">
                        <Loader2 size={13} className="animate-spin" />
                        กำลังสร้างลิงก์เปิดไฟล์อย่างปลอดภัย...
                      </div>
                    )}

                    {isError && (
                      <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-[11px] text-[#991B1B] flex items-start gap-1.5 mt-1">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5 text-[#DC2626]" />
                        <span>{entry?.error || 'ไม่สามารถเปิดไฟล์ได้ กรุณาลองใหม่อีกครั้ง'}</span>
                      </div>
                    )}

                    {!att.path && (
                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] text-[#92400E] mt-1">
                        ไม่พบตำแหน่งจัดเก็บไฟล์ (file_path) ในฐานข้อมูล
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 mt-2.5 pt-2.5 border-t border-[#F1F5F9]">
                  {url ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenPreview(queue, idx, false)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer transition"
                      >
                        <Eye size={13} /> เปิดดูผลงาน
                      </button>
                      <button
                        type="button"
                        disabled={isDownloading}
                        onClick={() => handleDownload(item, key)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-60 px-3 py-1.5 text-[11px] font-semibold text-[#1D4ED8] cursor-pointer transition"
                      >
                        {isDownloading ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Download size={13} />
                        )}
                        ดาวน์โหลดไฟล์
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenPreview(queue, idx, true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#E2E8F0] px-2.5 py-1.5 text-[11px] font-semibold text-[#334155] cursor-pointer transition"
                      >
                        <Maximize2 size={13} /> เปิดเต็มหน้าจอ
                      </button>
                      {att.path && (
                        <button
                          type="button"
                          onClick={() => onRequestUrl(effBucket, att.path!, true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] font-medium text-[#64748B] cursor-pointer transition"
                          title="สร้างลิงก์เปิดไฟล์ใหม่"
                        >
                          <RefreshCw size={12} /> โหลดไฟล์ใหม่
                        </button>
                      )}
                    </>
                  ) : att.path ? (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => onRequestUrl(effBucket, att.path!, true)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer transition disabled:opacity-60 ${
                        isError
                          ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                          : 'border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8]'
                      }`}
                    >
                      {isLoading ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      {isLoading ? 'กำลังโหลด...' : 'โหลดไฟล์ใหม่'}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Private Client-Side Parsers (Word DOCX, Excel XLSX/XLS/CSV, PPTX, TXT, ZIP)
// Zero external services, zero HTML injection (textContent / React JSX only).
// ============================================================================
interface ExcelPreviewData {
  sheets: Array<{ name: string; rows: string[][]; totalRows: number; truncated: boolean }>;
}

interface SlidePreviewData {
  slides: Array<{ index: number; texts: string[] }>;
}

interface ZipPreviewData {
  entries: Array<{ name: string; dir: boolean; size: number }>;
  totalEntries: number;
  truncated: boolean;
}

const MAX_CLIENT_PARSE_BYTES = 12 * 1024 * 1024;
const MAX_ZIP_ENTRIES_PREVIEW = 100;

function extractXmlTextNodes(xmlText: string, paragraphTag: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const paragraphs = Array.from(doc.getElementsByTagNameNS('*', paragraphTag));
  const lines: string[] = [];
  for (const p of paragraphs) {
    const texts = Array.from(p.getElementsByTagNameNS('*', 't'))
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    if (texts) lines.push(texts);
  }
  return lines;
}

export function TaskFilePreviewModal({
  queue,
  startIndex,
  startFullscreen = false,
  signedUrlStates,
  onRequestUrl,
  onClose,
  onToastError,
}: {
  queue: PreviewQueueItem[];
  startIndex: number;
  startFullscreen?: boolean;
  signedUrlStates: Record<string, SignedUrlEntry>;
  onRequestUrl: (bucket: TaskBucket, path: string, force?: boolean) => void;
  onClose: () => void;
  onToastError?: (msg: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(startIndex);
  const [fullscreen, setFullscreen] = useState(startFullscreen);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [downloading, setDownloading] = useState(false);

  // Content parsing state
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [docxLines, setDocxLines] = useState<string[] | null>(null);
  const [excelData, setExcelData] = useState<ExcelPreviewData | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [pptData, setPptData] = useState<SlidePreviewData | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [zipData, setZipData] = useState<ZipPreviewData | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [mediaLoadError, setMediaLoadError] = useState(false);

  useEffect(() => {
    setActiveIndex(Math.min(Math.max(0, startIndex), Math.max(0, queue.length - 1)));
    setFullscreen(startFullscreen);
  }, [startIndex, startFullscreen, queue.length]);

  const current = queue[activeIndex];
  const key = current?.att.path ? makeSignedUrlKey(current.bucket, current.att.path) : '';
  const urlEntry = key ? signedUrlStates[key] : undefined;
  const activeUrl = current?.localUrl || (urlEntry?.status === 'ready' ? urlEntry.url || '' : '');
  const kind = current ? detectTaskFileKind(current.att) : 'other';
  const meta = current ? getTaskFileMeta(current.att.name || current.att.path, current.att.mime) : null;
  const ext = current ? getFileExtension(current.att.name || current.att.path || '') : '';

  // Ensure signed URL exists & is fresh when switching files
  useEffect(() => {
    if (!current || current.localUrl || !current.att.path) return;
    if (!urlEntry || isUrlExpired(urlEntry)) {
      onRequestUrl(current.bucket, current.att.path, true);
    }
  }, [current, urlEntry, onRequestUrl]);

  // Reset viewer zoom/rotation/errors when switching active file
  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setMediaLoadError(false);
    setActiveSheetIdx(0);
    setActiveSlideIdx(0);
    setCopiedText(false);
  }, [activeIndex, activeUrl]);

  // Keyboard navigation (Escape, Left/Right)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (queue.length > 1 && e.key === 'ArrowLeft') {
        setActiveIndex((i) => (i > 0 ? i - 1 : queue.length - 1));
      }
      if (queue.length > 1 && e.key === 'ArrowRight') {
        setActiveIndex((i) => (i < queue.length - 1 ? i + 1 : 0));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, queue.length]);

  // Client-side preview loading for PDF / TXT / DOCX / XLSX / XLS / CSV / PPTX / ZIP
  useEffect(() => {
    let cancelled = false;
    let localPdfUrl: string | null = null;

    setContentError(null);
    setPdfBlobUrl(null);
    setTextContent(null);
    setDocxLines(null);
    setExcelData(null);
    setPptData(null);
    setZipData(null);

    if (!current || !activeUrl) return;
    if (kind === 'image' || kind === 'video' || kind === 'other') return;

    const loadPreview = async () => {
      // Binary legacy .doc / .ppt cannot be parsed reliably without external converters
      if (kind === 'word' && ext === 'doc') return;
      if (kind === 'powerpoint' && ext === 'ppt') return;

      if (current.att.size && current.att.size > MAX_CLIENT_PARSE_BYTES) {
        setContentError('ไฟล์มีขนาดใหญ่เกินกว่าจะแสดงตัวอย่างในเบราว์เซอร์ได้ กรุณากดดาวน์โหลดไฟล์เพื่อเปิดดู');
        return;
      }

      setContentLoading(true);
      try {
        const res = await fetch(activeUrl);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        if (cancelled) return;

        if (kind === 'pdf') {
          const blob = await res.blob();
          const pdfBlob =
            blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
          localPdfUrl = URL.createObjectURL(pdfBlob);
          if (!cancelled) setPdfBlobUrl(localPdfUrl);
          return;
        }

        if (kind === 'text') {
          const text = await res.text();
          if (!cancelled) setTextContent(text.slice(0, 200000));
          return;
        }

        const buf = await res.arrayBuffer();
        if (cancelled) return;

        if (kind === 'excel') {
          const wb = XLSX.read(buf, {
            type: 'array',
            cellFormula: false,
            cellHTML: false,
            cellStyles: false,
          });
          const sheets = wb.SheetNames.slice(0, 10).map((name) => {
            const ws = wb.Sheets[name];
            const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
              header: 1,
              defval: '',
              raw: false,
            });
            const totalRows = rawRows.length;
            const cappedRows = rawRows
              .slice(0, 100)
              .map((row) => (Array.isArray(row) ? row.slice(0, 25).map((cell) => String(cell ?? '')) : []));
            return {
              name,
              rows: cappedRows,
              totalRows,
              truncated: totalRows > 100 || rawRows.some((r) => Array.isArray(r) && r.length > 25),
            };
          });
          if (!cancelled) setExcelData({ sheets });
          return;
        }

        if (kind === 'word' && ext === 'docx') {
          const zip = await JSZip.loadAsync(buf);
          const docFile = zip.file('word/document.xml');
          if (!docFile) throw new Error('ไม่พบเนื้อหาเอกสารในไฟล์ DOCX');
          const xml = await docFile.async('string');
          const lines = extractXmlTextNodes(xml, 'p');
          if (!cancelled) setDocxLines(lines);
          return;
        }

        if (kind === 'powerpoint' && ext === 'pptx') {
          const zip = await JSZip.loadAsync(buf);
          const slideFiles = Object.keys(zip.files)
            .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
            .sort((a, b) => {
              const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
              const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
              return na - nb;
            })
            .slice(0, 50);
          const slides: Array<{ index: number; texts: string[] }> = [];
          for (const path of slideFiles) {
            const f = zip.file(path);
            if (!f) continue;
            const xml = await f.async('string');
            const texts = extractXmlTextNodes(xml, 'p');
            const idxNum = Number(path.match(/slide(\d+)\.xml/i)?.[1] ?? slides.length + 1);
            slides.push({ index: idxNum, texts });
          }
          if (!cancelled) setPptData({ slides });
          return;
        }

        if (kind === 'archive') {
          const zip = await JSZip.loadAsync(buf);
          const names = Object.keys(zip.files);
          const entries = names.slice(0, MAX_ZIP_ENTRIES_PREVIEW).map((name) => {
            const entry = zip.files[name];
            const rawSize = (entry as unknown as { _data?: { uncompressedSize?: number } })?._data
              ?.uncompressedSize;
            return {
              name,
              dir: entry.dir,
              size: Number.isFinite(Number(rawSize)) ? Number(rawSize) : 0,
            };
          });
          if (!cancelled) {
            setZipData({
              entries,
              totalEntries: names.length,
              truncated: names.length > MAX_ZIP_ENTRIES_PREVIEW,
            });
          }
          return;
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        // For PDF fallback, allow iframe to try activeUrl directly instead of failing hard
        if (kind === 'pdf') {
          setContentError(null);
        } else {
          setContentError(`ไม่สามารถแสดงตัวอย่างไฟล์ได้ในเบราว์เซอร์ (${msg}) — กรุณากดดาวน์โหลดไฟล์เพื่อเปิดดู`);
        }
      } finally {
        if (!cancelled) setContentLoading(false);
      }
    };

    loadPreview();

    return () => {
      cancelled = true;
      if (localPdfUrl) URL.revokeObjectURL(localPdfUrl);
    };
  }, [current, activeUrl, kind, ext]);

  const previewFilenameLabel = useMemo(() => current?.att.name || 'ไฟล์แนบ', [current]);

  if (!current || !meta) return null;

  const IconComp = meta.Icon;
  const sizeLabel = formatTaskFileSize(current.att.size);
  const pdfSrc = pdfBlobUrl || activeUrl;

  const handleDownload = async () => {
    if (!activeUrl) {
      if (current.att.path) onRequestUrl(current.bucket, current.att.path, true);
      onToastError?.('กำลังสร้างลิงก์ดาวน์โหลดใหม่ กรุณาลองอีกครั้ง');
      return;
    }
    setDownloading(true);
    try {
      await downloadTaskFile(activeUrl, current.att.name, onToastError);
    } finally {
      setDownloading(false);
    }
  };

  const handleRefreshUrl = () => {
    if (!current.att.path || current.localUrl) return;
    setMediaLoadError(false);
    onRequestUrl(current.bucket, current.att.path, true);
  };

  const renderPreviewBody = () => {
    if (!current.localUrl && urlEntry?.status === 'loading') {
      return (
        <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 text-[#2563EB]">
          <Loader2 size={32} className="animate-spin" />
          <div className="text-sm font-semibold">กำลังสร้างลิงก์ปลอดภัยจากระบบจัดเก็บไฟล์...</div>
        </div>
      );
    }

    if (!current.localUrl && urlEntry?.status === 'error') {
      return (
        <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 p-6 text-center max-w-md mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-center">
            <AlertTriangle size={24} className="text-[#DC2626]" />
          </div>
          <div className="text-sm font-bold text-[#172033]">ไม่สามารถเปิดไฟล์ได้</div>
          <div className="text-xs text-[#991B1B] leading-relaxed">
            {urlEntry.error || 'เกิดข้อผิดพลาดในการเข้าถึงไฟล์'}
          </div>
          {current.att.path && (
            <button
              type="button"
              onClick={handleRefreshUrl}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <RefreshCw size={14} /> โหลดไฟล์ใหม่
            </button>
          )}
        </div>
      );
    }

    if (!activeUrl) {
      return (
        <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 p-6 text-center">
          <AlertTriangle size={24} className="text-[#D97706]" />
          <div className="text-xs text-[#475569]">ยังไม่มีลิงก์สำหรับเปิดไฟล์นี้</div>
          {current.att.path && (
            <button
              type="button"
              onClick={handleRefreshUrl}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <RefreshCw size={14} /> โหลดไฟล์ใหม่
            </button>
          )}
        </div>
      );
    }

    if (kind === 'image') {
      if (mediaLoadError) {
        return (
          <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 p-6 text-center">
            <AlertTriangle size={24} className="text-[#DC2626]" />
            <div className="text-sm font-semibold text-[#172033]">โหลดรูปภาพไม่สำเร็จ หรือลิงก์หมดอายุ</div>
            <div className="flex flex-wrap gap-2">
              {current.att.path && (
                <button
                  type="button"
                  onClick={handleRefreshUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <RefreshCw size={14} /> โหลดไฟล์ใหม่
                </button>
              )}
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2 text-xs font-semibold text-[#1D4ED8] cursor-pointer"
              >
                <Download size={14} /> ดาวน์โหลดไฟล์
              </button>
            </div>
          </div>
        );
      }
      return (
        <div className="w-full h-full flex items-center justify-center overflow-auto bg-[#0F172A]/95 p-4">
          <img
            src={activeUrl}
            alt={previewFilenameLabel}
            className="max-w-full max-h-full object-contain rounded-lg shadow-lg transition-transform duration-150 bg-white"
            style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
            onError={() => {
              if (!current.localUrl && current.att.path && (urlEntry?.retryCount ?? 0) < 1) {
                onRequestUrl(current.bucket, current.att.path, true);
              } else {
                setMediaLoadError(true);
              }
            }}
          />
        </div>
      );
    }

    if (kind === 'video') {
      if (mediaLoadError) {
        return (
          <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 p-6 text-center">
            <AlertTriangle size={24} className="text-[#DC2626]" />
            <div className="text-sm font-semibold text-[#172033]">
              เบราว์เซอร์ไม่สามารถเล่นไฟล์วิดีโอนี้ได้โดยตรง
            </div>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Download size={14} /> ดาวน์โหลดไฟล์วิดีโอ
            </button>
          </div>
        );
      }
      return (
        <div className="w-full h-full flex items-center justify-center bg-black p-4">
          <video
            key={activeUrl}
            src={activeUrl}
            controls
            playsInline
            preload="metadata"
            className="max-w-full max-h-full rounded-lg"
            onError={() => {
              if (!current.localUrl && current.att.path && (urlEntry?.retryCount ?? 0) < 1) {
                onRequestUrl(current.bucket, current.att.path, true);
              } else {
                setMediaLoadError(true);
              }
            }}
          />
        </div>
      );
    }

    if (kind === 'pdf') {
      return (
        <div className="w-full h-full flex flex-col bg-[#E2E8F0] overflow-auto">
          {contentLoading && (
            <div className="flex items-center justify-center gap-2 py-2 bg-[#EFF6FF] text-xs font-medium text-[#1D4ED8] border-b border-[#BFDBFE]">
              <Loader2 size={14} className="animate-spin" /> กำลังเตรียมเอกสาร PDF...
            </div>
          )}
          <div
            className="flex-1 min-h-[420px] flex justify-center overflow-auto"
          >
            <iframe
              key={pdfSrc}
              src={`${pdfSrc}#toolbar=1&view=FitH`}
              title={previewFilenameLabel}
              className="bg-white border-0 shadow-md"
              style={{
                width: zoom > 1 ? `${Math.round(zoom * 100)}%` : '100%',
                height: zoom > 1 ? `${Math.round(zoom * 100)}%` : '100%',
                minHeight: '460px',
              }}
            />
          </div>
          <div className="px-3 py-2 bg-white border-t border-[#CBD5E1] text-[11px] text-[#475569] flex flex-wrap items-center justify-between gap-2">
            <span>หากเบราว์เซอร์บนมือถือไม่แสดงหน้า PDF ในกรอบ สามารถกดปุ่มเปิดในแท็บใหม่หรือดาวน์โหลดไฟล์ได้</span>
            <div className="flex items-center gap-2">
              <a
                href={activeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#2563EB] hover:underline"
              >
                <ExternalLink size={12} /> เปิดในแท็บใหม่
              </a>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1 font-semibold text-[#DB2777] hover:underline cursor-pointer"
              >
                <Download size={12} /> ดาวน์โหลด PDF
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (contentLoading) {
      return (
        <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 text-[#2563EB]">
          <Loader2 size={28} className="animate-spin" />
          <div className="text-xs font-semibold">กำลังอ่านเนื้อหาเพื่อแสดงตัวอย่างในเครื่องอย่างปลอดภัย...</div>
        </div>
      );
    }

    if (contentError) {
      return (
        <div className="flex flex-col items-center justify-center h-full min-h-[260px] gap-3 p-6 text-center max-w-md mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center">
            <AlertTriangle size={24} className="text-[#D97706]" />
          </div>
          <div className="text-xs text-[#92400E] leading-relaxed">{contentError}</div>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <Download size={14} /> ดาวน์โหลดไฟล์ ({previewFilenameLabel})
          </button>
        </div>
      );
    }

    if (kind === 'text' && textContent !== null) {
      return (
        <div className="w-full h-full flex flex-col bg-[#F8FAFC] overflow-hidden">
          <div className="px-4 py-2 bg-white border-b border-[#E6EAF2] flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[#334155]">ตัวอย่างไฟล์ข้อความ (TXT)</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(textContent).then(() => setCopiedText(true)).catch(() => {});
              }}
              className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline cursor-pointer"
            >
              <Copy size={12} /> {copiedText ? 'คัดลอกแล้ว' : 'คัดลอกข้อความ'}
            </button>
          </div>
          <pre className="flex-1 overflow-auto p-4 text-xs text-[#172033] whitespace-pre-wrap break-words font-mono leading-relaxed">
            {textContent || '(ไฟล์ข้อความว่างเปล่า)'}
          </pre>
        </div>
      );
    }

    if (kind === 'excel' && excelData) {
      const sheet = excelData.sheets[activeSheetIdx] ?? excelData.sheets[0];
      return (
        <div className="w-full h-full flex flex-col bg-[#F8FAFC] overflow-hidden">
          <div className="px-3 py-2 bg-white border-b border-[#E6EAF2] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {excelData.sheets.map((s, i) => (
                <button
                  key={s.name}
                  type="button"
                  onClick={() => setActiveSheetIdx(i)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                    i === activeSheetIdx
                      ? 'bg-[#059669] text-white'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                  }`}
                >
                  {s.name}
                </button>
              ))}
            </div>
            <span className="text-[10px] text-[#64748B]">
              {sheet?.truncated
                ? `แสดงตัวอย่าง 100 แถวแรก จาก ${sheet.totalRows} แถว — ดาวน์โหลดเพื่อดูทั้งหมด`
                : `ทั้งหมด ${sheet?.totalRows ?? 0} แถว`}
            </span>
          </div>
          <div className="flex-1 overflow-auto p-3">
            {sheet && sheet.rows.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-[#CBD5E1] bg-white">
                <table className="min-w-full text-[11px] border-collapse">
                  <tbody>
                    {sheet.rows.map((row, rIdx) => (
                      <tr key={rIdx} className={rIdx === 0 ? 'bg-[#ECFDF5] font-semibold text-[#065F46]' : 'hover:bg-[#F8FAFC]'}>
                        <td className="px-2 py-1.5 border border-[#E2E8F0] bg-[#F1F5F9] text-[#64748B] font-mono text-[10px] text-center sticky left-0">
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-2.5 py-1.5 border border-[#E2E8F0] whitespace-pre-wrap max-w-[260px]">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center text-xs text-[#64748B] py-10">ไม่พบข้อมูลตารางในชีตนี้</div>
            )}
          </div>
        </div>
      );
    }

    if (kind === 'word' && docxLines) {
      return (
        <div className="w-full h-full flex flex-col bg-[#F1F5F9] overflow-hidden">
          <div className="px-4 py-2 bg-[#EFF6FF] border-b border-[#BFDBFE] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#1E40AF]">
            <span>แสดงข้อความตัวอย่างจากเอกสาร DOCX โดยประมวลผลในเบราว์เซอร์ (ปลอดภัย ไม่ส่งไฟล์ออกนอกระบบ)</span>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
            >
              <Download size={12} /> ดาวน์โหลดเพื่อดูรูปแบบเต็ม
            </button>
          </div>
          <div className="flex-1 overflow-auto p-4 sm:p-6">
            <div className="max-w-3xl mx-auto bg-white rounded-xl border border-[#E2E8F0] shadow-xs p-6 sm:p-8 space-y-3">
              {docxLines.length > 0 ? (
                docxLines.map((line, i) => (
                  <p key={i} className="text-sm text-[#172033] leading-relaxed whitespace-pre-wrap">
                    {line}
                  </p>
                ))
              ) : (
                <p className="text-xs text-[#64748B] text-center py-6">
                  เอกสารนี้ไม่มีข้อความที่อ่านได้โดยตรง (อาจเป็นรูปภาพล้วน) กรุณากดดาวน์โหลดเพื่อเปิดดู
                </p>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (kind === 'powerpoint' && pptData) {
      const slide = pptData.slides[activeSlideIdx] ?? pptData.slides[0];
      return (
        <div className="w-full h-full flex flex-col bg-[#F1F5F9] overflow-hidden">
          <div className="px-4 py-2 bg-[#FFF7ED] border-b border-[#FED7AA] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9A3412]">
            <span>ตัวอย่างข้อความจากสไลด์ PPTX (ประมวลผลในเบราว์เซอร์อย่างปลอดภัย)</span>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 font-semibold text-[#C2410C] hover:underline cursor-pointer"
            >
              <Download size={12} /> ดาวน์โหลดเพื่อดูสไลด์เต็ม
            </button>
          </div>
          <div className="flex-1 overflow-auto p-4 sm:p-6 flex flex-col items-center gap-4">
            {pptData.slides.length > 0 && (
              <>
                <div className="w-full max-w-2xl aspect-video bg-white rounded-xl border border-[#CBD5E1] shadow-sm p-6 sm:p-8 overflow-y-auto space-y-3 flex flex-col justify-center">
                  <div className="text-[11px] font-bold text-[#EA580C]">
                    สไลด์ที่ {slide?.index ?? activeSlideIdx + 1} / {pptData.slides.length}
                  </div>
                  {slide && slide.texts.length > 0 ? (
                    slide.texts.map((t, i) => (
                      <p
                        key={i}
                        className={
                          i === 0
                            ? 'text-lg font-bold text-[#172033] leading-snug'
                            : 'text-sm text-[#334155] leading-relaxed'
                        }
                      >
                        {t}
                      </p>
                    ))
                  ) : (
                    <p className="text-xs text-[#64748B]">สไลด์นี้ไม่มีข้อความ (อาจมีรูปภาพหรือกราฟ) กรุณาดาวน์โหลดไฟล์</p>
                  )}
                </div>
                {pptData.slides.length > 1 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {pptData.slides.map((s, i) => (
                      <button
                        key={s.index}
                        type="button"
                        onClick={() => setActiveSlideIdx(i)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          i === activeSlideIdx
                            ? 'bg-[#EA580C] text-white'
                            : 'bg-white border border-[#CBD5E1] text-[#334155] hover:bg-[#FFF7ED]'
                        }`}
                      >
                        {s.index}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {pptData.slides.length === 0 && (
              <p className="text-xs text-[#64748B] py-10">ไม่พบสไลด์ในไฟล์นี้ กรุณากดดาวน์โหลดเพื่อเปิดดู</p>
            )}
          </div>
        </div>
      );
    }

    if (kind === 'archive' && zipData) {
      return (
        <div className="w-full h-full flex flex-col bg-[#F8FAFC] overflow-hidden">
          <div className="px-4 py-2 bg-[#FFFBEB] border-b border-[#FDE68A] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#92400E]">
            <span>
              รายการไฟล์ภายใน ZIP ({zipData.totalEntries} รายการ
              {zipData.truncated ? ` · แสดง ${MAX_ZIP_ENTRIES_PREVIEW} รายการแรก` : ''})
            </span>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 font-semibold text-[#B45309] hover:underline cursor-pointer"
            >
              <Download size={12} /> ดาวน์โหลดไฟล์ ZIP
            </button>
          </div>
          <div className="flex-1 overflow-auto p-3">
            <div className="rounded-xl border border-[#E2E8F0] bg-white divide-y divide-[#F1F5F9]">
              {zipData.entries.map((entry, idx) => (
                <div key={`${entry.name}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                  <span className="truncate text-[#172033] font-mono text-[11px]">{entry.name}</span>
                  {!entry.dir && entry.size > 0 && (
                    <span className="text-[10px] text-[#64748B] shrink-0 tabular-nums">
                      {formatTaskFileSize(entry.size)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    // Legacy binary (.doc / .ppt) or unsupported formats -> Clean Download Card
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[280px] gap-4 p-6 text-center max-w-md mx-auto">
        <div className={`w-16 h-16 rounded-2xl border flex items-center justify-center ${meta.bgCls}`}>
          <IconComp size={30} className={meta.iconCls} />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-bold text-[#172033] break-all">{previewFilenameLabel}</div>
          <div className="text-xs text-[#64748B]">
            {meta.label}
            {sizeLabel ? ` · ${sizeLabel}` : ''}
          </div>
        </div>
        <div className="text-xs text-[#475569] leading-relaxed bg-[#F8FAFC] border border-[#E6EAF2] rounded-xl p-3">
          ไฟล์รูปแบบ <strong className="text-[#172033]">{meta.label}</strong> ไม่สามารถแสดงตัวอย่างภายในเบราว์เซอร์ได้โดยตรง (ระบบไม่ส่งไฟล์ส่วนตัวของนักศึกษาไปยังบริการแปลงไฟล์ภายนอก) กรุณากดดาวน์โหลดเพื่อเปิดดูด้วยโปรแกรมบนอุปกรณ์ของคุณ
        </div>
        <button
          type="button"
          disabled={downloading}
          onClick={handleDownload}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#DB2777] hover:from-[#1D4ED8] hover:to-[#BE185D] disabled:opacity-60 px-5 py-2.5 text-xs font-semibold text-white cursor-pointer shadow-xs"
        >
          {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          ดาวน์โหลดไฟล์
        </button>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-[1px] flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`relative bg-white flex flex-col overflow-hidden shadow-2xl transition-all ${
          fullscreen
            ? 'w-screen h-screen rounded-none'
            : 'w-full h-full sm:w-[95vw] sm:max-w-5xl sm:h-[88vh] sm:rounded-2xl border border-[#E6EAF2]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-[#E6EAF2] bg-gradient-to-r from-[#EFF6FF] via-white to-[#FDF2F8] flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${meta.bgCls}`}>
              <IconComp size={18} className={meta.iconCls} />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-[#172033] truncate max-w-[200px] sm:max-w-md" title={previewFilenameLabel}>
                {previewFilenameLabel}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#64748B]">
                <span className={`rounded px-1.5 py-0.5 font-bold leading-none ${meta.badgeCls}`}>
                  {meta.label}
                </span>
                {sizeLabel && <span className="tabular-nums">{sizeLabel}</span>}
                {current.submittedAt && (
                  <span>
                    · {formatThaiDate(current.submittedAt)} {formatThaiTime(current.submittedAt)} น.
                  </span>
                )}
                {queue.length > 1 && (
                  <span className="font-semibold text-[#1D4ED8] tabular-nums">
                    · ไฟล์ {activeIndex + 1}/{queue.length}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(kind === 'image' || kind === 'pdf') && activeUrl && (
              <div className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-[#F1F5F9] text-[#334155] cursor-pointer"
                  title="ย่อ"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="px-1.5 text-[10px] font-mono text-[#334155] tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-[#F1F5F9] text-[#334155] cursor-pointer"
                  title="ขยาย"
                >
                  <ZoomIn size={14} />
                </button>
                {kind === 'image' && (
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="p-1.5 hover:bg-[#F1F5F9] text-[#334155] border-l border-[#E2E8F0] cursor-pointer"
                    title="หมุนภาพ"
                  >
                    <RotateCw size={14} />
                  </button>
                )}
              </div>
            )}

            {!current.localUrl && current.att.path && (
              <button
                type="button"
                onClick={handleRefreshUrl}
                className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#475569] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="โหลดลิงก์ไฟล์ใหม่"
              >
                <RefreshCw size={13} />
                <span className="hidden md:inline">โหลดใหม่</span>
              </button>
            )}

            {activeUrl && (
              <>
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDownload}
                  className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                  <span className="hidden sm:inline">ดาวน์โหลด</span>
                </button>
                {!current.localUrl && (
                  <a
                    href={activeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#334155]"
                    title="เปิดในแท็บใหม่"
                  >
                    <ExternalLink size={14} />
                  </a>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setFullscreen((f) => !f)}
              className="p-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#334155] cursor-pointer"
              title={fullscreen ? 'ออกจากเต็มหน้าจอ' : 'เปิดเต็มหน้าจอ'}
            >
              {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] cursor-pointer"
              title="ปิดหน้าต่าง"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="relative flex-1 min-h-0 overflow-hidden bg-[#F8FAFC]">
          {renderPreviewBody()}

          {queue.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setActiveIndex((i) => (i > 0 ? i - 1 : queue.length - 1))}
                className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white border border-[#CBD5E1] shadow-md flex items-center justify-center text-[#172033] cursor-pointer"
                title="ไฟล์ก่อนหน้า"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex((i) => (i < queue.length - 1 ? i + 1 : 0))}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white border border-[#CBD5E1] shadow-md flex items-center justify-center text-[#172033] cursor-pointer"
                title="ไฟล์ถัดไป"
              >
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </div>

        {/* Bottom File Strip (when multiple files) */}
        {queue.length > 1 && (
          <div className="shrink-0 px-3 py-2 border-t border-[#E6EAF2] bg-white flex items-center gap-2 overflow-x-auto">
            {queue.map((item, idx) => {
              const itemMeta = getTaskFileMeta(item.att.name || item.att.path, item.att.mime);
              const ItemIcon = itemMeta.Icon;
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={`${item.att.path || item.att.name}-${idx}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  className={`shrink-0 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer transition max-w-[200px] ${
                    isSelected
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                      : 'border-[#E6EAF2] bg-[#F8FAFC] text-[#475569] hover:border-[#BFDBFE]'
                  }`}
                >
                  <ItemIcon size={13} className={itemMeta.iconCls} />
                  <span className="truncate">{item.att.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

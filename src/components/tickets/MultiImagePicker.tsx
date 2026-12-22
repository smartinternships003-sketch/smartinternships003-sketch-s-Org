import React, { useEffect, useMemo, useRef } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import {
  TICKET_MAX_IMAGES_PER_SEND,
  formatFileSize,
  validateTicketImageFiles,
} from '../../lib/tickets';

export function MultiImagePicker({
  files,
  onChange,
  onError,
  disabled = false,
  compact = false,
  uploadStatus,
  maxFiles = TICKET_MAX_IMAGES_PER_SEND,
  label = 'แนบรูปภาพหลักฐาน (ไม่บังคับ)',
}: {
  files: File[];
  onChange: (files: File[]) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  compact?: boolean;
  uploadStatus?: string | null;
  maxFiles?: number;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const previews = useMemo(
    () => files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [files]
  );

  useEffect(() => {
    return () => {
      previews.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, [previews]);

  const handleSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;

    const check = validateTicketImageFiles(files.length, picked, maxFiles);
    if (!check.valid) {
      onError?.(check.error || 'ไฟล์รูปภาพไม่ถูกต้อง');
      return;
    }
    onChange([...files, ...picked]);
  };

  const removeAt = (idx: number) => {
    onChange(files.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-2.5">
      {!compact && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#172033]">{label}</span>
          <span className="text-[11px] text-[#7A869A] tabular-nums">
            {files.length}/{maxFiles} รูป · JPG, PNG, WEBP ไม่เกิน 10 MB/รูป
          </span>
        </div>
      )}

      {previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((p, idx) => (
            <div
              key={`${p.file.name}-${p.file.size}-${idx}`}
              className="relative group w-20 h-20 rounded-lg overflow-hidden border border-[#E6EAF2] bg-[#F8FAFC]"
              title={`${p.file.name} (${formatFileSize(p.file.size)})`}
            >
              <img
                src={p.url}
                alt={p.file.name}
                className="w-full h-full object-cover"
              />
              {!disabled && (
                <button
                  type="button"
                  onClick={() => removeAt(idx)}
                  className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/65 hover:bg-[#DC2626] text-white flex items-center justify-center cursor-pointer transition-colors"
                  aria-label={`ลบรูป ${p.file.name}`}
                >
                  <X size={12} />
                </button>
              )}
              <span className="absolute bottom-0 inset-x-0 px-1 py-0.5 bg-black/55 text-[9px] text-white truncate">
                {formatFileSize(p.file.size)}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || files.length >= maxFiles}
          onClick={() => inputRef.current?.click()}
          className={`inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#CBD5E1] hover:border-[#2563EB] hover:bg-[#EFF6FF]/60 text-[#334155] hover:text-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer ${
            compact ? 'px-2.5 py-2 text-xs font-medium' : 'px-3.5 py-2.5 text-xs font-semibold'
          }`}
        >
          <ImagePlus size={15} />
          <span>{compact ? `แนบรูป (${files.length}/${maxFiles})` : 'เลือกรูปภาพจากอุปกรณ์'}</span>
        </button>

        {uploadStatus && (
          <span className="inline-flex items-center gap-1.5 text-xs text-[#2563EB]">
            <Loader2 size={13} className="animate-spin" />
            {uploadStatus}
          </span>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        disabled={disabled}
        className="hidden"
        onChange={handleSelect}
      />
    </div>
  );
}

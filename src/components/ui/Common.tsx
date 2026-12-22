import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  AlertCircle,
  Info,
  AlertTriangle,
  X,
  Eraser,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

export function VerifiedBadge({
  verified,
  size = 16,
  title = 'ยืนยันตัวตนโดยวิทยาลัยแล้ว',
}: {
  verified?: boolean;
  size?: number;
  title?: string;
}) {
  if (!verified) return null;
  return (
    <span title={title} className="inline-flex items-center shrink-0 align-middle">
      <BadgeCheck
        size={size}
        className="text-[#2563EB] fill-[#DBEAFE]"
        aria-label={title}
      />
    </span>
  );
}

export function UserAvatar({
  src,
  name,
  size = 'md',
}: {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const [failed, setFailed] = useState(false);
  const sizeClass =
    size === 'sm'
      ? 'w-8 h-8 text-xs'
      : size === 'lg'
      ? 'w-12 h-12 text-base'
      : size === 'xl'
      ? 'w-16 h-16 text-lg'
      : 'w-10 h-10 text-sm';

  const initials = name
    .replace(/^(น\.ส\.|นาย|นาง|อาจารย์|คุณ|ดร\.)\s*/g, '')
    .trim()
    .slice(0, 2);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover object-top shrink-0 border border-[#E6EAF2] bg-[#EFF6FF]`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full shrink-0 flex items-center justify-center font-semibold text-[#1D4ED8] bg-gradient-to-br from-[#DBEAFE] to-[#FCE7F3] border border-[#E6EAF2]`}
      aria-label={name}
    >
      {initials || 'IC'}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  showBack = true,
  backTo,
  actions,
}: {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  backTo?: string;
  actions?: React.ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
      <div className="min-w-0">
        {showBack && (
          <button
            type="button"
            onClick={() => (backTo ? navigate(backTo) : navigate(-1))}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B677D] hover:text-[#2563EB] transition-colors mb-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft size={14} />
            ย้อนกลับ
          </button>
        )}
        <h1 className="text-xl sm:text-2xl font-bold text-[#172033] tracking-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm text-[#5B677D] mt-0.5 leading-relaxed">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidth} bg-white rounded-xl border border-[#E6EAF2] shadow-xl max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E6EAF2]">
          <h3 className="text-base font-semibold text-[#172033]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#5B677D] hover:text-[#172033] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
            aria-label="ปิดหน้าต่าง"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-20 md:bottom-5 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] no-print">
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 size={18} className="text-[#059669] shrink-0" />
          ) : t.type === 'error' ? (
            <AlertCircle size={18} className="text-[#DC2626] shrink-0" />
          ) : t.type === 'warning' ? (
            <AlertTriangle size={18} className="text-[#D97706] shrink-0" />
          ) : (
            <Info size={18} className="text-[#2563EB] shrink-0" />
          );
        return (
          <div
            key={t.id}
            className="flex items-start gap-3 bg-white border border-[#E6EAF2] rounded-xl px-4 py-3 shadow-lg"
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-[#172033]">{t.title}</p>
              {t.description && (
                <p className="text-xs text-[#5B677D] mt-0.5">{t.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-[#94A3B8] hover:text-[#172033] cursor-pointer"
              aria-label="ปิดการแจ้งเตือน"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function SignaturePad({
  label = 'ลงลายมือชื่อดิจิทัล',
  value,
  onChange,
}: {
  label?: string;
  value?: string;
  onChange: (dataUrl: string | undefined) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unsupported
    }
    drawingRef.current = true;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1E3A8A';
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (canvasRef.current) {
      onChange(canvasRef.current.toDataURL('image/png'));
    }
  };

  const clearPad = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    onChange(undefined);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[#172033]">{label}</span>
        <button
          type="button"
          onClick={clearPad}
          className="inline-flex items-center gap-1 text-xs text-[#5B677D] hover:text-[#DC2626] cursor-pointer"
        >
          <Eraser size={13} />
          ล้างลายเซ็น
        </button>
      </div>
      <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] overflow-hidden">
        <canvas
          ref={canvasRef}
          width={480}
          height={140}
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleUp}
          className="w-full h-28 touch-none cursor-crosshair block"
        />
      </div>
      {value && (
        <div className="flex items-center gap-3 p-2.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0]">
          <img
            src={value}
            alt="ลายมือชื่อดิจิทัลที่บันทึกไว้"
            className="h-10 w-auto max-w-[180px] object-contain bg-white rounded border border-[#E6EAF2] px-2"
          />
          <p className="text-xs font-medium text-[#047857]">บันทึกลายมือชื่อไว้แล้ว (วาดใหม่ด้านบนเพื่อเปลี่ยน)</p>
        </div>
      )}
    </div>
  );
}

export function StatusText({
  tone,
  label,
}: {
  tone: 'blue' | 'pink' | 'green' | 'amber' | 'red' | 'gray';
  label: string;
}) {
  const color =
    tone === 'blue'
      ? 'text-[#1D4ED8]'
      : tone === 'pink'
      ? 'text-[#BE185D]'
      : tone === 'green'
      ? 'text-[#047857]'
      : tone === 'amber'
      ? 'text-[#B45309]'
      : tone === 'red'
      ? 'text-[#B91C1C]'
      : 'text-[#5B677D]';
  return <span className={`text-xs font-semibold ${color}`}>{label}</span>;
}

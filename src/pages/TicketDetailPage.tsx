import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  HelpCircle,
  History,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ROLE_SHORT_LABELS } from '../data/constants';
import { supabase } from '../lib/supabase';
import { isValidUuid } from '../lib/uuid';
import {
  TICKET_STATUS_META,
  formatBangkokDateTime,
  formatFileSize,
  getSignedTicketImageUrls,
} from '../lib/tickets';
import { Modal, PageHeader, UserAvatar } from '../components/ui/Common';
import { MultiImagePicker } from '../components/tickets/MultiImagePicker';
import { TicketStatusBadge } from '../components/tickets/TicketStatusBadge';
import { ImageViewerModal, type ViewerImageItem } from '../components/tickets/ImageViewerModal';
import type {
  Ticket,
  TicketAttachment,
  TicketCategory,
  TicketMessage,
  TicketStatus,
  TicketStatusHistory,
  UserRole,
} from '../types';

export function TicketDetailPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const {
    currentUser,
    profiles,
    adminPermissionsList,
    hasAdminPerm,
    getProfileById,
    sendTicketMessage,
    transitionTicketStatus,
    assignTicketAdmin,
    toast,
  } = useApp();

  const isTicketAdmin = hasAdminPerm('manage_tickets');

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [attachments, setAttachments] = useState<TicketAttachment[]>([]);
  const [history, setHistory] = useState<TicketStatusHistory[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reply composer
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [replyUploadStatus, setReplyUploadStatus] = useState<string | null>(null);

  // Lightbox
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerImages, setViewerImages] = useState<ViewerImageItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Admin & Reporter Modals
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [problemSummary, setProblemSummary] = useState('');
  const [solutionDetails, setSolutionDetails] = useState('');
  const [resolutionMessage, setResolutionMessage] = useState('');
  const [resolutionFiles, setResolutionFiles] = useState<File[]>([]);

  const [infoReqOpen, setInfoReqOpen] = useState(false);
  const [infoReqText, setInfoReqText] = useState('');
  const [infoReqFiles, setInfoReqFiles] = useState<File[]>([]);

  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenText, setReopenText] = useState('');
  const [reopenFiles, setReopenFiles] = useState<File[]>([]);

  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [modalUploadStatus, setModalUploadStatus] = useState<string | null>(null);
  const realtimeLiveRef = useRef(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const eligibleTicketAdmins = useMemo(() => {
    const activeDelegateIds = new Set(
      adminPermissionsList
        .filter((ap) => ap.isActive && ap.permissions.includes('manage_tickets'))
        .map((ap) => ap.userId)
    );
    const configuredIds = new Set(adminPermissionsList.map((ap) => ap.userId));
    return profiles.filter((p) => {
      if (p.accountStatus === 'suspended' || !p.emailVerified) return false;
      if (p.isSuperAdmin && p.accountStatus === 'approved') return true;
      if (activeDelegateIds.has(p.id)) return true;
      if (p.role === 'admin' && p.accountStatus === 'approved' && !configuredIds.has(p.id)) return true;
      return false;
    });
  }, [adminPermissionsList, profiles]);

  const loadTicketDetail = useCallback(
    async (silent = false) => {
      if (!ticketId || !isValidUuid(ticketId)) {
        setErrorMsg('รหัสเรื่องร้องเรียนไม่ถูกต้อง');
        setLoading(false);
        return;
      }
      if (!supabase) {
        setErrorMsg('ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase');
        setLoading(false);
        return;
      }

      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const [tRes, mRes, aRes, hRes] = await Promise.all([
          supabase.from('tickets').select('*').eq('id', ticketId).maybeSingle(),
          supabase.from('ticket_messages').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true }),
          supabase.from('ticket_attachments').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true }),
          supabase.from('ticket_status_history').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: false }),
        ]);

        if (tRes.error) {
          setErrorMsg(tRes.error.message);
          return;
        }
        if (!tRes.data) {
          setTicket(null);
          setErrorMsg('ไม่พบเรื่องร้องเรียนนี้ หรือคุณไม่มีสิทธิ์เข้าถึง');
          return;
        }

        const row = tRes.data as Record<string, unknown>;
        setTicket({
          id: String(row.id),
          ticketNumber: String(row.ticket_number ?? ''),
          reporterId: String(row.reporter_id),
          reporterRole: (row.reporter_role as UserRole) ?? 'student',
          subject: String(row.subject ?? ''),
          category: (row.category as TicketCategory) ?? 'อื่น ๆ',
          description: String(row.description ?? ''),
          status: (row.status as TicketStatus) ?? 'pending',
          assignedAdminId: row.assigned_admin_id ? String(row.assigned_admin_id) : undefined,
          problemSummary: row.problem_summary ? String(row.problem_summary) : undefined,
          solutionDetails: row.solution_details ? String(row.solution_details) : undefined,
          resolutionMessage: row.resolution_message ? String(row.resolution_message) : undefined,
          resolvedAt: row.resolved_at ? String(row.resolved_at) : undefined,
          resolvedBy: row.resolved_by ? String(row.resolved_by) : undefined,
          closedAt: row.closed_at ? String(row.closed_at) : undefined,
          closedBy: row.closed_by ? String(row.closed_by) : undefined,
          reopenedAt: row.reopened_at ? String(row.reopened_at) : undefined,
          lastMessageAt: String(row.last_message_at ?? row.updated_at ?? row.created_at),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at ?? row.created_at),
        });

        const mappedAttachments: TicketAttachment[] = (aRes.data ?? []).map((att: Record<string, unknown>) => ({
          id: String(att.id),
          ticketId: String(att.ticket_id),
          messageId: att.message_id ? String(att.message_id) : undefined,
          uploaderId: String(att.uploader_id),
          storagePath: String(att.storage_path),
          fileName: String(att.file_name),
          mimeType: att.mime_type as TicketAttachment['mimeType'],
          fileSizeBytes: Number(att.file_size_bytes),
          createdAt: String(att.created_at),
        }));
        setAttachments(mappedAttachments);

        setMessages(
          (mRes.data ?? []).map((m: Record<string, unknown>) => ({
            id: String(m.id),
            ticketId: String(m.ticket_id),
            senderId: String(m.sender_id),
            senderRoleSnapshot: (m.sender_role_snapshot as UserRole) ?? 'student',
            isAdminMessage: Boolean(m.is_admin_message),
            messageType: (m.message_type as TicketMessage['messageType']) ?? 'reply',
            body: String(m.body ?? ''),
            createdAt: String(m.created_at),
          }))
        );

        setHistory(
          (hRes.data ?? []).map((h: Record<string, unknown>) => ({
            id: String(h.id),
            ticketId: String(h.ticket_id),
            oldStatus: h.old_status ? (h.old_status as TicketStatus) : undefined,
            newStatus: (h.new_status as TicketStatus) ?? 'pending',
            changedBy: h.changed_by ? String(h.changed_by) : undefined,
            assignedAdminId: h.assigned_admin_id ? String(h.assigned_admin_id) : undefined,
            note: h.note ? String(h.note) : undefined,
            createdAt: String(h.created_at),
          }))
        );

        if (mappedAttachments.length > 0) {
          const urls = await getSignedTicketImageUrls(
            mappedAttachments.map((x) => x.storagePath),
            3600
          );
          setSignedUrls((prev) => ({ ...prev, ...urls }));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [ticketId]
  );

  useEffect(() => {
    loadTicketDetail(false);
  }, [loadTicketDetail]);

  // Realtime updates for this specific ticket + fallback polling if channel unavailable
  useEffect(() => {
    const client = supabase;
    if (!client || !ticketId || !isValidUuid(ticketId)) return;

    const channel = client
      .channel(`ticket-detail-${ticketId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tickets', filter: `id=eq.${ticketId}` },
        () => loadTicketDetail(true)
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'ticket_messages', filter: `ticket_id=eq.${ticketId}` },
        () => loadTicketDetail(true)
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'ticket_attachments', filter: `ticket_id=eq.${ticketId}` },
        () => loadTicketDetail(true)
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'ticket_status_history', filter: `ticket_id=eq.${ticketId}` },
        () => loadTicketDetail(true)
      )
      .subscribe((status) => {
        realtimeLiveRef.current = status === 'SUBSCRIBED';
      });

    const fallbackTimer = window.setInterval(() => {
      if (!realtimeLiveRef.current) {
        loadTicketDetail(true);
      }
    }, 15_000);

    return () => {
      realtimeLiveRef.current = false;
      window.clearInterval(fallbackTimer);
      client.removeChannel(channel);
    };
  }, [loadTicketDetail, ticketId]);

  const initialEvidence = useMemo(
    () => attachments.filter((a) => !a.messageId),
    [attachments]
  );

  const attachmentsByMessage = useMemo(() => {
    const map: Record<string, TicketAttachment[]> = {};
    for (const a of attachments) {
      if (!a.messageId) continue;
      if (!map[a.messageId]) map[a.messageId] = [];
      map[a.messageId].push(a);
    }
    return map;
  }, [attachments]);

  const openLightbox = (list: TicketAttachment[], startIdx: number, caption?: string) => {
    const items: ViewerImageItem[] = [];
    let mappedIdx = 0;
    list.forEach((a, i) => {
      const url = signedUrls[a.storagePath];
      if (!url) return;
      if (i === startIdx) mappedIdx = items.length;
      items.push({ url, fileName: a.fileName, caption });
    });
    if (items.length === 0) {
      toast('error', 'ไม่สามารถโหลดรูปภาพได้', 'ลิงก์รูปภาพหมดอายุหรือคุณไม่มีสิทธิ์เข้าถึง');
      return;
    }
    setViewerImages(items);
    setViewerIndex(mappedIdx);
    setViewerOpen(true);
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket || isSending) return;
    if (!replyText.trim() && replyFiles.length === 0) {
      toast('warning', 'กรุณาพิมพ์ข้อความหรือแนบรูปภาพก่อนส่ง');
      return;
    }

    setIsSending(true);
    try {
      const res = await sendTicketMessage({
        ticketId: ticket.id,
        body: replyText,
        files: replyFiles,
        onUploadProgress: (current, total, fileName) => {
          setReplyUploadStatus(`กำลังอัปโหลดรูป ${current}/${total}: ${fileName}`);
        },
      });
      if (res.ok) {
        setReplyText('');
        setReplyFiles([]);
        await loadTicketDetail(true);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
      }
    } finally {
      setIsSending(false);
      setReplyUploadStatus(null);
    }
  };

  const handleQuickTransition = async (newStatus: TicketStatus, note?: string) => {
    if (!ticket || isTransitioning) return;
    setIsTransitioning(true);
    try {
      const res = await transitionTicketStatus({ ticketId: ticket.id, newStatus, note });
      if (res.ok) {
        toast('success', `อัปเดตสถานะเป็น "${TICKET_STATUS_META[newStatus].label}" แล้ว`);
        await loadTicketDetail(true);
      }
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleSubmitResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket || isTransitioning) return;
    if (!problemSummary.trim() || !solutionDetails.trim() || !resolutionMessage.trim()) {
      toast('error', 'กรุณากรอกข้อมูลให้ครบทั้ง 3 ช่อง', 'สรุปปัญหา วิธีแก้ไข และข้อความแจ้งผู้แจ้ง');
      return;
    }

    setIsTransitioning(true);
    try {
      const res = await transitionTicketStatus({
        ticketId: ticket.id,
        newStatus: 'resolved',
        problemSummary,
        solutionDetails,
        resolutionMessage,
        files: resolutionFiles,
        onUploadProgress: (current, total, fileName) => {
          setModalUploadStatus(`กำลังอัปโหลดรูป ${current}/${total}: ${fileName}`);
        },
      });
      if (res.ok) {
        toast('success', 'บันทึกผลการแก้ไขและแจ้งผู้แจ้งแล้ว');
        setResolutionOpen(false);
        setProblemSummary('');
        setSolutionDetails('');
        setResolutionMessage('');
        setResolutionFiles([]);
        await loadTicketDetail(true);
      }
    } finally {
      setIsTransitioning(false);
      setModalUploadStatus(null);
    }
  };

  const handleSubmitInfoRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket || isTransitioning) return;
    if (!infoReqText.trim()) {
      toast('error', 'กรุณาระบุข้อมูลที่ต้องการขอเพิ่มเติมจากผู้แจ้ง');
      return;
    }

    setIsTransitioning(true);
    try {
      const res = await transitionTicketStatus({
        ticketId: ticket.id,
        newStatus: 'waiting_for_user',
        note: infoReqText,
        files: infoReqFiles,
        onUploadProgress: (current, total, fileName) => {
          setModalUploadStatus(`กำลังอัปโหลดรูป ${current}/${total}: ${fileName}`);
        },
      });
      if (res.ok) {
        toast('success', 'ส่งคำขอข้อมูลเพิ่มเติมไปยังผู้แจ้งแล้ว');
        setInfoReqOpen(false);
        setInfoReqText('');
        setInfoReqFiles([]);
        await loadTicketDetail(true);
      }
    } finally {
      setIsTransitioning(false);
      setModalUploadStatus(null);
    }
  };

  const handleSubmitReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket || isTransitioning) return;
    if (!reopenText.trim()) {
      toast('error', 'กรุณาระบุว่าปัญหาใดที่ยังไม่ได้รับการแก้ไข');
      return;
    }

    setIsTransitioning(true);
    try {
      const res = await transitionTicketStatus({
        ticketId: ticket.id,
        newStatus: 'reopened',
        note: reopenText,
        files: reopenFiles,
        onUploadProgress: (current, total, fileName) => {
          setModalUploadStatus(`กำลังอัปโหลดรูป ${current}/${total}: ${fileName}`);
        },
      });
      if (res.ok) {
        toast('success', 'เปิดเรื่องร้องเรียนอีกครั้งเรียบร้อยแล้ว');
        setReopenOpen(false);
        setReopenText('');
        setReopenFiles([]);
        await loadTicketDetail(true);
      }
    } finally {
      setIsTransitioning(false);
      setModalUploadStatus(null);
    }
  };

  const handleConfirmClose = async () => {
    if (!ticket || isTransitioning) return;
    setIsTransitioning(true);
    try {
      const res = await transitionTicketStatus({
        ticketId: ticket.id,
        newStatus: 'closed',
        note: isTicketAdmin
          ? 'ผู้ดูแลระบบปิดเรื่องร้องเรียนเรียบร้อยแล้ว'
          : 'ผู้แจ้งยืนยันว่าปัญหาได้รับการแก้ไขแล้วและปิดเรื่อง',
      });
      if (res.ok) {
        toast('success', 'ปิดเรื่องร้องเรียนเรียบร้อยแล้ว');
        setConfirmCloseOpen(false);
        await loadTicketDetail(true);
      }
    } finally {
      setIsTransitioning(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title="รายละเอียดเรื่องร้องเรียน" backTo="/tickets" />
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-10 flex items-center justify-center gap-3 text-sm text-[#5B677D]">
          <RefreshCw size={18} className="animate-spin text-[#2563EB]" />
          <span>กำลังโหลดข้อมูลเรื่องร้องเรียน...</span>
        </div>
      </div>
    );
  }

  if (errorMsg || !ticket || !currentUser) {
    return (
      <div className="space-y-6">
        <PageHeader title="ไม่พบเรื่องร้องเรียน" backTo="/tickets" />
        <div className="bg-white rounded-xl border border-[#FECACA] p-6 flex items-start gap-3">
          <AlertCircle size={20} className="text-[#DC2626] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#172033]">ไม่สามารถเปิดดูรายละเอียดเรื่องนี้ได้</p>
            <p className="text-xs text-[#5B677D]">{errorMsg || 'ไม่พบข้อมูลที่ต้องการ'}</p>
          </div>
        </div>
      </div>
    );
  }

  const reporter = getProfileById(ticket.reporterId);
  const assignedAdmin = ticket.assignedAdminId ? getProfileById(ticket.assignedAdminId) : undefined;
  const isReporter = ticket.reporterId === currentUser.id;
  const canReply = isReporter || isTicketAdmin;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${ticket.ticketNumber} · ${ticket.subject}`}
        subtitle={`ประเภท: ${ticket.category} · แจ้งเมื่อ ${formatBangkokDateTime(ticket.createdAt)}`}
        actions={
          <button
            type="button"
            onClick={() => loadTicketDetail(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer"
          >
            <RefreshCw size={14} /> รีเฟรช
          </button>
        }
      />

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left Main Column: Ticket Info, Resolution, Conversation */}
        <div className="lg:col-span-2 space-y-6">
          {/* Description & Initial Evidence */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6EAF2]">
              <div className="flex items-center gap-2.5">
                <UserAvatar
                  src={reporter?.avatarUrl}
                  name={reporter?.fullName || reporter?.email || 'ผู้แจ้ง'}
                  size="sm"
                />
                <div>
                  <p className="text-sm font-semibold text-[#172033]">
                    {reporter?.fullName || reporter?.email || 'ผู้ใช้งาน'}
                  </p>
                  <p className="text-[11px] text-[#7A869A]">
                    บทบาท: {ROLE_SHORT_LABELS[ticket.reporterRole]} · {formatBangkokDateTime(ticket.createdAt)}
                  </p>
                </div>
              </div>
              <TicketStatusBadge status={ticket.status} />
            </div>

            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-[#172033]">รายละเอียดปัญหา</h2>
              <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
                {ticket.description}
              </p>
            </div>

            {initialEvidence.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-[#172033] flex items-center gap-1.5">
                  <ImageIcon size={14} className="text-[#2563EB]" /> รูปภาพหลักฐาน ({initialEvidence.length})
                </p>
                <div className="flex flex-wrap gap-2.5">
                  {initialEvidence.map((att, idx) => {
                    const url = signedUrls[att.storagePath];
                    return (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => openLightbox(initialEvidence, idx, 'รูปภาพหลักฐานตอนส่งเรื่อง')}
                        className="group relative w-24 h-24 rounded-lg overflow-hidden border border-[#E6EAF2] bg-[#F8FAFC] hover:border-[#2563EB] transition-colors cursor-pointer"
                        title={`${att.fileName} (${formatFileSize(att.fileSizeBytes)})`}
                      >
                        {url ? (
                          <img src={url} alt={att.fileName} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-[#94A3B8]">
                            กำลังโหลด...
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Resolution Summary Card */}
          {(ticket.problemSummary || ticket.solutionDetails || ticket.resolutionMessage) && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/70 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#065F46] flex items-center gap-2">
                  <CheckCircle2 size={18} /> ผลการแก้ไขปัญหาจากผู้ดูแลระบบ
                </h2>
                {ticket.resolvedAt && (
                  <span className="text-[11px] text-[#047857]">
                    {formatBangkokDateTime(ticket.resolvedAt)}
                  </span>
                )}
              </div>
              {ticket.problemSummary && (
                <div>
                  <p className="text-[11px] font-semibold text-[#047857]">สรุปปัญหาที่พบ</p>
                  <p className="text-sm text-[#064E3B] whitespace-pre-wrap">{ticket.problemSummary}</p>
                </div>
              )}
              {ticket.solutionDetails && (
                <div>
                  <p className="text-[11px] font-semibold text-[#047857]">วิธีดำเนินการแก้ไข</p>
                  <p className="text-sm text-[#064E3B] whitespace-pre-wrap">{ticket.solutionDetails}</p>
                </div>
              )}
              {ticket.resolutionMessage && (
                <div>
                  <p className="text-[11px] font-semibold text-[#047857]">ข้อความแจ้งผู้แจ้งเรื่อง</p>
                  <p className="text-sm text-[#064E3B] whitespace-pre-wrap">{ticket.resolutionMessage}</p>
                </div>
              )}

              {/* Reporter confirmation controls */}
              {isReporter && (ticket.status === 'resolved' || ticket.status === 'closed') && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#A7F3D0]">
                  {ticket.status === 'resolved' && (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => setConfirmCloseOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={14} /> ยืนยันว่าแก้ไขแล้ว (ปิดเรื่อง)
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => setReopenOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[#B91C1C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={14} /> ปัญหายังไม่หาย (เปิดเรื่องอีกครั้ง)
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Conversation Thread (Isolated from General Chat) */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E6EAF2] flex items-center justify-between gap-2 bg-gradient-to-r from-[#EFF6FF]/60 to-[#FDF2F8]/60">
              <h2 className="text-sm font-semibold text-[#172033]">
                ประวัติการสนทนา ({messages.length})
              </h2>
              <span className="text-[11px] text-[#5B677D]">
                สนทนาเฉพาะเรื่องร้องเรียนนี้เท่านั้น
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4 max-h-[540px] overflow-y-auto">
              {messages.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#7A869A]">
                  ยังไม่มีข้อความตอบกลับในเรื่องนี้ คุณสามารถพิมพ์ข้อความหรือส่งรูปภาพเพิ่มเติมได้ด้านล่าง
                </p>
              ) : (
                messages.map((m) => {
                  const sender = getProfileById(m.senderId);
                  const isMe = m.senderId === currentUser.id;
                  const msgAtts = attachmentsByMessage[m.id] ?? [];
                  const isResolution = m.messageType === 'resolution';
                  const isInfoReq = m.messageType === 'info_request';
                  const isReopen = m.messageType === 'reopen';
                  const isSystem = m.messageType === 'system';

                  if (isSystem) {
                    return (
                      <div key={m.id} className="flex justify-center">
                        <div className="px-3.5 py-1.5 rounded-full bg-[#F1F5F9] text-[11px] text-[#475569] text-center">
                          {m.body} · {formatBangkokDateTime(m.createdAt)}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span className="text-[11px] font-semibold text-[#334155]">
                          {sender?.fullName || sender?.email || 'ผู้ใช้งาน'}
                        </span>
                        {m.isAdminMessage ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#DBEAFE] text-[#1D4ED8] text-[10px] font-semibold">
                            <ShieldCheck size={10} /> ผู้ดูแลระบบ
                          </span>
                        ) : (
                          <span className="text-[10px] text-[#7A869A]">
                            ({ROLE_SHORT_LABELS[m.senderRoleSnapshot]})
                          </span>
                        )}
                        {isResolution && (
                          <span className="px-1.5 py-0.5 rounded bg-[#D1FAE5] text-[#047857] text-[10px] font-semibold">
                            แจ้งผลการแก้ไข
                          </span>
                        )}
                        {isInfoReq && (
                          <span className="px-1.5 py-0.5 rounded bg-[#FCE7F3] text-[#BE185D] text-[10px] font-semibold">
                            ขอข้อมูลเพิ่มเติม
                          </span>
                        )}
                        {isReopen && (
                          <span className="px-1.5 py-0.5 rounded bg-[#FEE2E2] text-[#B91C1C] text-[10px] font-semibold">
                            เปิดเรื่องอีกครั้ง
                          </span>
                        )}
                        <span className="text-[10px] text-[#94A3B8]">
                          · {formatBangkokDateTime(m.createdAt)}
                        </span>
                      </div>

                      <div
                        className={`max-w-[88%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed space-y-2 border ${
                          isResolution
                            ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#064E3B]'
                            : isInfoReq
                            ? 'bg-[#FDF2F8] border-[#FBCFE8] text-[#831843]'
                            : isReopen
                            ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
                            : m.isAdminMessage
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]'
                            : isMe
                            ? 'bg-[#2563EB] border-[#2563EB] text-white'
                            : 'bg-[#F8FAFC] border-[#E6EAF2] text-[#172033]'
                        }`}
                      >
                        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                        {msgAtts.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {msgAtts.map((att, idx) => {
                              const url = signedUrls[att.storagePath];
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() =>
                                    openLightbox(
                                      msgAtts,
                                      idx,
                                      `${sender?.fullName || 'ผู้ใช้'} · ${formatBangkokDateTime(m.createdAt)}`
                                    )
                                  }
                                  className="w-28 h-28 rounded-lg overflow-hidden border border-black/10 bg-white/60 cursor-pointer"
                                  title={att.fileName}
                                >
                                  {url ? (
                                    <img
                                      src={url}
                                      alt={att.fileName}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span className="text-[10px] text-[#64748B] flex items-center justify-center h-full">
                                      กำลังโหลด...
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {canReply && (
              <form onSubmit={handleSendReply} className="p-4 border-t border-[#E6EAF2] bg-[#F8FAFC]/60 space-y-3">
                <textarea
                  rows={2}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  disabled={isSending}
                  placeholder="พิมพ์ข้อความตอบกลับ หรือแนบรูปภาพประกอบ..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <MultiImagePicker
                    files={replyFiles}
                    onChange={setReplyFiles}
                    onError={(msg) => toast('error', 'แนบรูปภาพไม่สำเร็จ', msg)}
                    disabled={isSending}
                    compact
                    uploadStatus={replyUploadStatus}
                  />
                  <button
                    type="submit"
                    disabled={isSending || (!replyText.trim() && replyFiles.length === 0)}
                    className="inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Send size={14} />
                    {isSending ? 'กำลังส่ง...' : 'ส่งข้อความ'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Right Sidebar: Metadata, Admin Controls, Status Timeline */}
        <div className="space-y-5">
          {/* Status & Details Card */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#172033]">ข้อมูลเรื่องร้องเรียน</h2>
            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">เลขที่เรื่อง</dt>
                <dd className="font-mono font-semibold text-[#1D4ED8]">{ticket.ticketNumber}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">สถานะปัจจุบัน</dt>
                <dd><TicketStatusBadge status={ticket.status} /></dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">ประเภทเรื่อง</dt>
                <dd className="font-medium text-[#172033] text-right">{ticket.category}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">ผู้รับผิดชอบ</dt>
                <dd className="font-medium text-[#172033] text-right">
                  {assignedAdmin ? assignedAdmin.fullName : 'ยังไม่ได้มอบหมาย'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">วันที่ส่งเรื่อง</dt>
                <dd className="text-[#334155] text-right">{formatBangkokDateTime(ticket.createdAt)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#7A869A]">อัปเดตล่าสุด</dt>
                <dd className="text-[#334155] text-right">{formatBangkokDateTime(ticket.updatedAt)}</dd>
              </div>
            </dl>
          </div>

          {/* Admin Controls Panel */}
          {isTicketAdmin && (
            <div className="bg-white rounded-xl border border-[#BFDBFE] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#1D4ED8] flex items-center gap-2">
                <ShieldCheck size={16} /> การจัดการสำหรับผู้ดูแลระบบ
              </h2>

              {/* Assign Responsible Admin */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#334155] flex items-center gap-1.5">
                  <UserCheck size={13} /> มอบหมายผู้รับผิดชอบ
                </label>
                <select
                  value={ticket.assignedAdminId ?? ''}
                  disabled={isTransitioning}
                  onChange={async (e) => {
                    const val = e.target.value || null;
                    setIsTransitioning(true);
                    try {
                      await assignTicketAdmin(ticket.id, val);
                      await loadTicketDetail(true);
                    } finally {
                      setIsTransitioning(false);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="">— ยังไม่ได้มอบหมาย —</option>
                  {eligibleTicketAdmins.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName || a.email} {a.isSuperAdmin ? '(Super Admin)' : '(Admin)'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2 pt-1">
                {ticket.status === 'pending' && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => handleQuickTransition('acknowledged', 'ผู้ดูแลระบบรับเรื่องเรียบร้อยแล้ว')}
                    className="w-full py-2 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    รับเรื่องร้องเรียน
                  </button>
                )}

                {['pending', 'acknowledged', 'waiting_for_user', 'reopened'].includes(ticket.status) && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => handleQuickTransition('in_progress', 'เริ่มดำเนินการตรวจสอบและแก้ไข')}
                    className="w-full py-2 px-3 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    กำลังดำเนินการ
                  </button>
                )}

                {ticket.status !== 'closed' && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => setInfoReqOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] text-[#BE185D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <HelpCircle size={14} /> ขอข้อมูลเพิ่มเติมจากผู้แจ้ง
                  </button>
                )}

                {ticket.status !== 'resolved' && ticket.status !== 'closed' && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => {
                      setProblemSummary(ticket.problemSummary ?? '');
                      setSolutionDetails(ticket.solutionDetails ?? '');
                      setResolutionMessage(ticket.resolutionMessage ?? '');
                      setResolutionOpen(true);
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> บันทึกว่าแก้ไขแล้ว
                  </button>
                )}

                {ticket.status !== 'closed' && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => setConfirmCloseOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] text-[#475569] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Lock size={14} /> ปิดเรื่อง
                  </button>
                )}

                {(ticket.status === 'resolved' || ticket.status === 'closed') && (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => setReopenOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={14} /> เปิดเรื่องอีกครั้ง
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Status History Timeline */}
          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#172033] flex items-center gap-2">
              <History size={16} className="text-[#DB2777]" /> ประวัติสถานะ ({history.length})
            </h2>
            <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
              {history.length === 0 ? (
                <p className="text-xs text-[#7A869A]">ยังไม่มีประวัติสถานะ</p>
              ) : (
                history.map((h) => {
                  const actor = h.changedBy ? getProfileById(h.changedBy) : undefined;
                  const meta = TICKET_STATUS_META[h.newStatus] ?? TICKET_STATUS_META.pending;
                  return (
                    <div key={h.id} className="relative pl-4 border-l-2 border-[#E6EAF2] pb-1">
                      <span
                        className={`absolute -left-[5px] top-1.5 w-2 h-2 rounded-full ${meta.dotClass}`}
                      />
                      <p className="text-xs font-semibold text-[#172033]">{meta.label}</p>
                      {h.note && <p className="text-xs text-[#5B677D] mt-0.5">{h.note}</p>}
                      <p className="text-[10px] text-[#94A3B8] mt-0.5 flex items-center gap-1">
                        <Clock size={10} />
                        {formatBangkokDateTime(h.createdAt)} · โดย {actor?.fullName || 'ระบบ'}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Resolution Modal (Required fields when Admin clicks "แก้ไขแล้ว") */}
      <Modal
        open={resolutionOpen}
        title="บันทึกผลการแก้ไขปัญหา"
        onClose={() => !isTransitioning && setResolutionOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSubmitResolution} className="space-y-4">
          <p className="text-xs text-[#5B677D]">
            กรุณาระบุสรุปปัญหา วิธีแก้ไข และข้อความแจ้งผู้แจ้งให้ครบถ้วน ระบบจะบันทึกไว้ในหน้าเรื่องร้องเรียน ส่งข้อความเข้าสู่บทสนทนา และแจ้งเตือนผู้แจ้งโดยอัตโนมัติ
          </p>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              สรุปปัญหาที่พบ <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              required
              rows={2}
              value={problemSummary}
              onChange={(e) => setProblemSummary(e.target.value)}
              placeholder="สรุปสาเหตุหรือปัญหาที่เกิดขึ้น..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              วิธีดำเนินการแก้ไข <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={solutionDetails}
              onChange={(e) => setSolutionDetails(e.target.value)}
              placeholder="อธิบายขั้นตอนหรือวิธีการแก้ไขที่ผู้ดูแลระบบดำเนินการแล้ว..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1">
              ข้อความแจ้งผู้แจ้งเรื่อง <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              required
              rows={2}
              value={resolutionMessage}
              onChange={(e) => setResolutionMessage(e.target.value)}
              placeholder="ข้อความสุภาพแจ้งผลและให้ผู้แจ้งตรวจสอบ..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <MultiImagePicker
            files={resolutionFiles}
            onChange={setResolutionFiles}
            onError={(msg) => toast('error', 'แนบรูปภาพไม่สำเร็จ', msg)}
            disabled={isTransitioning}
            uploadStatus={modalUploadStatus}
            label="แนบรูปภาพหลักฐานการแก้ไข (ไม่บังคับ)"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isTransitioning}
              onClick={() => setResolutionOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isTransitioning}
              className="px-5 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {isTransitioning ? 'กำลังบันทึก...' : 'ยืนยันว่าแก้ไขแล้ว'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Request Info Modal */}
      <Modal
        open={infoReqOpen}
        title="ขอข้อมูลเพิ่มเติมจากผู้แจ้ง"
        onClose={() => !isTransitioning && setInfoReqOpen(false)}
      >
        <form onSubmit={handleSubmitInfoRequest} className="space-y-4">
          <textarea
            required
            rows={4}
            value={infoReqText}
            onChange={(e) => setInfoReqText(e.target.value)}
            placeholder="ระบุข้อมูลหรือรูปภาพที่ต้องการให้ผู้แจ้งส่งเพิ่มเติม..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <MultiImagePicker
            files={infoReqFiles}
            onChange={setInfoReqFiles}
            onError={(msg) => toast('error', 'แนบรูปภาพไม่สำเร็จ', msg)}
            disabled={isTransitioning}
            uploadStatus={modalUploadStatus}
            label="แนบรูปภาพประกอบ (ไม่บังคับ)"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isTransitioning}
              onClick={() => setInfoReqOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isTransitioning}
              className="px-5 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {isTransitioning ? 'กำลังส่ง...' : 'ส่งคำขอข้อมูล'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reopen Modal */}
      <Modal
        open={reopenOpen}
        title="เปิดเรื่องร้องเรียนอีกครั้ง"
        onClose={() => !isTransitioning && setReopenOpen(false)}
      >
        <form onSubmit={handleSubmitReopen} className="space-y-4">
          <p className="text-xs text-[#5B677D]">
            กรุณาระบุว่าปัญหาใดที่ยังไม่ได้รับการแก้ไข หรือรายละเอียดเพิ่มเติมเพื่อให้ผู้ดูแลระบบตรวจสอบต่อ
          </p>
          <textarea
            required
            rows={4}
            value={reopenText}
            onChange={(e) => setReopenText(e.target.value)}
            placeholder="อธิบายปัญหาที่ยังพบอยู่..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
          />
          <MultiImagePicker
            files={reopenFiles}
            onChange={setReopenFiles}
            onError={(msg) => toast('error', 'แนบรูปภาพไม่สำเร็จ', msg)}
            disabled={isTransitioning}
            uploadStatus={modalUploadStatus}
            label="แนบรูปภาพเพิ่มเติม (ไม่บังคับ)"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EAF2]">
            <button
              type="button"
              disabled={isTransitioning}
              onClick={() => setReopenOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isTransitioning}
              className="px-5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {isTransitioning ? 'กำลังดำเนินการ...' : 'ยืนยันเปิดเรื่องอีกครั้ง'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Close Modal */}
      <Modal
        open={confirmCloseOpen}
        title="ยืนยันการปิดเรื่องร้องเรียน"
        onClose={() => !isTransitioning && setConfirmCloseOpen(false)}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#334155]">
            คุณต้องการยืนยันว่าเรื่อง <strong className="font-mono">{ticket.ticketNumber}</strong> ได้รับการแก้ไขเรียบร้อยแล้วและปิดเรื่องใช่หรือไม่?
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={isTransitioning}
              onClick={() => setConfirmCloseOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={isTransitioning}
              onClick={handleConfirmClose}
              className="px-5 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {isTransitioning ? 'กำลังบันทึก...' : 'ยืนยันปิดเรื่อง'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Full-screen Image Lightbox */}
      <ImageViewerModal
        open={viewerOpen}
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerOpen(false)}
      />
    </div>
  );
}

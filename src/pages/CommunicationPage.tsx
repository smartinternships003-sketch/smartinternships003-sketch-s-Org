import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Send, Paperclip, Megaphone, ShieldAlert, CheckCheck, LifeBuoy, ArrowRight } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ROLE_SHORT_LABELS, formatThaiDate, formatThaiTime } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { PageHeader, StatusText, Modal } from '../components/ui/Common';
import type { ConfidentialReport, UserRole } from '../types';

export function CommunicationPage() {
  const navigate = useNavigate();
  const {
    currentUser,
    notifications,
    markAllNotificationsRead,
    markNotificationRead,
    chatRooms,
    chatMessages,
    sendChatMessage,
    announcements,
    createAnnouncement,
    confidentialReports,
    submitConfidentialReport,
    adminRespondReport,
    hasAdminPerm,
    toast,
  } = useApp();

  const [tab, setTab] = useState<'chat' | 'notifications' | 'announcements' | 'confidential'>('chat');
  const [activeRoomId, setActiveRoomId] = useState(chatRooms[0]?.id ?? '');
  const [msgText, setMsgText] = useState('');
  const [attachedFile, setAttachedFile] = useState<{ name: string; type: string } | null>(null);

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPinned, setAnnPinned] = useState(false);

  const [repCat, setRepCat] = useState('สภาพแวดล้อมในการทำงาน');
  const [repSubj, setRepSubj] = useState('');
  const [repDetails, setRepDetails] = useState('');
  const [repAnon, setRepAnon] = useState(true);
  const [activeReport, setActiveReport] = useState<ConfidentialReport | null>(null);
  const [replyStatus, setReplyStatus] = useState<ConfidentialReport['status']>('reviewing');
  const [replyText, setReplyText] = useState('');

  if (!currentUser) return null;

  const canManageReports =
    currentUser.role === 'admin' ||
    Boolean(currentUser.isSuperAdmin) ||
    hasAdminPerm('manage_tickets');

  const roomMessages = chatMessages.filter((m) => m.roomId === activeRoomId);

  const handleAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateUploadFile(f);
    if (err) {
      toast('error', err);
      return;
    }
    setAttachedFile({ name: f.name, type: f.type });
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    sendChatMessage(activeRoomId, msgText, attachedFile?.name, attachedFile?.type);
    setMsgText('');
    setAttachedFile(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="การแจ้งเตือนและสื่อสาร"
        subtitle="รองรับการแจ้งเตือน Realtime ห้องแชต 3 ฝ่าย ประกาศข่าวสาร และช่องทางแจ้งปัญหาหรือร้องเรียนแบบเป็นความลับ"
      />

      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {[
          { key: 'chat', label: 'ห้องแชต 3 ฝ่าย' },
          { key: 'notifications', label: 'การแจ้งเตือน' },
          { key: 'announcements', label: 'ประกาศข่าวสาร' },
          { key: 'confidential', label: 'แจ้งปัญหา (ความลับ)' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key as typeof tab)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
              tab === item.key ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Chat */}
      {tab === 'chat' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden grid md:grid-cols-3 min-h-[480px]">
          <div className="border-b md:border-b-0 md:border-r border-[#E6EAF2] divide-y divide-[#E6EAF2]">
            {chatRooms.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setActiveRoomId(r.id)}
                className={`w-full text-left p-4 transition-colors cursor-pointer ${
                  activeRoomId === r.id ? 'bg-pastel-hero' : 'hover:bg-[#F8FAFC]'
                }`}
              >
                <div className="text-sm font-semibold text-[#172033]">{r.title}</div>
                <p className="text-xs text-[#7A869A] mt-0.5">
                  {r.roomType === 'group' ? 'นักศึกษา · พี่เลี้ยง · ครูนิเทศ' : 'สนทนาส่วนตัว'}
                </p>
              </button>
            ))}
          </div>

          <div className="md:col-span-2 flex flex-col">
            <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
              {roomMessages.map((m) => {
                const isMe = m.senderId === currentUser.id;
                return (
                  <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <span className="text-[11px] text-[#7A869A] mb-1">
                      {m.senderName} ({ROLE_SHORT_LABELS[m.senderRole]}) · {formatThaiTime(m.createdAt)}
                    </span>
                    <div
                      className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        isMe
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#F1F5F9] text-[#172033]'
                      }`}
                    >
                      {m.content && <p>{m.content}</p>}
                      {m.fileName && (
                        <p className={`text-xs mt-1 inline-flex items-center gap-1 ${isMe ? 'text-white/90' : 'text-[#2563EB]'}`}>
                          <Paperclip size={12} /> {m.fileName}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleSend} className="p-3 border-t border-[#E6EAF2] flex items-center gap-2">
              <label className="p-2 rounded-lg text-[#5B677D] hover:bg-[#F1F5F9] cursor-pointer" title="แนบรูปหรือไฟล์ (สูงสุด 5 MB)">
                <Paperclip size={18} />
                <input type="file" className="hidden" onChange={handleAttach} />
              </label>
              <input
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder={attachedFile ? `แนบไฟล์: ${attachedFile.name}` : 'พิมพ์ข้อความ...'}
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send size={15} /> ส่ง
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Notifications */}
      {tab === 'notifications' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E6EAF2] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#172033]">รายการแจ้งเตือนทั้งหมด</h2>
            <button
              type="button"
              onClick={markAllNotificationsRead}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
            >
              <CheckCheck size={14} /> อ่านทั้งหมดแล้ว
            </button>
          </div>
          <div className="divide-y divide-[#E6EAF2]">
            {notifications.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#7A869A]">ยังไม่มีการแจ้งเตือนในขณะนี้</p>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    if (n.linkPath) {
                      navigate(n.linkPath);
                    }
                  }}
                  className={`w-full text-left p-4 cursor-pointer transition-colors hover:bg-[#F8FAFC] ${n.isRead ? 'bg-white' : 'bg-[#EFF6FF]/60'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#172033]">{n.title}</span>
                    <span className="text-[11px] text-[#7A869A]">{formatThaiDate(n.createdAt)}</span>
                  </div>
                  <p className="text-xs text-[#5B677D] mt-0.5">{n.body}</p>
                  {n.linkPath && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] mt-1">
                      เปิดดูรายการ <ArrowRight size={12} />
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Announcements */}
      {tab === 'announcements' && (
        <div className="space-y-4">
          {currentUser.role === 'admin' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createAnnouncement(annTitle, annBody, ['student', 'mentor', 'teacher', 'admin'] as UserRole[], annPinned);
                setAnnTitle('');
                setAnnBody('');
              }}
              className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold text-[#172033] flex items-center gap-2">
                <Megaphone size={16} className="text-[#DB2777]" /> เผยแพร่ประกาศข่าวสารใหม่
              </h2>
              <input required value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="หัวข้อประกาศ" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
              <textarea required rows={2} value={annBody} onChange={(e) => setAnnBody(e.target.value)} placeholder="รายละเอียดประกาศ" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-[#5B677D] cursor-pointer">
                  <input type="checkbox" checked={annPinned} onChange={(e) => setAnnPinned(e.target.checked)} />
                  ปักหมุดด้านบน
                </label>
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">เผยแพร่</button>
              </div>
            </form>
          )}
          <div className="bg-white rounded-xl border border-[#E6EAF2] divide-y divide-[#E6EAF2]">
            {announcements.map((a) => (
              <div key={a.id} className="p-5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#172033]">{a.title}</h3>
                  {a.isPinned && <StatusText tone="pink" label="ปักหมุด" />}
                </div>
                <p className="text-xs text-[#5B677D] leading-relaxed">{a.body}</p>
                <p className="text-[11px] text-[#7A869A] pt-1">{a.authorName} · {formatThaiDate(a.publishedAt)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Confidential Issue / Complaint Reporting */}
      {tab === 'confidential' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] to-[#FDF2F8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <LifeBuoy size={18} className="text-[#2563EB] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-[#172033]">ระบบร้องเรียนและแจ้งปัญหาแบบตอบกลับ 2 ทาง (แนะนำ)</p>
                <p className="text-xs text-[#5B677D]">
                  ส่งรูปภาพหลักฐานได้หลายรูป ติดตามสถานะ สนทนากับผู้ดูแลระบบ และตรวจสอบผลการแก้ไขได้แบบเรียลไทม์
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              เปิดระบบร้องเรียน <ArrowRight size={14} />
            </button>
          </div>
          <div className="grid lg:grid-cols-2 gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitConfidentialReport({ category: repCat, subject: repSubj, details: repDetails, isAnonymous: repAnon });
              setRepSubj('');
              setRepDetails('');
            }}
            className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-[#172033] flex items-center gap-2">
              <ShieldAlert size={18} className="text-[#DB2777]" /> แจ้งปัญหาหรือร้องเรียนแบบเป็นความลับ
            </h2>
            <p className="text-xs text-[#5B677D]">ข้อมูลของคุณถูกคุ้มครองและเข้าถึงได้เฉพาะผู้ดูแลระบบระดับวิทยาลัยเท่านั้น</p>
            <div>
              <label className="block text-xs font-medium mb-1">ประเภทเรื่อง</label>
              <select value={repCat} onChange={(e) => setRepCat(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white">
                <option>สภาพแวดล้อมในการทำงาน</option>
                <option>เวลาทำงานและวันหยุด</option>
                <option>ความปลอดภัยและการล่วงละเมิด</option>
                <option>ปัญหาการใช้งานระบบ</option>
              </select>
            </div>
            <input required value={repSubj} onChange={(e) => setRepSubj(e.target.value)} placeholder="หัวข้อเรื่อง" className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <textarea required rows={4} value={repDetails} onChange={(e) => setRepDetails(e.target.value)} placeholder="รายละเอียดเหตุการณ์หรือข้อเสนอแนะ..." className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]" />
            <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
              <input type="checkbox" checked={repAnon} onChange={(e) => setRepAnon(e.target.checked)} />
              ส่งแบบไม่เปิดเผยตัวตน
            </label>
            <button type="submit" className="w-full py-2.5 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] text-white text-sm font-semibold cursor-pointer">
              ส่งเรื่องร้องเรียนอย่างเป็นความลับ
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#172033]">
              {canManageReports ? 'กล่องรับเรื่องร้องเรียน (เฉพาะแอดมิน)' : 'รายการเรื่องร้องเรียนของคุณ'}
            </h2>
            <div className="divide-y divide-[#E6EAF2]">
              {confidentialReports
                .filter((r) => canManageReports || r.reporterId === currentUser.id)
                .map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setActiveReport(r);
                      setReplyStatus(r.status === 'open' ? 'reviewing' : r.status);
                      setReplyText(r.adminResponse ?? '');
                    }}
                    className="w-full text-left py-3.5 first:pt-0 space-y-1.5 hover:bg-[#F8FAFC] px-2 -mx-2 rounded-lg cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#172033]">{r.subject}</span>
                      <StatusText
                        tone={r.status === 'resolved' ? 'green' : r.status === 'reviewing' ? 'amber' : r.status === 'closed' ? 'gray' : 'pink'}
                        label={r.status === 'resolved' ? 'ดำเนินการแล้ว' : r.status === 'reviewing' ? 'กำลังตรวจสอบ' : r.status === 'closed' ? 'ปิดเรื่อง' : 'เปิดเรื่อง'}
                      />
                    </div>
                    <p className="text-xs text-[#5B677D]">{r.category} · {r.reporterName}</p>
                    <p className="text-xs text-[#334155] line-clamp-2">{r.details}</p>
                    {r.adminResponse && (
                      <p className="text-xs text-[#1D4ED8] bg-[#EFF6FF] p-2 rounded">
                        <strong>ตอบกลับ:</strong> {r.adminResponse}
                      </p>
                    )}
                    <p className="text-[11px] font-semibold text-[#2563EB]">คลิกเพื่ออ่านรายละเอียด{canManageReports ? 'และตอบกลับ' : ''}</p>
                  </button>
                ))}
            </div>
          </div>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(activeReport)}
        title={activeReport ? `รายละเอียดเรื่องร้องเรียน: ${activeReport.subject}` : ''}
        onClose={() => setActiveReport(null)}
        maxWidth="max-w-lg"
      >
        {activeReport && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (canManageReports) {
                await adminRespondReport(activeReport.id, replyStatus, replyText.trim());
              }
              setActiveReport(null);
            }}
            className="space-y-4"
          >
            <div className="text-xs text-[#5B677D] space-y-1">
              <p><strong>ประเภท:</strong> {activeReport.category}</p>
              <p><strong>ผู้แจ้ง:</strong> {activeReport.reporterName}</p>
              <p><strong>วันที่ส่ง:</strong> {formatThaiDate(activeReport.createdAt)}</p>
            </div>
            <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] text-sm text-[#172033] whitespace-pre-wrap">
              {activeReport.details}
            </div>
            {canManageReports ? (
              <>
                <select
                  value={replyStatus}
                  onChange={(e) => setReplyStatus(e.target.value as ConfidentialReport['status'])}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white"
                >
                  <option value="open">เปิดเรื่อง</option>
                  <option value="reviewing">กำลังตรวจสอบ</option>
                  <option value="resolved">แก้ไขแล้ว</option>
                  <option value="closed">ปิดเรื่อง</option>
                </select>
                <textarea
                  rows={3}
                  required
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="พิมพ์ข้อความตอบกลับ..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActiveReport(null)} className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white text-xs font-semibold cursor-pointer">
                    ยกเลิก
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">
                    บันทึกการตอบกลับ
                  </button>
                </div>
              </>
            ) : (
              activeReport.adminResponse && (
                <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] whitespace-pre-wrap">
                  <strong>ตอบกลับจากผู้ดูแลระบบ:</strong> {activeReport.adminResponse}
                </div>
              )
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}

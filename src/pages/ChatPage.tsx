import React, { useEffect, useState } from 'react';
import { Megaphone, MessageSquare, Paperclip, Send, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ROLE_SHORT_LABELS, formatThaiDate, formatThaiTime } from '../data/constants';
import { validateUploadFile } from '../lib/supabase';
import { PageHeader, StatusText } from '../components/ui/Common';
import type { UserRole } from '../types';

export function ChatPage() {
  const {
    currentUser,
    chatRooms,
    chatMessages,
    sendChatMessage,
    announcements,
    createAnnouncement,
    toast,
  } = useApp();

  const [tab, setTab] = useState<'chat' | 'announcements'>('chat');
  const [activeRoomId, setActiveRoomId] = useState(chatRooms[0]?.id ?? '');
  const [msgText, setMsgText] = useState('');
  const [attachedFile, setAttachedFile] = useState<{ name: string; type: string } | null>(null);

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPinned, setAnnPinned] = useState(false);

  useEffect(() => {
    if (!activeRoomId && chatRooms.length > 0) {
      setActiveRoomId(chatRooms[0].id);
    }
  }, [activeRoomId, chatRooms]);

  if (!currentUser) return null;

  const canPublishAnnouncement =
    currentUser.role === 'admin' || Boolean(currentUser.isSuperAdmin);
  const roomMessages = chatMessages.filter((m) => m.roomId === activeRoomId);
  const activeRoom = chatRooms.find((r) => r.id === activeRoomId);

  const handleAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateUploadFile(f);
    if (err) {
      toast('error', err);
      return;
    }
    setAttachedFile({ name: f.name, type: f.type });
    e.target.value = '';
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoomId) return;
    if (!msgText.trim() && !attachedFile) return;
    sendChatMessage(activeRoomId, msgText, attachedFile?.name, attachedFile?.type);
    setMsgText('');
    setAttachedFile(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="แชตและประกาศ"
        subtitle="ห้องสนทนา 3 ฝ่ายระหว่างนักศึกษา พี่เลี้ยง และครูนิเทศ พร้อมประกาศข่าวสารจากวิทยาลัย"
      />

      <div className="flex flex-wrap gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
        {[
          { key: 'chat', label: 'ห้องแชต 3 ฝ่าย' },
          { key: 'announcements', label: 'ประกาศข่าวสาร' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key as 'chat' | 'announcements')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
              tab === item.key ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D] hover:text-[#172033]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 3-Party Chat Rooms */}
      {tab === 'chat' && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden grid md:grid-cols-3 min-h-[480px]">
          <div className="border-b md:border-b-0 md:border-r border-[#E6EAF2] divide-y divide-[#E6EAF2]">
            {chatRooms.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <div className="w-10 h-10 mx-auto rounded-xl bg-gradient-to-br from-[#DBEAFE] to-[#FCE7F3] flex items-center justify-center text-[#1D4ED8]">
                  <MessageSquare size={18} />
                </div>
                <p className="text-xs font-semibold text-[#172033]">ยังไม่มีห้องแชต</p>
                <p className="text-[11px] text-[#7A869A]">
                  ห้องแชต 3 ฝ่ายจะปรากฏอัตโนมัติเมื่อมีการจับคู่นักศึกษา พี่เลี้ยง และครูนิเทศ
                </p>
              </div>
            ) : (
              chatRooms.map((r) => (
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
                    {r.roomType === 'group'
                      ? 'แชตกลุ่ม 3 ฝ่าย: นักศึกษา · พี่เลี้ยง · ครูนิเทศ'
                      : r.roomType === 'student_teacher'
                      ? 'แชตส่วนตัว: ครูนิเทศ · นักศึกษา'
                      : 'แชตส่วนตัว: พี่เลี้ยง · นักศึกษา'}
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="md:col-span-2 flex flex-col">
            {!activeRoom ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                <MessageSquare size={26} className="text-[#94A3B8]" />
                <p className="text-sm font-semibold text-[#172033]">เลือกห้องแชตเพื่อเริ่มสนทนา</p>
                <p className="text-xs text-[#7A869A]">
                  หากต้องการแจ้งปัญหาหรือร้องเรียนกับผู้ดูแลระบบ กรุณาไปที่เมนู “ร้องเรียน / แจ้งปัญหา”
                </p>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-[#E6EAF2] bg-[#F8FAFC]/70">
                  <p className="text-sm font-semibold text-[#172033]">{activeRoom.title}</p>
                  <p className="text-[11px] text-[#7A869A]">
                    {activeRoom.roomType === 'group' ? 'ห้องสนทนา 3 ฝ่าย' : 'ห้องสนทนาส่วนตัว'}
                  </p>
                </div>

                <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
                  {roomMessages.length === 0 ? (
                    <div className="py-14 text-center text-xs text-[#7A869A]">
                      ยังไม่มีข้อความในห้องนี้ เริ่มส่งข้อความทักทายได้เลย
                    </div>
                  ) : (
                    roomMessages.map((m) => {
                      const isMe = m.senderId === currentUser.id;
                      return (
                        <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                          <span className="text-[11px] text-[#7A869A] mb-1">
                            {m.senderName} ({ROLE_SHORT_LABELS[m.senderRole]}) · {formatThaiTime(m.createdAt)}
                          </span>
                          <div
                            className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                              isMe ? 'bg-[#2563EB] text-white' : 'bg-[#F1F5F9] text-[#172033]'
                            }`}
                          >
                            {m.content && <p className="whitespace-pre-wrap">{m.content}</p>}
                            {m.fileName && (
                              <p
                                className={`text-xs mt-1 inline-flex items-center gap-1 ${
                                  isMe ? 'text-white/90' : 'text-[#2563EB]'
                                }`}
                              >
                                <Paperclip size={12} /> {m.fileName}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleSend} className="p-3 border-t border-[#E6EAF2] space-y-2">
                  {attachedFile && (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#EFF6FF] text-xs text-[#1D4ED8]">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Paperclip size={13} /> {attachedFile.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAttachedFile(null)}
                        className="p-0.5 hover:text-[#DC2626] cursor-pointer"
                        aria-label="ลบไฟล์แนบ"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <label
                      className="p-2 rounded-lg text-[#5B677D] hover:bg-[#F1F5F9] cursor-pointer"
                      title="แนบรูปหรือไฟล์ (สูงสุด 5 MB)"
                    >
                      <Paperclip size={18} />
                      <input type="file" className="hidden" onChange={handleAttach} />
                    </label>
                    <input
                      value={msgText}
                      onChange={(e) => setMsgText(e.target.value)}
                      placeholder={attachedFile ? `เพิ่มข้อความประกอบไฟล์...` : 'พิมพ์ข้อความ...'}
                      className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                    />
                    <button
                      type="submit"
                      disabled={!msgText.trim() && !attachedFile}
                      className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send size={15} /> ส่ง
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* Announcements */}
      {tab === 'announcements' && (
        <div className="space-y-4">
          {canPublishAnnouncement && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createAnnouncement(
                  annTitle,
                  annBody,
                  ['student', 'mentor', 'teacher', 'admin'] as UserRole[],
                  annPinned
                );
                setAnnTitle('');
                setAnnBody('');
                setAnnPinned(false);
              }}
              className="bg-white rounded-xl border border-[#E6EAF2] p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold text-[#172033] flex items-center gap-2">
                <Megaphone size={16} className="text-[#DB2777]" /> เผยแพร่ประกาศข่าวสารใหม่
              </h2>
              <input
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="หัวข้อประกาศ"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
              <textarea
                required
                rows={2}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="รายละเอียดประกาศ"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-[#5B677D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annPinned}
                    onChange={(e) => setAnnPinned(e.target.checked)}
                  />
                  ปักหมุดด้านบน
                </label>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                >
                  เผยแพร่
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
            {announcements.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-2">
                <div className="w-10 h-10 mx-auto rounded-xl bg-gradient-to-br from-[#FCE7F3] to-[#DBEAFE] flex items-center justify-center text-[#DB2777]">
                  <Megaphone size={18} />
                </div>
                <p className="text-sm font-semibold text-[#172033]">ยังไม่มีประกาศข่าวสาร</p>
                <p className="text-xs text-[#7A869A]">ประกาศสำคัญจากวิทยาลัยจะแสดงในหน้านี้</p>
              </div>
            ) : (
              <div className="divide-y divide-[#E6EAF2]">
                {announcements.map((a) => (
                  <div key={a.id} className="p-5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#172033]">{a.title}</h3>
                      {a.isPinned && <StatusText tone="pink" label="ปักหมุด" />}
                    </div>
                    <p className="text-xs text-[#5B677D] leading-relaxed whitespace-pre-wrap">{a.body}</p>
                    <p className="text-[11px] text-[#7A869A] pt-1">
                      {a.authorName} · {formatThaiDate(a.publishedAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Clock, AlertTriangle, Check, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  SHIFT_LABELS,
  formatThaiDate,
  formatThaiTime,
  haversineDistanceMeters,
} from '../data/constants';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';

export function AttendancePage() {
  const {
    currentUser,
    attendance,
    corrections,
    getActiveMentorMatch,
    getBranchById,
    getProfileById,
    checkInAttendance,
    checkOutAttendance,
    submitAttendanceCorrection,
    reviewAttendanceCorrection,
    toast,
  } = useApp();

  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [isOffsite, setIsOffsite] = useState(false);
  const [offsiteReason, setOffsiteReason] = useState('');

  const [corrOpen, setCorrOpen] = useState(false);
  const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const [corrDate, setCorrDate] = useState(yesterdayStr);
  const [corrIn, setCorrIn] = useState(`${yesterdayStr}T08:30`);
  const [corrOut, setCorrOut] = useState(`${yesterdayStr}T17:30`);
  const [corrReason, setCorrReason] = useState('');

  if (!currentUser) return null;

  const isStudent = currentUser.role === 'student';
  const mentorMatch = isStudent ? getActiveMentorMatch(currentUser.id) : undefined;
  const branch = mentorMatch ? getBranchById(mentorMatch.companyBranchId) : undefined;
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayRecord = attendance.find((a) => a.studentId === currentUser.id && a.workDate === todayStr);

  const distanceM =
    coords && branch
      ? haversineDistanceMeters(coords.lat, coords.lng, branch.latitude, branch.longitude)
      : undefined;

  const locateGps = () => {
    setLocating(true);
    if (!navigator.geolocation) {
      setLocating(false);
      setCoords(null);
      toast('error', 'อุปกรณ์ไม่รองรับ GPS', 'กรุณาใช้อุปกรณ์ที่รองรับตำแหน่งที่ตั้ง หรือระบุเหตุผลลงเวลานอกพื้นที่');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
        toast('success', 'อ่านพิกัด GPS สำเร็จ');
      },
      () => {
        setLocating(false);
        setCoords(null);
        toast('error', 'ไม่สามารถเข้าถึง GPS จริง', 'กรุณาอนุญาตการเข้าถึงตำแหน่งที่ตั้งในเบราว์เซอร์');
      },
      { timeout: 6000, enableHighAccuracy: true }
    );
  };

  const handleCheckIn = () => {
    if (isOffsite && !offsiteReason.trim()) {
      toast('error', 'กรุณาระบุเหตุผลการลงเวลานอกพื้นที่');
      return;
    }
    if (!isOffsite && !coords) {
      toast('warning', 'ยังไม่ได้อ่านพิกัด GPS', 'กรุณากดอ่านพิกัด GPS ก่อนเช็กอิน หรือเลือกกรณีลงเวลานอกพื้นที่');
      return;
    }
    checkInAttendance({
      lat: coords?.lat,
      lng: coords?.lng,
      distanceM,
      isOffsite,
      offsiteReason: isOffsite ? offsiteReason.trim() : undefined,
    });
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await submitAttendanceCorrection({
      workDate: corrDate,
      requestedCheckIn: corrIn,
      requestedCheckOut: corrOut,
      reason: corrReason,
    });
    if (res.ok) {
      setCorrOpen(false);
      setCorrReason('');
    } else {
      toast('error', res.message);
    }
  };

  const visibleAttendance = isStudent
    ? attendance.filter((a) => a.studentId === currentUser.id)
    : attendance;

  return (
    <div className="space-y-6">
      <PageHeader
        title="ลงเวลาฝึกงาน (GPS Attendance)"
        subtitle="รองรับเวลาปกติ กะทำงาน กะข้ามวัน การหักเวลาพักอัตโนมัติ ลงเวลานอกพื้นที่พร้อมเหตุผล และขอแก้ไขเวลาย้อนหลังไม่เกิน 3 วัน"
        actions={
          isStudent && (
            <button
              type="button"
              disabled={!mentorMatch}
              onClick={() => setCorrOpen(true)}
              className="px-4 py-2 rounded-lg border border-[#E6EAF2] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              ขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วัน)
            </button>
          )
        }
      />

      {/* Warning banner when student has no mentor */}
      {isStudent && !mentorMatch && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-[#D97706] shrink-0 mt-0.5" />
            <p className="text-sm text-[#92400E]">
              <strong>ปิดการลงเวลาชั่วคราว:</strong> คุณยังไม่ได้จับคู่กับพี่เลี้ยงสถานประกอบการ กรุณาดำเนินการจับคู่ก่อนเริ่มลงเวลา
            </p>
          </div>
          <Link to="/matching" className="px-3.5 py-2 rounded-lg bg-[#D97706] text-white text-xs font-semibold whitespace-nowrap">
            ไปหน้าจับคู่พี่เลี้ยง
          </Link>
        </div>
      )}

      {/* Check-in Panel */}
      {isStudent && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 grid lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#172033]">บันทึกเวลาวันนี้ ({formatThaiDate(todayStr)})</h2>
              {mentorMatch && branch && (
                <p className="text-xs text-[#5B677D] mt-1">
                  {branch.companyName} ({branch.branchName}) · {SHIFT_LABELS[mentorMatch.shiftType]}{' '}
                  {mentorMatch.workStartTime}–{mentorMatch.workEndTime} น. · พัก {mentorMatch.breakMinutes} นาที
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={locateGps}
                disabled={locating}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold cursor-pointer"
              >
                <MapPin size={15} />
                {locating ? 'กำลังอ่านพิกัด GPS...' : 'ดึงพิกัด GPS ปัจจุบัน'}
              </button>
              {coords && (
                <span className="text-xs font-mono text-[#5B677D] tabular-nums">
                  {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                  {distanceM !== undefined ? ` (ห่างสาขา ${distanceM} ม.)` : ''}
                </span>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={isOffsite}
                onChange={(e) => setIsOffsite(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              ลงเวลานอกพื้นที่ปฏิบัติงาน (ต้องระบุเหตุผล)
            </label>

            {isOffsite && (
              <textarea
                rows={2}
                value={offsiteReason}
                onChange={(e) => setOffsiteReason(e.target.value)}
                placeholder="เช่น ออกบูธประชาสัมพันธ์ / พบลูกค้านอกสถานที่..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
              />
            )}
          </div>

          <div className="flex flex-col justify-center gap-3 bg-pastel-hero rounded-xl border border-[#E6EAF2] p-5">
            <div className="flex items-center justify-between text-xs text-[#5B677D]">
              <span>เข้างานวันนี้</span>
              <span className="font-mono font-semibold text-[#172033] tabular-nums">
                {formatThaiTime(todayRecord?.checkInAt)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#5B677D]">
              <span>ออกงานวันนี้</span>
              <span className="font-mono font-semibold text-[#172033] tabular-nums">
                {formatThaiTime(todayRecord?.checkOutAt)}
              </span>
            </div>
            <div className="grid sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={!mentorMatch || Boolean(todayRecord?.checkInAt)}
                onClick={handleCheckIn}
                className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                <Clock size={16} /> ลงเวลาเข้างาน
              </button>
              <button
                type="button"
                disabled={!todayRecord?.checkInAt || Boolean(todayRecord?.checkOutAt)}
                onClick={() => todayRecord && checkOutAttendance(todayRecord.id, coords?.lat, coords?.lng)}
                className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                <Clock size={16} /> ลงเวลาออกงาน
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attendance History Table */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EAF2]">
          <h2 className="text-base font-semibold text-[#172033]">ประวัติการลงเวลาฝึกงาน</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F8FAFC] text-xs text-[#5B677D] border-b border-[#E6EAF2]">
              <tr>
                <th className="py-3 px-4 font-semibold">วันที่</th>
                {!isStudent && <th className="py-3 px-4 font-semibold">นักศึกษา</th>}
                <th className="py-3 px-4 font-semibold">ประเภทกะ</th>
                <th className="py-3 px-4 font-semibold">เข้า–ออก</th>
                <th className="py-3 px-4 font-semibold text-right">พัก (นาที)</th>
                <th className="py-3 px-4 font-semibold text-right">ชั่วโมงสุทธิ</th>
                <th className="py-3 px-4 font-semibold">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EAF2]">
              {visibleAttendance.map((a) => (
                <tr key={a.id} className="hover:bg-[#F8FAFC]">
                  <td className="py-3 px-4 font-medium whitespace-nowrap">{formatThaiDate(a.workDate)}</td>
                  {!isStudent && (
                    <td className="py-3 px-4 whitespace-nowrap">{getProfileById(a.studentId)?.fullName}</td>
                  )}
                  <td className="py-3 px-4 whitespace-nowrap text-xs text-[#5B677D]">
                    {SHIFT_LABELS[a.shiftType]}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                    {formatThaiTime(a.checkInAt)} – {formatThaiTime(a.checkOutAt)}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums text-right">{a.breakMinutes}</td>
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums text-right">
                    {a.netHours.toFixed(2)} ชม.
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <StatusText
                      tone={a.status === 'present' ? 'green' : a.status === 'offsite_pending' ? 'amber' : 'blue'}
                      label={
                        a.status === 'present'
                          ? 'ปกติ'
                          : a.status === 'offsite_pending'
                          ? 'นอกพื้นที่ (รอตรวจ)'
                          : 'รอตรวจสอบ'
                      }
                    />
                    {a.offsiteReason && (
                      <p className="text-[11px] text-[#7A869A] max-w-xs truncate">{a.offsiteReason}</p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Retroactive Correction Queue */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
        <h2 className="text-base font-semibold text-[#172033] mb-3">คำขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วัน)</h2>
        <div className="divide-y divide-[#E6EAF2]">
          {corrections.map((c) => (
            <div key={c.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#172033]">
                  {getProfileById(c.studentId)?.fullName} · วันที่ {formatThaiDate(c.workDate)}
                </p>
                <p className="text-xs text-[#5B677D] mt-0.5">
                  เวลาที่ขอ: <span className="font-mono tabular-nums">{c.requestedCheckIn.slice(11, 16)}–{c.requestedCheckOut.slice(11, 16)} น.</span> · เหตุผล: {c.reason}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {c.status === 'submitted' && (currentUser.role === 'mentor' || currentUser.role === 'admin') ? (
                  <>
                    <button
                      type="button"
                      onClick={() => reviewAttendanceCorrection(c.id, 'approved', 'อนุมัติตามเหตุผล')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Check size={13} /> อนุมัติ
                    </button>
                    <button
                      type="button"
                      onClick={() => reviewAttendanceCorrection(c.id, 'rejected', 'หลักฐานไม่เพียงพอ')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#FECACA] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                    >
                      <X size={13} /> ไม่อนุมัติ
                    </button>
                  </>
                ) : (
                  <StatusText
                    tone={c.status === 'approved' ? 'green' : c.status === 'rejected' ? 'red' : 'amber'}
                    label={c.status === 'approved' ? 'อนุมัติแล้ว' : c.status === 'rejected' ? 'ไม่อนุมัติ' : 'รอพี่เลี้ยงอนุมัติ'}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Correction Modal */}
      <Modal open={corrOpen} title="ขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วัน)" onClose={() => setCorrOpen(false)}>
        <form onSubmit={handleCorrectionSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">วันที่ต้องการแก้ไข</label>
            <input
              type="date"
              required
              value={corrDate}
              onChange={(e) => setCorrDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เวลาเข้า</label>
              <input
                type="datetime-local"
                required
                value={corrIn}
                onChange={(e) => setCorrIn(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6EAF2]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1">เวลาออก</label>
              <input
                type="datetime-local"
                required
                value={corrOut}
                onChange={(e) => setCorrOut(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6EAF2]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1">เหตุผลการขอแก้ไข</label>
            <textarea
              required
              rows={3}
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
          >
            ส่งคำขอให้พี่เลี้ยงอนุมัติ
          </button>
        </form>
      </Modal>
    </div>
  );
}

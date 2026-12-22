import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Crosshair,
  ExternalLink,
  Image as ImageIcon,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { STORAGE_BUCKETS, supabase } from '../lib/supabase';
import {
  SHIFT_LABELS,
  formatThaiDate,
  formatThaiTime,
  haversineDistanceMeters,
} from '../data/constants';
import { Modal, PageHeader, StatusText } from '../components/ui/Common';
import { LocationPickerMap } from '../components/maps/LocationPickerMap';
import type { AttendanceRecord } from '../types';

const MAX_ACCEPTABLE_ACCURACY_M = 150;
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function isValidPin(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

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
    reviewOffsiteAttendance,
    submitAttendanceCorrection,
    reviewAttendanceCorrection,
    toast,
  } = useApp();
  const navigate = useNavigate();

  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracyM: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isOffsite, setIsOffsite] = useState(false);
  const [offsiteReason, setOffsiteReason] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submittingCheckIn, setSubmittingCheckIn] = useState(false);
  const [submittingCheckOut, setSubmittingCheckOut] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Live Bangkok clock
  const [nowText, setNowText] = useState(() =>
    new Date().toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      dateStyle: 'medium',
      timeStyle: 'medium',
    })
  );

  // Evidence preview modal (Private bucket signed URL)
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [loadingEvidence, setLoadingEvidence] = useState(false);

  const [corrOpen, setCorrOpen] = useState(false);
  const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const [corrDate, setCorrDate] = useState(yesterdayStr);
  const [corrIn, setCorrIn] = useState(`${yesterdayStr}T08:30`);
  const [corrOut, setCorrOut] = useState(`${yesterdayStr}T17:30`);
  const [corrReason, setCorrReason] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowText(
        new Date().toLocaleString('th-TH', {
          timeZone: 'Asia/Bangkok',
          dateStyle: 'medium',
          timeStyle: 'medium',
        })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!currentUser) return null;

  const isStudent = currentUser.role === 'student';
  const canReviewOffsite = currentUser.role === 'mentor' || currentUser.role === 'admin' || currentUser.isSuperAdmin;
  const mentorMatch = isStudent ? getActiveMentorMatch(currentUser.id) : undefined;
  const branch = mentorMatch ? getBranchById(mentorMatch.companyBranchId) : undefined;
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayRecord = attendance.find((a) => a.studentId === currentUser.id && a.workDate === todayStr);

  const hasCompanyPin = Boolean(branch && isValidPin(branch.latitude, branch.longitude));
  const companyLocationReady = Boolean(hasCompanyPin && branch?.locationVerified);
  const allowedRadiusM = branch?.geofenceRadiusM || 100;

  const distanceM =
    coords && branch && hasCompanyPin
      ? Math.round(haversineDistanceMeters(coords.lat, coords.lng, branch.latitude!, branch.longitude!))
      : undefined;

  const accuracyTooLow = coords ? coords.accuracyM > MAX_ACCEPTABLE_ACCURACY_M : false;
  const isInsideRadius = distanceM !== undefined ? distanceM <= allowedRadiusM : false;

  const locateGps = () => {
    setLocating(true);
    setGpsError(null);
    if (!navigator.geolocation) {
      setLocating(false);
      setCoords(null);
      setGpsError('อุปกรณ์หรือเบราว์เซอร์ไม่รองรับการอ่านพิกัด GPS กรุณาใช้อุปกรณ์ที่รองรับหรือเลือกขอลงเวลานอกพื้นที่');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy),
        };
        setCoords(next);
        setLocating(false);
        if (next.accuracyM > MAX_ACCEPTABLE_ACCURACY_M) {
          toast(
            'warning',
            `ความแม่นยำ GPS ต่ำ (±${next.accuracyM} ม.)`,
            'กรุณาย้ายไปที่โล่งหรือกดดึงพิกัดใหม่อีกครั้ง'
          );
        } else {
          toast('success', `อ่านพิกัด GPS สำเร็จ (±${next.accuracyM} ม.)`);
        }
      },
      (err) => {
        setLocating(false);
        setCoords(null);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('เบราว์เซอร์ไม่ได้รับอนุญาตให้เข้าถึงตำแหน่ง กรุณาเปิดสิทธิ์ Location Permission แล้วกดลองใหม่');
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError('ไม่สามารถระบุตำแหน่ง GPS ได้ กรุณาเปิดบริการตำแหน่งที่ตั้งของอุปกรณ์แล้วลองใหม่');
        } else {
          setGpsError('หมดเวลาในการค้นหาสัญญาณ GPS กรุณาอยู่ในที่โล่งแล้วกดลองใหม่อีกครั้ง');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const handleEvidenceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_EVIDENCE_TYPES.includes(file.type)) {
      toast('error', 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      toast('error', 'ไฟล์รูปภาพต้องมีขนาดไม่เกิน 10 MB');
      e.target.value = '';
      return;
    }
    setProofFile(file);
  };

  const canSubmitNormalCheckIn =
    Boolean(mentorMatch) &&
    !todayRecord?.checkInAt &&
    Boolean(coords) &&
    !accuracyTooLow &&
    companyLocationReady &&
    isInsideRadius;

  const canSubmitOffsiteCheckIn =
    Boolean(mentorMatch) &&
    !todayRecord?.checkInAt &&
    Boolean(offsiteReason.trim());

  const handleCheckIn = async () => {
    if (isOffsite && !offsiteReason.trim()) {
      toast('error', 'กรุณาระบุเหตุผลการลงเวลานอกพื้นที่');
      return;
    }
    if (!isOffsite && !canSubmitNormalCheckIn) {
      toast('warning', 'ยังไม่ผ่านเงื่อนไขการลงเวลาปกติ', 'ตรวจสอบสิทธิ์ GPS, ความแม่นยำ และระยะห่างจากหมุดสถานประกอบการ');
      return;
    }

    setSubmittingCheckIn(true);
    try {
      const res = await checkInAttendance({
        lat: coords?.lat,
        lng: coords?.lng,
        accuracyM: coords?.accuracyM,
        distanceM,
        isOffsite,
        offsiteReason: isOffsite ? offsiteReason.trim() : undefined,
        proofFile: isOffsite ? proofFile : null,
      });
      if (res.ok) {
        setOffsiteReason('');
        setProofFile(null);
        setIsOffsite(false);
      }
    } finally {
      setSubmittingCheckIn(false);
    }
  };

  const handleCheckOut = async () => {
    if (!todayRecord) return;
    setSubmittingCheckOut(true);
    try {
      await checkOutAttendance(todayRecord.id, coords?.lat, coords?.lng, coords?.accuracyM);
    } finally {
      setSubmittingCheckOut(false);
    }
  };

  const handleOpenEvidence = async (record: AttendanceRecord) => {
    if (!record.proofPath || !supabase) return;
    setEvidenceTitle(`หลักฐานลงเวลานอกพื้นที่ (${formatThaiDate(record.workDate)})`);
    setLoadingEvidence(true);
    setEvidenceUrl(null);
    try {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKETS.attendanceEvidence)
        .createSignedUrl(record.proofPath, 300);
      if (error || !data?.signedUrl) {
        toast('error', 'ไม่สามารถเปิดดูรูปหลักฐานได้', error?.message);
        return;
      }
      setEvidenceUrl(data.signedUrl);
    } finally {
      setLoadingEvidence(false);
    }
  };

  const handleReviewOffsite = async (recordId: string, decision: 'approved' | 'rejected') => {
    setReviewingId(recordId);
    try {
      await reviewOffsiteAttendance(
        recordId,
        decision,
        decision === 'approved' ? 'ยืนยันการลงเวลานอกพื้นที่' : 'หลักฐานไม่เพียงพอ / ไม่อนุมัติ'
      );
    } finally {
      setReviewingId(null);
    }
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
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B677D] hover:text-[#1D4ED8] cursor-pointer"
        >
          <ArrowLeft size={14} /> ย้อนกลับ
        </button>
        <PageHeader
          title="ลงเวลาฝึกงาน (GPS Attendance)"
          subtitle="ตรวจสอบพิกัด GPS ระยะห่างจากหมุดสถานประกอบการบนเซิร์ฟเวอร์ รองรับลงเวลานอกพื้นที่พร้อมแนบหลักฐาน"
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
      </div>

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

      {/* Check-in Panel with Dual-Pin Map */}
      {isStudent && (
        <div className="bg-white rounded-xl border border-[#E6EAF2] p-6 grid lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#172033]">บันทึกเวลาวันนี้ ({formatThaiDate(todayStr)})</h2>
                {mentorMatch && branch && (
                  <p className="text-xs text-[#5B677D] mt-1">
                    {branch.companyName} ({branch.branchName}) · {SHIFT_LABELS[mentorMatch.shiftType]}{' '}
                    {mentorMatch.workStartTime}–{mentorMatch.workEndTime} น. · พัก {mentorMatch.breakMinutes} นาที
                  </p>
                )}
              </div>
              <span className="text-[11px] font-mono text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                {nowText}
              </span>
            </div>

            {/* Company Pin Verification Warning */}
            {branch && !hasCompanyPin && (
              <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] flex items-start gap-2">
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <span>
                  สถานประกอบการยังไม่ได้ปักหมุดพิกัดบนแผนที่ จึงยังไม่สามารถลงเวลาปกติได้ (แจ้งพี่เลี้ยงหรือผู้ดูแลปักหมุด หรือเลือกขอลงเวลานอกพื้นที่)
                </span>
              </div>
            )}
            {branch && hasCompanyPin && !branch.locationVerified && (
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1E40AF] flex items-start gap-2">
                <Info size={15} className="shrink-0 mt-0.5" />
                <span>
                  พิกัดสถานประกอบการยังรอผู้ดูแลระบบตรวจสอบยืนยัน จึงยังไม่สามารถลงเวลาปกติได้
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={locateGps}
                disabled={locating}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {locating ? <Loader2 size={15} className="animate-spin" /> : <Crosshair size={15} />}
                {locating ? 'กำลังอ่านพิกัด GPS...' : coords ? 'อัปเดตพิกัด GPS อีกครั้ง' : 'ดึงพิกัด GPS ปัจจุบัน'}
              </button>
              {gpsError && (
                <button
                  type="button"
                  onClick={locateGps}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E6EAF2] text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                >
                  <RefreshCw size={12} /> ลองใหม่
                </button>
              )}
            </div>

            {gpsError && (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]">
                {gpsError}
              </div>
            )}

            {/* Readout Metrics Grid */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                <p className="text-[10px] text-[#7A869A]">พิกัดของคุณ</p>
                <p className="font-mono font-semibold text-[#172033] tabular-nums mt-0.5">
                  {coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'ยังไม่ได้ดึงพิกัด'}
                </p>
              </div>
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                <p className="text-[10px] text-[#7A869A]">ความแม่นยำ GPS</p>
                <p className={`font-mono font-semibold tabular-nums mt-0.5 ${accuracyTooLow ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                  {coords ? `±${coords.accuracyM} ม.` : '—'}
                </p>
              </div>
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                <p className="text-[10px] text-[#7A869A]">ระยะห่างจากสาขา / รัศมี</p>
                <p className={`font-mono font-semibold tabular-nums mt-0.5 ${
                  distanceM === undefined
                    ? 'text-[#5B677D]'
                    : isInsideRadius
                    ? 'text-[#059669]'
                    : 'text-[#DC2626]'
                }`}>
                  {distanceM !== undefined ? `${distanceM} ม. / ${allowedRadiusM} ม.` : `— / ${allowedRadiusM} ม.`}
                </p>
              </div>
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EAF2] p-2.5">
                <p className="text-[10px] text-[#7A869A]">สถานะพื้นที่</p>
                <p className={`font-semibold mt-0.5 ${
                  !companyLocationReady
                    ? 'text-[#B45309]'
                    : !coords
                    ? 'text-[#5B677D]'
                    : accuracyTooLow
                    ? 'text-[#DC2626]'
                    : isInsideRadius
                    ? 'text-[#059669]'
                    : 'text-[#DC2626]'
                }`}>
                  {!companyLocationReady
                    ? 'ยังไม่ยืนยันพิกัดบริษัท'
                    : !coords
                    ? 'รออ่านพิกัด'
                    : accuracyTooLow
                    ? 'สัญญาณไม่แม่นยำพอ'
                    : isInsideRadius
                    ? 'อยู่ในพื้นที่'
                    : 'นอกพื้นที่'}
                </p>
              </div>
            </div>

            {/* Dual-pin Leaflet map */}
            <LocationPickerMap
              mode="dual"
              companyCoords={hasCompanyPin && branch ? { lat: branch.latitude!, lng: branch.longitude! } : null}
              studentCoords={coords ? { lat: coords.lat, lng: coords.lng } : null}
              studentAccuracyM={coords?.accuracyM ?? null}
              radiusM={allowedRadiusM}
              companyLabel={branch?.companyName || 'สถานประกอบการ'}
              studentLabel="ตำแหน่งของคุณ"
              heightClass="h-60"
            />
          </div>

          <div className="flex flex-col justify-between gap-4 bg-pastel-hero rounded-xl border border-[#E6EAF2] p-5">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-white rounded-lg border border-[#E6EAF2] p-3.5">
                <div>
                  <p className="text-[11px] text-[#7A869A]">เข้างานวันนี้</p>
                  <p className="font-mono text-base font-bold text-[#172033] tabular-nums">
                    {formatThaiTime(todayRecord?.checkInAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#7A869A]">ออกงานวันนี้</p>
                  <p className="font-mono text-base font-bold text-[#172033] tabular-nums">
                    {formatThaiTime(todayRecord?.checkOutAt)}
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-[#172033] cursor-pointer bg-white/80 rounded-lg border border-[#E6EAF2] p-3">
                <input
                  type="checkbox"
                  checked={isOffsite}
                  onChange={(e) => setIsOffsite(e.target.checked)}
                  className="rounded border-[#CBD5E1] mt-0.5"
                />
                <span>
                  <strong>ขอลงเวลานอกพื้นที่ปฏิบัติงาน</strong> (ต้องระบุเหตุผลและส่งให้พี่เลี้ยง/ผู้ดูแลอนุมัติ)
                </span>
              </label>

              {isOffsite && (
                <div className="space-y-3 bg-white rounded-lg border border-[#FBCFE8] p-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">
                      เหตุผลการลงเวลานอกพื้นที่ <span className="text-[#DC2626]">*</span>
                    </label>
                    <textarea
                      rows={2}
                      value={offsiteReason}
                      onChange={(e) => setOffsiteReason(e.target.value)}
                      placeholder="เช่น ออกบูธประชาสัมพันธ์ / พบลูกค้านอกสถานที่..."
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E6EAF2] hover:bg-[#F8FAFC] text-xs font-medium text-[#334155] cursor-pointer">
                      <Upload size={13} />
                      {proofFile ? 'เปลี่ยนรูปหลักฐาน' : 'แนบรูปหลักฐาน (ถ้ามี)'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={handleEvidenceChange}
                      />
                    </label>
                    {proofFile && (
                      <div className="inline-flex items-center gap-1.5 text-[11px] text-[#059669]">
                        <span className="truncate max-w-[160px]">{proofFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setProofFile(null)}
                          className="text-[#DC2626] cursor-pointer"
                          aria-label="ลบไฟล์"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-[#7A869A]">
                    รองรับ JPG, PNG, WEBP ไม่เกิน 10 MB (จัดเก็บแบบส่วนตัวใน Private Storage)
                  </p>
                </div>
              )}

              <p className="text-[11px] text-[#5B677D] flex items-start gap-1.5">
                <Info size={13} className="shrink-0 mt-0.5 text-[#2563EB]" />
                <span>
                  ระบบตรวจสอบระยะห่างและเวลาฝั่งเซิร์ฟเวอร์อัตโนมัติ ทั้งนี้พิกัด GPS ผ่านเว็บเบราว์เซอร์ไม่สามารถป้องกันการปลอมแปลงได้ 100% จึงบันทึกค่าความแม่นยำและหลักฐานเพื่อการตรวจสอบย้อนหลัง
                </span>
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={submittingCheckIn || (isOffsite ? !canSubmitOffsiteCheckIn : !canSubmitNormalCheckIn)}
                onClick={handleCheckIn}
                className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                <Clock size={16} />
                {submittingCheckIn
                  ? 'กำลังบันทึก...'
                  : isOffsite
                  ? 'ส่งคำขอลงเวลานอกพื้นที่'
                  : 'ลงเวลาเข้างาน'}
              </button>
              <button
                type="button"
                disabled={submittingCheckOut || !todayRecord?.checkInAt || Boolean(todayRecord?.checkOutAt)}
                onClick={handleCheckOut}
                className="inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:bg-[#CBD5E1] text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                <Clock size={16} />
                {submittingCheckOut ? 'กำลังบันทึก...' : 'ลงเวลาออกงาน'}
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
                <th className="py-3 px-4 font-semibold">กะการทำงาน</th>
                <th className="py-3 px-4 font-semibold">เข้า–ออก</th>
                <th className="py-3 px-4 font-semibold">ระยะห่าง / GPS</th>
                <th className="py-3 px-4 font-semibold text-right">ชั่วโมงสุทธิ</th>
                <th className="py-3 px-4 font-semibold">สถานะ & หลักฐาน</th>
                {canReviewOffsite && <th className="py-3 px-4 font-semibold text-right">ตรวจสอบ</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EAF2]">
              {visibleAttendance.length === 0 ? (
                <tr>
                  <td colSpan={canReviewOffsite ? 8 : 7} className="py-10 text-center text-xs text-[#7A869A]">
                    ยังไม่มีประวัติการลงเวลาฝึกงาน
                  </td>
                </tr>
              ) : (
                visibleAttendance.map((a) => {
                  const needsReview = a.status === 'offsite_pending' || a.approvalStatus === 'pending';
                  return (
                    <tr key={a.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-medium whitespace-nowrap">{formatThaiDate(a.workDate)}</td>
                      {!isStudent && (
                        <td className="py-3 px-4 whitespace-nowrap">
                          {getProfileById(a.studentId)?.fullName}
                        </td>
                      )}
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-[#5B677D]">
                        {SHIFT_LABELS[a.shiftType]}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatThaiTime(a.checkInAt)} – {formatThaiTime(a.checkOutAt)}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#5B677D] whitespace-nowrap font-mono tabular-nums">
                        {a.distanceM !== undefined ? `${a.distanceM} ม.` : '—'}
                        {a.checkInAccuracyM !== undefined ? ` (±${a.checkInAccuracyM} ม.)` : ''}
                        {a.checkInLat && a.checkInLng ? (
                          <a
                            href={`https://www.google.com/maps?q=${a.checkInLat},${a.checkInLng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-1.5 inline-flex items-center text-[#2563EB] hover:underline"
                            title="ดูพิกัดใน Google Maps"
                          >
                            <ExternalLink size={11} />
                          </a>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums text-right">
                        {a.netHours.toFixed(2)} ชม.
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusText
                            tone={
                              a.status === 'present' && a.approvalStatus !== 'rejected'
                                ? 'green'
                                : a.approvalStatus === 'rejected'
                                ? 'red'
                                : needsReview
                                ? 'amber'
                                : 'blue'
                            }
                            label={
                              a.approvalStatus === 'rejected'
                                ? 'ไม่อนุมัติ'
                                : needsReview
                                ? 'นอกพื้นที่ (รอตรวจ)'
                                : a.status === 'present'
                                ? 'ปกติ'
                                : 'ตรวจสอบแล้ว'
                            }
                          />
                          {a.proofPath && (
                            <button
                              type="button"
                              onClick={() => handleOpenEvidence(a)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-semibold cursor-pointer"
                            >
                              <ImageIcon size={11} /> ดูหลักฐาน
                            </button>
                          )}
                        </div>
                        {a.offsiteReason && (
                          <p className="text-[11px] text-[#7A869A] max-w-xs truncate mt-0.5">{a.offsiteReason}</p>
                        )}
                        {a.locationWarning && (
                          <p className="text-[10px] text-[#B45309] mt-0.5">คำเตือน: {a.locationWarning}</p>
                        )}
                      </td>
                      {canReviewOffsite && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {needsReview ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={reviewingId === a.id}
                                onClick={() => handleReviewOffsite(a.id, 'approved')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#059669] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <Check size={12} /> อนุมัติ
                              </button>
                              <button
                                type="button"
                                disabled={reviewingId === a.id}
                                onClick={() => handleReviewOffsite(a.id, 'rejected')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#FECACA] text-[#B91C1C] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <X size={12} /> ไม่อนุมัติ
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#94A3B8]">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Retroactive Correction Queue */}
      <div className="bg-white rounded-xl border border-[#E6EAF2] p-5">
        <h2 className="text-base font-semibold text-[#172033] mb-3">คำขอแก้ไขเวลาย้อนหลัง (ไม่เกิน 3 วัน)</h2>
        {corrections.length === 0 ? (
          <p className="text-xs text-[#7A869A]">ยังไม่มีคำขอแก้ไขเวลาย้อนหลัง</p>
        ) : (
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
                  {c.status === 'submitted' && canReviewOffsite ? (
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
        )}
      </div>

      {/* Offsite Evidence Preview Modal */}
      <Modal
        open={Boolean(evidenceTitle)}
        title={evidenceTitle}
        onClose={() => {
          setEvidenceTitle('');
          setEvidenceUrl(null);
        }}
        maxWidth="max-w-lg"
      >
        {loadingEvidence ? (
          <div className="py-12 flex flex-col items-center gap-2 text-xs text-[#5B677D]">
            <Loader2 size={22} className="animate-spin text-[#2563EB]" />
            <span>กำลังโหลดรูปหลักฐาน...</span>
          </div>
        ) : evidenceUrl ? (
          <div className="space-y-3">
            <img src={evidenceUrl} alt="หลักฐานการลงเวลานอกพื้นที่" className="w-full rounded-lg border border-[#E6EAF2] max-h-[65vh] object-contain bg-[#F8FAFC]" />
            <div className="flex justify-end">
              <a
                href={evidenceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline"
              >
                <MapPin size={12} /> เปิดรูปขนาดเต็มในแท็บใหม่
              </a>
            </div>
          </div>
        ) : (
          <p className="py-8 text-center text-xs text-[#7A869A]">ไม่พบรูปหลักฐาน</p>
        )}
      </Modal>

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

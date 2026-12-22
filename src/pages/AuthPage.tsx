import React, { useState, useEffect } from 'react';
import { GraduationCap, Mail, Lock, User, Phone, ArrowRight, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ASSET_PATHS,
  COLLEGE_NAME_EN,
  COLLEGE_NAME_TH,
  DEPARTMENTS,
  STUDY_LEVELS,
} from '../data/constants';
import { supabase } from '../lib/supabase';
import type { DepartmentName, StudyLevel, UserRole } from '../types';

type Mode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthPage() {
  const {
    login,
    register,
    isSupabaseReady,
    dbSchemaReady,
    dbError,
    hasSuperAdmin,
    isRecoveryMode,
    clearRecoveryMode,
    resendVerificationEmail,
    toast,
  } = useApp();

  const [mode, setMode] = useState<Mode>('login');
  const [showPwd, setShowPwd] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<UserRole>('student');
  const [department, setDepartment] = useState<DepartmentName>(DEPARTMENTS[0]);
  const [studyLevel, setStudyLevel] = useState<StudyLevel>('ปวส.2');
  const [studentCode, setStudentCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isRecoveryMode) {
      setMode('reset');
    }
  }, [isRecoveryMode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!isSupabaseReady) {
      setErrorMsg('ยังไม่ได้ตั้งค่า VITE_SUPABASE_URL และ VITE_SUPABASE_PUBLISHABLE_KEY ในไฟล์ .env');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await login(email, password);
        if (!res.ok) setErrorMsg(res.error ?? 'เข้าสู่ระบบไม่สำเร็จ');
      } else if (mode === 'register') {
        const res = await register({
          email,
          password,
          fullName,
          phone,
          role,
          department: role === 'student' || role === 'teacher' ? department : undefined,
          studyLevel: role === 'student' ? studyLevel : undefined,
          studentCode: role === 'student' ? studentCode : undefined,
        });
        if (!res.ok) {
          setErrorMsg(res.error ?? 'สมัครสมาชิกไม่สำเร็จ');
        } else {
          setPendingVerifyEmail(email.trim());
          setMode('login');
        }
      } else if (mode === 'forgot') {
        const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (error) {
          setErrorMsg(error.message);
        } else {
          toast('success', 'ส่งลิงก์ตั้งรหัสผ่านใหม่ไปยังอีเมลของคุณแล้ว');
          setMode('login');
        }
      } else {
        if (newPassword.length < 8) {
          setErrorMsg('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 8 ตัวอักษร');
          return;
        }
        if (newPassword !== confirmPassword) {
          setErrorMsg('รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน');
          return;
        }
        const { error } = await supabase!.auth.updateUser({ password: newPassword });
        if (error) {
          setErrorMsg(error.message);
        } else {
          toast('success', 'เปลี่ยนรหัสผ่านสำเร็จแล้ว');
          clearRecoveryMode();
          setNewPassword('');
          setConfirmPassword('');
          setMode('login');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 lg:p-8 overflow-hidden bg-[#F8FAFC]">
      <img
        src={ASSET_PATHS.campusBanner}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover scale-105 blur-[3px] opacity-35 pointer-events-none select-none"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-[#EFF6FF]/75 via-[#FFFFFF]/65 to-[#FDF2F8]/80 pointer-events-none"
      />

      <div className="relative z-10 w-full max-w-5xl bg-white/95 backdrop-blur-md rounded-2xl border border-[#E6EAF2] overflow-hidden grid lg:grid-cols-2 items-stretch shadow-lg">
        {/* Visual Hero Panel */}
        <div className="relative hidden lg:flex flex-col justify-between p-8 bg-[#0F172A] text-white min-h-[580px]">
          <img
            src={ASSET_PATHS.campusBanner}
            alt={COLLEGE_NAME_TH}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/88 via-[#0F172A]/20 to-[#0F172A]/30" />

          <div className="relative flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/95 text-[#2563EB] flex items-center justify-center">
              <GraduationCap size={22} />
            </div>
            <div>
              <div className="text-base font-bold leading-tight">Smart Internship</div>
              <div className="text-xs text-white/85">{COLLEGE_NAME_EN}</div>
            </div>
          </div>

          <div className="relative space-y-4">
            <h1 className="text-3xl font-bold leading-snug">
              ระบบบริหารจัดการการฝึกงานอัจฉริยะ
            </h1>
            <p className="text-sm text-white/90 leading-relaxed max-w-md">
              สำหรับนักศึกษา พี่เลี้ยงสถานประกอบการ ครูนิเทศ และผู้ดูแลระบบ
              {COLLEGE_NAME_TH} ครบทั้ง 7 สาขาวิชา ระดับ ปวช.1–3 และ ปวส.1–2
            </p>
            <div className="pt-2 border-t border-white/25 text-xs text-white/85 flex flex-wrap gap-x-4 gap-y-1">
              <span>แยกจับคู่ครู–พี่เลี้ยงอิสระ</span>
              <span>·</span>
              <span>ลงเวลา GPS และกะข้ามวัน</span>
              <span>·</span>
              <span>ออกเอกสาร A4</span>
            </div>
          </div>
        </div>

        {/* Form Panel */}
        <div className="p-6 sm:p-10 flex flex-col justify-center">
          <div className="flex items-center gap-2.5 lg:hidden mb-6">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#38BDF8] to-[#F472B6] flex items-center justify-center text-white">
              <GraduationCap size={20} />
            </div>
            <div>
              <div className="text-sm font-bold text-[#172033]">Smart Internship</div>
              <div className="text-[11px] text-[#5B677D]">{COLLEGE_NAME_TH}</div>
            </div>
          </div>

          {!isSupabaseReady && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2.5 text-xs text-[#92400E]">
              <AlertCircle size={17} className="shrink-0 mt-0.5 text-[#D97706]" />
              <div className="space-y-1">
                <p className="font-semibold">ต้องตั้งค่าฐานข้อมูล Supabase ก่อนใช้งานจริง</p>
                <p>
                  กำหนดค่า <code className="font-mono">VITE_SUPABASE_URL</code> และ{' '}
                  <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> ในไฟล์ <code className="font-mono">.env</code> และรัน SQL Migrations ในโฟลเดอร์ <code className="font-mono">supabase/migrations/</code>
                </p>
              </div>
            </div>
          )}

          {isSupabaseReady && dbSchemaReady === false && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2.5 text-xs text-[#92400E]">
              <AlertCircle size={17} className="shrink-0 mt-0.5 text-[#D97706]" />
              <div className="space-y-1.5">
                <p className="font-semibold">เชื่อมต่อ Supabase แล้ว แต่ยังไม่ได้รัน SQL Migrations</p>
                <p>{dbError || 'กรุณารันไฟล์ต่อไปนี้ใน Supabase SQL Editor ตามลำดับ:'}</p>
                <ol className="list-decimal list-inside font-mono text-[11px] space-y-0.5">
                  <li>supabase/migrations/0001_initial_schema.sql</li>
                  <li>supabase/migrations/0002_rls_and_storage.sql</li>
                  <li>supabase/migrations/0003_triggers_and_realtime.sql</li>
                  <li>supabase/migrations/0004_has_super_admin_rpc.sql</li>
                </ol>
              </div>
            </div>
          )}

          {pendingVerifyEmail && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] space-y-2">
              <p>
                ส่งลิงก์ยืนยันอีเมลไปที่ <strong>{pendingVerifyEmail}</strong> แล้ว กรุณากดยืนยันในอีเมลก่อนเข้าสู่ระบบ
              </p>
              <button
                type="button"
                onClick={() => resendVerificationEmail(pendingVerifyEmail)}
                className="font-semibold underline cursor-pointer"
              >
                ส่งอีเมลยืนยันอีกครั้ง
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'login' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              เข้าสู่ระบบ
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'register' ? 'bg-white text-[#1D4ED8] shadow-xs' : 'text-[#5B677D]'
              }`}
            >
              สมัครสมาชิก
            </button>
          </div>

          <h2 className="text-xl font-bold text-[#172033] mb-1">
            {mode === 'login'
              ? 'เข้าสู่ระบบ'
              : mode === 'register'
              ? 'สมัครสมาชิก'
              : mode === 'forgot'
              ? 'ลืมรหัสผ่าน'
              : 'ตั้งรหัสผ่านใหม่'}
          </h2>
          <p className="text-xs text-[#5B677D] mb-5">
            {mode === 'login'
              ? 'กรอกอีเมลและรหัสผ่านที่ลงทะเบียนไว้'
              : mode === 'register'
              ? hasSuperAdmin === false
                ? 'ยังไม่มีผู้ดูแลระบบ — อีเมลแรกที่สมัครจะได้รับสิทธิ์ผู้ดูแลระบบสูงสุด (Super Admin) อัตโนมัติหลังยืนยันอีเมล'
                : 'อีเมลแรกของระบบเป็นผู้ดูแลระบบ ผู้สมัครถัดไปเลือกได้เฉพาะ นักศึกษา พี่เลี้ยง หรือครูนิเทศ'
              : mode === 'forgot'
              ? 'ระบุอีเมลที่ลงทะเบียนไว้เพื่อรับลิงก์ตั้งรหัสผ่านใหม่'
              : 'กรอกรหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร'}
          </p>

          {errorMsg && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <>
                {hasSuperAdmin !== false && (
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">บทบาทผู้ใช้งาน</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as UserRole)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                    >
                      <option value="student">นักศึกษา (Student)</option>
                      <option value="mentor">พี่เลี้ยงสถานประกอบการ (Mentor)</option>
                      <option value="teacher">ครูนิเทศ (Teacher)</option>
                    </select>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">ชื่อ–นามสกุล</label>
                    <div className="relative">
                      <User size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">เบอร์โทรศัพท์</label>
                    <div className="relative">
                      <Phone size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                      />
                    </div>
                  </div>
                </div>

                {hasSuperAdmin !== false && (role === 'student' || role === 'teacher') && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#172033] mb-1">สาขาวิชา</label>
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value as DepartmentName)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    {role === 'student' && (
                      <div>
                        <label className="block text-xs font-medium text-[#172033] mb-1">ระดับชั้น</label>
                        <select
                          value={studyLevel}
                          onChange={(e) => setStudyLevel(e.target.value as StudyLevel)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] bg-white focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                        >
                          {STUDY_LEVELS.map((l) => (
                            <option key={l} value={l}>{l}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {hasSuperAdmin !== false && role === 'student' && (
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">รหัสนักศึกษา</label>
                    <input
                      value={studentCode}
                      onChange={(e) => setStudentCode(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2] font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                    />
                  </div>
                )}
              </>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">อีเมล</label>
                <div className="relative">
                  <Mail size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                  />
                </div>
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">รหัสผ่าน</label>
                <div className="relative">
                  <Lock size={15} className="absolute left-3 top-2.5 text-[#94A3B8]" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="อย่างน้อย 8 ตัวอักษร"
                    className="w-full pl-9 pr-10 py-2 text-sm rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-2.5 text-[#94A3B8] hover:text-[#172033] cursor-pointer"
                    aria-label="แสดงหรือซ่อนรหัสผ่าน"
                  >
                    {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">รหัสผ่านใหม่</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">ยืนยันรหัสผ่านใหม่</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6EAF2]"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {mode === 'login'
                ? 'เข้าสู่ระบบ'
                : mode === 'register'
                ? 'สมัครสมาชิก'
                : mode === 'forgot'
                ? 'ส่งลิงก์ตั้งรหัสผ่านใหม่'
                : 'บันทึกรหัสผ่านใหม่'}
              <ArrowRight size={16} />
            </button>
          </form>

          {mode === 'login' && (
            <button
              type="button"
              onClick={() => setMode('forgot')}
              className="mt-3 text-xs text-[#2563EB] hover:underline self-start cursor-pointer"
            >
              ลืมรหัสผ่านใช่หรือไม่?
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

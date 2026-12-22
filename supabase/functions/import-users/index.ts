// Supabase Edge Function: import-users
// Validates and creates bulk invited accounts for Intarachai Commercial College

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_DEPARTMENTS = new Set([
  'เทคโนโลยีธุรกิจดิจิทัล',
  'บัญชี',
  'เทคโนโลยีสารสนเทศ',
  'ธุรกิจค้าปลีก',
  'การตลาด',
  'โลจิสติกส์และซัพพลายเชน',
  'การท่องเที่ยว',
]);

const ALLOWED_LEVELS = new Set(['ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2']);
const ALLOWED_ROLES = new Set(['student', 'mentor', 'teacher']);

Deno.serve(async (req) => {
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await callerClient.auth.getUser();
    if (!userData.user) return new Response(JSON.stringify({ error: 'Invalid session' }), { status: 401 });

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: caller } = await adminClient
      .from('profiles')
      .select('role, account_status, email_verified_at')
      .eq('id', userData.user.id)
      .single();

    if (!caller || caller.role !== 'admin' || caller.account_status !== 'approved' || !caller.email_verified_at) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
    }

    const { rows } = (await req.json()) as {
      rows: Array<{ email: string; full_name: string; role: string; department?: string; study_level?: string; student_code?: string }>;
    };

    const results: Array<{ email: string; status: string; message?: string }> = [];

    for (const row of rows ?? []) {
      const email = String(row.email ?? '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        results.push({ email, status: 'skipped', message: 'อีเมลไม่ถูกต้อง' });
        continue;
      }
      if (!ALLOWED_ROLES.has(row.role)) {
        results.push({ email, status: 'skipped', message: 'บทบาทไม่อนุญาต (เลือกได้เฉพาะ student/mentor/teacher)' });
        continue;
      }
      if (row.department && !ALLOWED_DEPARTMENTS.has(row.department)) {
        results.push({ email, status: 'skipped', message: 'สาขาวิชาไม่อยู่ในรายการ 7 สาขาของวิทยาลัย' });
        continue;
      }
      if (row.study_level && !ALLOWED_LEVELS.has(row.study_level)) {
        results.push({ email, status: 'skipped', message: 'ระดับชั้นไม่ถูกต้อง (ปวช.1–3 / ปวส.1–2)' });
        continue;
      }

      const { error } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: {
          full_name: row.full_name,
          role: row.role,
          department: row.department,
          study_level: row.study_level,
          student_code: row.student_code,
        },
      });
      results.push(error ? { email, status: 'error', message: error.message } : { email, status: 'invited' });
    }

    await adminClient.from('audit_logs').insert({
      actor_id: userData.user.id,
      action: 'bulk_import_users',
      table_name: 'profiles',
      new_data: { total: rows?.length ?? 0, results },
    });

    return new Response(JSON.stringify({ ok: true, results }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('import-users error:', err);
    return new Response(JSON.stringify({ error: 'Import failed' }), { status: 500 });
  }
});

// Supabase Edge Function: verify-admin-action
// Deploy via: supabase functions deploy verify-admin-action
// Uses server-side SUPABASE_SERVICE_ROLE_KEY (never exposed to frontend)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('id, role, account_status, email_verified_at')
      .eq('id', userData.user.id)
      .single();

    if (
      !callerProfile ||
      callerProfile.role !== 'admin' ||
      callerProfile.account_status !== 'approved' ||
      !callerProfile.email_verified_at
    ) {
      return new Response(JSON.stringify({ error: 'Forbidden: verified admin only' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { action, targetIds, note, roundId } = body as {
      action: 'batch_approve' | 'request_revision' | 'suspend' | 'close_round';
      targetIds?: string[];
      note?: string;
      roundId?: string;
    };

    if (action === 'batch_approve' && Array.isArray(targetIds) && targetIds.length > 0) {
      const { error } = await adminClient
        .from('profiles')
        .update({
          account_status: 'approved',
          is_verified: true,
          verified_at: new Date().toISOString(),
          verified_by: callerProfile.id,
          admin_review_note: note ?? null,
        })
        .in('id', targetIds);
      if (error) throw error;
    } else if (action === 'request_revision' && Array.isArray(targetIds) && targetIds.length > 0) {
      const { error } = await adminClient
        .from('profiles')
        .update({
          account_status: 'revision_requested',
          is_verified: false,
          admin_review_note: note ?? 'กรุณาตรวจสอบและแก้ไขข้อมูลโปรไฟล์',
        })
        .in('id', targetIds);
      if (error) throw error;
    } else if (action === 'suspend' && Array.isArray(targetIds) && targetIds.length > 0) {
      const { error } = await adminClient
        .from('profiles')
        .update({
          account_status: 'suspended',
          is_verified: false,
          admin_review_note: note ?? 'บัญชีถูกระงับการใช้งานชั่วคราว',
        })
        .in('id', targetIds);
      if (error) throw error;
    } else if (action === 'close_round' && roundId) {
      const { error } = await adminClient
        .from('internship_rounds')
        .update({
          is_closed: true,
          closed_at: new Date().toISOString(),
          closed_by: callerProfile.id,
        })
        .eq('id', roundId);
      if (error) throw error;
    } else {
      return new Response(JSON.stringify({ error: 'Invalid action payload' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await adminClient.from('audit_logs').insert({
      actor_id: callerProfile.id,
      action,
      table_name: action === 'close_round' ? 'internship_rounds' : 'profiles',
      record_id: roundId ?? null,
      new_data: { targetIds, note },
    });

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('verify-admin-action error:', err);
    return new Response(JSON.stringify({ error: 'Server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

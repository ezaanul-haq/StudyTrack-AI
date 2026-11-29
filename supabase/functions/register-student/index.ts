import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { normalizeUsername, usernameToEmail, validateUsername } from '../_shared/username.ts';
import { ensureDefaultWeeklyTarget } from '../_shared/studentSetup.ts';

// Public endpoint (deployed with --no-verify-jwt). It is protected by:
//  - the registration_mode setting (closed / approval / open),
//  - strict input validation,
//  - a per-IP hourly limit,
//  - a honeypot field.
// Accounts are created with the service role, so public sign-up can stay switched off in Supabase Auth.

const MAX_ATTEMPTS_PER_HOUR = 20;

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const adminClient = createClient(supabaseUrl, serviceKey);

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return jsonResponse({ error: 'Invalid request' }, 400);

    // Honeypot: real users never fill this hidden field. Pretend success to bots.
    if (body.website) return jsonResponse({ status: 'pending' });

    const { data: setting } = await adminClient.from('system_settings').select('value').eq('key', 'registration_mode').maybeSingle();
    const mode = typeof setting?.value === 'string' ? setting.value : 'closed';
    if (mode !== 'approval' && mode !== 'open') {
      return jsonResponse({ error: 'Registration is closed. Please ask your administrator for an account.' }, 403);
    }

    // Per-IP hourly limit
    const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
    const ipHash = await sha256Hex(`${ip}:${serviceKey}`);
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count } = await adminClient
      .from('registration_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('ip_hash', ipHash)
      .gte('created_at', since);
    if ((count || 0) >= MAX_ATTEMPTS_PER_HOUR) {
      return jsonResponse({ error: 'Too many attempts from this network. Please try again later.' }, 429);
    }
    await adminClient.from('registration_attempts').insert({ ip_hash: ipHash });
    await adminClient.from('registration_attempts').delete().lt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    // Validate input
    const username = normalizeUsername(body.username);
    const fullName = String(body.full_name || '').trim();
    const password = String(body.password || '');
    const classLevel = Number(body.class_level);
    let curriculum = String(body.curriculum || 'ncert');

    const usernameError = validateUsername(username);
    if (usernameError) return jsonResponse({ error: usernameError }, 400);
    if (fullName.length < 2 || fullName.length > 60) return jsonResponse({ error: 'Please enter your full name (2-60 characters).' }, 400);
    if (password.length < 8 || password.length > 72) return jsonResponse({ error: 'Password must be 8-72 characters.' }, 400);
    if (!Number.isInteger(classLevel) || classLevel < 6 || classLevel > 12) return jsonResponse({ error: 'Class must be between 6 and 12.' }, 400);
    if (body.consent !== true) return jsonResponse({ error: 'Please accept the privacy and study-verification notice.' }, 400);

    if (classLevel <= 10) {
      curriculum = 'ncert';
    } else if (!['jee', 'neet', 'school', 'other'].includes(curriculum)) {
      return jsonResponse({ error: 'Please choose a valid curriculum for your class.' }, 400);
    }

    const { data: taken } = await adminClient.from('profiles').select('id').eq('username', username).maybeSingle();
    if (taken) return jsonResponse({ error: 'That username is already taken.' }, 409);

    const email = usernameToEmail(username);
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, username },
    });
    if (createErr || !created.user) {
      const msg = createErr?.message || 'Could not create the account.';
      if (/already|registered|exists/i.test(msg)) return jsonResponse({ error: 'That username is already taken.' }, 409);
      return jsonResponse({ error: msg }, 400);
    }

    const userId = created.user.id;
    const isOpen = mode === 'open';
    const { error: profErr } = await adminClient.from('profiles').upsert({
      id: userId,
      email,
      username,
      full_name: fullName,
      role: 'student',
      is_active: isOpen,
      approval_status: isOpen ? 'approved' : 'pending',
      class_level: classLevel,
      curriculum,
      secondary_school_tracking: false,
      must_change_password: false,
      consent_acknowledged_at: new Date().toISOString(),
    });
    if (profErr) {
      await adminClient.auth.admin.deleteUser(userId);
      return jsonResponse({ error: 'Could not finish creating the account. Please try again.' }, 500);
    }

    if (isOpen) await ensureDefaultWeeklyTarget(adminClient, userId, null);

    await adminClient.from('audit_logs').insert({
      actor_id: null,
      action_type: 'self_registration',
      target_table: 'profiles',
      target_id: userId,
      after_state: { username, class_level: classLevel, curriculum, mode },
      reason: isOpen ? 'Self-registered (open registration)' : 'Self-registered (awaiting approval)',
    });

    return jsonResponse({ status: isOpen ? 'active' : 'pending' });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  }
});

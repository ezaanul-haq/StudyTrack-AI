import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') || '';
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const adminClient = createClient(supabaseUrl, serviceKey);

  try {
    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) return jsonResponse({ error: 'Unauthorized' }, 401);

    const { data: actor } = await adminClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', userData.user.id)
      .single();

    if (!actor || actor.role !== 'admin' || !actor.is_active) {
      return jsonResponse({ error: 'Administrator privileges required' }, 403);
    }

    const { data: queued } = await adminClient
      .from('submissions')
      .select('id, retry_count')
      .eq('processing_status', 'queued')
      .lt('retry_count', 5)
      .limit(10);

    const retried: string[] = [];
    for (const sub of queued || []) {
      const { data: files } = await adminClient
        .from('submission_files')
        .select('id, file_kind, sha256_hash, ocr_text')
        .eq('submission_id', sub.id);

      await adminClient
        .from('submissions')
        .update({ retry_count: (sub.retry_count || 0) + 1 })
        .eq('id', sub.id);

      const payloadFiles = (files || []).map((f) => ({
        submission_file_id: f.id,
        file_kind: f.file_kind,
        mode: f.file_kind === 'pdf' ? 'questions_pdf' : 'lecture_screenshot',
        sha256: f.sha256_hash,
        extracted_text: f.ocr_text || '',
        vision_pages: [],
      }));

      await fetch(`${supabaseUrl}/functions/v1/process-submission`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({
          submission_id: sub.id,
          admin_retry: true,
          files: payloadFiles,
        }),
      });
      retried.push(sub.id);
    }

    return jsonResponse({ retried_count: retried.length, retried_ids: retried });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

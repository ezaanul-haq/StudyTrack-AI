// Centralized AI Provider Abstraction Layer (Server-side only)
// Supports Google Gemini (Primary + Secondary Project), OpenAI (Secondary),
// response caching, quota enforcement, paid-API guard, exponential backoff, and logging.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export interface VisionPart {
  mimeType: string;
  base64: string;
}

export interface AiCallRequest {
  cacheKey: string;
  systemPrompt: string;
  userPrompt: string;
  visionParts?: VisionPart[];
}

export interface AiCallResult {
  rawText: string;
  providerId: string;
  fromCache: boolean;
}

interface ProviderConfigRow {
  id: string;
  provider_name: 'gemini' | 'openai' | 'custom';
  display_name: string;
  model_name: string;
  priority_order: number;
  is_enabled: boolean;
  is_paid: boolean;
  daily_request_limit: number;
  daily_token_limit: number;
  env_key_name: string;
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  visionParts: VisionPart[] = []
): Promise<{ ok: boolean; status: number; text?: string; error?: string; tokensEst: number }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts: Array<Record<string, unknown>> = [{ text: userPrompt }];
  for (const vp of visionParts) {
    parts.push({
      inline_data: {
        mime_type: vp.mimeType,
        data: vp.base64,
      },
    });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errBody.slice(0, 400), tokensEst: 0 };
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const tokensEst = Number(data?.usageMetadata?.totalTokenCount ?? Math.ceil((userPrompt.length + text.length) / 4));
  return { ok: true, status: res.status, text, tokensEst };
}

async function callOpenAi(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  visionParts: VisionPart[] = []
): Promise<{ ok: boolean; status: number; text?: string; error?: string; tokensEst: number }> {
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: userPrompt }];
  for (const vp of visionParts) {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${vp.mimeType};base64,${vp.base64}`, detail: 'high' },
    });
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content },
      ],
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errBody.slice(0, 400), tokensEst: 0 };
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? '';
  const tokensEst = Number(data?.usage?.total_tokens ?? Math.ceil((userPrompt.length + text.length) / 4));
  return { ok: true, status: res.status, text, tokensEst };
}

async function recordUsage(
  adminClient: SupabaseClient,
  providerId: string,
  outcome: 'success' | 'rate_limited' | 'error',
  tokensEst: number,
  lastError?: string
) {
  const today = new Date().toISOString().slice(0, 10);
  const { data: existing } = await adminClient
    .from('ai_provider_usage')
    .select('*')
    .eq('provider_id', providerId)
    .eq('usage_date', today)
    .maybeSingle();

  if (!existing) {
    await adminClient.from('ai_provider_usage').insert({
      provider_id: providerId,
      usage_date: today,
      request_count: 1,
      success_count: outcome === 'success' ? 1 : 0,
      rate_limited_count: outcome === 'rate_limited' ? 1 : 0,
      error_count: outcome === 'error' ? 1 : 0,
      tokens_estimated: tokensEst,
      last_error: lastError ?? null,
      last_called_at: new Date().toISOString(),
    });
  } else {
    await adminClient
      .from('ai_provider_usage')
      .update({
        request_count: existing.request_count + 1,
        success_count: existing.success_count + (outcome === 'success' ? 1 : 0),
        rate_limited_count: existing.rate_limited_count + (outcome === 'rate_limited' ? 1 : 0),
        error_count: existing.error_count + (outcome === 'error' ? 1 : 0),
        tokens_estimated: existing.tokens_estimated + tokensEst,
        last_error: lastError ?? existing.last_error,
        last_called_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
  }
}

export async function invokeAiWithFailover(
  adminClient: SupabaseClient,
  req: AiCallRequest
): Promise<AiCallResult> {
  // 1. Check response cache first
  const { data: cached } = await adminClient
    .from('ai_response_cache')
    .select('*')
    .eq('cache_key', req.cacheKey)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (cached) {
    await adminClient
      .from('ai_response_cache')
      .update({ hit_count: (cached.hit_count || 0) + 1 })
      .eq('cache_key', req.cacheKey);
    return {
      rawText: JSON.stringify(cached.response_json),
      providerId: `${cached.provider_id}:cache`,
      fromCache: true,
    };
  }

  // 2. Check global paid API guard
  const { data: paidSetting } = await adminClient
    .from('system_settings')
    .select('value')
    .eq('key', 'allow_paid_api_usage')
    .maybeSingle();

  const allowPaid = Boolean(paidSetting?.value?.enabled === true);

  // 3. Load enabled providers ordered by priority
  const { data: providers } = await adminClient
    .from('ai_provider_configs')
    .select('*')
    .eq('is_enabled', true)
    .order('priority_order', { ascending: true });

  const today = new Date().toISOString().slice(0, 10);
  const { data: usageRows } = await adminClient
    .from('ai_provider_usage')
    .select('*')
    .eq('usage_date', today);

  const usageMap = new Map((usageRows || []).map((u) => [u.provider_id, u]));
  const eligible = ((providers || []) as ProviderConfigRow[]).filter((p) => {
    if (p.is_paid && !allowPaid) return false;
    const apiKey = Deno.env.get(p.env_key_name);
    if (!apiKey) return false;
    const u = usageMap.get(p.id);
    if (u && (u.request_count >= p.daily_request_limit || u.tokens_estimated >= p.daily_token_limit)) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) {
    throw new Error('ALL_PROVIDERS_EXHAUSTED_OR_UNCONFIGURED');
  }

  let lastFailure = 'No eligible AI provider succeeded';

  for (const provider of eligible) {
    const apiKey = Deno.env.get(provider.env_key_name)!;
    // Exponential backoff retry up to 2 attempts on transient 429/503
    for (let attempt = 0; attempt < 2; attempt++) {
      const resp =
        provider.provider_name === 'gemini'
          ? await callGemini(apiKey, provider.model_name, req.systemPrompt, req.userPrompt, req.visionParts)
          : await callOpenAi(apiKey, provider.model_name, req.systemPrompt, req.userPrompt, req.visionParts);

      if (resp.ok && resp.text) {
        await recordUsage(adminClient, provider.id, 'success', resp.tokensEst);
        try {
          const parsedJson = JSON.parse(
            resp.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
          );
          await adminClient.from('ai_response_cache').upsert({
            cache_key: req.cacheKey,
            provider_id: provider.id,
            response_json: parsedJson,
            hit_count: 0,
            expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          });
        } catch {
          // Cache only valid JSON responses
        }
        return { rawText: resp.text, providerId: provider.id, fromCache: false };
      }

      const isRateLimit = resp.status === 429 || resp.status === 503;
      await recordUsage(
        adminClient,
        provider.id,
        isRateLimit ? 'rate_limited' : 'error',
        0,
        `HTTP ${resp.status}: ${resp.error}`
      );
      lastFailure = `${provider.display_name} (${resp.status})`;

      if (isRateLimit && attempt === 0) {
        await sleep(1200);
        continue;
      }
      break;
    }
  }

  throw new Error(`ALL_PROVIDERS_FAILED: ${lastFailure}`);
}

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { Badge, Card } from '../../components/ui';
import type { AiProviderConfig, AiProviderUsage, AuditLog } from '../../types/database';

export function AdminAiPanel() {
  const { profile } = useAuth();
  const [providers, setProviders] = useState<AiProviderConfig[]>([]);
  const [usage, setUsage] = useState<Map<string, AiProviderUsage>>(new Map());
  const [allowPaid, setAllowPaid] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAiState = useCallback(async () => {
    const today = new Date().toISOString().slice(0, 10);
    const [pRes, uRes, sRes, qRes] = await Promise.all([
      supabase.from('ai_provider_configs').select('*').order('priority_order'),
      supabase.from('ai_provider_usage').select('*').eq('usage_date', today),
      supabase.from('system_settings').select('value').eq('key', 'allow_paid_api_usage').maybeSingle(),
      supabase.from('submissions').select('id', { count: 'exact', head: true }).eq('processing_status', 'queued'),
    ]);
    setProviders((pRes.data || []) as AiProviderConfig[]);
    const uMap = new Map<string, AiProviderUsage>();
    for (const u of (uRes.data || []) as AiProviderUsage[]) uMap.set(u.provider_id, u);
    setUsage(uMap);
    setAllowPaid(Boolean(sRes.data?.value?.enabled === true));
    setQueuedCount(qRes.count ?? 0);
  }, []);

  useEffect(() => {
    loadAiState();
  }, [loadAiState]);

  const togglePaid = async () => {
    const next = !allowPaid;
    await supabase
      .from('system_settings')
      .upsert({ key: 'allow_paid_api_usage', value: { enabled: next }, updated_by: profile?.id });
    await supabase.from('audit_logs').insert({
      actor_id: profile?.id,
      action_type: 'toggle_paid_api',
      target_table: 'system_settings',
      target_id: 'allow_paid_api_usage',
      before_state: { enabled: allowPaid },
      after_state: { enabled: next },
      reason: 'Admin changed paid API usage setting',
    });
    setAllowPaid(next);
    setMsg(`ALLOW PAID API USAGE set to ${next ? 'ON' : 'OFF'}.`);
  };

  const toggleProvider = async (p: AiProviderConfig) => {
    await supabase.from('ai_provider_configs').update({ is_enabled: !p.is_enabled }).eq('id', p.id);
    loadAiState();
  };

  const retryQueued = async () => {
    const { data } = await supabase.functions.invoke('retry-queued-submissions', { body: {} });
    setMsg(`Retried ${data?.retried_count ?? 0} queued submission(s).`);
    loadAiState();
  };

  return (
    <div className="space-y-4">
      {msg && (
        <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
          {msg}
        </div>
      )}

      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold">ALLOW PAID API USAGE: {allowPaid ? 'ON' : 'OFF'}</p>
            <p className="text-xs text-slate-500">
              When OFF, paid providers (e.g. OpenAI) are never called automatically. All API keys remain server-side in Supabase Secrets.
            </p>
          </div>
        </div>
        <button
          onClick={togglePaid}
          className={`rounded-xl px-4 py-2 text-xs font-bold text-white ${
            allowPaid ? 'bg-rose-600 hover:bg-rose-700' : 'bg-slate-800 dark:bg-indigo-600'
          }`}
        >
          {allowPaid ? 'Turn OFF Paid APIs' : 'Enable Paid APIs'}
        </button>
      </Card>

      <Card className="p-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-bold">Queued Submissions: {queuedCount}</p>
          <p className="text-xs text-slate-500">Submissions queued automatically when all free providers hit limits</p>
        </div>
        <button
          onClick={retryQueued}
          disabled={queuedCount === 0}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry Queued
        </button>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {providers.map((p) => {
          const u = usage.get(p.id);
          return (
            <Card key={p.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-bold text-sm">{p.display_name}</p>
                  <p className="text-slate-500 font-mono text-[11px]">{p.model_name} • {p.env_key_name}</p>
                </div>
                <Badge tone={p.is_paid ? 'amber' : 'emerald'}>{p.is_paid ? 'Paid' : 'Free Tier'}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5">
                <div>Requests today: <strong>{u?.request_count ?? 0}</strong> / {p.daily_request_limit}</div>
                <div>Success: <strong>{u?.success_count ?? 0}</strong></div>
                <div>Rate-limited: <strong>{u?.rate_limited_count ?? 0}</strong></div>
                <div>Tokens est.: <strong>{u?.tokens_estimated ?? 0}</strong></div>
              </div>
              {u?.last_error && <p className="text-[11px] text-rose-500 truncate">Last error: {u.last_error}</p>}
              <button
                onClick={() => toggleProvider(p)}
                className={`w-full rounded-xl py-1.5 font-semibold ${
                  p.is_enabled
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {p.is_enabled ? 'Enabled (Click to Disable)' : 'Disabled (Click to Enable)'}
              </button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function AdminAuditLogsPanel() {
  const [logs, setLogs] = useState<AuditLog[]>([]);

  useEffect(() => {
    supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data }) => setLogs((data || []) as AuditLog[]));
  }, []);

  return (
    <Card className="p-4 space-y-3">
      <h3 className="text-sm font-bold">Administrator Audit Log</h3>
      {logs.length === 0 ? (
        <p className="text-xs text-slate-400">No audit entries yet.</p>
      ) : (
        <div className="space-y-2">
          {logs.map((l) => (
            <div key={l.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <Badge tone="indigo">{l.action_type}</Badge>
                <span className="text-[11px] text-slate-400">{new Date(l.created_at).toLocaleString()}</span>
              </div>
              <p className="font-medium text-slate-700 dark:text-slate-200">{l.reason || `${l.target_table} (${l.target_id})`}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

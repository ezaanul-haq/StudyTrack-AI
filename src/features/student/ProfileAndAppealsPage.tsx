import { useEffect, useState } from 'react';
import { LogOut, Lock, ShieldCheck, Smartphone, MessageSquareWarning } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../../lib/theme';
import { Badge, Card, formatMinutes } from '../../components/ui';
import type { Appeal, StudentTarget } from '../../types/database';

export function ProfileAndAppealsPage() {
  const { profile, signOut } = useAuth();
  const { mode, setMode } = useTheme();
  const [target, setTarget] = useState<StudentTarget | null>(null);
  const [appeals, setAppeals] = useState<Appeal[]>([]);

  useEffect(() => {
    if (!profile) return;
    Promise.all([
      supabase
        .from('student_targets')
        .select('*')
        .eq('student_id', profile.id)
        .order('period_start', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('appeals').select('*').eq('student_id', profile.id).order('created_at', { ascending: false }),
    ]).then(([tRes, aRes]) => {
      setTarget((tRes.data as StudentTarget | null) || null);
      setAppeals((aRes.data || []) as Appeal[]);
    });
  }, [profile]);

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{profile?.full_name}</h2>
            <p className="text-xs text-slate-500">{profile?.username ? `@${profile.username}` : profile?.email}</p>
          </div>
          <Badge tone="emerald">
            <ShieldCheck className="h-3 w-3" /> Active Student
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <p className="text-slate-500">Class</p>
            <p className="font-bold">Class {profile?.class_level ?? '—'}</p>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <p className="text-slate-500">Track</p>
            <p className="font-bold uppercase">
              {profile?.curriculum}
              {profile?.secondary_school_tracking ? ' + School' : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <Lock className="h-3 w-3" /> Academic profile and weekly targets can only be changed by your Administrator.
        </div>
      </Card>

      {target && (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Locked Weekly Targets</h3>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <p className="font-extrabold">{formatMinutes(target.target_study_minutes)}</p>
              <p className="text-[10px] text-slate-500">Est. Time</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <p className="font-extrabold">{target.target_questions}</p>
              <p className="text-[10px] text-slate-500">Questions</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <p className="font-extrabold">{target.target_lectures}</p>
              <p className="text-[10px] text-slate-500">Lectures</p>
            </div>
          </div>
        </Card>
      )}

      <Card className="p-4 space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Appearance & PWA</h3>
        <div className="grid grid-cols-3 gap-2">
          {(['light', 'dark', 'system'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-xl border py-2 text-xs font-semibold capitalize ${
                mode === m
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-[11px] text-slate-500">
          <Smartphone className="h-4 w-4 shrink-0 text-indigo-500 mt-0.5" />
          <span>On Android Chrome, tap the browser menu → &quot;Add to Home screen&quot; / &quot;Install app&quot; to use StudyTrack AI as a standalone app.</span>
        </div>
      </Card>

      <Card className="p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <MessageSquareWarning className="h-4 w-4 text-slate-500" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">My Appeals ({appeals.length})</h3>
        </div>
        {appeals.length === 0 ? (
          <p className="text-xs text-slate-400">No appeals submitted.</p>
        ) : (
          <div className="space-y-2">
            {appeals.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">{a.created_at.slice(0, 10)}</span>
                  <Badge tone={a.status === 'approved' ? 'emerald' : a.status === 'rejected' ? 'rose' : 'amber'}>
                    {a.status}
                  </Badge>
                </div>
                <p className="text-slate-700 dark:text-slate-200">{a.reason}</p>
                {a.admin_notes && <p className="text-[11px] text-indigo-600 dark:text-indigo-400">Admin note: {a.admin_notes}</p>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <button
        onClick={signOut}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/30 py-3 text-xs font-bold text-rose-600 dark:text-rose-400"
      >
        <LogOut className="h-4 w-4" /> Sign Out
      </button>
    </div>
  );
}

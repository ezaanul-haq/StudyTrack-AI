import { useEffect, useState } from 'react';
import { Trophy, Info, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { Badge, Card, formatMinutes } from '../../components/ui';
import type { LeaderboardEntry, PeriodType } from '../../types/database';

type AbsCategory = 'overall_absolute_score' | 'estimated_study_minutes' | 'unique_questions_solved' | 'difficult_questions_solved';
type RelCategory = 'overall_relative_score' | 'study_hour_target_pct' | 'question_target_pct' | 'syllabus_progress_pct';

function getCurrentPeriodKey(period: PeriodType): string {
  const today = new Date().toISOString().slice(0, 10);
  if (period === 'daily') return today;
  if (period === 'monthly') return today.slice(0, 7);
  if (period === 'all_time') return 'all';
  const d = new Date(`${today}T00:00:00Z`);
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + ((day === 0 ? -6 : 1) - day));
  return d.toISOString().slice(0, 10);
}

export function LeaderboardPage() {
  const { profile } = useAuth();
  const [mode, setMode] = useState<'relative' | 'absolute'>('relative');
  const [period, setPeriod] = useState<PeriodType>('weekly');
  const [absCat, setAbsCat] = useState<AbsCategory>('overall_absolute_score');
  const [relCat, setRelCat] = useState<RelCategory>('overall_relative_score');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [showFormula, setShowFormula] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      const { data } = await supabase.rpc('get_leaderboard', {
        p_period_type: period,
        p_period_key: getCurrentPeriodKey(period),
      });
      if (mounted) {
        setEntries((data || []) as LeaderboardEntry[]);
        setLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [period]);

  const sorted = [...entries].sort((a, b) => {
    const key = mode === 'absolute' ? absCat : relCat;
    return Number(b[key] || 0) - Number(a[key] || 0);
  });

  const formatMetric = (entry: LeaderboardEntry) => {
    if (mode === 'absolute') {
      if (absCat === 'estimated_study_minutes') return formatMinutes(entry.estimated_study_minutes);
      if (absCat === 'unique_questions_solved') return `${entry.unique_questions_solved} Qs`;
      if (absCat === 'difficult_questions_solved') return `${entry.difficult_questions_solved} Hard`;
      return `${entry.overall_absolute_score.toFixed(1)} pts`;
    }
    if (relCat === 'study_hour_target_pct') return `${entry.study_hour_target_pct.toFixed(1)}%`;
    if (relCat === 'question_target_pct') return `${entry.question_target_pct.toFixed(1)}%`;
    if (relCat === 'syllabus_progress_pct') return `${entry.syllabus_progress_pct.toFixed(1)}%`;
    return `${entry.overall_relative_score.toFixed(1)}%`;
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Leaderboard</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Verified submissions only</p>
        </div>
        <button
          onClick={() => setShowFormula(true)}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
        >
          <Info className="h-3.5 w-3.5" /> Scoring
        </button>
      </div>

      {/* Prominent ABSOLUTE / RELATIVE Toggle */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-200/80 dark:bg-slate-800 p-1">
        <button
          onClick={() => setMode('absolute')}
          className={`rounded-xl py-2.5 text-xs font-extrabold tracking-wide transition-all ${
            mode === 'absolute'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          ABSOLUTE
        </button>
        <button
          onClick={() => setMode('relative')}
          className={`rounded-xl py-2.5 text-xs font-extrabold tracking-wide transition-all ${
            mode === 'relative'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          RELATIVE
        </button>
      </div>

      {/* Time Filter */}
      <div className="grid grid-cols-4 gap-1.5">
        {(['daily', 'weekly', 'monthly', 'all_time'] as PeriodType[]).map((p) => (
          <button
            key={p}
            onClick={() => setPeriod(p)}
            className={`rounded-xl py-1.5 text-xs font-semibold capitalize transition-colors ${
              period === p
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            {p.replace('_', ' ')}
          </button>
        ))}
      </div>

      {/* Category Filter */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {mode === 'absolute'
          ? (
              [
                ['overall_absolute_score', 'Overall'],
                ['estimated_study_minutes', 'Est. Hours'],
                ['unique_questions_solved', 'Unique Qs'],
                ['difficult_questions_solved', 'Difficult Qs'],
              ] as Array<[AbsCategory, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setAbsCat(k)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                  absCat === k
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))
          : (
              [
                ['overall_relative_score', 'Overall Target'],
                ['study_hour_target_pct', 'Hour Target %'],
                ['question_target_pct', 'Question Target %'],
                ['syllabus_progress_pct', 'Syllabus %'],
              ] as Array<[RelCategory, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setRelCat(k)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                  relCat === k
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
      </div>

      {/* Rankings */}
      {loading ? (
        <Card className="p-6 text-center text-xs text-slate-500">Computing rankings...</Card>
      ) : (
        <div className="space-y-2">
          {sorted.map((entry, idx) => {
            const isMe = entry.student_id === profile?.id;
            return (
              <Card
                key={entry.student_id}
                className={`p-3.5 ${isMe ? 'ring-2 ring-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/25' : ''}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                        idx === 0
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                          : idx === 1
                            ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            : idx === 2
                              ? 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800/60'
                      }`}
                    >
                      {idx < 3 ? <Trophy className="h-4 w-4" /> : idx + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{entry.full_name}</p>
                        {isMe && <Badge tone="indigo">You</Badge>}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Class {entry.class_level ?? '—'} • {entry.unique_questions_solved} Qs •{' '}
                        {formatMinutes(entry.estimated_study_minutes)}
                        {mode === 'relative' && entry.target_questions
                          ? ` (Target: ${entry.target_questions} Qs)`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-sm font-extrabold text-indigo-600 dark:text-indigo-400">{formatMetric(entry)}</p>
                    <p className="text-[10px] text-slate-400">{mode === 'absolute' ? 'Absolute' : 'Target %'}</p>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {showFormula && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Transparent Leaderboard Formulas</h3>
              <button onClick={() => setShowFormula(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <p>
                <strong>Absolute Mode:</strong> Compares raw verified totals across all classes. Overall score ={' '}
                <code className="font-mono">40% Est.Hours + 35% UniqueQs + 25% DifficultQs</code> normalized against the cohort top performer.
              </p>
              <p>
                <strong>Relative Mode:</strong> Compares achievement against each student&apos;s locked Admin target. Overall score ={' '}
                <code className="font-mono">40% StudyHour% + 35% Question% + 25% Syllabus%</code> (target ratios capped at 150%).
              </p>
              <p className="text-[11px] text-slate-400">
                Duplicate questions contribute 0 credit. Lecture time is logged separately from estimated solving time.
              </p>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

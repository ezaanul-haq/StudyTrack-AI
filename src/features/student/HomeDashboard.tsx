import React, { useCallback, useEffect, useState } from 'react';
import {
  Flame,
  PlusCircle,
  Clock,
  CheckCircle2,
  PlayCircle,
  Trophy,
  AlertCircle,
  ChevronRight,
  MessageSquareWarning,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { Badge, Card, EmptyState, ProgressBar, formatMinutes } from '../../components/ui';
import type { DailyStatistic, StudentTarget, Submission } from '../../types/database';

export function HomeDashboard({ onGoToSubmit, onGoToLeaderboard }: { onGoToSubmit: () => void; onGoToLeaderboard: () => void }) {
  const { profile } = useAuth();
  const [todayStats, setTodayStats] = useState<DailyStatistic | null>(null);
  const [weeklyTotals, setWeeklyTotals] = useState({ qMins: 0, lecMins: 0, uniqueQ: 0, lectures: 0 });
  const [target, setTarget] = useState<StudentTarget | null>(null);
  const [streak, setStreak] = useState(0);
  const [rank, setRank] = useState<{ absRank: number | null; relRank: number | null; total: number }>({
    absRank: null,
    relRank: null,
    total: 0,
  });
  const [recentSubs, setRecentSubs] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [appealSub, setAppealSub] = useState<Submission | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const [appealMsg, setAppealMsg] = useState<string | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  const getWeekStart = () => {
    const d = new Date(`${todayStr}T00:00:00Z`);
    const day = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() + ((day === 0 ? -6 : 1) - day));
    return d.toISOString().slice(0, 10);
  };

  const loadDashboard = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    const weekStart = getWeekStart();

    const [dailyRes, weekDaysRes, targetRes, subsRes, streakRes, lbRes] = await Promise.all([
      supabase.from('daily_statistics').select('*').eq('student_id', profile.id).eq('stat_date', todayStr).maybeSingle(),
      supabase.from('daily_statistics').select('*').eq('student_id', profile.id).gte('stat_date', weekStart),
      supabase
        .from('student_targets')
        .select('*')
        .eq('student_id', profile.id)
        .eq('period_type', 'weekly')
        .order('period_start', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('submissions').select('*').eq('student_id', profile.id).order('created_at', { ascending: false }).limit(6),
      supabase.rpc('get_student_streak', { p_student_id: profile.id }),
      supabase.rpc('get_leaderboard', { p_period_type: 'weekly', p_period_key: weekStart }),
    ]);

    setTodayStats((dailyRes.data as DailyStatistic | null) || null);
    const wDays = (weekDaysRes.data || []) as DailyStatistic[];
    setWeeklyTotals({
      qMins: wDays.reduce((a, d) => a + Number(d.estimated_question_minutes || 0), 0),
      lecMins: wDays.reduce((a, d) => a + Number(d.lecture_minutes || 0), 0),
      uniqueQ: wDays.reduce((a, d) => a + Number(d.unique_questions || 0), 0),
      lectures: wDays.reduce((a, d) => a + Number(d.lectures_completed || 0), 0),
    });
    setTarget((targetRes.data as StudentTarget | null) || null);
    setRecentSubs((subsRes.data || []) as Submission[]);
    setStreak(Number(streakRes.data || 0));

    const lb = (lbRes.data || []) as Array<{ student_id: string; overall_absolute_score: number; overall_relative_score: number }>;
    if (lb.length > 0) {
      const byAbs = [...lb].sort((a, b) => b.overall_absolute_score - a.overall_absolute_score);
      const byRel = [...lb].sort((a, b) => b.overall_relative_score - a.overall_relative_score);
      const absIdx = byAbs.findIndex((x) => x.student_id === profile.id);
      const relIdx = byRel.findIndex((x) => x.student_id === profile.id);
      setRank({
        absRank: absIdx >= 0 ? absIdx + 1 : null,
        relRank: relIdx >= 0 ? relIdx + 1 : null,
        total: lb.length,
      });
    }
    setLoading(false);
  }, [profile, todayStr]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const submitAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appealSub || !profile || appealReason.trim().length < 10) return;
    const { error } = await supabase.from('appeals').insert({
      submission_id: appealSub.id,
      student_id: profile.id,
      reason: appealReason.trim(),
    });
    if (error) {
      setAppealMsg(error.message);
      return;
    }
    setAppealMsg('Appeal submitted for Administrator review.');
    setAppealReason('');
    setTimeout(() => {
      setAppealSub(null);
      setAppealMsg(null);
    }, 1200);
  };

  const statusTone = (st: Submission['processing_status'], ver: Submission['verification_status']) => {
    if (ver === 'rejected' || st === 'failed') return 'rose';
    if (ver === 'flagged' || st === 'needs_review' || st === 'queued') return 'amber';
    if (ver === 'verified' && st === 'completed') return 'emerald';
    return 'sky';
  };

  return (
    <div className="space-y-4">
      {/* Greeting + Streak + Rank */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Welcome back,</p>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{profile?.full_name}</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/60 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
            <Flame className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
            {streak}d streak
          </div>
          <button
            onClick={onGoToLeaderboard}
            className="flex items-center gap-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/60 px-3 py-1 text-xs font-bold text-indigo-700 dark:text-indigo-300"
          >
            <Trophy className="h-3.5 w-3.5" />
            {rank.relRank ? `#${rank.relRank}` : 'Rank'}
          </button>
        </div>
      </div>

      {/* Prominent CTA */}
      <button
        onClick={onGoToSubmit}
        className="group relative flex w-full items-center justify-between overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-sky-500 p-4 text-left text-white shadow-lg shadow-indigo-500/25 active:scale-[0.99] transition-transform"
      >
        <div>
          <p className="text-xs font-medium text-indigo-100">Daily Accountability</p>
          <p className="mt-0.5 text-base font-extrabold tracking-tight">Submit Today&apos;s Progress</p>
          <p className="mt-0.5 text-[11px] text-indigo-100/90">Upload solved PDFs or completed lecture screenshots</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm group-hover:bg-white/25 transition-colors">
          <PlusCircle className="h-6 w-6" />
        </div>
      </button>

      {/* Today's Verified Metrics */}
      <div className="grid grid-cols-3 gap-2.5">
        <Card className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <Clock className="h-3.5 w-3.5 text-indigo-500" />
            Est. Time
          </div>
          <p className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white">
            {formatMinutes(todayStats?.estimated_question_minutes ?? 0)}
          </p>
          <p className="text-[10px] text-slate-400">Question solving</p>
        </Card>

        <Card className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            Questions
          </div>
          <p className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white">
            {todayStats?.unique_questions ?? 0}
          </p>
          <p className="text-[10px] text-slate-400">Unique today</p>
        </Card>

        <Card className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <PlayCircle className="h-3.5 w-3.5 text-sky-500" />
            Lectures
          </div>
          <p className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white">
            {todayStats?.lectures_completed ?? 0}
          </p>
          <p className="text-[10px] text-slate-400">
            {todayStats?.lecture_minutes ? `${formatMinutes(todayStats.lecture_minutes)} watched` : 'Separate log'}
          </p>
        </Card>
      </div>

      {/* Weekly Targets & Leaderboard Snapshot */}
      <Card className="p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Weekly Targets</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Locked by Administrator • Relative Rank {rank.relRank ? `#${rank.relRank}/${rank.total}` : '—'} • Absolute{' '}
              {rank.absRank ? `#${rank.absRank}/${rank.total}` : '—'}
            </p>
          </div>
          <Badge tone="indigo">Locked</Badge>
        </div>

        <ProgressBar
          value={weeklyTotals.qMins}
          max={target?.target_study_minutes ?? 600}
          color="indigo"
          label={`Est. Solving Time (${formatMinutes(weeklyTotals.qMins)} / ${formatMinutes(target?.target_study_minutes ?? 600)})`}
        />
        <ProgressBar
          value={weeklyTotals.uniqueQ}
          max={target?.target_questions ?? 100}
          color="emerald"
          label={`Unique Questions (${weeklyTotals.uniqueQ} / ${target?.target_questions ?? 100})`}
        />
        <ProgressBar
          value={weeklyTotals.lectures}
          max={target?.target_lectures ?? 6}
          color="sky"
          label={`Lectures (${weeklyTotals.lectures} / ${target?.target_lectures ?? 6})`}
        />
      </Card>

      {/* Recent Submissions */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Submissions</h3>
          <span className="text-[11px] text-slate-400">AI-verified</span>
        </div>

        {loading ? (
          <Card className="p-4 text-xs text-slate-500">Loading your activity...</Card>
        ) : recentSubs.length === 0 ? (
          <EmptyState
            icon={<AlertCircle className="h-5 w-5" />}
            title="No submissions yet"
            description="Tap Submit Today's Progress to upload your first solved PDF or lecture screenshot."
          />
        ) : (
          <div className="space-y-2">
            {recentSubs.map((sub) => (
              <Card key={sub.id} className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{sub.submission_date}</span>
                      <Badge tone={statusTone(sub.processing_status, sub.verification_status)}>
                        {sub.processing_status === 'completed' ? sub.verification_status : sub.processing_status.replace('_', ' ')}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-semibold">{sub.unique_questions_credited}</span> unique Qs •{' '}
                      <span className="font-semibold">{formatMinutes(sub.estimated_question_minutes)}</span> est. time
                      {sub.lecture_minutes > 0 && ` • ${formatMinutes(sub.lecture_minutes)} lecture`}
                      {sub.duplicate_questions_found > 0 && (
                        <span className="text-amber-600 dark:text-amber-400"> • {sub.duplicate_questions_found} duplicate(s)</span>
                      )}
                    </p>
                    {sub.error_message && (
                      <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{sub.error_message}</p>
                    )}
                  </div>

                  <button
                    onClick={() => setAppealSub(sub)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <MessageSquareWarning className="h-3.5 w-3.5" />
                    Appeal
                  </button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Appeal Modal */}
      {appealSub && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Request Admin Review</h3>
              <button onClick={() => setAppealSub(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Submission from <span className="font-semibold">{appealSub.submission_date}</span> (
              {appealSub.unique_questions_credited} unique Qs, {formatMinutes(appealSub.estimated_question_minutes)}).
              Explain why you believe the AI assessment should be reviewed:
            </p>
            <form onSubmit={submitAppeal} className="space-y-3">
              <textarea
                required
                minLength={10}
                rows={4}
                value={appealReason}
                onChange={(e) => setAppealReason(e.target.value)}
                placeholder="Example: Question 3 was handwritten neatly on page 2 and is a different problem from last week..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-xs focus:border-indigo-500 focus:outline-none"
              />
              {appealMsg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{appealMsg}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAppealSub(null)}
                  className="rounded-xl px-3 py-2 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Submit Appeal <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Users, FileCheck2, AlertTriangle, MessageSquareWarning } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Card, formatMinutes } from '../../components/ui';
import { LeaderboardPage } from '../leaderboard/LeaderboardPage';

export function AdminOverviewPanel({
  onNavigate,
}: {
  onNavigate: (tab: 'students' | 'reviews' | 'ai') => void;
}) {
  const [counts, setCounts] = useState({
    activeStudents: 0,
    submissionsToday: 0,
    flaggedCount: 0,
    pendingAppeals: 0,
    totalUniqueQs: 0,
    totalEstMinsToday: 0,
  });

  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'student').eq('is_active', true),
      supabase.from('submissions').select('estimated_question_minutes').eq('submission_date', today),
      supabase
        .from('submissions')
        .select('id', { count: 'exact', head: true })
        .or('verification_status.eq.flagged,processing_status.eq.needs_review,processing_status.eq.queued'),
      supabase.from('appeals').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('student_questions').select('id', { count: 'exact', head: true }),
    ]).then(([stRes, subRes, flagRes, appRes, sqRes]) => {
      const subs = (subRes.data || []) as Array<{ estimated_question_minutes: number }>;
      setCounts({
        activeStudents: stRes.count ?? 0,
        submissionsToday: subs.length,
        flaggedCount: flagRes.count ?? 0,
        pendingAppeals: appRes.count ?? 0,
        totalUniqueQs: sqRes.count ?? 0,
        totalEstMinsToday: subs.reduce((a, s) => a + Number(s.estimated_question_minutes || 0), 0),
      });
    });
  }, []);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card onClick={() => onNavigate('students')} className="p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Users className="h-4 w-4 text-indigo-500" /> Active Students
          </div>
          <p className="mt-2 text-2xl font-extrabold">{counts.activeStudents}</p>
          <p className="text-[11px] text-slate-400">{counts.totalUniqueQs} permanent unique Qs</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <FileCheck2 className="h-4 w-4 text-emerald-500" /> Today&apos;s Submissions
          </div>
          <p className="mt-2 text-2xl font-extrabold">{counts.submissionsToday}</p>
          <p className="text-[11px] text-slate-400">{formatMinutes(counts.totalEstMinsToday)} est. solving</p>
        </Card>

        <Card onClick={() => onNavigate('reviews')} className="p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Flagged / Queued
          </div>
          <p className="mt-2 text-2xl font-extrabold text-amber-600">{counts.flaggedCount}</p>
          <p className="text-[11px] text-slate-400">Needs review or retry</p>
        </Card>

        <Card onClick={() => onNavigate('reviews')} className="p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <MessageSquareWarning className="h-4 w-4 text-rose-500" /> Pending Appeals
          </div>
          <p className="mt-2 text-2xl font-extrabold text-rose-600">{counts.pendingAppeals}</p>
          <p className="text-[11px] text-slate-400">Tap to review</p>
        </Card>
      </div>

      <LeaderboardPage />
    </div>
  );
}

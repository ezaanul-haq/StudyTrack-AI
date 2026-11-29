import { useCallback, useEffect, useState } from 'react';
import { Check, X, ExternalLink, Edit3 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Badge, Card, formatMinutes } from '../../components/ui';
import type { Appeal, ExtractedQuestion, Submission, SubmissionFile, SyllabusChapter } from '../../types/database';

export function AdminReviewsAndAppealsPanel() {
  const [flaggedSubs, setFlaggedSubs] = useState<Submission[]>([]);
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [chapters, setChapters] = useState<SyllabusChapter[]>([]);
  const [inspectSubId, setInspectSubId] = useState<string | null>(null);
  const [inspectFiles, setInspectFiles] = useState<Array<SubmissionFile & { signedUrl?: string }>>([]);
  const [inspectQuestions, setInspectQuestions] = useState<ExtractedQuestion[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [subRes, appRes, chRes] = await Promise.all([
      supabase
        .from('submissions')
        .select('*, profiles(full_name, class_level, curriculum)')
        .or('verification_status.eq.flagged,processing_status.eq.needs_review,processing_status.eq.queued')
        .order('created_at', { ascending: false })
        .limit(40),
      supabase
        .from('appeals')
        .select('*, profiles(full_name, class_level), submissions(submission_date, estimated_question_minutes, unique_questions_credited, ai_raw_summary)')
        .order('created_at', { ascending: false })
        .limit(40),
      supabase.from('syllabus_chapters').select('*').order('chapter_number'),
    ]);
    setFlaggedSubs((subRes.data || []) as Submission[]);
    setAppeals((appRes.data || []) as Appeal[]);
    setChapters((chRes.data || []) as SyllabusChapter[]);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const inspectSubmission = async (subId: string) => {
    setInspectSubId(subId);
    const [fRes, qRes] = await Promise.all([
      supabase.from('submission_files').select('*').eq('submission_id', subId),
      supabase.from('extracted_questions').select('*').eq('submission_id', subId).order('created_at'),
    ]);
    const files = (fRes.data || []) as SubmissionFile[];
    const withUrls = await Promise.all(
      files.map(async (f) => {
        const { data } = await supabase.storage.from('study-evidence').createSignedUrl(f.storage_path, 180);
        return { ...f, signedUrl: data?.signedUrl };
      })
    );
    setInspectFiles(withUrls);
    setInspectQuestions((qRes.data || []) as ExtractedQuestion[]);
  };

  const reviewSubmission = async (submissionId: string, decision: 'verify' | 'reject') => {
    await supabase.functions.invoke('admin-actions', {
      body: { action: 'review_submission', submission_id: submissionId, decision },
    });
    setMsg(`Submission marked ${decision === 'verify' ? 'verified' : 'rejected'}.`);
    setInspectSubId(null);
    loadData();
  };

  const overrideQuestion = async (eqId: string, chapterId: string | null, difficulty: string, solStatus: string, dedup: string) => {
    await supabase.functions.invoke('admin-actions', {
      body: {
        action: 'override_question',
        extracted_question_id: eqId,
        syllabus_chapter_id: chapterId || null,
        difficulty,
        solution_status: solStatus,
        dedup_status: dedup,
        reason: 'Admin manual classification/verification override',
      },
    });
    setMsg('Question updated and scores recalculated.');
    if (inspectSubId) inspectSubmission(inspectSubId);
  };

  const resolveAppeal = async (appealId: string, status: 'approved' | 'rejected', notes: string) => {
    await supabase.functions.invoke('admin-actions', {
      body: { action: 'resolve_appeal', appeal_id: appealId, status, admin_notes: notes },
    });
    setMsg(`Appeal ${status}.`);
    loadData();
  };

  return (
    <div className="space-y-5">
      {msg && (
        <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
          {msg}
        </div>
      )}

      {/* Appeals Queue */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-bold">Student Appeals ({appeals.filter((a) => a.status === 'pending').length} pending)</h3>
        {appeals.length === 0 ? (
          <p className="text-xs text-slate-400">No appeals found.</p>
        ) : (
          <div className="space-y-2.5">
            {appeals.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{a.profiles?.full_name}</span>{' '}
                    <span className="text-slate-500">• Class {a.profiles?.class_level} • {a.submissions?.submission_date}</span>
                  </div>
                  <Badge tone={a.status === 'approved' ? 'emerald' : a.status === 'rejected' ? 'rose' : 'amber'}>
                    {a.status}
                  </Badge>
                </div>
                <p className="rounded-lg bg-slate-50 dark:bg-slate-900 p-2 text-slate-700 dark:text-slate-200">{a.reason}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Current AI result: {a.submissions?.unique_questions_credited ?? 0} Qs •{' '}
                    {formatMinutes(a.submissions?.estimated_question_minutes ?? 0)}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => inspectSubmission(a.submission_id)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium"
                    >
                      Inspect Files & Questions
                    </button>
                    {a.status === 'pending' && (
                      <>
                        <button
                          onClick={() => resolveAppeal(a.id, 'approved', 'Approved after admin inspection')}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => resolveAppeal(a.id, 'rejected', 'Original AI assessment upheld')}
                          className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white"
                        >
                          Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Flagged / Suspicious Submissions */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-bold">Flagged & Needs-Review Submissions ({flaggedSubs.length})</h3>
        {flaggedSubs.length === 0 ? (
          <p className="text-xs text-slate-400">All submissions are verified.</p>
        ) : (
          <div className="space-y-2">
            {flaggedSubs.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs">
                <div>
                  <p className="font-bold">
                    {s.profiles?.full_name} • {s.submission_date}
                  </p>
                  <p className="text-slate-500">
                    {s.unique_questions_credited} unique Qs • {s.duplicate_questions_found} duplicates • Status:{' '}
                    {s.processing_status}/{s.verification_status}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => inspectSubmission(s.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Inspect
                  </button>
                  <button
                    onClick={() => reviewSubmission(s.id, 'verify')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white"
                  >
                    <Check className="h-3.5 w-3.5" /> Verify
                  </button>
                  <button
                    onClick={() => reviewSubmission(s.id, 'reject')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white"
                  >
                    <X className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Submission Inspector Modal */}
      {inspectSubId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Submission Inspection & Manual Override</h3>
              <button onClick={() => setInspectSubId(null)} className="rounded-lg p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500">Private Uploaded Evidence (3-min signed URLs)</p>
              <div className="flex flex-wrap gap-2">
                {inspectFiles.map((f) => (
                  <a
                    key={f.id}
                    href={f.signedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> {f.original_filename}
                    {f.is_exact_file_duplicate && ' (Exact File Dup)'}
                  </a>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-500">Extracted Questions ({inspectQuestions.length})</p>
              {inspectQuestions.map((eq) => (
                <QuestionOverrideCard key={eq.id} eq={eq} chapters={chapters} onSave={overrideQuestion} />
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function QuestionOverrideCard({
  eq,
  chapters,
  onSave,
}: {
  eq: ExtractedQuestion;
  chapters: SyllabusChapter[];
  onSave: (eqId: string, chId: string | null, diff: string, sol: string, dedup: string) => void;
}) {
  const [chId, setChId] = useState(eq.syllabus_chapter_id || '');
  const [diff, setDiff] = useState<string>(eq.difficulty);
  const [sol, setSol] = useState<string>(eq.solution_status);
  const [dedup, setDedup] = useState<string>(eq.dedup_status);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={eq.is_unclassified ? 'amber' : 'indigo'}>
          {eq.is_unclassified ? 'Unclassified' : 'Mapped'}
        </Badge>
        <Badge tone={eq.dedup_status === 'unique' ? 'emerald' : 'amber'}>{eq.dedup_status}</Badge>
        {eq.handwriting_unclear && <Badge tone="rose">Unclear Handwriting</Badge>}
        <Badge tone="slate">Credited: {eq.credited_minutes}m</Badge>
      </div>
      <p className="text-slate-800 dark:text-slate-200">{eq.question_text}</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <select value={chId} onChange={(e) => setChId(e.target.value)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1">
          <option value="">Unclassified</option>
          {chapters.map((c) => (
            <option key={c.id} value={c.id}>Ch {c.chapter_number}: {c.title}</option>
          ))}
        </select>
        <select value={diff} onChange={(e) => setDiff(e.target.value)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1">
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="difficult">Difficult</option>
        </select>
        <select value={sol} onChange={(e) => setSol(e.target.value)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1">
          <option value="fully_solved">Fully Solved</option>
          <option value="partially_solved">Partially Solved</option>
          <option value="unsolved">Unsolved</option>
        </select>
        <select value={dedup} onChange={(e) => setDedup(e.target.value)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1">
          <option value="unique">Unique</option>
          <option value="exact_duplicate">Exact Duplicate</option>
          <option value="near_duplicate">Near Duplicate</option>
        </select>
      </div>
      <button
        onClick={() => onSave(eq.id, chId || null, diff, sol, dedup)}
        className="rounded-lg bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-700"
      >
        Apply Correction & Recalculate
      </button>
    </div>
  );
}

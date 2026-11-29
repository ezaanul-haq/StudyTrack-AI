import { useEffect, useState } from 'react';
import { BookOpen, History, CheckCircle2, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { Badge, Card, EmptyState, ProgressBar } from '../../components/ui';
import type { ExtractedQuestion, StudentChapterProgress, StudentQuestion, Syllabus, SyllabusChapter } from '../../types/database';

export function ProgressAndHistoryPage() {
  const { profile } = useAuth();
  const [subTab, setSubTab] = useState<'syllabus' | 'history'>('syllabus');
  const [syllabi, setSyllabi] = useState<Array<Syllabus & { syllabus_chapters: SyllabusChapter[] }>>([]);
  const [chapterProg, setChapterProg] = useState<Map<string, StudentChapterProgress>>(new Map());
  const [uniqueQuestions, setUniqueQuestions] = useState<StudentQuestion[]>([]);
  const [recentExtracts, setRecentExtracts] = useState<ExtractedQuestion[]>([]);
  const [filterText, setFilterText] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'unique' | 'duplicates'>('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    let mounted = true;
    const load = async () => {
      setLoading(true);
      const curricula = [profile.curriculum];
      if (profile.secondary_school_tracking && !curricula.includes('school')) curricula.push('school');

      const [sylRes, progRes, sqRes, eqRes, enrRes] = await Promise.all([
        profile.class_level
          ? supabase
              .from('syllabi')
              .select('*, subjects(*), syllabus_chapters(*, syllabus_topics(*))')
              .eq('class_level', profile.class_level)
              .in('curriculum', curricula)
              .eq('is_active', true)
          : Promise.resolve({ data: [] }),
        supabase.from('student_chapter_progress').select('*').eq('student_id', profile.id),
        supabase
          .from('student_questions')
          .select('*, subjects(*), syllabus_chapters(chapter_number, title)')
          .eq('student_id', profile.id)
          .order('first_submitted_at', { ascending: false }),
        supabase
          .from('extracted_questions')
          .select('*')
          .eq('student_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase.from('student_subjects').select('subject_id').eq('student_id', profile.id).eq('is_active', true),
      ]);

      if (!mounted) return;
      // Show only the subjects this student takes. No assignment yet => show everything.
      const enrolledIds = new Set(((enrRes.data || []) as Array<{ subject_id: string }>).map((r) => r.subject_id));
      const allSyl = (sylRes.data || []) as Array<Syllabus & { syllabus_chapters: SyllabusChapter[] }>;
      setSyllabi(enrolledIds.size > 0 ? allSyl.filter((sy) => enrolledIds.has(sy.subject_id)) : allSyl);
      const progMap = new Map<string, StudentChapterProgress>();
      for (const p of (progRes.data || []) as StudentChapterProgress[]) {
        progMap.set(p.chapter_id, p);
      }
      setChapterProg(progMap);
      setUniqueQuestions((sqRes.data || []) as StudentQuestion[]);
      setRecentExtracts((eqRes.data || []) as ExtractedQuestion[]);
      setLoading(false);
    };
    load();
    return () => {
      mounted = false;
    };
  }, [profile]);

  const filteredUnique = uniqueQuestions.filter((q) => {
    if (historyFilter === 'duplicates' && q.times_submitted <= 1) return false;
    if (!filterText.trim()) return true;
    const t = filterText.toLowerCase();
    return (
      q.raw_question_text.toLowerCase().includes(t) ||
      (q.subjects?.name || '').toLowerCase().includes(t) ||
      (q.syllabus_chapters?.title || '').toLowerCase().includes(t)
    );
  });

  const duplicateExtracts = recentExtracts.filter(
    (e) => e.dedup_status === 'exact_duplicate' || e.dedup_status === 'near_duplicate'
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
        <button
          onClick={() => setSubTab('syllabus')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
            subTab === 'syllabus'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" /> Syllabus Progress
        </button>
        <button
          onClick={() => setSubTab('history')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
            subTab === 'history'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <History className="h-3.5 w-3.5" /> Question History ({uniqueQuestions.length})
        </button>
      </div>

      {loading ? (
        <Card className="p-6 text-center text-xs text-slate-500">Loading academic progress...</Card>
      ) : subTab === 'syllabus' ? (
        syllabi.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-5 w-5" />}
            title="No verified syllabus uploaded yet"
            description={`Ask your Administrator to upload the verified syllabus for Class ${profile?.class_level ?? '?'} (${profile?.curriculum.toUpperCase()}).`}
          />
        ) : (
          <div className="space-y-4">
            {syllabi.map((syl) => {
              const chapters = [...(syl.syllabus_chapters || [])].sort(
                (a, b) => a.order_index - b.order_index || a.chapter_number - b.chapter_number
              );
              const completedCount = chapters.filter((c) => chapterProg.get(c.id)?.is_completed).length;

              return (
                <Card key={syl.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {syl.subjects?.name || syl.name}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Class {syl.class_level} • {syl.board_or_exam} • {completedCount}/{chapters.length} chapters complete
                      </p>
                    </div>
                    <Badge tone="indigo">{syl.curriculum.toUpperCase()}</Badge>
                  </div>

                  <div className="space-y-2.5">
                    {chapters.map((ch) => {
                      const prog = chapterProg.get(ch.id);
                      const pct = Number(prog?.completion_percentage ?? 0);
                      return (
                        <div key={ch.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              Ch {ch.chapter_number}. {ch.title}
                            </p>
                            {prog?.is_completed ? (
                              <Badge tone="emerald">
                                <CheckCircle2 className="h-3 w-3" /> Complete
                              </Badge>
                            ) : (
                              <span className="text-[11px] font-medium text-slate-500">
                                {prog?.fully_solved_count ?? 0}/{ch.min_unique_questions} solved
                              </span>
                            )}
                          </div>
                          <ProgressBar value={pct} max={100} color={prog?.is_completed ? 'emerald' : 'indigo'} />
                          <p className="text-[10px] text-slate-400">
                            Requires {ch.min_unique_questions} unique Qs & {Math.round(ch.min_solved_ratio * 100)}% fully solved
                            {ch.require_difficult_question ? ' + ≥1 difficult Q' : ''}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Card className="p-2.5">
              <p className="text-base font-extrabold text-slate-900 dark:text-white">{uniqueQuestions.length}</p>
              <p className="text-[10px] text-slate-500">Unique Qs</p>
            </Card>
            <Card className="p-2.5">
              <p className="text-base font-extrabold text-emerald-600">
                {uniqueQuestions.filter((q) => q.best_solution_status === 'fully_solved').length}
              </p>
              <p className="text-[10px] text-slate-500">Fully Solved</p>
            </Card>
            <Card className="p-2.5">
              <p className="text-base font-extrabold text-amber-600">{duplicateExtracts.length}</p>
              <p className="text-[10px] text-slate-500">Duplicate Blocks</p>
            </Card>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search question, subject, or chapter..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value as 'all' | 'unique' | 'duplicates')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
            >
              <option value="all">All</option>
              <option value="unique">Unique Only</option>
              <option value="duplicates">Re-submitted</option>
            </select>
          </div>

          {filteredUnique.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title="No matching question history"
              description="Your permanently tracked unique questions and duplicate detections will appear here."
            />
          ) : (
            <div className="space-y-2">
              {filteredUnique.map((q) => (
                <Card key={q.id} className="p-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="indigo">{q.subjects?.name || 'Subject'}</Badge>
                    <Badge tone={q.is_unclassified ? 'amber' : 'slate'}>
                      {q.syllabus_chapters ? `Ch ${q.syllabus_chapters.chapter_number}: ${q.syllabus_chapters.title}` : 'Unclassified'}
                    </Badge>
                    <Badge tone={q.difficulty === 'difficult' ? 'rose' : q.difficulty === 'medium' ? 'sky' : 'emerald'}>
                      {q.difficulty}
                    </Badge>
                    {q.times_submitted > 1 && <Badge tone="amber">Submitted {q.times_submitted}×</Badge>}
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 line-clamp-3">{q.raw_question_text}</p>
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>First submitted: {q.first_submitted_at.slice(0, 10)}</span>
                    <span>Status: {q.best_solution_status.replace('_', ' ')} • {q.total_credited_minutes}m credited</span>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

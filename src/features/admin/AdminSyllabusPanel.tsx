import React, { useCallback, useEffect, useState } from 'react';
import { Upload, CheckCircle2, AlertTriangle, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { parseSyllabusInput, type SyllabusParseResult } from '../../lib/syllabusParser';
import { Badge, Card } from '../../components/ui';
import type { Syllabus, SyllabusChapter } from '../../types/database';

const SAMPLE_JSON = `[
  {
    "class_level": 10,
    "curriculum": "ncert",
    "board_or_exam": "CBSE NCERT",
    "subject": "Mathematics",
    "chapter_number": 4,
    "chapter_title": "Quadratic Equations",
    "order_index": 4,
    "min_unique_questions": 20,
    "min_solved_ratio": 0.75,
    "require_difficult_question": true,
    "topics": [
      { "title": "Standard Form", "subtopics": ["ax^2 + bx + c = 0"] },
      { "title": "Factorisation", "subtopics": ["Splitting middle term"] },
      { "title": "Quadratic Formula & Discriminant", "subtopics": ["Nature of roots"] }
    ]
  }
]`;

export function AdminSyllabusPanel() {
  const { profile } = useAuth();
  const [syllabi, setSyllabi] = useState<Array<Syllabus & { syllabus_chapters: SyllabusChapter[] }>>([]);
  const [rawText, setRawText] = useState('');
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [preview, setPreview] = useState<SyllabusParseResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadSyllabi = useCallback(async () => {
    const { data } = await supabase
      .from('syllabi')
      .select('*, subjects(*), syllabus_chapters(*, syllabus_topics(*))')
      .order('class_level', { ascending: true });
    setSyllabi((data || []) as Array<Syllabus & { syllabus_chapters: SyllabusChapter[] }>);
  }, []);

  useEffect(() => {
    loadSyllabi();
  }, [loadSyllabi]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const detected = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
    setFormat(detected);
    setRawText(text);
    setPreview(parseSyllabusInput(text, detected));
  };

  const handleParse = () => {
    setPreview(parseSyllabusInput(rawText, format));
  };

  const handleImport = async () => {
    if (!preview || preview.groups.length === 0 || preview.errors.length > 0 || !profile) return;
    setSaving(true);
    setStatusMsg(null);

    try {
      for (const group of preview.groups) {
        // Ensure subject exists
        let { data: subj } = await supabase
          .from('subjects')
          .select('id')
          .ilike('name', group.subject)
          .maybeSingle();

        if (!subj) {
          const code = group.subject.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'SUBJ';
          const { data: createdSubj, error: subjErr } = await supabase
            .from('subjects')
            .insert({ name: group.subject, code })
            .select('id')
            .single();
          if (subjErr) throw new Error(subjErr.message);
          subj = createdSubj;
        }

        // Deactivate prior versions for (class_level, curriculum, subject_id)
        const { data: prevSyls } = await supabase
          .from('syllabi')
          .select('id, version')
          .eq('class_level', group.class_level)
          .eq('curriculum', group.curriculum)
          .eq('subject_id', subj.id)
          .order('version', { ascending: false });

        const nextVersion = (prevSyls?.[0]?.version ?? 0) + 1;
        if (prevSyls && prevSyls.length > 0) {
          await supabase
            .from('syllabi')
            .update({ is_active: false })
            .eq('class_level', group.class_level)
            .eq('curriculum', group.curriculum)
            .eq('subject_id', subj.id);
        }

        const { data: newSyl, error: sylErr } = await supabase
          .from('syllabi')
          .insert({
            class_level: group.class_level,
            curriculum: group.curriculum,
            subject_id: subj.id,
            name: `Class ${group.class_level} ${group.subject} (${group.board_or_exam})`,
            board_or_exam: group.board_or_exam,
            version: nextVersion,
            is_active: true,
            uploaded_by: profile.id,
          })
          .select('id')
          .single();

        if (sylErr || !newSyl) throw new Error(sylErr?.message || 'Failed to insert syllabus');

        for (const ch of group.chapters) {
          const { data: chRow, error: chErr } = await supabase
            .from('syllabus_chapters')
            .insert({
              syllabus_id: newSyl.id,
              chapter_number: ch.chapter_number,
              title: ch.title,
              order_index: ch.order_index,
              min_unique_questions: ch.min_unique_questions,
              min_solved_ratio: ch.min_solved_ratio,
              require_difficult_question: ch.require_difficult_question,
            })
            .select('id')
            .single();

          if (chErr || !chRow) throw new Error(chErr?.message || 'Failed to insert chapter');

          if (ch.topics.length > 0) {
            await supabase.from('syllabus_topics').insert(
              ch.topics.map((t, idx) => ({
                chapter_id: chRow.id,
                title: t.title,
                subtopics: t.subtopics,
                order_index: idx + 1,
              }))
            );
          }
        }

        await supabase.from('audit_logs').insert({
          actor_id: profile.id,
          action_type: 'upload_syllabus',
          target_table: 'syllabi',
          target_id: newSyl.id,
          after_state: {
            class_level: group.class_level,
            curriculum: group.curriculum,
            subject: group.subject,
            chapters: group.chapters.length,
            version: nextVersion,
          },
          reason: 'Administrator uploaded verified syllabus',
        });
      }

      setStatusMsg(`Imported ${preview.totalChapters} chapters and ${preview.totalTopics} topics cleanly.`);
      setPreview(null);
      setRawText('');
      loadSyllabi();
    } catch (err) {
      setStatusMsg(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const deleteSyllabus = async (id: string) => {
    await supabase.from('syllabi').delete().eq('id', id);
    loadSyllabi();
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold">Verified Syllabus Management</h2>
        <p className="text-xs text-slate-500">
          Upload verified JSON or CSV syllabus data. AI will map questions strictly to these chapters (or flag unclassified).
        </p>
      </div>

      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'json' | 'csv')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-medium"
            >
              <option value="json">JSON Format</option>
              <option value="csv">CSV Format</option>
            </select>
            <button
              type="button"
              onClick={() => {
                setFormat('json');
                setRawText(SAMPLE_JSON);
                setPreview(parseSyllabusInput(SAMPLE_JSON, 'json'));
              }}
              className="text-xs text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
            >
              Load Sample JSON
            </button>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
            <Upload className="h-3.5 w-3.5" /> Choose .json / .csv
            <input type="file" accept=".json,.csv,application/json,text/csv" className="hidden" onChange={handleFile} />
          </label>
        </div>

        <textarea
          rows={6}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Paste JSON array or CSV (columns: class_level,curriculum,board_or_exam,subject,chapter_number,chapter_title,topic,subtopics,order_index)"
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 font-mono text-[11px]"
        />

        <div className="flex gap-2">
          <button
            type="button"
            disabled={!rawText.trim()}
            onClick={handleParse}
            className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Validate & Preview
          </button>
          {preview && preview.errors.length === 0 && preview.groups.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={handleImport}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Importing...' : `Save Verified Syllabus (${preview.totalChapters} chapters)`}
            </button>
          )}
        </div>

        {statusMsg && (
          <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">{statusMsg}</p>
        )}

        {preview && (
          <div className="space-y-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-xs">
            {preview.errors.length > 0 ? (
              <div className="space-y-1 text-rose-600 dark:text-rose-400">
                <div className="flex items-center gap-1 font-bold">
                  <AlertTriangle className="h-4 w-4" /> Validation Errors
                </div>
                {preview.errors.map((e, i) => (
                  <p key={i}>• {e}</p>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" /> Ready to import: {preview.groups.length} syllabus group(s),{' '}
                  {preview.totalChapters} chapters, {preview.totalTopics} topics
                </div>
                {preview.groups.map((g, i) => (
                  <p key={i} className="text-slate-600 dark:text-slate-300">
                    • Class {g.class_level} ({g.curriculum.toUpperCase()}) — {g.subject}: {g.chapters.length} chapter(s)
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {syllabi.map((s) => (
          <Card key={s.id} className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold">{s.subjects?.name || s.name}</p>
                <p className="text-[11px] text-slate-500">
                  Class {s.class_level} • {s.board_or_exam} • v{s.version}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge tone={s.is_active ? 'emerald' : 'slate'}>{s.is_active ? 'Active' : 'Archived'}</Badge>
                <button
                  onClick={() => deleteSyllabus(s.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {s.syllabus_chapters?.length || 0} chapters configured
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}

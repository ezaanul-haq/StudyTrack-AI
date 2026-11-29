import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { Card } from '../../components/ui';
import type { Profile, StudentTarget, TimeBenchmark } from '../../types/database';

export function AdminBenchmarksAndTargetsPanel() {
  const { profile } = useAuth();
  const [benchmarks, setBenchmarks] = useState<TimeBenchmark[]>([]);
  const [students, setStudents] = useState<Profile[]>([]);
  const [targets, setTargets] = useState<Map<string, StudentTarget>>(new Map());
  const [selectedClass, setSelectedClass] = useState(10);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [bRes, sRes, tRes] = await Promise.all([
      supabase.from('time_benchmarks').select('*').order('class_level').order('difficulty'),
      supabase.from('profiles').select('*').eq('role', 'student').eq('is_active', true).order('full_name'),
      supabase.from('student_targets').select('*').eq('period_type', 'weekly').order('period_start', { ascending: false }),
    ]);

    setBenchmarks((bRes.data || []) as TimeBenchmark[]);
    setStudents((sRes.data || []) as Profile[]);
    const tMap = new Map<string, StudentTarget>();
    for (const t of (tRes.data || []) as StudentTarget[]) {
      if (!tMap.has(t.student_id)) tMap.set(t.student_id, t);
    }
    setTargets(tMap);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateBenchmark = async (b: TimeBenchmark, baseMinutes: number) => {
    await supabase
      .from('time_benchmarks')
      .update({ base_minutes: baseMinutes, updated_by: profile?.id })
      .eq('id', b.id);
    setMsg(`Updated Class ${b.class_level} ${b.difficulty} benchmark to ${baseMinutes}m.`);
    loadAll();
  };

  const saveTarget = async (studentId: string, studyMins: number, questions: number, lectures: number) => {
    const existing = targets.get(studentId);
    if (existing) {
      await supabase
        .from('student_targets')
        .update({
          target_study_minutes: studyMins,
          target_questions: questions,
          target_lectures: lectures,
          is_locked: true,
        })
        .eq('id', existing.id);
    } else {
      const now = new Date();
      const day = now.getUTCDay();
      const mon = new Date(now);
      mon.setUTCDate(now.getUTCDate() + ((day === 0 ? -6 : 1) - day));
      const sun = new Date(mon);
      sun.setUTCDate(mon.getUTCDate() + 6);

      await supabase.from('student_targets').insert({
        student_id: studentId,
        period_type: 'weekly',
        period_start: mon.toISOString().slice(0, 10),
        period_end: sun.toISOString().slice(0, 10),
        target_study_minutes: studyMins,
        target_questions: questions,
        target_lectures: lectures,
        is_locked: true,
        created_by: profile?.id,
      });
    }
    await supabase.functions.invoke('admin-actions', { body: { action: 'recompute_leaderboards' } });
    setMsg('Weekly target saved, locked, and leaderboards recalculated.');
    loadAll();
  };

  const classBenchmarks = benchmarks.filter((b) => b.class_level === selectedClass && b.subject_id === null);

  return (
    <div className="space-y-5">
      {msg && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {msg}
        </div>
      )}

      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">Time-Estimation Benchmarks</h3>
            <p className="text-xs text-slate-500">Backend-controlled minutes per unique solved question</p>
          </div>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(Number(e.target.value))}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
          >
            {[6, 7, 8, 9, 10, 11, 12].map((c) => (
              <option key={c} value={c}>Class {c}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {classBenchmarks.map((b) => (
            <div key={b.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 space-y-2 text-xs">
              <p className="font-bold uppercase text-slate-700 dark:text-slate-200">{b.difficulty}</p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.5"
                  min={1}
                  max={90}
                  defaultValue={b.base_minutes}
                  onBlur={(e) => {
                    const val = Number(e.target.value);
                    if (val > 0 && val !== b.base_minutes) updateBenchmark(b, val);
                  }}
                  className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                />
                <span className="text-slate-500">minutes</span>
              </div>
              <p className="text-[10px] text-slate-400">
                Partial ×{b.partial_multiplier} • Unsolved ×{b.unsolved_multiplier}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">Locked Weekly Student Targets</h3>
            <p className="text-xs text-slate-500">Used to calculate Relative Leaderboard percentages</p>
          </div>
          <button
            onClick={async () => {
              await supabase.functions.invoke('admin-actions', { body: { action: 'recompute_leaderboards' } });
              setMsg('Leaderboards recalculated.');
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Recalculate Ranks
          </button>
        </div>

        <div className="space-y-2">
          {students.map((st) => {
            const t = targets.get(st.id);
            return (
              <TargetRow
                key={st.id}
                student={st}
                initialMins={t?.target_study_minutes ?? 600}
                initialQs={t?.target_questions ?? 100}
                initialLecs={t?.target_lectures ?? 6}
                onSave={(m, q, l) => saveTarget(st.id, m, q, l)}
              />
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function TargetRow({
  student,
  initialMins,
  initialQs,
  initialLecs,
  onSave,
}: {
  student: Profile;
  initialMins: number;
  initialQs: number;
  initialLecs: number;
  onSave: (m: number, q: number, l: number) => void;
}) {
  const [mins, setMins] = useState(initialMins);
  const [qs, setQs] = useState(initialQs);
  const [lecs, setLecs] = useState(initialLecs);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs">
      <div className="min-w-[140px]">
        <p className="font-bold">{student.full_name}</p>
        <p className="text-[11px] text-slate-500">Class {student.class_level}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span className="text-slate-500">Mins:</span>
          <input
            type="number"
            value={mins}
            onChange={(e) => setMins(Number(e.target.value))}
            className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
          />
        </label>
        <label className="flex items-center gap-1">
          <span className="text-slate-500">Qs:</span>
          <input
            type="number"
            value={qs}
            onChange={(e) => setQs(Number(e.target.value))}
            className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
          />
        </label>
        <label className="flex items-center gap-1">
          <span className="text-slate-500">Lecs:</span>
          <input
            type="number"
            value={lecs}
            onChange={(e) => setLecs(Number(e.target.value))}
            className="w-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
          />
        </label>
        <button
          onClick={() => onSave(mins, qs, lecs)}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
        >
          <Save className="h-3 w-3" /> Lock
        </button>
      </div>
    </div>
  );
}

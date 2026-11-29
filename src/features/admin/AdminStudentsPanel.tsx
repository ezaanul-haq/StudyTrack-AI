import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Power, Eye, X, BookOpen, KeyRound, Check } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Badge, Card, formatMinutes } from '../../components/ui';
import type { CurriculumType, Profile, StudentQuestion, Subject } from '../../types/database';

// Quick-pick presets. They only tick boxes in the dialog; nothing is saved until the admin clicks Save.
const SUBJECT_PRESETS: Array<{ label: string; codes: string[] }> = [
  { label: 'MPC (Maths, Physics, Chemistry, English)', codes: ['MATH', 'PHYS', 'CHEM', 'ENG'] },
  { label: 'BiPC (Biology, Physics, Chemistry, English)', codes: ['BIO', 'PHYS', 'CHEM', 'ENG'] },
  { label: 'Class 6–10 (Maths, Science, Social, English)', codes: ['MATH', 'SCI', 'SST', 'ENG'] },
];

export function AdminStudentsPanel() {
  const [students, setStudents] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [inspectStudent, setInspectStudent] = useState<Profile | null>(null);
  const [inspectQuestions, setInspectQuestions] = useState<StudentQuestion[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  // Subject enrollment
  const [allSubjects, setAllSubjects] = useState<Subject[]>([]);
  const [enrollMap, setEnrollMap] = useState<Map<string, Set<string>>>(new Map());
  const [subjectsStudent, setSubjectsStudent] = useState<Profile | null>(null);
  const [selectedSubjects, setSelectedSubjects] = useState<Set<string>>(new Set());
  const [savingSubjects, setSavingSubjects] = useState(false);

  // Registration
  const [regMode, setRegMode] = useState<'closed' | 'approval' | 'open'>('closed');
  const [pendingEdits, setPendingEdits] = useState<Record<string, { class_level: number; curriculum: CurriculumType }>>({});

  const [form, setForm] = useState({
    full_name: '',
    username: '',
    password: '',
    class_level: 10,
    curriculum: 'ncert' as CurriculumType,
    secondary_school_tracking: false,
    target_study_minutes: 600,
    target_questions: 100,
    target_lectures: 6,
  });

  const loadStudents = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .order('role', { ascending: true })
      .order('class_level', { ascending: true })
      .order('full_name', { ascending: true });
    setStudents((data || []) as Profile[]);

    const [subjRes, enrRes] = await Promise.all([
      supabase.from('subjects').select('*').order('name', { ascending: true }),
      supabase.from('student_subjects').select('student_id, subject_id').eq('is_active', true),
    ]);
    setAllSubjects((subjRes.data || []) as Subject[]);
    const map = new Map<string, Set<string>>();
    for (const r of (enrRes.data || []) as Array<{ student_id: string; subject_id: string }>) {
      const set = map.get(r.student_id) || new Set<string>();
      set.add(r.subject_id);
      map.set(r.student_id, set);
    }
    setEnrollMap(map);

    const { data: modeRow } = await supabase.from('system_settings').select('value').eq('key', 'registration_mode').maybeSingle();
    const v = modeRow?.value;
    setRegMode(v === 'approval' || v === 'open' ? v : 'closed');
    setLoading(false);
  }, []);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  const handleClassChange = (cls: number) => {
    setForm((prev) => ({
      ...prev,
      class_level: cls,
      curriculum: cls <= 10 ? 'ncert' : prev.curriculum === 'ncert' ? 'jee' : prev.curriculum,
      secondary_school_tracking: cls <= 10 ? false : prev.secondary_school_tracking,
    }));
  };

  const createStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const { data, error } = await supabase.functions.invoke('admin-actions', {
      body: { action: 'create_student', ...form },
    });
    if (error || data?.error) {
      setMsg(data?.error || error?.message || 'Creation failed');
      return;
    }
    setMsg('Student account created successfully.');
    setShowCreate(false);
    setForm({ ...form, full_name: '', username: '', password: '' });
    loadStudents();
  };

  const changeRegMode = async (mode: 'closed' | 'approval' | 'open') => {
    setMsg(null);
    const { error } = await supabase.from('system_settings').upsert({ key: 'registration_mode', value: mode });
    if (error) {
      setMsg(`Could not change registration mode: ${error.message}`);
      return;
    }
    setRegMode(mode);
    setMsg(
      mode === 'closed'
        ? 'Registration is now closed.'
        : mode === 'approval'
          ? 'Students can register, but you must approve each account.'
          : 'Students can register and start immediately.'
    );
  };

  const reviewRegistration = async (st: Profile, approve: boolean) => {
    setMsg(null);
    const edit = pendingEdits[st.id];
    const { data, error } = await supabase.functions.invoke('admin-actions', {
      body: {
        action: approve ? 'approve_registration' : 'reject_registration',
        student_id: st.id,
        ...(approve && edit ? { class_level: edit.class_level, curriculum: edit.curriculum } : {}),
      },
    });
    if (error || data?.error) {
      setMsg(data?.error || error?.message || 'Action failed');
      return;
    }
    setMsg(approve ? `${st.full_name} approved.` : `${st.full_name} rejected.`);
    loadStudents();
  };

  const resetPassword = async (st: Profile) => {
    const pw = window.prompt(`New temporary password for ${st.full_name} (8-72 characters).\nThey must choose a new one at next sign-in.`);
    if (!pw) return;
    const { data, error } = await supabase.functions.invoke('admin-actions', {
      body: { action: 'reset_student_password', student_id: st.id, new_password: pw },
    });
    if (error || data?.error) {
      setMsg(data?.error || error?.message || 'Password reset failed');
      return;
    }
    setMsg(`Password reset for ${st.full_name}. Share the temporary password with them privately.`);
  };

  const toggleActive = async (st: Profile) => {
    // Activating someone who is still pending or rejected counts as approving their registration.
    if (!st.is_active && st.approval_status !== 'approved') {
      await reviewRegistration(st, true);
      return;
    }
    await supabase.functions.invoke('admin-actions', {
      body: {
        action: 'update_student_profile',
        student_id: st.id,
        is_active: !st.is_active,
        reason: st.is_active ? 'Deactivated by Admin' : 'Approved/Activated by Admin',
      },
    });
    loadStudents();
  };

  const openSubjects = (st: Profile) => {
    setSubjectsStudent(st);
    setSelectedSubjects(new Set(enrollMap.get(st.id) || []));
  };

  const toggleSubject = (id: string) => {
    setSelectedSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyPreset = (codes: string[]) => {
    const ids = allSubjects.filter((sj) => codes.includes(sj.code)).map((sj) => sj.id);
    // Keep anything already ticked (for example a second language) and add the preset.
    setSelectedSubjects((prev) => new Set([...prev, ...ids]));
  };

  const saveSubjects = async () => {
    if (!subjectsStudent) return;
    setSavingSubjects(true);
    setMsg(null);
    const studentId = subjectsStudent.id;
    const before = enrollMap.get(studentId) || new Set<string>();
    const toActivate = [...selectedSubjects];
    const toDeactivate = [...before].filter((id) => !selectedSubjects.has(id));

    if (toActivate.length > 0) {
      const { error } = await supabase.from('student_subjects').upsert(
        toActivate.map((subject_id) => ({ student_id: studentId, subject_id, is_active: true })),
        { onConflict: 'student_id,subject_id' }
      );
      if (error) {
        setMsg(`Could not save subjects: ${error.message}`);
        setSavingSubjects(false);
        return;
      }
    }
    if (toDeactivate.length > 0) {
      // Dropping a subject keeps the row (is_active=false) so old submissions stay intact.
      const { error } = await supabase
        .from('student_subjects')
        .update({ is_active: false })
        .eq('student_id', studentId)
        .in('subject_id', toDeactivate);
      if (error) {
        setMsg(`Could not remove subjects: ${error.message}`);
        setSavingSubjects(false);
        return;
      }
    }

    await supabase.from('audit_logs').insert({
      action_type: 'update_student_subjects',
      target_table: 'student_subjects',
      target_id: studentId,
      before_state: { subject_ids: [...before] },
      after_state: { subject_ids: toActivate },
      reason: 'Subjects updated by admin',
    });

    setSavingSubjects(false);
    setSubjectsStudent(null);
    setMsg(`Subjects updated for ${subjectsStudent.full_name}.`);
    loadStudents();
  };

  const openHistory = async (st: Profile) => {
    setInspectStudent(st);
    const { data } = await supabase
      .from('student_questions')
      .select('*, subjects(*), syllabus_chapters(chapter_number, title)')
      .eq('student_id', st.id)
      .order('first_submitted_at', { ascending: false })
      .limit(50);
    setInspectQuestions((data || []) as StudentQuestion[]);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold">Students & Accounts</h2>
          <p className="text-xs text-slate-500">Invitation-controlled access & academic profiles</p>
        </div>
        <button
          onClick={() => setShowCreate(!showCreate)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <UserPlus className="h-4 w-4" /> Add Student
        </button>
      </div>

      {msg && (
        <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
          {msg}
        </div>
      )}

      {showCreate && (
        <Card className="p-4">
          <form onSubmit={createStudent} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="mb-1 block font-medium">Full Name</label>
              <input
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Username</label>
              <input
                required
                autoCapitalize="none"
                pattern="[a-z0-9_.]{3,20}"
                title="3-20 characters: lowercase letters, numbers, dot or underscore"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Temporary Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Class (6–12)</label>
              <select
                value={form.class_level}
                onChange={(e) => handleClassChange(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              >
                {[6, 7, 8, 9, 10, 11, 12].map((c) => (
                  <option key={c} value={c}>Class {c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Curriculum / Benchmark</label>
              {form.class_level <= 10 ? (
                <input
                  disabled
                  value="NCERT (Verified Benchmark)"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
                />
              ) : (
                <select
                  value={form.curriculum}
                  onChange={(e) => setForm({ ...form, curriculum: e.target.value as CurriculumType })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                >
                  <option value="jee">JEE</option>
                  <option value="neet">NEET</option>
                  <option value="school">School Examinations</option>
                  <option value="other">Other</option>
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block font-medium">Weekly Target (Questions / Study Mins)</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={10}
                  value={form.target_questions}
                  onChange={(e) => setForm({ ...form, target_questions: Number(e.target.value) })}
                  className="w-1/2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                  placeholder="Questions"
                />
                <input
                  type="number"
                  min={60}
                  value={form.target_study_minutes}
                  onChange={(e) => setForm({ ...form, target_study_minutes: Number(e.target.value) })}
                  className="w-1/2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                  placeholder="Minutes"
                />
              </div>
            </div>

            {form.class_level >= 11 && (form.curriculum === 'jee' || form.curriculum === 'neet') && (
              <label className="sm:col-span-2 flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5">
                <input
                  type="checkbox"
                  checked={form.secondary_school_tracking}
                  onChange={(e) => setForm({ ...form, secondary_school_tracking: e.target.checked })}
                />
                <span>Also track School Examination syllabus alongside {form.curriculum.toUpperCase()}</span>
              </label>
            )}

            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-2 text-slate-500">
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white">
                Create Account
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <p className="font-semibold">Student registration</p>
          <p className="text-[11px] text-slate-500">Controls the “Create an account” option on the sign-in page.</p>
        </div>
        <select
          value={regMode}
          onChange={(e) => changeRegMode(e.target.value as 'closed' | 'approval' | 'open')}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
        >
          <option value="closed">Closed (admin creates accounts)</option>
          <option value="approval">Open, admin approves each account</option>
          <option value="open">Open, instant access (no approval)</option>
        </select>
      </Card>

      {students.some((st) => st.role === 'student' && st.approval_status === 'pending') && (
        <Card className="p-4 space-y-3 border-amber-300 dark:border-amber-800">
          <p className="text-sm font-bold">Pending registrations</p>
          {students
            .filter((st) => st.role === 'student' && st.approval_status === 'pending')
            .map((st) => {
              const edit = pendingEdits[st.id] || { class_level: st.class_level ?? 10, curriculum: st.curriculum };
              const setEdit = (next: Partial<{ class_level: number; curriculum: CurriculumType }>) => {
                const merged = { ...edit, ...next };
                if (merged.class_level <= 10) merged.curriculum = 'ncert';
                else if (merged.curriculum === 'ncert') merged.curriculum = 'school';
                setPendingEdits((prev) => ({ ...prev, [st.id]: merged }));
              };
              return (
                <div key={st.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{st.full_name}</p>
                    <p className="text-[11px] text-slate-500">@{st.username ?? st.email} · registered {new Date(st.created_at).toLocaleDateString()}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={edit.class_level}
                      onChange={(e) => setEdit({ class_level: Number(e.target.value) })}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                    >
                      {[6, 7, 8, 9, 10, 11, 12].map((c) => (
                        <option key={c} value={c}>Class {c}</option>
                      ))}
                    </select>
                    {edit.class_level <= 10 ? (
                      <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1.5 text-slate-500">NCERT</span>
                    ) : (
                      <select
                        value={edit.curriculum}
                        onChange={(e) => setEdit({ curriculum: e.target.value as CurriculumType })}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                      >
                        <option value="school">School</option>
                        <option value="jee">JEE</option>
                        <option value="neet">NEET</option>
                        <option value="other">Other</option>
                      </select>
                    )}
                    <button
                      onClick={() => reviewRegistration(st, true)}
                      className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => reviewRegistration(st, false)}
                      className="rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-1.5 font-semibold text-rose-600"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
        </Card>
      )}

      {loading ? (
        <Card className="p-4 text-xs text-slate-500">Loading accounts...</Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {students.map((st) => (
            <Card key={st.id} className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-bold">{st.full_name}</p>
                  <Badge
                    tone={
                      st.role === 'admin'
                        ? 'indigo'
                        : st.approval_status === 'pending'
                          ? 'amber'
                          : st.is_active
                            ? 'emerald'
                            : 'rose'
                    }
                  >
                    {st.role === 'admin'
                      ? 'Admin'
                      : st.approval_status === 'pending'
                        ? 'Pending'
                        : st.approval_status === 'rejected'
                          ? 'Rejected'
                          : st.is_active
                            ? 'Active'
                            : 'Inactive'}
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-500 truncate">{st.username ? `@${st.username}` : st.email}</p>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                  {st.class_level ? `Class ${st.class_level} • ${st.curriculum.toUpperCase()}` : 'No class assigned'}
                  {st.secondary_school_tracking ? ' + School' : ''}
                </p>
                {st.role === 'student' && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {(enrollMap.get(st.id)?.size ?? 0) > 0
                      ? `${enrollMap.get(st.id)!.size} subject(s) assigned`
                      : 'No subjects assigned (shows all subjects)'}
                  </p>
                )}
              </div>
              {st.role === 'student' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => resetPassword(st)}
                    title="Reset password"
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <KeyRound className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openSubjects(st)}
                    title="Assign subjects"
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <BookOpen className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openHistory(st)}
                    title="Inspect student history"
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Eye className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => toggleActive(st)}
                    title={st.is_active ? 'Deactivate' : 'Activate'}
                    className={`rounded-xl border p-2 ${
                      st.is_active
                        ? 'border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950'
                        : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50 dark:border-emerald-900 dark:hover:bg-emerald-950'
                    }`}
                  >
                    <Power className="h-4 w-4" />
                  </button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {subjectsStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-md max-h-[80vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">{subjectsStudent.full_name} — Subjects</h3>
                <p className="text-[11px] text-slate-500">Tick only the subjects this student takes.</p>
              </div>
              <button onClick={() => setSubjectsStudent(null)} className="rounded-lg p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SUBJECT_PRESETS.map((pr) => (
                <button
                  key={pr.label}
                  type="button"
                  onClick={() => applyPreset(pr.codes)}
                  className="rounded-full border border-indigo-200 dark:border-indigo-900 px-2.5 py-1 text-[11px] text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950"
                >
                  + {pr.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedSubjects(new Set())}
                className="rounded-full border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] text-slate-500"
              >
                Clear
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {allSubjects.map((sj) => (
                <label
                  key={sj.id}
                  className="flex items-center gap-2 rounded-xl border border-slate-100 dark:border-slate-800 px-3 py-2 text-xs"
                >
                  <input type="checkbox" checked={selectedSubjects.has(sj.id)} onChange={() => toggleSubject(sj.id)} />
                  <span>{sj.name}</span>
                </label>
              ))}
              {allSubjects.length === 0 && <p className="text-xs text-slate-400">No subjects exist yet.</p>}
            </div>

            <p className="text-[11px] text-slate-500">
              Second language (Hindi / Urdu / Telugu) and any extra subject are ticked by hand. Unticking a subject keeps the
              student's past work; it just stops counting toward their progress.
            </p>

            <div className="flex justify-end gap-2 text-xs">
              <button type="button" onClick={() => setSubjectsStudent(null)} className="px-3 py-2 text-slate-500">
                Cancel
              </button>
              <button
                type="button"
                disabled={savingSubjects}
                onClick={saveSubjects}
                className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                {savingSubjects ? 'Saving...' : 'Save subjects'}
              </button>
            </div>
          </Card>
        </div>
      )}

      {inspectStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-lg max-h-[80vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">{inspectStudent.full_name} — Question History</h3>
                <p className="text-[11px] text-slate-500">{inspectQuestions.length} permanent records loaded</p>
              </div>
              <button onClick={() => setInspectStudent(null)} className="rounded-lg p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {inspectQuestions.map((q) => (
                <div key={q.id} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3 text-xs space-y-1">
                  <div className="flex gap-1.5 flex-wrap">
                    <Badge tone="indigo">{q.subjects?.name || 'Subject'}</Badge>
                    <Badge tone="slate">{q.syllabus_chapters ? `Ch ${q.syllabus_chapters.chapter_number}: ${q.syllabus_chapters.title}` : 'Unclassified'}</Badge>
                    <Badge tone="sky">{formatMinutes(q.total_credited_minutes)}</Badge>
                  </div>
                  <p className="text-slate-700 dark:text-slate-200">{q.raw_question_text}</p>
                </div>
              ))}
              {inspectQuestions.length === 0 && <p className="text-xs text-slate-400">No verified questions yet.</p>}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

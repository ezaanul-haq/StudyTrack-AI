import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export function getPeriodKeys(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  // Week starts Monday
  const day = d.getUTCDay();
  const diffToMon = (day === 0 ? -6 : 1) - day;
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() + diffToMon);
  const weekStart = mon.toISOString().slice(0, 10);
  const monthKey = dateStr.slice(0, 7);
  return { dailyKey: dateStr, weekStart, monthKey, allTimeKey: 'all' };
}

export async function recomputeStudentProgressAndStats(
  adminClient: SupabaseClient,
  studentId: string,
  affectedDate: string
) {
  // 1. Recompute daily_statistics for affectedDate from verified/completed submissions
  const { data: daySubs } = await adminClient
    .from('submissions')
    .select('estimated_question_minutes, lecture_minutes, unique_questions_credited, duplicate_questions_found, verification_status')
    .eq('student_id', studentId)
    .eq('submission_date', affectedDate)
    .in('verification_status', ['verified', 'pending'])
    .in('processing_status', ['completed', 'needs_review']);

  const { data: dayDiff } = await adminClient
    .from('extracted_questions')
    .select('id, submissions!inner(submission_date, verification_status)')
    .eq('student_id', studentId)
    .eq('difficulty', 'difficult')
    .in('dedup_status', ['unique', 'upgraded_completion'])
    .eq('submissions.submission_date', affectedDate)
    .in('submissions.verification_status', ['verified', 'pending']);

  const { data: dayLectures } = await adminClient
    .from('lecture_records')
    .select('id, duration_minutes, submissions!inner(submission_date)')
    .eq('student_id', studentId)
    .eq('is_duplicate', false)
    .eq('completion_status', 'completed')
    .eq('submissions.submission_date', affectedDate);

  const qMins = (daySubs || []).reduce((acc, s) => acc + Number(s.estimated_question_minutes || 0), 0);
  const lMins = (daySubs || []).reduce((acc, s) => acc + Number(s.lecture_minutes || 0), 0);
  const uCount = (daySubs || []).reduce((acc, s) => acc + Number(s.unique_questions_credited || 0), 0);
  const dupCount = (daySubs || []).reduce((acc, s) => acc + Number(s.duplicate_questions_found || 0), 0);
  const diffCount = (dayDiff || []).length;
  const lecCount = (dayLectures || []).length;

  await adminClient.from('daily_statistics').upsert(
    {
      student_id: studentId,
      stat_date: affectedDate,
      estimated_question_minutes: Number(qMins.toFixed(2)),
      lecture_minutes: Number(lMins.toFixed(2)),
      total_learning_minutes: Number((qMins + lMins).toFixed(2)),
      unique_questions: uCount,
      difficult_questions: diffCount,
      lectures_completed: lecCount,
      duplicate_attempts: dupCount,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'student_id,stat_date' }
  );

  // 2. Recompute weekly_statistics
  const { weekStart } = getPeriodKeys(affectedDate);
  const weekEndObj = new Date(`${weekStart}T00:00:00Z`);
  weekEndObj.setUTCDate(weekEndObj.getUTCDate() + 6);
  const weekEnd = weekEndObj.toISOString().slice(0, 10);

  const { data: weekDays } = await adminClient
    .from('daily_statistics')
    .select('*')
    .eq('student_id', studentId)
    .gte('stat_date', weekStart)
    .lte('stat_date', weekEnd);

  const wQMins = (weekDays || []).reduce((a, d) => a + Number(d.estimated_question_minutes || 0), 0);
  const wLMins = (weekDays || []).reduce((a, d) => a + Number(d.lecture_minutes || 0), 0);
  const wUnique = (weekDays || []).reduce((a, d) => a + Number(d.unique_questions || 0), 0);
  const wDiff = (weekDays || []).reduce((a, d) => a + Number(d.difficult_questions || 0), 0);
  const wLec = (weekDays || []).reduce((a, d) => a + Number(d.lectures_completed || 0), 0);
  const activeDays = (weekDays || []).filter((d) => d.unique_questions > 0 || d.lectures_completed > 0).length;

  await adminClient.from('weekly_statistics').upsert(
    {
      student_id: studentId,
      week_start: weekStart,
      estimated_question_minutes: Number(wQMins.toFixed(2)),
      lecture_minutes: Number(wLMins.toFixed(2)),
      total_learning_minutes: Number((wQMins + wLMins).toFixed(2)),
      unique_questions: wUnique,
      difficult_questions: wDiff,
      lectures_completed: wLec,
      active_days: activeDays,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'student_id,week_start' }
  );

  // 3. Recompute student_chapter_progress from verified permanent student_questions
  const { data: sqRows } = await adminClient
    .from('student_questions')
    .select('syllabus_chapter_id, best_solution_status, difficulty, is_verified')
    .eq('student_id', studentId)
    .eq('is_verified', true)
    .not('syllabus_chapter_id', 'is', null);

  const byChapter = new Map<string, { total: number; solved: number; diffSolved: number }>();
  for (const row of sqRows || []) {
    const cid = row.syllabus_chapter_id as string;
    const cur = byChapter.get(cid) || { total: 0, solved: 0, diffSolved: 0 };
    cur.total++;
    if (row.best_solution_status === 'fully_solved') {
      cur.solved++;
      if (row.difficulty === 'difficult') cur.diffSolved++;
    }
    byChapter.set(cid, cur);
  }

  if (byChapter.size > 0) {
    const { data: chapterDefs } = await adminClient
      .from('syllabus_chapters')
      .select('id, min_unique_questions, min_solved_ratio, require_difficult_question')
      .in('id', Array.from(byChapter.keys()));

    for (const ch of chapterDefs || []) {
      const counts = byChapter.get(ch.id) || { total: 0, solved: 0, diffSolved: 0 };
      const ratio = counts.total > 0 ? counts.solved / counts.total : 0;
      const pct = Math.min(100, Number(((counts.solved / Math.max(1, ch.min_unique_questions)) * 100).toFixed(2)));
      const isCompleted =
        counts.total >= ch.min_unique_questions &&
        ratio >= Number(ch.min_solved_ratio) &&
        (!ch.require_difficult_question || counts.diffSolved >= 1);

      await adminClient.from('student_chapter_progress').upsert(
        {
          student_id: studentId,
          chapter_id: ch.id,
          unique_questions_count: counts.total,
          fully_solved_count: counts.solved,
          difficult_solved_count: counts.diffSolved,
          completion_percentage: pct,
          is_completed: isCompleted,
          completed_at: isCompleted ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'student_id,chapter_id' }
      );
    }
  }

  // 4. Recompute leaderboards across daily, weekly, monthly, all_time
  await recomputeLeaderboardsForDate(adminClient, affectedDate);
}

export async function recomputeLeaderboardsForDate(adminClient: SupabaseClient, dateStr: string) {
  const { dailyKey, weekStart, monthKey, allTimeKey } = getPeriodKeys(dateStr);

  const { data: weightsRow } = await adminClient
    .from('system_settings')
    .select('value')
    .eq('key', 'leaderboard_weights')
    .maybeSingle();

  const weights = weightsRow?.value || {
    absolute: { hours: 0.4, questions: 0.35, difficult: 0.25 },
    relative: { study_hours: 0.4, questions: 0.35, syllabus: 0.25 },
    relative_cap_pct: 150,
  };

  const { data: students } = await adminClient
    .from('profiles')
    .select('id, class_level, curriculum, secondary_school_tracking')
    .eq('role', 'student')
    .eq('is_active', true);

  if (!students || students.length === 0) return;

  // Syllabus structure + per-student subject enrollment, loaded once.
  // Syllabus progress is measured over the chapters of the subjects each student takes,
  // so students with different subject counts are compared fairly.
  const { data: activeSyllabi } = await adminClient
    .from('syllabi')
    .select('class_level, curriculum, subject_id, syllabus_chapters(id)')
    .eq('is_active', true);
  const { data: enrollRows } = await adminClient
    .from('student_subjects')
    .select('student_id, subject_id')
    .eq('is_active', true);
  const enrolledByStudent = new Map<string, Set<string>>();
  for (const r of enrollRows || []) {
    const set = enrolledByStudent.get(r.student_id as string) || new Set<string>();
    set.add(r.subject_id as string);
    enrolledByStudent.set(r.student_id as string, set);
  }

  const periods: Array<{ type: 'daily' | 'weekly' | 'monthly' | 'all_time'; key: string; start?: string; end?: string }> = [
    { type: 'daily', key: dailyKey, start: dailyKey, end: dailyKey },
    { type: 'weekly', key: weekStart, start: weekStart },
    { type: 'monthly', key: monthKey, start: `${monthKey}-01` },
    { type: 'all_time', key: allTimeKey },
  ];

  // Fetch all daily_statistics & chapter progress once
  const { data: allDaily } = await adminClient.from('daily_statistics').select('*');
  const { data: allTargets } = await adminClient
    .from('student_targets')
    .select('*')
    .order('period_start', { ascending: false });
  const { data: allChapProg } = await adminClient
    .from('student_chapter_progress')
    .select('student_id, chapter_id, completion_percentage');

  for (const period of periods) {
    const endBound =
      period.type === 'daily'
        ? dailyKey
        : period.type === 'weekly'
          ? (() => {
              const d = new Date(`${weekStart}T00:00:00Z`);
              d.setUTCDate(d.getUTCDate() + 6);
              return d.toISOString().slice(0, 10);
            })()
          : period.type === 'monthly'
            ? `${monthKey}-31`
            : '9999-12-31';

    const rows = students.map((st) => {
      const matchingDays = (allDaily || []).filter((d) => {
        if (d.student_id !== st.id) return false;
        if (period.start && d.stat_date < period.start) return false;
        if (d.stat_date > endBound) return false;
        return true;
      });

      const studyMins = matchingDays.reduce((a, d) => a + Number(d.estimated_question_minutes || 0), 0);
      const lecMins = matchingDays.reduce((a, d) => a + Number(d.lecture_minutes || 0), 0);
      const uniqueQ = matchingDays.reduce((a, d) => a + Number(d.unique_questions || 0), 0);
      const diffQ = matchingDays.reduce((a, d) => a + Number(d.difficult_questions || 0), 0);
      const lecCount = matchingDays.reduce((a, d) => a + Number(d.lectures_completed || 0), 0);

      // Find student's target (scale weekly target for daily/monthly/all_time proportionally)
      const weeklyTarget = (allTargets || []).find((t) => t.student_id === st.id && t.period_type === 'weekly');
      const baseMins = weeklyTarget?.target_study_minutes || 600;
      const baseQ = weeklyTarget?.target_questions || 100;
      const scale =
        period.type === 'daily' ? 1 / 7 : period.type === 'monthly' ? 4.3 : period.type === 'all_time' ? Math.max(1, matchingDays.length / 7) : 1;

      const tMins = Math.max(1, baseMins * scale);
      const tQ = Math.max(1, baseQ * scale);

      // Average completion per subject (unstarted chapters count as 0), then mean across the
      // student's own subjects. No enrollment assigned yet => all subjects for their class.
      const curricula = [st.curriculum as string];
      if (st.secondary_school_tracking && !curricula.includes('school')) curricula.push('school');
      const enrolled = enrolledByStudent.get(st.id);
      const progByChapter = new Map<string, number>();
      for (const c of allChapProg || []) {
        if (c.student_id === st.id) progByChapter.set(c.chapter_id as string, Number(c.completion_percentage || 0));
      }
      const subjectAverages: number[] = [];
      const chaptersBySubject = new Map<string, string[]>();
      for (const syl of (activeSyllabi || []) as Array<{ class_level: number; curriculum: string; subject_id: string; syllabus_chapters: Array<{ id: string }> }>) {
        if (syl.class_level !== st.class_level || !curricula.includes(syl.curriculum)) continue;
        if (enrolled && enrolled.size > 0 && !enrolled.has(syl.subject_id)) continue;
        const list = chaptersBySubject.get(syl.subject_id) || [];
        for (const ch of syl.syllabus_chapters || []) list.push(ch.id);
        chaptersBySubject.set(syl.subject_id, list);
      }
      for (const ids of chaptersBySubject.values()) {
        if (ids.length === 0) continue;
        subjectAverages.push(ids.reduce((a, id) => a + (progByChapter.get(id) || 0), 0) / ids.length);
      }
      const syllabusPct =
        subjectAverages.length > 0 ? subjectAverages.reduce((a, b) => a + b, 0) / subjectAverages.length : 0;

      return {
        student_id: st.id,
        studyMins,
        lecMins,
        uniqueQ,
        diffQ,
        lecCount,
        tMins,
        tQ,
        syllabusPct,
      };
    });

    const maxMins = Math.max(1, ...rows.map((r) => r.studyMins));
    const maxQ = Math.max(1, ...rows.map((r) => r.uniqueQ));
    const maxD = Math.max(1, ...rows.map((r) => r.diffQ));
    const cap = Number(weights.relative_cap_pct ?? 150);

    for (const r of rows) {
      const absScore =
        weights.absolute.hours * ((r.studyMins / maxMins) * 100) +
        weights.absolute.questions * ((r.uniqueQ / maxQ) * 100) +
        weights.absolute.difficult * ((r.diffQ / maxD) * 100);

      const studyPct = (r.studyMins / r.tMins) * 100;
      const qPct = (r.uniqueQ / r.tQ) * 100;
      const relScore =
        weights.relative.study_hours * Math.min(cap, studyPct) +
        weights.relative.questions * Math.min(cap, qPct) +
        weights.relative.syllabus * Math.min(100, r.syllabusPct);

      await adminClient.from('leaderboard_scores').upsert(
        {
          student_id: r.student_id,
          period_type: period.type,
          period_key: period.key,
          estimated_study_minutes: Number(r.studyMins.toFixed(2)),
          lecture_minutes: Number(r.lecMins.toFixed(2)),
          unique_questions_solved: r.uniqueQ,
          difficult_questions_solved: r.diffQ,
          lectures_completed: r.lecCount,
          study_hour_target_pct: Number(studyPct.toFixed(2)),
          question_target_pct: Number(qPct.toFixed(2)),
          syllabus_progress_pct: Number(r.syllabusPct.toFixed(2)),
          overall_absolute_score: Number(absScore.toFixed(2)),
          overall_relative_score: Number(relScore.toFixed(2)),
          computed_at: new Date().toISOString(),
        },
        { onConflict: 'student_id,period_type,period_key' }
      );
    }
  }
}

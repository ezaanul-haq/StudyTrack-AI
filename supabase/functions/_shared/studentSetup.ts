import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

/** Gives a newly activated student this week's default (locked) target. */
export async function ensureDefaultWeeklyTarget(
  adminClient: SupabaseClient,
  studentId: string,
  createdBy: string | null
): Promise<void> {
  const now = new Date();
  const day = now.getUTCDay();
  const mon = new Date(now);
  mon.setUTCDate(now.getUTCDate() + ((day === 0 ? -6 : 1) - day));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  const periodStart = mon.toISOString().slice(0, 10);

  const { data: existing } = await adminClient
    .from('student_targets')
    .select('id')
    .eq('student_id', studentId)
    .eq('period_type', 'weekly')
    .eq('period_start', periodStart)
    .maybeSingle();
  if (existing) return;

  await adminClient.from('student_targets').insert({
    student_id: studentId,
    period_type: 'weekly',
    period_start: periodStart,
    period_end: sun.toISOString().slice(0, 10),
    target_study_minutes: 600,
    target_questions: 100,
    target_difficult_questions: 15,
    target_lectures: 6,
    is_locked: true,
    created_by: createdBy,
  });
}

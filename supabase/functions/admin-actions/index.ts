import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { computeQuestionCreditMinutes, type BenchmarkRule, type DedupStatus, type DifficultyLevel, type SolutionStatus } from '../_shared/dedupAndTime.ts';
import { recomputeLeaderboardsForDate, recomputeStudentProgressAndStats } from '../_shared/statsAndLeaderboard.ts';
import { normalizeUsername, usernameToEmail, validateUsername } from '../_shared/username.ts';
import { ensureDefaultWeeklyTarget } from '../_shared/studentSetup.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') || '';
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const adminClient = createClient(supabaseUrl, serviceKey);

  try {
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return jsonResponse({ error: 'Unauthorized' }, 401);

    const { data: actor } = await adminClient
      .from('profiles')
      .select('*')
      .eq('id', userData.user.id)
      .single();

    if (!actor || actor.role !== 'admin' || !actor.is_active) {
      return jsonResponse({ error: 'Administrator privileges required' }, 403);
    }

    const body = await req.json();
    const action = String(body.action || '');

    if (action === 'create_student') {
      let email = String(body.email || '').trim().toLowerCase();
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      const fullName = String(body.full_name || '').trim();
      const classLevel = Number(body.class_level);
      const curriculum = String(body.curriculum || 'ncert');
      const secondarySchool = Boolean(body.secondary_school_tracking);
      const role = body.role === 'admin' ? 'admin' : 'student';

      // Students sign in with a username (no real email). Admin accounts still use an email.
      if (role === 'student') {
        const usernameError = validateUsername(username);
        if (usernameError) return jsonResponse({ error: usernameError }, 400);
        const { data: taken } = await adminClient.from('profiles').select('id').eq('username', username).maybeSingle();
        if (taken) return jsonResponse({ error: 'That username is already taken.' }, 409);
        email = usernameToEmail(username);
      }

      if (!email || password.length < 8 || password.length > 72 || !fullName || classLevel < 6 || classLevel > 12) {
        return jsonResponse({ error: 'Invalid account fields (password 8-72 chars, class 6-12, username or email required)' }, 400);
      }

      const { data: createdAuth, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, ...(role === 'student' ? { username } : {}) },
      });

      if (createErr || !createdAuth.user) {
        return jsonResponse({ error: createErr?.message || 'Failed to create auth user' }, 400);
      }

      const userId = createdAuth.user.id;
      await adminClient
        .from('profiles')
        .upsert({
          id: userId,
          email,
          username: role === 'student' ? username : null,
          approval_status: 'approved',
          full_name: fullName,
          role,
          is_active: true,
          class_level: classLevel,
          curriculum,
          secondary_school_tracking: secondarySchool,
          must_change_password: true,
          created_by: actor.id,
        });

      if (role === 'student') {
        const now = new Date();
        const day = now.getUTCDay();
        const mon = new Date(now);
        mon.setUTCDate(now.getUTCDate() + ((day === 0 ? -6 : 1) - day));
        const sun = new Date(mon);
        sun.setUTCDate(mon.getUTCDate() + 6);

        await adminClient.from('student_targets').insert({
          student_id: userId,
          period_type: 'weekly',
          period_start: mon.toISOString().slice(0, 10),
          period_end: sun.toISOString().slice(0, 10),
          target_study_minutes: Number(body.target_study_minutes || 600),
          target_questions: Number(body.target_questions || 100),
          target_difficult_questions: Number(body.target_difficult_questions || 15),
          target_lectures: Number(body.target_lectures || 6),
          is_locked: true,
          created_by: actor.id,
        });
      }

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: 'create_account',
        target_table: 'profiles',
        target_id: userId,
        after_state: { email, username: role === 'student' ? username : null, full_name: fullName, role, class_level: classLevel, curriculum },
        reason: 'Admin created invitation-controlled account',
      });

      return jsonResponse({ user_id: userId });
    }

    if (action === 'update_student_profile') {
      const targetId = String(body.student_id || '');
      const { data: before } = await adminClient.from('profiles').select('*').eq('id', targetId).single();
      if (!before) return jsonResponse({ error: 'Student not found' }, 404);

      const updates: Record<string, unknown> = {};
      if (typeof body.is_active === 'boolean') updates.is_active = body.is_active;
      if (body.class_level) updates.class_level = Number(body.class_level);
      if (body.curriculum) updates.curriculum = String(body.curriculum);
      if (typeof body.secondary_school_tracking === 'boolean') {
        updates.secondary_school_tracking = body.secondary_school_tracking;
      }

      const { data: after, error: upErr } = await adminClient
        .from('profiles')
        .update(updates)
        .eq('id', targetId)
        .select('*')
        .single();

      if (upErr) return jsonResponse({ error: upErr.message }, 400);

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: 'update_student_profile',
        target_table: 'profiles',
        target_id: targetId,
        before_state: before,
        after_state: after,
        reason: String(body.reason || 'Admin profile update'),
      });

      return jsonResponse({ profile: after });
    }

    if (action === 'override_question') {
      const eqId = String(body.extracted_question_id || '');
      const { data: eq } = await adminClient.from('extracted_questions').select('*').eq('id', eqId).single();
      if (!eq) return jsonResponse({ error: 'Extracted question not found' }, 404);

      const { data: sub } = await adminClient.from('submissions').select('*').eq('id', eq.submission_id).single();
      const { data: student } = await adminClient.from('profiles').select('*').eq('id', eq.student_id).single();
      const { data: benchmarkRows } = await adminClient
        .from('time_benchmarks')
        .select('*')
        .eq('class_level', student.class_level);

      const nextChapterId = body.syllabus_chapter_id !== undefined ? body.syllabus_chapter_id : eq.syllabus_chapter_id;
      const nextTopicId = body.syllabus_topic_id !== undefined ? body.syllabus_topic_id : eq.syllabus_topic_id;
      const nextDifficulty = (body.difficulty || eq.difficulty) as DifficultyLevel;
      const nextSolution = (body.solution_status || eq.solution_status) as SolutionStatus;
      const nextDedup = (body.dedup_status || eq.dedup_status) as DedupStatus;

      const creditedMinutes = computeQuestionCreditMinutes(
        (benchmarkRows || []) as BenchmarkRule[],
        student.class_level,
        eq.subject_id,
        nextDifficulty,
        nextSolution,
        nextDedup,
        null
      );

      await adminClient
        .from('extracted_questions')
        .update({
          syllabus_chapter_id: nextChapterId,
          syllabus_topic_id: nextTopicId,
          is_unclassified: !nextChapterId,
          difficulty: nextDifficulty,
          solution_status: nextSolution,
          dedup_status: nextDedup,
          handwriting_unclear: false,
          credited_minutes: creditedMinutes,
        })
        .eq('id', eqId);

      if (eq.matched_student_question_id) {
        await adminClient
          .from('student_questions')
          .update({
            syllabus_chapter_id: nextChapterId,
            syllabus_topic_id: nextTopicId,
            is_unclassified: !nextChapterId,
            difficulty: nextDifficulty,
            best_solution_status: nextSolution,
            total_credited_minutes: creditedMinutes,
            is_verified: nextDedup === 'unique' || nextDedup === 'upgraded_completion',
          })
          .eq('id', eq.matched_student_question_id);
      }

      // Re-sum submission totals from its extracted_questions
      const { data: allEq } = await adminClient
        .from('extracted_questions')
        .select('credited_minutes, dedup_status')
        .eq('submission_id', eq.submission_id);

      const totalQMins = (allEq || []).reduce((a, r) => a + Number(r.credited_minutes || 0), 0);
      const uniqueCredited = (allEq || []).filter((r) => r.dedup_status === 'unique' || r.dedup_status === 'upgraded_completion').length;
      const dupCount = (allEq || []).filter((r) => r.dedup_status === 'exact_duplicate' || r.dedup_status === 'near_duplicate').length;

      await adminClient
        .from('submissions')
        .update({
          estimated_question_minutes: Number(totalQMins.toFixed(2)),
          unique_questions_credited: uniqueCredited,
          duplicate_questions_found: dupCount,
          verification_status: 'verified',
          processing_status: 'completed',
          reviewed_by: actor.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', eq.submission_id);

      await recomputeStudentProgressAndStats(adminClient, eq.student_id, sub.submission_date);

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: 'override_question',
        target_table: 'extracted_questions',
        target_id: eqId,
        before_state: eq,
        after_state: { syllabus_chapter_id: nextChapterId, difficulty: nextDifficulty, solution_status: nextSolution, dedup_status: nextDedup, credited_minutes: creditedMinutes },
        reason: String(body.reason || 'Admin classification/verification correction'),
      });

      return jsonResponse({ ok: true, credited_minutes: creditedMinutes });
    }

    if (action === 'review_submission') {
      const submissionId = String(body.submission_id || '');
      const decision = body.decision === 'reject' ? 'rejected' : 'verified';
      const { data: before } = await adminClient.from('submissions').select('*').eq('id', submissionId).single();
      if (!before) return jsonResponse({ error: 'Submission not found' }, 404);

      const updates: Record<string, unknown> = {
        verification_status: decision,
        processing_status: 'completed',
        reviewed_by: actor.id,
        reviewed_at: new Date().toISOString(),
      };
      if (decision === 'rejected') {
        updates.estimated_question_minutes = 0;
        updates.lecture_minutes = 0;
        updates.unique_questions_credited = 0;
      }

      await adminClient.from('submissions').update(updates).eq('id', submissionId);
      if (decision === 'rejected') {
        await adminClient.from('extracted_questions').update({ credited_minutes: 0 }).eq('submission_id', submissionId);
      }

      await recomputeStudentProgressAndStats(adminClient, before.student_id, before.submission_date);

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: `review_submission_${decision}`,
        target_table: 'submissions',
        target_id: submissionId,
        before_state: before,
        after_state: updates,
        reason: String(body.reason || `Submission ${decision}`),
      });

      return jsonResponse({ ok: true });
    }

    if (action === 'resolve_appeal') {
      const appealId = String(body.appeal_id || '');
      const status = body.status === 'approved' ? 'approved' : 'rejected';
      const adminNotes = String(body.admin_notes || '').trim();

      const { data: appeal } = await adminClient.from('appeals').select('*').eq('id', appealId).single();
      if (!appeal) return jsonResponse({ error: 'Appeal not found' }, 404);

      await adminClient
        .from('appeals')
        .update({
          status,
          admin_notes: adminNotes,
          reviewed_by: actor.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', appealId);

      if (status === 'approved') {
        const { data: sub } = await adminClient.from('submissions').select('*').eq('id', appeal.submission_id).single();
        if (sub) {
          const overrideQMins = body.adjusted_question_minutes !== undefined ? Number(body.adjusted_question_minutes) : sub.estimated_question_minutes;
          const overrideUnique = body.adjusted_unique_questions !== undefined ? Number(body.adjusted_unique_questions) : sub.unique_questions_credited;

          await adminClient
            .from('submissions')
            .update({
              estimated_question_minutes: overrideQMins,
              unique_questions_credited: overrideUnique,
              verification_status: 'verified',
              processing_status: 'completed',
              reviewed_by: actor.id,
              reviewed_at: new Date().toISOString(),
            })
            .eq('id', sub.id);

          await recomputeStudentProgressAndStats(adminClient, sub.student_id, sub.submission_date);
        }
      }

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: `appeal_${status}`,
        target_table: 'appeals',
        target_id: appealId,
        before_state: appeal,
        after_state: { status, admin_notes: adminNotes },
        reason: adminNotes || `Appeal ${status}`,
      });

      return jsonResponse({ ok: true });
    }

    if (action === 'approve_registration' || action === 'reject_registration') {
      const targetId = String(body.student_id || '');
      const { data: before } = await adminClient.from('profiles').select('*').eq('id', targetId).single();
      if (!before || before.role !== 'student') return jsonResponse({ error: 'Student not found' }, 404);

      const approve = action === 'approve_registration';
      const updates: Record<string, unknown> = approve
        ? { is_active: true, approval_status: 'approved' }
        : { is_active: false, approval_status: 'rejected' };

      if (approve) {
        if (body.class_level) updates.class_level = Number(body.class_level);
        if (body.curriculum) updates.curriculum = String(body.curriculum);
        if (typeof body.secondary_school_tracking === 'boolean') {
          updates.secondary_school_tracking = body.secondary_school_tracking;
        }
      }

      const { data: after, error: upErr } = await adminClient
        .from('profiles')
        .update(updates)
        .eq('id', targetId)
        .select('*')
        .single();
      if (upErr) return jsonResponse({ error: upErr.message }, 400);

      if (approve) await ensureDefaultWeeklyTarget(adminClient, targetId, actor.id);

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: approve ? 'approve_registration' : 'reject_registration',
        target_table: 'profiles',
        target_id: targetId,
        before_state: before,
        after_state: after,
        reason: String(body.reason || (approve ? 'Registration approved' : 'Registration rejected')),
      });

      return jsonResponse({ profile: after });
    }

    if (action === 'reset_student_password') {
      const targetId = String(body.student_id || '');
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 8 || newPassword.length > 72) {
        return jsonResponse({ error: 'Password must be 8-72 characters.' }, 400);
      }
      const { data: target } = await adminClient.from('profiles').select('id, role').eq('id', targetId).single();
      if (!target || target.role !== 'student') return jsonResponse({ error: 'Student not found' }, 404);

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetId, { password: newPassword });
      if (pwErr) return jsonResponse({ error: pwErr.message }, 400);

      await adminClient.from('profiles').update({ must_change_password: true }).eq('id', targetId);

      await adminClient.from('audit_logs').insert({
        actor_id: actor.id,
        action_type: 'reset_student_password',
        target_table: 'profiles',
        target_id: targetId,
        reason: 'Admin reset the password (student must choose a new one at next sign-in)',
      });

      return jsonResponse({ ok: true });
    }

    if (action === 'recompute_leaderboards') {
      const dateStr = String(body.date || new Date().toISOString().slice(0, 10));
      await recomputeLeaderboardsForDate(adminClient, dateStr);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

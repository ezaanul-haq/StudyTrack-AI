import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { invokeAiWithFailover, type VisionPart } from '../_shared/aiProviders.ts';
import {
  buildMathSignature,
  computeQuestionCreditMinutes,
  evaluateDuplicate,
  extractMathExpressions,
  generateShingles,
  normalizeQuestionText,
  sha256Hex,
  type BenchmarkRule,
  type DifficultyLevel,
  type HistoricalCandidate,
  type SolutionStatus,
} from '../_shared/dedupAndTime.ts';
import { recomputeStudentProgressAndStats } from '../_shared/statsAndLeaderboard.ts';

interface FilePayloadInput {
  submission_file_id: string;
  file_kind: 'pdf' | 'image';
  mode: 'questions_pdf' | 'lecture_screenshot';
  sha256: string;
  extracted_text: string;
  vision_pages?: VisionPart[];
}

const VALID_DIFFICULTY = new Set(['easy', 'medium', 'difficult']);
const VALID_SOLUTION = new Set(['fully_solved', 'partially_solved', 'unsolved']);
const VALID_LEC_STATUS = new Set(['completed', 'in_progress', 'unclear']);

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
    if (userErr || !userData.user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const body = await req.json();
    const submissionId = String(body.submission_id || '');
    const filesInput = (body.files || []) as FilePayloadInput[];
    const overrideAsAdmin = Boolean(body.admin_retry);

    if (!submissionId) return jsonResponse({ error: 'submission_id is required' }, 400);

    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('*')
      .eq('id', userData.user.id)
      .single();

    if (!callerProfile?.is_active) return jsonResponse({ error: 'Account inactive' }, 403);

    const { data: submission } = await adminClient
      .from('submissions')
      .select('*')
      .eq('id', submissionId)
      .single();

    if (!submission) return jsonResponse({ error: 'Submission not found' }, 404);
    if (submission.student_id !== callerProfile.id && !(callerProfile.role === 'admin' && overrideAsAdmin)) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }

    // Load student profile (may differ from caller when admin retries)
    const { data: studentProfile } = await adminClient
      .from('profiles')
      .select('*')
      .eq('id', submission.student_id)
      .single();

    if (!studentProfile?.class_level) {
      return jsonResponse({ error: 'Student class level is not configured by Administrator' }, 400);
    }

    // Rate limit check for student submissions today
    const { count: todayCount } = await adminClient
      .from('submissions')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', studentProfile.id)
      .eq('submission_date', submission.submission_date);

    const { data: limitSetting } = await adminClient
      .from('system_settings')
      .select('value')
      .eq('key', 'daily_submission_limit')
      .maybeSingle();

    const maxPerDay = Number(limitSetting?.value?.max_submissions_per_day ?? 20);
    if ((todayCount ?? 0) > maxPerDay) {
      await adminClient
        .from('submissions')
        .update({ processing_status: 'failed', error_message: `Daily submission limit (${maxPerDay}) exceeded` })
        .eq('id', submissionId);
      return jsonResponse({ error: 'Daily submission limit exceeded' }, 429);
    }

    await adminClient
      .from('submissions')
      .update({ processing_status: 'processing', error_message: null })
      .eq('id', submissionId);

    // Load verified syllabus for student's class & curriculum (+ school if secondary tracking)
    const curricula = [studentProfile.curriculum];
    if (studentProfile.secondary_school_tracking && !curricula.includes('school')) {
      curricula.push('school');
    }

    // Subjects this student actually takes. If an admin has not assigned any yet,
    // fall back to all subjects so existing students keep working.
    const { data: enrollmentRows } = await adminClient
      .from('student_subjects')
      .select('subject_id')
      .eq('student_id', studentProfile.id)
      .eq('is_active', true);
    const enrolledSubjectIds = new Set<string>((enrollmentRows || []).map((r) => r.subject_id as string));
    const hasEnrollment = enrolledSubjectIds.size > 0;

    const { data: allSyllabi } = await adminClient
      .from('syllabi')
      .select('id, curriculum, version, subjects(id, name), syllabus_chapters(id, chapter_number, title, syllabus_topics(id, title))')
      .eq('class_level', studentProfile.class_level)
      .in('curriculum', curricula)
      .eq('is_active', true);

    const syllabi = (allSyllabi || []).filter((syl) => {
      if (!hasEnrollment) return true;
      const subj = syl.subjects as { id: string; name: string } | null;
      return subj ? enrolledSubjectIds.has(subj.id) : false;
    });

    const { data: allSubjects } = await adminClient.from('subjects').select('id, name');
    // Only enrolled subjects can be assigned to a question or lecture by name.
    const subjectByName = new Map(
      (allSubjects || [])
        .filter((s) => !hasEnrollment || enrolledSubjectIds.has(s.id))
        .map((s) => [s.name.toLowerCase(), s.id])
    );

    const validChapterIds = new Set<string>();
    const validTopicIds = new Set<string>();
    const chapterToSubject = new Map<string, string>();
    const syllabusPromptList: Array<{ subject: string; chapter_id: string; chapter: string; topics: Array<{ topic_id: string; title: string }> }> = [];

    for (const syl of syllabi || []) {
      const subjName = (syl.subjects as { id: string; name: string } | null)?.name || 'General';
      const subjId = (syl.subjects as { id: string; name: string } | null)?.id;
      for (const ch of (syl.syllabus_chapters as Array<{ id: string; chapter_number: number; title: string; syllabus_topics: Array<{ id: string; title: string }> }>) || []) {
        validChapterIds.add(ch.id);
        if (subjId) chapterToSubject.set(ch.id, subjId);
        const topics = (ch.syllabus_topics || []).map((t) => {
          validTopicIds.add(t.id);
          return { topic_id: t.id, title: t.title };
        });
        syllabusPromptList.push({
          subject: subjName,
          chapter_id: ch.id,
          chapter: `Ch ${ch.chapter_number}: ${ch.title}`,
          topics,
        });
      }
    }

    const syllabusVersionTag = (syllabi || []).map((s) => `${s.id}:${s.version}`).sort().join('|') || 'no-syllabus';

    // Load student's historical questions & time benchmarks
    const { data: historyRows } = await adminClient
      .from('student_questions')
      .select('id, normalized_fingerprint, math_signature, token_shingles, best_solution_status, canonical_text')
      .eq('student_id', studentProfile.id);

    const history: HistoricalCandidate[] = (historyRows || []) as HistoricalCandidate[];

    const { data: benchmarkRows } = await adminClient
      .from('time_benchmarks')
      .select('class_level, subject_id, difficulty, base_minutes, partial_multiplier, unsolved_multiplier')
      .eq('class_level', studentProfile.class_level);

    const benchmarks = (benchmarkRows || []) as BenchmarkRule[];

    let totalQuestionMins = 0;
    let totalLectureMins = 0;
    let uniqueCredited = 0;
    let dupCount = 0;
    let anyNeedsReview = false;
    let providerUsed: string | null = null;
    const summaryLog: Record<string, unknown>[] = [];
    const breakdownItems: Record<string, unknown>[] = [];

    for (const fileItem of filesInput) {
      // Level 1: SHA-256 Exact File Duplicate check against PREVIOUS submissions by this student
      const { data: prevFile } = await adminClient
        .from('submission_files')
        .select('id, submission_id')
        .eq('student_id', studentProfile.id)
        .eq('sha256_hash', fileItem.sha256)
        .neq('submission_id', submissionId)
        .limit(1)
        .maybeSingle();

      if (prevFile) {
        await adminClient
          .from('submission_files')
          .update({ is_exact_file_duplicate: true })
          .eq('id', fileItem.submission_file_id);
        dupCount++;
        anyNeedsReview = true;
        summaryLog.push({
          file_id: fileItem.submission_file_id,
          status: 'exact_file_duplicate',
          previous_submission_id: prevFile.submission_id,
        });
        continue;
      }

      if (fileItem.mode === 'lecture_screenshot') {
        const cacheKey = await sha256Hex(`lecture::${fileItem.sha256}`);
        const systemPrompt =
          'You analyze student lecture screenshots/photos. Return strict JSON only. NEVER invent lecture duration if not clearly visible on screen (return null).';
        const userPrompt = `Analyze this completed lecture screenshot and return JSON:
{
  "lecture_title": string,
  "subject": string,
  "platform_name": string | null,
  "duration_minutes": integer | null,
  "completion_status": "completed" | "in_progress" | "unclear",
  "confidence": number (0..1)
}
OCR hint text (may be empty or noisy):
${(fileItem.extracted_text || '').slice(0, 2000)}`;

        const aiRes = await invokeAiWithFailover(adminClient, {
          cacheKey,
          systemPrompt,
          userPrompt,
          visionParts: fileItem.vision_pages || [],
        });
        providerUsed = aiRes.providerId;

        const cleaned = aiRes.rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
        const parsed = JSON.parse(cleaned);
        const title = String(parsed.lecture_title || 'Untitled Lecture').trim();
        const normTitle = title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const subjId = subjectByName.get(String(parsed.subject || '').toLowerCase()) || null;
        const duration = typeof parsed.duration_minutes === 'number' && parsed.duration_minutes > 0 && parsed.duration_minutes <= 600
          ? Math.round(parsed.duration_minutes)
          : null;
        const compStatus = VALID_LEC_STATUS.has(parsed.completion_status) ? parsed.completion_status : 'unclear';
        const conf = Math.min(1, Math.max(0, Number(parsed.confidence ?? 0.5)));

        // Duplicate lecture check (same sha256 OR same normalized title for same student)
        const { data: existingLec } = await adminClient
          .from('lecture_records')
          .select('id')
          .eq('student_id', studentProfile.id)
          .or(`image_sha256.eq.${fileItem.sha256},normalized_title.eq.${normTitle}`)
          .limit(1)
          .maybeSingle();

        const isDupLec = Boolean(existingLec);
        if (isDupLec) dupCount++;
        if (compStatus === 'unclear' || conf < 0.65) anyNeedsReview = true;

        const creditedLecMins = !isDupLec && compStatus === 'completed' && duration ? duration : 0;
        totalLectureMins += creditedLecMins;

        await adminClient.from('lecture_records').insert({
          submission_id: submissionId,
          submission_file_id: fileItem.submission_file_id,
          student_id: studentProfile.id,
          image_sha256: fileItem.sha256,
          lecture_title: title,
          normalized_title: normTitle,
          subject_id: subjId,
          platform_name: parsed.platform_name ? String(parsed.platform_name) : null,
          duration_minutes: duration,
          completion_status: compStatus,
          is_duplicate: isDupLec,
          confidence: conf,
          verification_status: isDupLec || compStatus === 'unclear' ? 'flagged' : 'verified',
        });

        summaryLog.push({ mode: 'lecture', title, is_duplicate: isDupLec, duration_minutes: duration, completion_status: compStatus });
        continue;
      }

      // Questions PDF / Solution Sheet Analysis
      const cacheKey = await sha256Hex(`pdf::${fileItem.sha256}::${syllabusVersionTag}`);
      const systemPrompt = `You are a strict academic study verification analyzer for Class ${studentProfile.class_level} (${studentProfile.curriculum.toUpperCase()}).
CRITICAL RULES:
1. Extract ONLY genuine attempted/solved academic questions. NEVER count page numbers, headings, chapter titles, formulas-only notes, or textbook example headers as attempted questions.
2. Merge sub-parts (a), (b), (c) under one question unless they are clearly independent problems.
3. Map each question ONLY to a chapter_id and topic_id from the provided VERIFIED SYLLABUS JSON below. If unsure or not present in the syllabus, set chapter_id: null, topic_id: null, chapter_title: "unclassified", topic_title: "unclassified". NEVER invent chapter names.
4. Set handwriting_unclear: true if handwriting is illegible or ambiguous.
5. Return STRICT JSON only.`;

      const userPrompt = `VERIFIED SYLLABUS (use ONLY these IDs, or null if unclassified):
${JSON.stringify(syllabusPromptList).slice(0, 12000)}

EXTRACTED TEXT / OCR:
${(fileItem.extracted_text || '[No embedded text — inspect attached page images]').slice(0, 18000)}

Return JSON:
{
  "subject": "primary subject name",
  "document_notes": "brief note on clarity or warnings",
  "questions": [
    {
      "question_number": "1",
      "question_text": "full question text with math expressions",
      "math_expressions": ["x^2 + 5x + 6 = 0"],
      "subject": "subject name",
      "chapter_id": "uuid or null",
      "chapter_title": "exact title or unclassified",
      "topic_id": "uuid or null",
      "topic_title": "exact title or unclassified",
      "difficulty": "easy" | "medium" | "difficult",
      "solution_status": "fully_solved" | "partially_solved" | "unsolved",
      "handwriting_unclear": boolean,
      "confidence": number (0..1)
    }
  ]
}`;

      const aiRes = await invokeAiWithFailover(adminClient, {
        cacheKey,
        systemPrompt,
        userPrompt,
        visionParts: fileItem.vision_pages || [],
      });
      providerUsed = aiRes.providerId;

      const cleaned = aiRes.rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
      const parsed = JSON.parse(cleaned);
      const questions = Array.isArray(parsed.questions) ? parsed.questions : [];

      for (const q of questions) {
        const qText = String(q.question_text || '').trim();
        if (qText.length < 4) continue;

        const difficulty: DifficultyLevel = VALID_DIFFICULTY.has(q.difficulty) ? q.difficulty : 'medium';
        const solStatus: SolutionStatus = VALID_SOLUTION.has(q.solution_status) ? q.solution_status : 'unsolved';
        const confidence = Math.min(1, Math.max(0, Number(q.confidence ?? 0.5)));
        const handwritingUnclear = Boolean(q.handwriting_unclear) || confidence < 0.6;
        if (handwritingUnclear) anyNeedsReview = true;

        const rawChapterId = typeof q.chapter_id === 'string' && validChapterIds.has(q.chapter_id) ? q.chapter_id : null;
        const rawTopicId = typeof q.topic_id === 'string' && validTopicIds.has(q.topic_id) ? q.topic_id : null;
        const isUnclassified = rawChapterId === null;

        const resolvedSubjId =
          (rawChapterId && chapterToSubject.get(rawChapterId)) ||
          subjectByName.get(String(q.subject || parsed.subject || '').toLowerCase()) ||
          null;

        const canonical = normalizeQuestionText(qText);
        const fingerprint = await sha256Hex(canonical);
        const aiMathExprs: string[] = Array.isArray(q.math_expressions) ? q.math_expressions.map(String) : [];
        const extractedExprs = aiMathExprs.length > 0 ? aiMathExprs : extractMathExpressions(qText);
        const mathSig = buildMathSignature(extractedExprs);
        const shingles = generateShingles(canonical);

        const dedup = evaluateDuplicate(fingerprint, mathSig, shingles, solStatus, history);
        if (dedup.status === 'needs_review') anyNeedsReview = true;

        const creditedMins = computeQuestionCreditMinutes({
          benchmarks,
          classLevel: studentProfile.class_level,
          subjectId: resolvedSubjId,
          difficulty,
          solutionStatus: solStatus,
          dedupStatus: dedup.status,
          previousStatus: dedup.previousStatus,
        });

        totalQuestionMins += creditedMins;
        if (dedup.status === 'unique' || dedup.status === 'upgraded_completion') {
          uniqueCredited++;
        } else if (dedup.status === 'exact_duplicate' || dedup.status === 'near_duplicate') {
          dupCount++;
        }

        let matchedStudentQuestionId = dedup.matchedId;

        if (dedup.status === 'unique') {
          const { data: insertedSq } = await adminClient
            .from('student_questions')
            .insert({
              student_id: studentProfile.id,
              first_submission_id: submissionId,
              latest_submission_id: submissionId,
              canonical_text: canonical,
              raw_question_text: qText,
              normalized_fingerprint: fingerprint,
              math_signature: mathSig,
              token_shingles: shingles,
              subject_id: resolvedSubjId,
              syllabus_chapter_id: rawChapterId,
              syllabus_topic_id: rawTopicId,
              is_unclassified: isUnclassified,
              difficulty,
              best_solution_status: solStatus,
              times_submitted: 1,
              total_credited_minutes: creditedMins,
              is_verified: !handwritingUnclear,
            })
            .select('id')
            .single();

          if (insertedSq) {
            matchedStudentQuestionId = insertedSq.id;
            history.push({
              id: insertedSq.id,
              normalized_fingerprint: fingerprint,
              math_signature: mathSig,
              token_shingles: shingles,
              best_solution_status: solStatus,
              canonical_text: canonical,
            });
            const fpRows: Array<{ student_id: string; student_question_id: string; fingerprint_type: string; fingerprint_value: string }> = [
              { student_id: studentProfile.id, student_question_id: insertedSq.id, fingerprint_type: 'sha256_text', fingerprint_value: fingerprint },
            ];
            if (mathSig) {
              fpRows.push({ student_id: studentProfile.id, student_question_id: insertedSq.id, fingerprint_type: 'math_canonical', fingerprint_value: mathSig });
            }
            await adminClient.from('question_fingerprints').insert(fpRows);
          }
        } else if (dedup.matchedId) {
          // Update existing student_question times_submitted & best_solution_status if upgraded
          const { data: existingSq } = await adminClient
            .from('student_questions')
            .select('times_submitted, total_credited_minutes, best_solution_status')
            .eq('id', dedup.matchedId)
            .single();

          if (existingSq) {
            await adminClient
              .from('student_questions')
              .update({
                latest_submission_id: submissionId,
                times_submitted: existingSq.times_submitted + 1,
                best_solution_status: dedup.status === 'upgraded_completion' ? solStatus : existingSq.best_solution_status,
                total_credited_minutes: Number(existingSq.total_credited_minutes) + creditedMins,
              })
              .eq('id', dedup.matchedId);
          }
        }

        await adminClient.from('extracted_questions').insert({
          submission_id: submissionId,
          submission_file_id: fileItem.submission_file_id,
          student_id: studentProfile.id,
          question_number: String(q.question_number || ''),
          question_text: qText,
          math_expressions: extractedExprs,
          subject_id: resolvedSubjId,
          syllabus_chapter_id: rawChapterId,
          syllabus_topic_id: rawTopicId,
          is_unclassified: isUnclassified,
          difficulty,
          solution_status: solStatus,
          confidence,
          handwriting_unclear: handwritingUnclear,
          dedup_status: dedup.status,
          similarity_score: dedup.similarity,
          matched_student_question_id: matchedStudentQuestionId,
          credited_minutes: creditedMins,
          ai_metadata: { chapter_title: q.chapter_title, topic_title: q.topic_title },
        });

        breakdownItems.push({
          question_number: q.question_number,
          difficulty,
          solution_status: solStatus,
          dedup_status: dedup.status,
          credited_minutes: creditedMins,
        });
      }

      summaryLog.push({
        mode: 'questions_pdf',
        subject: parsed.subject,
        extracted_count: questions.length,
        notes: parsed.document_notes || '',
      });
    }

    const processingStatus = anyNeedsReview ? 'needs_review' : 'completed';
    const verificationStatus = anyNeedsReview ? 'flagged' : 'verified';

    await adminClient
      .from('submissions')
      .update({
        processing_status: processingStatus,
        verification_status: verificationStatus,
        estimated_question_minutes: Number(totalQuestionMins.toFixed(2)),
        lecture_minutes: Number(totalLectureMins.toFixed(2)),
        unique_questions_credited: uniqueCredited,
        duplicate_questions_found: dupCount,
        ai_provider_used: providerUsed,
        ai_raw_summary: { files: summaryLog },
        calculation_breakdown: { items: breakdownItems, total_question_minutes: totalQuestionMins, lecture_minutes: totalLectureMins },
      })
      .eq('id', submissionId);

    await recomputeStudentProgressAndStats(adminClient, studentProfile.id, submission.submission_date);

    return jsonResponse({
      submission_id: submissionId,
      processing_status: processingStatus,
      verification_status: verificationStatus,
      estimated_question_minutes: Number(totalQuestionMins.toFixed(2)),
      lecture_minutes: Number(totalLectureMins.toFixed(2)),
      unique_questions_credited: uniqueCredited,
      duplicate_questions_found: dupCount,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isQueued = message.includes('ALL_PROVIDERS_');

    try {
      const body = await req.clone().json().catch(() => ({}));
      if (body?.submission_id) {
        await adminClient
          .from('submissions')
          .update({
            processing_status: isQueued ? 'queued' : 'failed',
            error_message: message.slice(0, 500),
          })
          .eq('id', body.submission_id);
      }
    } catch {
      // ignore secondary error
    }

    return jsonResponse({ error: message, queued: isQueued }, isQueued ? 503 : 500);
  }
});

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseSyllabusInput } from '../src/lib/syllabusParser';
import {
  buildMathSignature,
  evaluateQuestionDuplicate,
  extractMathExpressions,
  generateShingles,
  normalizeQuestionText,
  sha256Hex,
  type HistoricalQuestionCandidate,
} from '../src/lib/mathNormalizer';
import { calculateQuestionMinutes, type BenchmarkRule } from '../src/lib/timeEstimator';
import { computeLeaderboardScores } from '../src/lib/leaderboardCalculator';
import { AiLectureAnalysisResponseSchema, AiPdfAnalysisResponseSchema, parseAndValidateAiJson } from '../src/lib/aiSchemas';

describe('Syllabus Importer (JSON & CSV)', () => {
  it('parses and groups valid JSON syllabus with ordering and topics', () => {
    const json = JSON.stringify([
      {
        class_level: 10,
        curriculum: 'ncert',
        board_or_exam: 'CBSE NCERT',
        subject: 'Mathematics',
        chapter_number: 4,
        chapter_title: 'Quadratic Equations',
        order_index: 4,
        topics: [{ title: 'Factorisation', subtopics: ['Middle term split'] }],
      },
      {
        class_level: 10,
        curriculum: 'ncert',
        board_or_exam: 'CBSE NCERT',
        subject: 'Mathematics',
        chapter_number: 1,
        chapter_title: 'Real Numbers',
        order_index: 1,
        topics: ['Euclid Division Lemma', 'Fundamental Theorem of Arithmetic'],
      },
    ]);

    const res = parseSyllabusInput(json, 'json');
    expect(res.errors).toEqual([]);
    expect(res.totalChapters).toBe(2);
    expect(res.totalTopics).toBe(3);
    expect(res.groups[0].chapters[0].title).toBe('Real Numbers');
    expect(res.groups[0].chapters[1].title).toBe('Quadratic Equations');
  });

  it('parses CSV syllabus rows and groups multiple topics under one chapter', () => {
    const csv = [
      'class_level,curriculum,board_or_exam,subject,chapter_number,chapter_title,topic,subtopics,order_index',
      '11,jee,JEE Main,Physics,3,Kinematics,Motion in 1D,Velocity;Acceleration,3',
      '11,jee,JEE Main,Physics,3,Kinematics,Projectile Motion,Range;Max Height,3',
    ].join('\n');

    const res = parseSyllabusInput(csv, 'csv');
    expect(res.errors).toEqual([]);
    expect(res.groups).toHaveLength(1);
    expect(res.groups[0].chapters[0].topics).toHaveLength(2);
    expect(res.groups[0].chapters[0].topics[0].subtopics).toEqual(['Velocity', 'Acceleration']);
  });

  it('rejects invalid class levels outside 6-12', () => {
    const json = JSON.stringify([
      { class_level: 4, curriculum: 'ncert', subject: 'Math', chapter_number: 1, chapter_title: 'Shapes' },
    ]);
    const res = parseSyllabusInput(json, 'json');
    expect(res.errors.length).toBeGreaterThan(0);
  });
});

describe('Multi-Level Duplicate Detection & Mathematical Canonicalization', () => {
  it('detects identical problem when numbering, wording prefix, or term order changes', async () => {
    const q1 = '1) Solve x² + 5x + 6 = 0';
    const norm1 = normalizeQuestionText(q1);
    const fp1 = await sha256Hex(norm1);
    const sig1 = buildMathSignature(extractMathExpressions(q1));
    const sh1 = generateShingles(norm1);

    const history: HistoricalQuestionCandidate[] = [
      {
        id: 'hist-1',
        normalized_fingerprint: fp1,
        math_signature: sig1,
        token_shingles: sh1,
        best_solution_status: 'fully_solved',
        canonical_text: norm1,
      },
    ];

    // Renumbered & commutative term reordered
    const q2 = 'Q. 14 Find the roots of 6 + 5x + x^2 = 0';
    const norm2 = normalizeQuestionText(q2);
    const fp2 = await sha256Hex(norm2);
    const sig2 = buildMathSignature(extractMathExpressions(q2));
    const sh2 = generateShingles(norm2);

    expect(sig1).toBe(sig2);
    const decision = evaluateQuestionDuplicate(fp2, sig2, sh2, 'fully_solved', history);
    expect(decision.status).toBe('near_duplicate');
    expect(decision.matchedQuestionId).toBe('hist-1');
  });

  it('does NOT falsely mark different quadratic equations with identical wording as duplicates', async () => {
    const q1 = 'Solve the quadratic equation x² + 5x + 6 = 0 by factorisation';
    const norm1 = normalizeQuestionText(q1);
    const fp1 = await sha256Hex(norm1);
    const sig1 = buildMathSignature(extractMathExpressions(q1));
    const sh1 = generateShingles(norm1);

    const history: HistoricalQuestionCandidate[] = [
      {
        id: 'hist-1',
        normalized_fingerprint: fp1,
        math_signature: sig1,
        token_shingles: sh1,
        best_solution_status: 'fully_solved',
        canonical_text: norm1,
      },
    ];

    const q2 = 'Solve the quadratic equation x² + 7x + 12 = 0 by factorisation';
    const norm2 = normalizeQuestionText(q2);
    const fp2 = await sha256Hex(norm2);
    const sig2 = buildMathSignature(extractMathExpressions(q2));
    const sh2 = generateShingles(norm2);

    expect(sig1).not.toBe(sig2);
    const decision = evaluateQuestionDuplicate(fp2, sig2, sh2, 'fully_solved', history);
    expect(decision.status).toBe('unique');
  });

  it('tracks upgraded completion when a previously unsolved question is now fully solved', async () => {
    const q = 'Solve 2x + 3 = 11';
    const norm = normalizeQuestionText(q);
    const fp = await sha256Hex(norm);
    const sig = buildMathSignature(extractMathExpressions(q));
    const sh = generateShingles(norm);

    const history: HistoricalQuestionCandidate[] = [
      {
        id: 'hist-unsolved',
        normalized_fingerprint: fp,
        math_signature: sig,
        token_shingles: sh,
        best_solution_status: 'unsolved',
        canonical_text: norm,
      },
    ];

    const decision = evaluateQuestionDuplicate(fp, sig, sh, 'fully_solved', history);
    expect(decision.status).toBe('upgraded_completion');
    expect(decision.isUpgrade).toBe(true);
  });
});

describe('Backend Time-Estimation Benchmarks', () => {
  const benchmarks: BenchmarkRule[] = [
    { class_level: 10, subject_id: null, difficulty: 'easy', base_minutes: 3, partial_multiplier: 0.5, unsolved_multiplier: 0.15 },
    { class_level: 10, subject_id: null, difficulty: 'medium', base_minutes: 7, partial_multiplier: 0.5, unsolved_multiplier: 0.15 },
    { class_level: 10, subject_id: null, difficulty: 'difficult', base_minutes: 15, partial_multiplier: 0.5, unsolved_multiplier: 0.15 },
  ];

  it('gives 0 minutes to duplicates and full benchmark minutes to unique solved questions', () => {
    const dup = calculateQuestionMinutes({
      benchmarks,
      classLevel: 10,
      subjectId: null,
      difficulty: 'difficult',
      solutionStatus: 'fully_solved',
      dedupStatus: 'exact_duplicate',
    });
    expect(dup.minutes).toBe(0);

    const uniqueDiff = calculateQuestionMinutes({
      benchmarks,
      classLevel: 10,
      subjectId: null,
      difficulty: 'difficult',
      solutionStatus: 'fully_solved',
      dedupStatus: 'unique',
    });
    expect(uniqueDiff.minutes).toBe(15);
  });

  it('credits only delta minutes when an unsolved question is upgraded to fully solved', () => {
    const upgrade = calculateQuestionMinutes({
      benchmarks,
      classLevel: 10,
      subjectId: null,
      difficulty: 'medium',
      solutionStatus: 'fully_solved',
      dedupStatus: 'upgraded_completion',
      previousBestStatus: 'unsolved',
    });
    // 7 * (1.0 - 0.15) = 5.95
    expect(upgrade.minutes).toBe(5.95);
  });
});

describe('Leaderboard Absolute & Relative Calculations', () => {
  it('ranks Student A (90/100 = 90%) above Student B (150/200 = 75%) in relative mode while B leads absolute', () => {
    const scores = computeLeaderboardScores([
      {
        student_id: 'student-a',
        estimated_study_minutes: 540,
        unique_questions_solved: 90,
        difficult_questions_solved: 10,
        target_study_minutes: 600,
        target_questions: 100,
        syllabus_progress_pct: 80,
      },
      {
        student_id: 'student-b',
        estimated_study_minutes: 900,
        unique_questions_solved: 150,
        difficult_questions_solved: 20,
        target_study_minutes: 1200,
        target_questions: 200,
        syllabus_progress_pct: 60,
      },
    ]);

    const a = scores.find((s) => s.student_id === 'student-a')!;
    const b = scores.find((s) => s.student_id === 'student-b')!;

    expect(a.question_target_pct).toBe(90);
    expect(b.question_target_pct).toBe(75);
    expect(a.overall_relative_score).toBeGreaterThan(b.overall_relative_score);
    expect(b.overall_absolute_score).toBeGreaterThan(a.overall_absolute_score);
  });
});

describe('AI Output Schema Validation', () => {
  it('validates fenced AI JSON and rejects hallucinated/missing required fields', () => {
    const valid = parseAndValidateAiJson(
      '```json\n{"subject":"Mathematics","questions":[{"question_number":1,"question_text":"Solve x^2+5x+6=0","difficulty":"easy","solution_status":"fully_solved","confidence":0.95}]}\n```',
      AiPdfAnalysisResponseSchema
    );
    expect(valid.error).toBeNull();
    expect(valid.data?.questions[0].question_number).toBe('1');

    const invalid = parseAndValidateAiJson('{"subject":"Math","questions":[{"difficulty":"extreme"}]}', AiPdfAnalysisResponseSchema);
    expect(invalid.data).toBeNull();
    expect(invalid.error).toContain('validation failed');

    const lectureNullDur = parseAndValidateAiJson(
      '{"lecture_title":"Electrostatics L1","subject":"Physics","platform_name":"YouTube","duration_minutes":null,"completion_status":"completed","confidence":0.88}',
      AiLectureAnalysisResponseSchema
    );
    expect(lectureNullDur.error).toBeNull();
    expect(lectureNullDur.data?.duration_minutes).toBeNull();
  });
});

describe('Database RLS & Security Policy Migration Integrity', () => {
  it('enables RLS on all sensitive tables and restricts student writes', () => {
    const rlsSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/002_rls_and_security.sql'),
      'utf-8'
    );
    const protectedTables = [
      'profiles',
      'submissions',
      'submission_files',
      'extracted_questions',
      'student_questions',
      'question_fingerprints',
      'lecture_records',
      'student_targets',
      'leaderboard_scores',
      'appeals',
      'audit_logs',
    ];
    for (const tbl of protectedTables) {
      expect(rlsSql).toContain(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`);
    }
    expect(rlsSql).toContain('prevent_profile_tampering');
    expect(rlsSql).toContain('estimated_question_minutes = 0');
  });
});

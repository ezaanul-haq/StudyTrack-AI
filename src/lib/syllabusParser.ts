import Papa from 'papaparse';
import { z } from 'zod';
import type { CurriculumType } from '../types/database';

const CurriculumSchema = z.enum(['ncert', 'jee', 'neet', 'school', 'other']);

export const SyllabusRowSchema = z.object({
  class_level: z.coerce.number().int().min(6).max(12),
  curriculum: z.string().transform((v) => v.trim().toLowerCase()).pipe(CurriculumSchema),
  board_or_exam: z.string().trim().min(1).default('NCERT'),
  subject: z.string().trim().min(1),
  chapter_number: z.coerce.number().int().min(1),
  chapter_title: z.string().trim().min(1),
  order_index: z.coerce.number().int().min(0).optional(),
  topics: z.array(
    z.object({
      title: z.string().trim().min(1),
      subtopics: z.array(z.string().trim().min(1)).default([]),
    })
  ).default([]),
  min_unique_questions: z.coerce.number().int().min(1).default(15),
  min_solved_ratio: z.coerce.number().min(0.1).max(1).default(0.7),
  require_difficult_question: z.boolean().default(false),
});

export type NormalizedSyllabusRow = z.infer<typeof SyllabusRowSchema>;

export interface GroupedSyllabusImport {
  class_level: number;
  curriculum: CurriculumType;
  board_or_exam: string;
  subject: string;
  chapters: Array<{
    chapter_number: number;
    title: string;
    order_index: number;
    min_unique_questions: number;
    min_solved_ratio: number;
    require_difficult_question: boolean;
    topics: Array<{ title: string; subtopics: string[] }>;
  }>;
}

export interface SyllabusParseResult {
  groups: GroupedSyllabusImport[];
  errors: string[];
  totalChapters: number;
  totalTopics: number;
}

function normalizeJsonEntry(raw: Record<string, unknown>): Record<string, unknown> {
  const topicsRaw = raw.topics ?? raw.Topics;
  let topics: Array<{ title: string; subtopics: string[] }> = [];

  if (Array.isArray(topicsRaw)) {
    topics = topicsRaw.map((t) => {
      if (typeof t === 'string') return { title: t, subtopics: [] };
      if (t && typeof t === 'object') {
        const obj = t as Record<string, unknown>;
        return {
          title: String(obj.title ?? obj.topic ?? obj.name ?? ''),
          subtopics: Array.isArray(obj.subtopics)
            ? obj.subtopics.map((s) => String(s))
            : typeof obj.subtopics === 'string'
              ? obj.subtopics.split(';').map((s) => s.trim()).filter(Boolean)
              : [],
        };
      }
      return { title: '', subtopics: [] };
    });
  } else if (typeof topicsRaw === 'string') {
    topics = topicsRaw
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((t) => ({ title: t, subtopics: [] }));
  }

  return {
    class_level: raw.class_level ?? raw.class ?? raw.Class,
    curriculum: raw.curriculum ?? raw.board ?? raw.exam ?? raw.board_or_exam ?? 'ncert',
    board_or_exam: raw.board_or_exam ?? raw['board/examination'] ?? raw.board ?? raw.exam ?? 'NCERT',
    subject: raw.subject ?? raw.Subject,
    chapter_number: raw.chapter_number ?? raw.chapter_no ?? raw.order ?? raw.chapter_ordering ?? 1,
    chapter_title: raw.chapter_title ?? raw.chapter ?? raw.Chapter,
    order_index: raw.order_index ?? raw.chapter_ordering ?? raw.chapter_number ?? 0,
    topics,
    min_unique_questions: raw.min_unique_questions ?? 15,
    min_solved_ratio: raw.min_solved_ratio ?? 0.7,
    require_difficult_question:
      raw.require_difficult_question === true || String(raw.require_difficult_question).toLowerCase() === 'true',
  };
}

function parseCsvSyllabus(csvText: string): { rows: NormalizedSyllabusRow[]; errors: string[] } {
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
  });

  const errors: string[] = [];
  if (parsed.errors.length > 0) {
    for (const e of parsed.errors) {
      errors.push(`CSV row ${e.row ?? '?'}: ${e.message}`);
    }
  }

  // Group CSV rows that represent topics/subtopics under the same chapter
  const chapterMap = new Map<string, Record<string, unknown>>();

  parsed.data.forEach((row, idx) => {
    const classLevel = row.class_level || row.class;
    const curriculum = (row.curriculum || row.board_or_exam || row.board || 'ncert').trim().toLowerCase();
    const boardOrExam = row.board_or_exam || row.board || row.exam || curriculum.toUpperCase();
    const subject = row.subject;
    const chapterTitle = row.chapter_title || row.chapter;
    const chapterNum = row.chapter_number || row.chapter_no || row.chapter_ordering || String(idx + 1);
    const topicTitle = row.topic || row.topics;
    const subtopicsStr = row.subtopics || row.subtopic || '';

    if (!classLevel || !subject || !chapterTitle) {
      errors.push(`Row ${idx + 2}: missing class, subject, or chapter.`);
      return;
    }

    const key = `${classLevel}::${curriculum}::${subject.toLowerCase()}::${chapterTitle.toLowerCase()}`;
    if (!chapterMap.has(key)) {
      chapterMap.set(key, {
        class_level: classLevel,
        curriculum,
        board_or_exam: boardOrExam,
        subject,
        chapter_number: chapterNum,
        chapter_title: chapterTitle,
        order_index: row.order_index || row.chapter_ordering || chapterNum,
        topics: [] as Array<{ title: string; subtopics: string[] }>,
        min_unique_questions: row.min_unique_questions || 15,
        min_solved_ratio: row.min_solved_ratio || 0.7,
        require_difficult_question: row.require_difficult_question === 'true',
      });
    }

    const entry = chapterMap.get(key)!;
    const topicList = entry.topics as Array<{ title: string; subtopics: string[] }>;

    if (topicTitle) {
      // Support either one topic per row or pipe-separated topics
      const splitTopics = topicTitle.split('|').map((t) => t.trim()).filter(Boolean);
      const subList = subtopicsStr.split(';').map((s) => s.trim()).filter(Boolean);
      for (const t of splitTopics) {
        const existing = topicList.find((x) => x.title.toLowerCase() === t.toLowerCase());
        if (existing) {
          for (const s of subList) {
            if (!existing.subtopics.includes(s)) existing.subtopics.push(s);
          }
        } else {
          topicList.push({ title: t, subtopics: splitTopics.length === 1 ? subList : [] });
        }
      }
    }
  });

  const rows: NormalizedSyllabusRow[] = [];
  for (const [, raw] of chapterMap) {
    const validated = SyllabusRowSchema.safeParse(raw);
    if (!validated.success) {
      errors.push(`Invalid chapter "${String(raw.chapter_title)}": ${validated.error.issues[0]?.message}`);
    } else {
      rows.push(validated.data);
    }
  }
  return { rows, errors };
}

export function parseSyllabusInput(content: string, format: 'json' | 'csv'): SyllabusParseResult {
  const errors: string[] = [];
  let rows: NormalizedSyllabusRow[] = [];

  if (format === 'json') {
    try {
      const rawJson = JSON.parse(content);
      const items: unknown[] = Array.isArray(rawJson)
        ? rawJson
        : Array.isArray(rawJson?.chapters)
          ? rawJson.chapters.map((c: Record<string, unknown>) => ({ ...rawJson, ...c }))
          : [];

      if (items.length === 0) {
        return { groups: [], errors: ['JSON must be an array of chapters or an object with a chapters array.'], totalChapters: 0, totalTopics: 0 };
      }

      items.forEach((item, idx) => {
        if (!item || typeof item !== 'object') {
          errors.push(`Item ${idx + 1}: expected an object.`);
          return;
        }
        const normalized = normalizeJsonEntry(item as Record<string, unknown>);
        const res = SyllabusRowSchema.safeParse(normalized);
        if (!res.success) {
          errors.push(`Item ${idx + 1}: ${res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')}`);
        } else {
          rows.push(res.data);
        }
      });
    } catch (err) {
      return {
        groups: [],
        errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
        totalChapters: 0,
        totalTopics: 0,
      };
    }
  } else {
    const csvRes = parseCsvSyllabus(content);
    rows = csvRes.rows;
    errors.push(...csvRes.errors);
  }

  // Group into Syllabi by (class_level, curriculum, subject)
  const groupMap = new Map<string, GroupedSyllabusImport>();
  let totalTopics = 0;

  for (const r of rows) {
    const key = `${r.class_level}::${r.curriculum}::${r.subject.toLowerCase()}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        class_level: r.class_level,
        curriculum: r.curriculum,
        board_or_exam: r.board_or_exam,
        subject: r.subject,
        chapters: [],
      });
    }
    const g = groupMap.get(key)!;
    g.chapters.push({
      chapter_number: r.chapter_number,
      title: r.chapter_title,
      order_index: r.order_index ?? r.chapter_number,
      min_unique_questions: r.min_unique_questions,
      min_solved_ratio: r.min_solved_ratio,
      require_difficult_question: r.require_difficult_question,
      topics: r.topics,
    });
    totalTopics += r.topics.length;
  }

  const groups = Array.from(groupMap.values()).map((g) => ({
    ...g,
    chapters: g.chapters.sort((a, b) => a.order_index - b.order_index || a.chapter_number - b.chapter_number),
  }));

  return {
    groups,
    errors,
    totalChapters: rows.length,
    totalTopics,
  };
}

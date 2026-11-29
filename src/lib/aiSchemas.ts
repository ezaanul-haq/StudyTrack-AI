import { z } from 'zod';

export const AiExtractedQuestionSchema = z.object({
  question_number: z.union([z.string(), z.number()]).transform((v) => String(v)).optional().default(''),
  question_text: z.string().trim().min(3),
  math_expressions: z.array(z.string()).optional().default([]),
  subject: z.string().trim().min(1).optional(),
  chapter_id: z.string().uuid().nullable().optional().default(null),
  chapter_title: z.string().trim().optional().default('unclassified'),
  topic_id: z.string().uuid().nullable().optional().default(null),
  topic_title: z.string().trim().optional().default('unclassified'),
  difficulty: z.enum(['easy', 'medium', 'difficult']),
  solution_status: z.enum(['fully_solved', 'partially_solved', 'unsolved']),
  handwriting_unclear: z.boolean().optional().default(false),
  confidence: z.number().min(0).max(1),
});

export const AiPdfAnalysisResponseSchema = z.object({
  subject: z.string().trim().min(1),
  questions: z.array(AiExtractedQuestionSchema),
  document_notes: z.string().optional().default(''),
});

export const AiLectureAnalysisResponseSchema = z.object({
  lecture_title: z.string().trim().min(2),
  subject: z.string().trim().min(1),
  platform_name: z.string().trim().nullable().optional().default(null),
  duration_minutes: z.number().int().min(1).max(600).nullable().optional().default(null),
  completion_status: z.enum(['completed', 'in_progress', 'unclear']),
  confidence: z.number().min(0).max(1),
});

export type AiPdfAnalysisResponse = z.infer<typeof AiPdfAnalysisResponseSchema>;
export type AiLectureAnalysisResponse = z.infer<typeof AiLectureAnalysisResponseSchema>;

export function parseAndValidateAiJson<T>(rawText: string, schema: z.ZodSchema<T>): { data: T | null; error: string | null } {
  // Strip optional markdown code fences if a provider wraps JSON
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    const result = schema.safeParse(parsed);
    if (!result.success) {
      return {
        data: null,
        error: `AI schema validation failed: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      };
    }
    return { data: result.data, error: null };
  } catch (err) {
    return {
      data: null,
      error: `Invalid AI JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

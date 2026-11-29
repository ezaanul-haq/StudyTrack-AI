// Shared Deno deduplication, math canonicalization, and time estimation helpers
// Mirrors src/lib/mathNormalizer.ts and src/lib/timeEstimator.ts

export type DifficultyLevel = 'easy' | 'medium' | 'difficult';
export type SolutionStatus = 'fully_solved' | 'partially_solved' | 'unsolved';
export type DedupStatus = 'unique' | 'exact_duplicate' | 'near_duplicate' | 'upgraded_completion' | 'needs_review';

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '^0', '¹': '^1', '²': '^2', '³': '^3', '⁴': '^4',
  '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9',
  '×': '*', '·': '*', '÷': '/', '−': '-', '–': '-', '—': '-',
  '≤': '<=', '≥': '>=', '≠': '!=', 'π': 'pi', 'θ': 'theta', '√': 'sqrt',
};

export function replaceMathUnicode(input: string): string {
  let out = input;
  for (const [k, v] of Object.entries(SUPERSCRIPT_MAP)) {
    out = out.split(k).join(v);
  }
  return out;
}

export function normalizeQuestionText(raw: string): string {
  let s = replaceMathUnicode(raw).toLowerCase();
  s = s.replace(/^\s*(?:q(?:uestion)?\.?\s*\d+|\(?\d+\)?[.):-])\s*/i, '');
  s = s.replace(/^(?:solve|find|evaluate|calculate|simplify|prove\s+that|show\s+that|determine)\b[:\s-]*/i, '');
  s = s.replace(/[^a-z0-9+\-*/=^<>().\s]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function canonicalizeMathExpr(expr: string): string {
  let s = replaceMathUnicode(expr).toLowerCase().replace(/\s+/g, '');
  s = s.replace(/(\d)([a-z(])/g, '$1*$2').replace(/(\))([a-z0-9(])/g, '$1*$2');
  if (s.includes('=')) {
    const parts = s.split('=');
    if (parts.length === 2) {
      const normSide = (side: string) => {
        if (!/[()]/.test(side)) {
          return side.replace(/-/g, '+-').split('+').filter(Boolean).sort().join('+').replace(/\+-/g, '-');
        }
        return side;
      };
      const lhs = normSide(parts[0]);
      const rhs = normSide(parts[1]);
      if (rhs === '0') return `${lhs}=0`;
      if (lhs === '0') return `${rhs}=0`;
      return [lhs, rhs].sort().join('=');
    }
  }
  return s;
}

const MATH_FUNCS = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'log', 'ln', 'sqrt', 'pi', 'theta', 'alpha', 'beta', 'lim', 'mod']);

function isMathToken(clean: string): boolean {
  return (
    /^[0-9().^/*+\-]+$/.test(clean) ||
    /^[0-9]*[a-zA-Z](?:\^[0-9a-zA-Z()]+)?$/.test(clean) ||
    /^[0-9a-zA-Z().^/*+\-]*[*^/+][0-9a-zA-Z().^/*+\-]+$/.test(clean) ||
    MATH_FUNCS.has(clean.toLowerCase())
  );
}

export function extractMathExpressions(raw: string): string[] {
  const normalized = replaceMathUnicode(raw);
  const out: string[] = [];
  const tokens = normalized.replace(/(<=|>=|!=|=|<|>)/g, ' $1 ').split(/\s+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    if (['=', '<=', '>=', '!=', '<', '>'].includes(tokens[i])) {
      const left: string[] = [];
      for (let l = i - 1; l >= 0; l--) {
        const clean = tokens[l].replace(/^[,;:]+|[,;:]+$/g, '');
        if (!clean || !isMathToken(clean)) break;
        left.unshift(clean);
      }
      const right: string[] = [];
      for (let r = i + 1; r < tokens.length; r++) {
        const clean = tokens[r].replace(/^[,;:]+|[,;:]+$/g, '');
        if (!clean || !isMathToken(clean)) break;
        right.push(clean);
      }
      if (left.length > 0 && right.length > 0) {
        const c = canonicalizeMathExpr(`${left.join('')}${tokens[i]}${right.join('')}`);
        if (c.length >= 3) out.push(c);
      }
    }
  }
  if (out.length === 0) {
    const terms = normalized.match(/[0-9a-zA-Z()]+(?:\^[0-9a-zA-Z()]+|[*/+-][0-9a-zA-Z()^]+)+/g);
    if (terms) {
      for (const m of terms) {
        const c = canonicalizeMathExpr(m);
        if (c.length >= 3) out.push(c);
      }
    }
  }
  return Array.from(new Set(out));
}

export function buildMathSignature(expressions: string[]): string | null {
  if (!expressions || expressions.length === 0) return null;
  return expressions.map(canonicalizeMathExpr).filter(Boolean).sort().join('||');
}

export function generateShingles(normalizedText: string, k = 3): string[] {
  const tokens = normalizedText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (tokens.length <= k) return [tokens.join(' ')];
  const set = new Set<string>();
  for (let i = 0; i <= tokens.length - k; i++) set.add(tokens.slice(i, i + k).join(' '));
  return Array.from(set);
}

export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SOLUTION_RANK: Record<SolutionStatus, number> = {
  unsolved: 1,
  partially_solved: 2,
  fully_solved: 3,
};

export interface HistoricalCandidate {
  id: string;
  normalized_fingerprint: string;
  math_signature: string | null;
  token_shingles: string[];
  best_solution_status: SolutionStatus;
  canonical_text: string;
}

export function evaluateDuplicate(
  fingerprint: string,
  mathSig: string | null,
  shingles: string[],
  status: SolutionStatus,
  history: HistoricalCandidate[]
): { status: DedupStatus; matchedId: string | null; similarity: number; previousStatus: SolutionStatus | null } {
  const exact = history.find((h) => h.normalized_fingerprint === fingerprint);
  if (exact) {
    if (SOLUTION_RANK[status] > SOLUTION_RANK[exact.best_solution_status]) {
      return { status: 'upgraded_completion', matchedId: exact.id, similarity: 1, previousStatus: exact.best_solution_status };
    }
    return { status: 'exact_duplicate', matchedId: exact.id, similarity: 1, previousStatus: exact.best_solution_status };
  }

  let best: HistoricalCandidate | null = null;
  let bestScore = 0;

  for (const h of history) {
    if (mathSig && h.math_signature && mathSig !== h.math_signature) continue;
    if (mathSig && h.math_signature && mathSig === h.math_signature) {
      const s = Math.max(0.88, 0.7 + 0.3 * jaccardSimilarity(shingles, h.token_shingles));
      if (s > bestScore) { bestScore = s; best = h; }
      continue;
    }
    const sim = jaccardSimilarity(shingles, h.token_shingles);
    if (sim > bestScore) { bestScore = sim; best = h; }
  }

  if (best && bestScore >= 0.88) {
    if (SOLUTION_RANK[status] > SOLUTION_RANK[best.best_solution_status]) {
      return { status: 'upgraded_completion', matchedId: best.id, similarity: Number(bestScore.toFixed(3)), previousStatus: best.best_solution_status };
    }
    return { status: 'near_duplicate', matchedId: best.id, similarity: Number(bestScore.toFixed(3)), previousStatus: best.best_solution_status };
  }

  if (best && bestScore >= 0.65) {
    return { status: 'needs_review', matchedId: best.id, similarity: Number(bestScore.toFixed(3)), previousStatus: best.best_solution_status };
  }

  return { status: 'unique', matchedId: null, similarity: Number(bestScore.toFixed(3)), previousStatus: null };
}

export interface BenchmarkRule {
  class_level: number;
  subject_id: string | null;
  difficulty: DifficultyLevel;
  base_minutes: number;
  partial_multiplier: number;
  unsolved_multiplier: number;
}

const DEFAULT_MINS: Record<DifficultyLevel, number> = { easy: 3, medium: 7, difficult: 15 };

export function computeQuestionCreditMinutes(
  benchmarks: BenchmarkRule[],
  classLevel: number,
  subjectId: string | null,
  difficulty: DifficultyLevel,
  status: SolutionStatus,
  dedupStatus: DedupStatus,
  previousStatus: SolutionStatus | null
): number {
  if (dedupStatus === 'exact_duplicate' || dedupStatus === 'near_duplicate' || dedupStatus === 'needs_review') {
    return 0;
  }
  const rule =
    (subjectId && benchmarks.find((b) => b.class_level === classLevel && b.subject_id === subjectId && b.difficulty === difficulty)) ||
    benchmarks.find((b) => b.class_level === classLevel && b.subject_id === null && b.difficulty === difficulty) ||
    { class_level: classLevel, subject_id: null, difficulty, base_minutes: DEFAULT_MINS[difficulty], partial_multiplier: 0.5, unsolved_multiplier: 0.15 };

  const mult = (st: SolutionStatus) => (st === 'fully_solved' ? 1 : st === 'partially_solved' ? rule.partial_multiplier : rule.unsolved_multiplier);

  if (dedupStatus === 'upgraded_completion' && previousStatus) {
    return Number((rule.base_minutes * Math.max(0, mult(status) - mult(previousStatus))).toFixed(2));
  }
  return Number((rule.base_minutes * mult(status)).toFixed(2));
}

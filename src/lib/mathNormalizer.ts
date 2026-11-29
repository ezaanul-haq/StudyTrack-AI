// Pure TypeScript normalization, mathematical expression canonicalization,
// and multi-level question deduplication engine.
// Shared logic mirrored in supabase/functions/_shared/dedup.ts.

export type SolutionStatus = 'fully_solved' | 'partially_solved' | 'unsolved';
export type DedupStatus = 'unique' | 'exact_duplicate' | 'near_duplicate' | 'upgraded_completion' | 'needs_review';

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '^0',
  '¹': '^1',
  '²': '^2',
  '³': '^3',
  '⁴': '^4',
  '⁵': '^5',
  '⁶': '^6',
  '⁷': '^7',
  '⁸': '^8',
  '⁹': '^9',
  '×': '*',
  '·': '*',
  '÷': '/',
  '−': '-',
  '–': '-',
  '—': '-',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  'π': 'pi',
  'θ': 'theta',
  'α': 'alpha',
  'β': 'beta',
  '√': 'sqrt',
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
  // Strip leading question numbers like "Q1.", "Q. 12)", "(3)", "14."
  s = s.replace(/^\s*(?:q(?:uestion)?\.?\s*\d+|\(?\d+\)?[.):-])\s*/i, '');
  // Strip common directive prefixes that vary between worksheets
  s = s.replace(/^(?:solve|find|evaluate|calculate|simplify|prove\s+that|show\s+that|determine)\b[:\s-]*/i, '');
  // Normalize whitespace & strip punctuation except math operators
  s = s.replace(/[^a-z0-9+\-*/=^<>().\s]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

const MATH_FUNCS = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'log', 'ln', 'sqrt', 'pi', 'theta', 'alpha', 'beta', 'lim', 'mod']);

function extractMathSide(tokens: string[]): string {
  // Keep math-looking tokens (digits, operators, parens, single-letter variables, or known math functions)
  const kept: string[] = [];
  for (const tok of tokens) {
    const clean = tok.replace(/^[,;:]+|[,;:]+$/g, '');
    if (!clean) continue;
    const isMath =
      /^[0-9().^/*+\-]+$/.test(clean) ||
      /^[0-9]*[a-zA-Z](?:\^[0-9a-zA-Z()]+)?$/.test(clean) ||
      /^[0-9a-zA-Z().^/*+\-]*[*^/+][0-9a-zA-Z().^/*+\-]+$/.test(clean) ||
      MATH_FUNCS.has(clean.toLowerCase());
    if (isMath) {
      kept.push(clean);
    } else if (kept.length > 0) {
      // Stop when hitting English prose if we're scanning backwards/forwards from '='
      break;
    }
  }
  return kept.join('');
}

export function extractMathExpressions(raw: string): string[] {
  const normalized = replaceMathUnicode(raw);
  const expressions: string[] = [];

  // Pad comparison operators so we can isolate math tokens immediately to the left and right
  const spaced = normalized.replace(/(<=|>=|!=|=|<|>)/g, ' $1 ');
  const tokens = spaced.split(/\s+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    if (['=', '<=', '>=', '!=', '<', '>'].includes(tokens[i])) {
      // Collect math tokens backwards from i-1
      const leftSlice: string[] = [];
      for (let l = i - 1; l >= 0; l--) {
        const clean = tokens[l].replace(/^[,;:]+|[,;:]+$/g, '');
        const isMath =
          /^[0-9().^/*+\-]+$/.test(clean) ||
          /^[0-9]*[a-zA-Z](?:\^[0-9a-zA-Z()]+)?$/.test(clean) ||
          /^[0-9a-zA-Z().^/*+\-]*[*^/+][0-9a-zA-Z().^/*+\-]+$/.test(clean) ||
          MATH_FUNCS.has(clean.toLowerCase());
        if (!isMath) break;
        leftSlice.unshift(clean);
      }
      const rightSlice = extractMathSide(tokens.slice(i + 1)).trim();
      const leftStr = leftSlice.join('');
      if (leftStr && rightSlice) {
        const cleaned = canonicalizeMathExpr(`${leftStr}${tokens[i]}${rightSlice}`);
        if (cleaned.length >= 3) expressions.push(cleaned);
      }
    }
  }

  // Fallback for standalone algebraic expressions without '='
  if (expressions.length === 0) {
    const termMatches = normalized.match(/[0-9a-zA-Z()]+(?:\^[0-9a-zA-Z()]+|[*/+-][0-9a-zA-Z()^]+)+/g);
    if (termMatches) {
      for (const m of termMatches) {
        const cleaned = canonicalizeMathExpr(m);
        if (cleaned.length >= 3) expressions.push(cleaned);
      }
    }
  }

  return Array.from(new Set(expressions));
}

export function canonicalizeMathExpr(expr: string): string {
  let s = replaceMathUnicode(expr).toLowerCase();
  // Remove spaces around operators
  s = s.replace(/\s+/g, '');
  // Normalize implicit multiplication like 5x -> 5*x, 2(x+1) -> 2*(x+1)
  s = s.replace(/(\d)([a-z(])/g, '$1*$2');
  s = s.replace(/(\))([a-z0-9(])/g, '$1*$2');

  // If equation has LHS = RHS, normalize order of additive terms on each side
  if (s.includes('=')) {
    const parts = s.split('=');
    if (parts.length === 2) {
      const normSide = (side: string) => {
        // Split top-level '+' terms (preserving '-' signs as +- prefixes)
        if (!/[()]/.test(side)) {
          const terms = side
            .replace(/-/g, '+-')
            .split('+')
            .filter(Boolean)
            .sort();
          return terms.join('+').replace(/\+-/g, '-');
        }
        return side;
      };
      const lhs = normSide(parts[0]);
      const rhs = normSide(parts[1]);
      // Canonicalize side order if symmetric (except when RHS is '0' or a single constant)
      if (rhs === '0') return `${lhs}=0`;
      if (lhs === '0') return `${rhs}=0`;
      return [lhs, rhs].sort().join('=');
    }
  }
  return s;
}

export function buildMathSignature(expressions: string[]): string | null {
  if (!expressions || expressions.length === 0) return null;
  return expressions.map(canonicalizeMathExpr).filter(Boolean).sort().join('||');
}

export function generateShingles(normalizedText: string, k = 3): string[] {
  const tokens = normalizedText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (tokens.length <= k) return [tokens.join(' ')];
  const shingles = new Set<string>();
  for (let i = 0; i <= tokens.length - k; i++) {
    shingles.add(tokens.slice(i, i + k).join(' '));
  }
  return Array.from(shingles);
}

export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface HistoricalQuestionCandidate {
  id: string;
  normalized_fingerprint: string;
  math_signature: string | null;
  token_shingles: string[];
  best_solution_status: SolutionStatus;
  canonical_text: string;
}

export interface DedupDecision {
  status: DedupStatus;
  matchedQuestionId: string | null;
  similarityScore: number;
  isUpgrade: boolean;
  reason: string;
}

const SOLUTION_RANK: Record<SolutionStatus, number> = {
  unsolved: 1,
  partially_solved: 2,
  fully_solved: 3,
};

export function evaluateQuestionDuplicate(
  candidateFingerprint: string,
  candidateMathSig: string | null,
  candidateShingles: string[],
  candidateStatus: SolutionStatus,
  history: HistoricalQuestionCandidate[]
): DedupDecision {
  // Level 2: Exact normalized text fingerprint match
  const exactMatch = history.find((h) => h.normalized_fingerprint === candidateFingerprint);
  if (exactMatch) {
    if (SOLUTION_RANK[candidateStatus] > SOLUTION_RANK[exactMatch.best_solution_status]) {
      return {
        status: 'upgraded_completion',
        matchedQuestionId: exactMatch.id,
        similarityScore: 1,
        isUpgrade: true,
        reason: `Previously ${exactMatch.best_solution_status}, upgraded to ${candidateStatus}`,
      };
    }
    return {
      status: 'exact_duplicate',
      matchedQuestionId: exactMatch.id,
      similarityScore: 1,
      isUpgrade: false,
      reason: 'Exact normalized question fingerprint match',
    };
  }

  // Level 3 & 4: Math expression signature + Token Shingle Similarity
  let bestCandidate: HistoricalQuestionCandidate | null = null;
  let bestScore = 0;

  for (const h of history) {
    // Critical anti-false-positive rule:
    // If both questions have distinct mathematical signatures, they are DIFFERENT problems
    // even if their wording ("Solve the quadratic equation") looks similar!
    if (candidateMathSig && h.math_signature && candidateMathSig !== h.math_signature) {
      continue;
    }

    if (candidateMathSig && h.math_signature && candidateMathSig === h.math_signature) {
      // Exact math signature match
      const textSim = jaccardSimilarity(candidateShingles, h.token_shingles);
      const combined = Math.max(0.88, 0.7 + 0.3 * textSim);
      if (combined > bestScore) {
        bestScore = combined;
        bestCandidate = h;
      }
      continue;
    }

    const sim = jaccardSimilarity(candidateShingles, h.token_shingles);
    if (sim > bestScore) {
      bestScore = sim;
      bestCandidate = h;
    }
  }

  if (bestCandidate && bestScore >= 0.88) {
    if (SOLUTION_RANK[candidateStatus] > SOLUTION_RANK[bestCandidate.best_solution_status]) {
      return {
        status: 'upgraded_completion',
        matchedQuestionId: bestCandidate.id,
        similarityScore: Number(bestScore.toFixed(3)),
        isUpgrade: true,
        reason: `Matched historical problem (${Math.round(bestScore * 100)}%) and upgraded completion`,
      };
    }
    return {
      status: 'near_duplicate',
      matchedQuestionId: bestCandidate.id,
      similarityScore: Number(bestScore.toFixed(3)),
      isUpgrade: false,
      reason: `High semantic/mathematical match (${Math.round(bestScore * 100)}%)`,
    };
  }

  if (bestCandidate && bestScore >= 0.65) {
    return {
      status: 'needs_review',
      matchedQuestionId: bestCandidate.id,
      similarityScore: Number(bestScore.toFixed(3)),
      isUpgrade: false,
      reason: `Borderline similarity (${Math.round(bestScore * 100)}%) — flagged for verification`,
    };
  }

  return {
    status: 'unique',
    matchedQuestionId: null,
    similarityScore: Number(bestScore.toFixed(3)),
    isUpgrade: false,
    reason: 'New unique question',
  };
}

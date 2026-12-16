// SCPI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 70 is never
// stored as 69.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };
import bank from './data/questions.json' with { type: 'json' };

export const DIMENSIONS = framework.dimensions;
export const CATEGORIES = framework.categories;
export const STATEMENTS = bank.statements;
export const ACTIVITY = bank.activity;
const IDS = DIMENSIONS.map((d) => d.id);
const ORDER = Object.fromEntries(IDS.map((id, i) => [id, i]));

export const SETTINGS = {
  minStatementsPerDimension: 8,   // of 11. Not Applicable does not count
  high: 70,                       // "high" in a pattern; a score here or above is shown in green
  low: 50,                        // "low" in a pattern is under this
  recommendations: 3,             // how many recommendations the report shows
  strongest: 2,                   // how many dimensions the "Strongest dimensions" line names
  // A pattern needs every "high" dimension at 70 or above and every "low" dimension under 50.
  patternRules: framework.patternRules,
  // Patterns are checked in this order and the first that fits is shown.
  patternOrder: framework.patternOrder,
  bands: framework.bands,
  limits: framework.limits,       // largest activity count, and days in the week
};

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const frac = (n, d = 1) => { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const mean = (fs) => { const t = fs.reduce(add, frac(0)); return frac(t.n, t.d * fs.length); };

export const cmp = (a, b) => a.n * b.d - b.n * a.d;
export const num = (f) => (f ? f.n / f.d : null);
export const atLeast = (f, x) => Boolean(f) && f.n >= x * f.d;
export const below = (f, x) => Boolean(f) && f.n < x * f.d;

/** Position of a score's label (0 = 85 and above), for picking a label or an interpretation. */
export const bandIndex = (f, s = SETTINGS) => (f ? s.bands.findIndex((x) => atLeast(f, x.min)) : -1);
/** The label for a score: 'full' for the overall score, 'short' for a dimension score. */
export const band = (f, form = 'short', s = SETTINGS) => (f ? s.bands[bandIndex(f, s)][form] : null);

/** One decimal place. Never displays a cut-off the score has not reached (69.96 shows as 69.9). */
export function display(f, s = SETTINGS) {
  if (!f) return null;
  let t = Math.round((f.n * 10) / f.d + 1e-9);
  for (const b of s.bands) if (b.min > 0 && t >= b.min * 10 && f.n < b.min * f.d) t = b.min * 10 - 1;
  return (t / 10).toFixed(1);
}

/**
 * answers: { 'SC01-Q01': 0-4 | null, ... }   null for Not Applicable or no answer
 * Returns exact fractions, or null when a score cannot be worked out:
 *   dim[dimension]  1 + 99 x (average of its answered statements / 4), from at least 8 of 11
 *   overall         the average of the five dimension scores; needs all five
 */
export function score(answers, s = SETTINGS) {
  const dim = {};
  for (const d of DIMENSIONS) {
    const v = STATEMENTS.filter((it) => it.dim === d.id).map((it) => answers[it.id]).filter((x) => x !== null && x !== undefined);
    dim[d.id] = v.length >= s.minStatementsPerDimension ? add(frac(1), frac(99 * v.reduce((t, x) => t + x, 0), 4 * v.length)) : null;
  }
  const all = IDS.map((id) => dim[id]);
  return { dim, overall: all.every(Boolean) ? mean(all) : null };
}

/** 70 or above: shown in green. */
export const favorable = (f, s = SETTINGS) => atLeast(f, s.high);

/** Up to two dimensions at 70 or above, highest first. Ties: framework order. */
export function strongest(result, s = SETTINGS) {
  return IDS.filter((id) => atLeast(result.dim[id], s.high))
    .sort((a, b) => cmp(result.dim[b], result.dim[a]) || ORDER[a] - ORDER[b]).slice(0, s.strongest);
}
/** Scored dimensions below 70, lowest first. Ties: framework order. */
const eligible = (result, s = SETTINGS) => IDS.filter((id) => below(result.dim[id], s.high))
  .sort((a, b) => cmp(result.dim[a], result.dim[b]) || ORDER[a] - ORDER[b]);

/**
 * The recommendations the report shows: [{ id, n }] with n = 0 for Recommendation 1.
 * Three or more dimensions below 70: Recommendation 1 for the three lowest. Two: Recommendation 1 for each,
 * then Recommendation 2 for the lower. One: its Recommendations 1, 2 and 3. None: an empty list.
 */
export function recommendations(result, s = SETTINGS) {
  const e = eligible(result, s);
  if (!e.length) return [];
  if (e.length >= 3) return e.slice(0, 3).map((id) => ({ id, n: 0 }));
  if (e.length === 2) return [{ id: e[0], n: 0 }, { id: e[1], n: 0 }, { id: e[0], n: 1 }];
  return [0, 1, 2].map((n) => ({ id: e[0], n }));
}
/** The dimensions the recommendations are for, in order, without repeats. */
export const roomToGrow = (result, s = SETTINGS) => [...new Set(recommendations(result, s).map((r) => r.id))];

/** Every pattern the scores match, as { P01: true, ... }. A dimension that is not scored matches nothing. */
export function matches(result, s = SETTINGS) {
  const out = {};
  for (const [p, rule] of Object.entries(s.patternRules)) {
    out[p] = rule.high.every((id) => atLeast(result.dim[id], s.high)) && rule.low.every((id) => below(result.dim[id], s.low));
  }
  return out;
}
/** The pattern the report shows: a key of report_content.patterns, or null. */
export function pattern(result, s = SETTINGS) {
  const m = matches(result, s);
  return s.patternOrder.find((p) => m[p]) || null;
}

/**
 * The activity profile from the three "how many activities" answers.
 * counts: { SH01, ME01, LO01 } whole numbers; null or undefined for a blank.
 * status 'withheld' when any is blank, 'none' when all three are 0, otherwise 'ok' with:
 *   shown        whole percentages (half up); a share above half is never 50 and one below half is never 50
 *   predominant  'SH' | 'ME' | 'LO' when that length has more than half of the activities, else null
 */
export function activity(counts) {
  const vals = CATEGORIES.map((c) => counts[c.count]);
  if (vals.some((v) => v === null || v === undefined)) return { status: 'withheld', counts: vals };
  const total = vals.reduce((a, b) => a + b, 0);
  if (total === 0) return { status: 'none', counts: vals, total };
  const shown = vals.map((v) => {
    let p = Math.floor((200 * v + total) / (2 * total));
    if (p === 50 && 2 * v > total) p = 51;
    if (p === 50 && 2 * v < total) p = 49;
    return p;
  });
  const at = vals.findIndex((v) => 2 * v > total);
  return { status: 'ok', counts: vals, total, shown, shares: vals.map((v) => (v * 100) / total), predominant: at >= 0 ? CATEGORIES[at].id : null };
}
/** Which activity paragraph the report shows: a key of report_content.activityResults, or null when shares are withheld. */
export function activityResult(counts) {
  const a = activity(counts);
  if (a.status === 'withheld') return null;
  if (a.status === 'none') return 'noActivities';
  return { SH: 'short', ME: 'medium', LO: 'long' }[a.predominant] || 'none';
}

// PTMI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 70 is never
// stored as 69.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };
import bank from './data/questions.json' with { type: 'json' };

export const DIMENSIONS = framework.dimensions;
export const MAINS = framework.mains;
export const STATEMENTS = bank.statements;
const DIM = Object.fromEntries(DIMENSIONS.map((d, i) => [d.id, { ...d, i }]));
const MAIN = Object.fromEntries(MAINS.map((m) => [m.id, m]));

export const SETTINGS = {
  minStatementsPerDimension: 3,          // of 4. Not Applicable does not count
  minDimensions: { MT: 2, PR: 3, PT: 3 }, // dimensions a main score needs
  high: 70,                              // "high" in a pattern; the preferred range for a development score starts here
  low: 50,                               // "low" in a pattern is under this; the preferred range for a frequency score is under this
  activities: 3,                         // how many activities the report shows
  favorable: 3,                          // how many dimensions the "Most favorable results" line names
  patterns: 1,                           // how many patterns the report shows
  // Patterns are checked in this order. P10 is shown only when none of the eight before it matched.
  patternOrder: ['P01', 'P02', 'P04', 'P08', 'P07', 'P09', 'P03', 'P06', 'P10', 'P05'],
  bands: framework.bands,
};

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const frac = (n, d = 1) => { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
const mean = (fs) => { const t = fs.reduce(add, frac(0)); return frac(t.n, t.d * fs.length); };

export const cmp = (a, b) => a.n * b.d - b.n * a.d;
export const num = (f) => (f ? f.n / f.d : null);
export const atLeast = (f, x) => Boolean(f) && f.n >= x * f.d;
export const below = (f, x) => Boolean(f) && f.n < x * f.d;

/** Position of a score's label (0 = 85 and above), for picking a label or an interpretation. */
export const bandIndex = (f, s = SETTINGS) => (f ? s.bands.findIndex((x) => atLeast(f, x.min)) : -1);
/** The label for a score. kind is 'frequency' or 'developmental'. */
export function band(f, kind, s = SETTINGS) {
  if (!f) return null;
  return s.bands[bandIndex(f, s)][kind];
}
export const kindOf = (id) => (DIM[id] || MAIN[id]).kind;

/** One decimal place. Never displays a cut-off the score has not reached (69.97 shows as 69.9). */
export function display(f, s = SETTINGS) {
  if (!f) return null;
  let t = Math.round((f.n * 10) / f.d + 1e-9);
  for (const b of s.bands) if (t >= b.min * 10 && f.n < b.min * f.d) t = b.min * 10 - 1;
  return (t / 10).toFixed(1);
}

/**
 * answers: { 'MT01-Q01': 0-4 | null, ... }   null for Not Applicable or no answer
 * Returns exact fractions, or null when a score cannot be worked out:
 *   dim[dimension]  the average of its answered statements x 25
 *   main[MT|PR|PT]  the average of its scored dimensions
 */
export function score(answers, s = SETTINGS) {
  const dim = {}, main = {};
  for (const d of DIMENSIONS) {
    const v = STATEMENTS.filter((it) => it.dim === d.id).map((it) => answers[it.id]).filter((x) => x !== null && x !== undefined);
    dim[d.id] = v.length >= s.minStatementsPerDimension ? frac(v.reduce((t, x) => t + x * 25, 0), v.length) : null;
  }
  for (const m of MAINS) {
    const v = m.dimensions.map((d) => dim[d]).filter(Boolean);
    main[m.id] = v.length >= s.minDimensions[m.id] ? mean(v) : null;
  }
  return { dim, main };
}

/** In the generally preferred range: under 50 for a frequency score, 70 or above for a development score. Backtasking never is. */
export function favorable(id, f, s = SETTINGS) {
  const x = DIM[id] || MAIN[id];
  if (!f || x.preferred === 'context') return false;
  return x.preferred === 'lower' ? below(f, s.low) : atLeast(f, s.high);
}

/** Room to improve on one scale: the score when lower is preferred, 100 minus the score when higher is preferred. */
const roomOf = (preferred, f) => (preferred === 'lower' ? f : sub(frac(100), f));
export const room = (id, f) => roomOf(DIM[id].preferred, f);
/** The room to improve of a dimension's main score; its own when it has no main score or the main score is not scored. */
function parentRoom(result, id) {
  const m = DIM[id].main && MAIN[DIM[id].main];
  const f = m && result.main[m.id];
  return f ? roomOf(m.preferred, f) : room(id, result.dim[id]);
}
/** The eleven ranked dimensions (not Backtasking) that have a score. */
const ranked = (result) => DIMENSIONS.filter((d) => d.preferred !== 'context' && result.dim[d.id]).map((d) => d.id);

/**
 * The activities the report shows: [{ id, n }] with n = 0 for Activity 1 and 1 for Activity 2.
 * Activity 1 for each of the three dimensions with the most room to improve, leaving out any in the preferred range.
 * Ties: more room on the main score first, then framework order. With one or two such dimensions,
 * Activity 2 is added for the first, then the second. Empty when every dimension is in the preferred range.
 */
export function activities(result, s = SETTINGS) {
  const elig = ranked(result).filter((id) => !favorable(id, result.dim[id], s))
    .sort((a, b) => cmp(room(b, result.dim[b]), room(a, result.dim[a])) || cmp(parentRoom(result, b), parentRoom(result, a)) || DIM[a].i - DIM[b].i)
    .slice(0, s.activities);
  const out = elig.map((id) => ({ id, n: 0 }));
  for (const id of elig) { if (out.length >= s.activities) break; out.push({ id, n: 1 }); }
  return out.slice(0, s.activities);
}
/** The dimensions the activities are for, in order, without repeats. */
export const roomToImprove = (result, s = SETTINGS) => [...new Set(activities(result, s).map((a) => a.id))];

/** Up to three dimensions in the preferred range, least room to improve first. Ties: less room on the main score, then framework order. */
export function mostFavorable(result, s = SETTINGS) {
  return ranked(result).filter((id) => favorable(id, result.dim[id], s))
    .sort((a, b) => cmp(room(a, result.dim[a]), room(b, result.dim[b])) || cmp(parentRoom(result, a), parentRoom(result, b)) || DIM[a].i - DIM[b].i)
    .slice(0, s.favorable);
}

/** Every pattern the scores match, as { P01: true, ... }. High is 70 or above, low is under 50; a score that is not scored matches nothing. */
export function matches(result, s = SETTINGS) {
  const D = result.dim, M = result.main;
  const hi = (f) => atLeast(f, s.high), lo = (f) => below(f, s.low);
  return {
    P01: hi(M.PT) && hi(M.PR),
    P02: hi(M.PT) && hi(D.MT02),
    P03: lo(M.PT) && lo(M.PR),
    P04: hi(D.PR03) && hi(D.MT02),
    P05: hi(D.MT03) && lo(M.MT),
    P06: hi(D.MT03) && hi(M.MT),
    P07: hi(D.PT02) && lo(D.PT01),
    P08: hi(D.PR04) && hi(D.PR01),
    P09: hi(D.PT01) && lo(D.PT04),
    P10: lo(M.MT) && lo(M.PR) && hi(M.PT),
  };
}
/** The patterns the report shows: keys of report_content.patterns, at most SETTINGS.patterns of them. */
export function patterns(result, s = SETTINGS) {
  const m = matches(result, s);
  const at10 = s.patternOrder.indexOf('P10');
  const blocked = s.patternOrder.slice(0, at10).some((p) => m[p]);
  return s.patternOrder.filter((p) => m[p] && !(p === 'P10' && blocked)).slice(0, s.patterns);
}

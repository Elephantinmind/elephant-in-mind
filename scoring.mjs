// CTPSI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 85 is never
// stored as 84.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };
import bank from './data/questions.json' with { type: 'json' };

export const DOMAINS = framework.domains.map((d) => d.id);
export const COMPETENCIES = framework.competencies.map((c) => ({ id: c.id, name: c.name, domain: c.domain }));
export const SCENARIOS = bank.scenarios;
export const STATEMENTS = bank.statements;

export const SETTINGS = {
  minScenariosPerCompetency: 3, // of 4. The site requires every scenario; the paper version allows one blank per competency
  minStatementsPerDomain: 2,    // of 3. Not Applicable does not count
  apart: [100, 3],              // a domain is named when highest minus lowest is at least this: 33.33, four questions of twelve
  evenHighFrom: 70,             // an even profile is "strong" when all three main scores are at or above this
  evenLowBelow: 50,             // an even profile is "building" when all three main scores are below this
  compareGap: 25,               // reported behavior is "higher" or "lower" at this gap or more
  activities: 3,                // how many activities the report shows
  bands: framework.labels.map((l) => ({ min: l.min, name: l.name })),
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

/** The label for a main score. */
export function band(f, s = SETTINGS) {
  if (!f) return null;
  const b = s.bands.find((x) => atLeast(f, x.min));
  return b ? b.name : null;
}
/** Position of a score's label in framework.labels (0 = highest), for picking an interpretation. */
export const bandIndex = (f, s = SETTINGS) => (f ? s.bands.findIndex((x) => atLeast(f, x.min)) : -1);

/** One decimal place. Never displays a cut-off the score has not reached (84.98 shows as 84.9). */
export function display(f, s = SETTINGS) {
  if (!f) return null;
  let t = Math.round((f.n * 10) / f.d + 1e-9);
  for (const b of s.bands) if (t >= b.min * 10 && f.n < b.min * f.d) t = b.min * 10 - 1;
  return (t / 10).toFixed(1);
}

/**
 * answers: {
 *   stmt: { CT01: 0-4 | null, ... }                one per competency, null for Not Applicable
 *   sj:   { 'CT01-S01': option index 0-3 | null }  one per scenario, null for no answer
 * }
 * Returns exact fractions (or null when a score cannot be worked out):
 *   comp[competency] = { best, answered, f }   best-fitting responses, scenarios answered, score
 *   dom[domain]      main score
 *   reported[domain] reported-behavior score
 *   diff[domain]     reported minus main
 */
export function score(answers, s = SETTINGS) {
  const comp = {}, dom = {}, reported = {}, diff = {};
  for (const c of COMPETENCIES) {
    const picked = SCENARIOS.filter((q) => q.comp === c.id).map((q) => ({ q, i: answers.sj[q.id] })).filter((x) => x.i !== null && x.i !== undefined);
    const best = picked.filter((x) => x.q.options[x.i].score === 100).length;
    comp[c.id] = { best, answered: picked.length, f: picked.length >= s.minScenariosPerCompetency ? frac(100 * best, picked.length) : null };
  }
  for (const d of framework.domains) {
    const v = d.competencies.map((c) => comp[c].f);
    dom[d.id] = v.every(Boolean) ? mean(v) : null;
    const st = d.competencies.map((c) => answers.stmt[c]).filter((x) => x !== null && x !== undefined);
    reported[d.id] = st.length >= s.minStatementsPerDomain ? frac(st.reduce((t, x) => t + x * 25, 0), st.length) : null;
    diff[d.id] = dom[d.id] && reported[d.id] ? sub(reported[d.id], dom[d.id]) : null;
  }
  return { comp, dom, reported, diff };
}

/**
 * The pattern shown under "What stands out": a key of report_content.patterns, or null without three main scores.
 * EVEN-HIGH, EVEN-LOW, EVEN-MID when highest and lowest are closer than SETTINGS.apart;
 * otherwise LOW-<domain> when the lowest sits at least as far from the middle score as the highest does, else HIGH-<domain>.
 */
export function pattern(result, s = SETTINGS) {
  const v = framework.domains.map((d, i) => ({ id: d.id, i, f: result.dom[d.id] }));
  if (!v.every((x) => x.f)) return null;
  v.sort((x, y) => cmp(y.f, x.f) || x.i - y.i);
  const [a, b, c] = v;
  if (cmp(sub(a.f, c.f), frac(s.apart[0], s.apart[1])) < 0) {
    if (atLeast(c.f, s.evenHighFrom)) return 'EVEN-HIGH';
    if (below(a.f, s.evenLowBelow)) return 'EVEN-LOW';
    return 'EVEN-MID';
  }
  return cmp(sub(b.f, c.f), sub(a.f, b.f)) >= 0 ? `LOW-${c.id}` : `HIGH-${a.id}`;
}

/** 'Reported higher', 'Reported lower', 'In line' or null for each domain. */
export function comparison(result, s = SETTINGS) {
  const out = {};
  for (const d of DOMAINS) {
    const f = result.diff[d];
    out[d] = !f ? null : atLeast(f, s.compareGap) ? 'Reported higher' : cmp(f, frac(-s.compareGap)) <= 0 ? 'Reported lower' : 'In line';
  }
  return out;
}

/** Competencies in order from lowest score. Ties: the lower main score of the parent domain first, then framework order. */
export function lowest(result) {
  return COMPETENCIES.map((c, i) => ({ ...c, i, ...result.comp[c.id] })).filter((x) => x.f).sort((x, y) => {
    const c1 = cmp(x.f, y.f);
    if (c1) return c1;
    const dx = result.dom[x.domain], dy = result.dom[y.domain];
    if (dx && dy) { const c2 = cmp(dx, dy); if (c2) return c2; }
    else if (!dx !== !dy) return dx ? 1 : -1; // a domain with no main score comes first
    return x.i - y.i;
  });
}

/**
 * The activities the report shows: [{ id, n }] with n = 0 for Activity 1 and 1 for Activity 2.
 * Activity 1 for each of the three lowest competencies below 100. With fewer than three such
 * competencies, Activity 2 is added for the lowest, then the next. Empty when every competency is at 100.
 */
export function activities(result, s = SETTINGS) {
  const low = lowest(result).filter((x) => below(x.f, 100)).slice(0, s.activities);
  const out = low.map((x) => ({ id: x.id, n: 0 }));
  for (const x of low) { if (out.length >= s.activities) break; out.push({ id: x.id, n: 1 }); }
  return out.slice(0, s.activities);
}

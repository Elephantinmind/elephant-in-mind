// PCNI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 85 is never
// stored as 84.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };
import bank from './data/questions.json' with { type: 'json' };

export const APPROACHES = framework.approaches.map((a) => a.id);
export const COMPETENCIES = framework.competencies.map((c) => c.id);
export const SUBS = framework.competencies.flatMap((c) => c.subs.map((s) => ({ id: s.id, name: s.name, competency: c.id })));
export const DIMENSIONS = framework.dimensions.map((d) => d.id);
export const SCENARIOS = bank.scenarios;

export const SETTINGS = {
  minPerContext: 2,        // of 3 statements, for an everyday or a heated score
  minItemsPerSub: 3,       // of 4 statements
  minSubsPerCompetency: 2, // of 3 subcompetencies
  weightNav: 80,           // overall = 80% navigation + 20% situational judgment
  weightSJ: 20,
  shiftSteps: 4,           // heated total minus everyday total (each 0 to 12) of 4 or more steps, 33.3 points, names a change
  strengthFrom: 70,        // "high" for strength lines, Start here and pattern prompts
  lowBelow: 50,            // "low" for pattern prompts
  planSize: 3,             // the plan is built from this many of the lowest subcompetencies
  maxPatterns: 2,
  bands: framework.labels.map((l) => ({ min: l.min, nav: l.nav, use: l.use })),
};

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const frac = (n, d = 1) => { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
const scale = (a, k, d = 1) => frac(a.n * k, a.d * d);
const mean = (fs) => { const t = fs.reduce(add, frac(0)); return frac(t.n, t.d * fs.length); };
const meanOf = (vals, min) => {
  const v = vals.filter((x) => x !== null && x !== undefined);
  return v.length < min ? null : frac(v.reduce((t, x) => t + x * 25, 0), v.length);
};

export const cmp = (a, b) => a.n * b.d - b.n * a.d;
export const num = (f) => (f ? f.n / f.d : null);
export const atLeast = (f, x) => Boolean(f) && f.n >= x * f.d;
export const below = (f, x) => Boolean(f) && f.n < x * f.d;

/** The label for a score: kind 'nav' (navigation, situational judgment, overall) or 'use' (approaches). */
export function band(f, kind = 'nav', s = SETTINGS) {
  if (!f) return null;
  const b = s.bands.find((x) => atLeast(f, x.min));
  return b ? b[kind] : null;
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
 *   approach: { CA01: { E: [0-4 | null x3], H: [0-4 | null x3] }, ... },
 *   nav:      { AW01: [0-4 | null x4], ... },
 *   sj:       { 'SJ01-Q01': option index 0-3 | null, ... }
 * }
 */
export function score(answers, s = SETTINGS) {
  const approach = {};
  for (const id of APPROACHES) {
    const e = meanOf(answers.approach[id].E, s.minPerContext);
    const h = meanOf(answers.approach[id].H, s.minPerContext);
    const diff = e && h ? sub(h, e) : null;
    const big = diff ? Math.abs(diff.n) * 3 >= s.shiftSteps * 25 * diff.d : false;
    approach[id] = { everyday: e, heated: h, score: e && h ? mean([e, h]) : null, diff, change: !diff ? null : !big ? 'same' : diff.n > 0 ? 'more' : 'less' };
  }
  const subs = {}, comp = {};
  for (const c of framework.competencies) {
    for (const x of c.subs) subs[x.id] = meanOf(answers.nav[x.id], s.minItemsPerSub);
    const have = c.subs.map((x) => subs[x.id]).filter(Boolean);
    comp[c.id] = have.length >= s.minSubsPerCompetency ? mean(have) : null;
  }
  const allComp = COMPETENCIES.map((c) => comp[c]);
  const nav = allComp.every(Boolean) ? mean(allComp) : null;

  const points = {}, dim = {};
  for (const q of SCENARIOS) {
    const i = answers.sj[q.id];
    points[q.id] = i === null || i === undefined ? null : frac(q.options[i].score);
  }
  for (const d of DIMENSIONS) {
    const v = SCENARIOS.filter((q) => q.dimension === d).map((q) => points[q.id]);
    dim[d] = v.length && v.every(Boolean) ? mean(v) : null;
  }
  const allPoints = SCENARIOS.map((q) => points[q.id]);
  const sj = allPoints.every(Boolean) ? mean(allPoints) : null;
  const overall = nav && sj ? scale(add(scale(nav, s.weightNav), scale(sj, s.weightSJ)), 1, 100) : null;
  return { approach, subs, comp, nav, dim, sj, overall };
}

/** Subcompetencies ordered for the highest ('top') or lowest ('bottom') list. Ties: parent competency score, then framework order. */
export function rank(result, direction = 'top') {
  const sign = direction === 'top' ? -1 : 1;
  return SUBS.map((x, i) => ({ ...x, i, f: result.subs[x.id] })).filter((x) => x.f).sort((a, b) => {
    const c1 = sign * cmp(a.f, b.f);
    if (c1) return c1;
    const ca = result.comp[a.competency], cb = result.comp[b.competency];
    if (ca && cb) { const c2 = sign * cmp(ca, cb); if (c2) return c2; }
    return a.i - b.i;
  });
}
/** The three shown, plus any others with the same score as third place. */
export function topList(result, direction) {
  const order = rank(result, direction);
  const three = order.slice(0, 3);
  const same = three.length === 3 ? order.slice(3).filter((x) => cmp(x.f, three[2].f) === 0) : [];
  return { three, same };
}
/** The plan: the lowest subcompetencies, lowest first, leaving out any at or above strengthFrom. */
export const planSubs = (result, s = SETTINGS) => rank(result, 'bottom').slice(0, s.planSize).filter((x) => !atLeast(x.f, s.strengthFrom));
/** Subcompetencies that show a strength line: the three highest, when at or above strengthFrom. */
export const strengthSubs = (result, s = SETTINGS) => rank(result, 'top').slice(0, 3).filter((x) => atLeast(x.f, s.strengthFrom)).map((x) => x.id);

/** Approaches whose counter-move is marked "Start here": those at or above strengthFrom, or the highest if none is. */
export function startHere(result, s = SETTINGS) {
  const scored = APPROACHES.filter((id) => result.approach[id].score);
  const high = scored.filter((id) => atLeast(result.approach[id].score, s.strengthFrom));
  if (high.length || !scored.length) return high;
  const best = scored.reduce((m, id) => (cmp(result.approach[id].score, m) > 0 ? result.approach[id].score : m), result.approach[scored[0]].score);
  return scored.filter((id) => cmp(result.approach[id].score, best) === 0);
}

/** Indexes into report_content.patterns that apply: first score high, second score low. At most maxPatterns. */
export function patterns(result, s = SETTINGS) {
  const get = (kind, id) => (kind === 'approach' ? result.approach[id].score : kind === 'sub' ? result.subs[id] : kind === 'comp' ? result.comp[id] : kind === 'dim' ? result.dim[id] : kind === 'sj' ? result.sj : result.nav);
  return framework.patterns.map(([k1, id1, k2, id2], i) => (atLeast(get(k1, id1), s.strengthFrom) && below(get(k2, id2), s.lowBelow) ? i : -1)).filter((i) => i >= 0).slice(0, s.maxPatterns);
}

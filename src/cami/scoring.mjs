// CAMI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 85 is never
// stored as 84.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };
import bank from './data/questions.json' with { type: 'json' };

export const DOMAINS = framework.domains.map((d) => d.id);
export const COMPETENCIES = framework.competencies.map((c) => c.id);
export const SUBS = framework.competencies.flatMap((c) => c.subs.map((s) => ({ id: s.id, name: s.name, competency: c.id })));
export const SCENARIOS = bank.scenarios;

export const SETTINGS = {
  minItemsPerSub: 3,        // of 4 statements
  minSubsPerCompetency: 3,  // of 4 subcompetencies
  minScenariosPerCompetency: 4, // of 4. The site requires every scenario; the paper version allows 3
  weightBehavioral: 80,     // competency = 80% behavioral + 20% situational
  weightSituational: 20,
  strengthFrom: 70,         // "high" for strength lines and reflection prompts; the plan leaves out scores at or above this
  lowBelow: 50,             // "low" for reflection prompts
  planSize: 3,              // the plan is built from this many of the lowest subcompetencies
  maxPatterns: 2,
  bands: framework.labels.map((l) => ({ min: l.min, name: l.name })),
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

/** The label for a score. */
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
 *   stmt: { CA01: [0-4 | null x4], ... },         one list per subcompetency, null for Not Applicable
 *   sj:   { 'CA01-S01': option index 0-3 | null }  one per scenario
 * }
 * Returns exact fractions (or null when a score cannot be worked out):
 *   subs[sub], beh[comp], sit[comp], comp[comp], dom[domain], overall, overallBeh, overallSit, points[scenario]
 */
export function score(answers, s = SETTINGS) {
  const subs = {}, beh = {}, sit = {}, comp = {}, points = {};
  for (const q of SCENARIOS) {
    const i = answers.sj[q.id];
    points[q.id] = i === null || i === undefined ? null : frac(q.options[i].score);
  }
  for (const c of framework.competencies) {
    for (const x of c.subs) subs[x.id] = meanOf(answers.stmt[x.id] || [], s.minItemsPerSub);
    const have = c.subs.map((x) => subs[x.id]).filter(Boolean);
    beh[c.id] = have.length >= s.minSubsPerCompetency ? mean(have) : null;
    const pts = SCENARIOS.filter((q) => q.comp === c.id).map((q) => points[q.id]).filter(Boolean);
    sit[c.id] = pts.length >= s.minScenariosPerCompetency ? mean(pts) : null;
    comp[c.id] = beh[c.id] && sit[c.id] ? scale(add(scale(beh[c.id], s.weightBehavioral), scale(sit[c.id], s.weightSituational)), 1, 100) : null;
  }
  const dom = {};
  for (const d of framework.domains) {
    const v = d.competencies.map((c) => comp[c]);
    dom[d.id] = v.every(Boolean) ? mean(v) : null;
  }
  const all = (m) => { const v = COMPETENCIES.map((c) => m[c]); return v.every(Boolean) ? mean(v) : null; };
  return { subs, beh, sit, comp, dom, overall: all(comp), overallBeh: all(beh), overallSit: all(sit), points };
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

/** Indexes into report_content.patterns that apply: first score high, second score low. The widest gaps first, at most maxPatterns. */
export function patterns(result, s = SETTINGS) {
  const get = (kind, id) => (kind === 'sub' ? result.subs[id] : kind === 'comp' ? result.comp[id] : kind === 'dom' ? result.dom[id] : kind === 'osit' ? result.overallSit : result.overallBeh);
  return framework.patterns
    .map(([k1, id1, k2, id2], i) => ({ i, a: get(k1, id1), b: get(k2, id2) }))
    .filter((x) => atLeast(x.a, s.strengthFrom) && below(x.b, s.lowBelow))
    .map((x) => ({ i: x.i, gap: sub(x.a, x.b) }))
    .sort((x, y) => cmp(y.gap, x.gap) || x.i - y.i)
    .slice(0, s.maxPatterns)
    .map((x) => x.i);
}

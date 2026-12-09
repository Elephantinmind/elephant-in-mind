// EIDI scoring rules. Dependency-free. Every cutoff is in SETTINGS.
// Scores are kept as exact fractions, so a score that is exactly 85 is never
// stored as 84.999... and given the wrong label.
import framework from './data/framework.json' with { type: 'json' };

export const COMPETENCIES = framework.competencies.map((c) => c.id);
export const SUBS = framework.competencies.flatMap((c) => c.subs.map((s) => ({ id: s.id, competency: c.id })));

export const SETTINGS = {
  minItemsPerSub: 4,       // of 5 statements
  minSubsPerCompetency: 3, // of 4 subcompetencies
  strengthFrom: 70,        // a subcompetency at or above this shows its strength line; below it, its activities
  planSize: 3,             // the plan is built from this many of the lowest subcompetencies
  bands: framework.labels.map((l) => ({ min: l.min, name: l.name, key: l.key })),
};

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const frac = (n, d = 1) => { const g = gcd(n, d); return { n: n / g, d: d / g }; };
const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const mean = (fs) => { const t = fs.reduce(add, frac(0)); return frac(t.n, t.d * fs.length); };

export const cmp = (a, b) => a.n * b.d - b.n * a.d;
export const num = (f) => (f ? f.n / f.d : null);
export const atLeast = (f, x) => f.n >= x * f.d;

/** The label for a score, as { min, name, key }, or null if there is no score. */
export function band(f, s = SETTINGS) {
  if (!f) return null;
  return s.bands.find((b) => atLeast(f, b.min)) || null;
}

/** One decimal place. Never shows a cutoff the score has not reached. */
export function display(f, s = SETTINGS) {
  if (!f) return null;
  let tenths = Math.round((f.n * 10) / f.d + 1e-9);
  for (const b of s.bands) if (tenths >= b.min * 10 && !atLeast(f, b.min)) tenths = b.min * 10 - 1;
  return (tenths / 10).toFixed(1);
}

/**
 * answers: { [subId]: Array<number|null> } with one entry per statement,
 * 0 (Never) to 4 (Almost Always), or null for Not Applicable.
 */
export function score(answers, s = SETTINGS) {
  const sub = {}, comp = {};
  for (const x of SUBS) {
    const valid = (answers[x.id] || []).filter((v) => v !== null && v !== undefined);
    sub[x.id] = valid.length < s.minItemsPerSub ? null : frac(valid.reduce((t, v) => t + v * 25, 0), valid.length);
  }
  for (const c of COMPETENCIES) {
    const have = SUBS.filter((x) => x.competency === c).map((x) => sub[x.id]).filter(Boolean);
    comp[c] = have.length >= s.minSubsPerCompetency ? mean(have) : null;
  }
  const all = COMPETENCIES.map((c) => comp[c]);
  return { sub, comp, overall: all.every(Boolean) ? mean(all) : null };
}

/**
 * Scored subcompetencies in rank order. direction: 'top' (highest first) or 'bottom' (lowest first).
 * Ties: by the parent competency's score, then by framework order.
 */
export function rank(result, direction = 'top') {
  const sign = direction === 'top' ? -1 : 1;
  return SUBS.map((x, i) => ({ ...x, i, f: result.sub[x.id] })).filter((x) => x.f).sort((a, b) => {
    const c1 = sign * cmp(a.f, b.f);
    if (c1) return c1;
    const ca = result.comp[a.competency], cb = result.comp[b.competency];
    if (ca && cb) { const c2 = sign * cmp(ca, cb); if (c2) return c2; }
    return a.i - b.i;
  });
}

/** The three listed, plus any others with the same score as third place. */
export function topList(result, direction) {
  const order = rank(result, direction);
  const three = order.slice(0, 3);
  const same = three.length === 3 ? order.slice(3).filter((x) => cmp(x.f, three[2].f) === 0) : [];
  return { three, same };
}

/** Subcompetencies the 90-day plan covers: the lowest few, leaving out any at or above the strength mark. */
export function planSubs(result, s = SETTINGS) {
  return rank(result, 'bottom').slice(0, s.planSize).filter((x) => !atLeast(x.f, s.strengthFrom));
}

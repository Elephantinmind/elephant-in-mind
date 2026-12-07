// DISC assessment scoring. Pure functions, no dependencies: runs in Node and in the browser.
// Every cutoff lives in SETTINGS so it can be changed without touching the logic.

export const LETTERS = ['D', 'I', 'S', 'C'];
export const NEIGHBORS = { D: ['I', 'C'], I: ['D', 'S'], S: ['I', 'C'], C: ['S', 'D'] };
export const OPPOSITE = { D: 'S', S: 'D', I: 'C', C: 'I' };
export const WHEEL = ['D', 'DI', 'ID', 'I', 'IS', 'SI', 'S', 'SC', 'CS', 'C', 'CD', 'DC'];
export const ITEMS_PER_FRAME = 40;

export const SETTINGS = {
  primaryMin: 14,   // highest count must reach this, else Level
  bunchGap: 3,      // highest must lead the third-highest by this much, else Level
  secondMin: 11,    // a neighbor needs this many to become the second letter
  leanGap: 2,       // ...and must beat the other neighbor by this much
  oneLetter: [20, 26],  // matched answers: Medium from, High from
  twoLetter: [30, 35],
  shiftCuts: [20, 30],  // Aligned up to, Moderate up to
};

/** Count picks per letter. answers: array of 'D' | 'I' | 'S' | 'C'. */
export function tally(answers) {
  const sc = { D: 0, I: 0, S: 0, C: 0 };
  for (const a of answers) sc[a] += 1;
  return sc;
}

/** Returns { style, mixed }. style is one of the 12 styles or 'Level'. */
export function classify(sc, cfg = SETTINGS) {
  const order = [...LETTERS].sort((a, b) => sc[b] - sc[a] || LETTERS.indexOf(a) - LETTERS.indexOf(b));
  const vals = order.map((L) => sc[L]);
  const top = vals[0];
  if (top < cfg.primaryMin) return { style: 'Level', mixed: false };
  if (top - vals[2] < cfg.bunchGap) return { style: 'Level', mixed: false };
  const leaders = LETTERS.filter((L) => sc[L] === top);
  if (leaders.length === 2) {
    const [a, b] = leaders;
    if (OPPOSITE[a] === b) return { style: 'Level', mixed: false };
    const otherA = NEIGHBORS[a].find((n) => n !== b);
    const otherB = NEIGHBORS[b].find((n) => n !== a);
    if (sc[otherA] > sc[otherB]) return { style: a + b, mixed: false };
    if (sc[otherB] > sc[otherA]) return { style: b + a, mixed: false };
    return { style: a + b, mixed: false };
  }
  const P = leaders[0];
  const [n1, n2] = NEIGHBORS[P];
  const [hi, lo] = sc[n1] >= sc[n2] ? [n1, n2] : [n2, n1];
  const mixed = sc[OPPOSITE[P]] >= cfg.secondMin;
  if (sc[hi] >= cfg.secondMin && sc[hi] - sc[lo] >= cfg.leanGap) return { style: P + hi, mixed };
  return { style: P, mixed };
}

/** Returns { band, matched }. band is 'High' | 'Medium' | 'Low', or null for Level. */
export function strength(sc, style, mixed, cfg = SETTINGS) {
  if (style === 'Level') return { band: null, matched: null };
  const matched = [...style].reduce((n, L) => n + sc[L], 0);
  const [med, high] = style.length === 1 ? cfg.oneLetter : cfg.twoLetter;
  let band = matched < med ? 0 : matched < high ? 1 : 2;
  if (mixed && band > 0) band -= 1;
  return { band: ['Low', 'Medium', 'High'][band], matched };
}

/** Differential on a 0-100 scale, plus the change by letter (environmental minus foundational). */
export function differential(f, e, cfg = SETTINGS) {
  const change = {};
  let sum = 0;
  for (const L of LETTERS) {
    change[L] = e[L] - f[L];
    sum += Math.abs(change[L]);
  }
  const value = Math.floor((sum / 2 / ITEMS_PER_FRAME) * 100 + 0.5);
  const band = value <= cfg.shiftCuts[0] ? 'Aligned' : value <= cfg.shiftCuts[1] ? 'Moderate shift' : 'Substantial shift';
  return { value, band, change };
}

/** How the two styles relate: 'same' | 'neighbor' | 'different' | 'level'. */
export function compareStyles(a, b) {
  if (a === b) return 'same';
  if (a === 'Level' || b === 'Level') return 'level';
  const d = Math.abs(WHEEL.indexOf(a) - WHEEL.indexOf(b));
  return Math.min(d, 12 - d) === 1 ? 'neighbor' : 'different';
}

/** Full result for one participant from the two sets of counts. */
export function scoreAssessment(fCounts, eCounts, cfg = SETTINGS) {
  const one = (sc) => {
    const { style, mixed } = classify(sc, cfg);
    return { counts: sc, style, mixed, ...strength(sc, style, mixed, cfg) };
  };
  const foundational = one(fCounts);
  const environmental = one(eCounts);
  return {
    foundational,
    environmental,
    differential: differential(fCounts, eCounts, cfg),
    relation: compareStyles(foundational.style, environmental.style),
  };
}

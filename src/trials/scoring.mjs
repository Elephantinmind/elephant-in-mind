// The 7 Trials of Leadership: checks the typed-in scores and turns them into a profile.
// Every rule and setting comes from data/framework.json. Identical entries always give identical results.
import fw from './data/framework.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { scoreAssessment } from '../disc/scoring.mjs';

export const SETTINGS = fw.settings;
export const MEASURES = fw.measures;
export const FIELDS = fw.form.flatMap((s) => s.groups.flatMap((g) => g.fields.map((f) => ({ ...f, section: s.id }))));
const BY = Object.fromEntries(MEASURES.map((m) => [m.key, m]));
const ORDER = MEASURES.map((m) => m.key);
const SKILLS = MEASURES.filter((m) => m.kind === 'skill').map((m) => m.key);
const APPROACHES = MEASURES.filter((m) => m.family === 'appr').map((m) => m.key);
const DISC = ['D', 'I', 'S', 'C'];
const has = (v) => v !== null && v !== undefined;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
export const one = (v) => v.toFixed(1);

/** Checks every entry. Returns { errors: { key: message }, values } where a score marked "Not scored" is null. */
export function validate(entries) {
  const errors = {}, values = {};
  for (const f of FIELDS) {
    const v = entries ? entries[f.key] : undefined;
    if (f.type === 'count') {
      if (Number.isInteger(v) && v >= 0 && v <= f.max) values[f.key] = v;
      else errors[f.key] = `Enter a whole number from 0 to ${f.max}.`;
    } else if (v === null) {
      values[f.key] = null;
    } else {
      const min = f.min || 0;
      if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= 100 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6) values[f.key] = Math.round(v * 10) / 10;
      else errors[f.key] = `Enter a number from ${min} to 100, as your report shows it, or mark it Not scored.`;
    }
  }
  for (const s of fw.form) for (const g of s.groups) {
    if (!g.sum || g.fields.some((f) => errors[f.key])) continue;
    const total = g.fields.reduce((t, f) => t + values[f.key], 0);
    if (total !== g.sum) for (const f of g.fields) errors[f.key] = `These four numbers must add up to ${g.sum}. They add up to ${total}.`;
  }
  return { errors, values };
}

/** Overall scores that do not match the scores entered beneath them. These are prompts to check, not errors. */
export function warnings(v) {
  const out = [];
  const check = (name, key, parts, calc) => {
    if (!has(v[key]) || parts.some((k) => !has(v[k]))) return;
    if (Math.abs(calc() - v[key]) > SETTINGS.checkTolerance + 1e-9) out.push({ section: name, key, message: `The ${name} overall score does not match the scores entered with it. Please check these numbers against your ${name} report.` });
  };
  const m = (keys) => mean(keys.map((k) => v[k]));
  check('EIDI', 'EIDI_OV', ['IN', 'RG', 'MO', 'AT', 'CN'], () => m(['IN', 'RG', 'MO', 'AT', 'CN']));
  check('PCNI', 'PCNI_OV', ['AW', 'ER', 'CD', 'SD', 'RS', 'SJ'], () => 0.8 * m(['AW', 'ER', 'CD', 'SD', 'RS']) + 0.2 * v.SJ);
  check('CAMI', 'CAMI_OV', ['CA', 'AR', 'CP', 'EX', 'CE', 'TS'], () => m(['CA', 'AR', 'CP', 'EX', 'CE', 'TS']));
  check('SCPI', 'SCPI_OV', ['PV', 'NA', 'PP', 'PK', 'CS'], () => m(['PV', 'NA', 'PP', 'PK', 'CS']));
  return out;
}

/** DISC style, strength and differential from the eight answer counts, by the DISC assessment's own rules. */
export function discResult(v) {
  const f = Object.fromEntries(DISC.map((k) => [k, v['F_' + k]])), e = Object.fromEntries(DISC.map((k) => [k, v['E_' + k]]));
  return scoreAssessment(f, e);
}

/** The 38 scores used for matching, each in the direction where higher means more. Missing scores are null. */
export function measures(v) {
  const X = {};
  for (const k of ORDER) X[k] = has(v[k]) ? v[k] : null;
  for (const k of DISC) X[k] = v['F_' + k];
  for (const k of ['CT', 'PS', 'AI']) X[k] = (v[k] / 12) * 100;
  X.FO = has(v.DMF) ? 100 - v.DMF : null;
  X.PR = has(v.PF) ? 100 - v.PF : null;
  return X;
}

export function leans(X) {
  const Z = {};
  for (const k of DISC) Z[k] = (X[k] - fw.disc.even) / fw.disc.spread;
  const ap = APPROACHES.filter((k) => has(X[k]));
  if (ap.length) { const own = mean(ap.map((k) => X[k])); for (const k of ap) Z[k] = (X[k] - own) / fw.approachSpread; }
  const sk = SKILLS.filter((k) => has(X[k]));
  const raw = Object.fromEntries(sk.map((k) => [k, (X[k] - fw.ref[BY[k].family].ref) / fw.ref[BY[k].family].spread]));
  const own = sk.length ? mean(sk.map((k) => raw[k])) : 0;
  for (const k of sk) Z[k] = raw[k] - own;
  return Z;
}

export const level = (x) => (x >= SETTINGS.high ? 0 : x >= SETTINGS.low ? 1 : 2);
export const labelOf = (k) => BY[k].label;
/** A score as the participant's own report prints it. */
export function shown(k, X) {
  if (DISC.includes(k)) return `${X[k]} of 40 Foundational answers`;
  if (BY[k].assessment === 'CTPSI') return `${Math.round((X[k] * 12) / 100)} of 12`;
  if (k === 'FO') return `Disruptive Multitasking Frequency ${one(100 - X[k])}, where lower is better`;
  if (k === 'PR') return `Procrastination Frequency ${one(100 - X[k])}, where lower is better`;
  return one(X[k]);
}

/** Everything the report shows, from checked values. */
export function profile(values) {
  const X = measures(values), Z = leans(X);
  const skillsEntered = SKILLS.filter((k) => has(X[k])).length;
  const raw = {}, align = {};
  for (const a of fw.archetypes) {
    let present = 0, sum = 0;
    for (const [k, w] of Object.entries(a.signature)) if (k in Z) { present += w; sum += w * Z[k]; }
    if (100 - present > SETTINGS.missingWeight || present === 0) { raw[a.id] = null; align[a.id] = null; continue; }
    raw[a.id] = sum / present / a.balance;
    align[a.id] = Math.min(99, Math.max(1, Math.round(50 + SETTINGS.scale * raw[a.id])));
  }
  const ids = fw.archetypes.map((a) => a.id);
  const order = ids.filter((i) => raw[i] !== null).sort((p, q) => raw[q] - raw[p] || ids.indexOf(p) - ids.indexOf(q));
  if (skillsEntered < SETTINGS.minSkills || order.length < SETTINGS.minArchetypes) {
    return { none: true, skillsEntered, calculated: order.length };
  }
  const [primary, secondary] = order;
  const evidence = (id, n) => {
    const sig = fw.archetypes.find((a) => a.id === id).signature;
    return Object.keys(sig).filter((k) => k in Z && sig[k] * Z[k] > 0)
      .sort((p, q) => sig[q] * Z[q] - sig[p] * Z[p] || ORDER.indexOf(p) - ORDER.indexOf(q)).slice(0, n);
  };
  const pick = (keys, ok) => {
    const out = [], seen = new Set();
    for (const k of keys) {
      if (ok(X[k]) && !seen.has(BY[k].assessment)) { out.push(k); seen.add(BY[k].assessment); }
      if (out.length === 3) break;
    }
    return out;
  };
  const sk = SKILLS.filter((k) => has(X[k]));
  const strengths = pick([...sk].sort((p, q) => X[q] - X[p] || SKILLS.indexOf(p) - SKILLS.indexOf(q)), (x) => x >= SETTINGS.high);
  const quests = pick([...sk].sort((p, q) => X[p] - X[q] || SKILLS.indexOf(p) - SKILLS.indexOf(q)), (x) => x < SETTINGS.high);
  const shadows = content.arch[primary].shadows.filter((s) => has(X[s.key]) && X[s.key] < SETTINGS.shadow).slice(0, 2);
  const attrs = fw.attributes.map((a) => {
    let present = 0, sum = 0;
    for (const [k, w] of Object.entries(a.weights)) if (has(X[k])) { present += w; sum += w * X[k]; }
    return { name: a.name, value: present >= SETTINGS.attrWeight ? sum / present : null };
  });
  return {
    X, align, order, primary, secondary, blended: align[primary] - align[secondary] <= SETTINGS.blend,
    evidencePrimary: evidence(primary, 4), evidenceSecondary: evidence(secondary, 3), strengths, quests, shadows, attrs,
    notCalculated: ids.filter((i) => raw[i] === null), disc: discResult(values), values,
  };
}

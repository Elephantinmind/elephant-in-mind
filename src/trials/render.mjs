// The 7 Trials of Leadership: builds the 9-page report as HTML from a profile. The same HTML is shown on screen and printed to PDF.
import fw from './data/framework.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { level, labelOf, shown, one } from './scoring.mjs';

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function htmlPage(title, css, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}
const STD = content.std;
const ARCH = Object.fromEntries(fw.archetypes.map((a) => [a.id, { ...a, ...content.arch[a.id] }]));
const M = Object.fromEntries(fw.measures.map((m) => [m.key, m]));
const FOREST = '#1F3D2B';
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k]);

export function symbol(id, px) {
  const a = ARCH[id];
  return `<svg viewBox="0 0 200 200" width="${px}" height="${px}" role="img" aria-label="${esc(a.name)}: ${esc(a.symbolLabel)}"><circle cx="100" cy="100" r="92" fill="#fff" stroke="${FOREST}" stroke-width="6"/>`
    + `<g fill="none" stroke="#1A1A17" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" transform="translate(100 100) scale(0.84) translate(-100 -100)">${a.symbol}</g></svg>`;
}
const bar = (v) => `<div class="h7-bar"><i style="width:${Math.max(1, Math.min(100, v)).toFixed(1)}%"></i></div>`;
const first = (s) => s.split(',')[0];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function renderReport(participant, p, opts = {}) {
  const { name, date } = participant;
  const logo = opts.logo || '/assets/logo.png';
  const X = p.X, P = ARCH[p.primary], S2 = ARCH[p.secondary];
  const mast = () => `<div class="h7-mast"><span><b>${esc(STD['Report name'])}</b> &nbsp;·&nbsp; ${esc(name)} &nbsp;·&nbsp; ${esc(date)}${opts.sample ? ' &nbsp;·&nbsp; Sample report' : ''}</span><img src="${logo}" alt="Elephant in Mind"></div>`;
  const why = (keys) => `<p class="h7-lead">${esc(STD['Why this fits you'])}</p><table>${keys.map((k) => `<tr><td><b>${esc(labelOf(k))}</b></td><td class="h7-val">${esc(shown(k, X))}</td><td>${esc(cap(content.evidence[k]))}.</td></tr>`).join('')}</table>`;
  const chips = (a) => `<div class="h7-chips">${a.qualities.split(',').map((q) => `<span>${esc(cap(q.trim()))}</span>`).join('')}</div>`;
  const pages = [];

  // 1 cover
  pages.push(`<div class="h7-cover"><div><div class="h7-kick">Elephant in Mind</div><h1>${esc(STD['Report name'])}</h1><div class="h7-serif" style="font-size:13pt;color:#4a4a45">${esc(STD['Cover subtitle'])}</div><div class="h7-rule" style="margin:12px auto"></div><div style="font-size:11pt"><b>${esc(name)}</b><br>${esc(date)}${opts.sample ? '<br>Sample report' : ''}</div></div>
<div>${symbol(P.id, 290)}<div class="h7-kick" style="margin-top:14px">Your Hero Archetype</div><div class="h7-big">The ${esc(P.name)}</div><div style="color:${FOREST};font-weight:600;font-size:14pt">${esc(P.title)}</div><div class="h7-motto">${esc(P.motto)}</div></div>
<div><div style="display:flex;gap:12px;align-items:center;justify-content:center">${symbol(S2.id, 62)}<div style="text-align:left"><div class="h7-kick">Your Secondary Archetype</div><b style="font-size:12.5pt">The ${esc(S2.name)}</b>, ${esc(S2.title)}</div></div>
<div style="margin-top:18px;display:flex;gap:10px;align-items:center;justify-content:center;color:#4a4a45;font-size:9pt"><img src="${logo}" width="34" height="34" alt="Elephant in Mind"><span class="h7-serif" style="font-style:italic">${esc(STD['Cover line'])}</span></div></div></div>`);

  // 2 summary
  const names = { P: P.name, PT: P.title, S: S2.name, ST: S2.title };
  const result = fill(STD[p.blended ? 'Result: blended profile' : 'Result'], names);
  const combine = fill(STD['Result: how they combine'], { ...names, qualities: P.qualities.toLowerCase(), adds: S2.adds });
  const scored = p.attrs.filter((a) => a.value !== null);
  const topAttr = [...scored].sort((a, b) => b.value - a.value)[0];
  const s1 = p.strengths[0], q1 = p.quests[0];
  const tile = (n, main, sub, page) => `<div class="h7-panel h7-tile"><div class="h7-kick">${esc(STD[`Where to start ${n}: label`])}</div><b style="font-size:13pt">${esc(main)}</b><div style="font-weight:600">${esc(sub)}</div><div class="h7-small" style="margin-top:5px">${esc(STD[`Where to start ${n}: what it is`])}</div><div class="h7-pgref">See page ${page}</div></div>`;
  const tiles = tile(1, topAttr ? topAttr.name : 'None listed', topAttr ? `${one(topAttr.value)} out of 100` : '', 6)
    + tile(2, s1 ? M[s1].short : 'None listed', s1 ? `${M[s1].assessment}, ${first(shown(s1, X))}` : '', 6)
    + tile(3, q1 ? content.quest[q1].title : 'None listed', q1 ? `${M[q1].short} (${M[q1].assessment})` : '', 8);
  pages.push(`${mast()}<h2>Your leadership summary</h2><div class="h7-rule"></div><p>${esc(STD.Introduction)}</p>
<div class="h7-panel" style="margin:12px 0;display:flex;gap:16px;align-items:center">${symbol(P.id, 96)}<div><p style="font-size:11.5pt"><b>${esc(result)}</b></p><p style="margin:0">${esc(combine)}</p></div>${symbol(S2.id, 64)}</div>
<h3>Where to start</h3><p class="h7-lead">${esc(STD['Where to start: lead'])}</p><div class="h7-grid3">${tiles}</div><h3>How to read this report</h3><ul><li>${esc(STD['How to read: shape'])}</li><li>${esc(STD['How to read: value'])}</li><li>${esc(STD['How to read: snapshot'])}</li></ul>
<h3>What is inside</h3><table class="h7-tight"><tr><td class="h7-val">Pages 3 and 4</td><td>Your Hero Archetype and your Secondary Archetype, with the results behind each.</td></tr><tr><td class="h7-val">Page 5</td><td>Your alignment with all thirteen archetypes.</td></tr><tr><td class="h7-val">Page 6</td><td>Your five Leadership Attributes and your three Heroic Attributes.</td></tr><tr><td class="h7-val">Page 7</td><td>Your headline results from the seven trials.</td></tr><tr><td class="h7-val">Page 8</td><td>Your Growth Quests and a plan to write on.</td></tr><tr><td class="h7-val">Page 9</td><td>A short description of all thirteen archetypes.</td></tr></table>`);

  // 3 primary
  const shadows = p.shadows.length
    ? `<div class="h7-grid2">${p.shadows.map((s) => `<div class="h7-panel"><b>${esc(s.title)}</b><div>${esc(s.text)}</div><div class="h7-small">Based on: ${esc(labelOf(s.key))}, ${esc(shown(s.key, X))}</div></div>`).join('')}</div>`
    : `<p><b>${esc(STD['Shadow Traits: none'])}</b></p>`;
  const hero = (a, px) => `<div class="h7-hero" style="margin:8px 0 12px">${symbol(a.id, px)}<div><div class="h7-t h7-serif">The ${esc(a.name)}</div><div class="h7-s">${esc(a.title)}</div><div class="h7-motto">${esc(a.motto)}</div></div></div><p style="font-size:11pt">${esc(a.description)}</p><p>${esc(a.best)}</p>`;
  pages.push(`${mast()}<div class="h7-kick">Your Hero Archetype · alignment ${p.align[P.id]}</div>${hero(P, 150)}<h3>Core qualities</h3>${chips(P)}<h3>Why this fits you</h3>${why(p.evidencePrimary)}<h3>Your Shadow Traits</h3><p class="h7-lead">${esc(STD['Shadow Traits'])}</p>${shadows}`);

  // 4 secondary
  const party = [P.party.a, P.party.b].map((i) => `<div class="h7-panel" style="display:flex;gap:10px;align-items:center">${symbol(i, 62)}<div><b>The ${esc(ARCH[i].name)}</b><div class="h7-small">${esc(ARCH[i].title)}</div></div></div>`).join('');
  pages.push(`${mast()}<div class="h7-kick">Your Secondary Archetype · alignment ${p.align[S2.id]}</div>${hero(S2, 120)}<h3>What it adds to your ${esc(P.name)}</h3><p>Your ${esc(S2.name)} side ${esc(S2.adds)}</p>${chips(S2)}<h3>Why this fits you</h3>${why(p.evidenceSecondary)}
<div class="h7-feature"><h2>Your Adventuring Party</h2><div class="h7-rule"></div></div><p class="h7-lead">${esc(STD['Adventuring Party'])}</p><div class="h7-grid2">${party}</div><p style="margin-top:8px">${esc(P.party.line)}</p>`);

  // 5 all thirteen
  const rows = p.order.map((i) => `<div class="h7-arow${i === P.id || i === S2.id ? ' h7-top' : ''}">${symbol(i, 34)}<div class="h7-n">${esc(ARCH[i].name)}<span>${esc(ARCH[i].title)}</span></div><div class="h7-bar"><i style="width:${p.align[i]}%"></i><u></u></div><div class="h7-v">${p.align[i]}</div></div>`).join('')
    + p.notCalculated.map((i) => `<div class="h7-arow">${symbol(i, 34)}<div class="h7-n">${esc(ARCH[i].name)}<span>${esc(ARCH[i].title)}</span></div><div class="h7-small">Not calculated: too few of its scores were entered.</div><div class="h7-v"></div></div>`).join('');
  pages.push(`${mast()}<h2>All thirteen archetypes</h2><div class="h7-rule"></div><p class="h7-lead">${esc(STD['All thirteen: lead'])} ${esc(STD['All thirteen: reference'])}</p>${rows}<p class="h7-small" style="margin-top:10px">${esc(STD['All thirteen: note'])}</p>`);

  // 6 attributes and Heroic Attributes
  const blocks = p.attrs.map((a) => `<div class="h7-attr"><div class="h7-h"><b class="h7-serif">${esc(a.name)}</b>${a.value === null ? '<div></div>' : bar(a.value)}<div class="h7-v">${a.value === null ? '' : one(a.value)}</div></div><div class="h7-small" style="margin:3px 0">${esc(content.attributes[a.name].definition)}</div><div>${esc(a.value === null ? STD['Not scored'] : content.attributes[a.name].levels[level(a.value)])}</div></div>`).join('');
  const heroic = p.strengths.length
    ? `<table>${p.strengths.map((k) => `<tr><td style="width:190px"><b>${esc(M[k].short)}</b><div class="h7-small">${esc(M[k].assessment)} · ${esc(first(shown(k, X)))}</div></td><td>Your results point to ${esc(content.evidence[k])}. ${esc(content.use[k])}</td></tr>`).join('')}</table>`
    : `<p><b>${esc(STD['Heroic Attributes: none'])}</b></p>`;
  pages.push(`${mast()}<h2>Your Leadership Attributes</h2><div class="h7-rule"></div><p class="h7-lead">${esc(STD['Leadership Attributes: lead'])}</p>${blocks}<p class="h7-small" style="margin-top:8px">${esc(STD['Leadership Attributes: note'])}</p><h3>Your Heroic Attributes</h3><p class="h7-lead">${esc(STD['Heroic Attributes'])}</p>${heroic}`);

  // 7 the seven trials
  const v = p.values, d = p.disc, df = d.differential.value;
  const best = (keys) => { const k = keys.filter((x) => X[x] !== null); return k.length ? k.reduce((a, b) => (X[b] > X[a] ? b : a)) : null; };
  const overall = (key, bestKeys, word) => {
    const b = best(bestKeys);
    return [`Overall ${v[key] === null ? 'not scored' : one(v[key])}${b ? ` · ${word}: ${M[b].short} ${one(X[b])}` : ''}`, v[key] === null ? null : level(v[key])];
  };
  const avg = (keys) => (keys.every((k) => X[k] !== null) ? level(keys.reduce((s, k) => s + X[k], 0) / keys.length) : null);
  const sc = (x) => (x === null ? 'not scored' : one(x));
  const head = {
    DISC: [`Foundational ${d.foundational.style}, ${d.foundational.band} strength · Environmental ${d.environmental.style}, ${d.environmental.band} strength`, df <= 20 ? 0 : df <= 30 ? 1 : 2],
    EIDI: overall('EIDI_OV', ['IN', 'RG', 'MO', 'AT', 'CN'], 'highest'),
    PCNI: overall('PCNI_OV', ['HF', 'SB', 'MR', 'MH', 'ST'], 'most used approach'),
    CTPSI: [['CT', 'PS', 'AI'].map((k) => `${M[k].short} ${shown(k, X)}`).join(' · '), avg(['CT', 'PS', 'AI'])],
    PTMI: [`Disruptive Multitasking ${sc(v.DMF)} · Procrastination ${sc(v.PF)} · Prioritization ${sc(v.PT)}`, avg(['FO', 'PR', 'PT'])],
    CAMI: overall('CAMI_OV', ['CA', 'AR', 'CP', 'EX', 'CE', 'TS'], 'highest'),
    SCPI: overall('SCPI_OV', ['PV', 'NA', 'PP', 'PK', 'CS'], 'highest'),
  };
  const trialRows = fw.trials.map((t) => `<tr><td style="width:150px"><b class="h7-serif" style="font-size:10.6pt;color:${FOREST}">${esc(t.name)}</b><div class="h7-small">${esc(t.full)}</div></td><td><b>${esc(head[t.id][0])}</b><div>${head[t.id][1] === null ? '' : esc(content.trials[t.id][head[t.id][1]])}</div></td></tr>`).join('');
  pages.push(`${mast()}<h2>The seven trials</h2><div class="h7-rule"></div><p class="h7-lead">${esc(STD['Seven trials: lead'])}</p><table>${trialRows}</table>
<div class="h7-grid2" style="margin-top:12px"><div class="h7-panel"><div class="h7-kick">DISC in two settings</div><div>Natural preference: <b>${d.foundational.style}</b>. Current role: <b>${d.environmental.style}</b>. Differential: <b>${df}</b> on a scale of 0 to 100.</div></div>
<div class="h7-panel"><div class="h7-kick">Rest and Restoration</div><div>${esc(fill(STD['Rest and Restoration'], { a: v.ACT_S, b: v.ACT_M, c: v.ACT_L }))}</div></div></div>`);

  // 8 journey
  const quests = (p.quests.length ? `<div class="h7-grid3">${p.quests.map((k) => `<div class="h7-panel"><div class="h7-kick">${esc(M[k].short)} · ${esc(M[k].assessment)} · ${esc(first(shown(k, X)))}</div><b>${esc(content.quest[k].title)}</b><div>${esc(content.quest[k].action)}</div></div>`).join('')}</div>` : '')
    + (p.quests.length === 3 ? '' : `<p><b>${esc(STD[p.quests.length ? 'Growth Quests: fewer than three' : 'Growth Quests: none'])}</b></p>`);
  const lines = [1, 2, 3, 4, 5].map((i) => `<div style="margin-top:8px"><div class="h7-small"><b>${esc(STD[`Journey prompt ${i}`])}</b></div><div class="h7-line"></div></div>`).join('');
  pages.push(`${mast()}<h2>Your Hero\u2019s Journey</h2><div class="h7-rule"></div><h3 style="margin-top:4px">Your Growth Quests</h3><p class="h7-lead">${esc(STD['Growth Quests'])}</p>${quests}<h3>Your plan</h3><p class="h7-lead">${esc(STD['Hero\u2019s Journey'])}</p>${lines}<div class="h7-fine">${esc(STD['Appropriate use'])}</div>`);

  // 9 the thirteen archetypes: the same on every report
  const cards = fw.archetypes.map((a) => `<div class="h7-refc">${symbol(a.id, 58)}<div><div><b class="h7-serif">The ${esc(a.name)}</b> <span class="h7-reft">${esc(a.title)}</span></div><div class="h7-refd">${esc(a.description)}</div></div></div>`).join('');
  pages.push(`${mast()}<h2>${esc(STD['Reference: heading'])}</h2><div class="h7-rule"></div><p class="h7-lead">${esc(STD['Reference: lead'])}</p><div class="h7-ref">${cards}<div class="h7-refc h7-refn"><div class="h7-panel">${esc(STD['How to read: value'])}</div></div></div>`);

  return `<div class="h7">${pages.map((x) => `<section class="h7-pg">${x}</section>`).join('')}</div>`;
}

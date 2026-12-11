// Builds the CTPSI report as HTML: two pages. The same markup is shown on screen and printed to PDF.
// Page 1 is the results. Page 2 is what stands out, skill against reported behavior, and three activities.
// The wording is sized so that both pages fit; test with the longest wording after changing it (test/ctpsi.mjs lists the limits).
import { num, band, bandIndex, display, pattern, comparison, activities } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f) =>
  `<div class="track" aria-hidden="true"><div class="fill" style="width:${f ? num(f) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}</div>`;
const NS = 'Not scored';
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * fw: framework.json, rc: report_content.json, participant: { name, date }, result: from score(), opts: { logo, sample }
 */
export function renderReport(fw, rc, participant, result, opts = {}) {
  const compById = Object.fromEntries(fw.competencies.map((c) => [c.id, c]));
  const domById = Object.fromEntries(fw.domains.map((d) => [d.id, d]));

  // ---- page 1: main scores
  const rows = fw.domains.map((d) => {
    const f = result.dom[d.id];
    if (!f) {
      return `<div class="drow"><span class="nm">${esc(d.name)}</span>${bar(null)}<span class="sc">–</span><span class="lb">${NS}</span></div>` +
        `<p class="dline">${esc(d.line)}</p><p class="dint"><b>${NS}.</b> ${esc(rc.notScoredMain)}</p>`;
    }
    const best = d.competencies.reduce((t, c) => t + result.comp[c].best, 0);
    const answered = d.competencies.reduce((t, c) => t + result.comp[c].answered, 0);
    return `<div class="drow"><span class="nm">${esc(d.name)}</span>${bar(f)}<span class="sc">${display(f)}</span><span class="lb"><b>${band(f)}</b> · ${best} of ${answered}</span></div>` +
      `<p class="dline">${esc(d.line)}</p><p class="dint">${esc(rc.interp[d.id][bandIndex(f)])}</p>`;
  }).join('');
  const legend = `<p class="legline">${fw.labels.map((l) => `<b>${esc(l.name)}</b> ${esc(lower(l.range))}`).join(' · ')}</p>`;
  const scores = `<h2>Your three main scores</h2>${rows}${legend}<p class="small mute">${esc(rc.readingNote)}</p>`;

  // ---- page 1: competencies
  const cols = fw.domains.map((d) => `<div><h3>${esc(d.name)}</h3>${d.competencies.map((cid) => {
    const c = compById[cid], k = result.comp[cid];
    return `<div class="cc${k.f && num(k.f) === 100 ? ' full' : ''}"><b>${esc(c.name)}</b><span class="ct">${k.f ? `${k.best} of ${k.answered}` : NS}</span><span class="df">${esc(c.definition)}</span></div>`;
  }).join('')}</div>`).join('');
  const comps = `<h2>Your nine competencies</h2><p class="small mute">${esc(rc.competenciesLead)}</p><div class="cgrid">${cols}</div>`;

  // ---- page 2: what stands out
  const pid = pattern(result);
  const stands = `<h2 class="page-break">What stands out</h2>${pid
    ? `<div class="note2"><p><b>${esc(rc.patterns[pid].title)}.</b> ${esc(rc.patterns[pid].text)}</p></div><p class="small mute">${esc(rc.patternNote)}</p>`
    : `<p><b>${NS}.</b> A pattern needs all three main scores.</p>`}`;

  // ---- page 2: skill and reported behavior
  const cmpn = comparison(result);
  const trs = fw.domains.map((d) => `<tr><td class="nw">${esc(d.name)}</td><td class="n">${result.dom[d.id] ? display(result.dom[d.id]) : NS}</td>` +
    `<td class="n">${result.reported[d.id] ? display(result.reported[d.id]) : NS}</td><td>${cmpn[d.id] || '–'}</td></tr>`).join('');
  const kinds = ['Reported higher', 'Reported lower'].filter((k) => Object.values(cmpn).includes(k));
  const notes = kinds.map((k) => `<p><b>${k}.</b> ${esc(rc.comparison[k])}</p>`).join('') +
    (fw.domains.some((d) => !result.reported[d.id]) ? `<p><b>${NS}.</b> ${esc(rc.notScoredReported)}</p>` : '');
  const compare = `<h2>Skill and reported behavior</h2><p>${esc(rc.comparisonLead)}</p>` +
    `<div class="tablewrap"><table class="t cmp"><tr><th>Domain</th><th>Main score</th><th>Reported behavior</th><th>Comparison</th></tr>${trs}</table></div>${notes}`;

  // ---- page 2: activities
  const acts = activities(result);
  const fewer = acts.length > 0 && new Set(acts.map((a) => a.id)).size < 3;
  const doing = acts.length
    ? `<p class="small mute">${esc(rc.activitiesLead)}${fewer ? ` ${esc(rc.activitiesFewer)}` : ''}</p>` + acts.map((a) => {
      const c = compById[a.id], k = result.comp[a.id];
      return `<div class="pl"><div class="plh"><b>${esc(c.name)}</b><span>${k.best} of ${k.answered} · ${esc(domById[c.domain].name)}</span></div><p>${esc(rc.activities[a.id][a.n])}</p></div>`;
    }).join('')
    : `<p>${esc(rc.noPriority)}</p>`;
  const activity = `<h2>Three activities</h2>${doing}`;

  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}</div>` +
    `${opts.sample ? '<div class="sample-flag">Sample report</div>' : ''}</div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;

  return `<div class="ctpsi">${mast}<p class="lead">${esc(rc.opening)}</p>${scores}${comps}${stands}${compare}${activity}<p class="fine">${esc(rc.use)}</p></div>`;
}

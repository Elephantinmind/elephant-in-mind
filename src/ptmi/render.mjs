// Builds the PTMI report as HTML: two pages. The same markup is shown on screen and printed to PDF.
// Page 1 is the three main scores and what stands out. Page 2 is the twelve dimensions and three activities.
// The wording is sized so that both pages fit; test with the longest wording after changing it (test/ptmi.mjs lists the limits).
import { num, band, bandIndex, display, favorable, activities, roomToImprove, mostFavorable, patterns } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f, fav) =>
  `<div class="track${fav ? ' fav' : ''}" aria-hidden="true"><div class="fill" style="width:${f ? num(f) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}</div>`;
const NS = 'Not scored';
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * fw: framework.json, rc: report_content.json, participant: { name, date }, result: from score(), opts: { logo, sample }
 */
export function renderReport(fw, rc, participant, result, opts = {}) {
  const dimById = Object.fromEntries(fw.dimensions.map((d) => [d.id, d]));
  const domName = Object.fromEntries(fw.domains.map((d) => [d.id, d.name]));
  const named = (ids) => ids.map((id) => `${esc(dimById[id].name)} (${display(result.dim[id])})`).join(', ');

  // ---- page 1: main scores
  const rows = fw.mains.map((m) => {
    const f = result.main[m.id];
    const line = `<p class="mline">${esc(m.line)} <b>${esc(rc.direction[m.preferred])}.</b></p>`;
    if (!f) {
      return `<div class="mrow"><span class="nm">${esc(m.name)}</span>${bar(null, false)}<span class="sc">–</span><span class="lb">${NS}</span></div>` +
        `${line}<p class="mint"><b>${NS}.</b> ${esc(rc.notScoredMain)}</p>`;
    }
    const fav = favorable(m.id, f);
    return `<div class="mrow"><span class="nm">${esc(m.name)}</span>${bar(f, fav)}<span class="sc">${display(f)}</span><span class="lb${fav ? ' fav' : ''}">${esc(band(f, m.kind))}</span></div>` +
      `${line}<p class="mint">${esc(rc.interp[m.id][bandIndex(f)])}</p>`;
  }).join('');
  const legend = `<p class="legline">${fw.bands.map((b) => `<b>${esc(cap(b.range))}</b> ${esc(b.frequency)} / ${esc(b.developmental)}`).join(' · ')}</p>`;
  const scores = `<h2>Your three main scores</h2>${rows}${legend}<p class="small mute">${esc(rc.readingNote)}</p>`;

  // ---- page 1: what stands out
  const well = mostFavorable(result), roomIds = roomToImprove(result), shown = patterns(result);
  const wl = well.length ? `<p class="well"><b>${esc(rc.mostFavorable)}</b> ${named(well)}.</p>` : '';
  const rl = roomIds.length ? `<p class="well"><b>${esc(rc.mostRoom)}</b> ${named(roomIds)}. ${esc(rc.roomPointer)}</p>` : '';
  const none = !well.length && !roomIds.length ? `<p class="well">${esc(rc.standsNone)}</p>` : '';
  const boxes = shown.map((p) => `<div class="note2"><p><b>${esc(rc.patterns[p].title)}.</b> ${esc(rc.patterns[p].text)}</p></div>`).join('');
  const stands = `<h2>What stands out</h2>${wl}${rl}${none}${boxes}${shown.length ? `<p class="small mute">${esc(rc.patternNote)}</p>` : ''}`;

  // ---- page 2: dimensions
  const cols = fw.domains.map((dom) => `<div><h3>${esc(dom.name)}</h3>${fw.dimensions.filter((d) => d.domain === dom.id).map((d) => {
    const f = result.dim[d.id];
    const lab = f ? `<span class="${favorable(d.id, f) ? 'fav' : ''}">${esc(band(f, d.kind))}</span>` : `<span>${NS}</span>`;
    return `<div class="dd"><b>${esc(d.name)}</b><span class="ds">${f ? display(f) : '–'}</span><span class="dl">${lab}</span><span class="df">${esc(d.definition)}</span></div>`;
  }).join('')}</div>`).join('');
  const anyNs = fw.dimensions.some((d) => !result.dim[d.id]);
  const dims = `<h2 class="page-break">Your twelve dimensions</h2><p class="small mute">${esc(rc.dimensionsLead)}</p><div class="dgrid">${cols}</div>` +
    (anyNs ? `<p class="small mute">${esc(rc.notScoredDimension)}</p>` : '');

  // ---- page 2: activities
  const acts = activities(result);
  const fewer = acts.length > 0 && new Set(acts.map((a) => a.id)).size < 3;
  const doing = acts.length
    ? `<p class="small mute">${esc(rc.activitiesLead)}${fewer ? ` ${esc(rc.activitiesFewer)}` : ''}</p>` + acts.map((a) => {
      const d = dimById[a.id], f = result.dim[a.id];
      return `<div class="pl"><div class="plh"><b>${esc(d.name)}</b><span>${display(f)} · ${esc(band(f, d.kind))} · ${esc(domName[d.domain])}</span></div><p>${esc(rc.activities[a.id][a.n])}</p></div>`;
    }).join('')
    : `<p>${esc(rc.noPriority)}</p>`;
  const activity = `<h2>Three activities</h2>${doing}`;

  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}</div>` +
    `${opts.sample ? '<div class="sample-flag">Sample report</div>' : ''}</div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;

  return `<div class="ptmi">${mast}<p class="lead">${esc(rc.opening)}</p>${scores}${stands}${dims}${activity}<p class="fine">${esc(rc.use)}</p></div>`;
}

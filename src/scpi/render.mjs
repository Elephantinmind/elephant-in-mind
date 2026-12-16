// Builds the SCPI report as HTML: four pages. The same markup is shown on screen and printed to PDF.
// Page 1 is the introduction, the overall score and the five dimensions. Page 2 is the activity profile,
// what stands out and three recommendations. Page 3 is the activity ideas. Page 4 is the plan worksheet.
// The wording is sized so that every page fits; test with the longest wording after changing it (test/scpi.mjs lists the limits).
import { num, band, bandIndex, display, favorable, strongest, roomToGrow, recommendations, pattern, activity, activityResult, CATEGORIES } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f, fav) =>
  `<div class="track${fav ? ' fav' : ''}" aria-hidden="true"><div class="fill" style="width:${f ? num(f).toFixed(2) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}</div>`;
const NS = 'Not scored';

/**
 * fw: framework.json, rc: report_content.json, participant: { name, date },
 * result: from score(), act: { counts: { SH01, ME01, LO01 }, days: { SH02: 0-7, ... } }, opts: { logo, sample }
 */
export function renderReport(fw, rc, participant, result, act, opts = {}) {
  const dimById = Object.fromEntries(fw.dimensions.map((d) => [d.id, d]));
  const named = (ids) => ids.map((id) => `${esc(dimById[id].name)} (${display(result.dim[id])})`).join(', ');

  // ---- page 1: introduction, overall score, five dimensions
  const ov = result.overall;
  const ovFav = favorable(ov);
  const overall = ov
    ? `<div class="ov"><div class="ovn"><div class="big">${display(ov)}</div><div class="of">out of 100</div></div><div><div class="ovl${ovFav ? ' fav' : ''}"><span>${esc(band(ov, 'full'))}</span></div>${bar(ov, ovFav)}<p class="mline">${esc(rc.overallLine)}</p><p class="mint">${esc(rc.overall[bandIndex(ov)])}</p></div></div>`
    : `<div class="ov"><div class="ovn"><div class="big">–</div><div class="of">out of 100</div></div><div><div class="ovl"><span>${NS}</span></div>${bar(null, false)}<p class="mline">${esc(rc.overallLine)}</p><p class="mint">${esc(rc.notScoredOverall)}</p></div></div>`;
  const rows = fw.dimensions.map((d) => {
    const f = result.dim[d.id];
    if (!f) {
      return `<div class="drow"><span class="nm">${esc(d.name)}</span>${bar(null, false)}<span class="sc">–</span><span class="lb">${NS}</span></div>` +
        `<p class="dint"><span class="df">${esc(d.definition)}</span> ${esc(rc.notScoredDimension)}</p>`;
    }
    const fav = favorable(f);
    return `<div class="drow"><span class="nm">${esc(d.name)}</span>${bar(f, fav)}<span class="sc">${display(f)}</span><span class="lb${fav ? ' fav' : ''}">${esc(band(f, 'short'))}</span></div>` +
      `<p class="dint"><span class="df">${esc(d.definition)}</span> ${esc(rc.interp[d.id][bandIndex(f)])}</p>`;
  }).join('');
  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}` +
    `${opts.sample ? '<span class="sample-flag">Sample report</span>' : ''}</div></div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;
  const p1 = `<section class="pg">${mast}<h2>${esc(rc.introHeading)}</h2><div class="intro">${rc.intro.map((p) => `<p>${esc(p)}</p>`).join('')}</div>` +
    `<h2>${esc(rc.overallHeading)}</h2>${overall}<p class="legline">${esc(rc.labelRanges)}</p><p class="small mute">${esc(rc.readingNote)}</p>` +
    `<h2>${esc(rc.dimensionsHeading)}</h2>${rows}</section>`;

  // ---- page 2: activity profile
  const a = activity(act.counts);
  const key = activityResult(act.counts);
  const tiles = CATEGORIES.map((c, k) => {
    const n = act.counts[c.count];
    const sub = a.status === 'ok' ? `${a.shown[k]}% of activities` : a.status === 'none' ? 'activities' : 'share not shown';
    return `<div class="atile s${k + 1}"><div class="lab">${esc(c.name)} · ${esc(c.range)}</div><div class="big">${n === null || n === undefined ? '–' : n}</div><div class="sub">${sub}</div></div>`;
  }).join('');
  const abar = a.status === 'ok' ? `<div class="abar" aria-hidden="true">${a.shares.map((s) => `<span style="width:${s.toFixed(3)}%"></span>`).join('')}</div>` : '';
  const days = (id) => act.days[id];
  const cols = CATEGORIES.map((c) => `<div><h3>${esc(c.name)}: days out of 7</h3>${[2, 3, 4, 5].map((i) => {
    const id = `${c.id}0${i}`;
    return `<div class="dy"><span>${esc(rc.dayLabels[id])}</span><b>${days(id) === null || days(id) === undefined ? '–' : days(id)} of 7</b></div>`;
  }).join('')}</div>`).join('');
  const profile = `<h2>${esc(rc.activityHeading)}</h2><p class="small mute lead">${esc(rc.activityLead)}</p><div class="atiles">${tiles}</div>${abar}` +
    `<p class="apat">${esc(key ? rc.activityResults[key] : rc.sharesWithheld)}</p><div class="dgrid">${cols}</div><p class="small mute anote">${esc(rc.activityNote)}</p>`;

  // ---- page 2: what stands out
  const st = strongest(result), rm = roomToGrow(result), pt = pattern(result);
  const wl = st.length ? `<p class="well"><b>${esc(rc.strongest)}</b> ${named(st)}.</p>` : '';
  const rl = rm.length ? `<p class="well"><b>${esc(rc.mostRoom)}</b> ${named(rm)}.</p>` : '';
  const box = pt ? `<div class="note2"><p><b>${esc(rc.patterns[pt].title)}.</b> ${esc(rc.patterns[pt].text)}</p></div><p class="small mute">${esc(rc.patternNote)}</p>` : '';
  const stands = `<h2>${esc(rc.standsHeading)}</h2>${wl}${rl}${box}`;

  // ---- page 2: recommendations
  const recs = recommendations(result);
  const fewer = recs.length > 0 && new Set(recs.map((r) => r.id)).size < 3;
  const doing = recs.length
    ? `<p class="small mute lead">${esc(rc.recsLead)}${fewer ? ` ${esc(rc.recsFewer)}` : ''}</p>` + recs.map((r) => {
      const d = dimById[r.id], f = result.dim[r.id];
      return `<div class="pl"><div class="plh"><b>${esc(d.name)}</b><span>${display(f)} · ${esc(band(f, 'short'))}</span></div><p>${esc(rc.recommendations[r.id][r.n])}</p></div>`;
    }).join('')
    : `<p>${esc(rc.noPriority)}</p>`;
  const p2 = `<section class="pg page-break">${profile}${stands}<h2>${esc(rc.recsHeading)}</h2>${doing}</section>`;

  // ---- page 3: activity ideas
  const head = CATEGORIES.map((c) => `<th>${esc(c.name)}<small>${esc(c.range)}</small></th>`).join('');
  const lib = rc.library.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  const p3 = `<section class="pg page-break"><h2>${esc(rc.ideasHeading)}</h2><p class="lead">${esc(rc.ideasLead)}</p><table class="lib"><tr>${head}</tr>${lib}</table></section>`;

  // ---- page 4: plan worksheet
  const steps = `<div class="steps">${rc.steps.map((s) => `<div><b>${esc(s.name)}</b>${esc(s.text)}</div>`).join('')}</div>`;
  const lists = rc.planLists.map((l) => `<h3>${esc(l.name)}<small>${esc(l.range)}</small></h3>${[1, 2, 3].map((i) => `<div class="wl"><span>${i}.</span><i></i></div>`).join('')}`).join('');
  const prompts = rc.planPrompts.map((h) => `<h3>${esc(h)}</h3><div class="ol"></div><div class="ol"></div>`).join('');
  const p4 = `<section class="pg page-break plan"><h2>${esc(rc.planHeading)}</h2><p class="lead">${esc(rc.planLead)}</p>${steps}${lists}${prompts}<p class="fine">${esc(rc.use)}</p></section>`;

  return `<div class="scpi">${p1}${p2}${p3}${p4}</div>`;
}

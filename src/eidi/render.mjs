// Builds the EIDI report as HTML. The same markup is shown on screen and printed to PDF.
import { SETTINGS, num, band, display, atLeast, topList, planSubs } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f) =>
  `<div class="track" aria-hidden="true"><div class="fill" style="width:${f ? num(f) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}</div>`;

/**
 * fw: framework.json, rc: report_content.json, participant: { name, date },
 * result: from score(), opts: { logo, sample }
 */
export function renderReport(fw, rc, participant, result, opts = {}) {
  const T = rc.text;
  const subInfo = Object.fromEntries(fw.competencies.flatMap((c) => c.subs.map((s) => [s.id, s])));
  const label = (f) => band(f).name;
  const interp = (id, f) => `<p>${esc(rc.lead + rc.interpretations[id][band(f).key])}</p>`;
  const notEnough = `<p><b>${esc(T.notEnough[0])}</b> ${esc(T.notEnough[1])}</p>`;

  const list = (direction) => {
    const { three, same } = topList(result, direction);
    return `<ol>${three.map((x) => `<li><b>${esc(subInfo[x.id].name)}</b> · ${display(x.f)} · ${label(x.f)}</li>`).join('')}</ol>` +
      (same.length ? `<p class="small mute">Same score as third: ${same.map((x) => esc(subInfo[x.id].name)).join(', ')}</p>` : '');
  };

  const inPlan = planSubs(result);
  const stage = (title, k, extra = '') =>
    `<div class="stage"><h3>${esc(title)}</h3><table>${inPlan.map((x) => `<tr><td>${esc(subInfo[x.id].name)}</td><td>${esc(rc.plan[x.id][k])}</td></tr>`).join('')}</table>${extra}</div>`;
  const plan = inPlan.length
    ? `<p>${esc(T.planOpening)}</p>${stage(T.planStages[0], 0)}${stage(T.planStages[1], 1)}${stage(T.planStages[2], 2, `<p class="after">${esc(T.planFeedback)}</p>`)}`
    : `<p>${esc(T.keepOpening)}</p><div class="stage"><table>${T.keepStages.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table></div>`;

  const detail = fw.competencies.map((c) => {
    const f = result.comp[c.id];
    const subs = c.subs.map((s) => {
      const sf = result.sub[s.id];
      if (!sf) return `<div class="sub2"><div class="hd"><b>${esc(s.name)}</b><span></span><span class="sc">–</span></div>${notEnough}</div>`;
      const more = atLeast(sf, SETTINGS.strengthFrom)
        ? `<h4>Using this strength</h4><p class="strength">${esc(rc.strength[s.id])}</p>`
        : `<h4>Activities to try</h4><ol>${rc.activities[s.id].map((a) => `<li>${esc(a)}</li>`).join('')}</ol>`;
      return `<div class="sub2"><div class="hd"><b>${esc(s.name)}</b>${bar(sf)}<span class="sc">${display(sf)}</span></div><div class="lab">${label(sf)}</div>${interp(s.id, sf)}${more}</div>`;
    }).join('');
    return `<div class="chead"><span class="nm">${esc(c.name)}</span><span class="sv">${f ? `${display(f)} · ${label(f)}` : esc(T.notEnough[0].replace(/\.$/, ''))}</span></div>` +
      `<p class="critical cdef">${esc(c.def)}</p>${f ? interp(c.id, f) : notEnough}${subs}`;
  }).join('');

  const rows = fw.competencies.map((c) => {
    const f = result.comp[c.id];
    return `<div class="crow"><span class="nm">${esc(c.name)}</span>${bar(f)}<span class="sc">${f ? display(f) : '–'}</span><span class="lb">${f ? label(f) : esc(T.notEnough[0].replace(/\.$/, ''))}</span></div>`;
  }).join('');
  const axis = `<div class="axis2"><div></div><div>${[0, ...TICKS].map((t) => `<span style="left:${t}%">${t}</span>`).join('')}<span class="end">100</span></div><div></div><div></div></div>`;

  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}</div>` +
    `${opts.sample ? '<div class="sample-flag">Sample report</div>' : ''}</div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;
  const ci = T.competenciesIntro;

  return `<div class="eidi">${mast}
<h2>What emotional intelligence is</h2>
<p class="lead">${esc(fw.definition)}</p>
<p>${esc(ci[0])}<b>${esc(ci[1])}</b>${esc(ci[2])}</p>
<div class="tablewrap"><table class="t"><tr><th>Competency</th><th>Its part in emotional intelligence</th><th>Its four subcompetencies</th></tr>${fw.competencies.map((c) => `<tr><td class="nw">${esc(c.name)}</td><td>${esc(c.def)}</td><td>${c.subs.map((s) => esc(s.name)).join(', ')}</td></tr>`).join('')}</table></div>
<h2>The five labels</h2>
<p>${esc(T.labelsIntro)}</p>
<div class="tablewrap"><table class="t"><tr><th>Score</th><th>Label</th><th>What it means</th></tr>${fw.labels.map((l) => `<tr><td class="nw">${esc(l.range)}</td><td><b>${esc(l.name)}</b></td><td>${esc(l.meaning)}</td></tr>`).join('')}</table></div>
<h2 class="page-break">Your results at a glance</h2>
<div class="ov"><div class="tile"><div class="lab">Overall score</div><div class="big">${result.overall ? display(result.overall) : '–'}</div><div class="sub">${result.overall ? label(result.overall) : esc(T.notEnough[0].replace(/\.$/, ''))}</div></div>
<div>${result.overall ? interp('OVERALL', result.overall) : notEnough}<p class="small mute">${esc(T.overallNote)}</p></div></div>
<div class="cbars">${axis}${rows}</div>
<div class="tb"><div><h3>Your three highest subcompetencies</h3>${list('top')}</div><div><h3>Your three lowest subcompetencies</h3>${list('bottom')}<p class="small mute">${esc(T.bottomNote)}</p></div></div>
<h2 class="page-break">Your scores in detail</h2>
<p>${esc(T.detailIntro)}</p>
${detail}
<h2 class="page-break">Your 90-day plan</h2>
${plan}
<div class="note2"><b>${esc(T.planDay90[0])}</b> ${esc(T.planDay90[1])}</div>
<p class="fine">${esc(T.finePrint)}</p></div>`;
}

// Builds the CAMI report as HTML, in the short layout. The same markup is shown on screen and printed to PDF.
import { num, band, bandIndex, display, topList, planSubs, strengthSubs, patterns } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f) =>
  `<div class="track" aria-hidden="true"><div class="fill" style="width:${f ? num(f) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}</div>`;
const AXIS = `<div>${[0, ...TICKS].map((t) => `<span style="left:${t}%">${t}</span>`).join('')}<span class="end">100</span></div>`;
const NS = 'Not scored';

/**
 * fw: framework.json, rc: report_content.json, scenarios: questions.json scenarios with current wording,
 * participant: { name, date }, result: from score(), chosen: { scenarioId: option index }, opts: { logo, sample }
 */
export function renderReport(fw, rc, scenarios, participant, result, chosen, opts = {}) {
  const notScored = `<p><b>${NS}.</b> ${esc(rc.notScored)} This is not a low score.</p>`;
  const sv = (f) => (f ? `${display(f)} · ${band(f)}` : NS);
  const compById = Object.fromEntries(fw.competencies.map((c) => [c.id, c]));

  // ---- opening
  const o = rc.opening;
  const domRows = fw.domains.map((d) => d.competencies.map((cid, i) => {
    const c = compById[cid];
    return `<tr>${i === 0 ? `<td rowspan="${d.competencies.length}"><b>${esc(d.name)}</b><br>${esc(d.line)}</td>` : ''}<td class="nw">${esc(c.name)}</td><td>${esc(c.line)}</td></tr>`;
  }).join('')).join('');
  const opening = `<h2>What change capability is</h2><p class="lead">${esc(o.definition[0])}</p>${o.definition.slice(1).map((p) => `<p>${esc(p)}</p>`).join('')}
<h2>Capability is not agreement</h2>${o.notAgreement.map((p) => `<p>${esc(p)}</p>`).join('')}
<div class="keep"><h2>The three domains and six competencies</h2>
<div class="tablewrap"><table class="t dc"><tr><th>Domain</th><th>Competency</th><th>What it covers</th></tr>${domRows}</table></div></div>`;
  const legend = `<div class="tablewrap"><table class="t leg"><tr><th>Score</th>${fw.labels.map((l) => `<td>${esc(l.range)}</td>`).join('')}</tr><tr><th>Label</th>${fw.labels.map((l) => `<td><b>${esc(l.name)}</b></td>`).join('')}</tr><tr><th>What it means</th>${fw.labels.map((l) => `<td>${esc(l.means)}</td>`).join('')}</tr></table></div>`;

  // ---- results at a glance
  const tile = (lab, f) => `<div class="tile"><div class="lab">${lab}</div><div class="big">${f ? display(f) : '–'}</div><div class="sub">${f ? band(f) : NS}</div></div>`;
  const list = (direction) => {
    const { three, same } = topList(result, direction);
    return `<ol>${three.map((x) => `<li><b>${esc(x.name)}</b> · ${display(x.f)} · ${band(x.f)}</li>`).join('')}</ol>` +
      (same.length ? `<p class="small mute">Same score as third: ${same.map((x) => esc(x.name)).join(', ')}</p>` : '');
  };
  const crow = (name, f, cls = '') => `<div class="crow${cls}"><span class="nm">${esc(name)}</span>${bar(f)}<span class="sc">${f ? display(f) : '–'}</span><span class="lb">${f ? band(f) : NS}</span></div>`;
  const rows = fw.domains.map((d) => crow(d.name, result.dom[d.id], ' d') + d.competencies.map((c) => crow(compById[c].name, result.comp[c], ' c')).join('')).join('');
  const prompts = patterns(result).map((i) => rc.patterns[i]);
  const glance = `<h2 class="page-break">Your results at a glance</h2>
<div class="tiles3">${tile('Overall change capability', result.overall)}${tile('Overall behavioral: what you reported doing', result.overallBeh)}${tile('Overall situational: what you judged best', result.overallSit)}</div>
${result.overall ? `<p class="after">${esc(rc.overall.interp[bandIndex(result.overall)])}</p>` : `<p class="after"><b>${NS}.</b> There were not enough answers for an overall score. This is not a low score.</p>`}
<p class="small mute">${esc(o.overallNote)}</p>
<div class="bars"><h3>Your domains and competencies</h3><div class="axis2"><div></div>${AXIS}<div></div><div></div></div>${rows}${legend}</div>
<div class="tb"><div><h3>Your three highest subcompetencies</h3>${list('top')}</div><div><h3>Your three lowest subcompetencies</h3>${list('bottom')}<p class="small mute">These shape your 90-day plan.</p></div></div>
${prompts.length ? `<div class="keep"><h3 class="gh">Questions to reflect on</h3><p class="small mute">${esc(rc.patternsLead)}</p>${prompts.map((p) => `<p class="note2"><b>${esc(p.title)}.</b> ${esc(p.text)}</p>`).join('')}</div>` : ''}`;

  // ---- scores in detail
  const strong = new Set(strengthSubs(result));
  const detail = `<h2 class="page-break">Your scores in detail</h2>
${result.overallBeh ? `<p><b>What you reported doing.</b> ${esc(rc.overallBeh.interp[bandIndex(result.overallBeh)])}</p>` : ''}
<p class="small mute">A way to use each of your three highest subcompetencies is shown beside it. Activities for your three lowest are in your 90-day plan.</p>` +
    fw.domains.map((d) => {
      const df = result.dom[d.id];
      const comps = d.competencies.map((cid) => {
        const c = compById[cid], f = result.comp[cid], b = result.beh[cid], s = result.sit[cid];
        const subs = c.subs.map((x) => {
          const sf = result.subs[x.id];
          if (!sf) return `<div class="sub2"><div class="hd"><b>${esc(x.name)}</b><span></span><span class="sc">–</span></div>${notScored}</div>`;
          return `<div class="sub2"><div class="hd"><b>${esc(x.name)}</b>${bar(sf)}<span class="sc">${display(sf)}</span></div><div class="lab">${band(sf)}</div><p>${esc(rc.sub[x.id].interp[bandIndex(sf)])}</p>` +
            `${strong.has(x.id) ? `<p class="strength"><b>Using this strength.</b> ${esc(rc.sub[x.id].strength)}</p>` : ''}</div>`;
        }).join('');
        return `<div class="chead"><span class="nm">${esc(c.name)}</span><span class="sv">${sv(f)}</span></div>${f ? `<p class="cint">${esc(rc.comp[cid].interp[bandIndex(f)])}</p>` : notScored}` +
          `<p class="small mute bs">Behavioral score ${b ? display(b) : NS.toLowerCase()} · Situational score ${s ? display(s) : NS.toLowerCase()}</p>${subs}`;
      }).join('');
      return `<div class="dhead"><span class="nm">${esc(d.name)}</span><span class="sv">${sv(df)}</span></div>${df ? `<p class="cint">${esc(rc.dom[d.id].interp[bandIndex(df)])}</p>` : notScored}${comps}`;
    }).join('');

  // ---- workplace scenarios
  const best = (q) => q.options.findIndex((x) => x.score === 100);
  const answered = scenarios.filter((q) => chosen[q.id] !== undefined && chosen[q.id] !== null);
  const other = answered.filter((q) => chosen[q.id] !== best(q));
  const matched = answered.length - other.length;
  const sj = `<h2 class="page-break">Workplace scenarios</h2>
${result.overallSit ? `<div class="sjh"><div class="tile"><div class="lab">Overall situational</div><div class="big">${display(result.overallSit)}</div><div class="sub">${band(result.overallSit)}</div></div><div><p>${esc(rc.overallSit.interp[bandIndex(result.overallSit)])}</p><p><b>${esc(rc.scen.open.replace('[number]', String(matched)))}</b></p></div></div>` : notScored}
${other.length ? `<p>${esc(rc.scen.some)}</p>${other.map((q) => {
    const x = rc.scenario[q.id], b = q.options[best(q)], mine = q.options[chosen[q.id]];
    return `<div class="sf"><h4>${esc(x.title)}</h4><p class="mute">${esc(x.recap)}</p><p><b>You chose:</b> ${esc(mine.text)} ${esc(mine.reason)}</p><p><b>Best-fitting response:</b> ${esc(b.text)} ${esc(b.reason)}</p></div>`;
  }).join('')}` : `<p>${esc(rc.scen.all)}</p>`}
<p class="note2">${esc(rc.scen.close)}</p>`;

  // ---- 90-day plan
  const inPlan = planSubs(result);
  const stageNames = rc.plan.stages.map((s) => s.split(':')[0]);
  const plan = `<h2 class="page-break">Your 90-day plan</h2>${inPlan.length
    ? `<p>${esc(rc.plan.opening)}</p><p>${esc(rc.plan.shared)}</p>${inPlan.length < 3 ? `<p class="small mute">${esc(rc.plan.fewer)}</p>` : ''}${inPlan.map((x, k) => `<div class="pl"><div class="plh"><b>${k + 1}. ${esc(x.name)}</b><span>${display(x.f)} · ${band(x.f)}</span></div><div class="plg"><div><table class="stg">${rc.sub[x.id].plan.map((p, i) => `<tr><td>${esc(stageNames[i])}</td><td>${esc(p)}</td></tr>`).join('')}</table><h4>${esc(rc.plan.supportHead)}</h4><p>${esc(rc.comp[x.competency].support)}</p></div><div><h4>${esc(rc.plan.activitiesHead)}</h4><ol>${rc.sub[x.id].activities.map((a) => `<li>${esc(a)}</li>`).join('')}</ol></div></div></div>`).join('')}<p class="small mute">${rc.plan.stages.map(esc).join(' · ')}</p>`
    : `<p>${esc(rc.plan.steadyLead)}</p><table class="stg">${rc.plan.steady.map((s, i) => `<tr><td>${esc(stageNames[i])}</td><td>${esc(s)}</td></tr>`).join('')}</table>`}
<div class="note2 keep"><b>Day-90 look-back.</b> ${esc(rc.plan.lookbackLead)}<ol>${rc.plan.lookback.map((q) => `<li>${esc(q)}</li>`).join('')}</ol></div>`;

  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}</div>` +
    `${opts.sample ? '<div class="sample-flag">Sample report</div>' : ''}</div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;

  return `<div class="cami">${mast}${opening}${glance}${detail}${sj}${plan}<p class="fine">${esc(rc.use)}</p></div>`;
}

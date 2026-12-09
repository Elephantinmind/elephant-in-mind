// Builds the PCNI report as HTML, in the short layout. The same markup is shown on screen and printed to PDF.
import { APPROACHES, num, band, bandIndex, display, topList, planSubs, strengthSubs, startHere, patterns } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const TICKS = [25, 50, 70, 85];
const bar = (f, marks = '') =>
  `<div class="track" aria-hidden="true"><div class="fill" style="width:${f ? num(f) : 0}%"></div>${TICKS.map((t) => `<i style="left:${t}%"></i>`).join('')}${marks}</div>`;
const AXIS = `<div>${[0, ...TICKS].map((t) => `<span style="left:${t}%">${t}</span>`).join('')}<span class="end">100</span></div>`;
const lower = (s) => s.replace(/\.$/, '').replace(/^([A-Z])/, (m) => m.toLowerCase());
const NE = 'Not enough answers';

/**
 * fw: framework.json, rc: report_content.json, scenarios: questions.json scenarios with current wording,
 * participant: { name, date }, result: from score(), chosen: { scenarioId: option index }, opts: { logo, sample }
 */
export function renderReport(fw, rc, scenarios, participant, result, chosen, opts = {}) {
  const nav = (f) => band(f, 'nav'), use = (f) => band(f, 'use');
  const subInfo = Object.fromEntries(fw.competencies.flatMap((c) => c.subs.map((s) => [s.id, s])));
  const notEnough = '<p><b>Not enough answers.</b> Too many of these statements were marked Not Applicable to give a score. This is not a low score.</p>';
  const A = (id) => result.approach[id];

  // ---- opening
  const o = rc.opening;
  const opening = `<h2>What conflict navigation is</h2><p class="lead">${esc(o.definition)}</p><p>${esc(o.showsLead)}</p>
<ul>${o.shows.map((s) => `<li><b>${esc(s.label)}:</b> ${esc(s.text)}</li>`).join('')}</ul>
<h2>No approach is wrong</h2>${o.noWrong.map((p) => `<p>${esc(p)}</p>`).join('')}
<div class="keep"><h2>Your five navigation competencies</h2><p>${esc(o.compIntro)}</p>
<div class="tablewrap"><table class="t"><tr><th>Competency</th><th>What it is</th></tr>${o.comps.map((c) => `<tr><td class="nw">${esc(c.name)}</td><td>${esc(c.what)}</td></tr>`).join('')}</table></div></div>`;

  // ---- results at a glance
  const tile = (lab, f) => `<div class="tile"><div class="lab">${lab}</div><div class="big">${f ? display(f) : '–'}</div><div class="sub">${f ? nav(f) : NE}</div></div>`;
  const list = (direction) => {
    const { three, same } = topList(result, direction);
    return `<ol>${three.map((x) => `<li><b>${esc(x.name)}</b> · ${display(x.f)} · ${nav(x.f)}</li>`).join('')}</ol>` +
      (same.length ? `<p class="small mute">Same score as third: ${same.map((x) => esc(x.name)).join(', ')}</p>` : '');
  };
  const arows = fw.approaches.map((a) => {
    const x = A(a.id);
    const marks = (x.everyday ? `<b class="mk e" style="left:${num(x.everyday)}%"></b>` : '') + (x.heated ? `<b class="mk h" style="left:${num(x.heated)}%"></b>` : '');
    return `<div class="crow"><span class="nm">${esc(a.name)}</span>${bar(x.score, marks)}<span class="sc">${x.score ? display(x.score) : '–'}</span><span class="lb">${x.score ? use(x.score) : NE}</span></div>`;
  }).join('');
  const crows = fw.competencies.map((c) => {
    const f = result.comp[c.id];
    return `<div class="crow"><span class="nm">${esc(c.name)}</span>${bar(f)}<span class="sc">${f ? display(f) : '–'}</span><span class="lb">${f ? nav(f) : NE}</span></div>`;
  }).join('');
  const legend = `<div class="tablewrap"><table class="t leg"><tr><th>Score</th>${fw.labels.map((l) => `<td>${l.range}</td>`).join('')}</tr><tr><th>Approach scores</th>${fw.labels.map((l) => `<td>${l.use}</td>`).join('')}</tr><tr><th>Navigation and overall scores</th>${fw.labels.map((l) => `<td>${l.nav}</td>`).join('')}</tr></table></div>`;
  const prompts = patterns(result).map((i) => rc.patterns[i]);
  const glance = `<h2 class="page-break">Your results at a glance</h2>
<div class="tiles3">${tile('Overall score', result.overall)}${tile('Navigation score', result.nav)}${tile('Situational judgment score', result.sj)}</div>
${result.overall ? `<p class="after">${esc(rc.overall.interp[bandIndex(result.overall)])}</p>` : '<p class="after"><b>Not enough answers</b> for an overall score. This is not a low score.</p>'}
<p class="small mute">${esc(rc.overall.note)}</p>
<div class="bars"><h3>Your approaches</h3><div class="axis2"><div></div>${AXIS}<div></div><div></div></div>${arows}
<p class="small mute keyline"><b class="mk e k"></b> everyday disagreements <b class="mk h k"></b> heated disagreements. An approach score shows how often you use an approach, not how well.</p></div>
<div class="bars"><h3>Your navigation skills</h3><div class="axis2"><div></div>${AXIS}<div></div><div></div></div>${crows}${legend}</div>
<div class="tb"><div><h3>Your three highest subcompetencies</h3>${list('top')}</div><div><h3>Your three lowest subcompetencies</h3>${list('bottom')}<p class="small mute">These shape your 90-day plan.</p></div></div>
${prompts.length ? `<div class="keep"><h3 class="gh">Patterns to reflect on</h3>${prompts.map((p) => `<p class="note2">${esc(p.text)}</p>`).join('')}</div>` : ''}`;

  // ---- approaches
  let changed = 0, compared = 0;
  const ablocks = fw.approaches.map((a, i) => {
    const x = A(a.id), t = rc.approach[a.id], five = o.five[i];
    let heat = '';
    if (x.change) {
      compared += 1;
      if (x.change !== 'same') { changed += 1; heat = `<p class="heat"><b>${x.change === 'more' ? 'Used more when heated.' : 'Used less when heated.'}</b> ${esc(t[x.change])}</p>`; }
    } else {
      heat = '<p class="small mute">There were not enough answers to compare everyday and heated disagreements for this approach.</p>';
    }
    return `<div class="sub2"><div class="hd"><b>${esc(a.name)}</b>${bar(x.score)}<span class="sc">${x.score ? display(x.score) : '–'}</span></div><div class="lab">${x.score ? use(x.score) : NE}</div>` +
      `${x.score ? `<p>${esc(t.interp[bandIndex(x.score)])}</p>` : notEnough}<p class="vw"><b>Valuable when:</b> ${esc(lower(five.valuable))}. <b>Unhelpful when overused:</b> ${esc(lower(five.overused))}.</p>${heat}</div>`;
  }).join('');
  const rest = compared - changed > 0
    ? `<p class="note2">${changed ? 'Your other approaches were about the same in everyday and heated disagreements.' : 'Your approaches were about the same in everyday and heated disagreements.'}</p>` : '';
  const approaches = `<h2 class="page-break">Your approaches</h2><p>An approach score shows how often you reported using an approach, not how well you use it. A high or low score is neither good nor bad.</p>${ablocks}${rest}`;

  // ---- navigation skills
  const strong = new Set(strengthSubs(result));
  const comps = fw.competencies.map((c) => {
    const f = result.comp[c.id];
    const subs = c.subs.map((s) => {
      const sf = result.subs[s.id];
      if (!sf) return `<div class="sub2"><div class="hd"><b>${esc(s.name)}</b><span></span><span class="sc">–</span></div>${notEnough}</div>`;
      return `<div class="sub2"><div class="hd"><b>${esc(s.name)}</b>${bar(sf)}<span class="sc">${display(sf)}</span></div><div class="lab">${nav(sf)}</div><p>${esc(rc.sub[s.id].interp[bandIndex(sf)])}</p>` +
        `${strong.has(s.id) ? `<p class="strength"><b>Using this strength.</b> ${esc(rc.sub[s.id].strength)}</p>` : ''}</div>`;
    }).join('');
    return `<div class="chead"><span class="nm">${esc(c.name)}</span><span class="sv">${f ? `${display(f)} · ${nav(f)}` : NE}</span></div>${f ? `<p class="cint">${esc(rc.comp[c.id].interp[bandIndex(f)])}</p>` : notEnough}${subs}`;
  }).join('');
  const navigation = `<h2 class="page-break">Your navigation skills</h2>${result.nav ? `<p>${esc(rc.nav.interp[bandIndex(result.nav)])}</p>` : notEnough}
<p class="small mute">A way to use each of your three highest subcompetencies is shown beside it. Activities for your three lowest are in your 90-day plan.</p>${comps}`;

  // ---- situational judgment
  const best = (q) => q.options.findIndex((x) => x.score === 100);
  const answered = scenarios.filter((q) => chosen[q.id] !== undefined && chosen[q.id] !== null);
  const matched = answered.filter((q) => chosen[q.id] === best(q)), other = answered.filter((q) => chosen[q.id] !== best(q));
  const sj = `<h2 class="page-break">Your situational judgment</h2>
${result.sj ? `<div class="sjh"><div class="tile"><div class="lab">Situational judgment score</div><div class="big">${display(result.sj)}</div><div class="sub">${nav(result.sj)}</div></div><div><p>${esc(rc.sj.interp[bandIndex(result.sj)])}</p><p class="small mute">${esc(rc.sj.note)}</p></div></div>` : notEnough}
<p><b>You chose the best-fitting response in ${matched.length} of ${scenarios.length} scenarios.</b>${matched.length ? ` ${matched.map((q) => esc(rc.scenario[q.id].title)).join(' · ')}` : ''}</p>
${other.length ? `<h3 class="gh">Where your choice differed</h3>${other.map((q) => {
    const x = rc.scenario[q.id], b = best(q), mine = chosen[q.id];
    return `<div class="sf"><h4>${esc(x.title)}</h4><p class="mute">${esc(x.recap)}</p><p><b>Your response:</b> ${esc(q.options[mine].text)} ${esc(x.notes[mine])}</p><p><b>Best-fitting response:</b> ${esc(q.options[b].text)} ${esc(x.why)}</p></div>`;
  }).join('')}` : ''}`;

  // ---- 90-day plan
  const inPlan = planSubs(result);
  const stageNames = rc.plan.stages.map((s) => s.split(':')[0]);
  const plan = `<h2 class="page-break">Your 90-day plan</h2>${inPlan.length
    ? `<p>${esc(rc.plan.opening)}</p>${inPlan.map((x, k) => `<div class="pl"><div class="plh"><b>${k + 1}. ${esc(x.name)}</b><span>${display(x.f)} · ${nav(x.f)}</span></div><div class="plg"><table class="stg">${rc.sub[x.id].plan.map((p, i) => `<tr><td>${esc(stageNames[i])}</td><td>${esc(p)}</td></tr>`).join('')}</table><div><h4>Activities to try</h4><ol>${rc.sub[x.id].activities.map((a) => `<li>${esc(a)}</li>`).join('')}</ol></div></div></div>`).join('')}<p class="small mute">${rc.plan.stages.map(esc).join(' · ')}</p>`
    : `<p>${esc(rc.plan.steadyLead)}</p><table class="stg">${rc.plan.steady.map((s) => { const i = s.indexOf(':'); return `<tr><td>${esc(s.slice(0, i))}</td><td>${esc(s.slice(i + 1).trim())}</td></tr>`; }).join('')}</table>`}
<div class="note2"><b>Day 90.</b> ${esc(rc.plan.day90.replace(/^At day 90, l/, 'L'))}</div>`;

  // ---- building your range
  const start = new Set(startHere(result));
  const full = rc.coaching.moves.filter((m) => start.has(m.approach)).map((m) =>
    `<div class="mv"><div class="mvh"><span class="shb">Start here</span><b>${esc(m.name)}</b><span class="mute">${esc(m.lead)}</span></div><div class="plg even"><div><h4>Use it when</h4><ul>${m.when.map((w) => `<li>${esc(w)}</li>`).join('')}</ul><h4>Words to try</h4><p>${esc(m.words)}</p></div>` +
    `<div><h4>How to do it</h4><ol>${m.how.map((w) => `<li>${esc(w)}</li>`).join('')}</ol><h4>Practice this month</h4><p>${esc(m.practice)}</p></div></div></div>`).join('');
  const shortRows = rc.coaching.short.map((m, i) => (start.has(APPROACHES[i]) ? '' :
    `<tr><td class="nw"><b>${esc(m.name)}</b><br><span class="mute">instead of ${esc(fw.approaches[i].name)}</span></td><td>${esc(m.when)}</td><td>${esc(m.first)}</td><td>${esc(m.words)}</td></tr>`)).join('');
  const coaching = `<h2 class="page-break">Building your range</h2>${rc.coaching.intro.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join('')}<p class="small mute">${esc(rc.coaching.intro[2])}</p>${full}
${shortRows ? `<div class="tablewrap"><table class="t cm"><tr><th>Counter-move</th><th>Use it when</th><th>First step</th><th>Words to try</th></tr>${shortRows}</table></div>` : ''}`;

  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const mast = `<div class="mast${opts.logo ? ' has-logo' : ''}"><div><div class="kicker">Elephant in Mind</div><h1>${esc(fw.assessmentName)}</h1><div class="who">${who}</div>` +
    `${opts.sample ? '<div class="sample-flag">Sample report</div>' : ''}</div>${opts.logo ? `<img class="logo" src="${opts.logo}" alt="">` : ''}</div>`;

  return `<div class="pcni">${mast}${opening}${glance}${approaches}${navigation}${sj}${plan}${coaching}<p class="fine">${esc(rc.use)}</p></div>`;
}

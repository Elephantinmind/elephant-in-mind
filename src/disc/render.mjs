// HTML rendering for the DISC report, the paper masters and the paper assessment.
// Pure string functions with no dependencies, so the same code runs in Node and in the browser.
import { LETTERS, SETTINGS, ITEMS_PER_FRAME } from './scoring.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlPage(title, css, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

const pct = (n) => Math.floor((n / ITEMS_PER_FRAME) * 100 + 0.5);
const styleTitle = (c, code) => (code === 'Level' ? c.level.title : c.styles[code].title);
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

// ---------- shared report sections ----------
function mast(kicker, title, whoHtml, logo) {
  const text = `<div><div class="kicker">${esc(kicker)}</div><h1>${esc(title)}</h1><div class="who">${whoHtml}</div></div>`;
  return `<div class="mast${logo ? ' has-logo' : ''}">${text}${logo ? `<img class="logo" src="${logo}" alt="">` : ''}</div>`;
}

function principles(c) {
  return `<h2>The five principles of DISC</h2><div class="principles">${c.principles
    .map((p) => `<div class="principle"><b>${esc(p.title)}</b>${esc(p.text)}</div>`)
    .join('')}</div>`;
}

function fourStyles(c) {
  const f = c.fourStyles;
  const rows = f.rows
    .map(
      (r) =>
        `<tr><td class="nw"><span class="badge">${r.letter}</span>${esc(c.letterNames[r.letter])}</td><td>${esc(r.brief)}</td><td>${esc(r.motivated)}</td><td>${esc(r.stressed)}</td></tr>`
    )
    .join('');
  return `<div class="avoid"><h2>The four styles</h2><p>${esc(f.intro)}</p>
  <table class="t"><thead><tr><th>Style</th><th>In brief</th><th>People with this style often report being motivated by</th><th>People with this style often report being stressed by</th></tr></thead><tbody>${rows}</tbody></table></div>
  <div class="relate avoid">${quadrant(c)}<div>
  <p><b>How the styles relate.</b> ${esc(f.relate)}</p>
  <p><b>Two-letter styles.</b> ${esc(f.twoLetter)}</p>
  <p><b>Level.</b> ${esc(f.level)}</p></div></div>`;
}

function quadrant(c) {
  const cell = (L) => `<div class="qc"><span class="ql">${L}</span><b>${esc(c.letterNames[L])}</b><span>${c.domains[L].map(esc).join('<br>')}</span></div>`;
  return `<div class="quad"><span></span><span class="qa">${esc(c.axes.task)}</span><span class="qa">${esc(c.axes.people)}</span>
  <span class="qr">${esc(c.axes.fast)}</span>${cell('D')}${cell('I')}
  <span class="qr">${esc(c.axes.measured)}</span>${cell('C')}${cell('S')}</div>`;
}

function frames(c) {
  const f = c.frames;
  return `<div class="avoid"><h2>Foundational and Environmental results</h2><p>${esc(f.intro)}</p>
  <ul><li><b>Foundational style.</b> ${esc(f.foundational)}</li><li><b>Environmental style.</b> ${esc(f.environmental)}</li></ul>
  <p>${esc(f.gap)}</p></div>`;
}

function list(items) {
  return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

function withList(c, w) {
  return `<ul class="withlist">${LETTERS.map(
    (L) => `<li><b>With ${esc(c.letterNames[L])} colleagues</b><span>${esc(w[L])}</span></li>`
  ).join('')}</ul>`;
}

/** One style write-up. which = heading label such as "Your Foundational style". */
export function styleWriteup(c, code, which) {
  const head = `<div class="style-head page-break"><span class="style-code">${esc(code)}</span><span><span class="which">${esc(which)}</span><span class="name">${esc(styleTitle(c, code))}</span></span></div>
  <p class="critical">${esc(c.critical)}</p>`;
  if (code === 'Level') {
    const lv = c.level;
    const cards = lv.sections
      .map((s) => `<div class="card"><h3>${esc(s.label)}</h3>${s.items ? list(s.items) : `<p>${esc(s.text)}</p>`}</div>`)
      .join('');
    const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
    const sum = (key) => `<ul>${c.fourStyles.rows.map((r) => `<li><b>${esc(c.letterNames[r.letter])}:</b> ${esc(lower(r[key]))}</li>`).join('')}</ul>`;
    const rf = lv.reflect;
    return `${head}<p class="summary">${esc(lv.summary)}</p><div class="two">${cards}</div>
    <div class="card"><h3>${esc(rf.label)}</h3><p>${esc(rf.text)}</p>
      <div class="two"><div><p class="sublabel">${esc(rf.motivatedLabel)}</p>${sum('motivated')}</div><div><p class="sublabel">${esc(rf.stressedLabel)}</p>${sum('stressed')}</div></div></div>
    <div class="card"><h3>${esc(c.labels.with)}</h3>${withList(c, lv.with)}</div>`;
  }
  const s = c.styles[code];
  const card = (key) => `<div class="card"><h3>${esc(c.labels[key])}</h3>${list(s[key])}</div>`;
  return `${head}<p class="summary">${esc(s.summary)}</p>
  <div class="two">${card('looks')}${card('others')}${card('motivated')}${card('stressed')}</div>
  <div class="card"><h3>${esc(c.labels.with)}</h3>${withList(c, s.with)}</div>`;
}

function reflection(c) {
  return `<div class="avoid"><h2>Reflection questions</h2><ol class="reflect">${c.reflection
    .map((q) => `<li>${esc(q)}<div class="rule"></div><div class="rule"></div></li>`)
    .join('')}</ol></div>`;
}

function bars(c, counts, style) {
  const on = style === 'Level' ? '' : style;
  const rows = LETTERS.map((L) => {
    const n = counts[L];
    return `<div class="bar${on.includes(L) ? ' on' : ''}"><span class="L">${L}</span><div class="track"><div class="fill" style="width:${(n / ITEMS_PER_FRAME) * 100}%"></div><div class="even"></div></div><span class="val">${n} of ${ITEMS_PER_FRAME} (${pct(n)}%)</span></div>`;
  }).join('');
  return `<div class="bars">${rows}</div><div class="small mute">Dashed line: an even split of 10 answers per style.</div>`;
}

function blankBars() {
  const rows = LETTERS.map(
    (L) => `<div class="bar"><span class="L">${L}</span><div class="track blank"></div><span class="val"><span class="box"></span></span></div>`
  ).join('');
  return `<div class="bars">${rows}<div class="axis"><span></span><span class="ticks"><span>0</span><span>10</span><span>20</span><span>30</span><span>40</span></span><span></span></div></div>`;
}

// ---------- completed report ----------
/**
 * c: report content, participant: { name, date }, result: output of scoreAssessment().
 * opts.sample: true adds a "Sample" flag.
 */
export function renderReport(c, participant, result, opts = {}) {
  const { foundational: F, environmental: E, differential: D, relation } = result;
  const tileStyle = (r) =>
    `<div class="big">${esc(r.style)}</div><div class="sub">${esc(styleTitle(c, r.style))}${r.band ? ` · ${r.band} strength` : ''}</div>`;
  const who = `<span><span class="k">Name</span>${esc(participant.name)}</span><span><span class="k">Date</span>${esc(participant.date)}</span>`;
  const panel = (r, frame) => `<div class="panel"><div class="lab">${esc(c.frameNames[frame])} style · ${esc(c.frameTags[frame])} questions</div>
    <div class="style">${esc(r.style)}<span>${esc(styleTitle(c, r.style))}</span></div>
    ${bars(c, r.counts, r.style)}
    <p style="margin-top:7pt">${r.band ? `<span class="pill solid">${r.band} strength</span>` : '<span class="pill">Level</span>'}${r.mixed ? '<span class="pill">Mixed pattern</span>' : ''}</p>
    <p>${esc(r.band ? c.strength[r.band] : c.strength.Level)}${r.mixed ? ' ' + esc(c.strength.mixed) : ''}</p></div>`;
  const change = LETTERS.map((L) => `<span><b>${L}</b>${signed(D.change[L])}</span>`).join('');
  const envSection =
    relation === 'same'
      ? `<div class="style-head page-break"><span class="style-code">${esc(E.style)}</span><span><span class="which">Your Environmental style</span><span class="name">${esc(styleTitle(c, E.style))}</span></span></div><p>${esc(c.compare.same)}</p>`
      : styleWriteup(c, E.style, 'Your Environmental style');
  return `${mast('Personal report', `${c.assessmentName} Report`, who, c.brand && c.brand.logo)}
  ${opts.sample ? '<div class="sample-flag">Sample report · fictional participant</div>' : ''}
  <div class="tiles">
    <div class="tile"><div class="lab">Foundational style</div>${tileStyle(F)}</div>
    <div class="tile"><div class="lab">Environmental style</div>${tileStyle(E)}</div>
    <div class="tile"><div class="lab">Differential</div><div class="big">${D.value}</div><div class="sub">${esc(D.band)} · scale of 0 to 100</div></div>
  </div>
  ${principles(c)}
  <div class="page-break"></div>${fourStyles(c)}
  <div class="page-break"></div>${frames(c)}
  <h2>Your results</h2>
  <div class="results">${panel(F, 'foundational')}${panel(E, 'environmental')}</div>
  <div class="diff"><div><div class="lab small mute">DIFFERENTIAL</div><div class="num">${D.value}</div><div class="of">on a scale of 0 to 100</div></div>
    <div><p><span class="pill solid">${esc(D.band)}</span></p><p>${esc(c.differential[D.band])}</p>
    <div class="small mute">Change by style, Environmental minus Foundational, in answers out of 40:</div><div class="chg">${change}</div>
    <p style="margin-top:6pt">${esc(c.compare[relation])}</p></div></div>
  ${styleWriteup(c, F.style, 'Your Foundational style')}
  ${envSection}
  ${reflection(c)}`;
}

// ---------- blank master copy for hand-scored participants ----------
export function renderMaster(c, code, cfg = SETTINGS) {
  const who = `<span><span class="k">Name</span><span class="fill-line"></span></span><span><span class="k">Date</span><span class="fill-line short"></span></span>`;
  const blankPanel = (frame) => `<div class="panel"><div class="lab">${esc(c.frameNames[frame])} style · ${esc(c.frameTags[frame])} questions</div>
    ${blankBars()}
    <p style="margin-top:6pt"><b>Style:</b> <span class="fill-line short"></span></p>
    <div class="checks"><span><span class="chk"></span>High</span><span><span class="chk"></span>Medium</span><span><span class="chk"></span>Low</span><span><span class="chk"></span>Level</span><span><span class="chk"></span>Mixed pattern</span></div></div>`;
  const [a, m] = cfg.shiftCuts;
  const meaning = `<table class="t"><thead><tr><th>Marked on your copy</th><th>What it means</th></tr></thead><tbody>
    ${['High', 'Medium', 'Low'].map((b) => `<tr><td class="nw">${b} strength</td><td>${esc(c.strength[b])}</td></tr>`).join('')}
    <tr><td class="nw">Mixed pattern</td><td>${esc(c.strength.mixed)}</td></tr>
    <tr><td class="nw">Aligned (0 to ${a})</td><td>${esc(c.differential['Aligned'])}</td></tr>
    <tr><td class="nw">Moderate shift (${a + 1} to ${m})</td><td>${esc(c.differential['Moderate shift'])}</td></tr>
    <tr><td class="nw">Substantial shift (${m + 1} to 100)</td><td>${esc(c.differential['Substantial shift'])}</td></tr>
  </tbody></table>`;
  return `${mast('Personal report · paper copy', `${c.assessmentName} Report`, who, c.brand && c.brand.logo)}
  <div class="tiles" style="grid-template-columns:1fr 2fr">
    <div class="tile"><div class="lab">Result on this copy</div><div class="big">${esc(code)}</div><div class="sub">${esc(styleTitle(c, code))}</div></div>
    <div class="tile"><div class="lab">This result is my</div><div class="checks" style="margin-top:9pt;font-size:10pt"><span><span class="chk"></span>Foundational style</span><span><span class="chk"></span>Environmental style</span><span><span class="chk"></span>Both</span></div><div class="sub mute">If your two results differ, you will receive a second copy for the other style.</div></div>
  </div>
  ${principles(c)}
  <div class="page-break"></div>${fourStyles(c)}
  ${frames(c)}
  <h2 class="page-break">Your results</h2>
  <p class="mute">Filled in by your facilitator from your answer sheet. Each bar is shaded to the number of answers, out of 40, that matched that style.</p>
  <div class="results">${blankPanel('foundational')}${blankPanel('environmental')}</div>
  <div class="diff"><div><div class="lab small mute">DIFFERENTIAL</div><div style="margin-top:4pt"><span class="box" style="width:60pt;height:34pt"></span></div><div class="of">on a scale of 0 to 100</div></div>
    <div><div class="checks"><span><span class="chk"></span>Aligned</span><span><span class="chk"></span>Moderate shift</span><span><span class="chk"></span>Substantial shift</span></div>
    <div class="small mute" style="margin-top:6pt">Change by style, Environmental minus Foundational, in answers out of 40:</div>
    <div class="chg" style="gap:12pt">${LETTERS.map((L) => `<span><b>${L}</b><span class="box" style="width:26pt;height:16pt"></span></span>`).join('')}</div></div></div>
  ${meaning}
  ${styleWriteup(c, code, 'Your style')}
  ${reflection(c)}`;
}

// ---------- paper assessment ----------
const tagHtml = (c, frame) => `<span class="tag${frame === 'environmental' ? ' role' : ''}">${esc(c.frameTags[frame])}</span>`;

export function renderBooklet(c, bank) {
  const qs = bank.items
    .map((it) => {
      const opts = [...it.order]
        .map((L, i) => `<li><span class="l">${'ABCD'[i]}</span><span>${esc(it.options.find((o) => o.letter === L).text)}</span></li>`)
        .join('');
      return `<div class="q"><div class="qhead"><span class="qn">${it.master_number}</span>${tagHtml(c, it.frame)}</div><div class="stem">${esc(it.stem)}</div><ul class="opts">${opts}</ul></div>`;
    })
    .join('');
  return `${mast('Paper version · question booklet', c.assessmentName, '<span>Mark your answers on the separate answer sheet. Please do not write in this booklet.</span>', c.brand && c.brand.logo)}
  <div class="instructions"><b>How to complete this assessment</b>
  <ol>
    <li>There are 80 questions. Each has four options: A, B, C and D.</li>
    <li>Choose the <b>one</b> option that is most like you and circle its letter on the answer sheet.</li>
    <li>Read the tag on each question. ${tagHtml(c, 'foundational')} asks what you would do when the choice is entirely yours. ${tagHtml(c, 'environmental')} asks what you actually do in your present job.</li>
    <li>Some questions resemble each other under the two tags. They ask about different things, so answer each one on its own.</li>
    <li>There are no right or wrong answers, and no style is better than another. Go with your first honest response.</li>
    <li>Answer every question. Allow about 20 to 25 minutes.</li>
  </ol></div>
  <div class="qs">${qs}</div>`;
}

function grid(bank, rowHtml, headHtml) {
  const cols = [0, 1, 2, 3]
    .map((k) => {
      const rows = bank.items.slice(k * 20, k * 20 + 20).map(rowHtml).join('');
      return `<div><div class="colhead">${headHtml}</div>${rows}</div>`;
    })
    .join('');
  return `<div class="sheet">${cols}</div>`;
}

const legend = `<div class="legend"><span><span class="swatch"></span><b>N</b> Natural preference question</span><span><span class="swatch role"></span><b>R</b> Current role question</span></div>`;

export function renderAnswerSheet(c, bank) {
  const who = `<span><span class="k">Name</span><span class="fill-line"></span></span><span><span class="k">Date</span><span class="fill-line short"></span></span>`;
  const row = (it) => {
    const role = it.frame === 'environmental';
    return `<div class="ar${role ? ' role' : ''}"><span class="n">${it.master_number}<small>${role ? 'R' : 'N'}</small></span>${'ABCD'
      .split('')
      .map((l) => `<span class="circ">${l}</span>`)
      .join('')}<span class="scorebox"></span></div>`;
  };
  return `${mast('Paper version · answer sheet', c.assessmentName, who, c.brand && c.brand.logo)}
  <p style="margin:8pt 0 0">Circle <b>one</b> letter for each question. Leave the dashed boxes empty; they are for scoring.</p>
  ${legend}
  ${grid(bank, row, '<span>No.</span><span>A</span><span>B</span><span>C</span><span>D</span><span>Score</span>')}`;
}

export function renderKey(c, bank) {
  const row = (it) => {
    const role = it.frame === 'environmental';
    return `<div class="ar key${role ? ' role' : ''}"><span class="n">${it.master_number}<small>${role ? 'R' : 'N'}</small></span>${[...it.order]
      .map((L) => `<span class="kc">${L}</span>`)
      .join('')}<span></span></div>`;
  };
  return `${mast('Administrator only · answer key', `${c.assessmentName}: Answer Key`, '<span>Keep this page away from participants. It shows which style each option belongs to.</span>', c.brand && c.brand.logo)}
  <p style="margin:8pt 0 0">For each question, find the letter the participant circled (A, B, C or D). The key shows the style that option belongs to: <b>D</b>, <b>I</b>, <b>S</b> or <b>C</b>. Write that style letter in the dashed box on the answer sheet.</p>
  ${legend}
  ${grid(bank, row, '<span>No.</span><span>A</span><span>B</span><span>C</span><span>D</span><span></span>')}`;
}

export function renderWorksheet(c, cfg = SETTINGS) {
  const p = cfg.primaryMin, s = cfg.secondMin;
  const [m1, h1] = cfg.oneLetter, [m2, h2] = cfg.twoLetter, [a, m] = cfg.shiftCuts;
  const who = `<span><span class="k">Participant</span><span class="fill-line"></span></span><span><span class="k">Date</span><span class="fill-line short"></span></span>`;
  const step = (n, title, body) => `<div class="step"><h3><span class="sn">${n}</span>${title}</h3>${body}</div>`;
  const tallyRow = (label, cls) => `<tr class="${cls}"><td class="lab">${label}</td>${'<td class="cell"></td>'.repeat(4)}<td class="cell">40</td></tr>`;
  return `${mast('Administrator only · scoring worksheet', `${c.assessmentName}: Scoring Worksheet`, who, c.brand && c.brand.logo)}
  ${step(1, 'Write a style letter beside every answer', `<p>Using the answer key, write D, I, S or C in the dashed box beside each circled answer on the answer sheet.</p>`)}
  ${step(2, 'Count the letters', `<p>Count the letters in the unshaded rows and in the shaded rows separately. Each row of counts must add up to 40.</p>
    <table class="tally"><thead><tr><th style="text-align:left">Rows on the answer sheet</th><th>D</th><th>I</th><th>S</th><th>C</th><th>Total</th></tr></thead><tbody>
    ${tallyRow('<b>Foundational</b><br>unshaded rows (N)', '')}${tallyRow('<b>Environmental</b><br>shaded rows (R)', 'role')}</tbody></table>`)}
  ${step(3, 'Work out each style', `<p>The styles sit in a circle: D, I, S, C, and back to D. Neighbors are D and I, I and S, S and C, C and D. Opposites are D and S, I and C. Apply these rules to each row of counts.</p>
    <ul>
      <li><b>Level check.</b> The result is Level if any one of these is true: the highest count is ${p - 1} or lower; the highest count leads the third-highest by ${cfg.bunchGap - 1} or less; the two highest counts are tied and are opposites.</li>
      <li><b>Primary letter.</b> The letter with the highest count.</li>
      <li><b>Second letter.</b> Look at the primary letter's two neighbors. The stronger neighbor becomes the second letter if it scored ${s} or more, and at least ${cfg.leanGap} more than the other neighbor. Otherwise the style is the primary letter alone.</li>
      <li><b>Tie for highest between neighbors.</b> Report both letters. The letter whose other neighbor scored higher goes first. If that is also tied, use D-I-S-C order.</li>
      <li><b>Mixed pattern.</b> Tick this if the opposite of the primary letter scored ${s} or more.</li>
    </ul>`)}
  ${step(4, 'Find the strength of each style', `<p>Add up the answers that match the style's letter or letters. A mixed pattern lowers the band by one step, never below Low. Level has no band.</p>
    <table class="t"><thead><tr><th>Style type</th><th>Count</th><th>Low</th><th>Medium</th><th>High</th></tr></thead><tbody>
    <tr><td class="nw">One letter</td><td>Answers matching that letter</td><td>${p} to ${m1 - 1}</td><td>${m1} to ${h1 - 1}</td><td>${h1} to 40</td></tr>
    <tr><td class="nw">Two letters</td><td>Answers matching either letter</td><td>${p + s} to ${m2 - 1}</td><td>${m2} to ${h2 - 1}</td><td>${h2} to 40</td></tr></tbody></table>`)}
  ${step(5, 'Calculate the differential', `<p>For each letter, take the difference between its two counts and ignore the sign. Add the four differences, multiply by 1.25, and round halves up.</p>
    <p style="font-size:10pt;margin:6pt 0">( <span class="box"></span> + <span class="box"></span> + <span class="box"></span> + <span class="box"></span> ) &times; 1.25 = <span class="box" style="width:44pt"></span></p>
    <p><b>0 to ${a}</b> Aligned &nbsp;·&nbsp; <b>${a + 1} to ${m}</b> Moderate shift &nbsp;·&nbsp; <b>${m + 1} to 100</b> Substantial shift</p>`)}
  ${step(6, 'Record the results and hand out the report', `<div class="resultline"><div>Foundational style and strength</div><div>Environmental style and strength</div><div>Differential and band</div></div>
    <p style="margin-top:7pt">Copy the counts, styles, strength bands and differential onto the paper copy of the report for the participant's style. If the two styles differ, fill in a copy for each.</p>`)}`;
}

export function renderAdminGuide(c, formLabel) {
  return `${mast('Administrator only · guide', `${c.assessmentName}: Paper Version Guide`, `<span>${esc(formLabel)}</span>`, c.brand && c.brand.logo)}
  <h2>What is in the paper version</h2>
  <table class="t"><thead><tr><th>Item</th><th>Who gets it</th><th>Notes</th></tr></thead><tbody>
    <tr><td class="nw">Question booklet</td><td>Participant</td><td>80 questions in a fixed order. Reusable, because answers go on the answer sheet.</td></tr>
    <tr><td class="nw">Answer sheet</td><td>Participant</td><td>One page. Print one per participant.</td></tr>
    <tr><td class="nw">Answer key</td><td>Administrator</td><td>Matches this booklet only. Keep it away from participants.</td></tr>
    <tr><td class="nw">Scoring worksheet</td><td>Administrator</td><td>One page of steps and blanks. Print one per participant.</td></tr>
    <tr><td class="nw">Report copies</td><td>Participant</td><td>13 paper copies of the report, one for each style and one for Level.</td></tr>
  </tbody></table>
  <h2>Giving the assessment</h2>
  <ul>
    <li>Hand each participant a booklet and an answer sheet. Allow about 20 to 25 minutes.</li>
    <li>Point out the two tags. <b>Natural preference</b> questions ask what the person would do when the choice is entirely theirs. <b>Current role</b> questions ask what they actually do in their present job.</li>
    <li>Ask participants to answer every question with one letter only. A sheet with blanks or double answers cannot be scored correctly, because each set must total 40.</li>
  </ul>
  <h2>Scoring</h2>
  <ul>
    <li>Follow the six steps on the scoring worksheet. Expect scoring to take several minutes per sheet.</li>
    <li>Check that each row of counts adds up to 40 before working out a style.</li>
    <li>Hand the participant the report copy for their Foundational style, with their results written in. If the Environmental style is different, add the copy for that style too.</li>
  </ul>
  <h2>Keeping the paper and online versions in step</h2>
  <p>The answer key belongs to this booklet. If any question wording changes, the booklet, answer key and online version should all be reissued together under a new form label.</p>`;
}

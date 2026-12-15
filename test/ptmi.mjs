// End-to-end test of the PTMI API and scoring rules, with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { score, display, band, num, favorable, activities, roomToImprove, mostFavorable, matches, patterns, DIMENSIONS, MAINS } from '../src/ptmi/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/ptmi/data/' + f, import.meta.url)));
const bank = read('questions.json'), fw = read('framework.json'), rc = read('report_content.json');
const stByText = Object.fromEntries(bank.statements.map((it) => [it.text, it]));
const IDS = DIMENSIONS.map((d) => d.id);

function makeEnv(extra = {}) {
  const kv = new Map(), sent = [], rendered = [];
  return {
    kv, sent, rendered,
    env: {
      ADMIN_PASSWORD: 'correct horse battery',
      FROM_EMAIL: 'reports@elephantinmind.com', FROM_NAME: 'Elephant in Mind',
      DEFAULT_ADMIN_EMAIL: 'backup@example.com', REPORT_TIMEZONE: 'America/New_York',
      STORE: {
        async get(k, type) { const v = kv.get(k); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { kv.set(k, String(v)); },
        async delete(k) { kv.delete(k); },
      },
      ASSETS: { fetch: async () => new Response('asset') },
      EMAIL: { async send(m) { sent.push(m); return { messageId: 'test-' + sent.length }; } },
      PDF_RENDERER: async (html, footer) => { rendered.push({ html, footer }); return new Uint8Array([37, 80, 68, 70]); },
      ...extra,
    },
  };
}
const call = async (env, path, { method = 'GET', body, token, ip = '203.0.113.9' } = {}) => {
  const res = await worker.fetch(new Request('https://elephantinmind.com' + path, {
    method,
    headers: { 'CF-Connecting-IP': ip, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  let data = null;
  try { data = await res.clone().json(); } catch { /* not json */ }
  return { status: res.status, data, res };
};

// ---------- data ----------
assert.equal(bank.statements.length, 48);
assert.equal(IDS.length, 12); assert.equal(MAINS.length, 3); assert.equal(fw.domains.length, 3);
assert.equal(fw.parts.length, 1);
assert.equal(fw.parts[0].perPage.reduce((a, b) => a + b, 0), 48);
assert.equal(new Set(bank.statements.map((it) => it.id)).size, 48);
assert.equal(new Set(bank.statements.map((it) => it.text)).size, 48);
for (const d of fw.dimensions) {
  assert.deepEqual(bank.statements.filter((it) => it.dim === d.id).map((it) => it.id), [1, 2, 3, 4].map((n) => `${d.id}-Q0${n}`), d.id);
  assert.ok(d.definition && ['lower', 'higher', 'context'].includes(d.preferred), d.id);
  if (d.id === 'MT03') assert.ok(!rc.activities[d.id] && d.preferred === 'context' && d.main === null);
  else assert.equal(rc.activities[d.id].length, 2, d.id);
}
assert.deepEqual(fw.dimensions.filter((d) => d.main).map((d) => d.id).sort(), MAINS.flatMap((m) => m.dimensions).sort());
assert.deepEqual(MAINS.map((m) => [m.id, m.dimensions.length, m.kind, m.preferred]), [['MT', 2, 'frequency', 'lower'], ['PR', 4, 'frequency', 'lower'], ['PT', 4, 'developmental', 'higher']]);
for (const m of fw.mains) assert.ok(rc.interp[m.id].length === 5 && m.line && rc.interp[m.id].every((t) => t.startsWith('Your responses indicate that ')), m.id);
assert.deepEqual(Object.keys(rc.patterns).sort(), ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10']);
assert.deepEqual(fw.bands.map((b) => b.min), [85, 70, 50, 25, 0]);
// Limits that keep the report on two pages. The page test was run with wording at these lengths.
const words = (s) => s.split(/\s+/).length;
assert.ok(Object.values(rc.interp).flat().every((t) => words(t) <= 38), 'an interpretation is over 38 words');
assert.ok(Object.values(rc.patterns).every((p) => words(p.text) <= 46 && words(p.title) <= 7), 'a pattern is over 46 words');
assert.ok(Object.values(rc.activities).flat().every((t) => words(t) <= 40), 'an activity is over 40 words');
assert.ok(fw.dimensions.every((d) => words(d.definition) <= 11), 'a dimension definition is over 11 words');
// the front end shows the approved instructions
const appJs = fs.readFileSync(new URL('../public/ptmi/app.js', import.meta.url), 'utf8');
for (const t of [fw.intro.opening, fw.intro.reassure, fw.parts[0].instruction]) assert.ok(appJs.includes(t), t.slice(0, 40));

// ---------- scoring ----------
// by: answers by dimension or statement ID; anything else gets the default. null is Not Applicable.
const make = (def, by = {}) => Object.fromEntries(bank.statements.map((it) => [it.id, it.id in by ? by[it.id] : it.dim in by ? by[it.dim] : it.dim.slice(0, 2) in by ? by[it.dim.slice(0, 2)] : def]));
const acts = (r) => activities(r).map((a) => `${a.id}-${a.n + 1}`);
{
  // the same answer to everything
  for (const [v, want] of [[0, '0.0'], [2, '50.0'], [3, '75.0'], [4, '100.0']]) {
    const r = score(make(v));
    assert.ok(IDS.every((id) => display(r.dim[id]) === want) && MAINS.every((m) => display(r.main[m.id]) === want));
  }
  let r = score(make(3));
  assert.deepEqual(MAINS.map((m) => band(r.main[m.id], m.kind)), ['Frequent', 'Frequent', 'Demonstrated Strength']);
  assert.equal(band(r.dim.MT03, 'frequency'), 'Frequent'); assert.equal(band(r.dim.MT04, 'developmental'), 'Demonstrated Strength');

  // the framework's illustrative report: 80 Frequent, 65 Moderate, 85 Established Strength
  // (dimension scores of 75 and 87.5; 62.5, 56.25, 81.25, 62.5 would be the nearest reachable values, so check the rule on the labels)
  r = score(make(2, { MT01: 3, 'MT02-Q01': 4, 'MT02-Q02': 4, 'MT02-Q03': 3, 'MT02-Q04': 3 }));
  assert.equal(display(r.dim.MT02), '87.5'); assert.equal(display(r.main.MT), '81.3'); assert.equal(band(r.main.MT, 'frequency'), 'Frequent');

  // labels at each cut-off, both kinds
  const one = (k) => score(make(0, { PR01: null, PR02: null, 'PR03-Q01': Math.min(4, k), 'PR03-Q02': Math.min(4, Math.max(0, k - 4)), 'PR03-Q03': Math.min(4, Math.max(0, k - 8)), 'PR03-Q04': Math.max(0, k - 12) })).dim.PR03;
  assert.deepEqual([0, 3, 4, 7, 8, 11, 12, 13, 14, 16].map((k) => [display(one(k)), band(one(k), 'frequency')]), [
    ['0.0', 'Infrequent'], ['18.8', 'Infrequent'], ['25.0', 'Occasional'], ['43.8', 'Occasional'], ['50.0', 'Moderate'], ['68.8', 'Moderate'],
    ['75.0', 'Frequent'], ['81.3', 'Frequent'], ['87.5', 'Very Frequent'], ['100.0', 'Very Frequent']]);
  assert.deepEqual([3, 4, 8, 12, 14].map((k) => band(one(k), 'developmental')), ['Priority Development Area', 'Growth Opportunity', 'Developing Competency', 'Demonstrated Strength', 'Established Strength']);

  // Not Applicable: three of four statements score a dimension, two do not
  r = score(make(3, { 'PR01-Q01': null }));
  assert.equal(display(r.dim.PR01), '75.0'); assert.equal(display(r.main.PR), '75.0');
  r = score(make(3, { 'PR01-Q01': null, 'PR01-Q02': 0 }));
  assert.equal(display(r.dim.PR01), '50.0'); assert.equal(num(r.dim.PR01), 50); assert.equal(display(r.main.PR), '68.8');
  r = score(make(3, { 'PR01-Q01': null, 'PR01-Q02': null }));
  assert.equal(r.dim.PR01, null); assert.equal(display(r.main.PR), '75.0'); // three of four dimensions still give the main score
  r = score(make(3, { 'PR01-Q01': null, 'PR01-Q02': null, 'PR02-Q01': null, 'PR02-Q02': null }));
  assert.equal(r.main.PR, null); assert.ok(r.main.PT && r.main.MT);
  r = score(make(2, { 'MT01-Q01': null, 'MT01-Q02': null }));
  assert.equal(r.main.MT, null); assert.equal(display(r.dim.MT02), '50.0'); // Disruptive Multitasking needs both of its dimensions
  r = score(make(2, { MT03: null }));
  assert.equal(r.dim.MT03, null); assert.equal(display(r.main.MT), '50.0'); // Backtasking is not part of a main score
  // thirds stay exact: 84.896 is shown as 84.9 and labelled below the 85 cut-off
  r = score(make(3, { 'PT01-Q01': null, 'PT01-Q02': 3, 'PT01-Q03': 3, 'PT01-Q04': 4, 'PT02-Q01': 4, 'PT02-Q02': 4, 'PT03-Q01': 4, 'PT03-Q02': 4, 'PT04-Q01': 4 }));
  assert.deepEqual(['PT01', 'PT02', 'PT03', 'PT04'].map((d) => display(r.dim[d])), ['83.3', '87.5', '87.5', '81.3']);
  assert.equal(display(r.main.PT), '84.9'); assert.equal(band(r.main.PT, 'developmental'), 'Demonstrated Strength');

  // preferred range
  r = score(make(2, { PR: 1, PT: 3, MT03: 0 }));
  assert.ok(favorable('PR', r.main.PR) && favorable('PT', r.main.PT) && !favorable('MT', r.main.MT));
  assert.ok(favorable('PR02', r.dim.PR02) && favorable('PT03', r.dim.PT03) && !favorable('MT01', r.dim.MT01) && !favorable('MT04', r.dim.MT04));
  assert.ok(!favorable('MT03', r.dim.MT03) && !favorable('MT03', score(make(4)).dim.MT03)); // Backtasking never is

  // activities, room to improve and the favorable line
  r = score(make(2));
  assert.deepEqual(acts(r), ['MT01-1', 'MT02-1', 'MT04-1']); assert.deepEqual(mostFavorable(r), []); assert.deepEqual(patterns(r), []);
  r = score(make(0, { PT: 4, MT04: 4 }));
  assert.deepEqual(acts(r), []); assert.deepEqual(patterns(r), ['P10']); assert.deepEqual(mostFavorable(r), ['MT01', 'MT02', 'MT04']);
  r = score(make(4));
  assert.deepEqual(acts(r), ['MT01-1', 'MT02-1', 'PR01-1']); assert.deepEqual(patterns(r), ['P01']); assert.ok(matches(r).P02 && matches(r).P06 && !matches(r).P10);
  assert.deepEqual(mostFavorable(r), ['MT04', 'PT01', 'PT02']);
  r = score(make(0, { PT: 4, MT04: 4, PR03: 2 }));
  assert.deepEqual(acts(r), ['PR03-1', 'PR03-2']); assert.deepEqual(roomToImprove(r), ['PR03']);
  r = score(make(0, { PT: 4, MT04: 4, PR03: 2, MT02: 3 }));
  assert.deepEqual(acts(r), ['MT02-1', 'PR03-1', 'MT02-2']); assert.deepEqual(roomToImprove(r), ['MT02', 'PR03']);
  assert.deepEqual(patterns(r), ['P02']); assert.ok(matches(r).P10); // the constructive pattern gives way to one to work on
  // a tie in room to improve goes to the dimension whose main score has more room
  r = score(make(0, { PT: 4, MT04: 4, MT01: 2, PR01: 2, PR02: 2, PR03: 2, PT04: 2 }));
  assert.deepEqual(acts(r), ['PR01-1', 'PR02-1', 'PR03-1']); // Procrastination is 37.5, Disruptive Multitasking 25, Prioritization has 12.5 of room
  r = score(make(0, { PT: 4, MT04: 2, MT01: 2, MT02: 2, PT04: 2 }));
  assert.deepEqual(acts(r), ['MT01-1', 'MT02-1', 'MT04-1']); // Attention Protection has no main score and uses its own value
  // Backtasking is never ranked
  r = score(make(0, { PT: 4, MT04: 4, MT03: 4 }));
  assert.deepEqual(acts(r), []); assert.ok(!mostFavorable(r).includes('MT03')); assert.deepEqual(patterns(r), ['P10']); assert.ok(matches(r).P05);
  r = score(make(0, { PT: 4, MT04: 4, MT03: 4, PR: 2 }));
  assert.deepEqual(patterns(r), ['P05']); // neither a pattern to work on nor the constructive one

  // each pattern on its own
  const only = (by, want) => { const m = matches(score(make(2, by))); assert.deepEqual(Object.keys(m).filter((k) => m[k]), want, JSON.stringify(by)); };
  only({ PT: 3, PR01: 2, PR02: 4, PR03: 4, PR04: 2, MT: 0 }, ['P01']);
  only({ PT: 3, MT02: 3, MT01: 2 }, ['P02']);
  only({ PT: 1, PR: 1 }, ['P03']);
  only({ PR03: 3, MT02: 3 }, ['P04']);
  only({ MT03: 3, MT01: 1, MT02: 1 }, ['P05']);
  only({ MT03: 3, MT01: 3, MT02: 3 }, ['P06']);
  only({ PT02: 3, PT01: 1 }, ['P07']);
  only({ PR04: 3, PR01: 3 }, ['P08']);
  only({ PT01: 3, PT04: 1 }, ['P09']);
  only({ MT: 1, PR: 1, PT: 3, MT03: 2, MT04: 2 }, ['P10']);
  // 67.2 is not high, and exactly 50 is not low
  assert.ok(matches(score(make(2, { PT: 3, PR: 3, 'PR01-Q01': 2, 'PR01-Q02': 2, 'PR02-Q01': 2, 'PR02-Q02': 2, 'PR03-Q01': 2 }))).P01 === false); // Procrastination 67.2
  assert.ok(matches(score(make(2, { PT01: 3, PT04: 2 }))).P09 === false);
  // the order when several match
  r = score(make(2, { PT: 3, PR: 3, MT02: 3, MT01: 3, MT03: 3 }));
  assert.deepEqual(Object.keys(matches(r)).filter((k) => matches(r)[k]), ['P01', 'P02', 'P04', 'P06', 'P08']); assert.deepEqual(patterns(r), ['P01']);
  // a score that is not scored matches nothing
  assert.deepEqual(patterns(score(make(0, { PT: 4, MT04: 4, 'MT01-Q01': null, 'MT01-Q02': null }))), []);
}

// ---------- API ----------
async function sheet(env, token, pick) {
  const q = await call(env, '/api/ptmi/questions', { token });
  assert.equal(q.status, 200);
  const answers = {};
  for (const it of q.data.parts[0].items) answers[it.key] = pick(stByText[it.text]);
  return { answers, payload: q.data };
}
// the admin page's sample answers
const sampleOf = (it) => ({
  'MT02-Q01': 3, 'MT02-Q02': 3, 'MT02-Q03': 4, 'MT02-Q04': 3, 'PR03-Q01': 3, 'PR03-Q02': 3, 'PR03-Q03': 3, 'PR03-Q04': 2,
  'PT04-Q01': 2, 'PT04-Q02': 1, 'PT04-Q03': 2, 'PT04-Q04': 2, 'MT03-Q01': 3, 'MT03-Q03': 3, 'MT04-Q01': 1, 'MT04-Q03': 1, 'PT01-Q01': 4, 'PT02-Q02': 4,
}[it.id] ?? { MT: 2, PR: 1, PT: 3 }[it.id.slice(0, 2)]);
{
  const f = makeEnv(), env = f.env;
  // closed until a participant password is saved
  assert.equal((await call(env, '/api/ptmi/start', { method: 'POST', body: { password: 'anything' } })).data.error, 'not_open');
  // a sign-in to another assessment does not open this one
  f.kv.set('ctpsi:settings', JSON.stringify({ participantPassword: 'CtpsiOnly1', adminEmail: 'backup@example.com' }));
  assert.equal((await call(env, '/api/ptmi/start', { method: 'POST', body: { password: 'CtpsiOnly1' } })).data.error, 'not_open');
  const otherToken = (await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: 'ctpsionly1' } })).data.token;
  assert.ok(otherToken);

  assert.equal((await call(env, '/api/ptmi/admin/state')).status, 401);
  assert.equal((await call(env, '/api/ptmi/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const admin = (await call(env, '/api/ptmi/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  assert.ok(admin);
  assert.equal((await call(env, '/api/ptmi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'abc', adminEmail: 'owner@example.com' } })).status, 400);
  assert.equal((await call(env, '/api/ptmi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Winter2027', adminEmail: 'owner@example.com' } })).status, 200);
  assert.ok(f.kv.has('ptmi:settings'));

  assert.equal((await call(env, '/api/ptmi/start', { method: 'POST', body: { password: 'CtpsiOnly1' } })).status, 401);
  assert.equal((await call(env, '/api/ptmi/questions', { token: otherToken })).status, 401);
  assert.equal((await call(env, '/api/ptmi/questions', { token: admin })).status, 401);
  const token = (await call(env, '/api/ptmi/start', { method: 'POST', body: { password: ' winter2027 ' } })).data.token;
  assert.ok(token);
  assert.equal((await call(env, '/api/ctpsi/questions', { token })).status, 401);

  // what the browser receives: wording under opaque keys, nothing about scoring
  const { answers, payload } = await sheet(env, token, sampleOf);
  assert.deepEqual(payload.parts.map((p) => [p.kind, p.items.length, p.perPage.join()]), [['scale', 48, '12,12,12,12']]);
  const raw = JSON.stringify(payload);
  for (const d of fw.dimensions) assert.ok(!raw.includes(d.id) && !raw.includes(`"${d.name}"`), d.id);
  assert.ok(!/"dim"|"id"|"kind":"frequency"|"preferred"/.test(raw));
  assert.ok(payload.parts[0].items.every((it) => Object.keys(it).sort().join() === 'key,text'));
  const keys = payload.parts[0].items.map((it) => it.key);
  assert.equal(new Set(keys).size, 48);
  assert.deepEqual(keys, [...keys].sort());
  // sorted by key, a dimension's four statements do not sit together
  const order = payload.parts[0].items.map((it) => stByText[it.text].dim);
  assert.ok(order.filter((d, i) => i && d === order[i - 1]).length < 12);

  // incomplete and invalid submissions are refused
  const one = Object.keys(answers)[0];
  const { [one]: _drop, ...missing } = answers;
  const post = (body, t = token) => call(env, '/api/ptmi/submit', { method: 'POST', token: t, body });
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: missing })).data.error, 'incomplete');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [one]: 7 } })).data.error, 'incomplete');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [one]: '2' } })).data.error, 'incomplete');
  assert.equal((await post({ name: '', email: 'pat@example.com', answers })).data.error, 'bad_name');
  assert.equal((await post({ name: 'Pat Lee', email: 'nope', answers })).data.error, 'bad_email');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers }, '')).status, 401);
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers }, otherToken)).status, 401);
  assert.equal(f.sent.length, 0);

  // a full submission: report on screen, PDF emailed with a blind copy, nothing stored
  const r = await post({ name: 'Pat Lee', email: 'pat@example.com', answers });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const html = r.data.html;
  assert.ok(html.includes('class="ptmi"') && html.includes('Pat Lee') && html.includes('/assets/logo.png'));
  for (const h of ['Your three main scores', 'What stands out', 'Your twelve dimensions', 'Three activities']) assert.ok(html.includes(h), h);
  assert.ok(html.includes('<span class="sc">65.6</span><span class="lb">Moderate</span>'));
  assert.ok(html.includes('<span class="sc">35.9</span><span class="lb fav">Occasional</span>'));
  assert.ok(html.includes('<span class="sc">70.3</span><span class="lb fav">Demonstrated Strength</span>'));
  assert.ok(html.includes(rc.interp.MT[2]) && html.includes(rc.interp.PR[3]) && html.includes(rc.interp.PT[1]) && !html.includes(rc.interp.PT[2]));
  assert.ok(html.includes('<b>Most favorable results:</b> Importance Evaluation (81.3), Urgency Evaluation (81.3), Task Sequencing (75.0).'));
  assert.ok(html.includes('<b>Most room to improve:</b> Switch-tasking (81.3), Productive Avoidance (68.8), Attention Protection (37.5). See the activities at the end of this report.'));
  assert.ok(html.includes('<b>Clear priorities, divided attention.</b> ' + rc.patterns.P02.text) && html.includes(rc.patternNote));
  assert.equal((html.match(/class="note2"/g) || []).length, 1);
  assert.ok(html.includes(rc.activities.MT02[0]) && html.includes(rc.activities.PR03[0]) && html.includes(rc.activities.MT04[0]) && !html.includes(rc.activities.MT02[1]) && !html.includes(rc.activities.PT04[0]));
  assert.ok(html.includes('<span>81.3 · Frequent · Multitasking</span>') && html.includes('<span>37.5 · Growth Opportunity · Multitasking</span>'));
  assert.equal((html.match(/class="dd"/g) || []).length, 12);
  assert.equal((html.match(/<span class="fav">/g) || []).length, 6); // PR01, PR02, PR04, PT01, PT02, PT03
  assert.ok(html.includes('<b>Backtasking</b><span class="ds">62.5</span><span class="dl"><span class="">Moderate</span></span>'));
  assert.equal((html.match(/class="page-break"/g) || []).length, 1);
  assert.ok(html.includes(rc.use.slice(0, 60)) && html.includes(rc.dimensionsLead) && !html.includes(rc.notScoredDimension) && !html.includes(rc.activitiesFewer));
  for (const d of fw.dimensions) assert.ok(html.includes(d.definition), d.id);
  // the report never shows a statement
  for (const it of bank.statements) assert.ok(!html.includes(it.text), it.id);
  assert.equal(f.sent.length, 1);
  const m = f.sent[0];
  assert.equal(m.to, 'pat@example.com'); assert.equal(m.bcc, 'owner@example.com'); assert.equal(m.replyTo, 'owner@example.com');
  assert.equal(m.subject, 'Your Professional Time Management Inventory report');
  assert.equal(m.attachments[0].filename, 'PTMI Report - Pat Lee.pdf');
  assert.ok(m.text.includes('Disruptive Multitasking Frequency: 65.6 (Moderate)') && m.text.includes('Procrastination Frequency: 35.9 (Occasional)') && m.text.includes('Prioritization Effectiveness: 70.3 (Demonstrated Strength)'));
  assert.equal(f.rendered.length, 1);
  assert.equal(f.rendered[0].footer, 'Professional Time Management Inventory Report');
  assert.ok(f.rendered[0].html.startsWith('<!doctype html>') && f.rendered[0].html.includes('data:image/png;base64,') && f.rendered[0].html.includes('.ptmi .dgrid'));
  assert.ok(![...f.kv.keys()].some((k) => !/^(ptmi:settings|ctpsi:settings|ptmi:sent:[0-9a-f]+|rl:.*)$/.test(k)), [...f.kv.keys()].join());
  assert.ok(![...f.kv.values()].some((v) => v.includes('Pat Lee') || v.includes('pat@example.com')));

  // the same submission again within ten minutes does not send a second email
  const again = await post({ name: 'Pat Lee', email: 'pat@example.com', answers });
  assert.equal(again.data.emailed, true); assert.equal(f.sent.length, 1);

  // everything in the preferred range: no activities, the constructive pattern
  const best = await sheet(env, token, (it) => (it.dim === 'MT04' || it.dim.startsWith('PT') ? 4 : it.dim === 'MT03' ? 2 : 0));
  const rb = await post({ name: 'Sam Roe', email: 'sam@example.com', answers: best.answers });
  assert.ok(rb.data.html.includes(rc.noPriority) && rb.data.html.includes('<b>A constructive pattern.</b>') && !rb.data.html.includes('class="pl"') && !rb.data.html.includes(rc.mostRoom));
  assert.equal((rb.data.html.match(/<span class="fav">/g) || []).length, 11);
  assert.equal((rb.data.html.match(/class="track fav"/g) || []).length, 3);

  // one dimension outside the preferred range: a second activity for it
  const near = await sheet(env, token, (it) => (it.dim === 'PR03' ? 2 : it.dim === 'MT04' || it.dim.startsWith('PT') ? 4 : it.dim === 'MT03' ? 2 : 0));
  const rn = await post({ name: 'Ann Poe', email: 'ann@example.com', answers: near.answers });
  assert.ok(rn.data.html.includes(rc.activitiesFewer) && rn.data.html.includes(rc.activities.PR03[0]) && rn.data.html.includes(rc.activities.PR03[1]));
  assert.ok(rn.data.html.includes('<b>Most room to improve:</b> Productive Avoidance (50.0). '));

  // every answer "Sometimes": nothing favorable, no pattern, no pattern note
  const mid = await sheet(env, token, () => 2);
  const rm = await post({ name: 'Mo Day', email: 'mo@example.com', answers: mid.answers });
  assert.ok(!rm.data.html.includes('class="note2"') && !rm.data.html.includes(rc.patternNote) && !rm.data.html.includes(rc.mostFavorable) && rm.data.html.includes(rc.mostRoom));

  // heavy Not Applicable: scores not scored, the report is still delivered
  const na = await sheet(env, token, (it) => (it.dim === 'MT03' || it.id === 'MT01-Q01' || it.id === 'MT01-Q02' ? 'NA' : 2));
  const rna = await post({ name: 'Lee Not', email: 'lee@example.com', answers: na.answers });
  assert.equal(rna.status, 200);
  assert.ok(rna.data.html.includes('<span class="lb">Not scored</span>') && rna.data.html.includes(rc.notScoredMain) && rna.data.html.includes(rc.notScoredDimension));
  assert.equal((rna.data.html.match(/<span class="dl"><span>Not scored<\/span>/g) || []).length, 2);
  assert.ok(f.sent.at(-1).text.includes('Disruptive Multitasking Frequency: not scored'));

  // the admin page: wording edits, restore, sample
  const st = await call(env, '/api/ptmi/admin/state', { token: admin });
  assert.equal(st.data.statements.length, 48); assert.equal(st.data.scenarios, undefined);
  assert.equal(st.data.statements[0].where, 'Multitasking · Pure Multitasking');
  const put = (body) => call(env, '/api/ptmi/admin/statement', { method: 'PUT', token: admin, body });
  assert.equal((await put({ id: 'PR01-Q02', text: 'I put off the first step on important work without needing to.' })).status, 200);
  assert.equal((await put({ id: 'PR01-Q02', text: '' })).status, 400);
  assert.equal((await put({ id: 'PR01-Q02', text: 'x'.repeat(301) })).status, 400);
  assert.equal((await put({ id: 'XX99-Q01', text: 'x' })).status, 400);
  const q2 = await call(env, '/api/ptmi/questions', { token });
  assert.ok(q2.data.parts[0].items.some((it) => it.text === 'I put off the first step on important work without needing to.'));
  assert.deepEqual(q2.data.parts[0].items.map((it) => it.key), keys); // keys do not move when wording changes
  const st2 = await call(env, '/api/ptmi/admin/state', { token: admin });
  assert.deepEqual(st2.data.statements.filter((it) => it.edited).map((it) => it.id), ['PR01-Q02']);
  // saving the original wording again removes the edit
  assert.equal((await put({ id: 'PR01-Q02', text: bank.statements.find((it) => it.id === 'PR01-Q02').text })).status, 200);
  assert.equal(Object.keys(JSON.parse(f.kv.get('ptmi:overrides'))).length, 0);
  await put({ id: 'PT01-Q03', text: 'When I take on a task, I find out what it is for.' });
  await call(env, '/api/ptmi/admin/statement?id=PT01-Q03', { method: 'DELETE', token: admin });
  assert.equal((await call(env, '/api/ptmi/admin/state', { token: admin })).data.statements.filter((it) => it.edited).length, 0);

  const sample = await call(env, '/api/ptmi/admin/sample', { token: admin });
  assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('<b>Clear priorities, divided attention.</b>') && sample.data.html.includes('<span class="sc">70.3</span>'));
  const before = f.sent.length;
  const te = await call(env, '/api/ptmi/admin/test-email', { method: 'POST', token: admin });
  assert.equal(te.data.ok, true); assert.equal(f.sent.length, before + 1); assert.equal(f.sent.at(-1).to, 'owner@example.com'); assert.equal(f.sent.at(-1).bcc, undefined);
  assert.equal(f.sent.at(-1).subject, 'Test: Professional Time Management Inventory sample report');

  // a failed email still returns the report
  const g = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  g.kv.set('ptmi:settings', JSON.stringify({ participantPassword: 'Winter2027', adminEmail: 'owner@example.com' }));
  const t2 = (await call(g.env, '/api/ptmi/start', { method: 'POST', body: { password: 'winter2027' } })).data.token;
  const s2 = await sheet(g.env, t2, () => 2);
  const rf = await call(g.env, '/api/ptmi/submit', { method: 'POST', token: t2, body: { name: 'Pat Lee', email: 'pat@example.com', answers: s2.answers } });
  assert.equal(rf.status, 200); assert.equal(rf.data.emailed, false); assert.ok(rf.data.html.includes('class="ptmi"') && rf.data.note);

  // wrong passwords are limited
  let last;
  for (let i = 0; i < 25; i++) last = await call(env, '/api/ptmi/start', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
  assert.equal(last.status, 429);
  assert.equal((await call(env, '/api/ptmi/nothing')).status, 404);
}

console.log('PTMI: all checks passed');

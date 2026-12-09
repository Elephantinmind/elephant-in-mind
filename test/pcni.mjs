// End-to-end test of the PCNI API and scoring rules, with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { score, display, band, patterns, startHere, planSubs, strengthSubs, topList, SUBS } from '../src/pcni/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/pcni/data/' + f, import.meta.url)));
const bank = read('questions.json'), fw = read('framework.json'), rc = read('report_content.json');
const approachByText = Object.fromEntries(bank.approachStatements.map((it) => [it.text, it]));
const navByText = Object.fromEntries(bank.navStatements.map((it) => [it.text, it]));
const scenByText = Object.fromEntries(bank.scenarios.map((q) => [q.text, q]));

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

/**
 * Builds a full answer sheet from what the browser was given, by matching wording back to the bank.
 * plan: { E: {CA01: [a,b,c]}, H: {...}, nav: { AW01: [4 values] or AW: value }, sj: { 'SJ01-Q01': points } (default 100) }
 */
function answersFor(parts, plan) {
  const answers = {};
  const n = (id) => Number(id.slice(-1));
  for (const it of parts[0].items) { const b = approachByText[it.text]; answers[it.key] = plan.E[b.approach][n(b.id) - 1]; }
  for (const it of parts[1].items) { const b = approachByText[it.text]; answers[it.key] = plan.H[b.approach][n(b.id) - 1]; }
  for (const it of parts[2].items) { const b = navByText[it.text]; const spec = plan.nav[b.sub] ?? plan.nav[b.sub.slice(0, 2)]; answers[it.key] = Array.isArray(spec) ? spec[n(b.id) - 1] : spec; }
  for (const it of parts[3].items) {
    const q = scenByText[it.text], want = (plan.sj || {})[q.id] ?? 100;
    const text = q.options.find((o) => o.score === want).text;
    answers[it.key] = it.options.find((o) => o.text === text).key;
  }
  return answers;
}
// Holding Firm rises 4 steps when heated; Making Room falls 4 steps; Stepping Back has one Not Applicable; the rest are steady.
// Awareness 100, Regulation 75, Dialogue 50, Solutions 25; Stewardship has an unscored subcompetency and one Not Applicable.
const PLAN = {
  E: { CA01: [2, 2, 2], CA02: [3, 3, 'NA'], CA03: [4, 4, 3], CA04: [1, 1, 1], CA05: [3, 3, 3] },
  H: { CA01: [4, 3, 3], CA02: [3, 3, 3], CA03: [2, 3, 2], CA04: [1, 2, 1], CA05: [3, 3, 3] },
  nav: { AW: 4, ER: 3, CD: 2, SD: 1, RS01: [4, 4, 4, 'NA'], RS02: ['NA', 'NA', 2, 2], RS03: 3 },
  sj: { 'SJ01-Q01': 50, 'SJ03-Q02': 0, 'SJ05-Q01': 25 },
};

let passed = 0;
const ok = (name) => { passed += 1; console.log('  ok  ' + name); };
const { env, sent, rendered, kv } = makeEnv();

// 1. closed until its own participant password exists; the other assessments' passwords do not open it
kv.set('disc:settings', JSON.stringify({ participantPassword: 'DiscOnly1', adminEmail: 'backup@example.com' }));
kv.set('eidi:settings', JSON.stringify({ participantPassword: 'EidiOnly1', adminEmail: 'backup@example.com' }));
assert.equal((await call(env, '/api/pcni/start', { method: 'POST', body: { password: 'DiscOnly1' } })).data.error, 'not_open');
const adminToken = (await call(env, '/api/pcni/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
assert.ok(adminToken);
assert.equal((await call(env, '/api/pcni/admin/login', { method: 'POST', body: { password: 'nope' }, ip: '198.51.100.1' })).status, 401);
assert.equal((await call(env, '/api/pcni/admin/state')).status, 401);
assert.equal((await call(env, '/api/pcni/admin/settings', { method: 'PUT', token: adminToken, body: { participantPassword: 'Calm2026', adminEmail: 'owner@example.com' } })).status, 200);
for (const pw of ['DiscOnly1', 'EidiOnly1', '']) assert.equal((await call(env, '/api/pcni/start', { method: 'POST', body: { password: pw } })).status, 401);
assert.equal((await call(env, '/api/eidi/start', { method: 'POST', body: { password: 'Calm2026' } })).status, 401);
const token = (await call(env, '/api/pcni/start', { method: 'POST', body: { password: ' calm2026 ' } })).data.token;
assert.ok(token);
ok('closed until its own password is set; DISC and EIDI passwords do not open it, and its password does not open them');

// 2. tokens only work where they belong
const eidiToken = (await call(env, '/api/eidi/start', { method: 'POST', body: { password: 'EidiOnly1' } })).data.token;
assert.equal((await call(env, '/api/pcni/questions', { token: eidiToken })).status, 401);
assert.equal((await call(env, '/api/pcni/admin/state', { token })).status, 401);
assert.equal((await call(env, '/api/eidi/questions', { token })).status, 401);
assert.equal((await call(env, '/api/pcni/questions')).status, 401);
ok('participant tokens from other assessments are refused, and a participant token cannot open the admin page');

// 3. what the browser is given
const q = (await call(env, '/api/pcni/questions', { token })).data;
assert.deepEqual(q.parts.map((p) => p.items.length), [15, 15, 60, 10]);
assert.deepEqual(q.parts.map((p) => p.perPage.reduce((a, b) => a + b, 0)), [15, 15, 60, 10]);
const allKeys = q.parts.flatMap((p) => p.items.map((it) => it.key));
assert.equal(new Set(allKeys).size, 100);
assert.deepEqual(q.parts[0].items.map((it) => it.text).sort(), q.parts[1].items.map((it) => it.text).sort());
assert.equal(q.parts[0].items.filter((it) => q.parts[1].items.some((x) => x.key === it.key)).length, 0);
const optionKeys = q.parts[3].items.flatMap((it) => it.options.map((o) => o.key));
assert.equal(new Set(optionKeys).size, 40);
const wire = JSON.stringify(q);
for (const hidden of ['CA0', 'SJ0', 'AW0', 'RS0', '"score"', '"approach"', '"id"', '"sub"', '"dimension"', 'Holding Firm', 'Solving Together', 'Resolution Stewardship']) assert.ok(!wire.includes(hidden), 'leaks ' + hidden);
for (const it of q.parts.flatMap((p) => p.items)) assert.deepEqual(Object.keys(it).sort(), it.options ? ['key', 'options', 'text'] : ['key', 'text']);
for (const p of q.parts) assert.deepEqual(p.items.map((it) => it.key), [...p.items.map((it) => it.key)].sort());
ok('the browser gets 100 items in four parts under opaque keys, with no IDs, names or points');

// 4. incomplete or invalid answers are refused
const answers = answersFor(q.parts, PLAN);
const who = { name: '  Jordan   Rivera ', email: 'jordan@example.com' };
const bad = async (change) => { const a = { ...answers }; change(a); return (await call(env, '/api/pcni/submit', { method: 'POST', token, body: { ...who, answers: a } })).data.error; };
assert.equal(await bad((a) => { delete a[q.parts[2].items[0].key]; }), 'incomplete');
assert.equal(await bad((a) => { a[q.parts[0].items[0].key] = 5; }), 'incomplete');
assert.equal(await bad((a) => { a[q.parts[0].items[0].key] = '3'; }), 'incomplete');
assert.equal(await bad((a) => { a[q.parts[3].items[0].key] = 'NA'; }), 'incomplete');
assert.equal(await bad((a) => { a[q.parts[3].items[0].key] = q.parts[3].items[1].options[0].key; }), 'incomplete');
assert.equal((await call(env, '/api/pcni/submit', { method: 'POST', token, body: { name: '', email: who.email, answers } })).data.error, 'bad_name');
assert.equal((await call(env, '/api/pcni/submit', { method: 'POST', token, body: { name: 'J', email: 'nope', answers } })).data.error, 'bad_email');
assert.equal((await call(env, '/api/pcni/submit', { method: 'POST', body: { ...who, answers } })).status, 401);
assert.equal(sent.length, 0);
ok('missing, out-of-range and mismatched answers are refused, and nothing is sent');

// 5. a full submission: scores, report, email
const r = await call(env, '/api/pcni/submit', { method: 'POST', token, body: { ...who, answers } });
assert.equal(r.status, 200);
assert.equal(r.data.emailed, true);
const html = r.data.html;
const has = (s) => assert.ok(html.includes(s), 'report is missing: ' + s);
has('Jordan Rivera');
// Holding Firm: everyday 50, heated 83.3, score 66.7, used more. Making Room: 91.7 and 58.3, score 75, used less.
has('<span class="nm">Holding Firm</span>'); has('<span class="sc">66.7</span><span class="lb">Moderate use</span>');
has('<span class="sc">75.0</span><span class="lb">Frequent use</span>');
has('Used more when heated.'); has('Used less when heated.');
assert.equal(html.split('class="heat"').length - 1, 2);
has('Your other approaches were about the same in everyday and heated disagreements.');
// navigation: 100, 75, 50, 25 and Stewardship from two scored subcompetencies (100 and 75) = 87.5; navigation 67.5
has('<span class="nm">Conflict Awareness</span>'); has('100.0 · Established Strength'); has('75.0 · Demonstrated Strength'); has('50.0 · Developing Competency'); has('25.0 · Growth Opportunity'); has('87.5 · Established Strength');
has('<b>Accountability</b><span></span><span class="sc">–</span>'); has('This is not a low score.');
// situational judgment: 7 best, plus 50, 0 and 25 = 77.5; overall 0.8 x 67.5 + 0.2 x 77.5 = 69.5
has('<div class="lab">Navigation score</div><div class="big">67.5</div><div class="sub">Developing Competency</div>');
has('<div class="lab">Situational judgment score</div><div class="big">77.5</div><div class="sub">Demonstrated Strength</div>');
has('<div class="lab">Overall score</div><div class="big">69.5</div><div class="sub">Developing Competency</div>');
has('You chose the best-fitting response in 7 of 10 scenarios.');
assert.equal(html.split('class="sf"').length - 1, 3);
// plan: the three lowest subcompetencies, all in Solution Development; strengths: three Awareness subcompetencies
assert.equal(html.split('class="pl"').length - 1, 3);
assert.equal(html.split('Using this strength.').length - 1, 3);
// Start here: Stepping Back, Making Room and Solving Together are at 70 or above, so their counter-moves are shown in full and two are in the table
assert.equal(html.split('class="shb"').length - 1, 3);
for (const i of [1, 2, 4]) has('<span class="shb">Start here</span><b>' + rc.coaching.moves[i].name + '</b>');
assert.equal(html.split('<span class="mute">instead of ').length - 1, 2);
// pattern prompt: Making Room high and Assertive Expression low does not apply (CD02 is 50); none apply here
assert.ok(!html.includes('Patterns to reflect on'));
assert.ok(!html.includes('undefined') && !html.includes('NaN') && !html.includes('[object'));
for (const hidden of ['CA01', 'SJ01-Q', 'AW01']) assert.ok(!html.includes(hidden), 'report shows an internal ID: ' + hidden);
ok('the report shows the expected scores, labels, heated changes, plan, strengths and coaching');

assert.equal(sent.length, 1);
const mail = sent[0];
assert.equal(mail.to, 'jordan@example.com');
assert.equal(mail.bcc, 'owner@example.com');
assert.equal(mail.subject, 'Your Professional Conflict Navigation Inventory report');
assert.equal(mail.attachments[0].filename, 'PCNI Report - Jordan Rivera.pdf');
assert.ok(mail.text.includes('Overall: 69.5 (Developing Competency)') && mail.text.includes('Holding Firm: 66.7 (Moderate use)'));
assert.equal(rendered.length, 1);
assert.ok(rendered[0].html.startsWith('<!doctype html>') && rendered[0].html.includes('data:image/png;base64,') && rendered[0].html.includes('.pcni .tiles3'));
assert.ok(!rendered[0].html.includes('src="/assets/logo.png"'));
ok('the report is emailed once as a PDF, with a copy to the administrator');

// 6. the same submission again does not send a second email; nothing about the participant is stored
const again = await call(env, '/api/pcni/submit', { method: 'POST', token, body: { ...who, answers } });
assert.equal(again.data.emailed, true);
assert.equal(sent.length, 1);
const stored = [...kv.entries()].filter(([k]) => k.startsWith('pcni:'));
assert.deepEqual(stored.map(([k]) => k.replace(/:[0-9a-f]{20,}$/, ':*')).sort(), ['pcni:sent:*', 'pcni:settings']);
assert.ok(!JSON.stringify([...kv.entries()]).match(/Jordan|jordan@example/));
ok('a repeated submission is not emailed twice, and no name, email, answer or report is stored');

// 7. a failed email still returns the report
const broken = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('down'), { code: 'E_DOWN' }); } } });
broken.kv.set('pcni:settings', JSON.stringify({ participantPassword: 'Calm2026', adminEmail: 'owner@example.com' }));
const t2 = (await call(broken.env, '/api/pcni/start', { method: 'POST', body: { password: 'Calm2026' } })).data.token;
const q2 = (await call(broken.env, '/api/pcni/questions', { token: t2 })).data;
const r2 = await call(broken.env, '/api/pcni/submit', { method: 'POST', token: t2, body: { ...who, answers: answersFor(q2.parts, PLAN) } });
assert.equal(r2.status, 200);
assert.equal(r2.data.emailed, false);
assert.ok(r2.data.html.includes('Jordan Rivera') && r2.data.note.includes('print or save'));
ok('if the email cannot be sent, the participant still gets the report on screen');

// 8. administrator edits
const state = (await call(env, '/api/pcni/admin/state', { token: adminToken })).data;
assert.deepEqual([state.approach.length, state.nav.length, state.scenarios.length], [15, 60, 10]);
assert.equal(state.settings.participantPassword, 'Calm2026');
const put = (body) => call(env, '/api/pcni/admin/statement', { method: 'PUT', token: adminToken, body });
assert.equal((await put({ id: 'CA01-Q01', text: 'I hold my position when I am sure of it.' })).status, 200);
assert.equal((await put({ id: 'CA01-Q04', text: 'x' })).data.error, 'bad_id');
assert.equal((await put({ id: 'AW01-Q01', text: '' })).data.error, 'bad_text');
const sc = state.scenarios.find((x) => x.id === 'SJ01-Q01');
const lowIndex = sc.options.findIndex((o) => o.score === 50);
const newOptions = sc.options.map((o, i) => (i === lowIndex ? 'A reworded half-credit response.' : o.text));
assert.equal((await put({ id: 'SJ01-Q01', text: sc.text, options: newOptions.slice(0, 3) })).data.error, 'bad_text');
assert.equal((await put({ id: 'SJ01-Q01', text: 'A reworded scenario.', options: newOptions })).status, 200);
const q3 = (await call(env, '/api/pcni/questions', { token })).data;
assert.equal(q3.parts[0].items.filter((it) => it.text === 'I hold my position when I am sure of it.').length, 1);
assert.equal(q3.parts[1].items.filter((it) => it.text === 'I hold my position when I am sure of it.').length, 1);
assert.deepEqual(q3.parts.flatMap((p) => p.items.map((it) => it.key)), allKeys);
const edited = q3.parts[3].items.find((it) => it.text === 'A reworded scenario.');
assert.ok(edited && edited.options.some((o) => o.text === 'A reworded half-credit response.'));
// the same answers score the same after the wording changes, and the report shows the new response wording
const r3 = await call(env, '/api/pcni/submit', { method: 'POST', token, body: { name: 'Sam Lee', email: 'sam@example.com', answers } });
assert.ok(r3.data.html.includes('<div class="big">69.5</div>') && r3.data.html.includes('<b>Your response:</b> A reworded half-credit response.'));
const state2 = (await call(env, '/api/pcni/admin/state', { token: adminToken })).data;
assert.ok(state2.approach.find((x) => x.id === 'CA01-Q01').edited && state2.scenarios.find((x) => x.id === 'SJ01-Q01').edited);
assert.deepEqual(state2.scenarios.find((x) => x.id === 'SJ01-Q01').options.map((o) => o.score), sc.options.map((o) => o.score));
for (const id of ['CA01-Q01', 'SJ01-Q01']) assert.equal((await call(env, '/api/pcni/admin/statement?id=' + id, { method: 'DELETE', token: adminToken })).status, 200);
assert.equal(JSON.stringify((await call(env, '/api/pcni/questions', { token })).data), wire);
assert.equal(kv.get('pcni:overrides'), '{}');
ok('wording edits reach Parts 1 and 2 and the scenarios, keep keys and points, and can be restored');

// 9. sample report
const sample = await call(env, '/api/pcni/admin/sample', { token: adminToken });
assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('Sample Participant'));
const before = sent.length;
const te = await call(env, '/api/pcni/admin/test-email', { method: 'POST', token: adminToken });
assert.equal(te.data.ok, true);
assert.equal(sent.length, before + 1);
assert.equal(sent.at(-1).to, 'owner@example.com');
assert.equal(sent.at(-1).bcc, undefined);
assert.ok(sent.at(-1).subject.startsWith('Test:') && rendered.at(-1).html.includes('Sample report'));
for (const part of ['Your results at a glance', 'Your approaches', 'Your navigation skills', 'Your situational judgment', 'Your 90-day plan', 'Building your range', 'Using this strength.', 'Where your choice differed', 'when heated.', 'Start here']) assert.ok(sample.data.html.includes(part), 'sample is missing ' + part);
ok('the sample report can be viewed and emailed, and shows every part of the report');

// 10. scoring rules
const fill = (v) => ({ approach: Object.fromEntries(fw.approaches.map((a) => [a.id, { E: [v, v, v], H: [v, v, v] }])), nav: Object.fromEntries(SUBS.map((s) => [s.id, [v, v, v, v]])), sj: Object.fromEntries(bank.scenarios.map((x) => [x.id, x.options.findIndex((o) => o.score === 100)])) });
let a = fill(4), s = score(a);
assert.deepEqual([display(s.nav), display(s.sj), display(s.overall), band(s.overall)], ['100.0', '100.0', '100.0', 'Established Strength']);
assert.equal(planSubs(s).length, 0);
assert.equal(startHere(s).length, 5);
a = fill(0); s = score(a);
assert.deepEqual([display(s.nav), display(s.overall), band(s.nav), band(s.approach.CA01.score, 'use')], ['0.0', '20.0', 'Priority Development Area', 'Infrequent use']);
assert.equal(startHere(s).length, 5); // none at 70 or above, so the highest; all five tie
// the change when heated is named at 4 response steps and not at 3
a = fill(2); a.approach.CA01 = { E: [1, 1, 1], H: [2, 2, 2] }; a.approach.CA02 = { E: [1, 1, 1], H: [2, 2, 3] }; a.approach.CA03 = { E: [3, 3, 3], H: [2, 2, 1] }; a.approach.CA04 = { E: [2, 'NA', 0].map((x) => (x === 'NA' ? null : x)), H: [3, 3, 3] }; a.approach.CA05 = { E: [null, null, 2], H: [2, 2, 2] };
s = score(a);
assert.deepEqual(fw.approaches.map((x) => s.approach[x.id].change), ['same', 'more', 'less', 'more', null]);
assert.equal(s.approach.CA05.score, null);
assert.equal(display(s.approach.CA04.everyday), '25.0');
// labels sit exactly on the cut-offs, and a score just under one is never displayed as having reached it
a = fill(3); a.nav.AW01 = [4, 4, 3, 3]; a.nav.AW02 = [4, 3, 3, null]; a.nav.AW03 = [3, 3, null, null];
s = score(a);
assert.deepEqual([display(s.subs.AW01), band(s.subs.AW01)], ['87.5', 'Established Strength']);
assert.deepEqual([display(s.subs.AW02), band(s.subs.AW02)], ['83.3', 'Demonstrated Strength']);
assert.equal(s.subs.AW03, null);
assert.deepEqual(s.comp.AW, { n: 1025, d: 12 }); // exactly (87.5 + 83.33...) / 2
a = fill(3); a.nav.AW01 = [4, 4, 4, 3]; a.nav.AW02 = [4, 3, 3, 3]; a.nav.AW03 = [4, 4, 3, null]; // 93.75, 81.25, 91.67: mean 88.9; others 75
s = score(a);
assert.equal(band(s.comp.AW), 'Established Strength');
const edge = { n: 8498, d: 100 };
assert.deepEqual([display(edge), display({ n: 85, d: 1 }), display({ n: 6995, d: 100 }), display({ n: 2499, d: 100 })], ['84.9', '85.0', '69.9', '24.9']);
// a competency needs two scored subcompetencies; navigation and overall need every competency
a = fill(3); a.nav.RS01 = [null, null, 3, 3]; a.nav.RS02 = [null, null, 3, 3];
s = score(a);
assert.deepEqual([s.comp.RS, s.nav, s.overall], [null, null, null]);
assert.equal(display(s.sj), '100.0');
// scenario points and dimensions
a = fill(3); a.sj['SJ02-Q01'] = bank.scenarios.find((x) => x.id === 'SJ02-Q01').options.findIndex((o) => o.score === 0);
s = score(a);
assert.deepEqual([display(s.dim.SJ02), display(s.sj), display(s.overall)], ['50.0', '90.0', '78.0']);
for (const x of bank.scenarios) assert.deepEqual(x.options.map((o) => o.score).sort((m, n) => m - n), [0, 25, 50, 100]);
for (const id of fw.approaches.map((x) => x.id)) assert.equal(bank.scenarios.filter((x) => x.options.find((o) => o.score === 100).approach === id).length, 2);
ok('scoring rules: labels, cut-offs, Not Applicable, change when heated, weighting and scenario points');

// 11. report rules
a = fill(2); a.approach.CA03 = { E: [4, 4, 4], H: [4, 4, 4] }; a.nav.CD02 = [1, 1, 1, 1]; a.approach.CA01 = { E: [3, 3, 3], H: [3, 3, 3] }; a.nav.CD01 = [1, 1, 1, 1]; a.approach.CA02 = { E: [3, 3, 3], H: [3, 3, 3] }; a.nav.AW01 = [0, 0, 0, 0];
s = score(a);
assert.deepEqual(patterns(s), [0, 1]); // three apply; the first two in order are shown
assert.deepEqual(startHere(s), ['CA01', 'CA02', 'CA03']);
assert.deepEqual(planSubs(s).map((x) => x.id), ['AW01', 'CD01', 'CD02']);
assert.deepEqual(strengthSubs(s), []);
a = fill(2); a.nav.SD01 = [4, 4, 4, 4]; a.nav.SD02 = [4, 4, 4, 4]; a.nav.SD03 = [4, 4, 4, 4]; a.nav.RS02 = [1, 1, 1, 1];
s = score(a);
assert.deepEqual(patterns(s), [5]);
assert.deepEqual(strengthSubs(s), ['SD01', 'SD02', 'SD03']);
a = fill(1); s = score(a); // situational judgment 100, navigation 25
assert.deepEqual(patterns(s), [6]);
assert.deepEqual(topList(s, 'top').three.map((x) => x.id), ['AW01', 'AW02', 'AW03']);
assert.equal(topList(s, 'top').same.length, 12);
// every score band has wording, for every approach, competency and subcompetency
for (const x of fw.approaches) { assert.equal(rc.approach[x.id].interp.length, 5); for (const k of ['more', 'same', 'less']) assert.ok(rc.approach[x.id][k]); }
for (const c of fw.competencies) { assert.equal(rc.comp[c.id].interp.length, 5); for (const x of c.subs) { assert.equal(rc.sub[x.id].interp.length, 5); assert.equal(rc.sub[x.id].activities.length, 4); assert.equal(rc.sub[x.id].plan.length, 3); assert.ok(rc.sub[x.id].strength); } }
for (const x of bank.scenarios) { const sn = rc.scenario[x.id]; assert.ok(sn.title && sn.recap && sn.why); x.options.forEach((o, i) => assert.equal(Boolean(sn.notes[i]), o.score !== 100)); }
assert.equal(rc.patterns.length, fw.patterns.length);
assert.equal(rc.coaching.moves.length, 5); assert.equal(rc.coaching.short.length, 5);
assert.deepEqual(rc.coaching.moves.map((m) => m.approach), fw.approaches.map((x) => x.id));
ok('report rules: pattern prompts, Start here, plan, strengths, ties, and wording for every score');

console.log(`\nPCNI: all ${passed} checks passed.`);

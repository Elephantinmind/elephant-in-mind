// End-to-end test of the EIDI API with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';

const bank = JSON.parse(fs.readFileSync(new URL('../src/eidi/data/questions.json', import.meta.url)));
const idByText = Object.fromEntries(bank.items.map((it) => [it.text, it.id]));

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

/** Answers chosen by subcompetency, found by matching statement text back to the bank. */
function answersFor(items, plan) {
  const seen = {}, answers = {};
  for (const it of items) {
    const id = idByText[it.text], sub = id.slice(0, 4), n = (seen[sub] = (seen[sub] || 0) + 1) - 1;
    const spec = plan[sub] ?? plan[sub.slice(0, 2)];
    answers[it.key] = Array.isArray(spec) ? spec[Number(id.slice(-1)) - 1] : spec;
    void n;
  }
  return answers;
}
// Insight 100, Regulation 75, Momentum 50, Attunement 25; Connection has one Not Applicable and one unscored subcompetency.
const PLAN = { IN: 4, RG: 3, MO: 2, AT: 1, CN01: [4, 4, 4, 4, 'NA'], CN02: ['NA', 'NA', 2, 2, 2], CN03: 3, CN04: 1 };

let passed = 0;
const ok = (name) => { passed += 1; console.log('  ok  ' + name); };
const { env, sent, rendered, kv } = makeEnv();

// 1. closed until its own participant password exists; the DISC password does not open it
kv.set('disc:settings', JSON.stringify({ participantPassword: 'DiscOnly1', adminEmail: 'backup@example.com' }));
assert.equal((await call(env, '/api/eidi/start', { method: 'POST', body: { password: 'DiscOnly1' } })).data.error, 'not_open');
ok('closed until an EIDI participant password is saved');

// 2. administrator sign-in, state and settings
assert.equal((await call(env, '/api/eidi/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
const admin = (await call(env, '/api/eidi/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
assert.ok(admin);
assert.equal((await call(env, '/api/eidi/admin/state')).status, 401);
const st = (await call(env, '/api/eidi/admin/state', { token: admin })).data;
assert.equal(st.items.length, 100);
assert.equal(st.settings.adminEmail, 'backup@example.com');
assert.equal((await call(env, '/api/eidi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'ab', adminEmail: 'x@y.co' } })).status, 400);
assert.equal((await call(env, '/api/eidi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Winter2027', adminEmail: 'backup@example.com' } })).status, 200);
assert.equal(JSON.parse(kv.get('disc:settings')).participantPassword, 'DiscOnly1', 'saving EIDI settings must not touch DISC settings');
ok('administrator sign-in, state and settings, kept apart from DISC');

// 3. participant sign-in and separation from DISC
assert.equal((await call(env, '/api/eidi/start', { method: 'POST', body: { password: 'DiscOnly1' } })).status, 401);
const token = (await call(env, '/api/eidi/start', { method: 'POST', body: { password: ' winter2027 ' } })).data.token;
assert.ok(token);
const discToken = (await call(env, '/api/disc/start', { method: 'POST', body: { password: 'disconly1' } })).data.token;
assert.equal((await call(env, '/api/eidi/questions', { token: discToken })).status, 401, 'a DISC sign-in must not open the EIDI');
assert.equal((await call(env, '/api/disc/questions', { token })).status, 401, 'an EIDI sign-in must not open DISC');
assert.equal((await call(env, '/api/eidi/admin/state', { token })).status, 401);
ok('participant sign-in; DISC and EIDI sign-ins do not open each other');

// 4. statements carry no key to the subcompetency
const q = await call(env, '/api/eidi/questions', { token });
assert.equal(q.data.items.length, 100);
assert.equal(new Set(q.data.items.map((it) => it.key)).size, 100);
assert.ok(!/"id"|"sub"|[A-Z]{2}0\d-Q0\d/.test(JSON.stringify(q.data)), 'statement IDs leaked to the browser');
for (const it of q.data.items) assert.deepEqual(Object.keys(it).sort(), ['key', 'text']);
ok('100 statements delivered under opaque keys');

// 5. submit and score
const answers = answersFor(q.data.items, PLAN);
const sub = await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'Jordan  Rivera', email: 'jordan@example.com', answers } });
assert.equal(sub.status, 200);
assert.equal(sub.data.emailed, true);
for (const needle of ['Jordan Rivera', 'What emotional intelligence is', '63.3', 'Developing Competency', '100.0 · Established Strength', '66.7 · Developing Competency',
  'Not enough answers.', 'Using this strength', 'Activities to try', 'Your 90-day plan', 'Days 1 to 30: Build awareness', '/assets/logo.png']) assert.ok(sub.data.html.includes(needle), 'report missing: ' + needle);
const planHtml = sub.data.html.slice(sub.data.html.indexOf('Your 90-day plan'));
for (const name of ['Checking Emotional Cues', 'Empathic Response', 'Perspective and Inclusion']) assert.ok(planHtml.includes(name), 'plan missing ' + name);
assert.ok(!planHtml.includes('Trust-Building') && !planHtml.includes('Contextual Awareness'), 'plan should hold the three lowest only');
assert.equal(sent.length, 1);
assert.equal(sent[0].to, 'jordan@example.com');
assert.equal(sent[0].bcc, 'backup@example.com');
assert.equal(sent[0].replyTo, 'backup@example.com');
assert.equal(sent[0].attachments[0].filename, 'EIDI Report - Jordan Rivera.pdf');
assert.ok(sent[0].text.includes('Overall: 63.3 (Developing Competency)') && sent[0].text.includes('Insight: 100.0 (Established Strength)'));
assert.ok(rendered[0].html.startsWith('<!doctype html>') && rendered[0].html.includes('data:image/png;base64') && rendered[0].html.includes('@font-face') && rendered[0].html.includes('.eidi .chead'));
fs.mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./out/eidi-report.html', import.meta.url), rendered[0].html);
ok('submission scored on the server, report returned, PDF emailed with a copy to the administrator');

// 6. the plan when nothing is under 70
{
  const r = await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'High Scorer', email: 'high@example.com', answers: answersFor(q.data.items, { IN: 4, RG: 3, MO: 4, AT: 3, CN: 4 }) } });
  assert.ok(r.data.html.includes('keeping these habits steady') && !r.data.html.includes('Activities to try'));
}
ok('a report with every score at 70 or above gets the keep-steady plan and no activities');

// 7. double submit sends once
await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'Jordan Rivera', email: 'jordan@example.com', answers } });
assert.equal(sent.filter((m) => m.to === 'jordan@example.com').length, 1);
ok('the same submission twice sends one email');

// 8. validation
const partial = { ...answers }; delete partial[q.data.items[5].key];
assert.equal((await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'A', email: 'a@b.co', answers: partial } })).data.error, 'incomplete');
assert.equal((await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'A', email: 'a@b.co', answers: { ...answers, [q.data.items[0].key]: 5 } } })).data.error, 'incomplete');
assert.equal((await call(env, '/api/eidi/submit', { method: 'POST', token, body: { name: 'A', email: 'not-an-email', answers } })).data.error, 'bad_email');
assert.equal((await call(env, '/api/eidi/submit', { method: 'POST', body: { name: 'A', email: 'a@b.co', answers } })).status, 401);
ok('incomplete answers, out-of-range answers, bad email and missing sign-in are rejected');

// 9. statement edits
const id = 'IN01-Q01';
const before = q.data.items.find((it) => idByText[it.text] === id);
assert.equal((await call(env, '/api/eidi/admin/statement', { method: 'PUT', token: admin, body: { id, text: 'Edited statement for the test.' } })).status, 200);
const after = (await call(env, '/api/eidi/questions', { token })).data.items.find((it) => it.key === before.key);
assert.equal(after.text, 'Edited statement for the test.', 'an edit must keep the statement under the same key');
assert.equal((await call(env, '/api/eidi/admin/state', { token: admin })).data.items.find((it) => it.id === id).edited, true);
await call(env, '/api/eidi/admin/statement?id=' + id, { method: 'DELETE', token: admin });
assert.equal((await call(env, '/api/eidi/questions', { token })).data.items.find((it) => it.key === before.key).text, before.text);
assert.equal((await call(env, '/api/eidi/admin/statement', { method: 'PUT', token: admin, body: { id, text: '' } })).status, 400);
assert.equal((await call(env, '/api/eidi/admin/statement', { method: 'PUT', token: admin, body: { id: 'ZZ99-Q01', text: 'x' } })).status, 400);
ok('statement edit, restore and validation');

// 10. sample email, and email failure handling
assert.equal((await call(env, '/api/eidi/admin/test-email', { method: 'POST', token: admin })).data.ok, true);
assert.equal(sent.at(-1).to, 'backup@example.com');
assert.ok(rendered.at(-1).html.includes('Sample report') && rendered.at(-1).html.includes('Using this strength') && rendered.at(-1).html.includes('Activities to try'));
fs.writeFileSync(new URL('./out/eidi-sample.html', import.meta.url), rendered.at(-1).html);
{
  const f = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('nope'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  f.kv.set('eidi:settings', JSON.stringify({ participantPassword: 'Winter2027', adminEmail: 'backup@example.com' }));
  const t = (await call(f.env, '/api/eidi/start', { method: 'POST', body: { password: 'Winter2027' } })).data.token;
  const items = (await call(f.env, '/api/eidi/questions', { token: t })).data.items;
  const r = await call(f.env, '/api/eidi/submit', { method: 'POST', token: t, body: { name: 'Sam Lee', email: 'sam@example.com', answers: answersFor(items, PLAN) } });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, false); assert.ok(r.data.html.includes('Sam Lee')); assert.ok(r.data.note);
}
ok('sample email works; a failed email still returns the on-screen report');

// 11. nothing about the participant is stored; DISC is untouched
assert.ok([...kv.keys()].every((k) => !/jordan|rivera/i.test(k)) && [...kv.values()].every((v) => !/jordan|rivera/i.test(v)), 'no participant data should be stored');
assert.deepEqual([...kv.keys()].filter((k) => k.startsWith('eidi:')).map((k) => k.replace(/sent:.*/, 'sent:*')).sort().filter((k, i, a) => a.indexOf(k) === i), ['eidi:overrides', 'eidi:sent:*', 'eidi:settings']);
assert.equal((await call(env, '/api/eidi/nothing')).status, 404);
ok('no participant data is stored, and EIDI keys are all prefixed eidi:');

console.log(`\n${passed} EIDI checks passed`);

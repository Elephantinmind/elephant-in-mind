// End-to-end test of the Worker with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';

const bank = JSON.parse(fs.readFileSync(new URL('../src/disc/data/question_bank.json', import.meta.url)));

function makeEnv(extra = {}) {
  const kv = new Map();
  const sent = [];
  const rendered = [];
  return {
    kv, sent, rendered,
    env: {
      ADMIN_PASSWORD: 'correct horse battery',
      FROM_EMAIL: 'reports@elephantinmind.com', FROM_NAME: 'Elephant in Mind',
      DEFAULT_ADMIN_EMAIL: 'disc.assessment.report@gmail.com', REPORT_TIMEZONE: 'America/New_York',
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

/** Answers that give exact target counts per frame, found by matching option text back to the bank. */
function answersFor(items, targets) {
  const left = { foundational: { ...targets[0] }, environmental: { ...targets[1] } };
  const answers = {};
  for (const it of items) {
    const base = bank.items.find((b) => b.id === it.id);
    const want = Object.keys(left[it.frame]).find((L) => left[it.frame][L] > 0);
    left[it.frame][want] -= 1;
    const text = base.options.find((o) => o.letter === want).text;
    answers[it.id] = it.options.find((o) => o.text === text).k;
  }
  return answers;
}

let passed = 0;
const ok = (name) => { passed += 1; console.log('  ok  ' + name); };

// 1. not configured
{
  const { env } = makeEnv({ ADMIN_PASSWORD: undefined });
  assert.equal((await call(env, '/api/disc/start', { method: 'POST', body: { password: 'x' } })).status, 503);
  ok('site refuses to run without the administrator password');
}

const { env, sent, rendered, kv } = makeEnv();

// 2. closed until a participant password exists
assert.equal((await call(env, '/api/disc/start', { method: 'POST', body: { password: 'anything' } })).data.error, 'not_open');
ok('assessment is closed until a participant password is saved');

// 3. admin sign-in and settings
assert.equal((await call(env, '/api/disc/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
const admin = (await call(env, '/api/disc/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
assert.ok(admin);
assert.equal((await call(env, '/api/disc/admin/state')).status, 401);
assert.equal((await call(env, '/api/disc/admin/state', { token: admin + 'x' })).status, 401);
let st = (await call(env, '/api/disc/admin/state', { token: admin })).data;
assert.equal(st.items.length, 80);
assert.equal(st.settings.adminEmail, 'disc.assessment.report@gmail.com');
assert.equal((await call(env, '/api/disc/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'ab', adminEmail: 'x@y.co' } })).status, 400);
assert.equal((await call(env, '/api/disc/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Spring2027', adminEmail: 'disc.assessment.report@gmail.com' } })).status, 200);
ok('administrator sign-in, state and settings');

// 4. participant sign-in
assert.equal((await call(env, '/api/disc/start', { method: 'POST', body: { password: 'nope' } })).status, 401);
const token = (await call(env, '/api/disc/start', { method: 'POST', body: { password: ' spring2027 ' } })).data.token;
assert.ok(token);
assert.equal((await call(env, '/api/disc/admin/state', { token })).status, 401, 'participant token must not open the admin page');
ok('participant sign-in (case-insensitive) and role separation');

// 5. questions carry no style key
const q = await call(env, '/api/disc/questions', { token });
assert.equal(q.data.items.length, 80);
const raw = JSON.stringify(q.data);
assert.ok(!/"letter"|"domain"|"order"|"pair"/.test(raw), 'style key leaked to the browser');
for (const it of q.data.items) assert.deepEqual(it.options.map((o) => o.k), [0, 1, 2, 3]);
const firstLetters = q.data.items.map((it) => bank.items.find((b) => b.id === it.id).options.find((o) => o.text === it.options[0].text).letter);
assert.ok(new Set(firstLetters).size === 4, 'option numbers should not always map to the same style');
ok('questions delivered without the style key, option numbers scrambled per question');

// 6. submit and score
const targets = [{ D: 19, I: 14, S: 3, C: 4 }, { D: 14, I: 8, S: 5, C: 13 }];
const answers = answersFor(q.data.items, targets);
const sub = await call(env, '/api/disc/submit', { method: 'POST', token, body: { name: 'Jordan  Rivera', email: 'jordan@example.com', answers } });
assert.equal(sub.status, 200);
assert.equal(sub.data.emailed, true);
for (const needle of ['Jordan Rivera', 'Dominant with Inspirational', 'Dominant with Cautious', 'Moderate shift', '19 of 40', '13 of 40', '/assets/logo.png']) assert.ok(sub.data.html.includes(needle), 'report missing: ' + needle);
assert.equal(sent.length, 1);
assert.equal(sent[0].to, 'jordan@example.com');
assert.equal(sent[0].bcc, 'disc.assessment.report@gmail.com');
assert.equal(sent[0].replyTo, 'disc.assessment.report@gmail.com');
assert.deepEqual(sent[0].from, { email: 'reports@elephantinmind.com', name: 'Elephant in Mind' });
assert.equal(sent[0].attachments[0].filename, 'DISC Report - Jordan Rivera.pdf');
assert.ok(sent[0].attachments[0].content instanceof Uint8Array);
assert.ok(sent[0].text.includes('Foundational style: DI (Dominant with Inspirational, Medium strength)'));
assert.ok(rendered[0].html.startsWith('<!doctype html>') && rendered[0].html.includes('data:image/png;base64') && rendered[0].html.includes('@font-face'));
fs.mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./out/report.html', import.meta.url), rendered[0].html);
ok('submission scored on the server, report returned, PDF emailed with a copy to the administrator');

// 7. double submit sends once
await call(env, '/api/disc/submit', { method: 'POST', token, body: { name: 'Jordan Rivera', email: 'jordan@example.com', answers } });
assert.equal(sent.length, 1);
ok('the same submission twice sends one email');

// 8. validation
const partial = { ...answers }; delete partial[q.data.items[5].id];
assert.equal((await call(env, '/api/disc/submit', { method: 'POST', token, body: { name: 'A', email: 'a@b.co', answers: partial } })).data.error, 'incomplete');
assert.equal((await call(env, '/api/disc/submit', { method: 'POST', token, body: { name: 'A', email: 'not-an-email', answers } })).data.error, 'bad_email');
assert.equal((await call(env, '/api/disc/submit', { method: 'POST', body: { name: 'A', email: 'a@b.co', answers } })).status, 401);
ok('incomplete answers, bad email and missing sign-in are rejected');

// 9. question edits
const id = 'F01';
assert.equal((await call(env, '/api/disc/admin/question', { method: 'PUT', token: admin, body: { id, stem: 'Edited opening line:', options: { D: 'Dee.', I: 'Eye.', S: 'Ess.', C: 'Cee.' } } })).status, 200);
const q2 = (await call(env, '/api/disc/questions', { token })).data.items.find((it) => it.id === id);
assert.equal(q2.stem, 'Edited opening line:');
const k1 = q.data.items.find((it) => it.id === id).options.find((o) => o.text === bank.items.find((b) => b.id === id).options.find((o2) => o2.letter === 'D').text).k;
assert.equal(q2.options.find((o) => o.k === k1).text, 'Dee.', 'an edit must not move which option number belongs to a style');
assert.equal((await call(env, '/api/disc/admin/state', { token: admin })).data.items.find((it) => it.id === id).edited, true);
await call(env, '/api/disc/admin/question?id=' + id, { method: 'DELETE', token: admin });
assert.notEqual((await call(env, '/api/disc/questions', { token })).data.items.find((it) => it.id === id).stem, 'Edited opening line:');
assert.equal((await call(env, '/api/disc/admin/question', { method: 'PUT', token: admin, body: { id, stem: '', options: {} } })).status, 400);
ok('question edit, restore and validation');

// 10. sample email, and email failure handling
assert.equal((await call(env, '/api/disc/admin/test-email', { method: 'POST', token: admin })).data.ok, true);
assert.equal(sent.at(-1).to, 'disc.assessment.report@gmail.com');
assert.ok(rendered.at(-1).html.includes('Sample report'));
{
  const f = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('nope'), { code: 'E_RECIPIENT_PLAN_RESTRICTED' }); } } });
  f.kv.set('disc:settings', JSON.stringify({ participantPassword: 'Spring2027', adminEmail: 'disc.assessment.report@gmail.com' }));
  const t = (await call(f.env, '/api/disc/start', { method: 'POST', body: { password: 'Spring2027' } })).data.token;
  const items = (await call(f.env, '/api/disc/questions', { token: t })).data.items;
  const r = await call(f.env, '/api/disc/submit', { method: 'POST', token: t, body: { name: 'Sam Lee', email: 'sam@example.com', answers: answersFor(items, targets) } });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, false); assert.ok(r.data.html.includes('Sam Lee')); assert.ok(r.data.note);
  const a = (await call(f.env, '/api/disc/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  const te = (await call(f.env, '/api/disc/admin/test-email', { method: 'POST', token: a })).data;
  assert.equal(te.ok, false); assert.equal(te.code, 'E_RECIPIENT_PLAN_RESTRICTED'); assert.ok(/Workers Paid/.test(te.message));
  const g = makeEnv({ PDF_RENDERER: undefined });
  g.kv.set('disc:settings', JSON.stringify({ participantPassword: 'Spring2027', adminEmail: 'a@b.co' }));
  const a2 = (await call(g.env, '/api/disc/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  const te2 = (await call(g.env, '/api/disc/admin/test-email', { method: 'POST', token: a2 })).data;
  assert.equal(te2.ok, false); assert.equal(te2.stage, 'pdf');
}
ok('sample email works; a failed email or PDF still returns the on-screen report and a clear reason');

// 11. guessing is slowed down
for (let i = 0; i < 20; i++) await call(env, '/api/disc/start', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
assert.equal((await call(env, '/api/disc/start', { method: 'POST', body: { password: 'Spring2027' }, ip: '198.51.100.7' })).status, 429);
assert.equal((await call(env, '/api/disc/start', { method: 'POST', body: { password: 'Spring2027' }, ip: '198.51.100.8' })).status, 200);
for (let i = 0; i < 8; i++) await call(env, '/api/disc/admin/login', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
assert.equal((await call(env, '/api/disc/admin/login', { method: 'POST', body: { password: 'correct horse battery' }, ip: '198.51.100.7' })).status, 429);
ok('repeated wrong passwords are blocked for a while');

// 12. everything else
assert.equal((await call(env, '/api/other')).status, 404);
assert.equal(await (await call(env, '/disc/')).res.text(), 'asset');
assert.ok([...kv.keys()].every((k) => !k.includes('jordan')), 'no participant data should be stored');
ok('unknown API paths return 404, pages come from static files, no participant data is stored');

console.log(`\n${passed} checks passed`);

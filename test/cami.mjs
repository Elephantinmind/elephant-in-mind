// End-to-end test of the CAMI API and scoring rules, with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { score, display, band, patterns, planSubs, strengthSubs, topList, SUBS, num } from '../src/cami/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/cami/data/' + f, import.meta.url)));
const bank = read('questions.json'), fw = read('framework.json'), rc = read('report_content.json');
const stByText = Object.fromEntries(bank.statements.map((it) => [it.text, it]));
const scByText = Object.fromEntries(bank.scenarios.map((q) => [q.text, q]));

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
assert.equal(bank.statements.length, 96);
assert.equal(bank.scenarios.length, 24);
assert.equal(SUBS.length, 24);
assert.equal(fw.parts[0].perPage.reduce((a, b) => a + b, 0), 96);
assert.equal(fw.parts[1].perPage.reduce((a, b) => a + b, 0), 24);
for (const s of SUBS) {
  assert.equal(bank.statements.filter((it) => it.sub === s.id).length, 4, s.id);
  assert.equal(bank.scenarios.filter((q) => q.sub === s.id && q.comp === s.competency).length, 1, s.id);
  const x = rc.sub[s.id];
  assert.ok(x.interp.length === 5 && x.activities.length === 4 && x.plan.length === 3 && x.strength, s.id);
}
for (const q of bank.scenarios) {
  assert.deepEqual(q.options.map((o) => o.score).sort((a, b) => a - b), [0, 25, 50, 100], q.id);
  assert.ok(q.options.every((o) => o.reason) && rc.scenario[q.id].title && rc.scenario[q.id].recap, q.id);
}
for (const c of fw.competencies) assert.ok(rc.comp[c.id].interp.length === 5 && rc.comp[c.id].support, c.id);
for (const d of fw.domains) assert.equal(rc.dom[d.id].interp.length, 5);
assert.equal(rc.patterns.length, fw.patterns.length);
const interps = [...rc.overall.interp, ...rc.overallBeh.interp, ...rc.overallSit.interp, ...Object.values(rc.dom).flatMap((x) => x.interp), ...Object.values(rc.comp).flatMap((x) => x.interp), ...Object.values(rc.sub).flatMap((x) => x.interp)];
assert.equal(interps.length, 180);
assert.ok(interps.every((t) => t.startsWith('Your responses indicate that ')));

// ---------- scoring ----------
const full = (v, pts = 100) => ({
  stmt: Object.fromEntries(SUBS.map((s) => [s.id, [v, v, v, v]])),
  sj: Object.fromEntries(bank.scenarios.map((q) => [q.id, q.options.findIndex((o) => o.score === pts)])),
});
const setSj = (a, sub, pts) => { const q = bank.scenarios.find((x) => x.sub === sub); a.sj[q.id] = q.options.findIndex((o) => o.score === pts); };
{
  // all Often: 80 with every best response, 70 with every second, 60 with every fourth
  for (const [pts, want] of [[100, '80.0'], [50, '70.0'], [0, '60.0']]) assert.equal(display(score(full(3, pts)).overall), want);
  const r = score(full(3));
  assert.equal(display(r.overallBeh), '75.0'); assert.equal(display(r.overallSit), '100.0');
  assert.equal(band(r.overall), 'Demonstrated Strength'); assert.equal(band(r.overallSit), 'Established Strength');
  assert.equal(display(score(full(4, 0)).overall), '80.0');
  assert.equal(display(score(full(0, 0)).overall), '0.0'); assert.equal(band(score(full(0, 0)).overall), 'Priority Development Area');

  // the framework's Adaptive Resilience example
  const a = full(3);
  Object.assign(a.stmt, { AR01: [3, 3, 3, 3], AR02: [2, 2, 2, 1], AR03: [3, 3, 3, 2], AR04: [2, 2, 1, 1] });
  setSj(a, 'AR01', 100); setSj(a, 'AR02', 50); setSj(a, 'AR03', 50); setSj(a, 'AR04', 25);
  const x = score(a);
  assert.deepEqual(['AR01', 'AR02', 'AR03', 'AR04'].map((s) => num(x.subs[s])), [75, 43.75, 68.75, 37.5]);
  assert.equal(num(x.beh.AR), 56.25); assert.equal(num(x.sit.AR), 56.25); assert.equal(num(x.comp.AR), 56.25);
  assert.equal(band(x.comp.AR), 'Developing Competency');
  assert.equal(num(x.dom.PN), (80 + 56.25) / 2);
  assert.deepEqual(planSubs(x).map((s) => s.id), ['AR04', 'AR02', 'AR03']);
  assert.deepEqual(patterns(x), [2]); // Behavioral Flexibility 75 with Sustainable Recovery 37.5

  // Not Applicable: 3 of 4 statements score a subcompetency, 2 do not; 3 of 4 subcompetencies score a competency
  const n = full(3);
  n.stmt.CA01 = [4, 4, 3, null];
  let y = score(n);
  assert.equal(display(y.subs.CA01), '91.7'); assert.ok(y.beh.CA && y.overall);
  n.stmt.CA01 = [4, 4, null, null];
  y = score(n);
  assert.equal(y.subs.CA01, null); assert.equal(display(y.beh.CA), '75.0'); assert.ok(y.overall);
  n.stmt.CA02 = [null, null, 3, 3];
  y = score(n);
  assert.equal(y.beh.CA, null); assert.equal(y.comp.CA, null); assert.equal(y.dom.PN, null); assert.equal(y.overall, null); assert.equal(y.overallBeh, null);
  assert.ok(y.dom.IM && y.overallSit && y.sit.CA);

  // cut-offs use exact values and are never displayed before they are reached
  const c = full(3); // subcompetency 68.75 and 81.25 either side of 70
  c.stmt.CP01 = [3, 3, 3, 2]; c.stmt.CP02 = [4, 3, 3, 3];
  const z = score(c);
  assert.equal(band(z.subs.CP01), 'Developing Competency'); assert.equal(band(z.subs.CP02), 'Demonstrated Strength');
  const e = full(3); e.stmt.EI01 = [3, 3, null, 2]; // 66.666...
  assert.equal(display(score(e).subs.EI01), '66.7');
  const g = full(4, 100); g.stmt.TS01 = [4, 4, 4, 3]; // 93.75
  assert.equal(band(score(g).subs.TS01), 'Established Strength');

  // highest and lowest three, ties named
  const t = topList(score(full(3)), 'bottom');
  assert.equal(t.three.length, 3); assert.equal(t.same.length, 21);
  assert.deepEqual(strengthSubs(score(full(3))).length, 3); assert.equal(strengthSubs(score(full(2))).length, 0);
  assert.equal(planSubs(score(full(3))).length, 0); assert.equal(planSubs(score(full(2))).length, 3);

  // reflection prompts: at most two, widest gap first
  const p = full(4, 100);
  for (const s of ['AR01', 'AR02', 'AR03', 'AR04', 'CA02', 'CA04']) p.stmt[s] = [0, 0, 0, 0];
  p.stmt.AR01 = [4, 4, 4, 4];
  const pr = patterns(score(p));
  assert.equal(pr.length, 2);
  assert.ok(pr.includes(2));
}

// ---------- API ----------
async function sheet(env, token, pick) {
  const q = await call(env, '/api/cami/questions', { token });
  assert.equal(q.status, 200);
  const answers = {};
  for (const it of q.data.parts[0].items) answers[it.key] = pick.statement(stByText[it.text]);
  for (const it of q.data.parts[1].items) {
    const base = scByText[it.text];
    const want = pick.scenario(base);
    answers[it.key] = it.options.find((o) => o.text === base.options.find((b) => b.score === want).text).key;
  }
  return { answers, payload: q.data };
}
{
  const f = makeEnv(), env = f.env;
  // closed until a participant password is saved
  assert.equal((await call(env, '/api/cami/start', { method: 'POST', body: { password: 'anything' } })).data.error, 'not_open');
  // a sign-in to another assessment does not open this one
  f.kv.set('pcni:settings', JSON.stringify({ participantPassword: 'PcniOnly1', adminEmail: 'backup@example.com' }));
  assert.equal((await call(env, '/api/cami/start', { method: 'POST', body: { password: 'PcniOnly1' } })).data.error, 'not_open');
  const pcniToken = (await call(env, '/api/pcni/start', { method: 'POST', body: { password: 'pcnionly1' } })).data.token;
  assert.ok(pcniToken);

  assert.equal((await call(env, '/api/cami/admin/state')).status, 401);
  assert.equal((await call(env, '/api/cami/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const admin = (await call(env, '/api/cami/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  assert.ok(admin);
  assert.equal((await call(env, '/api/cami/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'abc', adminEmail: 'owner@example.com' } })).status, 400);
  assert.equal((await call(env, '/api/cami/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Spring2027', adminEmail: 'owner@example.com' } })).status, 200);
  assert.ok(f.kv.has('cami:settings'));

  assert.equal((await call(env, '/api/cami/start', { method: 'POST', body: { password: 'PcniOnly1' } })).status, 401);
  assert.equal((await call(env, '/api/cami/questions', { token: pcniToken })).status, 401);
  assert.equal((await call(env, '/api/cami/questions', { token: admin })).status, 401);
  const token = (await call(env, '/api/cami/start', { method: 'POST', body: { password: ' spring2027 ' } })).data.token;
  assert.ok(token);
  assert.equal((await call(env, '/api/pcni/questions', { token })).status, 401);

  // what the browser receives: wording under opaque keys, nothing about scoring
  const { answers, payload } = await sheet(env, token, { statement: (it) => (it.sub === 'AR04' ? 1 : it.sub === 'CA01' ? 4 : 3), scenario: (q) => (q.sub === 'TS03' ? 25 : q.sub === 'CP02' ? 50 : 100) });
  assert.deepEqual(payload.parts.map((p) => [p.kind, p.items.length]), [['scale', 96], ['scenario', 24]]);
  const raw = JSON.stringify(payload);
  for (const s of SUBS) assert.ok(!raw.includes(s.id) && !raw.includes(`"${s.name}"`), s.id);
  assert.ok(!/"score"|"reason"|"sub"|"comp"/.test(raw));
  assert.ok(payload.parts[1].items.every((it) => it.options.length === 4 && Object.keys(it.options[0]).sort().join() === 'key,text'));
  const keys = payload.parts.flatMap((p) => p.items.map((it) => it.key));
  assert.equal(new Set(keys).size, 120);
  assert.deepEqual(payload.parts[0].items.map((it) => it.key), [...payload.parts[0].items.map((it) => it.key)].sort());

  // incomplete and invalid submissions are refused
  const one = Object.keys(answers)[0];
  const { [one]: _drop, ...missing } = answers;
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'pat@example.com', answers: missing } })).data.error, 'incomplete');
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [one]: 7 } } })).data.error, 'incomplete');
  const scKey = payload.parts[1].items[0].key;
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [scKey]: 'NA' } } })).data.error, 'incomplete');
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: '', email: 'pat@example.com', answers } })).data.error, 'bad_name');
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'nope', answers } })).data.error, 'bad_email');
  assert.equal((await call(env, '/api/cami/submit', { method: 'POST', body: { name: 'Pat Lee', email: 'pat@example.com', answers } })).status, 401);
  assert.equal(f.sent.length, 0);

  // a full submission: report on screen, PDF emailed with a blind copy, nothing stored
  const r = await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'pat@example.com', answers } });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const html = r.data.html;
  assert.ok(html.includes('class="cami"') && html.includes('Pat Lee') && html.includes('/assets/logo.png'));
  for (const h of ['What change capability is', 'Capability is not agreement', 'The three domains and six competencies', 'What it means', 'Your results at a glance', 'Your scores in detail', 'Workplace scenarios', 'Your 90-day plan', 'Day-90 look-back']) assert.ok(html.includes(h), h);
  assert.ok(html.includes('You chose the best-fitting response in 22 of the 24 scenarios.'));
  assert.ok(html.includes('The workflow launch') && html.includes('The earlier cut-off') && !html.includes('The receipt question'));
  assert.ok(html.includes('1. Sustainable Recovery') && html.includes('25.0 · Growth Opportunity'));
  assert.ok(html.includes(rc.sub.AR04.activities[0]) && html.includes(rc.comp.AR.support) && !html.includes(rc.sub.CA01.activities[0]));
  assert.ok(html.includes(rc.sub.CA01.strength) && html.includes(rc.use.slice(0, 60)));
  assert.ok(!html.includes('retake'));
  assert.equal(f.sent.length, 1);
  const m = f.sent[0];
  assert.equal(m.to, 'pat@example.com'); assert.equal(m.bcc, 'owner@example.com'); assert.equal(m.replyTo, 'owner@example.com');
  assert.equal(m.subject, 'Your Change Adaptability and Management Inventory report');
  assert.equal(m.attachments[0].filename, 'CAMI Report - Pat Lee.pdf');
  assert.ok(m.text.includes('Overall change capability:') && m.text.includes('Transition Support:'));
  assert.equal(f.rendered.length, 1);
  assert.ok(f.rendered[0].html.startsWith('<!doctype html>') && f.rendered[0].html.includes('data:image/png;base64,') && f.rendered[0].html.includes('.cami .dhead'));
  assert.ok(![...f.kv.keys()].some((k) => !/^(cami:settings|pcni:settings|cami:sent:[0-9a-f]+|rl:.*)$/.test(k)), [...f.kv.keys()].join());
  assert.ok(![...f.kv.values()].some((v) => v.includes('Pat Lee') || v.includes('pat@example.com')));

  // the same submission again within ten minutes does not send a second email
  const again = await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'pat@example.com', answers } });
  assert.equal(again.data.emailed, true); assert.equal(f.sent.length, 1);

  // every best response: nothing to review
  const best = await sheet(env, token, { statement: () => 3, scenario: () => 100 });
  const rb = await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Sam Roe', email: 'sam@example.com', answers: best.answers } });
  assert.ok(rb.data.html.includes(rc.scen.all) && rb.data.html.includes(rc.plan.steadyLead) && !rb.data.html.includes('You chose:'));

  // heavy Not Applicable: a partial profile, still delivered
  const na = await sheet(env, token, { statement: (it) => (it.sub.startsWith('CA') ? 'NA' : 2), scenario: () => 50 });
  const rn = await call(env, '/api/cami/submit', { method: 'POST', token, body: { name: 'Lee Not', email: 'lee@example.com', answers: na.answers } });
  assert.equal(rn.status, 200);
  assert.ok(rn.data.html.includes('Not scored') && rn.data.html.includes(rc.notScored));

  // the admin page: wording edits, restore, sample
  const st = await call(env, '/api/cami/admin/state', { token: admin });
  assert.equal(st.data.statements.length, 96); assert.equal(st.data.scenarios.length, 24);
  assert.ok(st.data.scenarios[0].options.every((o) => typeof o.score === 'number'));
  assert.equal((await call(env, '/api/cami/admin/statement', { method: 'PUT', token: admin, body: { id: 'CA01-Q02', text: 'I spot early signs of a coming change.' } })).status, 200);
  const sc0 = bank.scenarios[0];
  assert.equal((await call(env, '/api/cami/admin/statement', { method: 'PUT', token: admin, body: { id: sc0.id, text: sc0.text, options: sc0.options.map((o, i) => (i === 0 ? 'A reworded first response.' : o.text)) } })).status, 200);
  assert.equal((await call(env, '/api/cami/admin/statement', { method: 'PUT', token: admin, body: { id: sc0.id, text: sc0.text, options: ['only one'] } })).status, 400);
  assert.equal((await call(env, '/api/cami/admin/statement', { method: 'PUT', token: admin, body: { id: 'XX99-Q01', text: 'x' } })).status, 400);
  const q2 = await call(env, '/api/cami/questions', { token });
  assert.ok(q2.data.parts[0].items.some((it) => it.text === 'I spot early signs of a coming change.'));
  assert.ok(q2.data.parts[1].items.some((it) => it.options.some((o) => o.text === 'A reworded first response.')));
  assert.deepEqual(q2.data.parts[0].items.map((it) => it.key), payload.parts[0].items.map((it) => it.key)); // keys do not move when wording changes
  const st2 = await call(env, '/api/cami/admin/state', { token: admin });
  assert.equal(st2.data.statements.filter((it) => it.edited).length, 1); assert.equal(st2.data.scenarios.filter((it) => it.edited).length, 1);
  await call(env, '/api/cami/admin/statement?id=CA01-Q02', { method: 'DELETE', token: admin });
  await call(env, '/api/cami/admin/statement?id=' + encodeURIComponent(sc0.id), { method: 'DELETE', token: admin });
  const st3 = await call(env, '/api/cami/admin/state', { token: admin });
  assert.equal(st3.data.statements.filter((it) => it.edited).length + st3.data.scenarios.filter((it) => it.edited).length, 0);

  const sample = await call(env, '/api/cami/admin/sample', { token: admin });
  assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('You chose:') && sample.data.html.includes('Using this strength.'));
  const before = f.sent.length;
  const te = await call(env, '/api/cami/admin/test-email', { method: 'POST', token: admin });
  assert.equal(te.data.ok, true); assert.equal(f.sent.length, before + 1); assert.equal(f.sent.at(-1).to, 'owner@example.com'); assert.equal(f.sent.at(-1).bcc, undefined);

  // a failed email still returns the report
  const g = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  g.kv.set('cami:settings', JSON.stringify({ participantPassword: 'Spring2027', adminEmail: 'owner@example.com' }));
  const t2 = (await call(g.env, '/api/cami/start', { method: 'POST', body: { password: 'spring2027' } })).data.token;
  const s2 = await sheet(g.env, t2, { statement: () => 2, scenario: () => 100 });
  const rf = await call(g.env, '/api/cami/submit', { method: 'POST', token: t2, body: { name: 'Pat Lee', email: 'pat@example.com', answers: s2.answers } });
  assert.equal(rf.status, 200); assert.equal(rf.data.emailed, false); assert.ok(rf.data.html.includes('class="cami"') && rf.data.note);

  // wrong passwords are limited
  let last;
  for (let i = 0; i < 25; i++) last = await call(env, '/api/cami/start', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
  assert.equal(last.status, 429);
  assert.equal((await call(env, '/api/cami/nothing')).status, 404);
}

console.log('CAMI: all checks passed');

// End-to-end test of the CTPSI API and scoring rules, with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { score, display, band, num, pattern, comparison, activities, lowest, COMPETENCIES, DOMAINS } from '../src/ctpsi/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/ctpsi/data/' + f, import.meta.url)));
const bank = read('questions.json'), fw = read('framework.json'), rc = read('report_content.json');
const stByText = Object.fromEntries(bank.statements.map((it) => [it.text, it]));
const scByText = Object.fromEntries(bank.scenarios.map((q) => [q.text, q]));
const IDS = COMPETENCIES.map((c) => c.id);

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
assert.equal(bank.statements.length, 9);
assert.equal(bank.scenarios.length, 36);
assert.equal(IDS.length, 9); assert.equal(DOMAINS.length, 3);
assert.equal(fw.parts[0].perPage.reduce((a, b) => a + b, 0), 9);
assert.equal(fw.parts[1].perPage.reduce((a, b) => a + b, 0), 36);
for (const c of fw.competencies) {
  assert.equal(bank.statements.filter((it) => it.comp === c.id).length, 1, c.id);
  assert.equal(bank.scenarios.filter((q) => q.comp === c.id).length, 4, c.id);
  assert.ok(rc.activities[c.id].length === 2 && c.definition, c.id);
}
for (const q of bank.scenarios) {
  assert.deepEqual(q.options.map((o) => o.score).sort((a, b) => a - b), [0, 0, 0, 100], q.id);
  assert.ok(q.options.every((o) => o.reason) && q.title && q.question, q.id);
}
for (const d of fw.domains) assert.ok(rc.interp[d.id].length === 5 && d.line && rc.interp[d.id].every((t) => t.startsWith('Your responses indicate that ')), d.id);
const PATTERNS = ['EVEN-HIGH', 'EVEN-LOW', 'EVEN-MID', 'LOW-CT', 'LOW-PS', 'LOW-AI', 'HIGH-CT', 'HIGH-PS', 'HIGH-AI'];
assert.deepEqual(Object.keys(rc.patterns).sort(), [...PATTERNS].sort());
// Limits that keep the report on two pages. The page test was run with wording at these lengths.
const words = (s) => s.split(/\s+/).length;
assert.ok(Object.values(rc.interp).flat().every((t) => words(t) <= 36), 'an interpretation is over 36 words');
assert.ok(Object.values(rc.patterns).every((p) => words(p.text) <= 52), 'a pattern is over 52 words');
assert.ok(Object.values(rc.activities).flat().every((t) => words(t) <= 40), 'an activity is over 40 words');
assert.ok(fw.competencies.every((c) => words(c.definition) <= 15), 'a competency definition is over 15 words');

// ---------- scoring ----------
// counts: best-fitting responses per competency, in framework order. ratings: statement answers 0-4 or null.
const make = (counts, ratings = [3, 3, 3, 3, 3, 3, 3, 3, 3], blanks = {}) => {
  const a = { stmt: Object.fromEntries(IDS.map((id, i) => [id, ratings[i]])), sj: {} };
  IDS.forEach((id, i) => bank.scenarios.filter((q) => q.comp === id).forEach((q, n) => {
    a.sj[q.id] = n < (blanks[id] || 0) ? null : q.options.findIndex((o) => (n - (blanks[id] || 0) < counts[i] ? o.score === 100 : o.score !== 100));
  }));
  return a;
};
{
  // every best response; none
  let r = score(make([4, 4, 4, 4, 4, 4, 4, 4, 4]));
  assert.deepEqual(DOMAINS.map((d) => display(r.dom[d])), ['100.0', '100.0', '100.0']);
  assert.equal(band(r.dom.CT), 'Established Strength'); assert.equal(pattern(r), 'EVEN-HIGH'); assert.deepEqual(activities(r), []);
  assert.deepEqual(DOMAINS.map((d) => display(r.reported[d])), ['75.0', '75.0', '75.0']);
  assert.deepEqual(Object.values(comparison(r)), ['Reported lower', 'Reported lower', 'Reported lower']);
  r = score(make([0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.equal(display(r.dom.PS), '0.0'); assert.equal(band(r.dom.PS), 'Priority Development Area'); assert.equal(pattern(r), 'EVEN-LOW');
  assert.deepEqual(Object.values(comparison(r)), ['Reported higher', 'Reported higher', 'Reported higher']);

  // the sample: 10, 11 and 5 of 12
  r = score(make([4, 3, 3, 4, 4, 3, 2, 1, 2], [4, 3, 3, 4, 4, 3, 4, 3, 3]));
  assert.deepEqual(DOMAINS.map((d) => display(r.dom[d])), ['83.3', '91.7', '41.7']);
  assert.deepEqual(DOMAINS.map((d) => band(r.dom[d])), ['Demonstrated Strength', 'Established Strength', 'Growth Opportunity']);
  assert.deepEqual(DOMAINS.map((d) => display(r.reported[d])), ['83.3', '91.7', '83.3']);
  assert.deepEqual(comparison(r), { CT: 'In line', PS: 'In line', AI: 'Reported higher' });
  assert.equal(pattern(r), 'LOW-AI');
  assert.deepEqual(activities(r), [{ id: 'AI02', n: 0 }, { id: 'AI01', n: 0 }, { id: 'AI03', n: 0 }]);
  assert.deepEqual([r.comp.CT01.best, r.comp.AI02.best, num(r.comp.AI02.f)], [4, 1, 25]);

  // labels at each count out of 12
  const lab = (k) => band(score(make([Math.min(4, k), Math.min(4, Math.max(0, k - 4)), Math.max(0, k - 8), 0, 0, 0, 0, 0, 0])).dom.CT);
  assert.deepEqual([0, 2, 3, 5, 6, 8, 9, 10, 11, 12].map(lab), ['Priority Development Area', 'Priority Development Area', 'Growth Opportunity', 'Growth Opportunity',
    'Developing Competency', 'Developing Competency', 'Demonstrated Strength', 'Demonstrated Strength', 'Established Strength', 'Established Strength']);

  // patterns: a domain is named at four questions apart, not at three
  const p = (ct, ps, ai) => { const split = (k) => [Math.min(4, k), Math.min(4, Math.max(0, k - 4)), Math.max(0, k - 8)]; return pattern(score(make([...split(ct), ...split(ps), ...split(ai)]))); };
  assert.equal(p(10, 9, 7), 'EVEN-MID'); assert.equal(p(10, 9, 6), 'LOW-AI'); assert.equal(p(9, 9, 9), 'EVEN-HIGH'); assert.equal(p(8, 9, 9), 'EVEN-MID');
  assert.equal(p(5, 4, 3), 'EVEN-LOW'); assert.equal(p(6, 5, 3), 'EVEN-MID');
  assert.equal(p(4, 10, 10), 'LOW-CT'); assert.equal(p(10, 4, 9), 'LOW-PS'); assert.equal(p(10, 4, 4), 'HIGH-CT'); assert.equal(p(4, 10, 5), 'HIGH-PS'); assert.equal(p(3, 4, 9), 'HIGH-AI');
  assert.equal(p(9, 7, 5), 'LOW-AI');   // evenly stepped: the lowest is named
  assert.equal(p(5, 9, 7), 'LOW-CT');
  assert.equal(p(11, 7, 4), 'HIGH-CT'); // the top step is the larger

  // comparison: exactly 25 apart counts
  r = score(make([4, 4, 4, 2, 2, 2, 3, 3, 3], [3, 3, 3, 3, 3, 3, 2, 2, 2]));
  assert.deepEqual(comparison(r), { CT: 'Reported lower', PS: 'Reported higher', AI: 'Reported lower' });
  r = score(make([3, 3, 3, 3, 3, 3, 3, 3, 3], [4, 3, 3, 3, 3, 2, 3, 3, 3]));
  assert.deepEqual(comparison(r), { CT: 'In line', PS: 'In line', AI: 'In line' });

  // activities: three lowest, ties by domain score then framework order; fewer than three below 4 of 4
  r = score(make([3, 3, 3, 3, 3, 2, 3, 3, 3]));
  assert.deepEqual(activities(r).map((a) => a.id), ['PS03', 'PS01', 'PS02']); // PS has the lower main score, so its 3-of-4 competencies come first
  r = score(make([4, 4, 4, 4, 4, 4, 4, 4, 3]));
  assert.deepEqual(activities(r), [{ id: 'AI03', n: 0 }, { id: 'AI03', n: 1 }]);
  r = score(make([4, 2, 4, 4, 4, 4, 4, 4, 3]));
  assert.deepEqual(activities(r), [{ id: 'CT02', n: 0 }, { id: 'AI03', n: 0 }, { id: 'CT02', n: 1 }]);
  assert.equal(lowest(score(make([4, 4, 4, 4, 4, 4, 4, 4, 4]))).length, 9);

  // Not Applicable: two of three statements score reported behavior, one does not
  r = score(make([3, 3, 3, 3, 3, 3, 3, 3, 3], [4, null, 2, null, null, 3, 3, 3, 3]));
  assert.equal(display(r.reported.CT), '75.0'); assert.equal(r.reported.PS, null); assert.equal(r.diff.PS, null); assert.equal(comparison(r).PS, null);
  assert.ok(r.dom.PS && pattern(r));

  // blanks (paper only): three of four scores a competency, two does not; a main score needs all three competencies
  r = score(make([3, 4, 4, 4, 4, 4, 4, 4, 4], undefined, { CT01: 1 }));
  assert.equal(r.comp.CT01.answered, 3); assert.equal(display(r.comp.CT01.f), '100.0'); assert.equal(display(r.dom.CT), '100.0');
  r = score(make([2, 4, 4, 4, 4, 4, 4, 4, 4], undefined, { CT01: 1 }));
  assert.equal(display(r.comp.CT01.f), '66.7'); assert.equal(display(r.dom.CT), '88.9'); assert.equal(band(r.dom.CT), 'Established Strength');
  r = score(make([2, 4, 4, 4, 4, 4, 4, 4, 4], undefined, { CT01: 2 }));
  assert.equal(r.comp.CT01.f, null); assert.equal(r.dom.CT, null); assert.equal(pattern(r), null); assert.ok(r.dom.PS);
}

// ---------- API ----------
async function sheet(env, token, pick) {
  const q = await call(env, '/api/ctpsi/questions', { token });
  assert.equal(q.status, 200);
  const answers = {};
  for (const it of q.data.parts[0].items) answers[it.key] = pick.statement(stByText[it.text]);
  const seen = {};
  for (const base of bank.scenarios) {
    const it = q.data.parts[1].items.find((x) => x.text === base.text);
    const n = (seen[base.comp] = (seen[base.comp] || 0) + 1);
    const best = pick.scenario(base, n);
    answers[it.key] = it.options.find((o) => o.text === base.options.find((b) => (b.score === 100) === best).text).key;
  }
  return { answers, payload: q.data };
}
{
  const f = makeEnv(), env = f.env;
  // closed until a participant password is saved
  assert.equal((await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: 'anything' } })).data.error, 'not_open');
  // a sign-in to another assessment does not open this one
  f.kv.set('cami:settings', JSON.stringify({ participantPassword: 'CamiOnly1', adminEmail: 'backup@example.com' }));
  assert.equal((await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: 'CamiOnly1' } })).data.error, 'not_open');
  const camiToken = (await call(env, '/api/cami/start', { method: 'POST', body: { password: 'camionly1' } })).data.token;
  assert.ok(camiToken);

  assert.equal((await call(env, '/api/ctpsi/admin/state')).status, 401);
  assert.equal((await call(env, '/api/ctpsi/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const admin = (await call(env, '/api/ctpsi/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  assert.ok(admin);
  assert.equal((await call(env, '/api/ctpsi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'abc', adminEmail: 'owner@example.com' } })).status, 400);
  assert.equal((await call(env, '/api/ctpsi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Winter2027', adminEmail: 'owner@example.com' } })).status, 200);
  assert.ok(f.kv.has('ctpsi:settings'));

  assert.equal((await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: 'CamiOnly1' } })).status, 401);
  assert.equal((await call(env, '/api/ctpsi/questions', { token: camiToken })).status, 401);
  assert.equal((await call(env, '/api/ctpsi/questions', { token: admin })).status, 401);
  const token = (await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: ' winter2027 ' } })).data.token;
  assert.ok(token);
  assert.equal((await call(env, '/api/cami/questions', { token })).status, 401);

  // what the browser receives: wording under opaque keys, nothing about scoring
  const want = { CT01: 4, CT02: 3, CT03: 3, PS01: 4, PS02: 4, PS03: 3, AI01: 2, AI02: 1, AI03: 2 };
  const rate = { CT01: 4, CT02: 3, CT03: 3, PS01: 4, PS02: 4, PS03: 3, AI01: 4, AI02: 3, AI03: 3 };
  const { answers, payload } = await sheet(env, token, { statement: (it) => rate[it.comp], scenario: (q, n) => n <= want[q.comp] });
  assert.deepEqual(payload.parts.map((p) => [p.kind, p.items.length]), [['scale', 9], ['scenario', 36]]);
  const raw = JSON.stringify(payload);
  for (const c of fw.competencies) assert.ok(!raw.includes(c.id) && !raw.includes(`"${c.name}"`), c.id);
  assert.ok(!/"score"|"reason"|"comp"|"level"|"id"/.test(raw));
  for (const q of bank.scenarios) assert.ok(!raw.includes(q.options[0].reason) && !raw.includes(JSON.stringify(q.title)), q.id);
  assert.ok(payload.parts[1].items.every((it) => it.question && it.options.length === 4 && Object.keys(it.options[0]).sort().join() === 'key,text'));
  const keys = payload.parts.flatMap((p) => p.items.map((it) => it.key));
  assert.equal(new Set(keys).size, 45);
  assert.deepEqual(payload.parts[1].items.map((it) => it.key), [...payload.parts[1].items.map((it) => it.key)].sort());
  // the best-fitting response is not always in the same position
  const bestPos = payload.parts[1].items.map((it) => it.options.findIndex((o) => o.text === scByText[it.text].options.find((b) => b.score === 100).text));
  assert.ok(new Set(bestPos).size === 4);

  // incomplete and invalid submissions are refused
  const one = Object.keys(answers)[0];
  const { [one]: _drop, ...missing } = answers;
  const post = (body, t = token) => call(env, '/api/ctpsi/submit', { method: 'POST', token: t, body });
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: missing })).data.error, 'incomplete');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [payload.parts[0].items[0].key]: 7 } })).data.error, 'incomplete');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [payload.parts[1].items[0].key]: 'NA' } })).data.error, 'incomplete');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers: { ...answers, [payload.parts[1].items[0].key]: payload.parts[1].items[1].options[0].key } })).data.error, 'incomplete');
  assert.equal((await post({ name: '', email: 'pat@example.com', answers })).data.error, 'bad_name');
  assert.equal((await post({ name: 'Pat Lee', email: 'nope', answers })).data.error, 'bad_email');
  assert.equal((await post({ name: 'Pat Lee', email: 'pat@example.com', answers }, '')).status, 401);
  assert.equal(f.sent.length, 0);

  // a full submission: report on screen, PDF emailed with a blind copy, nothing stored
  const r = await post({ name: 'Pat Lee', email: 'pat@example.com', answers });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const html = r.data.html;
  assert.ok(html.includes('class="ctpsi"') && html.includes('Pat Lee') && html.includes('/assets/logo.png'));
  for (const h of ['Your three main scores', 'Your nine competencies', 'What stands out', 'Skill and reported behavior', 'Three activities']) assert.ok(html.includes(h), h);
  assert.ok(html.includes('<span class="sc">83.3</span><span class="lb"><b>Demonstrated Strength</b> · 10 of 12</span>'));
  assert.ok(html.includes('<span class="sc">91.7</span><span class="lb"><b>Established Strength</b> · 11 of 12</span>'));
  assert.ok(html.includes('<span class="sc">41.7</span><span class="lb"><b>Growth Opportunity</b> · 5 of 12</span>'));
  assert.ok(html.includes(rc.interp.CT[1]) && html.includes(rc.interp.PS[0]) && html.includes(rc.interp.AI[3]) && !html.includes(rc.interp.AI[2]));
  assert.ok(html.includes('Analytical Integration is your lowest result.') && html.includes(rc.patterns['LOW-AI'].text));
  assert.ok(html.includes('<b>Reported higher.</b>') && !html.includes('<b>Reported lower.</b>'));
  assert.ok(html.includes(rc.activities.AI02[0]) && html.includes(rc.activities.AI01[0]) && html.includes(rc.activities.AI03[0]) && !html.includes(rc.activities.AI02[1]) && !html.includes(rc.activities.CT02[0]));
  assert.equal((html.match(/class="cc full"/g) || []).length, 3);
  assert.equal((html.match(/class="page-break"/g) || []).length, 1);
  assert.ok(html.includes(rc.use.slice(0, 60)));
  // the report never shows a scenario, a response or a reason
  for (const q of bank.scenarios) assert.ok(!html.includes(q.title) && !q.options.some((o) => html.includes(o.text) || html.includes(o.reason)), q.id);
  assert.equal(f.sent.length, 1);
  const m = f.sent[0];
  assert.equal(m.to, 'pat@example.com'); assert.equal(m.bcc, 'owner@example.com'); assert.equal(m.replyTo, 'owner@example.com');
  assert.equal(m.subject, 'Your Critical Thinking and Problem Solving Index report');
  assert.equal(m.attachments[0].filename, 'CTPSI Report - Pat Lee.pdf');
  assert.ok(m.text.includes('Critical Thinking: 83.3 (Demonstrated Strength) · reported behavior 83.3') && m.text.includes('Analytical Integration: 41.7 (Growth Opportunity)'));
  assert.equal(f.rendered.length, 1);
  assert.equal(f.rendered[0].footer, 'Critical Thinking and Problem Solving Index Report');
  assert.ok(f.rendered[0].html.startsWith('<!doctype html>') && f.rendered[0].html.includes('data:image/png;base64,') && f.rendered[0].html.includes('.ctpsi .cgrid'));
  assert.ok(![...f.kv.keys()].some((k) => !/^(ctpsi:settings|cami:settings|ctpsi:sent:[0-9a-f]+|rl:.*)$/.test(k)), [...f.kv.keys()].join());
  assert.ok(![...f.kv.values()].some((v) => v.includes('Pat Lee') || v.includes('pat@example.com')));

  // the same submission again within ten minutes does not send a second email
  const again = await post({ name: 'Pat Lee', email: 'pat@example.com', answers });
  assert.equal(again.data.emailed, true); assert.equal(f.sent.length, 1);

  // every best response: no activities, an even pattern
  const best = await sheet(env, token, { statement: () => 4, scenario: () => true });
  const rb = await post({ name: 'Sam Roe', email: 'sam@example.com', answers: best.answers });
  assert.ok(rb.data.html.includes(rc.noPriority) && rb.data.html.includes('Strong across all three.') && !rb.data.html.includes('class="pl"'));
  assert.equal((rb.data.html.match(/class="cc full"/g) || []).length, 9);

  // one competency below 4 of 4: a second activity for it
  const near = await sheet(env, token, { statement: () => 3, scenario: (q, n) => !(q.comp === 'PS02' && n === 4) });
  const rn = await post({ name: 'Ann Poe', email: 'ann@example.com', answers: near.answers });
  assert.ok(rn.data.html.includes(rc.activitiesFewer) && rn.data.html.includes(rc.activities.PS02[0]) && rn.data.html.includes(rc.activities.PS02[1]));
  assert.ok(rn.data.html.includes('<b>Reported lower.</b>'));

  // heavy Not Applicable: reported behavior not scored, the report is still delivered
  const na = await sheet(env, token, { statement: (it) => (it.comp.startsWith('CT') ? 'NA' : 2), scenario: (q, n) => n <= 2 });
  const rna = await post({ name: 'Lee Not', email: 'lee@example.com', answers: na.answers });
  assert.equal(rna.status, 200);
  assert.ok(rna.data.html.includes('Not scored') && rna.data.html.includes(rc.notScoredReported) && rna.data.html.includes('An even profile.'));

  // the admin page: wording edits, restore, sample
  const st = await call(env, '/api/ctpsi/admin/state', { token: admin });
  assert.equal(st.data.statements.length, 9); assert.equal(st.data.scenarios.length, 36);
  assert.ok(st.data.scenarios.every((q) => q.options.filter((o) => o.best).length === 1 && q.question && q.title));
  const put = (body) => call(env, '/api/ctpsi/admin/statement', { method: 'PUT', token: admin, body });
  assert.equal((await put({ id: 'CT01-Q01', text: 'I check how reliable information is before I rely on it.' })).status, 200);
  const sc0 = bank.scenarios[0];
  assert.equal((await put({ id: sc0.id, text: sc0.text, question: 'How should the team treat the figure?', options: sc0.options.map((o, i) => (i === 1 ? 'A reworded second response.' : o.text)) })).status, 200);
  assert.equal((await put({ id: sc0.id, text: sc0.text, question: sc0.question, options: ['only one'] })).status, 400);
  assert.equal((await put({ id: sc0.id, text: sc0.text, question: '', options: sc0.options.map((o) => o.text) })).status, 400);
  assert.equal((await put({ id: 'XX99-Q01', text: 'x' })).status, 400);
  const q2 = await call(env, '/api/ctpsi/questions', { token });
  assert.ok(q2.data.parts[0].items.some((it) => it.text === 'I check how reliable information is before I rely on it.'));
  assert.ok(q2.data.parts[1].items.some((it) => it.question === 'How should the team treat the figure?' && it.options.some((o) => o.text === 'A reworded second response.')));
  assert.deepEqual(q2.data.parts[1].items.map((it) => it.key), payload.parts[1].items.map((it) => it.key)); // keys do not move when wording changes
  const st2 = await call(env, '/api/ctpsi/admin/state', { token: admin });
  assert.equal(st2.data.statements.filter((it) => it.edited).length, 1); assert.equal(st2.data.scenarios.filter((it) => it.edited).length, 1);
  // a reworded scenario is still scored by its key
  const reworded = await call(env, '/api/ctpsi/questions', { token });
  const it0 = reworded.data.parts[1].items.find((x) => x.question === 'How should the team treat the figure?');
  assert.ok(answers[it0.key]);
  await call(env, '/api/ctpsi/admin/statement?id=CT01-Q01', { method: 'DELETE', token: admin });
  await call(env, '/api/ctpsi/admin/statement?id=' + encodeURIComponent(sc0.id), { method: 'DELETE', token: admin });
  const st3 = await call(env, '/api/ctpsi/admin/state', { token: admin });
  assert.equal(st3.data.statements.filter((it) => it.edited).length + st3.data.scenarios.filter((it) => it.edited).length, 0);
  assert.equal(JSON.parse(f.kv.get('ctpsi:overrides') || '{}') && Object.keys(JSON.parse(f.kv.get('ctpsi:overrides'))).length, 0);

  const sample = await call(env, '/api/ctpsi/admin/sample', { token: admin });
  assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('Analytical Integration is your lowest result.') && sample.data.html.includes('<span class="sc">91.7</span>'));
  const before = f.sent.length;
  const te = await call(env, '/api/ctpsi/admin/test-email', { method: 'POST', token: admin });
  assert.equal(te.data.ok, true); assert.equal(f.sent.length, before + 1); assert.equal(f.sent.at(-1).to, 'owner@example.com'); assert.equal(f.sent.at(-1).bcc, undefined);

  // a failed email still returns the report
  const g = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  g.kv.set('ctpsi:settings', JSON.stringify({ participantPassword: 'Winter2027', adminEmail: 'owner@example.com' }));
  const t2 = (await call(g.env, '/api/ctpsi/start', { method: 'POST', body: { password: 'winter2027' } })).data.token;
  const s2 = await sheet(g.env, t2, { statement: () => 2, scenario: () => true });
  const rf = await call(g.env, '/api/ctpsi/submit', { method: 'POST', token: t2, body: { name: 'Pat Lee', email: 'pat@example.com', answers: s2.answers } });
  assert.equal(rf.status, 200); assert.equal(rf.data.emailed, false); assert.ok(rf.data.html.includes('class="ctpsi"') && rf.data.note);

  // wrong passwords are limited
  let last;
  for (let i = 0; i < 25; i++) last = await call(env, '/api/ctpsi/start', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
  assert.equal(last.status, 429);
  assert.equal((await call(env, '/api/ctpsi/nothing')).status, 404);
}

console.log('CTPSI: all checks passed');

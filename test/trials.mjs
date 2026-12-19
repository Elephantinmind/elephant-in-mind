// End-to-end test of The 7 Trials of Leadership: data, checks, scoring rules and the API,
// with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { validate, warnings, profile, discResult, FIELDS, MEASURES, SETTINGS } from '../src/trials/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/trials/data/' + f, import.meta.url)));
const fw = read('framework.json'), rc = read('report_content.json');
const words = (s) => s.split(/\s+/).filter(Boolean).length;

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
assert.equal(FIELDS.length, 49);
assert.equal(new Set(FIELDS.map((f) => f.key)).size, 49);
assert.equal(MEASURES.length, 38);
assert.equal(MEASURES.filter((m) => m.kind === 'skill').length, 29);
assert.equal(fw.archetypes.length, 13);
const used = new Set();
for (const a of fw.archetypes) {
  assert.equal(Object.values(a.signature).reduce((s, w) => s + w, 0), 100, a.name + ' weights');
  for (const k of Object.keys(a.signature)) { assert.ok(MEASURES.some((m) => m.key === k), k); used.add(k); }
  assert.ok(a.balance > 0 && a.symbol.includes('<path') && a.description && a.qualities, a.name);
  const w = rc.arch[a.id];
  assert.ok(words(w.motto) <= 9 && words(w.best) <= 22 && words(w.adds) <= 14 && words(w.party.line) <= 22, a.name + ' wording limits');
  assert.ok(w.party.a !== a.id && w.party.b !== a.id && rc.arch[w.party.a] && rc.arch[w.party.b]);
  assert.equal(w.shadows.length, 3);
  for (const s of w.shadows) assert.ok(words(s.text) <= 27 && MEASURES.find((m) => m.key === s.key).kind === 'skill', a.name + ' shadow');
}
assert.equal(used.size, 38, 'every score feeds at least one archetype');
for (const a of fw.attributes) {
  assert.equal(Object.values(a.weights).reduce((s, w) => s + w, 0), 100, a.name);
  for (const k of Object.keys(a.weights)) assert.equal(MEASURES.find((m) => m.key === k).kind, 'skill', 'preferences never feed an attribute');
  assert.ok(words(rc.attributes[a.name].definition) <= 16 && rc.attributes[a.name].levels.every((s) => words(s) <= 24));
}
for (const m of MEASURES) {
  assert.ok(words(rc.evidence[m.key]) <= 10, m.key);
  if (m.kind === 'skill') assert.ok(words(rc.use[m.key]) <= 15 && words(rc.quest[m.key].action) <= 26 && words(rc.quest[m.key].title) <= 6, m.key);
}
for (const t of fw.trials) assert.ok(rc.trials[t.id].length === 3 && rc.trials[t.id].every((s) => words(s) <= 24));

// ---------- checks on entries ----------
const good = () => ({ ...fw.sample });
assert.deepEqual(validate(good()).errors, {});
assert.deepEqual(warnings(validate(good()).values), []);
let e = good(); e.F_D = 20;
assert.match(validate(e).errors.F_D, /add up to 40\. They add up to 41/);
assert.ok(validate(e).errors.F_C && !validate(e).errors.E_D);
e = good(); e.IN = 101; assert.ok(validate(e).errors.IN);
e = good(); e.IN = 77.55; assert.ok(validate(e).errors.IN, 'one decimal only');
e = good(); e.IN = '77.5'; assert.ok(validate(e).errors.IN, 'numbers, not text');
e = good(); e.CT = 13; assert.ok(validate(e).errors.CT);
e = good(); e.CT = null; assert.ok(validate(e).errors.CT, 'a count cannot be Not scored');
e = good(); e.PV = 0.5; assert.ok(validate(e).errors.PV, 'SCPI scores start at 1');
e = good(); delete e.AP; assert.ok(validate(e).errors.AP);
e = good(); e.IN = null; assert.deepEqual(validate(e).errors, {});
e = good(); e.EIDI_OV = 76.5;
assert.equal(warnings(validate(e).values).length, 1);
assert.equal(warnings(validate(e).values)[0].section, 'EIDI');
e = good(); e.CN = 87.5; assert.equal(warnings(validate(e).values)[0].section, 'EIDI', 'a mistyped competency is caught by the overall score');
e = good(); e.PCNI_OV = 72.3; assert.deepEqual(warnings(validate(e).values), [], 'within 0.3 passes');
const d = discResult(validate(good()).values);
assert.equal(d.foundational.style, 'DI'); assert.equal(d.environmental.style, 'DC'); assert.equal(d.differential.value, 28);

// ---------- scoring rules: the worked example in the scoring rules doc ----------
const p = profile(validate(good()).values);
assert.deepEqual([p.primary, p.secondary, p.blended], ['VAN', 'BAR', false]);
assert.deepEqual(p.order, ['VAN', 'BAR', 'SEE', 'EMI', 'KNI', 'SEN', 'ROG', 'HEA', 'ALC', 'WAY', 'WIZ', 'DRU', 'MON']);
assert.deepEqual(p.order.map((i) => p.align[i]), [83, 78, 76, 76, 74, 60, 51, 50, 48, 45, 40, 1, 1]);
assert.deepEqual(p.attrs.map((a) => a.value.toFixed(1)), ['77.2', '74.2', '70.4', '66.2', '66.8']);
assert.deepEqual(p.strengths, ['PS', 'PV', 'CP']);
assert.deepEqual(p.quests, ['FO', 'PP', 'AI']);
assert.deepEqual(p.evidencePrimary, ['D', 'PV', 'HF', 'MO']);
assert.deepEqual(p.shadows.map((s) => s.key), ['AT', 'PK'], 'the sample has two scores under 60 that are tied to Vanguard Shadow Traits');
e = good(); e.AT = 59.9; e.PK = 60; assert.deepEqual(profile(validate(e).values).shadows.map((s) => s.key), ['AT'], 'a Shadow Trait shows under 60');
e = good(); e.AT = 60; e.PK = 60; assert.deepEqual(profile(validate(e).values).shadows, []);
// shape, not level: adding the same amount to every skill score leaves the archetype unchanged
e = good();
for (const m of MEASURES) if (m.kind === 'skill' && m.assessment !== 'CTPSI' && !['FO', 'PR'].includes(m.key)) e[m.key] = Math.round((e[m.key] - 8) * 10) / 10;
e.DMF += 8; e.PF += 8;
const lower = profile(validate(e).values);
assert.equal(lower.primary, 'VAN');
assert.ok(lower.attrs[0].value < p.attrs[0].value, 'attributes do show level');
// one per trial, and the 70 line
assert.equal(new Set(p.strengths.map((k) => MEASURES.find((m) => m.key === k).assessment)).size, 3);
assert.ok(p.strengths.every((k) => p.X[k] >= 70) && p.quests.every((k) => p.X[k] < 70));
// blend
assert.equal(SETTINGS.blend, 3);

// ---------- missing entries ----------
const blankOut = (keys) => { const x = good(); for (const k of keys) x[k] = null; return x; };
const EIDI = ['EIDI_OV', 'IN', 'RG', 'MO', 'AT', 'CN'], PCNI = ['PCNI_OV', 'SJ', 'HF', 'SB', 'MR', 'MH', 'ST', 'AW', 'ER', 'CD', 'SD', 'RS'], SCPI = ['SCPI_OV', 'PV', 'NA', 'PP', 'PK', 'CS'];
let q = profile(validate(blankOut(EIDI)).values);
assert.ok(!q.none && q.notCalculated.length === 0, 'thirty weight points missing is allowed');
assert.equal(q.attrs.find((a) => a.name === 'Communication').value, null, 'an attribute needs 70 of its 100 weight points');
assert.ok(q.attrs.find((a) => a.name === 'Leading Change').value !== null);
assert.deepEqual(warnings(validate(blankOut(EIDI)).values), []);
q = profile(validate(blankOut([...EIDI, 'CD', 'RS'])).values);
assert.ok(!q.none && q.notCalculated.includes('HEA') && !q.order.includes('HEA'), 'more than thirty points missing: not calculated');
assert.ok(!q.notCalculated.includes(q.primary));
q = profile(validate(blankOut([...EIDI, ...SCPI])).values);
assert.ok(q.none && q.skillsEntered === 19, 'fewer than 20 skill scores: no result');
assert.ok(profile(validate(blankOut(PCNI.slice(2, 7))).values).primary, 'approaches may be missing');

// ---------- the API, end to end ----------
{
  const f = makeEnv(), env = f.env;
  const entries = good();
  assert.equal((await call(env, '/api/trials/start', { method: 'POST', body: { password: 'x' } })).status, 503, 'closed until a password is saved');
  assert.equal((await call(env, '/api/trials/admin/state')).status, 401);
  assert.equal((await call(env, '/api/trials/admin/login', { method: 'POST', body: { password: 'nope' } })).status, 401);
  const admin = (await call(env, '/api/trials/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  assert.equal((await call(env, '/api/trials/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'abc', adminEmail: 'a@b.co' } })).status, 400);
  assert.equal((await call(env, '/api/trials/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Summit Seven', adminEmail: 'owner@example.com' } })).status, 200);
  assert.equal((await call(env, '/api/trials/admin/state', { token: admin })).data.settings.participantPassword, 'Summit Seven');
  assert.equal((await call(env, '/api/trials/start', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const token = (await call(env, '/api/trials/start', { method: 'POST', body: { password: ' summit seven ' } })).data.token;
  assert.ok(token);
  // other sign-ins do not open it
  assert.equal((await call(env, '/api/trials/fields', { token: admin })).status, 401);
  await call(env, '/api/scpi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'selfcare', adminEmail: 'owner@example.com' } });
  const scpiToken = (await call(env, '/api/scpi/start', { method: 'POST', body: { password: 'selfcare' } })).data.token;
  assert.equal((await call(env, '/api/trials/fields', { token: scpiToken })).status, 401);
  assert.equal((await call(env, '/api/scpi/questions', { token })).status, 401);
  // the entry screens carry no scoring data
  const fields = await call(env, '/api/trials/fields', { token });
  assert.equal(fields.status, 200);
  assert.equal(fields.data.form.flatMap((s) => s.groups.flatMap((g) => g.fields)).length, 49);
  const payload = JSON.stringify(fields.data);
  for (const secret of ['signature', 'balance', 'Vanguard', 'Shadow', 'spread', 'weights']) assert.ok(!payload.includes(secret), 'payload must not contain ' + secret);
  // check
  let c = await call(env, '/api/trials/check', { method: 'POST', token, body: { entries } });
  assert.deepEqual([c.data.ok, c.data.warnings.length, c.data.enough, c.data.disc.differential], [true, 0, true, 28]);
  assert.equal(c.data.disc.foundational, 'DI, Medium strength');
  c = await call(env, '/api/trials/check', { method: 'POST', token, body: { entries: { ...entries, F_D: 25 } } });
  assert.ok(!c.data.ok && c.data.errors.F_D);
  assert.equal((await call(env, '/api/trials/check', { method: 'POST', body: { entries } })).status, 401);
  // submit
  assert.equal((await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: '', email: 'p@example.com', entries } })).status, 400);
  assert.equal((await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'nope', entries } })).status, 400);
  const badSubmit = await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'p@example.com', entries: { ...entries, CT: 99 } } });
  assert.ok(badSubmit.status === 400 && badSubmit.data.errors.CT);
  assert.equal((await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'p@example.com', entries: blankOut([...EIDI, ...SCPI]) } })).data.error, 'not_enough');
  assert.equal(f.sent.length, 0);
  const s = await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat <b>Lee</b>', email: 'p@example.com', entries } });
  assert.equal(s.status, 200);
  const html = s.data.html;
  assert.equal((html.match(/<section class="h7-pg">/g) || []).length, 9, 'nine pages');
  // page 9: every archetype with its symbol, title and description, the same on every report
  const ref9 = (h) => h.slice(h.lastIndexOf('<section class="h7-pg">')).replace(/<div class="h7-mast">[\s\S]*?<\/div>/, '');
  for (const x of fw.archetypes) for (const piece of ['The ' + x.name, x.title, x.description]) assert.ok(ref9(html).includes(piece), 'page 9: ' + piece);
  assert.equal((ref9(html).match(/<svg /g) || []).length, 13, 'thirteen symbols on page 9');
  assert.ok(html.includes('Each archetype is described on page 9.') && html.includes('>Page 9<'));
  for (const t of ['The Vanguard', 'The Catalyst', 'The Bard', 'Your Adventuring Party', 'alignment 83', 'See page 6', 'See page 8', 'The Trial of Renewal', 'One thing at a time', '19 of 40 Foundational answers', 'Pat &lt;b&gt;Lee&lt;/b&gt;']) assert.ok(html.includes(t), t);
  assert.ok(!html.includes('<b>Lee</b>') && !html.includes('undefined') && !html.includes('NaN') && !/\{[A-Za-z]+\}/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')));
  assert.ok(html.includes('Outrunning the group') && html.includes('Running hot') && !html.includes(rc.std['Shadow Traits: none']) && html.includes(rc.std['Appropriate use']));
  assert.ok(s.data.emailed && f.sent.length === 1 && f.rendered.length === 1);
  const mail = f.sent[0];
  assert.deepEqual([mail.to, mail.bcc, mail.replyTo], ['p@example.com', 'owner@example.com', 'owner@example.com']);
  assert.equal(mail.subject, 'Your The 7 Trials of Leadership report');
  assert.ok(mail.text.includes('Hero Archetype: The Vanguard, The Catalyst') && mail.text.includes('Self-Awareness: 77.2'));
  assert.equal(mail.attachments[0].filename, '7 Trials Report - Pat bLeeb.pdf');
  assert.ok(f.rendered[0].html.includes("font-family:'Lora'") && f.rendered[0].html.includes('data:image/png;base64') && f.rendered[0].html.includes('h7-cover'));
  // nothing about the participant is stored
  for (const [k, v] of f.kv) assert.ok(!v.includes('Pat') && !v.includes('p@example.com') && !v.includes('77.5'), 'stored value under ' + k);
  assert.ok([...f.kv.keys()].every((k) => /^(trials:settings|trials:sent:[0-9a-f]+|scpi:settings|rl:.*)$/.test(k)), [...f.kv.keys()].join());
  // the same submission again within ten minutes sends nothing more
  await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat <b>Lee</b>', email: 'p@example.com', entries } });
  assert.equal(f.sent.length, 1);
  // a report with Shadow Traits, a blended profile and scores marked Not scored still has nine pages
  const other = await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Sam Roe', email: 's@example.com', entries: { ...blankOut(['EIDI_OV', 'IN', 'AP']), AT: 40, CD: 45 } } });
  assert.equal((other.data.html.match(/<section class="h7-pg">/g) || []).length, 9);
  assert.equal(ref9(other.data.html), ref9(html), 'page 9 does not change from one report to the next');
  assert.ok(other.data.html.includes('Overall not scored') && !other.data.html.includes('undefined') && !other.data.html.includes('NaN'));
  // sample report
  const sample = await call(env, '/api/trials/admin/sample', { token: admin });
  assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('The Vanguard'));
  assert.equal((await call(env, '/api/trials/admin/sample', { token })).status, 401);
  const test = await call(env, '/api/trials/admin/test-email', { method: 'POST', token: admin });
  assert.ok(test.data.ok && f.sent.length === 3 && f.sent[2].to === 'owner@example.com' && !f.sent[2].bcc);
  assert.equal((await call(env, '/api/trials/nothing', { token })).status, 404);
}
{
  // failed email: the report still comes back
  const g = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } }), env = g.env;
  const admin = (await call(env, '/api/trials/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  await call(env, '/api/trials/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'summit', adminEmail: 'owner@example.com' } });
  const token = (await call(env, '/api/trials/start', { method: 'POST', body: { password: 'summit' } })).data.token;
  const s = await call(env, '/api/trials/submit', { method: 'POST', token, body: { name: 'Pat Lee', email: 'p@example.com', entries: good() } });
  assert.ok(s.status === 200 && s.data.emailed === false && s.data.note && s.data.html.includes('The Vanguard'));
  // attempt limiter
  let last;
  for (let i = 0; i < 22; i++) last = await call(env, '/api/trials/start', { method: 'POST', body: { password: 'wrong' + i }, ip: '198.51.100.7' });
  assert.equal(last.status, 429);
}
// the Score Finder job aid is on the site and linked from the name and email screen; the welcome page shows this tile last, with its requirement
{
  const pub = (f) => fs.readFileSync(new URL('../public/' + f, import.meta.url));
  const aid = pub('trials/7-Trials-Score-Finder.pdf');
  assert.equal(aid.subarray(0, 5).toString(), '%PDF-');
  assert.ok(aid.length > 100000 && aid.length < 3000000, 'job aid size');
  const app = pub('trials/app.js').toString();
  assert.ok(app.includes("const AID = '/trials/7-Trials-Score-Finder.pdf'") && (app.match(/href="\$\{AID\}"/g) || []).length === 2);
  const det = app.indexOf('<h1>Your details</h1>'), link = app.indexOf('href="${AID}"');
  assert.ok(det > 0 && link > det && link < app.indexOf('<form id="f"', det), 'link sits on the name and email screen, above the form');
  const home = pub('index.html').toString(), tiles = home.match(/<a class="cardbox tile-link[^"]*" href="[^"]+"/g);
  assert.equal(tiles.length, 8);
  assert.ok(tiles[7].includes('tile-trials') && tiles[7].includes('/trials/'), 'the 7 Trials tile is last');
  const tile = home.slice(home.indexOf(tiles[7]));
  assert.ok(tile.indexOf('can only be completed if you have taken the seven assessments above') > 0 && tile.indexOf('can only be completed') < tile.indexOf('class="go"'), 'requirement sits right above the link');
}

console.log('7 Trials: all checks passed');

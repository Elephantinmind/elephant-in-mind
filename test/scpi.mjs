// End-to-end test of the SCPI API and scoring rules, with stand-ins for KV, email and the PDF browser.  Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/index.js';
import { score, display, band, num, favorable, strongest, recommendations, roomToGrow, matches, pattern, activity, activityResult, DIMENSIONS, SETTINGS } from '../src/scpi/scoring.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/scpi/data/' + f, import.meta.url)));
const bank = read('questions.json'), fw = read('framework.json'), rc = read('report_content.json');
const stByText = Object.fromEntries(bank.statements.map((it) => [it.text, it]));
const actByText = Object.fromEntries(bank.activity.map((it) => [it.text, it]));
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
assert.equal(bank.statements.length, 55); assert.equal(bank.activity.length, 15);
assert.equal(IDS.length, 5); assert.equal(fw.categories.length, 3);
assert.deepEqual(fw.parts.map((p) => [p.kind, p.perPage.reduce((a, b) => a + b, 0)]), [['scale', 55], ['number', 15]]);
assert.equal(new Set(bank.statements.map((it) => it.id)).size, 55);
assert.equal(new Set(bank.statements.map((it) => it.text)).size, 55);
for (const d of fw.dimensions) {
  assert.deepEqual(bank.statements.filter((it) => it.dim === d.id).map((it) => it.id), Array.from({ length: 11 }, (_, n) => `${d.id}-Q${String(n + 1).padStart(2, '0')}`), d.id);
  assert.ok(d.definition && rc.interp[d.id].length === 5 && rc.recommendations[d.id].length === 3, d.id);
  assert.ok(rc.interp[d.id].every((t) => t.startsWith('Your responses indicate that ')), d.id);
}
assert.deepEqual(bank.activity.map((it) => it.id), ['SH', 'ME', 'LO'].flatMap((c) => [1, 2, 3, 4, 5].map((n) => `${c}0${n}`)));
assert.deepEqual(bank.activity.map((it) => it.type), ['count', 'days', 'days', 'days', 'days', 'count', 'days', 'days', 'days', 'days', 'count', 'days', 'days', 'days', 'days']);
assert.deepEqual(Object.keys(rc.dayLabels), bank.activity.filter((it) => it.type === 'days').map((it) => it.id));
assert.ok(rc.overall.length === 5 && rc.overall.every((t) => t.startsWith('Your responses indicate that ')));
assert.deepEqual(Object.keys(rc.patterns).sort(), ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08']);
assert.deepEqual([...SETTINGS.patternOrder].sort(), Object.keys(rc.patterns).sort());
assert.deepEqual(Object.keys(rc.activityResults), ['short', 'medium', 'long', 'none', 'noActivities']);
assert.deepEqual(fw.bands.map((b) => b.min), [85, 70, 50, 25, 0]);
assert.equal(rc.library.length, 25); assert.ok(rc.library.every((r) => r.length === 3 && r.every(Boolean)));
assert.equal(rc.intro.length, 3); assert.equal(rc.steps.length, 4); assert.equal(rc.planLists.length, 3); assert.equal(rc.planPrompts.length, 4);
// Limits that keep the report on four pages. The page test was run with wording at these lengths.
const words = (s) => s.split(/\s+/).length;
assert.ok(rc.overall.every((t) => words(t) <= 40), 'an overall interpretation is over 40 words');
assert.ok(Object.values(rc.interp).flat().every((t) => words(t) <= 26), 'a dimension interpretation is over 26 words');
assert.ok(Object.values(rc.patterns).every((p) => words(p.text) <= 46 && words(p.title) <= 6), 'a pattern is over 46 words');
assert.ok(Object.values(rc.activityResults).every((t) => words(t) <= 50), 'an activity paragraph is over 50 words');
assert.ok(Object.values(rc.recommendations).flat().every((t) => words(t) <= 40), 'a recommendation is over 40 words');
assert.ok(fw.dimensions.every((d) => words(d.definition) <= 13), 'a dimension definition is over 13 words');
assert.ok(rc.intro.reduce((n, p) => n + words(p), 0) <= 125, 'the introduction is over 125 words');
assert.ok(Object.values(rc.dayLabels).every((t) => t.length <= 47), 'a day label is too long');

// ---------- scoring ----------
// by: answers by dimension or statement ID; anything else gets the default. null is Not Applicable.
const make = (def, by = {}) => Object.fromEntries(bank.statements.map((it) => [it.id, it.id in by ? by[it.id] : it.dim in by ? by[it.dim] : def]));
// a dimension with a given row total out of 44
const total = (dim, t) => Object.fromEntries(bank.statements.filter((it) => it.dim === dim).map((it, i) => [it.id, Math.floor(t / 11) + (i < t % 11 ? 1 : 0)]));
const recs = (r) => recommendations(r).map((a) => `${a.id}-${a.n + 1}`);
{
  // the same answer to everything
  for (const [v, want, full] of [[0, '1.0', 'Significant Development Opportunity'], [1, '25.8', 'Limited Self-Care Priority'], [2, '50.5', 'Developing Self-Care Priority'], [3, '75.3', 'Strong Self-Care Priority'], [4, '100.0', 'Established Self-Care Priority']]) {
    const r = score(make(v));
    assert.ok(IDS.every((id) => display(r.dim[id]) === want) && display(r.overall) === want, want);
    assert.equal(band(r.overall, 'full'), full);
  }
  assert.deepEqual([0, 1, 2, 3, 4].map((v) => band(score(make(v)).dim.SC01)), ['Significant Development Opportunity', 'Limited', 'Developing', 'Strong', 'Established']);

  // the framework's example (90, 80, 40, 55, 65 gives 66): the nearest reachable scores are 91.0, 79.8, 39.3, 55.0 and 64.0
  let r = score({ ...total('SC01', 40), ...total('SC02', 35), ...total('SC03', 17), ...total('SC04', 24), ...total('SC05', 28) });
  assert.deepEqual(IDS.map((id) => display(r.dim[id])), ['91.0', '79.8', '39.3', '55.0', '64.0']);
  assert.equal(display(r.overall), '65.8'); assert.equal(band(r.overall, 'full'), 'Developing Self-Care Priority');
  assert.deepEqual(strongest(r), ['SC01', 'SC02']); assert.deepEqual(roomToGrow(r), ['SC03', 'SC04', 'SC05']);
  assert.deepEqual(recs(r), ['SC03-1', 'SC04-1', 'SC05-1']); assert.equal(pattern(r), 'P02');

  // labels at each cut-off: row totals of 10, 11, 21, 22, 30, 31, 37 and 38 of 44
  const one = (t) => score({ ...make(2), ...total('SC03', t) }).dim.SC03;
  assert.deepEqual([0, 10, 11, 21, 22, 30, 31, 37, 38, 44].map((t) => [display(one(t)), band(one(t))]), [
    ['1.0', 'Significant Development Opportunity'], ['23.5', 'Significant Development Opportunity'], ['25.8', 'Limited'], ['48.3', 'Limited'], ['50.5', 'Developing'],
    ['68.5', 'Developing'], ['70.8', 'Strong'], ['84.3', 'Strong'], ['86.5', 'Established'], ['100.0', 'Established']]);
  assert.equal(num(one(22)), 50.5); // one step is 2.25

  // Not Applicable: eight of eleven statements score a dimension, seven do not
  r = score(make(3, { 'SC01-Q01': null, 'SC01-Q02': null, 'SC01-Q03': null }));
  assert.equal(display(r.dim.SC01), '75.3'); assert.equal(display(r.overall), '75.3');
  r = score(make(3, { 'SC01-Q01': null, 'SC01-Q02': null, 'SC01-Q03': null, 'SC01-Q04': 0 }));
  assert.equal(num(r.dim.SC01), 1 + (99 * 21) / 32); assert.equal(display(r.dim.SC01), '66.0');
  r = score(make(3, { 'SC01-Q01': null, 'SC01-Q02': null, 'SC01-Q03': null, 'SC01-Q04': null }));
  assert.equal(r.dim.SC01, null); assert.equal(r.overall, null); assert.ok(r.dim.SC02); // the overall score needs all five dimensions
  // a score just under a cut-off keeps the lower label and is never shown as the cut-off
  r = score({ ...make(3), ...total('SC01', 31), ...total('SC02', 31), ...total('SC03', 31), ...total('SC04', 31), 'SC05-Q01': null, 'SC05-Q02': null, 'SC05-Q03': null, 'SC05-Q04': 2, 'SC05-Q05': 2, 'SC05-Q06': 2 });
  assert.equal(display(r.dim.SC05), '66.0'); assert.equal(display(r.overall), '69.8'); assert.equal(band(r.overall, 'full'), 'Developing Self-Care Priority');
  assert.equal(display({ n: 6996, d: 100 }), '69.9'); assert.equal(display({ n: 2496, d: 100 }), '24.9'); assert.equal(display({ n: 70, d: 1 }), '70.0'); assert.equal(display({ n: 8499, d: 100 }), '84.9');

  // green is 70 or above
  r = score({ ...make(2), ...total('SC01', 31), ...total('SC02', 30) });
  assert.ok(favorable(r.dim.SC01) && !favorable(r.dim.SC02) && !favorable(null));

  // strongest dimensions, recommendations and ties
  r = score(make(2));
  assert.deepEqual(strongest(r), []); assert.deepEqual(recs(r), ['SC01-1', 'SC02-1', 'SC03-1']); assert.equal(pattern(r), null); // ties go in framework order
  r = score(make(4));
  assert.deepEqual(strongest(r), ['SC01', 'SC02']); assert.deepEqual(recs(r), []); assert.deepEqual(roomToGrow(r), []); assert.equal(pattern(r), 'P08');
  r = score({ ...make(4), ...total('SC04', 24), ...total('SC05', 28) });
  assert.deepEqual(recs(r), ['SC04-1', 'SC05-1', 'SC04-2']); assert.deepEqual(roomToGrow(r), ['SC04', 'SC05']);
  r = score({ ...make(4), ...total('SC04', 24) });
  assert.deepEqual(recs(r), ['SC04-1', 'SC04-2', 'SC04-3']); assert.deepEqual(roomToGrow(r), ['SC04']);
  r = score({ ...make(2), ...total('SC03', 40), ...total('SC05', 38), ...total('SC01', 38) });
  assert.deepEqual(strongest(r), ['SC03', 'SC01']); // highest first, then framework order
  r = score({ ...make(3), ...total('SC02', 10), ...total('SC05', 12), ...total('SC04', 10) });
  assert.deepEqual(recs(r), ['SC02-1', 'SC04-1', 'SC05-1']);

  // each pattern on its own
  const only = (by, want) => { const m = matches(score({ ...make(2), ...Object.assign({}, ...Object.entries(by).map(([d, t]) => total(d, t))) })); assert.deepEqual(Object.keys(m).filter((k) => m[k]), want, JSON.stringify(by)); };
  only({ SC01: 33, SC05: 20 }, ['P01']);
  only({ SC02: 33, SC03: 20 }, ['P02']);
  only({ SC03: 33, SC04: 20 }, ['P03']);
  only({ SC04: 33, SC02: 20 }, ['P04']);
  only({ SC05: 33, SC01: 20 }, ['P05']);
  only({ SC01: 33, SC04: 20 }, ['P06']);
  only({ SC03: 20, SC05: 20 }, ['P07']);
  only({ SC02: 33, SC03: 33, SC05: 33 }, ['P08']);
  // 68.5 is not high, and 50.5 is not low
  only({ SC01: 30, SC05: 20 }, []); only({ SC01: 33, SC05: 22 }, []);
  // the order when several match
  r = score({ ...make(2), ...total('SC01', 40), ...total('SC02', 40), ...total('SC03', 12), ...total('SC04', 12), ...total('SC05', 12) });
  assert.deepEqual(Object.keys(matches(r)).filter((k) => matches(r)[k]), ['P01', 'P02', 'P06', 'P07']); assert.equal(pattern(r), 'P01');
  r = score({ ...make(2), ...total('SC02', 40), ...total('SC03', 40), ...total('SC05', 40), ...total('SC04', 12) });
  assert.deepEqual(Object.keys(matches(r)).filter((k) => matches(r)[k]), ['P03', 'P08']); assert.equal(pattern(r), 'P03'); // the all-high pattern gives way
  // a dimension that is not scored matches nothing
  assert.equal(pattern(score({ ...make(2), ...total('SC02', 40), 'SC03-Q01': null, 'SC03-Q02': null, 'SC03-Q03': null, 'SC03-Q04': null })), null);

  // the activity profile
  let a = activity({ SH01: 20, ME01: 6, LO01: 4 });
  assert.deepEqual([a.status, a.total, a.shown, a.predominant], ['ok', 30, [67, 20, 13], 'SH']);
  assert.equal(activityResult({ SH01: 20, ME01: 6, LO01: 4 }), 'short'); assert.equal(activityResult({ SH01: 1, ME01: 9, LO01: 2 }), 'medium'); assert.equal(activityResult({ SH01: 1, ME01: 2, LO01: 9 }), 'long');
  assert.equal(activityResult({ SH01: 5, ME01: 5, LO01: 0 }), 'none'); // exactly half is not predominant
  assert.equal(activityResult({ SH01: 0, ME01: 0, LO01: 0 }), 'noActivities'); assert.equal(activityResult({ SH01: 3, ME01: null, LO01: 1 }), null);
  assert.deepEqual(activity({ SH01: 1, ME01: 1, LO01: 1 }).shown, [33, 33, 33]);
  a = activity({ SH01: 126, ME01: 100, LO01: 24 }); assert.equal(a.shown[0], 51); assert.equal(a.predominant, 'SH'); // 50.4% is more than half
  a = activity({ SH01: 124, ME01: 102, LO01: 24 }); assert.equal(a.shown[0], 49); assert.equal(a.predominant, null);  // 49.6% is not
}

// ---------- API ----------
const DAYS = { SH02: 6, SH03: 4, SH04: 7, SH05: 3, ME02: 3, ME03: 2, ME04: 1, ME05: 4, LO02: 1, LO03: 2, LO04: 0, LO05: 1 };
const COUNTS = { SH01: 20, ME01: 6, LO01: 4 };
async function sheet(env, token, pick, act = { ...COUNTS, ...DAYS }) {
  const q = await call(env, '/api/scpi/questions', { token });
  assert.equal(q.status, 200);
  const answers = {};
  for (const it of q.data.parts[0].items) answers[it.key] = pick(stByText[it.text]);
  for (const it of q.data.parts[1].items) answers[it.key] = act[actByText[it.text].id];
  return { answers, payload: q.data };
}
// the admin page's sample answers: row totals of 40, 35, 17, 24 and 28 of 44
const SAMPLE = { ...total('SC01', 40), ...total('SC02', 35), ...total('SC03', 17), ...total('SC04', 24), ...total('SC05', 28) };
const sampleOf = (it) => SAMPLE[it.id];
{
  const f = makeEnv(), env = f.env;
  // closed until a participant password is saved
  assert.equal((await call(env, '/api/scpi/start', { method: 'POST', body: { password: 'anything' } })).data.error, 'not_open');
  // a sign-in to another assessment does not open this one
  f.kv.set('ptmi:settings', JSON.stringify({ participantPassword: 'PtmiOnly1', adminEmail: 'backup@example.com' }));
  assert.equal((await call(env, '/api/scpi/start', { method: 'POST', body: { password: 'PtmiOnly1' } })).data.error, 'not_open');
  const otherToken = (await call(env, '/api/ptmi/start', { method: 'POST', body: { password: 'ptmionly1' } })).data.token;
  assert.ok(otherToken);

  assert.equal((await call(env, '/api/scpi/admin/state')).status, 401);
  assert.equal((await call(env, '/api/scpi/admin/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  const admin = (await call(env, '/api/scpi/admin/login', { method: 'POST', body: { password: 'correct horse battery' } })).data.token;
  assert.ok(admin);
  assert.equal((await call(env, '/api/scpi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'abc', adminEmail: 'owner@example.com' } })).status, 400);
  assert.equal((await call(env, '/api/scpi/admin/settings', { method: 'PUT', token: admin, body: { participantPassword: 'Winter2027', adminEmail: 'owner@example.com' } })).status, 200);
  assert.ok(f.kv.has('scpi:settings'));

  assert.equal((await call(env, '/api/scpi/start', { method: 'POST', body: { password: 'PtmiOnly1' } })).status, 401);
  assert.equal((await call(env, '/api/scpi/questions', { token: otherToken })).status, 401);
  assert.equal((await call(env, '/api/scpi/questions', { token: admin })).status, 401);
  const token = (await call(env, '/api/scpi/start', { method: 'POST', body: { password: ' winter2027 ' } })).data.token;
  assert.ok(token);
  assert.equal((await call(env, '/api/ptmi/questions', { token })).status, 401);

  // what the browser receives: wording under opaque keys, nothing about scoring
  const { answers, payload } = await sheet(env, token, sampleOf);
  assert.deepEqual(payload.parts.map((p) => [p.kind, p.items.length, p.perPage.join()]), [['scale', 55, '11,11,11,11,11'], ['number', 15, '5,5,5']]);
  const raw = JSON.stringify(payload);
  for (const d of fw.dimensions) assert.ok(!raw.includes(d.id) && !raw.includes(`"${d.name}"`), d.id);
  assert.ok(!/"dim"|"id"|patternRules|"bands"/.test(raw));
  assert.ok(payload.parts[0].items.every((it) => Object.keys(it).sort().join() === 'key,text'));
  const keys = payload.parts[0].items.map((it) => it.key);
  assert.equal(new Set(keys).size, 55);
  assert.deepEqual(keys, [...keys].sort());
  // sorted by key, a dimension's eleven statements do not sit together
  const order = payload.parts[0].items.map((it) => stByText[it.text].dim);
  assert.ok(order.filter((d, i) => i && d === order[i - 1]).length < 22);
  // the activity questions keep their order and say what kind of answer they take
  assert.deepEqual(payload.parts[1].items.map((it) => it.text), bank.activity.map((it) => it.text));
  assert.deepEqual(payload.parts[1].items.map((it) => [it.type, it.max, it.group]).filter((_, i) => i % 5 < 2), [['count', 999, 'Short'], ['days', 7, 'Short'], ['count', 999, 'Medium'], ['days', 7, 'Medium'], ['count', 999, 'Long'], ['days', 7, 'Long']]);
  assert.equal(new Set(payload.parts[1].items.map((it) => it.key)).size, 15);
  assert.ok(payload.intro.opening.includes('about 15 minutes') && payload.intro.selfCare.startsWith(rc.intro[0]));
  assert.ok(payload.parts[0].instruction.includes('55 statements') && payload.parts[1].instruction.includes('15 questions'));

  // incomplete and invalid submissions are refused
  const one = keys[0], cnt = payload.parts[1].items[0].key, day = payload.parts[1].items[1].key;
  const { [one]: _drop, ...missing } = answers;
  const { [day]: _drop2, ...missingDay } = answers;
  const post = (body, t = token) => call(env, '/api/scpi/submit', { method: 'POST', token: t, body });
  const who = { name: 'Pat Lee', email: 'pat@example.com' };
  assert.equal((await post({ ...who, answers: missing })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: missingDay })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [one]: 7 } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [one]: '2' } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [cnt]: 'NA' } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [cnt]: 1000 } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [cnt]: 2.5 } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [cnt]: -1 } })).data.error, 'incomplete');
  assert.equal((await post({ ...who, answers: { ...answers, [day]: 8 } })).data.error, 'incomplete');
  assert.equal((await post({ name: '', email: 'pat@example.com', answers })).data.error, 'bad_name');
  assert.equal((await post({ name: 'Pat Lee', email: 'nope', answers })).data.error, 'bad_email');
  assert.equal((await post({ ...who, answers }, '')).status, 401);
  assert.equal((await post({ ...who, answers }, otherToken)).status, 401);
  assert.equal(f.sent.length, 0);

  // a full submission: report on screen, PDF emailed with a blind copy, nothing stored
  const r = await post({ ...who, answers });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const html = r.data.html;
  assert.ok(html.includes('class="scpi"') && html.includes('Pat Lee') && html.includes('/assets/logo.png'));
  for (const h of [rc.introHeading, rc.overallHeading, rc.dimensionsHeading, rc.activityHeading, rc.standsHeading, rc.recsHeading, rc.ideasHeading, rc.planHeading]) assert.ok(html.includes(`<h2>${h}</h2>`), h);
  for (const p of rc.intro) assert.ok(html.includes(p), p.slice(0, 30));
  assert.ok(html.includes('<div class="big">65.8</div>') && html.includes('<div class="ovl"><span>Developing Self-Care Priority</span></div>') && html.includes(rc.overall[2]) && !html.includes(rc.overall[1]));
  assert.ok(html.includes('<span class="sc">91.0</span><span class="lb fav">Established</span>'));
  assert.ok(html.includes('<span class="sc">79.8</span><span class="lb fav">Strong</span>'));
  assert.ok(html.includes('<span class="sc">39.3</span><span class="lb">Limited</span>'));
  assert.ok(html.includes('<span class="sc">55.0</span><span class="lb">Developing</span>') && html.includes('<span class="sc">64.0</span><span class="lb">Developing</span>'));
  assert.ok(html.includes(rc.interp.SC01[0]) && html.includes(rc.interp.SC02[1]) && html.includes(rc.interp.SC03[3]) && html.includes(rc.interp.SC04[2]) && html.includes(rc.interp.SC05[2]) && !html.includes(rc.interp.SC03[2]));
  for (const d of fw.dimensions) assert.ok(html.includes(d.definition), d.id);
  assert.equal((html.match(/class="drow"/g) || []).length, 5);
  assert.equal((html.match(/class="track fav"/g) || []).length, 2);
  assert.ok(html.includes('<b>Strongest dimensions:</b> Personal Valuation (91.0), Needs Awareness (79.8).'));
  assert.ok(html.includes('<b>Most room to grow:</b> Proactive Planning (39.3), Priority Protection (55.0), Consistent Practice (64.0).'));
  assert.ok(html.includes('<b>Aware, not yet prepared.</b> ' + rc.patterns.P02.text) && html.includes(rc.patternNote));
  assert.equal((html.match(/class="note2"/g) || []).length, 1);
  assert.ok(html.includes(rc.recommendations.SC03[0]) && html.includes(rc.recommendations.SC04[0]) && html.includes(rc.recommendations.SC05[0]) && !html.includes(rc.recommendations.SC03[1]) && !html.includes(rc.recommendations.SC01[0]));
  assert.ok(html.includes('<span>39.3 · Limited</span>') && html.includes(rc.recsLead) && !html.includes(rc.recsFewer));
  // the activity profile
  assert.ok(html.includes('<div class="big">20</div><div class="sub">67% of activities</div>') && html.includes('<div class="big">6</div><div class="sub">20% of activities</div>') && html.includes('<div class="big">4</div><div class="sub">13% of activities</div>'));
  assert.ok(html.includes(rc.activityResults.short) && !html.includes(rc.activityResults.medium) && html.includes(rc.activityLead) && html.includes(rc.activityNote) && html.includes('class="abar"'));
  assert.ok(html.includes(`<span>${rc.dayLabels.SH04}</span><b>7 of 7</b>`) && html.includes(`<span>${rc.dayLabels.LO04}</span><b>0 of 7</b>`));
  assert.equal((html.match(/class="dy"/g) || []).length, 12);
  // the fixed pages
  assert.equal((html.match(/<td>/g) || []).length, 75);
  for (const row of rc.library) for (const c of row) assert.ok(html.includes(`<td>${c}</td>`), c);
  for (const h of rc.planPrompts) assert.ok(html.includes(`<h3>${h}</h3>`), h);
  assert.equal((html.match(/class="wl"/g) || []).length, 9); assert.equal((html.match(/class="ol"/g) || []).length, 8);
  assert.ok(html.includes('<b>Recognize</b>') && html.includes(rc.use) && html.includes(rc.planLead) && html.includes(rc.ideasLead));
  assert.equal((html.match(/class="pg/g) || []).length, 4); assert.equal((html.match(/page-break/g) || []).length, 3);
  assert.ok(!html.includes(rc.notScoredDimension) && !html.includes(rc.notScoredOverall) && !html.includes(rc.sharesWithheld));
  // the report never shows a statement or an activity question
  for (const it of bank.statements) assert.ok(!html.includes(it.text), it.id);
  for (const it of bank.activity) assert.ok(!html.includes(it.text), it.id);
  assert.equal(f.sent.length, 1);
  const m = f.sent[0];
  assert.equal(m.to, 'pat@example.com'); assert.equal(m.bcc, 'owner@example.com'); assert.equal(m.replyTo, 'owner@example.com');
  assert.equal(m.subject, 'Your Self-Care Prioritization Inventory report');
  assert.equal(m.attachments[0].filename, 'SCPI Report - Pat Lee.pdf');
  assert.ok(m.text.includes('Overall score: 65.8 (Developing Self-Care Priority)') && m.text.includes('Personal Valuation: 91.0 (Established)') && m.text.includes('Proactive Planning: 39.3 (Limited)'));
  assert.equal(f.rendered.length, 1);
  assert.equal(f.rendered[0].footer, 'Self-Care Prioritization Inventory Report');
  assert.ok(f.rendered[0].html.startsWith('<!doctype html>') && f.rendered[0].html.includes('data:image/png;base64,') && f.rendered[0].html.includes('.scpi .dgrid'));
  assert.ok(![...f.kv.keys()].some((k) => !/^(scpi:settings|ptmi:settings|scpi:sent:[0-9a-f]+|rl:.*)$/.test(k)), [...f.kv.keys()].join());
  assert.ok(![...f.kv.values()].some((v) => v.includes('Pat Lee') || v.includes('pat@example.com')));

  // the same submission again within ten minutes does not send a second email
  const again = await post({ ...who, answers });
  assert.equal(again.data.emailed, true); assert.equal(f.sent.length, 1);

  // every answer "Almost Always": no recommendations, the all-high pattern, medium predominant
  const best = await sheet(env, token, () => 4, { ...DAYS, SH01: 1, ME01: 9, LO01: 2 });
  const rb = await post({ name: 'Sam Roe', email: 'sam@example.com', answers: best.answers });
  assert.ok(rb.data.html.includes(rc.noPriority) && rb.data.html.includes('<b>A proactive approach.</b>') && !rb.data.html.includes('class="pl"') && !rb.data.html.includes(rc.mostRoom));
  assert.ok(rb.data.html.includes('<div class="ovl fav"><span>Established Self-Care Priority</span></div>') && rb.data.html.includes(rc.activityResults.medium));
  assert.equal((rb.data.html.match(/class="track fav"/g) || []).length, 6);

  // one dimension below 70: three recommendations for it
  const near = await sheet(env, token, (it) => (it.dim === 'SC04' ? 2 : 4));
  const rn = await post({ name: 'Ann Poe', email: 'ann@example.com', answers: near.answers });
  assert.ok(rn.data.html.includes(rc.recsFewer) && rc.recommendations.SC04.every((t) => rn.data.html.includes(t)));
  assert.ok(rn.data.html.includes('<b>Most room to grow:</b> Priority Protection (50.5).'));

  // every answer "Sometimes", no activities: nothing strongest, no pattern, no percentages
  const mid = await sheet(env, token, () => 2, { ...Object.fromEntries(Object.keys(DAYS).map((k) => [k, 0])), SH01: 0, ME01: 0, LO01: 0 });
  const rm = await post({ name: 'Mo Day', email: 'mo@example.com', answers: mid.answers });
  assert.ok(!rm.data.html.includes('class="note2"') && !rm.data.html.includes(rc.patternNote) && !rm.data.html.includes(rc.strongest) && rm.data.html.includes(rc.mostRoom));
  assert.ok(rm.data.html.includes(rc.activityResults.noActivities) && !rm.data.html.includes('% of activities') && !rm.data.html.includes('class="abar"'));

  // heavy Not Applicable: scores not scored, the report is still delivered
  const na = await sheet(env, token, (it) => (it.dim === 'SC03' && Number(it.id.slice(-2)) <= 4 ? 'NA' : 2));
  const rna = await post({ name: 'Lee Not', email: 'lee@example.com', answers: na.answers });
  assert.equal(rna.status, 200);
  assert.ok(rna.data.html.includes('<span class="lb">Not scored</span>') && rna.data.html.includes(rc.notScoredDimension) && rna.data.html.includes(rc.notScoredOverall));
  assert.ok(f.sent.at(-1).text.includes('Overall score: not scored') && f.sent.at(-1).text.includes('Proactive Planning: not scored'));

  // the admin page: wording edits, restore, sample
  const st = await call(env, '/api/scpi/admin/state', { token: admin });
  assert.equal(st.data.statements.length, 55); assert.equal(st.data.activity.length, 15);
  assert.equal(st.data.statements[0].where, 'Personal Valuation'); assert.ok(st.data.activity[0].where.startsWith('Short activities'));
  const put = (body) => call(env, '/api/scpi/admin/statement', { method: 'PUT', token: admin, body });
  assert.equal((await put({ id: 'SC02-Q07', text: 'I stop during a busy day to check how I am doing.' })).status, 200);
  assert.equal((await put({ id: 'SH03', text: 'On how many of the past seven days did you spend 15 minutes or less on movement or fresh air?' })).status, 200);
  assert.equal((await put({ id: 'SC02-Q07', text: '' })).status, 400);
  assert.equal((await put({ id: 'SC02-Q07', text: 'x'.repeat(301) })).status, 400);
  assert.equal((await put({ id: 'XX99-Q01', text: 'x' })).status, 400);
  const q2 = await call(env, '/api/scpi/questions', { token });
  assert.ok(q2.data.parts[0].items.some((it) => it.text === 'I stop during a busy day to check how I am doing.'));
  assert.ok(q2.data.parts[1].items[2].text.includes('spend 15 minutes or less'));
  assert.deepEqual(q2.data.parts[0].items.map((it) => it.key), keys); // keys do not move when wording changes
  assert.deepEqual(q2.data.parts[1].items.map((it) => it.key), payload.parts[1].items.map((it) => it.key));
  const st2 = await call(env, '/api/scpi/admin/state', { token: admin });
  assert.deepEqual(st2.data.statements.filter((it) => it.edited).map((it) => it.id), ['SC02-Q07']); assert.deepEqual(st2.data.activity.filter((it) => it.edited).map((it) => it.id), ['SH03']);
  // saving the original wording again removes the edit
  assert.equal((await put({ id: 'SC02-Q07', text: bank.statements.find((it) => it.id === 'SC02-Q07').text })).status, 200);
  await call(env, '/api/scpi/admin/statement?id=SH03', { method: 'DELETE', token: admin });
  assert.equal(Object.keys(JSON.parse(f.kv.get('scpi:overrides'))).length, 0);

  const sample = await call(env, '/api/scpi/admin/sample', { token: admin });
  assert.ok(sample.data.html.includes('Sample report') && sample.data.html.includes('<b>Aware, not yet prepared.</b>') && sample.data.html.includes('<div class="big">65.8</div>') && sample.data.html.includes('67% of activities'));
  const before = f.sent.length;
  const te = await call(env, '/api/scpi/admin/test-email', { method: 'POST', token: admin });
  assert.equal(te.data.ok, true); assert.equal(f.sent.length, before + 1); assert.equal(f.sent.at(-1).to, 'owner@example.com'); assert.equal(f.sent.at(-1).bcc, undefined);
  assert.equal(f.sent.at(-1).subject, 'Test: Self-Care Prioritization Inventory sample report');

  // a failed email still returns the report
  const g = makeEnv({ EMAIL: { async send() { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  g.kv.set('scpi:settings', JSON.stringify({ participantPassword: 'Winter2027', adminEmail: 'owner@example.com' }));
  const t2 = (await call(g.env, '/api/scpi/start', { method: 'POST', body: { password: 'winter2027' } })).data.token;
  const s2 = await sheet(g.env, t2, () => 2);
  const rf = await call(g.env, '/api/scpi/submit', { method: 'POST', token: t2, body: { name: 'Pat Lee', email: 'pat@example.com', answers: s2.answers } });
  assert.equal(rf.status, 200); assert.equal(rf.data.emailed, false); assert.ok(rf.data.html.includes('class="scpi"') && rf.data.note);

  // wrong passwords are limited
  let last;
  for (let i = 0; i < 25; i++) last = await call(env, '/api/scpi/start', { method: 'POST', body: { password: 'guess' + i }, ip: '198.51.100.7' });
  assert.equal(last.status, 429);
  assert.equal((await call(env, '/api/scpi/nothing')).status, 404);
}

console.log('SCPI: all checks passed');

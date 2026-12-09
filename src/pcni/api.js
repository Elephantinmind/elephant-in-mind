// Professional Conflict Navigation Inventory (PCNI) API.
// Statements, scenarios and scenario responses reach the browser under opaque keys, so the browser
// never learns what an item scores or which response is worth the most. Scoring happens here.
import framework from './data/framework.json' with { type: 'json' };
import bankFile from './data/questions.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { score, display, band } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { PCNI_REPORT_CSS } from '../generated/pcni_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';
import { json } from '../disc/api.js';

const SETTINGS_KEY = 'pcni:settings';
const OVERRIDES_KEY = 'pcni:overrides';
const ROLE = 'pcni-participant';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME = framework.assessmentName;
const SHORT = framework.shortName;
const { approachStatements: BASE_A, navStatements: BASE_N, scenarios: BASE_S } = bankFile;


const fail = (status, error, message) => json({ error, message }, status);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function readBody(request) {
  if (Number(request.headers.get('Content-Length') || 0) > 100_000) return null;
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

async function getSettings(env) {
  const saved = (await env.STORE.get(SETTINGS_KEY, 'json')) || {};
  return { participantPassword: '', adminEmail: env.DEFAULT_ADMIN_EMAIL || '', ...saved };
}

/** The bank with any wording edits applied. Edits are stored by item ID; a scenario response is "<scenario ID>#<position>". */
async function getBank(env) {
  const overrides = (await env.STORE.get(OVERRIDES_KEY, 'json')) || {};
  const word = (it) => ({ ...it, text: overrides[it.id] || it.text, edited: Boolean(overrides[it.id]) });
  const scenarios = BASE_S.map((q) => {
    const options = q.options.map((o, i) => ({ ...o, text: overrides[`${q.id}#${i}`] || o.text }));
    return { ...q, text: overrides[q.id] || q.text, options, edited: Boolean(overrides[q.id]) || q.options.some((o, i) => overrides[`${q.id}#${i}`]) };
  });
  return { approach: BASE_A.map(word), nav: BASE_N.map(word), scenarios, overrides };
}

/** Opaque, stable keys. They say nothing about what an item scores or what a response is worth. */
const itemKey = async (secret, id) => 's' + hex((await hmacBytes(secret, 'pcni:item:' + id)).slice(0, 8));
const optionKey = async (secret, id, i) => 'o' + hex((await hmacBytes(secret, `pcni:option:${id}:${i}`)).slice(0, 6));

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

function buildReport(participant, result, chosen, scenarios, opts = {}) {
  const screen = renderReport(framework, content, scenarios, participant, result, chosen, { ...opts, logo: '/assets/logo.png' });
  const print = htmlPage(`${NAME} Report`, REPORT_CSS + PCNI_REPORT_CSS, renderReport(framework, content, scenarios, participant, result, chosen, { ...opts, logo: LOGO_DATA_URI }));
  return { screen, print };
}

const line = (name, f, kind = 'nav') => `${name}: ${f ? `${display(f)} (${band(f, kind)})` : 'not enough answers'}`;
function emailBodies(name, result) {
  const lines = [line('Overall', result.overall), line('Navigation', result.nav), line('Situational judgment', result.sj),
    ...framework.competencies.map((c) => line(c.name, result.comp[c.id])),
    ...framework.approaches.map((a) => line(a.name, result.approach[a.id].score, 'use'))];
  const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `Hello ${name},\n\nYour ${NAME} report is attached as a PDF.\n\n${lines.join('\n')}\n\nKeep this email for your records. If you have questions about your results, reply to this message.\n\nElephant in Mind`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#141414">
<p>Hello ${safe(name)},</p><p>Your ${safe(NAME)} report is attached as a PDF.</p>
<p style="border-left:4px solid #0f6b3c;padding-left:12px">${lines.map(safe).join('<br>')}</p>
<p>Keep this email for your records. If you have questions about your results, reply to this message.</p>
<p style="color:#5a625d">Elephant in Mind</p></div>`;
  return { text, html };
}

const fileName = (name) => `${SHORT} Report - ${name.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Participant'}.pdf`;

/** Makes the PDF and emails it. Returns { emailed, note }. Never throws. */
async function deliver(env, { to, bcc, replyTo, name, result, printHtml, subject }) {
  let stage = 'pdf';
  try {
    const pdf = await renderPdf(env, printHtml, `${NAME} Report`);
    stage = 'email';
    const message = { to, replyTo, subject, ...emailBodies(name, result), attachments: [pdfAttachment(pdf, fileName(name))] };
    if (bcc && bcc.toLowerCase() !== to.toLowerCase()) message.bcc = bcc;
    const sent = await sendMail(env, message);
    return { emailed: true, messageId: sent && sent.messageId };
  } catch (err) {
    console.error(`PCNI report delivery failed at ${stage}`, err && err.code, err && err.message);
    return { emailed: false, stage, code: (err && err.code) || 'E_UNKNOWN', note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err) };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This assessment is not open yet.');
  if (await tooManyFailures(env.STORE, 'pcni-start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'pcni-start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: ROLE }, 12 * 3600) });
}

async function questions(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const bank = await getBank(env);
  const secret = env.ADMIN_PASSWORD;
  const byKey = (a, b) => a.key.localeCompare(b.key); // order by opaque key, so position reveals nothing either
  const keyed = async (list, idOf) => (await Promise.all(list.map(async (it) => ({ key: await itemKey(secret, idOf(it)), text: it.text })))).sort(byKey);
  const items = [
    await keyed(bank.approach, (it) => it.id),
    await keyed(bank.approach, (it) => it.heatedId),
    await keyed(bank.nav, (it) => it.id),
    (await Promise.all(bank.scenarios.map(async (q) => ({
      key: await itemKey(secret, q.id), text: q.text,
      options: (await Promise.all(q.options.map(async (o, i) => ({ key: await optionKey(secret, q.id, i), text: o.text })))).sort(byKey),
    })))).sort(byKey),
  ];
  return json({
    assessmentName: NAME, responses: framework.responses, scenarioQuestion: framework.scenarioQuestion,
    parts: framework.parts.map((p, i) => ({ n: p.n, title: p.title, kind: p.kind, instruction: p.instruction, perPage: p.perPage, items: items[i] })),
  });
}

async function submit(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const body = await readBody(request);
  const name = clean(body && body.name).slice(0, 100);
  const email = String((body && body.email) || '').trim().slice(0, 254);
  const given = (body && body.answers) || {};
  if (!name) return fail(400, 'bad_name', 'Please enter your name.');
  if (!EMAIL_RE.test(email)) return fail(400, 'bad_email', 'Please enter a valid email address.');

  const secret = env.ADMIN_PASSWORD;
  const flat = [];
  let complete = true;
  const scale = async (id) => {
    const a = given[await itemKey(secret, id)];
    if (!(a === 'NA' || (Number.isInteger(a) && a >= 0 && a <= 4))) complete = false;
    flat.push(a);
    return a === 'NA' ? null : a;
  };
  const answers = { approach: {}, nav: {}, sj: {} };
  for (const a of framework.approaches) answers.approach[a.id] = { E: [], H: [] };
  for (const it of BASE_A) { answers.approach[it.approach].E.push(await scale(it.id)); answers.approach[it.approach].H.push(await scale(it.heatedId)); }
  for (const it of BASE_N) (answers.nav[it.sub] = answers.nav[it.sub] || []).push(await scale(it.id));
  for (const q of BASE_S) {
    const a = given[await itemKey(secret, q.id)];
    const keys = await Promise.all(q.options.map((o, i) => optionKey(secret, q.id, i)));
    const i = keys.indexOf(a);
    if (i < 0) complete = false;
    answers.sj[q.id] = i;
    flat.push(i);
  }
  if (!complete) return fail(400, 'incomplete', 'Every statement and scenario needs one answer.');

  const result = score(answers);
  const participant = { name, date: reportDate(env) };
  const { scenarios } = await getBank(env);
  const { screen, print } = buildReport(participant, result, answers.sj, scenarios);

  // Guard against a double send if the same submission arrives twice within ten minutes.
  const sentKey = `pcni:sent:${hex(await hmacBytes(secret, JSON.stringify([name, email.toLowerCase(), flat])))}`;
  let delivery;
  if (await env.STORE.get(sentKey)) {
    delivery = { emailed: true, repeated: true };
  } else {
    const settings = await getSettings(env);
    delivery = await deliver(env, {
      to: email, bcc: settings.adminEmail, replyTo: settings.adminEmail || undefined,
      name, result, printHtml: print, subject: `Your ${NAME} report`,
    });
    if (delivery.emailed) await env.STORE.put(sentKey, '1', { expirationTtl: 600 });
  }
  return json({ html: screen, emailed: delivery.emailed, email, note: delivery.emailed ? '' : 'We could not email your report. Please print or save it now.' });
}

// ---------- administrator endpoints ----------
async function adminLogin(request, env, ip) {
  const body = await readBody(request);
  if (await tooManyFailures(env.STORE, 'admin', ip, 8)) return fail(429, 'slow_down', 'Too many attempts. Wait fifteen minutes and try again.');
  if (!(await safeEqual(String((body && body.password) || ''), env.ADMIN_PASSWORD))) {
    await noteFailure(env.STORE, 'admin', ip, 900);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: 'admin' }, 2 * 3600) });
}

async function adminState(env) {
  const [settings, bank] = await Promise.all([getSettings(env), getBank(env)]);
  const approachName = Object.fromEntries(framework.approaches.map((a) => [a.id, a.name]));
  const subName = Object.fromEntries(framework.competencies.flatMap((c) => c.subs.map((s) => [s.id, `${c.name} · ${s.name}`])));
  const dimName = Object.fromEntries(framework.dimensions.map((d) => [d.id, d.name]));
  return json({
    settings,
    fromEmail: env.FROM_EMAIL,
    approach: bank.approach.map((it) => ({ id: it.id, text: it.text, edited: it.edited, where: `${approachName[it.approach]} · used in Parts 1 and 2 (also ${it.heatedId})` })),
    nav: bank.nav.map((it) => ({ id: it.id, text: it.text, edited: it.edited, where: subName[it.sub] })),
    scenarios: bank.scenarios.map((q) => ({ id: q.id, title: content.scenario[q.id].title, text: q.text, edited: q.edited, where: dimName[q.dimension], options: q.options.map((o) => ({ text: o.text, score: o.score })) })),
  });
}

async function adminSettings(request, env) {
  const body = await readBody(request);
  const participantPassword = String((body && body.participantPassword) || '').trim();
  const adminEmail = String((body && body.adminEmail) || '').trim();
  if (participantPassword.length < 4 || participantPassword.length > 64) return fail(400, 'bad_password', 'Use a participant password of 4 to 64 characters.');
  if (!EMAIL_RE.test(adminEmail)) return fail(400, 'bad_email', 'Please enter a valid administrator email address.');
  await env.STORE.put(SETTINGS_KEY, JSON.stringify({ participantPassword, adminEmail }));
  return json({ ok: true });
}

/** Saves or restores the wording of a statement, or of a scenario and its four responses. Points never change. */
async function adminStatement(request, env, url) {
  const { overrides } = await getBank(env);
  const set = (key, text, base) => { if (text === base) delete overrides[key]; else overrides[key] = text; };
  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id');
    delete overrides[id];
    for (let i = 0; i < 4; i++) delete overrides[`${id}#${i}`];
  } else {
    const body = await readBody(request);
    const id = body && body.id;
    const text = clean(body && body.text);
    const scenario = BASE_S.find((q) => q.id === id);
    const statement = BASE_A.find((it) => it.id === id) || BASE_N.find((it) => it.id === id);
    if (scenario) {
      const options = Array.isArray(body.options) ? body.options.map(clean) : [];
      if (!text || text.length > 700) return fail(400, 'bad_text', 'Write the scenario, and keep it under 700 characters.');
      if (options.length !== 4 || options.some((o) => !o || o.length > 300)) return fail(400, 'bad_text', 'Write all four responses, and keep each under 300 characters.');
      set(id, text, scenario.text);
      options.forEach((o, i) => set(`${id}#${i}`, o, scenario.options[i].text));
    } else if (statement) {
      if (!text || text.length > 300) return fail(400, 'bad_text', 'Write the statement, and keep it under 300 characters.');
      set(id, text, statement.text);
    } else {
      return fail(400, 'bad_id', 'That item does not exist.');
    }
  }
  await env.STORE.put(OVERRIDES_KEY, JSON.stringify(overrides));
  return json({ ok: true });
}

/** A fixed set of sample answers that shows every part of the report. */
function sampleAnswers() {
  const ap = { CA01: [[2, 2, 2], [3, 4, 4]], CA02: [[2, 3, 2], [2, 2, 3]], CA03: [[3, 3, 4], [1, 2, 2]], CA04: [[2, 2, 1], [2, 1, 2]], CA05: [[4, 3, 4], [3, 3, 3]] };
  const level = { AW: 3, ER: 2, CD: 3, SD: 2, RS: 3 };
  const tweak = [[0, 1, 0, 1], [-1, 0, -1, 0], [1, 1, 0, 1]];
  const answers = { approach: {}, nav: {}, sj: {} };
  for (const [id, [E, H]] of Object.entries(ap)) answers.approach[id] = { E, H };
  framework.competencies.forEach((c) => c.subs.forEach((s, i) => { answers.nav[s.id] = tweak[i % 3].map((t) => Math.max(0, Math.min(4, level[c.id] + t))); }));
  BASE_S.forEach((q, i) => { const want = i % 4 === 0 ? 50 : i === 5 ? 25 : 100; answers.sj[q.id] = q.options.findIndex((o) => o.score === want); });
  return answers;
}

/** The sample report as HTML, for viewing on the admin page. */
async function adminSample(env) {
  const answers = sampleAnswers();
  const { scenarios } = await getBank(env);
  const { screen } = buildReport({ name: 'Sample Participant', date: reportDate(env) }, score(answers), answers.sj, scenarios, { sample: true });
  return json({ html: screen });
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const answers = sampleAnswers();
  const result = score(answers);
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { scenarios } = await getBank(env);
  const { print } = buildReport(participant, result, answers.sj, scenarios, { sample: true });
  const delivery = await deliver(env, { to: settings.adminEmail, name: participant.name, result, printHtml: print, subject: `Test: ${NAME} sample report` });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handlePcni(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/pcni/, '');
  const m = request.method;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  if (path === '/start' && m === 'POST') return start(request, env, ip);
  if (path === '/questions' && m === 'GET') return questions(request, env);
  if (path === '/submit' && m === 'POST') return submit(request, env);
  if (path === '/admin/login' && m === 'POST') return adminLogin(request, env, ip);

  if (path.startsWith('/admin/')) {
    if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), 'admin'))) return fail(401, 'signed_out', 'Please sign in again.');
    if (path === '/admin/state' && m === 'GET') return adminState(env);
    if (path === '/admin/settings' && m === 'PUT') return adminSettings(request, env);
    if (path === '/admin/statement' && (m === 'PUT' || m === 'DELETE')) return adminStatement(request, env, url);
    if (path === '/admin/sample' && m === 'GET') return adminSample(env);
    if (path === '/admin/test-email' && m === 'POST') return adminTestEmail(env);
  }
  return fail(404, 'not_found', 'No such endpoint.');
}


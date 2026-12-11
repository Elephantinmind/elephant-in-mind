// Critical Thinking and Problem Solving Index (CTPSI) API.
// Statements, scenarios and scenario responses reach the browser under opaque keys, so the browser
// never learns which competency an item belongs to or which response fits best. Scoring happens here.
import framework from './data/framework.json' with { type: 'json' };
import bankFile from './data/questions.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { score, display, band } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { CTPSI_REPORT_CSS } from '../generated/ctpsi_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';
import { json } from '../disc/api.js';

const SETTINGS_KEY = 'ctpsi:settings';
const OVERRIDES_KEY = 'ctpsi:overrides';
const ROLE = 'ctpsi-participant';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME = framework.assessmentName;
const SHORT = framework.shortName;
const { statements: BASE_ST, scenarios: BASE_S } = bankFile;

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

/**
 * The bank with any wording edits applied. Edits are stored by item ID: a scenario's question is "<scenario ID>?"
 * and a scenario response is "<scenario ID>#<position>".
 */
async function getBank(env) {
  const overrides = (await env.STORE.get(OVERRIDES_KEY, 'json')) || {};
  const statements = BASE_ST.map((it) => ({ ...it, text: overrides[it.id] || it.text, edited: Boolean(overrides[it.id]) }));
  const scenarios = BASE_S.map((q) => {
    const options = q.options.map((o, i) => ({ ...o, text: overrides[`${q.id}#${i}`] || o.text }));
    return {
      ...q, text: overrides[q.id] || q.text, question: overrides[`${q.id}?`] || q.question, options,
      edited: Boolean(overrides[q.id]) || Boolean(overrides[`${q.id}?`]) || q.options.some((o, i) => overrides[`${q.id}#${i}`]),
    };
  });
  return { statements, scenarios, overrides };
}

/** Opaque, stable keys. They say nothing about what an item measures or which response fits best. */
const itemKey = async (secret, id) => 's' + hex((await hmacBytes(secret, 'ctpsi:item:' + id)).slice(0, 8));
const optionKey = async (secret, id, i) => 'o' + hex((await hmacBytes(secret, `ctpsi:option:${id}:${i}`)).slice(0, 6));

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

function buildReport(participant, result, opts = {}) {
  const screen = renderReport(framework, content, participant, result, { ...opts, logo: '/assets/logo.png' });
  const print = htmlPage(`${NAME} Report`, REPORT_CSS + CTPSI_REPORT_CSS, renderReport(framework, content, participant, result, { ...opts, logo: LOGO_DATA_URI }));
  return { screen, print };
}

function emailBodies(name, result) {
  const lines = framework.domains.map((d) => {
    const f = result.dom[d.id], r = result.reported[d.id];
    return `${d.name}: ${f ? `${display(f)} (${band(f)})` : 'not scored'} · reported behavior ${r ? display(r) : 'not scored'}`;
  });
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
    console.error(`CTPSI report delivery failed at ${stage}`, err && err.code, err && err.message);
    return { emailed: false, stage, code: (err && err.code) || 'E_UNKNOWN', note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err) };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This assessment is not open yet.');
  if (await tooManyFailures(env.STORE, 'ctpsi-start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'ctpsi-start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: ROLE }, 12 * 3600) });
}

async function questions(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const bank = await getBank(env);
  const secret = env.ADMIN_PASSWORD;
  const byKey = (a, b) => a.key.localeCompare(b.key); // order by opaque key, so position reveals nothing either
  const items = [
    (await Promise.all(bank.statements.map(async (it) => ({ key: await itemKey(secret, it.id), text: it.text })))).sort(byKey),
    (await Promise.all(bank.scenarios.map(async (q) => ({
      key: await itemKey(secret, q.id), text: q.text, question: q.question,
      options: (await Promise.all(q.options.map(async (o, i) => ({ key: await optionKey(secret, q.id, i), text: o.text })))).sort(byKey),
    })))).sort(byKey),
  ];
  return json({
    assessmentName: NAME, responses: framework.responses,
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
  const answers = { stmt: {}, sj: {} };
  for (const it of BASE_ST) {
    const a = given[await itemKey(secret, it.id)];
    if (!(a === 'NA' || (Number.isInteger(a) && a >= 0 && a <= 4))) complete = false;
    flat.push(a);
    answers.stmt[it.comp] = a === 'NA' ? null : a;
  }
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
  const { screen, print } = buildReport(participant, result);

  // Guard against a double send if the same submission arrives twice within ten minutes.
  const sentKey = `ctpsi:sent:${hex(await hmacBytes(secret, JSON.stringify([name, email.toLowerCase(), flat])))}`;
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
  const domName = Object.fromEntries(framework.domains.map((d) => [d.id, d.name]));
  const where = Object.fromEntries(framework.competencies.map((c) => [c.id, `${domName[c.domain]} · ${c.name}`]));
  return json({
    settings,
    fromEmail: env.FROM_EMAIL,
    statements: bank.statements.map((it) => ({ id: it.id, text: it.text, edited: it.edited, where: where[it.comp] })),
    scenarios: bank.scenarios.map((q) => ({
      id: q.id, title: q.title, text: q.text, question: q.question, edited: q.edited, where: where[q.comp],
      options: q.options.map((o) => ({ text: o.text, best: o.score === 100 })),
    })),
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

/** Saves or restores the wording of a statement, or of a scenario, its question and its four responses. The key never changes. */
async function adminStatement(request, env, url) {
  const { overrides } = await getBank(env);
  const set = (key, text, base) => { if (text === base) delete overrides[key]; else overrides[key] = text; };
  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id');
    delete overrides[id];
    delete overrides[`${id}?`];
    for (let i = 0; i < 4; i++) delete overrides[`${id}#${i}`];
  } else {
    const body = await readBody(request);
    const id = body && body.id;
    const text = clean(body && body.text);
    const scenario = BASE_S.find((q) => q.id === id);
    const statement = BASE_ST.find((it) => it.id === id);
    if (scenario) {
      const question = clean(body.question);
      const options = Array.isArray(body.options) ? body.options.map(clean) : [];
      if (!text || text.length > 700) return fail(400, 'bad_text', 'Write the scenario, and keep it under 700 characters.');
      if (!question || question.length > 200) return fail(400, 'bad_text', 'Write the question, and keep it under 200 characters.');
      if (options.length !== 4 || options.some((o) => !o || o.length > 300)) return fail(400, 'bad_text', 'Write all four responses, and keep each under 300 characters.');
      set(id, text, scenario.text);
      set(`${id}?`, question, scenario.question);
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

/** A fixed set of sample answers: main scores of 83.3, 91.7 and 41.7, with one reported-behavior gap. */
function sampleAnswers() {
  const best = { CT01: 4, CT02: 3, CT03: 3, PS01: 4, PS02: 4, PS03: 3, AI01: 2, AI02: 1, AI03: 2 };
  const rating = { CT01: 4, CT02: 3, CT03: 3, PS01: 4, PS02: 4, PS03: 3, AI01: 4, AI02: 3, AI03: 3 };
  const answers = { stmt: { ...rating }, sj: {} };
  const seen = {};
  for (const q of BASE_S) {
    const n = (seen[q.comp] = (seen[q.comp] || 0) + 1);
    answers.sj[q.id] = q.options.findIndex((o) => (n <= best[q.comp] ? o.score === 100 : o.score !== 100));
  }
  return answers;
}

/** The sample report as HTML, for viewing on the admin page. */
async function adminSample(env) {
  const { screen } = buildReport({ name: 'Sample Participant', date: reportDate(env) }, score(sampleAnswers()), { sample: true });
  return json({ html: screen });
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const result = score(sampleAnswers());
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { print } = buildReport(participant, result, { sample: true });
  const delivery = await deliver(env, { to: settings.adminEmail, name: participant.name, result, printHtml: print, subject: `Test: ${NAME} sample report` });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handleCtpsi(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/ctpsi/, '');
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

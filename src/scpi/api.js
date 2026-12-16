// Self-Care Prioritization Inventory (SCPI) API.
// Statements reach the browser under opaque keys, so the browser never learns which dimension
// a statement belongs to. Scoring happens here.
import framework from './data/framework.json' with { type: 'json' };
import bankFile from './data/questions.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { score, display, band } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { SCPI_REPORT_CSS } from '../generated/scpi_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';
import { json } from '../disc/api.js';

const SETTINGS_KEY = 'scpi:settings';
const OVERRIDES_KEY = 'scpi:overrides';
const ROLE = 'scpi-participant';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME = framework.assessmentName;
const SHORT = framework.shortName;
const { statements: BASE_ST, activity: BASE_ACT } = bankFile;
const LIMITS = framework.limits;
const CAT = Object.fromEntries(framework.categories.map((c) => [c.id, c]));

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

/** The statements and activity questions with any wording edits applied. Edits are stored by ID. */
async function getBank(env) {
  const overrides = (await env.STORE.get(OVERRIDES_KEY, 'json')) || {};
  const apply = (it) => ({ ...it, text: overrides[it.id] || it.text, edited: Boolean(overrides[it.id]) });
  return { statements: BASE_ST.map(apply), activity: BASE_ACT.map(apply), overrides };
}

/** Opaque, stable keys. They say nothing about what a statement measures. */
const itemKey = async (secret, id) => 's' + hex((await hmacBytes(secret, 'scpi:item:' + id)).slice(0, 8));
/** Keys for the activity questions. Their order is fixed and their meaning is plain, so the key only has to be stable. */
const actKey = async (secret, id) => 'a' + hex((await hmacBytes(secret, 'scpi:activity:' + id)).slice(0, 8));

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

function buildReport(participant, result, act, opts = {}) {
  const screen = renderReport(framework, content, participant, result, act, { ...opts, logo: '/assets/logo.png' });
  const print = htmlPage(`${NAME} Report`, REPORT_CSS + SCPI_REPORT_CSS, renderReport(framework, content, participant, result, act, { ...opts, logo: LOGO_DATA_URI }));
  return { screen, print };
}

function emailBodies(name, result) {
  const lines = [`Overall score: ${result.overall ? `${display(result.overall)} (${band(result.overall, 'full')})` : 'not scored'}`]
    .concat(framework.dimensions.map((d) => {
      const f = result.dim[d.id];
      return `${d.name}: ${f ? `${display(f)} (${band(f, 'short')})` : 'not scored'}`;
    }));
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
    console.error(`SCPI report delivery failed at ${stage}`, err && err.code, err && err.message);
    return { emailed: false, stage, code: (err && err.code) || 'E_UNKNOWN', note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err) };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This assessment is not open yet.');
  if (await tooManyFailures(env.STORE, 'scpi-start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'scpi-start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: ROLE }, 12 * 3600) });
}

async function questions(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const bank = await getBank(env);
  const secret = env.ADMIN_PASSWORD;
  const byKey = (a, b) => a.key.localeCompare(b.key); // order by opaque key, so position reveals nothing either
  const statements = (await Promise.all(bank.statements.map(async (it) => ({ key: await itemKey(secret, it.id), text: it.text })))).sort(byKey);
  // The activity questions keep the framework's order: short, medium, long.
  const activity = await Promise.all(bank.activity.map(async (it) => ({
    key: await actKey(secret, it.id), text: it.text, type: it.type, group: CAT[it.cat].name, range: CAT[it.cat].range, max: it.type === 'count' ? LIMITS.count : LIMITS.days,
  })));
  const items = { scale: statements, number: activity };
  return json({
    assessmentName: NAME, responses: framework.responses, intro: framework.intro,
    parts: framework.parts.map((p) => ({ n: p.n, title: p.title, kind: p.kind, instruction: p.instruction, perPage: p.perPage, items: items[p.kind] })),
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
  const answers = {};
  for (const it of BASE_ST) {
    const a = given[await itemKey(secret, it.id)];
    if (!(a === 'NA' || (Number.isInteger(a) && a >= 0 && a <= 4))) complete = false;
    flat.push(a);
    answers[it.id] = a === 'NA' ? null : a;
  }
  if (!complete) return fail(400, 'incomplete', 'Every statement needs one answer.');
  const act = { counts: {}, days: {} };
  for (const it of BASE_ACT) {
    const a = given[await actKey(secret, it.id)];
    const max = it.type === 'count' ? LIMITS.count : LIMITS.days;
    if (!(Number.isInteger(a) && a >= 0 && a <= max)) {
      return fail(400, 'incomplete', it.type === 'count' ? `Every activity question needs a whole number from 0 to ${max}.` : 'Every "how many days" question needs a number from 0 to 7.');
    }
    flat.push(a);
    act[it.type === 'count' ? 'counts' : 'days'][it.id] = a;
  }

  const result = score(answers);
  const participant = { name, date: reportDate(env) };
  const { screen, print } = buildReport(participant, result, act);

  // Guard against a double send if the same submission arrives twice within ten minutes.
  const sentKey = `scpi:sent:${hex(await hmacBytes(secret, JSON.stringify([name, email.toLowerCase(), flat])))}`;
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
  const dimName = Object.fromEntries(framework.dimensions.map((d) => [d.id, d.name]));
  return json({
    settings,
    fromEmail: env.FROM_EMAIL,
    statements: bank.statements.map((it) => ({ id: it.id, text: it.text, edited: it.edited, where: dimName[it.dim] })),
    activity: bank.activity.map((it) => ({ id: it.id, text: it.text, edited: it.edited, where: `${CAT[it.cat].name} activities, ${CAT[it.cat].range} · ${it.type === 'count' ? 'a number of activities' : 'a number of days, 0 to 7'}` })),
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

/** Saves or restores the wording of a statement or an activity question. The key never changes. */
async function adminStatement(request, env, url) {
  const { overrides } = await getBank(env);
  if (request.method === 'DELETE') {
    delete overrides[url.searchParams.get('id')];
  } else {
    const body = await readBody(request);
    const id = body && body.id;
    const text = clean(body && body.text);
    const item = BASE_ST.find((it) => it.id === id) || BASE_ACT.find((it) => it.id === id);
    if (!item) return fail(400, 'bad_id', 'That question does not exist.');
    if (!text || text.length > 300) return fail(400, 'bad_text', 'Write the wording, and keep it under 300 characters.');
    if (text === item.text) delete overrides[id]; else overrides[id] = text;
  }
  await env.STORE.put(OVERRIDES_KEY, JSON.stringify(overrides));
  return json({ ok: true });
}

/**
 * A fixed set of sample answers. Dimension scores of 91.0, 79.8, 39.3, 55.0 and 64.0 (the nearest a participant can
 * get to the framework's example of 90, 80, 40, 55 and 65), an overall score of 65.8, the "Aware, not yet prepared"
 * pattern, and the framework's example of 20 short, 6 medium and 4 long activities.
 */
function sampleAnswers() {
  const totals = { SC01: 40, SC02: 35, SC03: 17, SC04: 24, SC05: 28 }; // of 44
  const answers = {};
  for (const d of framework.dimensions) {
    const items = BASE_ST.filter((it) => it.dim === d.id);
    const base = Math.floor(totals[d.id] / items.length), extra = totals[d.id] - base * items.length;
    items.forEach((it, i) => { answers[it.id] = base + (i < extra ? 1 : 0); });
  }
  const act = {
    counts: { SH01: 20, ME01: 6, LO01: 4 },
    days: { SH02: 6, SH03: 4, SH04: 7, SH05: 3, ME02: 3, ME03: 2, ME04: 1, ME05: 4, LO02: 1, LO03: 2, LO04: 0, LO05: 1 },
  };
  return { answers, act };
}

/** The sample report as HTML, for viewing on the admin page. */
async function adminSample(env) {
  const { answers, act } = sampleAnswers();
  const { screen } = buildReport({ name: 'Sample Participant', date: reportDate(env) }, score(answers), act, { sample: true });
  return json({ html: screen });
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const { answers, act } = sampleAnswers();
  const result = score(answers);
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { print } = buildReport(participant, result, act, { sample: true });
  const delivery = await deliver(env, { to: settings.adminEmail, name: participant.name, result, printHtml: print, subject: `Test: ${NAME} sample report` });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handleScpi(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/scpi/, '');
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

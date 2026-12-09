// Emotional Intelligence Development Inventory (EIDI) API.
// Statements reach the browser under opaque keys, so the browser never learns which
// subcompetency a statement belongs to. Scoring happens here, on the server.
import framework from './data/framework.json' with { type: 'json' };
import bankFile from './data/questions.json' with { type: 'json' };
import content from './data/report_content.json' with { type: 'json' };
import { SUBS, score, display, band } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { EIDI_REPORT_CSS } from '../generated/eidi_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';
import { json } from '../disc/api.js';

const SETTINGS_KEY = 'eidi:settings';
const OVERRIDES_KEY = 'eidi:overrides';
const ROLE = 'eidi-participant';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BASE = bankFile.items;
const NAME = framework.assessmentName;

const fail = (status, error, message) => json({ error, message }, status);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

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

async function getBank(env) {
  const overrides = (await env.STORE.get(OVERRIDES_KEY, 'json')) || {};
  const items = BASE.map((it) => (overrides[it.id] ? { ...it, text: overrides[it.id], edited: true } : { ...it, edited: false }));
  return { items, overrides };
}

/** Opaque, stable key for one statement. It says nothing about the subcompetency. */
const keyFor = async (secret, id) => 's' + hex((await hmacBytes(secret, 'eidi:item:' + id)).slice(0, 8));

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

function buildReport(participant, result, opts = {}) {
  const screen = renderReport(framework, content, participant, result, { ...opts, logo: '/assets/logo.png' });
  const print = htmlPage(`${NAME} Report`, REPORT_CSS + EIDI_REPORT_CSS, renderReport(framework, content, participant, result, { ...opts, logo: LOGO_DATA_URI }));
  return { screen, print };
}

const line = (name, f) => `${name}: ${f ? `${display(f)} (${band(f).name})` : 'not enough answers'}`;
function emailBodies(name, result) {
  const lines = [line('Overall', result.overall), ...framework.competencies.map((c) => line(c.name, result.comp[c.id]))];
  const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `Hello ${name},\n\nYour ${NAME} report is attached as a PDF.\n\n${lines.join('\n')}\n\nKeep this email for your records. If you have questions about your results, reply to this message.\n\nElephant in Mind`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#141414">
<p>Hello ${safe(name)},</p><p>Your ${safe(NAME)} report is attached as a PDF.</p>
<p style="border-left:4px solid #0f6b3c;padding-left:12px">${lines.map(safe).join('<br>')}</p>
<p>Keep this email for your records. If you have questions about your results, reply to this message.</p>
<p style="color:#5a625d">Elephant in Mind</p></div>`;
  return { text, html };
}

const fileName = (name) => `EIDI Report - ${name.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Participant'}.pdf`;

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
    console.error(`EIDI report delivery failed at ${stage}`, err && err.code, err && err.message);
    return { emailed: false, stage, code: (err && err.code) || 'E_UNKNOWN', note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err) };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This assessment is not open yet.');
  if (await tooManyFailures(env.STORE, 'eidi-start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'eidi-start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: ROLE }, 12 * 3600) });
}

async function questions(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const { items } = await getBank(env);
  const out = await Promise.all(items.map(async (it) => ({ key: await keyFor(env.ADMIN_PASSWORD, it.id), text: it.text })));
  out.sort((a, b) => a.key.localeCompare(b.key)); // order by opaque key, so position reveals nothing either
  return json({ assessmentName: NAME, responses: framework.responses, items: out });
}

async function submit(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const body = await readBody(request);
  const name = String((body && body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const email = String((body && body.email) || '').trim().slice(0, 254);
  const answers = (body && body.answers) || {};
  if (!name) return fail(400, 'bad_name', 'Please enter your name.');
  if (!EMAIL_RE.test(email)) return fail(400, 'bad_email', 'Please enter a valid email address.');

  const bySub = Object.fromEntries(SUBS.map((s) => [s.id, []]));
  const flat = [];
  for (const it of BASE) {
    const a = answers[await keyFor(env.ADMIN_PASSWORD, it.id)];
    const ok = a === 'NA' || (Number.isInteger(a) && a >= 0 && a <= 4);
    if (!ok) return fail(400, 'incomplete', 'Every statement needs one answer.');
    bySub[it.sub].push(a === 'NA' ? null : a);
    flat.push(a);
  }
  const result = score(bySub);
  const participant = { name, date: reportDate(env) };
  const { screen, print } = buildReport(participant, result);

  // Guard against a double send if the same submission arrives twice within ten minutes.
  const sentKey = `eidi:sent:${hex(await hmacBytes(env.ADMIN_PASSWORD, JSON.stringify([name, email.toLowerCase(), flat])))}`;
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
  const [settings, { items }] = await Promise.all([getSettings(env), getBank(env)]);
  const where = Object.fromEntries(framework.competencies.flatMap((c) => c.subs.map((s) => [s.id, `${c.name} · ${s.name}`])));
  return json({
    settings,
    fromEmail: env.FROM_EMAIL,
    items: items.map(({ id, sub, text, edited }) => ({ id, text, edited, where: where[sub] })),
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

async function adminStatement(request, env, url) {
  const { overrides } = await getBank(env);
  if (request.method === 'DELETE') {
    delete overrides[url.searchParams.get('id')];
  } else {
    const body = await readBody(request);
    const item = BASE.find((it) => it.id === (body && body.id));
    const text = String((body && body.text) || '').replace(/\s+/g, ' ').trim();
    if (!item) return fail(400, 'bad_id', 'That statement does not exist.');
    if (!text || text.length > 300) return fail(400, 'bad_text', 'Write the statement, and keep it under 300 characters.');
    overrides[item.id] = text;
  }
  await env.STORE.put(OVERRIDES_KEY, JSON.stringify(overrides));
  return json({ ok: true });
}

/** A fixed set of sample answers that shows every part of the report. */
function sampleResult() {
  const level = { IN: 3, RG: 2, MO: 3, AT: 2, CN: 3 };
  const tweak = [[0, 1, 0, 1, 0], [-1, 0, -1, 0, 0], [1, 1, 0, 1, 1], [0, -1, 0, 0, -1]];
  const bySub = {};
  SUBS.forEach((s, i) => { bySub[s.id] = tweak[i % 4].map((t) => Math.max(0, Math.min(4, level[s.competency] + t))); });
  return score(bySub);
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const result = sampleResult();
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { print } = buildReport(participant, result, { sample: true });
  const delivery = await deliver(env, { to: settings.adminEmail, name: participant.name, result, printHtml: print, subject: `Test: ${NAME} sample report` });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handleEidi(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/eidi/, '');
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
    if (path === '/admin/test-email' && m === 'POST') return adminTestEmail(env);
  }
  return fail(404, 'not_found', 'No such endpoint.');
}

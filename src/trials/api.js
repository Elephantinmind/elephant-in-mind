// The 7 Trials of Leadership API.
// A participant types in the main scores from their seven reports. Nothing they type is stored.
// The scoring rules, signatures and report wording never reach the browser; scoring happens here.
import fw from './data/framework.json' with { type: 'json' };
import { validate, warnings, discResult, profile, one } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { TRIALS_REPORT_CSS } from '../generated/trials_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';
import { json } from '../disc/api.js';

const SETTINGS_KEY = 'trials:settings';
const ROLE = 'trials-participant';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME = fw.name;
const ARCH = Object.fromEntries(fw.archetypes.map((a) => [a.id, a]));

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

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

function buildReport(participant, result, opts = {}) {
  const screen = renderReport(participant, result, { ...opts, logo: '/assets/logo.png' });
  const print = htmlPage(`${NAME} Report`, REPORT_CSS + TRIALS_REPORT_CSS, renderReport(participant, result, { ...opts, logo: LOGO_DATA_URI }));
  return { screen, print };
}

function emailBodies(name, p) {
  const lines = [`Hero Archetype: The ${ARCH[p.primary].name}, ${ARCH[p.primary].title}`, `Secondary Archetype: The ${ARCH[p.secondary].name}, ${ARCH[p.secondary].title}`]
    .concat(p.attrs.map((a) => `${a.name}: ${a.value === null ? 'not scored' : one(a.value)}`));
  const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `Hello ${name},\n\nYour ${NAME} report is attached as a PDF.\n\n${lines.join('\n')}\n\nKeep this email for your records. If you have questions about your results, reply to this message.\n\nElephant in Mind`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#141414">
<p>Hello ${safe(name)},</p><p>Your ${safe(NAME)} report is attached as a PDF.</p>
<p style="border-left:4px solid #0f6b3c;padding-left:12px">${lines.map(safe).join('<br>')}</p>
<p>Keep this email for your records. If you have questions about your results, reply to this message.</p>
<p style="color:#5a625d">Elephant in Mind</p></div>`;
  return { text, html };
}

const fileName = (name) => `${fw.shortName} Report - ${name.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Participant'}.pdf`;

/** Makes the PDF and emails it. Returns { emailed, note }. Never throws. */
async function deliver(env, { to, bcc, replyTo, name, result, printHtml, subject }) {
  let stage = 'pdf';
  try {
    const pdf = await renderPdf(env, printHtml, `${NAME} · Elephant in Mind`);
    stage = 'email';
    const message = { to, replyTo, subject, ...emailBodies(name, result), attachments: [pdfAttachment(pdf, fileName(name))] };
    if (bcc && bcc.toLowerCase() !== to.toLowerCase()) message.bcc = bcc;
    const sent = await sendMail(env, message);
    return { emailed: true, messageId: sent && sent.messageId };
  } catch (err) {
    console.error(`7 Trials report delivery failed at ${stage}`, err && err.code, err && err.message);
    return { emailed: false, stage, code: (err && err.code) || 'E_UNKNOWN', note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err) };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This is not open yet.');
  if (await tooManyFailures(env.STORE, 'trials-start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'trials-start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: ROLE }, 12 * 3600) });
}

/** The entry screens: which scores to type and where to find them. No scoring rules. */
async function fields(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  return json({ name: NAME, form: fw.form });
}

/** Checks the entries and returns what the confirmation screen shows. */
async function check(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const body = await readBody(request);
  const { errors, values } = validate(body && body.entries);
  if (Object.keys(errors).length) return json({ ok: false, errors });
  const d = discResult(values);
  const p = profile(values);
  return json({
    ok: true, warnings: warnings(values), enough: !p.none,
    disc: { foundational: `${d.foundational.style}, ${d.foundational.band} strength`, environmental: `${d.environmental.style}, ${d.environmental.band} strength`, differential: d.differential.value },
  });
}

const NOT_ENOUGH = 'Too many scores are marked Not scored to work out a profile. Please check your seven reports and enter the scores they show.';

async function submit(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), ROLE))) return fail(401, 'signed_out', 'Please sign in again.');
  const body = await readBody(request);
  const name = clean(body && body.name).slice(0, 100);
  const email = String((body && body.email) || '').trim().slice(0, 254);
  if (!name) return fail(400, 'bad_name', 'Please enter your name.');
  if (!EMAIL_RE.test(email)) return fail(400, 'bad_email', 'Please enter a valid email address.');
  const { errors, values } = validate(body && body.entries);
  if (Object.keys(errors).length) return json({ error: 'bad_entries', message: 'Some entries need correcting.', errors }, 400);
  const result = profile(values);
  if (result.none) return fail(400, 'not_enough', NOT_ENOUGH);

  const participant = { name, date: reportDate(env) };
  const { screen, print } = buildReport(participant, result);
  // Guard against a double send if the same submission arrives twice within ten minutes.
  const secret = env.ADMIN_PASSWORD;
  const sentKey = `trials:sent:${hex(await hmacBytes(secret, JSON.stringify([name, email.toLowerCase(), values])))}`;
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
  return json({ settings: await getSettings(env), fromEmail: env.FROM_EMAIL });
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

/** The sample entries are the scores printed on the seven assessments' own sample reports. */
const sampleProfile = () => profile(validate(fw.sample).values);

async function adminSample(env) {
  const { screen } = buildReport({ name: 'Sample Participant', date: reportDate(env) }, sampleProfile(), { sample: true });
  return json({ html: screen });
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const result = sampleProfile();
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { print } = buildReport(participant, result, { sample: true });
  const delivery = await deliver(env, { to: settings.adminEmail, name: participant.name, result, printHtml: print, subject: `Test: ${NAME} sample report` });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handleTrials(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/trials/, '');
  const m = request.method;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  if (path === '/start' && m === 'POST') return start(request, env, ip);
  if (path === '/fields' && m === 'GET') return fields(request, env);
  if (path === '/check' && m === 'POST') return check(request, env);
  if (path === '/submit' && m === 'POST') return submit(request, env);
  if (path === '/admin/login' && m === 'POST') return adminLogin(request, env, ip);

  if (path.startsWith('/admin/')) {
    if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), 'admin'))) return fail(401, 'signed_out', 'Please sign in again.');
    if (path === '/admin/state' && m === 'GET') return adminState(env);
    if (path === '/admin/settings' && m === 'PUT') return adminSettings(request, env);
    if (path === '/admin/sample' && m === 'GET') return adminSample(env);
    if (path === '/admin/test-email' && m === 'POST') return adminTestEmail(env);
  }
  return fail(404, 'not_found', 'No such endpoint.');
}

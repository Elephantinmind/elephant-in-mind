// DISC assessment API. Everything that knows which option belongs to which style lives here,
// on the server; the participant's browser only ever sees opaque option numbers.
import content from './data/report_content.json' with { type: 'json' };
import bankFile from './data/question_bank.json' with { type: 'json' };
import { LETTERS, tally, scoreAssessment } from './scoring.mjs';
import { renderReport, htmlPage } from './render.mjs';
import { REPORT_CSS, LOGO_DATA_URI } from '../generated/report_assets.js';
import { signToken, readToken, bearer, hmacBytes, safeEqual, tooManyFailures, noteFailure } from '../lib/auth.js';
import { renderPdf } from '../lib/pdf.js';
import { sendMail, pdfAttachment, explain } from '../lib/mail.js';

const SETTINGS_KEY = 'disc:settings';
const OVERRIDES_KEY = 'disc:overrides';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BASE = [...bankFile.items].sort((a, b) => a.id.localeCompare(b.id));
const SAMPLE = [{ D: 19, I: 14, S: 3, C: 4 }, { D: 14, I: 8, S: 5, C: 13 }];

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
const fail = (status, error, message) => json({ error, message }, status);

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
  const items = BASE.map((it) => {
    const o = overrides[it.id];
    if (!o) return { ...it, edited: false };
    return { ...it, edited: true, stem: o.stem, options: it.options.map((op) => ({ ...op, text: o.options[op.letter] })) };
  });
  return { items, overrides };
}

/** Secret, stable order of the four styles for one question: option number k means style perm[k]. */
async function permFor(secret, id) {
  const bytes = await hmacBytes(secret, 'opt:' + id);
  const arr = [...LETTERS];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const reportDate = (env) =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: env.REPORT_TIMEZONE || 'America/New_York' });

const styleLabel = (r) =>
  `${r.style} (${r.style === 'Level' ? content.level.title : content.styles[r.style].title}${r.band ? `, ${r.band} strength` : ''})`;

function buildReport(participant, result, opts = {}) {
  const screen = renderReport({ ...content, brand: { logo: '/assets/logo.png' } }, participant, result, opts);
  const print = htmlPage(
    `${content.assessmentName} Report`,
    REPORT_CSS,
    renderReport({ ...content, brand: { logo: LOGO_DATA_URI } }, participant, result, opts)
  );
  return { screen, print };
}

function emailBodies(name, result) {
  const lines = [
    `Foundational style: ${styleLabel(result.foundational)}`,
    `Environmental style: ${styleLabel(result.environmental)}`,
    `Differential: ${result.differential.value} (${result.differential.band})`,
  ];
  const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `Hello ${name},\n\nYour ${content.assessmentName} report is attached as a PDF.\n\n${lines.join('\n')}\n\nKeep this email for your records. If you have questions about your results, reply to this message.\n\nElephant in Mind`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#141414">
<p>Hello ${safe(name)},</p><p>Your ${safe(content.assessmentName)} report is attached as a PDF.</p>
<p style="border-left:4px solid #0f6b3c;padding-left:12px">${lines.map(safe).join('<br>')}</p>
<p>Keep this email for your records. If you have questions about your results, reply to this message.</p>
<p style="color:#5a625d">Elephant in Mind</p></div>`;
  return { text, html };
}

const fileName = (name) => `DISC Report - ${name.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Participant'}.pdf`;

/** Makes the PDF and emails it. Returns { emailed, note }. Never throws. */
async function deliver(env, { to, bcc, replyTo, name, result, printHtml, subject }) {
  let stage = 'pdf';
  try {
    const pdf = await renderPdf(env, printHtml, `${content.assessmentName} Report`);
    stage = 'email';
    const message = { to, replyTo, subject, ...emailBodies(name, result), attachments: [pdfAttachment(pdf, fileName(name))] };
    if (bcc && bcc.toLowerCase() !== to.toLowerCase()) message.bcc = bcc;
    const sent = await sendMail(env, message);
    return { emailed: true, messageId: sent && sent.messageId };
  } catch (err) {
    console.error(`report delivery failed at ${stage}`, err && err.code, err && err.message);
    return {
      emailed: false,
      stage,
      code: (err && err.code) || 'E_UNKNOWN',
      note: stage === 'pdf' ? 'The PDF could not be created.' : explain(err),
    };
  }
}

// ---------- participant endpoints ----------
async function start(request, env, ip) {
  const body = await readBody(request);
  const settings = await getSettings(env);
  if (!settings.participantPassword) return fail(503, 'not_open', 'This assessment is not open yet.');
  if (await tooManyFailures(env.STORE, 'start', ip, 20)) return fail(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.');
  const given = String((body && body.password) || '').trim().toLowerCase();
  if (!given || !(await safeEqual(given, settings.participantPassword.trim().toLowerCase()))) {
    await noteFailure(env.STORE, 'start', ip, 600);
    return fail(401, 'wrong_password', 'That password is not right.');
  }
  return json({ token: await signToken(env.ADMIN_PASSWORD, { role: 'participant' }, 12 * 3600) });
}

async function questions(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), 'participant'))) return fail(401, 'signed_out', 'Please sign in again.');
  const { items } = await getBank(env);
  const out = await Promise.all(
    items.map(async (it) => {
      const perm = await permFor(env.ADMIN_PASSWORD, it.id);
      return { id: it.id, frame: it.frame, stem: it.stem, options: perm.map((L, k) => ({ k, text: it.options.find((o) => o.letter === L).text })) };
    })
  );
  return json({ assessmentName: content.assessmentName, frameTags: content.frameTags, items: out });
}

async function submit(request, env) {
  if (!(await readToken(env.ADMIN_PASSWORD, bearer(request), 'participant'))) return fail(401, 'signed_out', 'Please sign in again.');
  const body = await readBody(request);
  const name = String((body && body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const email = String((body && body.email) || '').trim().slice(0, 254);
  const answers = (body && body.answers) || {};
  if (!name) return fail(400, 'bad_name', 'Please enter your name.');
  if (!EMAIL_RE.test(email)) return fail(400, 'bad_email', 'Please enter a valid email address.');

  const { items } = await getBank(env);
  const picks = { foundational: [], environmental: [] };
  for (const it of items) {
    const k = answers[it.id];
    if (!Number.isInteger(k) || k < 0 || k > 3) return fail(400, 'incomplete', 'Every question needs one answer.');
    picks[it.frame].push((await permFor(env.ADMIN_PASSWORD, it.id))[k]);
  }
  const result = scoreAssessment(tally(picks.foundational), tally(picks.environmental));
  const participant = { name, date: reportDate(env) };
  const { screen, print } = buildReport(participant, result);

  // Guard against a double send if the same submission arrives twice within ten minutes.
  const digest = [...(await hmacBytes(env.ADMIN_PASSWORD, JSON.stringify([name, email.toLowerCase(), items.map((it) => answers[it.id])])))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const sentKey = `disc:sent:${digest}`;
  let delivery;
  if (await env.STORE.get(sentKey)) {
    delivery = { emailed: true, repeated: true };
  } else {
    const settings = await getSettings(env);
    delivery = await deliver(env, {
      to: email, bcc: settings.adminEmail, replyTo: settings.adminEmail || undefined,
      name, result, printHtml: print, subject: `Your ${content.assessmentName} report`,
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
  return json({
    settings,
    fromEmail: env.FROM_EMAIL,
    frameTags: content.frameTags,
    letterNames: content.letterNames,
    items: items.map(({ id, frame, stem, options, edited }) => ({ id, frame, stem, edited, options: options.map(({ letter, text }) => ({ letter, text })) })),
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

async function adminQuestion(request, env, url) {
  const { overrides } = await getBank(env);
  if (request.method === 'DELETE') {
    delete overrides[url.searchParams.get('id')];
  } else {
    const body = await readBody(request);
    const item = BASE.find((it) => it.id === (body && body.id));
    const stem = String((body && body.stem) || '').trim();
    const options = {};
    for (const L of LETTERS) options[L] = String((body && body.options && body.options[L]) || '').trim();
    if (!item) return fail(400, 'bad_id', 'That question does not exist.');
    if (!stem || stem.length > 300 || LETTERS.some((L) => !options[L] || options[L].length > 220)) {
      return fail(400, 'bad_text', 'Fill in the opening line and all four options. Keep each one reasonably short.');
    }
    overrides[item.id] = { stem, options };
  }
  await env.STORE.put(OVERRIDES_KEY, JSON.stringify(overrides));
  return json({ ok: true });
}

async function adminTestEmail(env) {
  const settings = await getSettings(env);
  if (!EMAIL_RE.test(settings.adminEmail)) return fail(400, 'bad_email', 'Save an administrator email address first.');
  const result = scoreAssessment(...SAMPLE);
  const participant = { name: 'Sample Participant', date: reportDate(env) };
  const { print } = buildReport(participant, result, { sample: true });
  const delivery = await deliver(env, {
    to: settings.adminEmail, name: participant.name, result, printHtml: print,
    subject: `Test: ${content.assessmentName} sample report`,
  });
  return json(delivery.emailed
    ? { ok: true, message: `A sample report was sent to ${settings.adminEmail}.` }
    : { ok: false, stage: delivery.stage, code: delivery.code, message: delivery.note });
}

// ---------- router ----------
export async function handleDisc(request, env, url) {
  if (!env.ADMIN_PASSWORD) return fail(503, 'not_configured', 'The site is not set up yet: the administrator password is missing.');
  const path = url.pathname.replace(/^\/api\/disc/, '');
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
    if (path === '/admin/question' && (m === 'PUT' || m === 'DELETE')) return adminQuestion(request, env, url);
    if (path === '/admin/test-email' && m === 'POST') return adminTestEmail(env);
  }
  return fail(404, 'not_found', 'No such endpoint.');
}

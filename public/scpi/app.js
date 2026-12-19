// SCPI front end (live site). Talks to /api/scpi/*.
// Part 1 statements arrive under opaque keys; the browser never learns which dimension a statement
// belongs to. Part 2 questions are answered with a whole number. Scoring happens on the server.
(() => {
  const API = '/api/scpi';
  const KEY = 'eim-scpi-v1';
  const NAME = 'Self-Care Prioritization Inventory';
  const main = document.getElementById('view');
  const toastEl = document.getElementById('toast');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  // ---- state kept in this browser so a refresh does not lose answers ----
  const blank = () => ({ view: 'gate', token: '', session: null });
  let state = blank();
  try { state = { ...blank(), ...(JSON.parse(localStorage.getItem(KEY) || 'null') || {}) }; } catch (e) { /* optional */ }
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* optional */ } };

  // ---- a new visit always starts at the password screen ----
  // Answers saved in this browser are kept, but they stay behind the password. Only a reload in the
  // same tab stays signed in: the OPEN mark lives in this tab's sessionStorage and is set at sign-in.
  const OPEN = KEY + ':open';
  const WORK = 'quiz';
  const markOpen = () => { try { sessionStorage.setItem(OPEN, '1'); } catch (e) { /* optional */ } };
  const isNewVisit = () => {
    try {
      const nav = performance.getEntriesByType('navigation')[0];
      return !(sessionStorage.getItem(OPEN) === '1' && nav && nav.type === 'reload');
    } catch (e) { return true; }
  };
  function lock() {
    try { sessionStorage.removeItem(OPEN); } catch (e) { /* optional */ }
    if (state.view === 'report' && !reportHtml) state.session = null; // that attempt was already sent in
    state.token = '';
    state.view = 'gate';
    persist();
  }
  const started = (s) => Object.keys(s.answers || s.entries || {}).length > 0 || (s.page || s.idx || 0) > 0;
  let bank = null;       // { parts, responses, intro } from the server
  let pages = [];        // one entry per screen
  let reportHtml = '';   // last report, kept for this tab only
  let reportInfo = null;
  try { reportHtml = sessionStorage.getItem(KEY + ':report') || ''; reportInfo = JSON.parse(sessionStorage.getItem(KEY + ':info') || 'null'); } catch (e) { /* optional */ }
  let adminToken = '';
  try { adminToken = sessionStorage.getItem(KEY + ':admin') || ''; } catch (e) { /* optional */ }
  let admin = { tab: 'access', data: null, sample: '' };

  let toastTimer;
  const toast = (msg) => { toastEl.textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 3600); };

  async function call(path, { method = 'GET', body, token } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      return { ok: false, status: 0, data: { message: 'Could not reach the site. Check your connection and try again.' } };
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    return { ok: res.ok, status: res.status, data };
  }

  const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function go(view) {
    state.view = view;
    persist();
    render();
    window.scrollTo(0, 0);
    const h = main.querySelector('h1, h2');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }
  const signOut = () => { state = blank(); bank = null; persist(); go('gate'); };

  async function loadBank() {
    if (bank) return true;
    const r = await call('/questions', { token: state.token });
    if (!r.ok) return false;
    bank = r.data;
    bank.byKey = {};
    pages = [];
    let at = 0;
    bank.parts.forEach((p) => {
      p.from = at;
      p.total = p.items.length;
      p.items.forEach((it) => { bank.byKey[it.key] = { ...it, part: p }; });
      p.perPage.forEach((n) => { pages.push({ part: p, from: at, n }); at += n; });
    });
    bank.total = at;
    return true;
  }
  /** A fresh order: the Part 1 statements shuffled, then the Part 2 questions in their fixed order. */
  const newOrder = () => ({ order: bank.parts.flatMap((p) => (p.kind === 'scale' ? shuffle(p.items.map((it) => it.key)) : p.items.map((it) => it.key))) });
  const orderFits = (s) => Array.isArray(s.order) && s.order.length === bank.total && new Set(s.order).size === bank.total &&
    s.order.every((k, i) => bank.byKey[k] && i >= bank.byKey[k].part.from && i < bank.byKey[k].part.from + bank.byKey[k].part.total) &&
    bank.parts.filter((p) => p.kind === 'number').every((p) => p.items.every((it, i) => s.order[p.from + i] === it.key));

  const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };
  const RESPONSES = ['Never', 'Rarely', 'Sometimes', 'Often', 'Almost Always'];
  const scaleKey = () => `<div class="scalekey">${RESPONSES.map((r) => `<div>${r}</div>`).join('')}<div>Not Applicable</div></div>`;
  const isWhole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

  const VIEWS = {
    gate() {
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Welcome</h1>
        <p>Enter the password your facilitator gave you to begin the ${NAME}.</p>
        <form id="f" novalidate>
          <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
          <p class="err" id="err" hidden></p>
          <button class="btn primary" type="submit">Continue</button>
        </form></section>`;
      const form = main.querySelector('#f'), err = main.querySelector('#err'), btn = form.querySelector('button');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        busy(btn, true);
        const r = await call('/start', { method: 'POST', body: { password: main.querySelector('#pw').value } });
        busy(btn, false);
        if (r.ok) { state.token = r.data.token; err.hidden = true; markOpen(); return go(reportHtml ? 'report' : state.session ? 'resume' : 'details'); }
        err.textContent = r.status === 401 ? 'That password is not right. Check with your facilitator and try again.' : (r.data.message || 'Something went wrong. Please try again.');
        err.hidden = false;
      });
    },

    resume() {
      const s = state.session;
      if (!s) return go('details');
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Welcome back</h1>
        <p>This device has an unfinished assessment saved for <b>${esc(s.name || '')}</b>.</p>
        <div class="row"><button class="btn primary" id="cont">Continue where I left off</button><button class="btn" id="fresh">Start again</button></div></section>`;
      main.querySelector('#cont').addEventListener('click', () => go(started(s) ? WORK : 'intro'));
      main.querySelector('#fresh').addEventListener('click', () => { state.session = null; go('details'); });
    },

    details() {
      const s = state.session || {};
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Your details</h1>
        <p>Your name appears on your report. Your report is emailed to the address you give here.</p>
        <form id="f" novalidate>
          <div class="field"><label for="nm">Full name</label><input id="nm" type="text" autocomplete="name" maxlength="100" value="${esc(s.name || '')}"></div>
          <div class="field"><label for="em">Email address</label><input id="em" type="email" autocomplete="email" inputmode="email" maxlength="254" value="${esc(s.email || '')}"></div>
          <p class="hint">Your answers and your report are not stored on this site.</p>
          <p class="err" id="err" hidden></p>
          <button class="btn primary" type="submit">Continue</button>
        </form></section>`;
      const form = main.querySelector('#f'), err = main.querySelector('#err'), btn = form.querySelector('button');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = main.querySelector('#nm').value.replace(/\s+/g, ' ').trim();
        const email = main.querySelector('#em').value.trim();
        const bad = !name ? 'Please enter your name.' : !EMAIL_RE.test(email) ? 'Please enter a valid email address, such as name@example.com.' : '';
        err.textContent = bad; err.hidden = !bad;
        if (bad) return;
        busy(btn, true);
        const ok = await loadBank();
        busy(btn, false);
        if (!ok) return signOut();
        state.session = { name, email, ...newOrder(), answers: {}, page: 0, checked: {} };
        go('intro');
      });
    },

    async intro() {
      if (!state.session) return go('gate');
      if (!bank) {
        main.innerHTML = '<section class="ui mid"><p>Loading…</p></section>';
        if (!(await loadBank())) return signOut();
      }
      const [p1, p2] = bank.parts;
      main.innerHTML = `<section class="ui cardbox mid">
        <h1>Before you begin</h1>
        <p>${esc(bank.intro.opening)}</p>
        <p>${esc(bank.intro.selfCare)}</p>
        <h2 class="introh">${esc(p1.title)}</h2>
        <p>${esc(p1.instruction)}</p>
        ${scaleKey()}
        <h2 class="introh">${esc(p2.title)}</h2>
        <p>${esc(p2.instruction)}</p>
        <p class="hint">Your progress is kept in this browser if you reload the page.</p>
        <button class="btn primary" id="start">Begin</button></section>`;
      main.querySelector('#start').addEventListener('click', () => go('quiz'));
    },

    async quiz() {
      const s = state.session;
      if (!s) return go('gate');
      if (!bank) {
        main.innerHTML = '<section class="ui mid"><p>Loading your questions…</p></section>';
        if (!(await loadBank())) return signOut();
      }
      if (!orderFits(s)) { state.session = null; return go('details'); }
      s.checked = s.checked || {};
      const total = bank.total;
      s.page = Math.max(0, Math.min(pages.length - 1, s.page || 0));
      const pg = pages[s.page], part = pg.part, scale = part.kind === 'scale';
      const keys = s.order.slice(pg.from, pg.from + pg.n);
      const answered = (k) => (bank.byKey[k].part.kind === 'scale' ? s.answers[k] !== undefined : isWhole(s.answers[k], bank.byKey[k].max));
      const answeredCount = () => s.order.filter(answered).length;
      const last = s.page === pages.length - 1;
      const noun = scale ? 'Statements' : 'Questions';
      const countText = (n) => `Part ${part.n} of ${bank.parts.length} · ${noun} ${pg.from - part.from + 1} to ${pg.from - part.from + pg.n} of ${part.total} · ${n} of ${total} answered`;
      const opt = (k, v, label, cls = '') => `<label class="ch${cls}"><input type="radio" name="q-${k}" value="${v}"${String(s.answers[k]) === String(v) ? ' checked' : ''}><span>${label}</span></label>`;
      const items = keys.map((k, i) => {
        const it = bank.byKey[k], n = pg.from - part.from + i + 1;
        if (scale) {
          return `<fieldset class="st" data-key="${k}"><legend><span class="n">${n}.</span><span>${esc(it.text)}</span></legend>
            <div class="choices">${RESPONSES.map((r, v) => opt(k, v, r)).join('')}${opt(k, 'NA', 'Not Applicable', ' na')}</div></fieldset>`;
        }
        if (it.type === 'days') {
          return `<fieldset class="st" data-key="${k}"><legend><span class="n">${n}.</span><span>${esc(it.text)}</span></legend>
            <div class="days" role="group" aria-label="Days, 0 to 7">${[0, 1, 2, 3, 4, 5, 6, 7].map((v) => opt(k, v, String(v))).join('')}</div></fieldset>`;
        }
        const val = isWhole(s.answers[k], it.max) ? s.answers[k] : '';
        return `<div class="st" data-key="${k}"><label class="numq" for="n-${k}"><span class="n">${n}.</span><span>${esc(it.text)}</span></label>
          <div class="numrow"><input class="num" id="n-${k}" data-num="${k}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" value="${val}" aria-describedby="h-${k}"><span class="hint" id="h-${k}">A whole number from 0 to ${it.max}. An estimate is fine.</span></div></div>`;
      }).join('');
      const group = scale ? '' : `<h2 class="grph">${esc(bank.byKey[keys[0]].group)} activities <small>${esc(bank.byKey[keys[0]].range)}</small></h2>`;
      const done = answeredCount();
      main.innerHTML = `<section class="ui mid">
        <div class="progress"><div class="count" id="count">${countText(done)}</div><div class="bar" role="progressbar" aria-label="Items answered" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${(done / total) * 100}%"></span></div></div>
        <h1 class="parth">${esc(part.title)}</h1>
        <p class="ins">${esc(part.instruction)}</p>
        ${group}${items}
        <p class="err" id="err" role="alert" hidden></p>
        <p class="notice" id="check" role="status" hidden></p>
        <div class="row between"><button class="btn" id="back" ${s.page === 0 ? 'disabled' : ''}>Back</button><button class="btn primary" id="next">${last ? 'See my report' : 'Next'}</button></div>
      </section>`;
      const err = main.querySelector('#err'), check = main.querySelector('#check');
      const refresh = () => {
        const n = answeredCount();
        main.querySelector('#count').textContent = countText(n);
        const barEl = main.querySelector('.progress .bar');
        barEl.setAttribute('aria-valuenow', n);
        barEl.firstElementChild.style.width = (n / total) * 100 + '%';
      };
      main.querySelectorAll('.ch input').forEach((inp) => inp.addEventListener('change', () => {
        const k = inp.name.slice(2);
        s.answers[k] = inp.value === 'NA' ? inp.value : Number(inp.value);
        persist();
        inp.closest('.st').classList.remove('missing');
        refresh();
      }));
      main.querySelectorAll('[data-num]').forEach((inp) => inp.addEventListener('input', () => {
        const k = inp.dataset.num, raw = inp.value.trim();
        if (/^\d{1,3}$/.test(raw)) s.answers[k] = Number(raw); else delete s.answers[k];
        persist();
        if (answered(k)) inp.closest('.st').classList.remove('missing');
        refresh();
      }));
      main.querySelector('#back').addEventListener('click', () => { s.page -= 1; go('quiz'); });
      const next = main.querySelector('#next');
      next.addEventListener('click', async () => {
        const missing = keys.filter((k) => !answered(k));
        if (missing.length) {
          main.querySelectorAll('.st').forEach((el) => el.classList.toggle('missing', missing.includes(el.dataset.key)));
          const what = scale ? 'statement' : 'question';
          err.textContent = missing.length === 1 ? `One ${what} on this page still needs an answer.` : `${missing.length} ${what}s on this page still need an answer.`;
          if (!scale && missing.some((k) => bank.byKey[k].type === 'count')) err.textContent += ' The first question needs a whole number from 0 to 999.';
          err.hidden = false; check.hidden = true;
          const first = main.querySelector('.st.missing');
          first.scrollIntoView({ block: 'center' });
          first.querySelector('input').focus({ preventScroll: true });
          return;
        }
        err.hidden = true;
        if (!scale) {
          // A gentle check: fewer activities than days in the same group. The participant may continue.
          const countKey = keys.find((k) => bank.byKey[k].type === 'count');
          const most = Math.max(0, ...keys.filter((k) => bank.byKey[k].type === 'days').map((k) => s.answers[k]));
          const sig = keys.map((k) => s.answers[k]).join(',');
          if (countKey && s.answers[countKey] < most && s.checked[s.page] !== sig) {
            s.checked[s.page] = sig; persist();
            const g = bank.byKey[countKey].group.toLowerCase();
            check.textContent = `You entered ${s.answers[countKey]} ${g} ${s.answers[countKey] === 1 ? "activity" : "activities"} but reported ${g} activities on ${most} ${most === 1 ? "day" : "days"}. Please check your answers. If they are right, choose ${last ? 'See my report' : 'Next'} again.`;
            check.hidden = false;
            check.scrollIntoView({ block: 'center' });
            return;
          }
        }
        if (!last) { s.page += 1; return go('quiz'); }
        const open = s.order.findIndex((k) => !answered(k));
        if (open >= 0) { s.page = pages.findIndex((p) => open < p.from + p.n); return go('quiz'); }
        busy(next, true, 'Preparing your report…');
        const r = await call('/submit', { method: 'POST', token: state.token, body: { name: s.name, email: s.email, answers: s.answers } });
        if (r.status === 401) return signOut();
        if (!r.ok) {
          busy(next, false, 'See my report');
          err.textContent = r.data.message || 'Your report could not be prepared. Please try again.';
          err.hidden = false;
          return;
        }
        reportHtml = r.data.html;
        reportInfo = { emailed: r.data.emailed, email: r.data.email, note: r.data.note };
        try { sessionStorage.setItem(KEY + ':report', reportHtml); sessionStorage.setItem(KEY + ':info', JSON.stringify(reportInfo)); } catch (e) { /* optional */ }
        go('report');
      });
    },

    report() {
      if (!reportHtml) return go(state.session ? 'quiz' : 'gate');
      const info = reportInfo || {};
      const note = info.emailed
        ? `A PDF copy has been emailed to <b>${esc(info.email || '')}</b>. If it does not arrive within a few minutes, check your junk folder.`
        : `<span class="err">${esc(info.note || 'We could not email your report. Please print or save it now.')}</span>`;
      main.innerHTML = `<div class="ui toolbar"><p><b>Your report is ready.</b> ${note} The last page is a plan to print and fill in.</p>
        <div class="row"><button class="btn primary" id="print">Print or save as PDF</button><button class="btn" id="done">Finish</button></div></div>
        <article class="paper">${reportHtml}</article>`;
      main.querySelector('#print').addEventListener('click', () => window.print());
      const done = main.querySelector('#done');
      done.addEventListener('click', () => {
        if (!done.dataset.armed) { done.dataset.armed = '1'; done.textContent = 'Confirm: close my report'; return; }
        reportHtml = ''; reportInfo = null;
        try { sessionStorage.removeItem(KEY + ':report'); sessionStorage.removeItem(KEY + ':info'); } catch (e) { /* optional */ }
        signOut();
      });
    },

    // ---------- administrator ----------
    adminLogin() {
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Administrator sign-in</h1>
        <p class="hint">This is the same administrator password you use for the other assessments.</p>
        <form id="f" novalidate>
          <div class="field"><label for="apw">Administrator password</label><input id="apw" type="password" autocomplete="current-password"></div>
          <p class="err" id="err" hidden></p>
          <div class="row"><button class="btn primary" type="submit">Sign in</button><button class="btn" type="button" id="leave">Back to the assessment</button></div>
        </form></section>`;
      const form = main.querySelector('#f'), err = main.querySelector('#err'), btn = form.querySelector('button');
      main.querySelector('#leave').addEventListener('click', leaveAdmin);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        busy(btn, true);
        const r = await call('/admin/login', { method: 'POST', body: { password: main.querySelector('#apw').value } });
        busy(btn, false);
        if (!r.ok) { err.textContent = r.data.message || 'Sign-in failed.'; err.hidden = false; return; }
        adminToken = r.data.token;
        try { sessionStorage.setItem(KEY + ':admin', adminToken); } catch (e) { /* optional */ }
        admin.data = null;
        render();
      });
    },

    async admin() {
      if (!adminToken) return VIEWS.adminLogin();
      if (!admin.data) {
        main.innerHTML = '<section class="ui mid"><p>Loading…</p></section>';
        const r = await call('/admin/state', { token: adminToken });
        if (!r.ok) { adminToken = ''; try { sessionStorage.removeItem(KEY + ':admin'); } catch (e) { /* optional */ } return VIEWS.adminLogin(); }
        admin.data = r.data;
      }
      const d = admin.data;
      const tabs = `<div class="tabs" role="tablist">${[['access', 'Password and email'], ['statements', 'Questions'], ['sample', 'Sample report']]
        .map(([k, label]) => `<button class="btn" role="tab" aria-selected="${admin.tab === k}" data-tab="${k}">${label}</button>`).join('')}</div>`;
      const edited = (it) => (it.edited ? '<span class="edited">Edited</span>' : '');
      const restoreBtn = (it) => (it.edited ? '<button class="btn" data-restore>Restore original wording</button>' : '');
      let body = '';
      if (admin.tab === 'access') {
        body = `${d.settings.participantPassword ? '' : '<div class="notice">This assessment is closed until you save a participant password here.</div>'}
        <form id="f" class="cardbox" novalidate>
          <div class="field"><label for="ppw">Participant password</label><input id="ppw" type="text" value="${esc(d.settings.participantPassword)}" autocomplete="off" maxlength="64"><span class="hint">Everyone taking this assessment uses this one password. It is separate from the passwords for the other assessments. Capital letters do not matter.</span></div>
          <div class="field"><label for="aem">Administrator email</label><input id="aem" type="email" value="${esc(d.settings.adminEmail)}" autocomplete="off" maxlength="254"><span class="hint">A copy of every report is sent here, and replies from participants come here. Reports are sent from ${esc(d.fromEmail || '')}.</span></div>
          <p class="err" id="err" hidden></p>
          <div class="row"><button class="btn primary" type="submit">Save</button></div>
        </form>`;
      } else if (admin.tab === 'statements') {
        const stmt = (it, note) => `<details class="qitem" data-id="${it.id}"><summary><b>${it.id}</b><span>${esc(it.text)}${edited(it)}</span></summary>
            <div class="body"><p class="hint">${esc(it.where)}. ${note}</p>
            <div class="field"><label for="tx-${it.id}">Wording</label><textarea id="tx-${it.id}" data-text maxlength="300">${esc(it.text)}</textarea></div>
            <div class="row"><button class="btn primary" data-save>Save wording</button>${restoreBtn(it)}</div></div></details>`;
        body = `<div class="notice">Edit the wording of any statement or activity question. IDs, the dimension each statement belongs to and the kind of answer each activity question takes do not change, so keep the meaning when you reword. The paper booklet and the report wording are not updated by edits made here.</div>
          <h2 class="adminh">Part 1: 55 statements</h2>
          ${d.statements.map((it) => stmt(it, 'Changing the wording does not change which dimension this statement belongs to.')).join('')}
          <h2 class="adminh">Part 2: 15 activity questions</h2>
          ${d.activity.map((it) => stmt(it, 'Changing the wording does not change the kind of answer or how it is used in the report.')).join('')}`;
      } else {
        body = `<div class="cardbox"><h2>Sample report</h2><p>A report built from a fixed set of sample answers. Use it to check that the PDF and email are working, or to see what participants receive.</p>
          <p class="err" id="err" hidden></p>
          <div class="row"><button class="btn primary" id="test">Send me a sample report</button><button class="btn" id="show">View a sample report here</button></div>
          <p class="hint" style="margin-top:0.75rem">The emailed sample goes to the saved administrator email${d.settings.adminEmail ? `, ${esc(d.settings.adminEmail)}` : ''}.</p></div>`;
      }
      main.innerHTML = `<section class="ui mid"><div class="row between"><h1>Admin page</h1><button class="btn" id="out">Sign out</button></div>${tabs}${body}</section>${admin.tab === 'sample' && admin.sample ? `<article class="paper">${admin.sample}</article>` : ''}`;
      main.querySelector('#out').addEventListener('click', () => { adminToken = ''; admin.data = null; admin.sample = ''; try { sessionStorage.removeItem(KEY + ':admin'); } catch (e) { /* optional */ } leaveAdmin(); });
      main.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { admin.tab = b.dataset.tab; render(); }));
      const expired = (r) => { if (r.status === 401) { adminToken = ''; admin.data = null; render(); return true; } return false; };
      if (admin.tab === 'access') {
        const err = main.querySelector('#err');
        main.querySelector('#f').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const settings = { participantPassword: main.querySelector('#ppw').value.trim(), adminEmail: main.querySelector('#aem').value.trim() };
          const r = await call('/admin/settings', { method: 'PUT', token: adminToken, body: settings });
          if (expired(r)) return;
          err.textContent = r.ok ? '' : (r.data.message || 'Could not save.'); err.hidden = r.ok;
          if (r.ok) { d.settings = settings; toast('Saved'); render(); }
        });
      } else if (admin.tab === 'statements') {
        main.querySelectorAll('.qitem').forEach((el) => {
          const id = el.dataset.id;
          el.querySelector('[data-save]').addEventListener('click', async () => {
            const body2 = { id, text: el.querySelector('[data-text]').value.trim() };
            const r = await call('/admin/statement', { method: 'PUT', token: adminToken, body: body2 });
            if (expired(r)) return;
            if (!r.ok) return toast(r.data.message || 'Could not save.');
            admin.data = null; toast(`${id} saved`); render();
          });
          const restore = el.querySelector('[data-restore]');
          if (restore) restore.addEventListener('click', async () => {
            const r = await call('/admin/statement?id=' + encodeURIComponent(id), { method: 'DELETE', token: adminToken });
            if (expired(r)) return;
            admin.data = null; toast(`${id} restored`); render();
          });
        });
      } else {
        const err = main.querySelector('#err');
        const test = main.querySelector('#test'), show = main.querySelector('#show');
        test.addEventListener('click', async () => {
          busy(test, true, 'Sending…');
          const r = await call('/admin/test-email', { method: 'POST', token: adminToken });
          busy(test, false, 'Send me a sample report');
          if (expired(r)) return;
          const okSend = r.ok && r.data.ok;
          err.textContent = okSend ? '' : `Not sent. ${r.data.message || ''} ${r.data.code ? '(' + r.data.code + ')' : ''}`; err.hidden = okSend;
          if (okSend) toast(r.data.message);
        });
        show.addEventListener('click', async () => {
          busy(show, true, 'Loading…');
          const r = await call('/admin/sample', { token: adminToken });
          busy(show, false, 'View a sample report here');
          if (expired(r)) return;
          if (!r.ok) return toast(r.data.message || 'Could not load the sample report.');
          admin.sample = r.data.html; render();
        });
      }
    },
  };

  const isAdminRoute = () => location.hash === '#admin';
  function leaveAdmin() { history.replaceState(null, '', location.pathname); render(); }
  function render() {
    if (isAdminRoute()) return VIEWS.admin();
    (VIEWS[state.view] || VIEWS.gate)();
  }

  window.addEventListener('hashchange', render);
  if (isNewVisit()) lock();
  if (state.view === 'report' && !reportHtml) state.view = state.session ? 'quiz' : 'gate';
  if (state.view !== 'gate' && !state.token) state.view = 'gate';
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) { lock(); render(); } });
  render();
})();

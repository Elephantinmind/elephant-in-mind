// CAMI front end (live site). Talks to /api/cami/*.
// Statements, scenarios and scenario responses arrive under opaque keys; the browser never learns
// what an item scores or which response is worth the most. Scoring happens on the server.
(() => {
  const API = '/api/cami';
  const KEY = 'eim-cami-v1';
  const NAME = 'Change Adaptability and Management Inventory';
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
  let bank = null;       // { parts, responses, scenarioQuestion } from the server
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
      p.items.forEach((it) => { bank.byKey[it.key] = { ...it, part: p }; });
      p.perPage.forEach((n) => { pages.push({ part: p, from: at, n }); at += n; });
    });
    bank.total = at;
    return true;
  }
  /** A fresh order: statements shuffled inside each part, and each scenario's four responses shuffled. */
  function newOrder() {
    const order = [], opt = {};
    bank.parts.forEach((p) => {
      order.push(...shuffle(p.items.map((it) => it.key)));
      if (p.kind === 'scenario') p.items.forEach((it) => { opt[it.key] = shuffle(it.options.map((o) => o.key)); });
    });
    return { order, opt };
  }
  const orderFits = (s) => Array.isArray(s.order) && s.order.length === bank.total && s.order.every((k) => bank.byKey[k]) &&
    pages.every((pg) => s.order.slice(pg.from, pg.from + pg.n).every((k) => bank.byKey[k].part === pg.part)) &&
    Object.values(bank.byKey).filter((it) => it.options).every((it) => Array.isArray((s.opt || {})[it.key]) && s.opt[it.key].length === it.options.length && it.options.every((o) => s.opt[it.key].includes(o.key)));

  const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };
  const RESPONSES = ['Never', 'Rarely', 'Sometimes', 'Often', 'Almost Always'];
  const scaleKey = () => `<div class="scalekey">${RESPONSES.map((r) => `<div>${r}</div>`).join('')}<div>Not Applicable</div></div>`;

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
        state.session = { name, email, ...newOrder(), answers: {}, page: 0 };
        go('intro');
      });
    },

    intro() {
      main.innerHTML = `<section class="ui cardbox mid">
        <h1>Before you begin</h1>
        <p>This assessment is designed to help you better understand how you respond to, implement, and support change at work. Respond based on what you actually do, not what you believe you should do.</p>
        <p>You do not need to hold a supervisory or management position. Effective change capability does not require agreement with every organizational decision. Thoughtful evaluation, constructive disagreement, appropriate boundaries, and seeking support can all contribute to successful change navigation.</p>
        <ol class="parts"><li><b>What you do.</b> Rate 96 statements for how often each was true of you over the past six months.</li><li><b>What you would do.</b> Choose one of four responses to each of 24 short workplace scenarios.</li></ol>
        <p>"A change" means any change at work: a new tool or system, a new process or policy, a new manager, a reorganization, new responsibilities or shifting priorities. If little has changed at your work in the past six months, think about the most recent changes you went through.</p>
        <p>In Part 1, select how often you actually did what each statement describes. Select Not Applicable only if you have not had a reasonable opportunity to do it.</p>
        ${scaleKey()}
        <p class="hint">There are 120 items. Allow 30 to 35 minutes. Your progress is kept in this browser if you reload the page.</p>
        <p class="hint">Your results support reflection, learning and professional development. They do not measure personal worth, loyalty, professional suitability or overall job performance.</p>
        <button class="btn primary" id="start">Begin</button></section>`;
      main.querySelector('#start').addEventListener('click', () => go('quiz'));
    },

    async quiz() {
      const s = state.session;
      if (!s) return go('gate');
      if (!bank) {
        main.innerHTML = '<section class="ui mid"><p>Loading your statements…</p></section>';
        if (!(await loadBank())) return signOut();
      }
      if (!orderFits(s)) { state.session = null; return go('details'); }
      const total = bank.total;
      s.page = Math.max(0, Math.min(pages.length - 1, s.page || 0));
      const pg = pages[s.page], part = pg.part, scenario = part.kind === 'scenario';
      const keys = s.order.slice(pg.from, pg.from + pg.n);
      const answeredCount = () => s.order.filter((k) => s.answers[k] !== undefined).length;
      const last = s.page === pages.length - 1;
      const what = scenario ? 'Scenarios' : 'Statements';
      const countText = (n) => `Part ${part.n} of ${bank.parts.length} · ${what} ${pg.from + 1} to ${pg.from + pg.n} of ${total} · ${n} answered`;
      const opt = (k, v, label, cls = '') => `<label class="ch${cls}"><input type="radio" name="q-${k}" value="${v}"${String(s.answers[k]) === String(v) ? ' checked' : ''}><span>${label}</span></label>`;
      const sts = keys.map((k, i) => {
        const it = bank.byKey[k], n = pg.from + i + 1;
        if (scenario) {
          const text = Object.fromEntries(it.options.map((o) => [o.key, o.text]));
          return `<fieldset class="st sc4" data-key="${k}"><legend><span class="n">${n}.</span><span>${esc(it.text)} <b>${esc(bank.scenarioQuestion)}</b></span></legend>
            <div class="opts">${s.opt[k].map((ok) => opt(k, ok, esc(text[ok]), ' op')).join('')}</div></fieldset>`;
        }
        return `<fieldset class="st" data-key="${k}"><legend><span class="n">${n}.</span><span>${esc(it.text)}</span></legend>
          <div class="choices">${RESPONSES.map((r, v) => opt(k, v, r)).join('')}${opt(k, 'NA', 'Not Applicable', ' na')}</div></fieldset>`;
      }).join('');
      const done = answeredCount();
      main.innerHTML = `<section class="ui mid">
        <div class="progress"><div class="count" id="count">${countText(done)}</div><div class="bar" role="progressbar" aria-label="Items answered" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${(done / total) * 100}%"></span></div></div>
        <h1 class="parth">Part ${part.n}: ${esc(part.title)}</h1>
        <p class="ins">${esc(part.instruction)}</p>
        ${sts}
        <p class="err" id="err" role="alert" hidden></p>
        <div class="row between"><button class="btn" id="back" ${s.page === 0 ? 'disabled' : ''}>Back</button><button class="btn primary" id="next">${last ? 'See my report' : 'Next'}</button></div>
      </section>`;
      const err = main.querySelector('#err');
      main.querySelectorAll('.ch input').forEach((inp) => inp.addEventListener('change', () => {
        const k = inp.name.slice(2);
        s.answers[k] = scenario || inp.value === 'NA' ? inp.value : Number(inp.value);
        persist();
        inp.closest('.st').classList.remove('missing');
        const n = answeredCount();
        main.querySelector('#count').textContent = countText(n);
        const barEl = main.querySelector('.progress .bar');
        barEl.setAttribute('aria-valuenow', n);
        barEl.firstElementChild.style.width = (n / total) * 100 + '%';
      }));
      main.querySelector('#back').addEventListener('click', () => { s.page -= 1; go('quiz'); });
      const next = main.querySelector('#next');
      next.addEventListener('click', async () => {
        const missing = keys.filter((k) => s.answers[k] === undefined);
        if (missing.length) {
          main.querySelectorAll('.st').forEach((el) => el.classList.toggle('missing', missing.includes(el.dataset.key)));
          const one = scenario ? 'scenario' : 'statement';
          err.textContent = missing.length === 1 ? `One ${one} on this page still needs an answer.` : `${missing.length} ${one}s on this page still need an answer.`;
          err.hidden = false;
          const first = main.querySelector('.st.missing');
          first.scrollIntoView({ block: 'center' });
          first.querySelector('input').focus({ preventScroll: true });
          return;
        }
        if (!last) { s.page += 1; return go('quiz'); }
        const open = s.order.findIndex((k) => s.answers[k] === undefined);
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
      main.innerHTML = `<div class="ui toolbar"><p><b>Your report is ready.</b> ${note}</p>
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
      const tabs = `<div class="tabs" role="tablist">${[['access', 'Password and email'], ['statements', 'Statements and scenarios'], ['sample', 'Sample report']]
        .map(([k, label]) => `<button class="btn" role="tab" aria-selected="${admin.tab === k}" data-tab="${k}">${label}</button>`).join('')}</div>`;
      const edited = (it) => (it.edited ? '<span class="edited">Edited</span>' : '');
      const restoreBtn = (it) => (it.edited ? '<button class="btn" data-restore>Restore original wording</button>' : '');
      let body = '';
      if (admin.tab === 'access') {
        body = `${d.settings.participantPassword ? '' : '<div class="notice">This assessment is closed until you save a participant password here.</div>'}
        <form id="f" class="cardbox" novalidate>
          <div class="field"><label for="ppw">Participant password</label><input id="ppw" type="text" value="${esc(d.settings.participantPassword)}" autocomplete="off" maxlength="64"><span class="hint">Everyone taking this assessment uses this one password. It is separate from the DISC, EIDI and PCNI passwords. Capital letters do not matter.</span></div>
          <div class="field"><label for="aem">Administrator email</label><input id="aem" type="email" value="${esc(d.settings.adminEmail)}" autocomplete="off" maxlength="254"><span class="hint">A copy of every report is sent here, and replies from participants come here. Reports are sent from ${esc(d.fromEmail || '')}.</span></div>
          <p class="err" id="err" hidden></p>
          <div class="row"><button class="btn primary" type="submit">Save</button></div>
        </form>`;
      } else if (admin.tab === 'statements') {
        const stmt = (it) => `<details class="qitem" data-id="${it.id}"><summary><b>${it.id}</b><span>${esc(it.text)}${edited(it)}</span></summary>
            <div class="body"><p class="hint">${esc(it.where)}. Changing the wording does not change what this statement scores.</p>
            <div class="field"><label for="tx-${it.id}">Statement</label><textarea id="tx-${it.id}" data-text maxlength="300">${esc(it.text)}</textarea></div>
            <div class="row"><button class="btn primary" data-save>Save statement</button>${restoreBtn(it)}</div></div></details>`;
        const scen = (q) => `<details class="qitem" data-id="${q.id}"><summary><b>${q.id}</b><span>${esc(q.title)}: ${esc(q.text)}${edited(q)}</span></summary>
            <div class="body"><p class="hint">${esc(q.where)}. The points for each response do not change.</p>
            <div class="field"><label for="tx-${q.id}">Scenario</label><textarea id="tx-${q.id}" data-text maxlength="700">${esc(q.text)}</textarea></div>
            ${q.options.map((o, i) => `<div class="field"><label for="tx-${q.id}-${i}">Response worth ${o.score} points</label><textarea class="short" id="tx-${q.id}-${i}" data-option maxlength="300">${esc(o.text)}</textarea></div>`).join('')}
            <div class="row"><button class="btn primary" data-save>Save scenario</button>${restoreBtn(q)}</div></div></details>`;
        body = `<div class="notice">Edit the wording of any statement or scenario. IDs, what each item scores and the points for each scenario response do not change. The paper booklet and the report wording are not updated by edits made here. The report explains each scenario response with a fixed note, so keep the meaning of a response when you reword it.</div>
          <h2 class="adh">Part 1: statements</h2>${d.statements.map(stmt).join('')}
          <h2 class="adh">Part 2: scenarios</h2>${d.scenarios.map(scen).join('')}`;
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
            const options = [...el.querySelectorAll('[data-option]')].map((t) => t.value.trim());
            if (options.length) body2.options = options;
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

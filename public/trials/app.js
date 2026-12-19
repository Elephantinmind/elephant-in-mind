// The 7 Trials of Leadership front end (live site). Talks to /api/trials/*.
// The participant types in scores from their seven reports. The browser checks the format of each entry;
// the server checks them again, works out the profile and builds the report. Nothing typed here is stored on the site.
(() => {
  const API = '/api/trials';
  const KEY = 'eim-trials-v1';
  const NAME = 'The 7 Trials of Leadership';
  const AID = '/trials/7-Trials-Score-Finder.pdf';
  const main = document.getElementById('view');
  const toastEl = document.getElementById('toast');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  // ---- state kept in this browser so a refresh does not lose what was typed ----
  const blank = () => ({ view: 'gate', token: '', session: null });
  let state = blank();
  try { state = { ...blank(), ...(JSON.parse(localStorage.getItem(KEY) || 'null') || {}) }; } catch (e) { /* optional */ }
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* optional */ } };

  // ---- a new visit always starts at the password screen ----
  // Answers saved in this browser are kept, but they stay behind the password. Only a reload in the
  // same tab stays signed in: the OPEN mark lives in this tab's sessionStorage and is set at sign-in.
  const OPEN = KEY + ':open';
  const WORK = 'entry';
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
  let form = null;       // the entry screens, from the server
  let review = null;     // the server's answer to the last check
  let reportHtml = '';   // last report, kept for this tab only
  let reportInfo = null;
  try { reportHtml = sessionStorage.getItem(KEY + ':report') || ''; reportInfo = JSON.parse(sessionStorage.getItem(KEY + ':info') || 'null'); } catch (e) { /* optional */ }
  let adminToken = '';
  try { adminToken = sessionStorage.getItem(KEY + ':admin') || ''; } catch (e) { /* optional */ }
  let admin = { data: null, sample: '' };

  let toastTimer;
  const toast = (msg) => { toastEl.textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 3600); };
  const busy = (btn, on) => { btn.disabled = on; };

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

  function go(view) {
    state.view = view;
    persist();
    render();
    window.scrollTo(0, 0);
    const h = main.querySelector('h1, h2');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }
  const signOut = () => { state = blank(); form = null; review = null; persist(); go('gate'); };

  async function loadForm() {
    if (form) return true;
    const r = await call('/fields', { token: state.token });
    if (!r.ok) return false;
    form = r.data.form;
    return true;
  }

  // ---- entries: what was typed is kept as text; "NS" means the report showed Not scored ----
  const fieldsOf = (sec) => sec.groups.flatMap((g) => g.fields);
  /** Returns { value } or { error } for one field from the text typed into it. */
  function parse(f, raw) {
    if (raw === 'NS' && f.type === 'score') return { value: null };
    const t = String(raw == null ? '' : raw).trim();
    if (!t) return { error: 'Enter the number from your report.' };
    if (f.type === 'count') {
      if (!/^\d{1,3}$/.test(t) || Number(t) > f.max) return { error: `Enter a whole number from 0 to ${f.max}.` };
      return { value: Number(t) };
    }
    const min = f.min || 0;
    if (!/^\d{1,3}(\.\d)?$/.test(t) || Number(t) < min || Number(t) > 100) return { error: `Enter a number from ${min} to 100, such as 67.5.` };
    return { value: Number(t) };
  }
  /** Checks one screen. Returns { key: message } for every entry that needs correcting. */
  function sectionErrors(sec) {
    const e = state.session.entries, out = {};
    for (const g of sec.groups) {
      let total = 0, clean = true;
      for (const f of g.fields) {
        const p = parse(f, e[f.key]);
        if (p.error) { out[f.key] = p.error; clean = false; } else total += p.value;
      }
      if (g.sum && clean && total !== g.sum) for (const f of g.fields) out[f.key] = `These four numbers must add up to ${g.sum}. They add up to ${total}.`;
    }
    return out;
  }
  const allEntries = () => Object.fromEntries(form.flatMap(fieldsOf).map((f) => [f.key, parse(f, state.session.entries[f.key]).value]));

  const VIEWS = {
    gate() {
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Welcome</h1>
        <p>Enter the password your facilitator gave you to begin ${NAME}.</p>
        <form id="f" novalidate>
          <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
          <p class="err" id="err" hidden></p>
          <button class="btn primary" type="submit">Continue</button>
        </form></section>`;
      const f = main.querySelector('#f'), err = main.querySelector('#err'), btn = f.querySelector('button');
      f.addEventListener('submit', async (ev) => {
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
        <p class="t7-aid"><b>Before you start:</b> <a href="${AID}" target="_blank" rel="noopener">open the Score Finder (PDF)</a>. It shows where each of the 49 numbers is in your seven reports, in order, with a box to write each one in. You can download or print it.</p>
        <form id="f" novalidate>
          <div class="field"><label for="nm">Full name</label><input id="nm" type="text" autocomplete="name" maxlength="100" value="${esc(s.name || '')}"></div>
          <div class="field"><label for="em">Email address</label><input id="em" type="email" autocomplete="email" inputmode="email" maxlength="254" value="${esc(s.email || '')}"></div>
          <p class="hint">The scores you enter and your report are not stored on this site.</p>
          <p class="err" id="err" hidden></p>
          <button class="btn primary" type="submit">Continue</button>
        </form></section>`;
      const f = main.querySelector('#f'), err = main.querySelector('#err'), btn = f.querySelector('button');
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = main.querySelector('#nm').value.replace(/\s+/g, ' ').trim();
        const email = main.querySelector('#em').value.trim();
        const bad = !name ? 'Please enter your name.' : !EMAIL_RE.test(email) ? 'Please enter a valid email address, such as name@example.com.' : '';
        err.textContent = bad; err.hidden = !bad;
        if (bad) return;
        busy(btn, true);
        const ok = await loadForm();
        busy(btn, false);
        if (!ok) return signOut();
        state.session = { name, email, entries: (s && s.entries) || {}, page: 0 };
        go('intro');
      });
    },

    async intro() {
      if (!(await loadForm())) return signOut();
      main.innerHTML = `<section class="ui cardbox mid">
        <h1>Before you begin</h1>
        <p>${NAME} asks no new questions. It brings together the results of the seven Elephant in Mind assessments you have already completed and names the leadership archetypes your results most resemble.</p>
        <p><b>Have your seven reports in front of you</b>, on paper or on screen:</p>
        <ol>${form.map((s) => `<li>${esc(s.name)}</li>`).join('')}</ol>
        <p>There are seven short screens, one for each report. Each tells you where to find the numbers. You will type 49 numbers in all, which takes about 5 to 10 minutes. You can check everything before your report is made.</p>
        <p>The <a href="${AID}" target="_blank" rel="noopener">Score Finder (PDF)</a> shows all of them in one place.</p>
        <p class="hint">If a report shows "Not scored" where a score would be, tick "Not scored" for that entry.</p>
        <div class="row"><button class="btn primary" id="go">Begin</button></div></section>`;
      main.querySelector('#go').addEventListener('click', () => go('entry'));
    },

    async entry() {
      if (!state.session || !(await loadForm())) return signOut();
      const ses = state.session, n = Math.min(ses.page || 0, form.length - 1), sec = form[n];
      const field = (f) => {
        const raw = ses.entries[f.key], ns = raw === 'NS';
        return `<div class="field" data-key="${f.key}"><label for="i-${f.key}">${esc(f.label)}</label>
          <input id="i-${f.key}" type="text" inputmode="${f.type === 'count' ? 'numeric' : 'decimal'}" autocomplete="off" maxlength="5" value="${ns ? '' : esc(raw == null ? '' : raw)}" ${ns ? 'disabled' : ''} aria-describedby="m-${f.key}">
          ${f.type === 'score' ? `<label class="t7-ns"><input type="checkbox" id="n-${f.key}" ${ns ? 'checked' : ''}> Not scored</label>` : ''}
          <span class="msg" id="m-${f.key}"></span></div>`;
      };
      main.innerHTML = `<section class="ui cardbox mid">
        <div class="progress"><div class="count">Report ${n + 1} of ${form.length}</div><div class="bar"><span style="width:${((n + 1) / form.length) * 100}%"></span></div></div>
        <h1>${esc(sec.trial)}</h1>
        <p><b>${esc(sec.name)}</b></p>
        <p class="t7-where">${esc(sec.where)}</p>
        <form id="f" novalidate>
          ${sec.groups.map((g, gi) => `<fieldset class="t7-group"><legend>${esc(g.title)}</legend><div class="t7-grid">${g.fields.map(field).join('')}</div>${g.sum ? `<p class="t7-sum" id="sum-${gi}"></p>` : ''}</fieldset>`).join('')}
          <p class="err" id="err" hidden></p>
          <div class="row between"><button class="btn" type="button" id="back">Back</button><button class="btn primary" type="submit">${n === form.length - 1 ? 'Check my entries' : 'Next'}</button></div>
        </form></section>`;
      const err = main.querySelector('#err');
      const sums = () => sec.groups.forEach((g, gi) => {
        if (!g.sum) return;
        const vals = g.fields.map((f) => parse(f, ses.entries[f.key]));
        main.querySelector('#sum-' + gi).textContent = vals.some((v) => v.error) ? `These four numbers add up to ${g.sum}.` : `Total so far: ${vals.reduce((t, v) => t + v.value, 0)} of ${g.sum}.`;
      });
      const show = (errors) => {
        for (const f of fieldsOf(sec)) {
          const box = main.querySelector(`[data-key="${f.key}"]`);
          box.classList.toggle('bad', Boolean(errors[f.key]));
          box.querySelector('.msg').textContent = errors[f.key] || '';
        }
      };
      for (const f of fieldsOf(sec)) {
        const input = main.querySelector('#i-' + f.key), ns = main.querySelector('#n-' + f.key);
        input.addEventListener('input', () => { ses.entries[f.key] = input.value; persist(); sums(); });
        if (ns) ns.addEventListener('change', () => { ses.entries[f.key] = ns.checked ? 'NS' : ''; input.value = ''; input.disabled = ns.checked; persist(); });
      }
      sums();
      if (ses.showErrors) { show(sectionErrors(sec)); ses.showErrors = false; }
      main.querySelector('#back').addEventListener('click', () => { if (n === 0) return go('intro'); ses.page = n - 1; go('entry'); });
      main.querySelector('#f').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const errors = sectionErrors(sec), count = Object.keys(errors).length;
        show(errors);
        err.hidden = !count;
        if (count) {
          err.textContent = count === 1 ? 'One entry needs correcting.' : `${count} entries need correcting.`;
          const firstBad = main.querySelector('.field.bad input[type="text"]');
          if (firstBad) firstBad.focus();
          return;
        }
        if (n === form.length - 1) return go('confirm');
        ses.page = n + 1; go('entry');
      });
    },

    async confirm() {
      if (!state.session || !(await loadForm())) return signOut();
      const ses = state.session;
      const firstBad = form.findIndex((sec) => Object.keys(sectionErrors(sec)).length);
      if (firstBad >= 0) { ses.page = firstBad; ses.showErrors = true; return go('entry'); }
      main.innerHTML = '<section class="ui mid"><p>Checking your entries…</p></section>';
      const r = await call('/check', { method: 'POST', token: state.token, body: { entries: allEntries() } });
      if (r.status === 401) return signOut();
      if (!r.ok || !r.data.ok) {
        const keys = Object.keys((r.data && r.data.errors) || {});
        if (!keys.length) { toast(r.data.message || 'Something went wrong. Please try again.'); ses.page = form.length - 1; return go('entry'); }
        ses.page = Math.max(0, form.findIndex((sec) => fieldsOf(sec).some((f) => keys.includes(f.key)))); ses.showErrors = true;
        return go('entry');
      }
      review = r.data;
      const warned = new Set(review.warnings.map((w) => w.section));
      const text = (f) => (ses.entries[f.key] === 'NS' ? 'Not scored' : esc(String(ses.entries[f.key]).trim()));
      const sections = form.map((sec, i) => `<div class="t7-sec"><h2>${esc(sec.name)}</h2><button class="btn link" data-edit="${i}">Change</button></div>
        ${warned.has(sec.id) ? `<p class="t7-warn">${esc(review.warnings.find((w) => w.section === sec.id).message)}</p>` : ''}
        <table class="t7-review">${sec.groups.map((g) => `${sec.groups.length > 1 ? `<tr><th colspan="2" scope="colgroup">${esc(g.title)}</th></tr>` : ''}${g.fields.map((f) => `<tr><td>${esc(f.label)}</td><td class="num">${text(f)}</td></tr>`).join('')}`).join('')}</table>
        ${sec.id === 'DISC' ? `<p class="t7-where">From these answers, your DISC report should show: Foundational style <b>${esc(review.disc.foundational)}</b>; Environmental style <b>${esc(review.disc.environmental)}</b>; Differential <b>${review.disc.differential}</b>. If your report shows something different, choose Change and check the eight numbers.</p>` : ''}`).join('');
      main.innerHTML = `<section class="ui cardbox mid">
        <h1>Check your entries</h1>
        <p>Compare each number with your reports. Choose Change beside any report to correct it.</p>
        ${review.warnings.length ? `<p class="t7-warn"><b>${review.warnings.length === 1 ? 'One report needs' : 'Some reports need'} a second look.</b> An overall score does not match the scores entered with it. This usually means one number was mistyped.</p>` : ''}
        ${sections}
        ${review.enough ? '' : '<p class="err">Too many scores are marked Not scored to work out a profile. Please check your seven reports and enter the scores they show.</p>'}
        <p class="err" id="err" hidden></p>
        <div class="row between"><button class="btn" id="back">Back</button><button class="btn primary" id="make" ${review.enough ? '' : 'disabled'}>${review.warnings.length ? 'These are right: create my report' : 'Create my report'}</button></div></section>`;
      main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { ses.page = Number(b.dataset.edit); go('entry'); }));
      main.querySelector('#back').addEventListener('click', () => { ses.page = form.length - 1; go('entry'); });
      const make = main.querySelector('#make'), err = main.querySelector('#err');
      make.addEventListener('click', async () => {
        busy(make, true); make.textContent = 'Creating your report…';
        const s = await call('/submit', { method: 'POST', token: state.token, body: { name: ses.name, email: ses.email, entries: allEntries() } });
        if (s.status === 401) return signOut();
        if (!s.ok) { busy(make, false); make.textContent = 'Create my report'; err.textContent = s.data.message || 'Something went wrong. Please try again.'; err.hidden = false; return; }
        reportHtml = s.data.html; reportInfo = { emailed: s.data.emailed, email: s.data.email, note: s.data.note };
        try { sessionStorage.setItem(KEY + ':report', reportHtml); sessionStorage.setItem(KEY + ':info', JSON.stringify(reportInfo)); } catch (e) { /* optional */ }
        go('report');
      });
    },

    report() {
      if (!reportHtml) return go(state.session ? 'entry' : 'gate');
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
        <form id="f" novalidate>
          <div class="field"><label for="pw">Administrator password</label><input id="pw" type="password" autocomplete="current-password"></div>
          <p class="err" id="err" hidden></p>
          <div class="row between"><button class="btn" type="button" id="back">Back</button><button class="btn primary" type="submit">Sign in</button></div>
        </form></section>`;
      const err = main.querySelector('#err');
      main.querySelector('#back').addEventListener('click', leaveAdmin);
      main.querySelector('#f').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const r = await call('/admin/login', { method: 'POST', body: { password: main.querySelector('#pw').value } });
        if (!r.ok) { err.textContent = r.data.message || 'That password is not right.'; err.hidden = false; return; }
        adminToken = r.data.token;
        try { sessionStorage.setItem(KEY + ':admin', adminToken); } catch (e) { /* optional */ }
        admin = { data: null, sample: '' };
        render();
      });
    },

    async admin() {
      if (!admin.data) {
        main.innerHTML = '<section class="ui mid"><p>Loading…</p></section>';
        const r = await call('/admin/state', { token: adminToken });
        if (!r.ok) { adminToken = ''; try { sessionStorage.removeItem(KEY + ':admin'); } catch (e) { /* optional */ } return render(); }
        admin.data = r.data;
      }
      const s = admin.data.settings;
      main.innerHTML = `<section class="ui mid"><div class="row between"><h1>Admin page</h1><button class="btn" id="out">Sign out</button></div>
        <div class="cardbox"><h2>Password and email</h2>
          ${s.participantPassword ? '' : `<p class="notice">${NAME} is closed until you save a participant password.</p>`}
          <form id="f" novalidate>
            <div class="field"><label for="pp">Participant password</label><input id="pp" type="text" autocomplete="off" maxlength="64" value="${esc(s.participantPassword)}"><span class="hint">Give this to participants. Capital letters do not matter.</span></div>
            <div class="field"><label for="ae">Administrator email</label><input id="ae" type="email" maxlength="254" value="${esc(s.adminEmail)}"><span class="hint">A copy of every report is sent here. Reports are sent from ${esc(admin.data.fromEmail || '')}.</span></div>
            <p class="err" id="err" hidden></p>
            <button class="btn primary" type="submit">Save</button>
          </form></div>
        <div class="cardbox" style="margin-top:1rem"><h2>Sample report</h2>
          <p>The sample uses the scores printed on the seven assessments' own sample reports. Participants' entries are never stored, so there is nothing else to see here.</p>
          <div class="row"><button class="btn primary" id="send">Send me a sample report</button><button class="btn" id="view-sample">View a sample report here</button></div>
          <p class="hint" id="sent"></p></div></section>
        ${admin.sample ? `<article class="paper" style="margin-top:1rem">${admin.sample}</article>` : ''}`;
      main.querySelector('#out').addEventListener('click', () => { adminToken = ''; try { sessionStorage.removeItem(KEY + ':admin'); } catch (e) { /* optional */ } leaveAdmin(); });
      const err = main.querySelector('#err');
      main.querySelector('#f').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const body = { participantPassword: main.querySelector('#pp').value, adminEmail: main.querySelector('#ae').value };
        const r = await call('/admin/settings', { method: 'PUT', token: adminToken, body });
        if (!r.ok) { err.textContent = r.data.message || 'Could not save.'; err.hidden = false; return; }
        admin.data = null; toast('Saved.'); render();
      });
      const send = main.querySelector('#send'), sent = main.querySelector('#sent');
      send.addEventListener('click', async () => {
        busy(send, true); sent.textContent = 'Sending…';
        const r = await call('/admin/test-email', { method: 'POST', token: adminToken });
        busy(send, false);
        sent.textContent = r.data.message || (r.ok ? 'Sent.' : 'The sample could not be sent.');
      });
      main.querySelector('#view-sample').addEventListener('click', async () => {
        const r = await call('/admin/sample', { token: adminToken });
        if (!r.ok) return toast(r.data.message || 'Could not load the sample.');
        admin.sample = r.data.html; render();
      });
    },
  };

  function leaveAdmin() { history.replaceState(null, '', location.pathname); render(); }
  function render() {
    if (location.hash === '#admin') return adminToken ? VIEWS.admin() : VIEWS.adminLogin();
    (VIEWS[state.view] || VIEWS.gate)();
  }
  window.addEventListener('hashchange', render);
  if (isNewVisit()) lock();
  if (state.view === 'report' && !reportHtml) state.view = state.session ? 'entry' : 'gate';
  if (!state.token) state.view = 'gate';
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) { lock(); render(); } });
  render();
})();

// DISC assessment front end (live site). Talks to /api/disc/*.
// The browser never learns which option belongs to which style; scoring happens on the server.
(() => {
  const API = '/api/disc';
  const KEY = 'eim-disc-v1';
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
  let bank = null;       // { items, frameTags } from the server
  let reportHtml = '';   // last report, kept for this tab only
  let reportInfo = null;
  try { reportHtml = sessionStorage.getItem(KEY + ':report') || ''; reportInfo = JSON.parse(sessionStorage.getItem(KEY + ':info') || 'null'); } catch (e) { /* optional */ }
  let adminToken = '';
  try { adminToken = sessionStorage.getItem(KEY + ':admin') || ''; } catch (e) { /* optional */ }
  let admin = { tab: 'access', filter: 'all', data: null };

  let toastTimer;
  const toast = (msg) => { toastEl.textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 3200); };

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
    bank.byId = Object.fromEntries(bank.items.map((it) => [it.id, it]));
    return true;
  }

  const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };

  const VIEWS = {
    gate() {
      main.innerHTML = `<section class="ui cardbox narrow">
        <h1>Welcome</h1>
        <p>Enter the password your facilitator gave you to begin the DISC Assessment.</p>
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
        state.session = {
          name, email,
          order: shuffle(bank.items.map((it) => it.id)),
          opt: Object.fromEntries(bank.items.map((it) => [it.id, shuffle([0, 1, 2, 3])])),
          answers: {}, idx: 0,
        };
        go('intro');
      });
    },

    intro() {
      main.innerHTML = `<section class="ui cardbox mid">
        <h1>Before you start</h1>
        <ol>
          <li>There are 80 questions. Each has four options.</li>
          <li>Choose the <b>one</b> option that is most like you.</li>
          <li>Each question carries a tag. <span class="qtag">Natural preference</span> asks what you would do when the choice is entirely yours. <span class="qtag role">Current role</span> asks what you actually do in your present job.</li>
          <li>Some questions resemble each other under the two tags. They ask about different things, so answer each one on its own.</li>
          <li>There are no right or wrong answers, and no style is better than another. Go with your first honest response.</li>
          <li>Allow about 20 to 25 minutes. You can go back and change an answer at any time before you finish.</li>
        </ol>
        <button class="btn primary" id="start">Start the assessment</button></section>`;
      main.querySelector('#start').addEventListener('click', () => go('quiz'));
    },

    async quiz() {
      const s = state.session;
      if (!s) return go('gate');
      if (!bank) {
        main.innerHTML = '<section class="ui mid"><p>Loading your questions…</p></section>';
        if (!(await loadBank())) return signOut();
      }
      const total = s.order.length;
      const it = bank.byId[s.order[s.idx]];
      if (!it) { state.session = null; return go('details'); }
      const role = it.frame === 'environmental';
      const answered = Object.keys(s.answers).length;
      const picked = s.answers[it.id];
      const last = s.idx === total - 1;
      const opts = s.opt[it.id]
        .map((k, i) => `<button class="opt" role="radio" aria-checked="${picked === k}" data-k="${k}"><span class="k">${'ABCD'[i]}</span><span>${esc(it.options.find((o) => o.k === k).text)}</span></button>`)
        .join('');
      main.innerHTML = `<section class="ui mid">
        <div class="progress" aria-live="polite"><div class="count">Question ${s.idx + 1} of ${total} · ${answered} answered</div><div class="bar"><span style="width:${(answered / total) * 100}%"></span></div></div>
        <div class="cardbox">
          <span class="qtag${role ? ' role' : ''}">${esc(bank.frameTags[it.frame])}</span>
          <p class="qframe">${role ? 'What you actually do in your present job.' : 'What you would do when the choice is entirely yours.'}</p>
          <h2 id="stem">${esc(it.stem)}</h2>
          <div class="options" role="radiogroup" aria-labelledby="stem">${opts}</div>
        </div>
        <div class="row between" style="margin-top:1rem">
          <button class="btn" id="back" ${s.idx === 0 ? 'disabled' : ''}>Back</button>
          ${last ? `<button class="btn primary" id="finish" ${answered === total ? '' : 'disabled'}>See my results</button>` : `<button class="btn" id="next" ${picked === undefined ? 'disabled' : ''}>Next</button>`}
        </div>
        <p class="err" id="err" style="margin-top:0.75rem" ${last && answered < total ? '' : 'hidden'}>Some questions are not answered yet. Use Back to find them.</p>
      </section>`;
      main.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => {
        s.answers[it.id] = Number(b.dataset.k);
        if (!last) s.idx += 1;
        persist(); render();
      }));
      main.querySelector('#back').addEventListener('click', () => { s.idx = Math.max(0, s.idx - 1); persist(); render(); });
      const next = main.querySelector('#next');
      if (next) next.addEventListener('click', () => { s.idx += 1; persist(); render(); });
      const fin = main.querySelector('#finish');
      if (fin) fin.addEventListener('click', async () => {
        busy(fin, true, 'Preparing your report…');
        const r = await call('/submit', { method: 'POST', token: state.token, body: { name: s.name, email: s.email, answers: s.answers } });
        if (r.status === 401) return signOut();
        if (!r.ok) {
          busy(fin, false, 'See my results');
          const err = main.querySelector('#err');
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
      const tabs = `<div class="tabs" role="tablist">${[['access', 'Password and email'], ['questions', 'Questions']]
        .map(([k, label]) => `<button class="btn" role="tab" aria-selected="${admin.tab === k}" data-tab="${k}">${label}</button>`).join('')}</div>`;
      let body = '';
      if (admin.tab === 'access') {
        body = `${d.settings.participantPassword ? '' : '<div class="notice">The assessment is closed until you save a participant password here.</div>'}
        <form id="f" class="cardbox" novalidate>
          <div class="field"><label for="ppw">Participant password</label><input id="ppw" type="text" value="${esc(d.settings.participantPassword)}" autocomplete="off" maxlength="64"><span class="hint">Everyone taking the assessment uses this one password. Capital letters do not matter. Change it between programs if you wish.</span></div>
          <div class="field"><label for="aem">Administrator email</label><input id="aem" type="email" value="${esc(d.settings.adminEmail)}" autocomplete="off" maxlength="254"><span class="hint">A copy of every report is sent here, and replies from participants come here. Reports are sent from ${esc(d.fromEmail || '')}.</span></div>
          <p class="err" id="err" hidden></p>
          <div class="row"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" id="test">Send me a sample report</button></div>
          <p class="hint" style="margin-top:0.75rem">The sample report goes to the saved administrator email. Use it to check that the PDF and email are working.</p>
        </form>
        <p class="hint" style="margin-top:1rem">To change the administrator password itself, edit the ADMIN_PASSWORD secret in the Cloudflare dashboard.</p>`;
      } else {
        const list = d.items.filter((it) => admin.filter === 'all' || it.frame === admin.filter).map((it) => {
          const rows = it.options.map((o) => `<div class="optrow"><span class="badge" title="${esc(d.letterNames[o.letter])}">${o.letter}</span><input type="text" data-opt="${o.letter}" aria-label="${esc(d.letterNames[o.letter])} option" maxlength="220" value="${esc(o.text)}"></div>`).join('');
          return `<details class="qitem" data-id="${it.id}"><summary><b>${it.id}</b><span>${esc(it.stem)}${it.edited ? '<span class="edited">Edited</span>' : ''}</span></summary>
            <div class="body"><p class="hint">${esc(d.frameTags[it.frame])} question. Each option belongs to the style shown beside it.</p>
            <div class="field"><label for="stem-${it.id}">Opening line</label><textarea id="stem-${it.id}" data-stem maxlength="300">${esc(it.stem)}</textarea></div>
            ${rows}
            <div class="row" style="margin-top:0.75rem"><button class="btn primary" data-save>Save question</button>${it.edited ? '<button class="btn" data-restore>Restore original wording</button>' : ''}</div></div></details>`;
        }).join('');
        body = `<div class="notice">Editing a question here changes the online assessment only. The printed booklet and its answer key need to be reissued to match.</div>
          <div class="field" style="max-width:16rem"><label for="flt">Show</label><select id="flt"><option value="all">All 80 questions</option><option value="foundational">${esc(d.frameTags.foundational)} (F)</option><option value="environmental">${esc(d.frameTags.environmental)} (E)</option></select></div>${list}`;
      }
      main.innerHTML = `<section class="ui mid"><div class="row between"><h1>Admin page</h1><button class="btn" id="out">Sign out</button></div>${tabs}${body}</section>`;
      main.querySelector('#out').addEventListener('click', () => { adminToken = ''; admin.data = null; try { sessionStorage.removeItem(KEY + ':admin'); } catch (e) { /* optional */ } leaveAdmin(); });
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
        const test = main.querySelector('#test');
        test.addEventListener('click', async () => {
          busy(test, true, 'Sending…');
          const r = await call('/admin/test-email', { method: 'POST', token: adminToken });
          busy(test, false, 'Send me a sample report');
          if (expired(r)) return;
          const okSend = r.ok && r.data.ok;
          err.textContent = okSend ? '' : `Not sent. ${r.data.message || ''} ${r.data.code ? '(' + r.data.code + ')' : ''}`; err.hidden = okSend;
          if (okSend) toast(r.data.message);
        });
      } else {
        const flt = main.querySelector('#flt');
        flt.value = admin.filter;
        flt.addEventListener('change', () => { admin.filter = flt.value; render(); });
        main.querySelectorAll('.qitem').forEach((el) => {
          const id = el.dataset.id;
          el.querySelector('[data-save]').addEventListener('click', async () => {
            const stem = el.querySelector('[data-stem]').value.trim();
            const options = Object.fromEntries([...el.querySelectorAll('[data-opt]')].map((i) => [i.dataset.opt, i.value.trim()]));
            const r = await call('/admin/question', { method: 'PUT', token: adminToken, body: { id, stem, options } });
            if (expired(r)) return;
            if (!r.ok) return toast(r.data.message || 'Could not save.');
            admin.data = null; toast(`${id} saved`); render();
          });
          const restore = el.querySelector('[data-restore]');
          if (restore) restore.addEventListener('click', async () => {
            const r = await call('/admin/question?id=' + encodeURIComponent(id), { method: 'DELETE', token: adminToken });
            if (expired(r)) return;
            admin.data = null; toast(`${id} restored`); render();
          });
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

  document.addEventListener('keydown', (ev) => {
    if (isAdminRoute() || state.view !== 'quiz' || ev.target.matches('input, textarea, select') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const i = '1234'.indexOf(ev.key) >= 0 ? '1234'.indexOf(ev.key) : 'abcd'.indexOf(ev.key.toLowerCase());
    const btns = main.querySelectorAll('.opt');
    if (i >= 0 && btns[i]) btns[i].click();
  });
  window.addEventListener('hashchange', render);
  if (isNewVisit()) lock();
  if (state.view === 'report' && !reportHtml) state.view = state.session ? 'quiz' : 'gate';
  if (state.view !== 'gate' && !state.token) state.view = 'gate';
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) { lock(); render(); } });
  render();
})();

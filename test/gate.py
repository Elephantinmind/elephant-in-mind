"""Password-first check for every assessment page.
Start the local site first (node test/dev-server.mjs), then run: python3 test/gate.py
A new visit must always begin at the password screen; a reload in the same tab stays signed in;
a saved, unfinished attempt is offered back only after the password."""
import asyncio, json, sys, urllib.request
from playwright.async_api import async_playwright
B = 'http://localhost:8787'
APPS = ['disc', 'eidi', 'pcni', 'ctpsi', 'ptmi', 'cami', 'scpi', 'trials']
OUT = 'test/out'

def api(path, method='GET', body=None, token=None):
    req = urllib.request.Request(B + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})})
    with urllib.request.urlopen(req) as r: return json.loads(r.read())

async def answer_something(pg, app):
    """Give at least one answer on the working screen, whatever kind it is."""
    if app == 'disc':
        await pg.click('.opt >> nth=1'); return 'option'
    if app == 'trials':
        box = pg.locator('main input').first
        await box.fill('3'); await box.blur(); return 'number'
    for sel in ['main [role=radio]', 'main input[type=radio]', 'main .opt', 'main button[data-v]', 'main button[data-k]']:
        if await pg.locator(sel).count():
            await pg.locator(sel).first.click(); return sel
    raise AssertionError('no answer control found on ' + app)

async def sign_in(pg):
    await pg.wait_for_selector('#pw'); await pg.fill('#pw', 'class1'); await pg.click('button[type=submit]')

async def run(app, browser, results):
    def ok(label, cond):
        results.append((app, label, bool(cond)))
        if not cond: print('  FAIL', app, label)
    tok = api(f'/api/{app}/admin/login', 'POST', {'password': 'devpass'})['token']
    api(f'/api/{app}/admin/settings', 'PUT', {'participantPassword': 'Class1', 'adminEmail': 'disc.assessment.report@gmail.com'}, tok)
    ctx = await browser.new_context(viewport={'width': 1100, 'height': 820})
    pg = await ctx.new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    url = f'{B}/{app}/'
    # 1. first visit: password first
    await pg.goto(url); await pg.wait_for_selector('#pw'); ok('first visit shows the password screen', True)
    await sign_in(pg); await pg.wait_for_selector('#nm'); ok('password leads to the details screen', True)
    # 2. reload in the same tab stays signed in
    await pg.reload(); await pg.wait_for_selector('#nm'); ok('reload on details stays signed in', not await pg.is_visible('#pw'))
    # 3. leaving before giving details, then coming back: password again, then details
    await pg.goto(B + '/'); await pg.goto(url); await pg.wait_for_selector('#pw'); ok('coming back (no attempt yet) asks for the password', True)
    await sign_in(pg); await pg.wait_for_selector('#nm')
    await pg.fill('#nm', 'Jordan Rivera'); await pg.fill('#em', 'jordan@example.com'); await pg.click('button[type=submit]')
    await pg.wait_for_selector('#start, #go')
    # 4. leaving on the instructions screen: password, welcome back, continue -> instructions
    await pg.goto(B + '/'); await pg.goto(url); await pg.wait_for_selector('#pw'); ok('coming back from the instructions asks for the password', True)
    await sign_in(pg); await pg.wait_for_selector('#cont'); ok('welcome back names the participant', 'Jordan Rivera' in await pg.inner_text('main'))
    if app == 'disc': await pg.screenshot(path=OUT + '/welcome-back.png')
    await pg.click('#cont'); await pg.wait_for_selector('#start, #go'); ok('continue (nothing answered) returns to the instructions', True)
    await pg.click('#start, #go'); await pg.wait_for_timeout(300)
    how = await answer_something(pg, app); await pg.wait_for_timeout(200)
    saved = await pg.evaluate(f"JSON.parse(localStorage.getItem('eim-{app}-v1')).session")
    n_before = len(saved.get('answers') or saved.get('entries') or {})
    ok(f'an answer was saved ({how})', n_before >= 1)
    # 5. reload mid-assessment keeps the place without a password
    await pg.reload(); await pg.wait_for_timeout(400); ok('reload mid-assessment needs no password', not await pg.is_visible('#pw') and not await pg.is_visible('#cont'))
    # 6. new tab in the same browser (what the owner saw): password first, then resume with answers kept
    pg2 = await ctx.new_page(); await pg2.goto(url); await pg2.wait_for_selector('#pw'); ok('new tab with a saved attempt asks for the password', True)
    await pg2.fill('#pw', 'wrong'); await pg2.click('button[type=submit]'); await pg2.wait_for_selector('#err:not([hidden])'); ok('wrong password is refused', await pg2.is_visible('#pw'))
    await sign_in(pg2); await pg2.wait_for_selector('#cont'); await pg2.click('#cont'); await pg2.wait_for_timeout(400)
    s2 = await pg2.evaluate(f"JSON.parse(localStorage.getItem('eim-{app}-v1'))")
    ok('continue returns to the working screen', s2['view'] == ('entry' if app == 'trials' else 'quiz'))
    ok('answers are kept', len(s2['session'].get('answers') or s2['session'].get('entries') or {}) == n_before)
    ok('working screen is showing', not await pg2.is_visible('#pw') and not await pg2.is_visible('#nm'))
    # 7. start again clears the saved attempt
    await pg2.goto(B + '/'); await pg2.goto(url); await sign_in(pg2); await pg2.wait_for_selector('#fresh'); await pg2.click('#fresh'); await pg2.wait_for_selector('#nm')
    ok('start again shows empty details', await pg2.input_value('#nm') == '')
    ok('start again removes the saved attempt', await pg2.evaluate(f"JSON.parse(localStorage.getItem('eim-{app}-v1')).session") is None)
    # 8. page restored from the back/forward cache locks too
    await pg2.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))"); await pg2.wait_for_selector('#pw'); ok('restored page asks for the password', True)
    await ctx.close()
    # 9. a browser that still holds state written by the old version (signed in, part-way, no mark)
    ctx = await browser.new_context(); pg = await ctx.new_page()
    await pg.goto(B + '/404-seed')
    old = {'view': 'details', 'token': 'old.token.value', 'session': None}
    await pg.evaluate(f"localStorage.setItem('eim-{app}-v1', {json.dumps(json.dumps(old))})")
    await pg.goto(url); await pg.wait_for_selector('#pw'); ok('state left by the old version asks for the password', not await pg.is_visible('#nm'))
    old = {'view': 'report', 'token': 'old.token.value', 'session': {'name': 'Old Person', 'email': 'o@example.com', 'answers': {'x': 1}, 'entries': {'x': 1}, 'page': 0, 'idx': 0, 'order': [], 'opt': {}}}
    await pg.evaluate(f"localStorage.setItem('eim-{app}-v1', {json.dumps(json.dumps(old))})")
    await pg.goto(url); await sign_in(pg); await pg.wait_for_selector('#nm'); ok('an attempt already sent in is not offered again', not await pg.is_visible('#cont'))
    # 10. admin page still opens on its own sign-in
    await pg.goto(url + '#admin'); await pg.wait_for_selector('text=Administrator sign-in'); ok('admin sign-in still shows', True)
    await ctx.close()
    ok('no browser errors', not [e for e in errs if '401' not in e and '404' not in e])
    if [e for e in errs if '401' not in e and '404' not in e]: print('  errors', app, errs[:5])

async def main():
    results = []
    async with async_playwright() as p:
        b = await p.chromium.launch(channel='chrome')
        for app in (sys.argv[1:] or APPS):
            try: await run(app, b, results)
            except Exception as e: results.append((app, 'RUN STOPPED: ' + str(e).splitlines()[0][:160], False)); print('  STOP', app, str(e).splitlines()[0][:200])
        await b.close()
    bad = [r for r in results if not r[2]]
    for app in dict.fromkeys(r[0] for r in results):
        rs = [r for r in results if r[0] == app]; print(f'{app}: {sum(r[2] for r in rs)}/{len(rs)} passed')
    print('ALL PASSED' if not bad else f'{len(bad)} FAILED: {bad}')
asyncio.run(main())

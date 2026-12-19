"""Browser run-through of the live site against the local dev server."""
import asyncio, subprocess, time, sys
from playwright.async_api import async_playwright
B = 'http://localhost:8787'
async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch(channel='chrome')
        pg = await b.new_page(viewport={'width': 1100, 'height': 820})
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(B + '/'); assert await pg.is_visible('text=Welcome to Elephant in Mind')
        assert not await pg.is_visible('text=Start the DISC Assessment'), 'welcome notice should come first'
        await pg.screenshot(path='test/out/welcome.png')
        await pg.click('#continue'); assert await pg.is_visible('text=Start the DISC Assessment')
        assert await pg.is_visible('text=If you have questions, please reach out at')
        await pg.screenshot(path='test/out/landing.png')
        await pg.click('a.tile-link'); await pg.wait_for_selector('#pw')
        await pg.fill('#pw', 'anything'); await pg.click('button[type=submit]'); await pg.wait_for_selector('#err:not([hidden])')
        print('closed message:', await pg.inner_text('#err'))
        # administrator sets things up
        await pg.click('.foot a'); await pg.wait_for_selector('#apw')
        await pg.fill('#apw', 'wrong'); await pg.click('button[type=submit]'); await pg.wait_for_selector('#err:not([hidden])')
        await pg.fill('#apw', 'devpass'); await pg.click('button[type=submit]'); await pg.wait_for_selector('#ppw')
        assert await pg.is_visible('.notice'), 'closed notice expected'
        await pg.fill('#ppw', 'Class1'); await pg.click('button[type=submit]'); await pg.wait_for_selector('#toast:not(:empty)')
        await pg.click('#test'); await pg.wait_for_function("document.getElementById('toast').textContent.includes('sample report')")
        await pg.click('[data-tab=questions]'); await pg.click('.qitem >> nth=0 >> summary')
        await pg.fill('.qitem >> nth=0 >> [data-stem]', 'Edited for the test:'); await pg.click('.qitem >> nth=0 >> [data-save]')
        await pg.wait_for_selector('.qitem >> nth=0 >> .edited'); await pg.screenshot(path='test/out/admin.png')
        await pg.click('.qitem >> nth=0 >> summary'); await pg.click('.qitem >> nth=0 >> [data-restore]'); await pg.wait_for_function("!document.querySelector('.qitem .edited')")
        await pg.click('#out'); await pg.wait_for_selector('#pw')
        # participant
        await pg.fill('#pw', 'class1'); await pg.click('button[type=submit]'); await pg.wait_for_selector('#nm')
        await pg.fill('#nm', 'Jordan Rivera'); await pg.fill('#em', 'jordan@example.com'); await pg.click('button[type=submit]'); await pg.click('#start')
        seen = set()
        for k in range(80):
            seen.add(await pg.inner_text('#stem'))
            if k == 40: await pg.reload(); await pg.wait_for_selector('#stem')   # progress survives a refresh
            await pg.click('.opt >> nth=1')
        assert len(seen) == 80, len(seen)
        await pg.screenshot(path='test/out/quiz_last.png')
        await pg.click('#finish'); await pg.wait_for_selector('.paper')
        print('toolbar:', (await pg.inner_text('.toolbar p'))[:120])
        print('tiles:', ' | '.join((await pg.inner_text('.paper .tiles')).split('\n')))
        assert await pg.evaluate("document.querySelector('.paper .logo').naturalWidth") > 0, 'logo must load'
        await pg.screenshot(path='test/out/report.png')
        await pg.reload(); assert await pg.is_visible('.paper'), 'report survives a refresh in the same tab'
        await pg.emulate_media(media='print'); await pg.pdf(path='test/out/site_print.pdf', format='Letter', print_background=True, prefer_css_page_size=True)
        await pg.emulate_media(media='screen'); await pg.set_viewport_size({'width': 390, 'height': 800})
        print('phone scrollWidth', await pg.evaluate('document.documentElement.scrollWidth'))
        await pg.click('#done'); await pg.click('#done'); await pg.wait_for_selector('#pw')
        r = await pg.goto(B + '/nothing-here'); print('404 page status', r.status)
        # server-made print document -> PDF, as Browser Run would do it
        await pg.goto('file:///home/claude/work/elephant-in-mind/test/out/report.html'); await pg.evaluate('document.fonts.ready')
        await pg.pdf(path='test/out/server_report.pdf', format='Letter', print_background=True, prefer_css_page_size=True, display_header_footer=True, header_template='<span></span>', footer_template='<span></span>')
        await b.close()
    print('console errors:', [e for e in errs if '404' not in e])
srv = subprocess.Popen(['node', 'test/dev-server.mjs'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
time.sleep(1.5)
try:
    asyncio.run(main())
finally:
    srv.terminate(); out = srv.communicate()[0]; print('--- server log ---'); print(out[-600:])

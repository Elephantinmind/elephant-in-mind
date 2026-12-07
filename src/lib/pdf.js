// Turns a complete HTML document into a PDF using Cloudflare Browser Run.

const footer = (left) =>
  '<div style="font-family:Inter,Arial,sans-serif;font-size:7px;color:#5a625d;width:100%;' +
  'padding:0 0.7in;display:flex;justify-content:space-between;">' +
  `<span>${left}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;

/** Returns a Uint8Array of PDF bytes. Throws if the browser binding is missing or rendering fails. */
export async function renderPdf(env, html, footerLeft) {
  if (typeof env.PDF_RENDERER === 'function') return env.PDF_RENDERER(html, footerLeft); // test hook
  if (!env.BROWSER) throw Object.assign(new Error('Browser binding is not configured'), { code: 'E_NO_BROWSER' });
  const { default: puppeteer } = await import('@cloudflare/puppeteer');
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({
      format: 'Letter',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: footer(footerLeft),
    });
    return new Uint8Array(pdf);
  } finally {
    await browser.close();
  }
}

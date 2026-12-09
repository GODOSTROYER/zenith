const { chromium } = require('playwright');
const OUT = '/home/user/zenith/docs/audit/2026-12-09/shots/ai-analysis';
const repos = JSON.parse(process.env.LIST);
(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 1400 }, deviceScaleFactor: 1 });
  await page.goto('http://localhost:3400/platform/source', { waitUntil: 'networkidle' });
  await page.screenshot({ path: `${OUT}/00-source-page.png`, fullPage: true });
  const inputs = await page.$$eval('input', els => els.map(e => ({ name: e.name, ph: e.placeholder, label: e.getAttribute('aria-label') })));
  console.log('inputs', JSON.stringify(inputs));
  let i = 1;
  for (const [slug, full] of repos) {
    await page.goto('http://localhost:3400/platform/source', { waitUntil: 'networkidle' });
    const box = page.locator('input').first();
    await box.fill(full);
    const respP = page.waitForResponse(r => r.url().includes('/github/inspect'), { timeout: 90000 }).catch(() => null);
    await page.getByRole('button', { name: 'Inspect source' }).click();
    const resp = await respP;
    await page.waitForTimeout(800);
    await page.evaluate(() => { for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 20 && getComputedStyle(el).overflowY.match(/auto|scroll/)) el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(300);
    const status = resp ? resp.status() : 'none';
    console.log(slug, full, 'HTTP', status);
    await page.screenshot({ path: `${OUT}/${String(i).padStart(2,'0')}-inspect-${slug}.png`, fullPage: true });
    i++;
  }
  // error cases: nonexistent repo and malformed input
  for (const [slug, full] of [['missing-repo', 'octocat/this-repo-does-not-exist-zz'], ['bad-input', 'not a repo']]) {
    await page.goto('http://localhost:3400/platform/source', { waitUntil: 'networkidle' });
    await page.locator('input').first().fill(full);
    const respP = page.waitForResponse(r => r.url().includes('/github/inspect'), { timeout: 60000 }).catch(() => null);
    const btn = page.getByRole('button', { name: 'Inspect source' });
    if (await btn.isEnabled()) await btn.click();
    const resp = await respP; await page.waitForTimeout(800);
    await page.evaluate(() => { for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 20 && getComputedStyle(el).overflowY.match(/auto|scroll/)) el.scrollTop = el.scrollHeight; });
    console.log(slug, 'HTTP', resp ? resp.status() : 'none', resp ? (await resp.text()).slice(0, 300) : '');
    await page.screenshot({ path: `${OUT}/${String(i).padStart(2,'0')}-error-${slug}.png`, fullPage: true }); i++;
  }
  await page.goto('http://localhost:3400/platform/coding-agent', { waitUntil: 'networkidle' });
  await page.screenshot({ path: `${OUT}/${String(i).padStart(2,'0')}-coding-agent-page.png`, fullPage: true });
  await b.close();
})();

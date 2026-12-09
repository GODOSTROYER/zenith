const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.goto('http://localhost:3400/platform/coding-agent', { waitUntil: 'networkidle' });
  await page.getByLabel('Repository (owner/name)').fill('gothinkster/golang-gin-realworld-example-app');
  const r = page.waitForResponse(x => x.url().includes('/coding-agent/runs') && x.request().method() === 'POST', { timeout: 60000 }).catch(() => null);
  await page.getByRole('button', { name: 'Start run' }).click();
  const resp = await r; await page.waitForTimeout(1000);
  console.log('HTTP', resp && resp.status(), resp && (await resp.text()).slice(0, 400));
  await page.screenshot({ path: '/home/user/zenith/docs/audit/2026-12-09/shots/ai-analysis/14-coding-agent-start-no-key.png' });
  await b.close();
})();

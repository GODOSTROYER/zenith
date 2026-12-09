const { chromium } = require('playwright');
const D='/home/user/zenith/docs/audit/2026-12-09/shots/deploy-modes-cost/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('console', m => { if (m.type()==='error') console.log('CONSOLE', m.text().slice(0,200)); });
  await p.goto('http://localhost:3400/p/atlas', { waitUntil: 'networkidle' });
  await p.getByRole('combobox', { name: 'Environment' }).first().click();
  await p.getByRole('option', { name: /production/ }).click();
  await p.waitForTimeout(1500);
  await p.getByRole('button', { name: /pending/i }).first().click();
  await p.waitForTimeout(1500);
  const panel = p.getByLabel('Changes and deployment');
  // scroll to per-resource list
  await panel.getByText('Added · 15').scrollIntoViewIfNeeded();
  await p.screenshot({ path: D+'04-review-per-resource-cost.png' });
  await p.getByLabel(/Type production to confirm/).fill('production');
  await p.getByRole('button', { name: /Request approval for production/ }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: D+'05-request-approval.png' });
  await p.getByRole('button', { name: /Request approval for production/ }).click();
  await p.waitForTimeout(3000);
  await p.screenshot({ path: D+'06-after-request.png' });
  console.log('URL', p.url());
  console.log((await p.locator('main').innerText()).slice(0,1500));
  await b.close();
})();

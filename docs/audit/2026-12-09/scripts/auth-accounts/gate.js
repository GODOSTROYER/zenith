const { chromium, SHOTS, BASE, mailLink } = require('./lib');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage();
  const m = await mailLink('mallory@zenith.test'); const link = m.links.find(l => /verify/.test(l)); console.log('confirm link redirect_to:', new URL(link).searchParams.get('redirect_to'));
  await p.goto(link); await p.waitForLoadState('networkidle'); console.log('after confirm:', p.url());
  await p.goto(BASE + '/login'); await p.getByLabel('Email').fill('mallory@zenith.test'); await p.getByLabel('Password', { exact: true }).fill('mallory-pass-2026!');
  await p.locator('button[type=submit]').click(); await p.waitForTimeout(3000); console.log('after login:', p.url());
  await p.goto(BASE + '/overview'); await p.waitForLoadState('networkidle'); console.log('/overview ->', p.url());
  await p.screenshot({ path: SHOTS + 'waitlist-gate-mallory.png' });
  const r = await p.evaluate(async () => { const x = await fetch('/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'mallory ws' }) }); return x.status + ' ' + (await x.text()).slice(0, 160); });
  console.log('POST /api/workspace as mallory:', r);
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

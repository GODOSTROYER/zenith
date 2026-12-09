const { chromium, SHOTS, BASE } = require('./lib');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1200 }, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/alice-state.json' });
  const p = await ctx.newPage();
  p.on('response', r => { if (r.url().includes('revoke')) r.text().then(t => console.log('REVOKE', r.status(), t.slice(0, 300))); });
  await p.goto(BASE + '/integrations'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(2000);
  const rv = p.getByRole('button', { name: /^Revoke/ });
  console.log('revoke buttons', await rv.count(), JSON.stringify(await rv.allInnerTexts()));
  await p.screenshot({ path: SHOTS + 'alice-11-integrations-linked-agents.png', fullPage: true });
  await rv.first().click(); await p.waitForTimeout(1000);
  const confirm = p.getByRole('dialog').getByRole('button', { name: /Revoke/ });
  if (await confirm.count()) await confirm.first().click();
  await p.waitForTimeout(2500);
  await p.screenshot({ path: SHOTS + 'alice-12-after-revoke.png', fullPage: true });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

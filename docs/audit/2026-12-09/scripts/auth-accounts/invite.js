const { chromium, SHOTS, BASE } = require('./lib');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/alice-state.json' });
  const p = await ctx.newPage();
  p.on('response', r => { if (r.url().includes('/api/workspace/invites')) r.text().then(t => console.log('INVITE', r.status(), t.slice(0, 400))); });
  await p.goto(BASE + '/workspace'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1500);
  await p.getByLabel('Email address').fill('bob@zenith.test');
  await p.getByRole('combobox', { name: 'Workspace role' }).click(); await p.getByRole('option', { name: /^Viewer/ }).click();
  await p.getByRole('button', { name: 'Create invitation' }).click();
  await p.waitForTimeout(3000);
  await p.screenshot({ path: SHOTS + 'alice-06-invite.png', fullPage: true });
  const link = await p.getByLabel('Link to share').inputValue().catch(() => null); console.log('link', link);
  require('fs').writeFileSync('/tmp/claude-0/s/360814980127/scratchpad/e2e/invite-link.txt', link || '');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

const { chromium, SHOTS, BASE } = require('./lib'); const fs = require('fs');
const [prefix] = process.argv.slice(2); const st = '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, storageState: st });
  const p = await ctx.newPage();
  p.on('response', r => { if (r.url().includes('/accept')) r.text().then(t => console.log('ACCEPT', r.status(), t.slice(0, 300))); });
  await p.goto(fs.readFileSync('/tmp/claude-0/s/360814980127/scratchpad/e2e/invite-link.txt', 'utf8')); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1500);
  console.log('page:', (await p.locator('main').innerText()).slice(0, 400).replace(/\n+/g, ' | '));
  console.log('buttons', JSON.stringify(await p.getByRole('button').allInnerTexts()));
  const acc = p.getByRole('button', { name: /^Accept|Join/ });
  if (await acc.count()) { await acc.first().click(); await p.waitForTimeout(3000); }
  await p.screenshot({ path: SHOTS + prefix + '-08-invite.png' });
  console.log('url', p.url());
  await ctx.storageState({ path: st }); await b.close();
})().catch(e => { console.error(e); process.exit(1); });

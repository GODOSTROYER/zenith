const { chromium, SHOTS, BASE } = require('./lib'); const totp = require('./totp'); const fs = require('fs');
const [prefix] = process.argv.slice(2); const st = '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, storageState: st });
  const p = await ctx.newPage();
  await p.goto(BASE + '/account/mfa/enrol'); await p.waitForLoadState('networkidle');
  await p.getByRole('button', { name: 'Set up authenticator' }).click(); await p.waitForTimeout(2000);
  const secret = await p.locator('#mfa-setup-key').inputValue(); fs.writeFileSync('/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-totp.txt', secret);
  await p.locator('#mfa-code').fill(totp(secret));
  await p.screenshot({ path: SHOTS + prefix + '-07-mfa-enrol.png' });
  await p.getByRole('button', { name: 'Verify authenticator' }).click(); await p.waitForTimeout(3000); await p.waitForLoadState('networkidle');
  console.log('after verify url', p.url());
  await ctx.storageState({ path: st }); await b.close();
})().catch(e => { console.error(e); process.exit(1); });

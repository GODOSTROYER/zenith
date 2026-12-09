const { chromium, SHOTS, BASE } = require('./lib');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/eve-state.json' });
  const p = await ctx.newPage(); await p.goto(BASE + '/overview'); await p.waitForLoadState('networkidle');
  const before = (await ctx.cookies()).filter(c => c.domain.includes('localhost')).map(c => c.name + '=' + c.value).join('; ');
  require('fs').writeFileSync('/tmp/claude-0/s/360814980127/scratchpad/e2e/eve-cookie-before-signout.txt', before);
  const r = await p.evaluate(async () => (await fetch('/auth/signout', { method: 'POST' })).status);
  console.log('signout status', r);
  await p.goto(BASE + '/overview'); console.log('after signout, /overview ->', p.url());
  await b.close();
})();

const { chromium, SHOTS, BASE } = require('./lib');
const [shot] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1100, height: 500 }, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/alice-state.json' });
  await ctx.route('http://evil.example/**', r => r.fulfill({ contentType: 'text/html', body: '<h1 style="font-family:sans-serif">evil.example — attacker page (intercepted locally by the audit)</h1><p id=u></p><script>u.textContent=location.href</script>' }));
  const p = await ctx.newPage(); const chain = [];
  p.on('response', r => { if ([301,302,303,307,308].includes(r.status())) chain.push(r.status() + ' ' + r.url() + ' -> ' + r.headers()['location']); });
  await p.goto(BASE + '/login?next=' + encodeURIComponent('/.//evil.example')).catch(e => console.log('nav err', e.message));
  await p.waitForTimeout(1500); console.log(chain.join('\n')); console.log('final URL:', p.url());
  await p.screenshot({ path: SHOTS + shot + '.png' }); await b.close();
})();

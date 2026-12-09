const { chromium, SHOTS, BASE } = require('./lib');
const [prefix, code, shot] = process.argv.slice(2); const st = '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1300 }, storageState: st });
  const p = await ctx.newPage();
  p.on('response', r => { if (r.url().includes('/link/approve')) r.text().then(t => console.log('APPROVE', r.status(), t.slice(0, 300))); });
  await p.goto(BASE + '/agent/link?code=' + code); await p.waitForLoadState('networkidle'); await p.waitForTimeout(2000);
  await p.getByRole('button', { name: 'Select all current projects' }).click();
  await p.screenshot({ path: SHOTS + shot + '.png', fullPage: true });
  const btns = await p.getByRole('button').allInnerTexts(); console.log('buttons', JSON.stringify(btns.filter(x => x.trim())));
  await p.getByRole('button', { name: /^Approve/ }).click(); await p.waitForTimeout(3000);
  console.log('after:', (await p.locator('main').innerText()).slice(0, 300).replace(/\n+/g, ' | '));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

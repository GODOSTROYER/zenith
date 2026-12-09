const { chromium, SHOTS, BASE } = require('./lib');
const [prefix] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json' });
  const p = await ctx.newPage();
  await p.goto(BASE + '/onboarding?step=2'); await p.waitForLoadState('networkidle');
  await p.getByText('Explore a simulation').first().click();
  await p.waitForTimeout(500);
  const btn = p.getByRole('button', { name: /Choose a provider|Continue|Next/ }).last(); console.log('btn', await btn.innerText()); await btn.click();
  await p.waitForTimeout(3000); await p.waitForLoadState('networkidle');
  console.log('url', p.url()); console.log('buttons', JSON.stringify(await p.getByRole('button').allInnerTexts()));
  console.log((await p.locator('main').innerText()).slice(0, 600).replace(/\n+/g, ' | '));
  const cont = p.getByRole('button', { name: /Create|Use this|Continue/ });
  if (await cont.count()) { console.log('clicking', await cont.first().innerText()); await cont.first().click(); await p.waitForTimeout(4000); await p.waitForLoadState('networkidle'); }
  console.log('url2', p.url());
  await p.screenshot({ path: SHOTS + prefix + '-05-onboarding-done.png' });
  await ctx.storageState({ path: '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

const { chromium, SHOTS, BASE } = require('./lib');
const [prefix, wsName] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json' });
  const p = await ctx.newPage();
  await p.goto(BASE + '/onboarding'); await p.waitForLoadState('networkidle');
  await p.getByLabel('Workspace name').fill(wsName);
  await p.getByRole('button', { name: 'Create workspace' }).click();
  await p.waitForTimeout(3000); await p.waitForLoadState('networkidle');
  await p.screenshot({ path: SHOTS + prefix + '-04-onboarding-step2.png' });
  console.log('url', p.url()); console.log((await p.locator('main').innerText()).slice(0, 900).replace(/\n+/g, ' | '));
  console.log('buttons', JSON.stringify(await p.getByRole('button').allInnerTexts()));
  await ctx.storageState({ path: '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

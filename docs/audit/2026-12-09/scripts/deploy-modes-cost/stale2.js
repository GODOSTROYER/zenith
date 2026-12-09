const { chromium } = require('playwright');
const D='/home/user/zenith/docs/audit/2026-12-09/shots/deploy-modes-cost/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('request', r => { if (r.url().includes('/api/')) console.log('REQ', r.url().replace('http://localhost:3400','')); });
  await p.goto('http://localhost:3400/p/atlas/deploys?deployment=dep-4', { waitUntil: 'domcontentloaded' });
  let shot=false;
  for (let i=0;i<40;i++) {
    await p.waitForTimeout(300);
    const h = await p.locator('main h2, main [class*=text-lg]').first().innerText().catch(()=> '');
    const hdr = (await p.locator('main').innerText().catch(()=> '')).match(/(Succeeded|Verifying|Applying)\s*\nr3\nSimulation/);
    console.log(i, hdr && hdr[1]);
    if (hdr && hdr[1]==='Verifying' && !shot) { await p.screenshot({ path: D+'08-stale-verifying-master.png' }); shot=true; }
  }
  await b.close();
})();

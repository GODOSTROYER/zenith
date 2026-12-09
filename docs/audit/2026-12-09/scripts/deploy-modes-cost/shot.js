// usage: node shot.js <url> <name> [fullPage]
const { chromium } = require('playwright');
(async () => {
  const [url, name, full] = process.argv.slice(2);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://localhost:3400' + url, { waitUntil: 'networkidle' }).catch(()=>{});
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `/home/user/zenith/docs/audit/2026-12-09/shots/deploy-modes-cost/${name}.png`, fullPage: !!full });
  console.log((await p.innerText('body')).slice(0, 2500));
  await b.close();
})();

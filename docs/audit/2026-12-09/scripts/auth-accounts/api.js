// usage: node api.js <prefix> METHOD path [jsonBody] [header=value...]
const { request } = require('playwright'); const BASE = 'http://localhost:3400';
(async () => {
  const [prefix, method, path, body, ...hs] = process.argv.slice(2);
  const ctx = await request.newContext({ baseURL: BASE, storageState: '/tmp/claude-0/s/360814980127/scratchpad/e2e/' + prefix + '-state.json' });
  const headers = { origin: BASE, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  for (const h of hs) { const i = h.indexOf('='); headers[h.slice(0, i)] = h.slice(i + 1); }
  const r = await ctx.fetch(path, { method, headers, data: body && body !== '-' ? body : undefined, maxRedirects: 0 });
  console.log(prefix, method, path, '->', r.status(), (await r.text()).slice(0, 260).replace(/\n/g, ' '));
  await ctx.dispose();
})();

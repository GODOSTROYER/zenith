const { chromium } = require('playwright');
const SHOTS = '/home/user/zenith/docs/audit/2026-12-09/shots/auth-accounts/';
const BASE = 'http://localhost:3400';
async function mailLink(to) {
  for (let i = 0; i < 30; i++) {
    const r = await (await fetch('http://127.0.0.1:54324/api/v1/search?query=' + encodeURIComponent('to:' + to))).json();
    if (r.messages && r.messages.length) {
      const m = await (await fetch('http://127.0.0.1:54324/api/v1/message/' + r.messages[0].ID)).json();
      const links = (m.HTML || m.Text).match(/https?:\/\/[^"'\s<>]+/g).map(s => s.replace(/&amp;/g, '&'));
      return { subject: m.Subject, links };
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('no mail for ' + to);
}
module.exports = { chromium, SHOTS, BASE, mailLink };

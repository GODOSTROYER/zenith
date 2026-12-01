// Loopback-only server for the test page: serves the page and files under assets/, nothing else.
import { createServer } from 'node:http';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const types = { '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

export async function serve(root, page) {
  const base = realpathSync(join(root, 'assets')) + sep;
  const server = createServer((req, res) => {
    const fail = (code) => {
      res.statusCode = code;
      res.end();
    };
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return fail(403);
    let path;
    try {
      path = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      return fail(400);
    }
    if (path === '/') {
      res.setHeader('content-type', 'text/html');
      return res.end(page);
    }
    const type = types[extname(path).toLowerCase()];
    if (!type || path.includes('\0') || path.split(/[\/]/).some((part) => part.startsWith('.'))) return fail(404);
    const target = resolve(root, '.' + path);
    if (!target.startsWith(base) || !existsSync(target)) return fail(404);
    // Links must not lead outside assets/ either.
    const real = realpathSync(target);
    if (!real.startsWith(base) || !statSync(real).isFile()) return fail(404);
    res.setHeader('content-type', type);
    res.end(readFileSync(real));
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  return server;
}

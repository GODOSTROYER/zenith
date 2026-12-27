/**
 * The private beta canary app. It stores nothing, calls nothing and needs no secret or package.
 *
 *   GET /        200, a page that names the revision
 *   GET /health  200 {"status":"ok"} while the process is serving
 *
 * The revision is the text in the REVISION file beside this one, so it comes from the image that is running and not from an
 * environment variable somebody could change. Every answer carries it in `x-zenith-canary-revision`; the page also carries it
 * in a <meta> tag, for a proxy that drops unknown headers. Without a valid REVISION file the app does not start.
 *
 * Environment: PORT (8080), HOST (0.0.0.0).
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";

const REVISION = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,95}$/;

export function readRevision(file = new URL("./REVISION", import.meta.url)) {
  const revision = readFileSync(file, "utf8").trim();
  if (!REVISION.test(revision)) throw new Error("REVISION must hold one label: letters, digits, dot, dash, underscore or @, at most 96 characters.");
  return revision;
}

export function createApp(revision) {
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="zenith-canary-revision" content="${revision}">
<title>Zenith canary</title>
</head>
<body><h1>Zenith canary</h1><p>Revision: ${revision}</p></body>
</html>
`;
  return http.createServer((req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body), "cache-control": "no-store", "x-content-type-options": "nosniff", "x-zenith-canary-revision": revision });
      res.end(body);
    };
    const path = (req.url ?? "/").split("?")[0];
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "application/json", '{"error":"method_not_allowed"}');
    if (path === "/") return send(200, "text/html; charset=utf-8", page);
    if (path === "/health") return send(200, "application/json", '{"status":"ok"}');
    return send(404, "application/json", '{"error":"not_found"}');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const revision = readRevision();
  const port = Number(process.env.PORT || 8080);
  const server = createApp(revision);
  const log = (event) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), app: "zenith-canary", event, revision })}\n`);
  server.listen(port, process.env.HOST ?? "0.0.0.0", () => log("listening"));
  // A steady line, so the telemetry record can match logs to this revision.
  setInterval(() => log("alive"), 60_000).unref();
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { log("shutdown"); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5_000).unref(); });
}

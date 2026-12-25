/** A real local HTTPS server with certificates from a throwaway certificate authority (openssl). */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { X509Certificate } from "node:crypto";

export const opensslOk = spawnSync("openssl", ["version"], { stdio: "ignore" }).status === 0;

export interface Issued { key: string; cert: string; serial: string }

export class TestAuthority {
  private readonly dir = mkdtempSync(path.join(os.tmpdir(), "zenith-test-ca-"));
  readonly ca: string;
  private n = 0;

  constructor() {
    this.openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Zenith test authority");
    this.ca = readFileSync(this.file("ca.pem"), "utf8");
  }
  private file(name: string): string {
    return path.join(this.dir, name);
  }
  private openssl(...args: string[]): void {
    const r = spawnSync("openssl", args, { cwd: this.dir, stdio: "pipe" });
    if (r.status !== 0) throw new Error(`openssl failed: ${r.stderr.toString()}`);
  }
  issue(host: string, over: { expired?: boolean } = {}): Issued {
    const id = `leaf${++this.n}`;
    writeFileSync(this.file(`${id}.ext`), `subjectAltName=DNS:${host}\n`);
    this.openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${id}.key`, "-out", `${id}.csr`, "-subj", `/CN=${host}`);
    const validity = over.expired ? ["-not_before", "20200101000000Z", "-not_after", "20200201000000Z"] : ["-days", "2"];
    if (over.expired) {
      // `x509 -req` takes explicit dates only in newer releases; `ca` has always taken them.
      writeFileSync(this.file("index.txt"), "");
      writeFileSync(this.file("ca.cnf"), "[ca]\ndefault_ca=d\n[d]\ndatabase=index.txt\nnew_certs_dir=.\nserial=serial\ndefault_md=sha256\npolicy=p\n[p]\ncommonName=supplied\n");
      writeFileSync(this.file("serial"), "0E\n");
      this.openssl("ca", "-batch", "-config", "ca.cnf", "-cert", "ca.pem", "-keyfile", "ca.key", "-in", `${id}.csr`, "-out", `${id}.pem`, "-startdate", "200101000000Z", "-enddate", "200201000000Z", "-extfile", `${id}.ext`, "-notext");
    } else this.openssl("x509", "-req", "-in", `${id}.csr`, "-CA", "ca.pem", "-CAkey", "ca.key", "-set_serial", String(1000 + this.n), "-out", `${id}.pem`, "-extfile", `${id}.ext`, ...validity);
    const cert = readFileSync(this.file(`${id}.pem`), "utf8");
    return { key: readFileSync(this.file(`${id}.key`), "utf8"), cert, serial: new X509Certificate(cert).serialNumber };
  }
  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export interface Answer { status: number; headers?: Record<string, string>; body: string }

export class LocalHttps {
  answer: Answer = { status: 200, body: "ok" };
  readonly requests: { host?: string; url?: string }[] = [];
  private constructor(private readonly server: https.Server, readonly port: number) {}
  static async start(issued: Issued): Promise<LocalHttps> {
    const holder: { self?: LocalHttps } = {};
    const server = https.createServer({ key: issued.key, cert: issued.cert }, (req, res) => {
      const self = holder.self!;
      self.requests.push({ host: req.headers.host, url: req.url });
      res.writeHead(self.answer.status, self.answer.headers).end(self.answer.body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return (holder.self = new LocalHttps(server, (server.address() as AddressInfo).port));
  }
  present(issued: Issued): void {
    this.server.setSecureContext({ key: issued.key, cert: issued.cert });
  }
  stop(): Promise<void> {
    return new Promise((r) => this.server.close(() => r()));
  }
}

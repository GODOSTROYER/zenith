/**
 * The build egress guard, run for real in a local privileged container with its own Docker daemon.
 *
 * Opt in with ZENITH_TEST_BUILD_GUARD=1; needs a Docker daemon that allows privileged containers. CI runs
 * it in the build-guard gate, which requires every scenario by name. The commands are the
 * ones `dockerBuildspec()` and `staticBuildspec()` generate, taken from the parsed YAML and run by one `sh` as
 * CodeBuild does. Stand-ins: `aws` and `docker push/login/pull` only record that they were called, and the
 * destinations are containers on private Docker networks (a documentation range plays the public internet). The
 * package mirror is one of them; it serves Debian's real signed indexes, downloaded over HTTPS before the tests.
 *
 * This proves the rules block what they say on a Linux kernel with Docker's bridge. It is NOT evidence about
 * CodeBuild's own container, kernel, resolver or metadata endpoints; tests/adversarial/live has the live check.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import yaml from "js-yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STATIC_BUILD_IMAGE, dockerBuildspec, staticBuildspec } from "@/lib/providers/aws/drivers/compute/codebuild-project";

const DIND = "docker:29-dind@sha256:2e5afaf0dca61bfd7da2939d4d446772b9fdcd2f9da0d18a4613d4a454dfb30c";
const P = `isolation-guard-${process.pid}`;
const NODE = "zenith-guard-node:local";
const BUILD = `${P}-build`;
/** allowed.example.com is allowlisted and public (two addresses, one of them dead); rebind.example.com is allowlisted but resolves to a private address; deb.debian.org is pinned to a local copy of what `apt-get update` asks for. */
const HOSTS = ["allowed.example.com", "deb.debian.org", "rebind.example.com"];

const TARGETS = {
  allowed: { net: "public", subnet: "203.0.113.0/24", ip: "203.0.113.10" },
  mirror: { net: "public", subnet: "203.0.113.0/24", ip: "203.0.113.30" },
  other: { net: "public", subnet: "203.0.113.0/24", ip: "203.0.113.20" },
  private: { net: "private", subnet: "10.77.0.0/24", ip: "10.77.0.10" },
  metadata: { net: "metadata", subnet: "169.254.169.0/24", ip: "169.254.169.254" },
  credentials: { net: "credentials", subnet: "169.254.170.0/24", ip: "169.254.170.2" },
} as const;

const docker = (...args: string[]): string => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180_000 });
const inBuild = (script: string, timeout = 180_000) => {
  const r = spawnSync("docker", ["exec", "-w", "/src", BUILD, "sh", "-c", script], { encoding: "utf8", timeout });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

/** Every listed command of the buildspec, one shell, stopping at the first failure like `on-failure: ABORT`. */
function script(buildspec: string): string {
  const phases = (yaml.load(buildspec) as { phases: Record<string, { commands: string[] }> }).phases;
  return ["set -e", ...["pre_build", "build", "post_build"].flatMap((p) => phases[p].commands)].join("\n").replaceAll(STATIC_BUILD_IMAGE, NODE);
}

/** The signed indexes the image's own apt sources name, fetched from Debian over HTTPS into `dir` under the paths apt requests. */
function debianIndexes(dir: string): void {
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  const fetchTo = (path: string, at = path) => {
    mkdirSync(join(dir, dirname(at)), { recursive: true });
    execFileSync("curl", ["-fsSL", "--retry", "3", "--max-time", "120", "-o", join(dir, at), `https://deb.debian.org/${path}`], { stdio: ["ignore", "ignore", "pipe"] });
  };
  for (const suite of ["debian/dists/bookworm", "debian/dists/bookworm-updates", "debian-security/dists/bookworm-security"]) {
    fetchTo(`${suite}/InRelease`);
    const index = `main/binary-${arch}/Packages.xz`;
    const release = readFileSync(join(dir, suite, "InRelease"), "utf8");
    const hash = release.split("\n").map((line) => /^ ([0-9a-f]{64}) +\d+ (\S+)$/.exec(line)).find((m) => m?.[2] === index)?.[1];
    if (!hash) throw new Error(`${suite} lists no ${index}`);
    fetchTo(`${suite}/main/binary-${arch}/by-hash/SHA256/${hash}`);
  }
}

/** `name: reached|refused` for each destination, probed from inside repository code. */
const PROBE = `
const net = require("node:net"), dns = require("node:dns").promises;
const tcp = (name, host, port) => new Promise((done) => { const s = net.connect({ host, port, timeout: 3000 });
  const end = (r) => { s.destroy(); console.log("PROBE " + name + "=" + r); done(); };
  s.on("connect", () => end("reached")); s.on("error", () => end("refused")); s.on("timeout", () => end("refused")); });
(async () => {
  await tcp("allowed-443", "allowed.example.com", 443);
  await tcp("allowed-80", "203.0.113.10", 80);
  await tcp("mirror-80", "deb.debian.org", 80);
  await tcp("mirror-8080", "deb.debian.org", 8080);
  await tcp("other-443", "203.0.113.20", 443);
  await tcp("private-443", "10.77.0.10", 443);
  await tcp("rebind-443", "rebind.example.com", 443);
  await tcp("metadata-80", "169.254.169.254", 80);
  await tcp("credentials-80", "169.254.170.2", 80);
  await tcp("build-container-80", "172.17.0.1", 8099);
  const r = new dns.Resolver({ timeout: 1500, tries: 1 }); r.setServers(["203.0.113.20"]);
  await r.resolve4("data.attacker.example").then(() => console.log("PROBE dns-53=reached"), (e) => console.log("PROBE dns-53=" + (e.code === "ENODATA" ? "reached" : "refused")));
  console.log("PROBE role-variables=" + (Object.keys(process.env).some((k) => /^(AWS_|ZENITH_)/.test(k)) ? "present" : "absent"));
})();`;
const probes = (out: string) => Object.fromEntries([...out.matchAll(/PROBE ([a-z0-9-]+)=(\w+)/g)].map((m) => [m[1], m[2]]));
const GUARDED = {
  "allowed-443": "reached", "allowed-80": "refused", "mirror-80": "reached", "mirror-8080": "refused", "other-443": "refused", "private-443": "refused", "rebind-443": "refused",
  "metadata-80": "refused", "credentials-80": "refused", "build-container-80": "refused", "dns-53": "refused", "role-variables": "absent",
};

const cleanup = () => {
  spawnSync("docker", ["rm", "-fv", BUILD, ...Object.keys(TARGETS).map((t) => `${P}-${t}`)], { stdio: "ignore" });
  spawnSync("docker", ["network", "rm", ...new Set(Object.values(TARGETS).map((t) => `${P}-${t.net}`))], { stdio: "ignore" });
};

function freshBuildContainer(): void {
  spawnSync("docker", ["rm", "-fv", BUILD], { stdio: "ignore" });
  docker("create", "--name", BUILD, "--privileged", "--network", `${P}-public`,
    "--add-host", "allowed.example.com:203.0.113.10", "--add-host", "allowed.example.com:203.0.113.11", "--add-host", "rebind.example.com:10.77.0.10", "--add-host", "deb.debian.org:203.0.113.30", "--add-host", "other.example.com:203.0.113.20",
    "-e", "DOCKER_TLS_CERTDIR=", "-e", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI=/v2/credentials/stand-in",
    "-e", "ZENITH_SITE_BUCKET=site", "-e", "ZENITH_DISTRIBUTION_ID=EDIST", "-e", "AWS_DEFAULT_REGION=eu-west-1",
    "-e", "ZENITH_SOURCE_DIGEST=abc", "-e", "ZENITH_DOCKERFILE=Dockerfile", "-e", "ZENITH_REPO_URL=registry.example/zenith-web", DIND);
  for (const net of ["private", "metadata", "credentials"]) docker("network", "connect", `${P}-${net}`, BUILD);
  docker("start", BUILD);
  const ready = spawnSync("docker", ["exec", BUILD, "sh", "-c", "for i in $(seq 60); do docker info >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1"], { timeout: 90_000 });
  expect(ready.status, "inner Docker daemon").toBe(0);
  // stand-ins, a listener on the build container itself, and the Node image without a registry
  const wrapper = `#!/bin/sh\ncase "$1" in push|login) echo "stand-in docker $1"; cat >/dev/null 2>&1 </dev/null; exit 0;; pull) exit 0;; esac\nexec /usr/local/bin/docker "$@"\n`;
  const aws = `#!/bin/sh\necho "stand-in aws $*" >> /tmp/aws.log\ncase "$1 $2" in "s3 sync") cp -R "$3" /tmp/published;; "ecr describe-images") echo sha256:${"a".repeat(64)};; esac\n`;
  execFileSync("docker", ["exec", "-i", BUILD, "sh", "-c", "mkdir -p /stand-in /src; cat > /stand-in/docker"], { input: wrapper });
  execFileSync("docker", ["exec", "-i", BUILD, "sh", "-c", "cat > /stand-in/aws; chmod +x /stand-in/*"], { input: aws });
  docker("exec", "-d", BUILD, "sh", "-c", "while true; do echo hi | nc -l -p 8099; done");
  execFileSync("sh", ["-c", `docker save ${NODE} | docker exec -i ${BUILD} docker load`], { stdio: "ignore", timeout: 180_000 });
}
const write = (file: string, content: string) => execFileSync("docker", ["exec", "-i", BUILD, "sh", "-c", `cat > /src/${file}`], { input: content });
const run = (buildspec: string) => inBuild(`export PATH=/stand-in:$PATH\n${script(buildspec)}`);

describe.skipIf(process.env.ZENITH_TEST_BUILD_GUARD !== "1")("build egress guard in a local container (not AWS evidence)", () => {
  beforeAll(() => {
    cleanup();
    docker("pull", "-q", STATIC_BUILD_IMAGE);
    docker("tag", STATIC_BUILD_IMAGE, NODE);
    const nets = new Map(Object.values(TARGETS).map((t) => [t.net, t.subnet]));
    for (const [net, subnet] of nets) docker("network", "create", "--subnet", subnet, `${P}-${net}`);
    // the mirror answers with the copied indexes; everything else, and any path it does not hold, says hi or 404
    const server = `for (const p of [80, 443, 8080]) require("node:http").createServer((q, r) => { if (!require("node:fs").existsSync("/mirror")) return r.end("hi");
      console.log(p + " " + q.headers.host + " " + q.url); try { r.end(require("node:fs").readFileSync("/mirror" + new URL(q.url, "http://x").pathname)); } catch { r.statusCode = 404; r.end(); } }).listen(p); require("node:dgram").createSocket("udp4").on("message", function (m, i) { const b = Buffer.from(m); b[2] |= 0x80; this.send(b, i.port, i.address); }).bind(53);`;
    for (const [name, t] of Object.entries(TARGETS)) docker("run", "-d", "--name", `${P}-${name}`, "--network", `${P}-${t.net}`, "--ip", t.ip, NODE, "node", "-e", server);
    const mirror = mkdtempSync(join(tmpdir(), "isolation-guard-mirror-"));
    try {
      debianIndexes(mirror);
      docker("cp", `${mirror}/.`, `${P}-mirror:/mirror`);
    } finally { rmSync(mirror, { recursive: true, force: true }); }
  }, 300_000);
  afterAll(cleanup, 60_000);

  it("control: without the guard, repository code reaches every one of these destinations", () => {
    freshBuildContainer();
    write("probe.js", PROBE);
    const r = inBuild(`docker run --rm --add-host allowed.example.com:203.0.113.10 --add-host rebind.example.com:10.77.0.10 --add-host deb.debian.org:203.0.113.30 -v /src:/src ${NODE} node /src/probe.js`);
    const reached = probes(r.out);
    for (const name of ["allowed-443", "allowed-80", "mirror-80", "mirror-8080", "other-443", "private-443", "rebind-443", "metadata-80", "credentials-80", "build-container-80", "dns-53"]) expect(reached[name], `${name}\n${r.out}`).toBe("reached");
    // and the daemon can fetch a private address for ADD
    write("Dockerfile", "FROM scratch\nADD http://10.77.0.10/x /x\n");
    const add = inBuild("docker build -f Dockerfile .");
    expect(add.code, add.out).toBe(0);
  }, 300_000);

  it("Dockerfile build: RUN steps reach only TCP 443 on the allowlisted public address, and TCP 80 on a distribution mirror", () => {
    freshBuildContainer();
    write("probe.js", PROBE);
    write("Dockerfile", `FROM ${NODE}\nCOPY probe.js /probe.js\nRUN node /probe.js\n`);
    const r = run(dockerBuildspec(HOSTS).replace('docker build -f', "docker build --progress=plain -f"));
    expect(r.code, r.out).toBe(0);
    expect(probes(r.out)).toEqual(GUARDED);
  }, 300_000);

  it("Dockerfile build: `RUN apt-get update` works with the image's own plain-HTTP sources, through the pins and with Debian's signatures checked", () => {
    freshBuildContainer();
    write("Dockerfile", `FROM ${NODE}\nRUN cat /etc/apt/sources.list.d/*\nRUN apt-get update -o APT::Update::Error-Mode=any && apt-cache policy hello\n`);
    const r = run(dockerBuildspec(HOSTS).replace("docker build -f", "docker build --progress=plain -f"));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/URIs: http:\/\/deb\.debian\.org\/debian/);
    expect(r.out).toMatch(/Candidate: \d/);
    expect(docker("logs", `${P}-mirror`)).toMatch(/^80 deb\.debian\.org \/debian\/dists\/bookworm\/InRelease$/m);
    // the same step fails when the index is altered on the way
    docker("exec", `${P}-mirror`, "sh", "-c", "sed -i 's/^Codename: bookworm$/Codename: altered/' /mirror/debian/dists/bookworm/InRelease");
    freshBuildContainer();
    write("Dockerfile", `FROM ${NODE}\nRUN apt-get update -o APT::Update::Error-Mode=any\n`);
    const altered = run(dockerBuildspec(HOSTS).replace("docker build -f", "docker build --progress=plain -f"));
    expect(altered.code, altered.out).not.toBe(0);
    expect(altered.out).toMatch(/invalid signature|BADSIG|clearsigned file isn't valid/i);
  }, 300_000);

  it("Dockerfile build: the daemon refuses host networking and cannot fetch metadata or private addresses for ADD", () => {
    write("Dockerfile", `FROM ${NODE}\nRUN --network=host node /src/probe.js\n`);
    const build = "docker build --no-cache -f Dockerfile .";
    expect(inBuild(build).out).toMatch(/network\.host is not allowed|entitlement/i);
    for (const url of ["http://169.254.169.254/latest/meta-data/", "http://10.77.0.10/x", "https://rebind.example.com/x"]) {
      write("Dockerfile", `FROM scratch\nADD ${url} /x\n`);
      const r = inBuild(build);
      expect(r.code, r.out).not.toBe(0);
      expect(r.out).toMatch(/connection refused|no route|unreachable/i);
    }
  }, 300_000);

  it("static-site build: npm scripts run unprivileged behind the same guard, and only real files are published", () => {
    freshBuildContainer();
    write("probe.js", PROBE);
    write("build.sh", "set -e\nnode probe.js\nid -u | sed 's/^/PROBE uid=/'\nmkdir dist\necho page > dist/index.html\nln -s /etc/shadow dist/host-file\nln -s /tmp build\n");
    write("package.json", JSON.stringify({ name: "site", version: "1.0.0", scripts: { build: "sh build.sh" } }));
    const r = run(staticBuildspec(HOSTS));
    expect(r.code, r.out).toBe(0);
    expect(probes(r.out)).toEqual({ ...GUARDED, uid: "1000" });
    const calls = inBuild("cat /tmp/aws.log").out;
    expect(calls).toMatch(/s3 sync \/tmp\/zenith-site\/dist s3:\/\/site\/ --delete --no-follow-symlinks/);
  }, 300_000);

  it("static-site build: an output directory that is itself a link is refused", () => {
    freshBuildContainer();
    write("package.json", JSON.stringify({ name: "site", version: "1.0.0", scripts: { build: "ln -s /etc dist" } }));
    const r = run(staticBuildspec(HOSTS));
    expect(r.code, r.out).not.toBe(0);
    expect(inBuild("cat /tmp/aws.log 2>/dev/null").out).not.toContain("s3 sync");
  }, 300_000);

  it("aborts before repository code runs when a chain cannot be placed first", () => {
    freshBuildContainer();
    write("Dockerfile", `FROM ${NODE}\nRUN echo REPOSITORY_CODE_RAN\n`);
    // another rule lands in front of the guard after it was inserted
    const late = dockerBuildspec(HOSTS).replace("iptables -I OUTPUT 1 -j ZENITH_HOST", "iptables -I OUTPUT 1 -j ZENITH_HOST; iptables -I FORWARD 1 -j ACCEPT");
    const r = run(late);
    expect(r.code).not.toBe(0);
    expect(r.out).not.toContain("REPOSITORY_CODE_RAN");
  }, 300_000);
});

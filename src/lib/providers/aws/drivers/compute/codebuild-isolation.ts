/**
 * Egress and metadata guard for CodeBuild source builds (PROD-LIFE-09).
 *
 * CodeBuild runs the build in a privileged container with its own Docker
 * daemon. Code from the repository runs ONLY in child containers of that
 * daemon: Dockerfile `RUN` steps, and the npm steps of a static site. Their
 * traffic is FORWARDED by the privileged container's kernel. The buildspec's
 * own commands and the daemon (image pulls, `ADD <url>`, `docker push`) leave
 * through OUTPUT. The guard is installed before any repository code runs:
 *
 *   FORWARD (repository code)
 *     rejects metadata (169.254.169.254) and the container credentials
 *     endpoint (169.254.170.2), then every private, shared and link-local
 *     range, so a host name that resolves to one is refused too; allows TCP 443
 *     to the addresses the allowlisted names resolved to at build start, and TCP
 *     80 to those of the official Debian, Ubuntu and Alpine mirrors;
 *     rejects everything else, DNS included.
 *   INPUT (repository code → the privileged container itself)
 *     rejects everything arriving from the Docker bridge.
 *   OUTPUT (the daemon and Zenith's own commands)
 *     rejects metadata and the same private ranges; allows the configured
 *     resolvers and the credentials endpoint the AWS CLI needs.
 *
 * and then ABORTS the build if a chain is not the first rule of its hook.
 *
 * DNS, deliberately: repository code gets NO resolver. The allowlisted names
 * are resolved once and pinned into each child container with `--add-host`
 * (`$ZENITH_PINS`), so the build also cannot be handed an address the guard
 * never admitted, and a name lookup cannot carry data out.
 *
 * What stays open, and is written into the profile's `mechanism` text:
 *   - the allowlist is by address, so a host on a shared CDN admits the other
 *     sites on that address, and an allowlisted registry can itself be written to;
 *   - the daemon may pull `FROM` and `ADD` sources from any PUBLIC address;
 *   - the daemon can reach the credentials endpoint, which answers only to a
 *     per-build path that child containers are never given;
 *   - plain HTTP to the distribution mirrors: `apt` and `apk` check the signature
 *     of what they download, but nothing else does, the traffic is readable on the
 *     way, and the match is by address, so other sites on a mirror's CDN address
 *     are reachable on port 80 too. Every other host is TCP 443 only, including
 *     the operator's own additions.
 *
 * The buildspec is the evidence: `hostsFromBuildspec` recovers the allowlist
 * from an executed buildspec so the build adapter can prove the executed text
 * is exactly what Zenith generated for that allowlist.
 */

/** Package registries a typical Dockerfile needs; the operator extends this per pipeline. */
export const DEFAULT_BUILD_EGRESS_HOSTS: readonly string[] = [
  "archive.ubuntu.com",
  "auth.docker.io",
  "deb.debian.org",
  "dl-cdn.alpinelinux.org",
  "files.pythonhosted.org",
  "index.crates.io",
  "proxy.golang.org",
  "production.cloudflare.docker.com",
  "pypi.org",
  "registry-1.docker.io",
  "registry.npmjs.org",
  "repo.maven.apache.org",
  "rubygems.org",
  "security.debian.org",
  "security.ubuntu.com",
  "static.crates.io",
  "sum.golang.org",
];

/**
 * The official mirrors stock Debian, Ubuntu and Alpine images use over plain HTTP. Their package managers check
 * signatures, so port 80 is open to them and to nothing else; an operator's extra host never joins this list.
 */
export const PLAIN_HTTP_MIRRORS: readonly string[] = ["archive.ubuntu.com", "deb.debian.org", "dl-cdn.alpinelinux.org", "security.debian.org", "security.ubuntu.com"];

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** Defaults plus validated extras, lower-cased, de-duplicated, sorted. Throws on anything that is not a plain DNS name. */
export function egressHosts(extra: readonly string[] | undefined): string[] {
  const all = [...DEFAULT_BUILD_EGRESS_HOSTS];
  for (const raw of extra ?? []) {
    const h = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!HOST.test(h)) throw new Error(`isolation.allowedHosts entry ${JSON.stringify(String(raw).slice(0, 60))} is not a plain DNS name.`);
    all.push(h);
  }
  return [...new Set(all)].sort();
}

const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const MARK = "ZENITH_EGRESS_HOSTS=";

const METADATA = ["169.254.169.254", "169.254.170.2"] as const;

/** Never a legitimate destination of a build: RFC 1918, carrier-grade NAT, link-local, "this network" and multicast/reserved. */
export const BUILD_DENIED_RANGES: readonly string[] = ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16", "224.0.0.0/3"];

/** The shell variable holding `--add-host name:address` for every admitted address. */
export const PINNED_HOSTS = "$ZENITH_PINS";

const firstRule = (hook: string, rule: string): string => `test "$(iptables -S ${hook} | sed -n 2p)" = "-A ${hook} ${rule}"`;

/** buildspec `commands:` entries (already YAML-quoted, two-space indented under pre_build). */
export function egressGuardCommands(hosts: readonly string[]): string[] {
  for (const h of hosts) if (!HOST.test(h)) throw new Error("egress host is not a plain DNS name.");
  const cmds = [
    `${MARK}"${hosts.join(" ")}"`,
    'ZENITH_PINS=""',
    // repository code: forwarded by this container's kernel
    "iptables -N ZENITH_EGRESS",
    ...METADATA.map((ip) => `iptables -A ZENITH_EGRESS -d ${ip} -j REJECT`),
    "iptables -A ZENITH_EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT",
    ...BUILD_DENIED_RANGES.map((range) => `iptables -A ZENITH_EGRESS -d ${range} -j REJECT`),
    `for h in $ZENITH_EGRESS_HOSTS; do for ip in $(getent ahostsv4 "$h" | awk '{print $1}' | sort -u); do iptables -A ZENITH_EGRESS -d "$ip" -p tcp --dport 443 -j ACCEPT; case "$h" in ${PLAIN_HTTP_MIRRORS.join("|")}) iptables -A ZENITH_EGRESS -d "$ip" -p tcp --dport 80 -j ACCEPT;; esac; ZENITH_PINS="$ZENITH_PINS --add-host $h:$ip"; done; done`,
    "iptables -A ZENITH_EGRESS -j REJECT",
    "iptables -I FORWARD 1 -j ZENITH_EGRESS",
    "iptables -I INPUT 1 -i docker0 -j REJECT",
    // Docker's default bridge has no IPv6; if forwarding was switched on, close it as a whole
    `test "$(cat /proc/sys/net/ipv6/conf/all/forwarding 2>/dev/null || echo 0)" = 0 || ip6tables -I FORWARD 1 -j REJECT`,
    // the daemon and Zenith's own commands
    "iptables -N ZENITH_HOST",
    "iptables -A ZENITH_HOST -o lo -j RETURN",
    "iptables -A ZENITH_HOST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN",
    `for ns in $(awk '/^nameserver/ {print $2}' /etc/resolv.conf | grep -v :); do iptables -A ZENITH_HOST -d "$ns" -p udp --dport 53 -j RETURN; iptables -A ZENITH_HOST -d "$ns" -p tcp --dport 53 -j RETURN; done`,
    `iptables -A ZENITH_HOST -d ${METADATA[1]} -p tcp --dport 80 -j RETURN`,
    ...BUILD_DENIED_RANGES.map((range) => `iptables -A ZENITH_HOST -d ${range} -j REJECT`),
    "iptables -I OUTPUT 1 -j ZENITH_HOST",
    firstRule("FORWARD", "-j ZENITH_EGRESS"),
    firstRule("OUTPUT", "-j ZENITH_HOST"),
    firstRule("INPUT", "-i docker0 -j REJECT --reject-with icmp-port-unreachable"),
  ];
  return cmds.map((c) => `      - ${quote(c)}`);
}

/** The build context directory an executed Docker buildspec builds from ("." when it builds the root). */
export function contextDirFromBuildspec(buildspec: string | undefined): string {
  const m = typeof buildspec === "string" ? /docker build -f "[$]ZENITH_DOCKERFILE" -t "[$]ZENITH_REPO_URL:src-[$]ZENITH_SOURCE_DIGEST" [$]ZENITH_PINS (?:'([A-Za-z0-9._/-]{1,200})'|[.])\s*$/m.exec(buildspec) : null;
  return m?.[1] ?? ".";
}

/** The allowlist an executed buildspec declares, or undefined when it carries no (single, well-formed) guard. */
export function hostsFromBuildspec(buildspec: string | undefined): string[] | undefined {
  if (typeof buildspec !== "string") return undefined;
  const found = [...buildspec.matchAll(new RegExp(`^      - '${MARK}"([a-z0-9. -]{1,4000})"'$`, "gm"))];
  if (found.length !== 1) return undefined;
  const hosts = found[0][1].split(" ");
  return hosts.every((h) => HOST.test(h)) ? hosts : undefined;
}

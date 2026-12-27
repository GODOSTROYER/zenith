# Beta deployment journal: what the UI can read now

**Deploys → a finished deployment → View deployment log** opens the exact run's journal. **Build step** shows only notes recorded for that run's workflow build step. The view reports a skipped or pending step, empty recent history, or unavailable read separately. For a build that Zenith started in AWS CodeBuild, the journal also holds that build's own output (see below). This API does not run a build, change a deployment, or attest that anything is live.

`GET /api/deployments/:id/logs?view=deployment|build` requires ordinary membership of the selected workspace. Both the deployment lookup and the database read bind the owning workspace and run; the API filters before returning any log text. Responses aren't cached. They show a snapshot of at most 100 recent lines, and `&before=<older>` reads the lines ahead of it; each line is at most 2 KiB. The Postgres path projects only log fields and caps the response at 512 KiB. A file-backed local install inspects up to the last 512 KiB of its shared event file; an incomplete history window is labeled, and a partial trailing record is not rendered. Oversized lines are omitted or clipped after safe formatting. Standard credential shapes are masked, but sanitization is best-effort: do not send secrets to journals in the first place.

**Sources:** the Zenith workflow journal contains written workflow and step notes and, for a CodeBuild build, its output. The local engine journal can contain simulated output. Neither is an application runtime log. Terminal relinking keeps the run ID instead of substituting a service's current runtime log. Existing deploy events continue to drive state and duration; only log-event text uses the same read projection.

## Build output

Reading the journal, or watching the deployment, copies new build output into it. `providerOutput` in the answer says how that went: `not-collected` (no provider build is recorded), `collecting`, `collected`, or `unavailable` with a `providerReason`. A refused read, a throttled one, a revoked connection, a policy refusal and a log that no longer exists are told apart, and lines already copied stay readable.

- **Which build.** The account, region, project and build ID come from the launch Zenith recorded for this workspace and operation. The log group and stream are derived from them. A request cannot name either.
- **Access.** One policy decision for `logs.read`, then one observe-role session limited to `GetLogEvents` on exactly those streams. Reading what was copied needs the same `logs.read` decision, made again for each reader and each read: in the journal, the deployment event stream and the agent tool `zenith_get_logs`. Without it a reader still sees the steps and Zenith's own notes, with the reason the output is missing.
- **Restarts.** Each copied line stores the place that follows it, so collection resumes from the newest line. A second collector's write is refused and it reads the position again.
- **Limits.** The first 1,000 lines or 256 KiB are kept. When a longer build ends, its last 200 lines are added after a line that says some were left out. A line shows at most 2 KB. The complete log stays in CloudWatch for the 30 days its group keeps it.
- **Late lines.** A build counts as finished 30 seconds after its recorded end. Output that CloudWatch receives later than that is not added.
- **Text is untrusted.** Terminal sequences are removed, other control and reordering characters are shown as `\u{…}`, and nothing is turned into markup or a link.
- **Masking is best effort, not a guarantee.** Known credential shapes are masked before a line is stored, including ones split between events and private keys printed over several lines. A secret in any other form is stored and shown. Do not print secrets in a build.

**Evidence:** mocked AWS clients, a local file journal and a stand-in for the Postgres journal. No live build log has been read. Other cloud providers' build output is not collected. An enabled guided AWS profile still holds cloud dispatch regardless of this UI.

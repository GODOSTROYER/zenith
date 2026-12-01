# Brief

- **Film:** Zenith product film, 114 s, 1920x1080, 60 fps, narrated. Sister of the Vakya film.
- **For:** hackathon judges and engineers who run small products on a cloud.
- **One line:** Zenith lifts you above your cloud, so every change is seen, priced and approved before it runs.
- **Feeling:** from dread at street level to calm command overhead. Confident, playful, precise.
- **Wants:** catchy impact-led opening, problem, solution, impact, in-depth visual how-it-works, highlights; less text, more visuals; modern, elegant, vibrant.

## Claims and evidence (nothing else may be claimed)

| Claim | Evidence (repo `GODOSTROYER/zenith`, commit 0284fed) |
| --- | --- |
| Example system $22 -> $30, +$8/mo est., 2 new nodes, 4 new connections, risk low | `src/app/_landing/scenario.ts` run through `diffManifests` on 1 Dec 2026; also the live app's `deploy.plan` |
| Deleting `results`: -$12/mo est., HIGH, 2 connections removed, data destroyed, "This deploy would be refused" | same run; live app screen `assets/ui/changes-cleanup-*.png` (default policy `allowStatefulDeletion: false`) |
| Map, Source, REST API and Navigator act on one typed manifest through one action registry | README, PRODUCT.md |
| Five autonomy levels: observe, plan, approve, bounded, autonomous | PRODUCT.md, `src/lib/domain/types.ts` |
| People and agents share permissions, approvals and the audit trail | README |
| Four deploy phases: prepare, provision, release, verify; durable, streamed | WORKSPACE-TOUR.md |
| Revisions are append-only; rollback restores the definition, never the data | Revisions screen |
| Drift shown against the deployed revision (simulated in the sandbox) | Observe screen |
| Export: manifest, real Terraform (AWS), operations README | README, Export screen |
| LocalStack: real S3 buckets and SQS queues against the local emulator | README providers table |
| Plugin for Claude Code and Codex | `GODOSTROYER/Zenith-plugins` |
| Secrets are references, not values | README |
| Simulated things say "simulated"; costs say "est." | README, Observe screen |

**Labels that must appear:** "est." with money; "Sandbox" on the Live moment; "AWS · Preview" if AWS is shown; "LocalStack" where S3/SQS is claimed.
**Never claim:** customers, savings, uptime, speed, hosted availability, working GCP/Azure/Kubernetes/Oracle, production readiness.

# Integration E2E — integration/prod-2026-12-09 (2026-12-09T19:44:17.349Z)

Auth-on production build (`next start :3400`, local Supabase + Mailpit, mock GitHub preloaded). Account `int-mxgj98b8@example.test`. Raw data: `results.json`, log: `logs/e2e.log`.

| Step | What | Result | Checks | Failures / exact error |
|---|---|---|---|---|
| 1 | Sign up, confirm email (Mailpit), onboarding, workspace | **PASS** | 5/5 | — |
| 2 | API key: TOTP enrol, create in UI, curl 200, revoke in UI, curl 401 | **PASS** | 5/5 | — |
| 3 | Connect GitHub (mock App), list repos, pick a branch, attach to project | **PASS** | 8/8 | — |
| 4 | Source analysis (no model key), deploy plan, Apply to project | **PASS** | 3/3 | — |
| 5 | Placement compare across AWS/GCP/Azure/DigitalOcean/Hetzner/Fly, Use this cloud | **FAIL** | 6/7 | UI table shows rows for all six clouds: {"seenInTable":["Fly"]} |
| 6 | Management modes: manual (OpenTofu download), Zenith-managed (gaps), fully managed (requirements) | **PASS** | 7/7 | — |
| 6b | Setup for step 8 (AAL2): AWS preview connection + production environment | **PASS** | 2/2 | — |
| 7 | Sandbox deploy without MFA step-up (fresh AAL1 session), cost shown and labelled simulated | **FAIL** | 6/7 | success panel shows the deployed cost (not stuck on 'pricing this revision…'): "Simulation complete. 4 added on sandbox · simulated environment. web https://web.example.invalid Copy link simulated Open preview web 1/1 · simulated pricing this revision… Next Add a custom domain Watch the logs Estima |
| 8 | Production-tier action asks for MFA (AAL1 session) | **PASS** | 4/4 | — |
| egress | No browser request left localhost | **PASS** | 1/1 | — |

## Keyless production build (:3401)

| Step | What | Result | Failures |
|---|---|---|---|
| C1 | No keys, no ZENITH_DEMO_MODE → refuses to boot | **PASS** | exit code 1; see logs/server-keyless-refuse.log |
| C2 | Demo mode: banner on / and /overview | **PASS** | — |
| C3 | Demo mode: placement compare with the ephemeral demo signing key | **PASS** | — |
| C4 | Demo mode: one sandbox deploy | **PASS** | — |

Screenshots: `docs/fixes/2026-12-09/shots/integration/` (`NNx-name-desktop.png` 1440×900, `-mobile.png` 390×844, both deviceScaleFactor 2).

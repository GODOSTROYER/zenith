# Slice sessions — playbook for the session lead

You lead one slice of the Zenith UI redesign in your own cloud session. An orchestrator session owns the
integration branch and ten other slices are running at the same time on their own branches. Your job is to
deliver your slice's screens, finished and verified, on your branch — and to stay inside your paths so the
eleven branches merge without conflict.

## 1. Before you write anything

Read, in this order:

1. `docs/redesign/PLAN.md` — all of it. §2 decisions, §4 architecture, §5 stubs and §7 rules are binding.
2. Your brief, `docs/redesign/slices/<your slice>.md`.
3. The section(s) of `docs/redesign/map/*.md` your brief names — the per-screen layout, the data & actions
   table (what is real, what is partial, what is a stub) and the open questions. **Each open question's
   recommended answer is the decision**, unless `PLAN.md` §2 says otherwise.
4. The reference frames for every screen and state in your slice:
   `docs/redesign/reference/screens/<NN>-<slug>[-stateK].{desktop-light,desktop-dark,phone-light,phone-dark}.webp`,
   and the exact copy in `docs/redesign/reference/text/<NN>-<slug>.txt`.
5. What Wave 0 shipped for you to build with: `src/components/ui/` (see its README; live gallery at
   `/redesign-kit` on the dev server), `src/components/{shell,canvas,flow,marks,screens,panels}/` (each has a
   README), `src/lib/view/`, `src/lib/stubs/` (ledger: `docs/redesign/STUBS.md`).

Then set up once: `npm ci`, seed, start one dev server (PLAN §7.7), and confirm the scaffolded placeholders for
your routes or panels render.

**The chrome may still be the old one when you start.** The new top bar / project toolbar (F-shell) and the
canvas with its panel host (F-canvas) are being finished in two foundation sessions in parallel with you. If your
prompt says they are not merged yet: build your screens, logic and tests now against the kit, flows, view models
and stubs that are already in the tree; the orchestrator will message you when the foundation is merged — then
run `git fetch origin claude/stoic-thompson-dqakcz && git merge --no-edit FETCH_HEAD` on your branch and do the
visual comparison under the real chrome (page widths differ once the left rail is gone, so do not sign off a
screen as `verified` before that merge).

## 2. How to run the session

- You are the lead: plan, split, review, integrate. Use the Agent tool to run **at most four workers at a
  time**, each with `model: "opus"`, each with a disjoint set of files inside your slice. Your brief suggests a
  split; adjust it if the code says otherwise. If one worker's output is another's input (a shared piece inside
  your slice), land that piece first, then fan out.
- Give each worker a complete brief: the screens and states, the exact reference file paths, the map section,
  the files it owns, the kit pieces and stubs to use, and the rules in PLAN §7. A worker knows only what you
  tell it.
- **Machine budget is a hard rule (PLAN §7.6)** — an earlier session ran out of resources: one dev server, one
  Chromium at a time (queue screenshot runs; close the browser after each), no parallel test runs, and no
  worker running heavy commands while you run the full typecheck or test suite.
- Workers do not run the full typecheck, the full test suite or their own dev server. They use
  `node scripts/redesign/typecheck-paths.mjs <paths>`, `npx eslint <paths>`, `npx vitest run <paths>` and the
  one dev server you started. You run `npm run typecheck`, `npm run lint` and `npm test` at integration points.
- Review what comes back like a design lead and a code reviewer: open the screen, compare it to the reference
  frame side by side in light and dark at 1440 and 390, click every control, check loading / empty / error /
  viewer-role states, read the diff. Send work back until it is right. If the `ui-polish-guard` skill is
  available, use it for the review.

## 3. Boundaries

- Write only the paths your brief lists. Everything in PLAN §4 marked FROZEN is read-only for you
  (`src/components/{ui,marks,shell,map,canvas,flow,screens}/**`, `src/components/panels/registry.ts`,
  `src/app/globals.css`, stub domains you do not own, other slices' routes and panels).
- The backend is frozen (PLAN D3): no edits under `src/app/api/**` or `src/lib/**` outside
  `src/lib/stubs/<your domains>`, `src/lib/view/<your-slice>-*.ts` and `src/lib/client/<your-slice>-*.ts`,
  except a new read-only route your brief explicitly allows.
- Need something shared that is missing or wrong? Build what you need inside your own folder, add a line under
  "Shared requests" in your progress file (what, where you worked around it, which file should own it), and
  carry on. The orchestrator makes shared changes once, at integration. Do not edit the shared file yourself.
- Never delete or redirect an existing route (PLAN D16). Never weaken or skip a test to get green: a test that
  asserts the old UI for a file you own is yours to rewrite for the new UI.

## 4. Deliverables

1. Every screen and state in your brief, wired to real data where the map says it exists and to the stubs
   where it does not, with the honesty labels of PLAN §5 and D2.
2. Tests under `tests/redesign/<slice>/` for the logic and behaviour you add (pure selectors, URL state,
   keyboard, role gating, stub notices).
3. `docs/redesign/progress/<slice>.md`, kept current, in this shape:

   ```
   # <Slice> — progress
   | # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
   ## Shared requests
   ## Decisions taken (where the map left a choice)
   ## Verification (commands run and results; what was compared visually, in which themes and widths)
   ```
4. `npm run typecheck`, `npm run lint` and `npm test` passing on your branch (report honestly if a failure
   predates you — show that it fails on the base commit too).
5. Commits on your branch, staged by path, pushed. Do not open a pull request.

## 5. When you are done — or blocked

Send one message to the orchestrator session with `send_message` (session id in your prompt): your slice id,
the branch and head commit, the screen status table, the shared requests, anything unverified and why. If you
are blocked on a shared piece for more than a short workaround, send that message early rather than waiting.
After reporting, stay available: the orchestrator may send integration fixes back to you.

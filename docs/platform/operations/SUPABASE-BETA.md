# Supabase setup for the private beta

Written against branch `claude/beta-admission`, commit `4e2ba23`. Source documentation only: no step here has been rehearsed against a live Supabase project, and each live result is **not verified** until the operator records it.

Use one dedicated project for the beta. Keep the connection strings, the service-role key and test sessions out of this repository and chat. Report each step as passed, failed, or not run.

Run the commands from a checkout of the pinned commit with Node 22, `npm ci` done, and the Supabase CLI (or `npx supabase@latest` in place of `supabase`). Steps 2, 8 and 9 read the connection string from the shell, so export it there first:

```bash
export ZENITH_PLATFORM_MIGRATION_URL='<direct or session connection string>'
export SUPABASE_DB_URL="$ZENITH_PLATFORM_MIGRATION_URL"
```

## 1. Collect the values

| Value | Where it goes |
| --- | --- |
| Project URL | `NEXT_PUBLIC_SUPABASE_URL` |
| Publishable key | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Service-role key (server only) | `SUPABASE_SERVICE_ROLE_KEY` |
| Transaction pooler connection string (port 6543) | `SUPABASE_DB_URL` for the installer |
| Direct or session connection string (port 5432) | migrations, `ZENITH_PLATFORM_MIGRATION_URL` |
| Public HTTPS origin of the dashboard | `NEXT_PUBLIC_SITE_URL` |

## 2. Apply migrations, in order

Product and Auth migrations are the files in `supabase/migrations`, applied in filename order by the Supabase CLI. From a checkout of the pinned commit:

```bash
supabase link --project-ref <project-ref>
supabase db push
```

`db push` lists the pending files and asks you to confirm; check the list before you do.

Then bring the separate platform schema up to the same commit over the direct or session connection, and confirm it is current:

```bash
npx tsx scripts/platform/migrate.ts --url "$ZENITH_PLATFORM_MIGRATION_URL"
npx tsx scripts/platform/migrate.ts --url "$ZENITH_PLATFORM_MIGRATION_URL" --status
```

`supabase/migrations/0029_platform_core.sql` is generated from the platform migrations and rewritten in place whenever one is added. A new project gets the whole platform schema from it. An existing project has already recorded that file as applied, so `db push` skips the new version: only `scripts/platform/migrate.ts` upgrades it. Run it on every update, and don't repair or re-apply `0029` by hand.

The application and the migration target must be the same project.

## 3. Register the sign-up hook

Only after step 2. In the dashboard, open **Authentication**, then **Hooks**, add the **Before User Created** hook, choose **Postgres**, and select `public.zenith_before_user_created`. Enable it.

The hook lets a verified Google or GitHub identity create an Auth account. That is not access: the application refuses every account that is not admitted, except the IDs in `ZENITH_WAITLIST_ADMIN_IDS`.

## 4. Site URL and callbacks

- **Authentication**, **URL Configuration**: set the Site URL to the public dashboard origin, and add exactly `<origin>/auth/callback` to the redirect allow list.
- In the GitHub OAuth app, the authorization callback URL is the Supabase provider callback, `https://<project-ref>.supabase.co/auth/v1/callback`, not the dashboard's.

## 5. Provider settings

- Enable the **GitHub** provider with that OAuth app's client ID and secret. Enable **Google** only if you will offer it, with the same Supabase callback in the Google client.
- List the enabled providers in `NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS` (`github`, `google`).
- If email sign-up stays enabled, keep **Confirm email** on. An unconfirmed address is never admitted.
- Anonymous sign-ins stay off.
- Under **Authentication**, **Multi-Factor**, keep TOTP (authenticator app) enrolment and verification enabled.

## 6. Start the dashboard invite-only

Set `ZENITH_BETA_PROFILE=aws-private`, keep `ZENITH_WAITLIST_GATE_ENABLED=1`, and rebuild with the public values from step 1. See [the installer guide](../INSTALLATION.md).

## 7. Create the operator

1. Sign in once on the dashboard with GitHub or Google. No waitlist row is needed for this; the app will show the waiting page.
2. In the Supabase dashboard, open **Authentication**, **Users**, and copy that account's user ID.
3. Set it as `ZENITH_WAITLIST_ADMIN_IDS` in the private installer input and restart. Setting the variable does not create an Auth user.
4. Sign in again and open `<origin>/account/mfa/enrol`. Set up an authenticator and verify a code. A listed operator can open this page with no workspace and no invitation.

## 8. Invite a person

From a trusted shell, with `SUPABASE_DB_URL` exported:

```bash
node scripts/ops/admit-email.mjs --email person@example.com --operator <your user ID>
```

The address is matched exactly after trimming and lower-casing. Repeating the command changes nothing. Add `--revoke` to remove access; it takes effect on the person's next request and removes their queue entry, so a batch approval cannot admit them again. Every change is recorded with the operator ID. Zenith sends no email.

The same control is on `/admin/waitlist` under **Invite by email**. It requires a verified second factor on the operator's session: if a change is refused, verify at `/account/mfa/challenge` and submit it again. The command above needs no second factor.

## 9. Verify

Read-only database checks (nothing is changed and no secret is printed):

```bash
node scripts/ops/supabase-verify.mjs
```

It checks the applied migrations, the hook function and its grants, row level security, and that the anonymous and signed-in roles can read or write no product table. It cannot see whether the hook is registered, so that line always reads not run: confirm step 3 in the dashboard.

Then prove admission end to end with two test accounts, one admitted and one not. Sign each in with a separate browser profile, copy the `Cookie` request header of each into its own private file, and run:

```bash
node scripts/ops/admission-check.mjs --url https://<dashboard> --invited invited.cookie --uninvited uninvited.cookie
```

It creates one workspace for the invited account (delete it afterwards) and requires that the uninvited account is refused both creating and reading. Delete the cookie files and sign both accounts out when done.

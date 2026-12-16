# Service marks

Brand marks for the technologies a service or resource runs on, drawn by
`ServiceMark` (`src/components/marks/service-mark.tsx`) as `<img>` at 16, 20,
24 or 40 px. Generic kinds (worker, cron, queue…) are interface icons, not
files here. Provider marks reuse `public/cloud-logos/` and the Zenith symbol
from `src/components/shell/brand-geometry.ts`.

## From Devicon

Source: [Devicon v2.17.0](https://github.com/devicons/devicon/tree/v2.17.0/icons)
(npm `devicon@2.17.0`), downloaded 2026-12-16. SVG geometry and colours are
unchanged; files are renamed only.

- `nextjs.svg`: `nextjs/nextjs-plain.svg` (single-colour; inverted in dark themes)
- `python.svg`: `python/python-original.svg`
- `postgres.svg`: `postgresql/postgresql-original.svg`
- `redis.svg`: `redis/redis-original.svg`
- `mongodb.svg`: `mongodb/mongodb-original.svg`
- `mysql.svg`: `mysql/mysql-original.svg`
- `supabase.svg`: `supabase/supabase-original.svg`
- `github.svg`: `github/github-original.svg` (single-colour; inverted in dark themes)
- `docker.svg`: `docker/docker-plain.svg`

Devicon is MIT licensed; the complete notice is in `LICENSE.devicon.txt`.

## From the design source

Devicon 2.17 has no mark for either of these, so they were extracted from the
redesign's own vector sheet ("Brand, services & tools", `docs/redesign/reference/sheets/brand-services-tools.webp`)
with `pdftocairo -svg`, translated into a 40 × 40 box, rounded to two decimals:

- `nodejs.svg`: the Node.js "JS" hexagon.
- `object-storage.svg`: the generic object-storage bucket (not a brand).

## Trademarks

Brand names and marks belong to their respective owners (Vercel, OpenJS
Foundation, Python Software Foundation, PostgreSQL Global Development Group,
Redis Ltd., MongoDB Inc., Oracle, Supabase Inc., GitHub Inc., Docker Inc.).
They identify the technology a service uses; they imply no partnership or
endorsement.

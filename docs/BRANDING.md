# Zenith identity and compatibility

Zenith means the point directly above the observer. The product promise is
**Your stack, clearly in view.** Visibility means understanding the current
system, the next change, and the evidence behind an outcome—not claiming
universal cloud control or production readiness.

## Identity

The corporate symbol is the Shift Register: two authored solid vector shapes
with offset edges and a diagonal seam. It accompanies original lowercase
zenith vector lettering, not font outlines. The shared master geometry is in
`src/components/shell/brand-geometry.ts`; the existing `OrbitMark` and
`Wordmark` exports remain compatible with product callers. The wordmark is the
lettering alone, with no suffix; the accessible name is Zenith. Monochrome,
inverse and small symbol treatments share this identity. Gimbal's moving rings
belong to the Navigator character and are not the corporate mark.

The landing direction is **Your cloud, in full view**: the sky at its zenith
as the opening (night gradient, stars, a warm horizon, ridges and a beacon)
with the brand lettering across the viewport, porcelain daylight for the
chapters, and night again for the cloud roadmap and the close. Manrope carries
headlines and body, Instrument Serif italic the accents, JetBrains Mono the
technical evidence. All font files are self-hosted with their license notices.
The page is one composed theme rather than a light/dark pair. Proposed work
keeps the vermilion accent. One example system carries every chapter; the
earlier Atlas story and infrastructure sculpture are retired. Cloud marks under
`public/cloud-logos` identify roadmap destinations with their availability
beside them, not partnerships.

Product workflows extend the approved Revision Object identity into a compact operational workbench: porcelain/ink surfaces, vermilion actions and proposed changes, selective Instrument Serif titles, Manrope controls and JetBrains Mono technical data. The landing keeps its own composition and display scale. Success is green, warnings and production identity amber, errors berry, information blue and Navigator violet. Every meaningful state needs text or an icon; color alone is insufficient.

Gimbal lives in the bottom-right corner of the landing as a persistent guide,
sharing the product renderer, reduced-motion handling and WebGL fallback, with
a personality mood layer that never borrows a workflow colour. Its answers on
the public page are a curated guide written by the team, labelled as such;
they are not a live model. A greeting, a mood or a completed walkthrough is
never a Verified event and never means anything was provisioned.

## Product language

- Zenith is the platform; Gimbal is its mascot; Navigator is its planning
  and execution surface.
- A workspace holds projects, connections and membership. A project holds an
  editable system; an environment selects where a revision runs.
- Creating a project is not deploying it. A plan is not an applied change.
- LocalStack provisions supported S3/SQS resources locally. Other emulated
  features must keep their simulation labels.
- AWS Preview plans and exports Terraform. It does not call AWS, validate IAM,
  apply changes or measure live account health.
- Google Cloud, Azure and Oracle are Coming soon, not working connections.
- Prefer concrete, calm explanations over superlatives or defensive marketing.

## Compatibility boundary

The old product name is gone from the codebase as of 2026-09-11: configuration
variables are `ZENITH_*`, browser storage keys and the workspace cookie carry a
`zenith-` prefix, the package, Docker user and volumes are `zenith`, and the
export is `zenith.manifest.json`. Data written under the old names is not
migrated: an earlier browser preference or cookie is simply ignored, and a
deployment must set the `ZENITH_*` variables. Persisted workspace/project IDs,
user-defined names and domains, API/action/provider IDs and Terraform
tags/addresses never carried the name and are unchanged. Audit history and
Gimbal asset provenance remain historical records.

Illustrations use reserved example domains; existing project domains are not
rewritten. The Zenith name does not establish ownership of that internet
domain, and this work does not configure or publish to it.

## First useful outcome

Gimbal helps a new user establish a workspace, choose an explicit connection,
create an editable blueprint project, and understand the next safe action.
The workspace guide remains discoverable and can be revisited without creating
anything. Setup facts come from actual scoped records; optional guide reading
must not stand in for a deployment or provider verification.

The final order is workspace → choose how to start → blueprint → review your
system. Workspace establishes ownership. Outcome-led mode cards explain local
operations, AWS planning/export or simulation before blueprint selection,
without asking for credentials. LocalStack defaults to the supported bucket/
queue starter; AWS and simulation default to an application blueprint. The
next action opens the actual project/environment (Source for AWS), while the
screen guide remains optional. A compulsory tour or automatic deploy is not
part of setup.

## Production-use boundary

This is a production-oriented improvement, not a production-readiness certificate.
The local JSON store still has a one-process/data-directory constraint. AWS apply
and live AWS observability remain unimplemented. Secret-key backup/recovery,
durable database migration, production auth/provider configuration, independent
security review and operational recovery testing still need an explicit plan
before a multi-user production deployment. See `LIMITATIONS.md` and `RUNNING.md`.

## Compatibility fixes included with the rollout

New Compose and Dockerfile imports scope vault references by project, service
and environment-variable key. Reimport keeps existing references—including
legacy bare references—so stored values are not silently disconnected.

Referenced-resource Terraform variables retain their old names when unique.
Only ambiguous names receive stable identity-derived suffixes; the exported
README lists the old key and replacements. Existing noncolliding SSM paths,
including hyphenated resource names, are preserved. Review the mapping before
reusing tfvars from an export that had collisions.

Connection **Declared access** describes the current adapter's implementation.
The stored granted-permissions snapshot, status and last-check timestamp remain
historical evidence. Loading bootstrap does not perform a cloud check or rewrite
that history. AWS Preview currently requests no IAM access.

/**
 * E2E data prep: give the seeded atlas services container-image sources.
 * Blueprint sources only run on the sandbox provider, and the real execution
 * plane (and therefore the manual OpenTofu export) refuses them, so the
 * manual-mode download is exercised on image sources. Run after `npm run seed`
 * with the same ZENITH_DATA.
 */
import { db, save } from "@/lib/db/store";

const project = db().projects.find((p) => p.slug === "atlas");
if (!project) throw new Error("Seed first: project atlas is missing.");
const m = project.workingManifest as { services: { name: string; source: unknown }[] };
for (const s of m.services) s.source = { type: "image", image: `ghcr.io/acme/${s.name}:1.0.0` };
save(project.id);
console.log(`atlas services now use images: ${m.services.map((s) => s.name).join(", ")}`);

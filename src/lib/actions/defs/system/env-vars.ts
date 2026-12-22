/**
 * system.setEnvVar. Split out of the single-file module; the code is
 * unchanged.
 */
import { z } from "zod";
import { SECRET_KEY_RE } from "@/lib/importers/types";
import {
  clone,
  requireService,
} from "../_shared";
import { manifestAction } from "./shared";
/* --------------------------- env vars and secrets -------------------------- */

const SetEnvVar = z.object({
  projectId: z.string().optional(),
  serviceId: z.string().min(1),
  key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "use letters, digits and underscores, starting with a letter or underscore"),
  /** null removes the variable */
  value: z.string().nullable(),
});
type SetEnvVar = z.infer<typeof SetEnvVar>;

manifestAction<SetEnvVar>({
  id: "system.setEnvVar",
  title: "Set environment variable",
  risk: "low",
  input: SetEnvVar,
  build(project, input) {
    const next = clone(project.workingManifest);
    const service = requireService(next, input.serviceId);
    // Inspect the *current* working copy on both plan and execute. A literal
    // review cannot silently convert or orphan a reference after a scope change.
    const copies=service.env.filter(e=>e.key===input.key);
    if(copies.length>1 || (copies[0] && (copies[0].secretRef!==undefined || typeof copies[0].value!=="string"))){
      return {next,what:"The variable could not be edited.",blocked:"This name is not one unambiguous literal. Review the current draft and use the secret-specific operation for a secret reference."};
    }
    if (input.value === null) {
      if (!copies.length) throw new Error("This draft no longer contains that variable. Reload the service before removing it.");
      service.env = service.env.filter((e) => e.key !== input.key);
      return {next,variableReview:{serviceId:input.serviceId,key:input.key,operation:"remove-literal"},what:`Removes ${input.key} from ${service.name}`,data:{serviceId:service.id}};
    }
    if (SECRET_KEY_RE.test(input.key))
      throw new Error(`"${input.key}" looks like a secret, and manifests are exported, diffed and audited. Use system.setSecret instead — it stores a reference and keeps the value out of the manifest.`);

    const existing = service.env.find((e) => e.key === input.key);
    if (existing) {
      existing.value = input.value;
      delete existing.secretRef;
    } else {
      service.env.push({ key: input.key, value: input.value });
    }
    return { next, variableReview:{serviceId:input.serviceId,key:input.key,operation:"set-literal"}, what: `Sets ${input.key} on ${service.name}`, data: { serviceId: service.id } };
  },
});

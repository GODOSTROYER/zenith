/**
 * The action catalog. Importing a def module registers its actions as a side
 * effect, so this file is the single place that knows the catalog exists.
 *
 * Call registerAllActions() on first server touch (API route, server
 * component, script, test) before runAction / actionRegistry are used.
 */
import { actionRegistry, type ActionDef } from "@/lib/actions/core";

import "./project";
import "./project-manifest";
import "./reviewed-draft";
import "./project-analysis";
import "./placement";
import "./system";
import "./env";
import "./env-target";
import "./env-teardown";
import "./deploy";
import "./reserve-reviewed";
import "./deploy-retry";
import "./promote";
import "./ops";
import "./navigator";
import "./security";
import "./connection";
import "./connection-aws";
import "./connection-kubernetes";
import "./connection-lifecycle";
import "@/lib/connections/runner-action";
import "./workspace";
import "./alerts-rules";
import "./alerts-channels";
import "./hosted";

/** Idempotent: defineAction overwrites by id, so repeat calls are free. */
export function registerAllActions(): Map<string, ActionDef<unknown>> {
  return actionRegistry();
}

/** Everything registered, for pickers and the Navigator's vocabulary. */
export function listActions(): ActionDef<unknown>[] {
  return [...registerAllActions().values()].sort((a, b) => a.id.localeCompare(b.id));
}

export { blueprints, getBlueprint } from "@/lib/blueprints";

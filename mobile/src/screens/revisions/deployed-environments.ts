import { sortEnvironments } from "@/lib/selection";
import type { Environment, Revision } from "@/lib/types";

/**
 * The environments running a revision right now, in listing order.
 *
 * An environment's own `deployedRevisionId` is the authority. The revision's
 * `deployedTo` is deliberately not read on its own: a Zenith server appends to
 * that list when a deploy lands and never removes from it, so it would also
 * name environments that have since moved on to another revision.
 */
export function deployedEnvironments(revision: Revision, environments: Environment[]): Environment[] {
  return sortEnvironments(environments.filter((e) => e.deployedRevisionId === revision.id));
}

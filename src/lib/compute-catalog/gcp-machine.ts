import { object, text, type ObjectValue } from "./normalize-common";

/** Zone followed by a native custom machine type, e.g. us-central1-a/n2-custom-4-16384. */
export const GCP_CUSTOM_MACHINE_TARGET = /^([a-z][a-z0-9-]*\d)-[a-z]\/(?:[a-z]\d[a-z]?-)?custom-(?:[1-9]\d*|micro|small|medium)-[1-9]\d*(?:-ext)?$/;

/** machineTypes.get returns one machine rather than a zonal or aggregated list. */
export function gcpMachineResource(url: string, raw: unknown): { machine: ObjectValue; zone: string } | undefined {
  const data = object(raw);
  const path = new URL(url).pathname.match(/\/zones\/([^/]+)\/machineTypes\/([^/]+)\/?$/);
  if (!path && data.kind !== "compute#machineType") return undefined;
  const zone = text(data.zone)?.split("/").at(-1);
  if (!path || data.kind !== "compute#machineType" || path[2] !== data.name || (zone !== undefined && zone !== path[1])) {
    throw new Error("GCP machineTypes.get response does not match the requested native zonal machine.");
  }
  return { machine: data, zone: path[1]! };
}

import { z } from "zod";

/** Only per-instance price units are comparable in the VM optimizer. */
export const PlatformSchema = z.object({
  operatingSystem: z.enum(["linux", "windows", "rhel", "suse", "ubuntu_pro"]),
  tenancy: z.enum(["shared", "dedicated_instance"]),
}).strict();
export type VmPlatform = z.infer<typeof PlatformSchema>;
export const BASE_PLATFORM: VmPlatform = { operatingSystem: "linux", tenancy: "shared" };
export function samePlatform(a: VmPlatform, b: VmPlatform): boolean {
  return a.operatingSystem === b.operatingSystem && a.tenancy === b.tenancy;
}

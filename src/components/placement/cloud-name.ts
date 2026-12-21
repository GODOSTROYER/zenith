/** Display name for any provider string, including ones the catalog adds later. */
import { costProviderName } from "@/components/cost/cost-provenance";

const MORE: Record<string, string> = { digitalocean: "DigitalOcean", hetzner: "Hetzner", fly: "Fly.io", linode: "Linode", vultr: "Vultr", scaleway: "Scaleway", ovh: "OVHcloud" };

export function cloudName(provider: string): string {
  const known = costProviderName(provider);
  if (known !== provider) return known;
  return MORE[provider] ?? provider;
}

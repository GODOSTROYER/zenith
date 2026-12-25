/** Checks a real builder output with the same reader the trusted publisher uses, and prints what it holds. */
import { open } from "node:fs/promises";
import { verifyOciArchive } from "@/lib/managed-aws/build/oci";

async function main() {
  const file = await open(process.argv[2], "r");
  try {
    const { size } = await file.stat();
    const image = await verifyOciArchive(file, size);
    const config = Buffer.alloc(image.config.size);
    await file.read(config, 0, config.length, image.config.offset);
    const env: string[] = JSON.parse(config.toString("utf8")).config?.Env ?? [];
    if (env.some(e => /proxy/i.test(e))) throw new Error("The image kept the build proxy settings.");
    console.log(JSON.stringify({ bytes: size, digest: image.digest, layers: image.layers.length, user: image.user }));
  } finally { await file.close(); }
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

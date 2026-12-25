/**
 * The trusted half of a build: fetch the untrusted output, verify it, and publish it by digest to this environment's own
 * repository. Uses the registry API with a session that can write to that repository only; no registry login exists.
 */
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { BatchCheckLayerAvailabilityCommand, BatchGetImageCommand, CompleteLayerUploadCommand, ECRClient, InitiateLayerUploadCommand, PutImageCommand, UploadLayerPartCommand } from "@aws-sdk/client-ecr";
import { DeleteObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { isAwsError } from "../aws-errors";
import { ManagedAwsError } from "../errors";
import type { ManagedOperation } from "../session";
import { MAX_IMAGE_BYTES, readExact, verifyOciArchive } from "./oci";

const PART_BYTES = 10 * 1024 * 1024;

export interface PublishedImage {
  /** `<registry>/<repository>@sha256:…` */
  imageUri: string;
  digest: string;
  user: string;
  bytes: number;
}

export async function publishBuildOutput(op: ManagedOperation, input: { buildId: string; sourceDigest: string; signal?: AbortSignal; workDir?: string }): Promise<PublishedImage> {
  const { target } = op, t = target.config, repositoryName = target.names.repository, abort = { abortSignal: input.signal };
  const where = { Bucket: t.buildBucket, Key: `${target.names.buildPrefix}${input.buildId}/image.tar`, ExpectedBucketOwner: t.workloadAccountId };
  return op.step("build.publish", async session => {
    const dir = await mkdtemp(join(input.workDir ?? tmpdir(), "zenith-managed-image-"));
    try {
      const s3 = session.client(S3Client);
      const object = await s3.send(new GetObjectCommand(where), abort).catch(e => {
        if (isAwsError(e, "NoSuchKey", "NotFound")) throw new ManagedAwsError("artifact_refused", "The build finished without an output.");
        throw e;
      });
      const declared = object.ContentLength ?? 0;
      if (!object.Body || declared < 1 || declared > MAX_IMAGE_BYTES) throw new ManagedAwsError("artifact_refused", "The build output is empty or larger than 1 GiB.");
      const file = await open(join(dir, "image.tar"), "wx+", 0o600);
      try {
        let bytes = 0;
        for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
          input.signal?.throwIfAborted();
          bytes += chunk.length;
          if (bytes > declared) throw new ManagedAwsError("artifact_refused", "The build output is larger than declared.");
          await file.appendFile(chunk);
        }
        if (bytes !== declared) throw new Error("The build output download ended early.");
        const image = await verifyOciArchive(file, bytes);

        const ecr = session.client(ECRClient);
        const blobs = [...new Map([image.config, ...image.layers].map(b => [b.digest, b])).values()];
        for (const b of blobs) {
          const seen = await ecr.send(new BatchCheckLayerAvailabilityCommand({ repositoryName, layerDigests: [b.digest] }), abort);
          if (seen.layers?.some(l => l.layerDigest === b.digest && l.layerAvailability === "AVAILABLE")) continue;
          const { uploadId } = await ecr.send(new InitiateLayerUploadCommand({ repositoryName }), abort);
          for (let at = 0; at < b.size;) {
            const part = await readExact(file, b.offset + at, Math.min(PART_BYTES, b.size - at));
            await ecr.send(new UploadLayerPartCommand({ repositoryName, uploadId, partFirstByte: at, partLastByte: at + part.length - 1, layerPartBlob: part }), abort);
            at += part.length;
          }
          // The registry recomputes the digest from the bytes it received.
          await ecr.send(new CompleteLayerUploadCommand({ repositoryName, uploadId, layerDigests: [b.digest] }), abort).catch(e => { if (!isAwsError(e, "LayerAlreadyExistsException")) throw e; });
        }
        await ecr.send(new PutImageCommand({ repositoryName, imageManifest: image.manifest, imageManifestMediaType: image.mediaType, imageDigest: image.digest, imageTag: `src-${input.sourceDigest.slice(0, 16)}-${input.buildId}` }), abort)
          .catch(e => { if (!isAwsError(e, "ImageAlreadyExistsException")) throw e; });
        const back = await ecr.send(new BatchGetImageCommand({ repositoryName, imageIds: [{ imageDigest: image.digest }], acceptedMediaTypes: [image.mediaType] }), abort);
        const stored = back.images?.[0]?.imageManifest;
        if (!stored || `sha256:${createHash("sha256").update(stored).digest("hex")}` !== image.digest) throw new ManagedAwsError("readback_failed", "The published image could not be confirmed by digest.");
        await s3.send(new DeleteObjectCommand(where)).catch(() => undefined); // the bucket's lifecycle rule removes what is left
        return { imageUri: `${t.workloadAccountId}.dkr.ecr.${t.region}.amazonaws.com/${repositoryName}@${image.digest}`, digest: image.digest, user: image.user, bytes };
      } finally { await file.close(); }
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, { buildId: input.buildId });
}

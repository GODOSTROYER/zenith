import {z} from "zod";
const image=z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const approvedBaseSchema=z.strictObject({manifestDigest:image,platform:z.literal("linux/amd64"),appRoot:z.literal("/app"),appRootState:z.literal("absent-in-all-base-layers"),
 // An operator independently inspects the complete pinned base once, including normalized layer paths/types and count.
 layers:z.array(z.strictObject({digest:image,diffId:image,byteLength:z.number().int().positive().max(64*1024*1024),
 expandedBytes:z.number().int().positive().max(256*1024*1024),entryCount:z.number().int().min(1).max(65536)})).min(1).max(20)
});
export type ApprovedOciBase=z.infer<typeof approvedBaseSchema>;

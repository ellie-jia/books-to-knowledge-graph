import { z } from "zod";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";
import { workspaceRelativePathSchema, runIdSchema } from "./workflow-run.js";

const snapshotFileSchema = z
  .object({
    relativePath: workspaceRelativePathSchema,
    sha256: sha256Schema,
  })
  .strict();

const viewSnapshotFileSchema = snapshotFileSchema.extend({
  contentsUtf8: z.string(),
});

const identitySchema = z
  .object({
    collectionName: z.string().min(1),
    purpose: z.literal("synthesis"),
    depth: z.enum(["reference", "study"]),
    skillName: semanticKeySchema,
    skillOutputPath: workspaceRelativePathSchema,
    bookKeys: z.array(semanticKeySchema).min(1),
  })
  .strict();

const snapshotInputShape = {
  schemaVersion: z.literal(1),
  runId: runIdSchema,
  collectionId: collectionIdSchema,
  routeKey: routeKeySchema,
  identity: identitySchema,
  authorityInventoryHash: sha256Schema,
  collectionTreeHash: sha256Schema,
  compiledCollectionHash: sha256Schema.nullable(),
  skillTargetHash: sha256Schema.nullable(),
  sourceManifestHash: sha256Schema,
  collectionFiles: z.array(snapshotFileSchema).min(1),
  viewFiles: z.array(viewSnapshotFileSchema).min(1),
};

function sortedUnique(paths: readonly string[]): boolean {
  return paths.every((path, index) => index === 0 || paths[index - 1]! < path);
}

function refineSnapshot(value: {
  collectionFiles: Array<{ relativePath: string; sha256: string }>;
  viewFiles: Array<{ relativePath: string; sha256: string; contentsUtf8: string }>;
  identity: { bookKeys: string[] };
}, ctx: z.RefinementCtx): void {
  if (!sortedUnique(value.collectionFiles.map((file) => file.relativePath))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "collectionFiles 必须按 relativePath 排序且唯一" });
  }
  if (!sortedUnique(value.viewFiles.map((file) => file.relativePath))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "viewFiles 必须按 relativePath 排序且唯一" });
  }
  if (!sortedUnique(value.identity.bookKeys)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "bookKeys 必须排序且唯一" });
  }
  const collectionByPath = new Map(value.collectionFiles.map((file) => [file.relativePath, file.sha256]));
  for (const view of value.viewFiles) {
    if (!view.relativePath.endsWith(".yaml") || !view.relativePath.includes("/views/")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `viewFiles 路径不在 views/*.yaml：${view.relativePath}` });
    }
    if (collectionByPath.get(view.relativePath) !== view.sha256) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `viewFiles hash 与 collectionFiles 不一致：${view.relativePath}` });
    }
  }
}

const snapshotInputObjectSchema = z.object(snapshotInputShape).strict();

export const guideRecurationAuthoritySnapshotInputSchema = snapshotInputObjectSchema.superRefine(refineSnapshot);

export const guideRecurationAuthoritySnapshotSchema = snapshotInputObjectSchema
  .extend({ snapshotHash: sha256Schema })
  .superRefine(refineSnapshot);

export type GuideRecurationAuthoritySnapshotInput = z.infer<typeof guideRecurationAuthoritySnapshotInputSchema>;
export type GuideRecurationAuthoritySnapshot = z.infer<typeof guideRecurationAuthoritySnapshotSchema>;

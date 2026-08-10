import { z } from "zod";
export { openCollectionActionSchema, openCollectionPath, openCollectionViewSchema } from "./open-collection-action.js";
export type { OpenCollectionAction, OpenCollectionView } from "./open-collection-action.js";

/**
 * The sole natural-language-invocable UI action (product-spec §6.8, §9 "自然语言唤起机制"). V1
 * intentionally has exactly one action, with both fields pinned to literal values — no Collection
 * guessing, no Canvas preset, no node or query parameters, and no registry of multiple actions.
 * This schema's job is precisely to reject anything beyond what's locked here today; adding a
 * second action later means widening this file deliberately, not this file tolerating drift now.
 */
export const openCollectionsActionSchema = z
  .object({
    action: z.literal("open_collections"),
    path: z.literal("/collections"),
  })
  .strict();

export type OpenCollectionsAction = z.infer<typeof openCollectionsActionSchema>;

/** The one canonical instance — every producer of this action returns exactly this value. */
export const OPEN_COLLECTIONS_ACTION: OpenCollectionsAction = openCollectionsActionSchema.parse({
  action: "open_collections",
  path: "/collections",
});

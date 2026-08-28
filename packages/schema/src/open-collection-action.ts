import { z } from "zod";
import { routeKeySchema } from "./runtime.js";
import { runIdSchema } from "./workflow-run.js";
import { collectionBuildIdSchema } from "./collection-storage.js";

export const openCollectionViewSchema = z.enum(["overview", "full_graph", "sources", "skill"]);
export type OpenCollectionView = z.infer<typeof openCollectionViewSchema>;

export function openCollectionPath(routeKey: string, view: OpenCollectionView): string {
  const encodedRouteKey = encodeURIComponent(routeKey);
  switch (view) {
    case "overview": return `/collections/${encodedRouteKey}`;
    case "full_graph": return `/collections/${encodedRouteKey}/explore/knowledge-canvas?preset=full-graph`;
    case "sources": return `/collections/${encodedRouteKey}/sources`;
    case "skill": return `/collections/${encodedRouteKey}/skill`;
  }
}

export const openCollectionActionSchema = z
  .object({
    action: z.literal("open_collection"),
    runId: runIdSchema,
    buildId: collectionBuildIdSchema,
    routeKey: routeKeySchema,
    view: openCollectionViewSchema,
    path: z.string().min(1),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.path !== openCollectionPath(value.routeKey, value.view)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["path"], message: "path 必须是 routeKey/view 的 canonical 路径" });
    }
  });

export type OpenCollectionAction = z.infer<typeof openCollectionActionSchema>;

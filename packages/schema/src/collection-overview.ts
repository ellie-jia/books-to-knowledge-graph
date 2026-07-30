import { z } from "zod";
import { knowledgeEdgeTypeSchema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

/**
 * Collection 概览数据。
 *
 * 不含"推荐"排序：规格 §6.2 的推荐连接卡来自 `views/overview.yaml`，而 P0-C 未生成它。
 * `connections` 按 connectionKey 字典序——确定性、零判断。E1 的"最多 3 条"是渲染上限，
 * 不代表推荐。语义排序在 D2 编译 `views/overview.yaml` 时接入。
 */
export const collectionOverviewSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    routeKey: routeKeySchema,
    themeCoverage: z.array(
      z
        .object({
          bookKey: z.string().min(1),
          key: semanticKeySchema,
          title: z.string().min(1),
          nodeCount: z.number().int().positive(),
          nodeIds: z.array(z.string().min(1)).min(1),
        })
        .strict()
        .refine((theme) => theme.nodeCount === theme.nodeIds.length, {
          message: "nodeCount 必须等于 nodeIds 的长度",
        }),
    ),
    connections: z.array(
      z
        .object({
          connectionKey: semanticKeySchema,
          edgeId: z.string().min(1),
          type: knowledgeEdgeTypeSchema,
          explanation: z.string().min(1),
          bookKeys: z.array(z.string().min(1)).length(2),
          nodeIds: z.array(z.string().min(1)).length(2),
        })
        .strict(),
    ),
    recommendedConnectionKeys: z.array(semanticKeySchema),
  })
  .strict();

export type CollectionOverview = z.infer<typeof collectionOverviewSchema>;

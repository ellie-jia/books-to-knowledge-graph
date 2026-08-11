import { z } from "zod";
import { semanticKeySchema, semanticRelationTypeSchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

/**
 * 连接卡的探索目标。Canvas 目标固定使用 `knowledge-canvas` 视图并携带具体 preset；
 * MethodChain 目标的 `viewKey` 就是链路自身的 key，`presetKey` 恒为 `null`。
 * 没有已校验推荐目标的连接在 overview 层投影为 `target: null`（见 collectionOverviewSchema）。
 */
export const connectionPresentationTargetSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("canvas"),
      viewKey: z.literal("knowledge-canvas"),
      presetKey: semanticKeySchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("method-chain"),
      viewKey: semanticKeySchema,
      presetKey: z.null(),
    })
    .strict(),
]);

export type ConnectionPresentationTarget = z.infer<typeof connectionPresentationTargetSchema>;

/**
 * Collection 概览数据。
 *
 * `connections` 按 connectionKey 字典序——确定性、零判断。E1 的"最多 3 条"是渲染上限，
 * 不代表推荐。语义排序由 `recommendedConnectionKeys` 承担。
 *
 * `title` 原样投影自 curation `connections.yaml` 的同名字段；`target` 由 Compiler 根据
 * `recommendedPresetKey` 与 `views/index.json` 解析得到，找不到有效推荐时必须发布
 * `null`，不得让 Web 自行猜测目标类型。
 */
export const collectionOverviewSchema = z
  .object({
    schemaVersion: z.literal(2),
    routeKey: routeKeySchema,
    themeCoverage: z.array(
      z
        .object({
          bookKey: z.string().min(1),
          key: semanticKeySchema,
          title: z.string().min(1),
          summary: z.string().min(1),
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
          title: z.string().min(1),
          type: semanticRelationTypeSchema,
          explanation: z.string().min(1),
          bookKeys: z.array(z.string().min(1)).length(2),
          nodeIds: z.array(z.string().min(1)).length(2),
          target: connectionPresentationTargetSchema.nullable(),
        })
        .strict(),
    ),
    recommendedConnectionKeys: z.array(semanticKeySchema),
  })
  .strict();

export type CollectionOverview = z.infer<typeof collectionOverviewSchema>;

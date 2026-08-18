import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";
import { skillCapabilitiesSchema, skillCollectionModeSchema } from "./collection-skill-catalog.js";

const MEDIA_TYPE_BY_EXTENSION: Record<string, "text/markdown" | "application/json" | "application/yaml"> = {
  ".md": "text/markdown",
  ".json": "application/json",
  ".yaml": "application/yaml",
};

/**
 * 安全 POSIX 相对路径：非空、无前导 `/`、无 `.`/`..` segment、无反斜杠、无 URL scheme、
 * 无空 segment。只有这样的路径才允许作为 Skill 浏览白名单条目，防止路径穿越或协议注入。
 */
function isSafeRelativePath(path: string): boolean {
  if (path.length === 0) return false;
  if (path.startsWith("/")) return false;
  if (path.includes("\\")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return false;
  const segments = path.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function extensionOf(path: string): string | null {
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  const dotIndex = lastSegment.lastIndexOf(".");
  if (dotIndex <= 0) return null;
  return lastSegment.slice(dotIndex);
}

export const skillBrowseFileSchema = z
  .object({
    path: z.string().refine(isSafeRelativePath, {
      message: "path 必须是安全的 POSIX 相对路径：非空、无 ./.. segment、无反斜杠、无绝对路径、无 URL scheme",
    }),
    mediaType: z.enum(["text/markdown", "application/json", "application/yaml"]),
  })
  .strict()
  .superRefine((file, ctx) => {
    const extension = extensionOf(file.path);
    const expected = extension ? MEDIA_TYPE_BY_EXTENSION[extension] : undefined;
    if (!expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `不支持的文件扩展名：${file.path}，只允许 .md、.json 和 .yaml`,
        path: ["path"],
      });
      return;
    }
    if (file.mediaType !== expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `mediaType 必须与扩展名一致：${file.path} 期望 ${expected}`,
        path: ["mediaType"],
      });
    }
  });

export type SkillBrowseFile = z.infer<typeof skillBrowseFileSchema>;

export const collectionSkillModuleSchema = z
  .object({
    moduleKey: semanticKeySchema,
    title: z.string().min(1),
    category: z.enum(["question", "cross_book", "method"]),
    conclusion: z.string().min(1),
    webPath: z.string().min(1).nullable(),
  })
  .strict();

export type CollectionSkillModule = z.infer<typeof collectionSkillModuleSchema>;

export const collectionSkillManifestSchema = z
  .object({
    schemaVersion: z.literal(4),
    key: z.string().min(1),
    name: z.string().min(1),
    collectionId: collectionIdSchema,
    sourceBookKeys: z.array(z.string().min(1)).min(1),
    skillBrowsePath: z.string().regex(/^dist\/skills\/[a-z0-9][a-z0-9-]*--[a-z0-9]+$/),
    entryFile: z.literal("SKILL.md"),
    files: z.array(skillBrowseFileSchema).min(1),
    moduleKeys: z.array(z.string().min(1)),
    modules: z.array(collectionSkillModuleSchema),
    mode: skillCollectionModeSchema,
    capabilities: skillCapabilitiesSchema,
    catalogPath: z.literal("catalog/index.json"),
    moduleIndexPath: z.literal("modules/index.md"),
    bookIndexPath: z.literal("books/index.md"),
    glossaryIndexPath: z.literal("glossary/index.md"),
    playbookIndexPath: z.literal("playbooks/index.md"),
    sourceIndexPath: z.literal("references/index.json"),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    for (const [field, values] of [
      ["sourceBookKeys", manifest.sourceBookKeys],
      ["moduleKeys", manifest.moduleKeys],
    ] as const) {
      if (values.some((value, index) => index > 0 && values[index - 1]! >= value)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} 必须排序且唯一`, path: [field] });
      }
    }

    const moduleKeys = manifest.modules.map((module) => module.moduleKey);
    if (moduleKeys.some((value, index) => index > 0 && moduleKeys[index - 1]! >= value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "modules 必须按 moduleKey 排序且唯一", path: ["modules"] });
    }
    if (JSON.stringify(moduleKeys) !== JSON.stringify(manifest.moduleKeys)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "modules.moduleKey 必须精确等于 moduleKeys", path: ["modules"] });
    }

    const paths = manifest.files.map((file) => file.path);
    if (paths.some((path, index) => index > 0 && paths[index - 1]! >= path)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "files 必须按 path 排序且唯一", path: ["files"] });
    }

    if (!paths.includes(manifest.entryFile)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `entryFile 必须出现在 files 中：${manifest.entryFile}`,
        path: ["entryFile"],
      });
    }

    const pathSet = new Set(paths);
    if (manifest.mode !== (manifest.sourceBookKeys.length === 1 ? "single_book" : "multi_book")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "mode 必须由 sourceBookKeys.length 派生", path: ["mode"] });
    }
    if (manifest.mode === "single_book" && (manifest.capabilities.crossBookRelations || manifest.capabilities.crossBookComparison)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "single_book 不得声明跨书能力", path: ["capabilities"] });
    }
    if (manifest.capabilities.authoredReasoningModules !== (manifest.modules.length > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "capabilities.authoredReasoningModules 必须等于 modules.length > 0",
        path: ["capabilities", "authoredReasoningModules"],
      });
    }
    for (const path of ["agents/openai.yaml", manifest.catalogPath, manifest.moduleIndexPath, manifest.bookIndexPath, manifest.glossaryIndexPath, manifest.playbookIndexPath, manifest.sourceIndexPath]) {
      if (!pathSet.has(path)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `固定索引路径必须出现在 files 中：${path}`, path: ["files"] });
    }
    const actualModuleKeys = paths
      .filter((path) => path.startsWith("modules/") && path.endsWith(".md") && path !== "modules/index.md")
      .map((path) => path.slice("modules/".length, -".md".length));
    if (JSON.stringify(actualModuleKeys) !== JSON.stringify(manifest.moduleKeys)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "moduleKeys 必须精确等于 modules/*.md（排除 modules/index.md）", path: ["moduleKeys"] });
    }
    for (const moduleKey of manifest.moduleKeys) {
      const expectedPath = `modules/${moduleKey}.md`;
      if (!pathSet.has(expectedPath)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `moduleKeys 中的 ${moduleKey} 必须精确映射到 files 中的 ${expectedPath}`,
          path: ["moduleKeys"],
        });
      }
    }

    const routeKey = manifest.skillBrowsePath.slice("dist/skills/".length);
    const routePrefix = `/collections/${encodeURIComponent(routeKey)}/explore/`;
    const webPaths = manifest.modules.map((module) => module.webPath).filter((path): path is string => path !== null);
    if (new Set(webPaths).size !== webPaths.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "modules.webPath 不得重复", path: ["modules"] });
    }
    for (const [index, module] of manifest.modules.entries()) {
      if (manifest.mode === "single_book") {
        if (module.category !== "method" || module.webPath !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "single_book module 必须是 method 且 webPath 为 null", path: ["modules", index] });
        }
        continue;
      }
      if (module.webPath === null || !module.webPath.startsWith(routePrefix) || module.webPath.includes("\\") || module.webPath.includes("#") || module.webPath.includes("..") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(module.webPath)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "multi_book module.webPath 必须是当前 Collection 的安全路径", path: ["modules", index, "webPath"] });
        continue;
      }
      const expected = module.category === "method"
        ? `${routePrefix}${encodeURIComponent(module.moduleKey)}`
        : `${routePrefix}knowledge-canvas?preset=${encodeURIComponent(module.moduleKey)}`;
      if (module.webPath !== expected) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "module.webPath 与 category/moduleKey 不匹配", path: ["modules", index, "webPath"] });
      }
    }
  });

export type CollectionSkillManifest = z.infer<typeof collectionSkillManifestSchema>;

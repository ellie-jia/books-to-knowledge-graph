import type { CollectionSkillModule, ViewIndex } from "@bkg/schema";

type ModuleManifestBuildInput = {
  readonly routeKey: string;
  readonly viewIndex: ViewIndex;
  readonly sourceBookCount: number;
};

function authoredCategory(kind: NonNullable<ViewIndex["entries"][number]["kind"]>): CollectionSkillModule["category"] {
  switch (kind) {
    case "common-question":
    case "multi-perspective":
      return "question";
    case "layered":
    case "local-bridge":
      return "cross_book";
    case "full-graph":
      throw new Error("full-graph Canvas 不得生成 authored module");
  }
}

function assertAuthoredText(value: string | null, label: string): asserts value is string {
  if (value === null || value.length === 0) throw new Error(`${label} 必须有 authored title/conclusion`);
}

export function buildSkillModuleManifestEntries({
  routeKey,
  viewIndex,
  sourceBookCount,
}: ModuleManifestBuildInput): CollectionSkillModule[] {
  if (!Number.isInteger(sourceBookCount) || sourceBookCount <= 0) {
    throw new Error("sourceBookCount 必须是正整数");
  }
  if (viewIndex.routeKey !== routeKey) {
    throw new Error(`ViewIndex routeKey 与 Skill routeKey 不一致：${viewIndex.routeKey} !== ${routeKey}`);
  }

  const identities = new Set<string>();
  const moduleKeys = new Set<string>();
  const modules: CollectionSkillModule[] = [];
  for (const entry of viewIndex.entries) {
    const identity = entry.type === "canvas"
      ? `canvas:${entry.presetKey ?? ""}`
      : `method-chain:${entry.viewKey}`;
    if (identities.has(identity)) throw new Error(`ViewIndex entry identity duplicate: ${identity}`);
    identities.add(identity);

    if (entry.type === "canvas") {
      if (entry.kind === "full-graph") continue;
      if (sourceBookCount === 1) throw new Error("single-book 不得发布 authored Canvas module");
      if (entry.presetKey === null || entry.kind === null) throw new Error("authored Canvas entry 缺少 presetKey/kind");
      assertAuthoredText(entry.title, `Canvas ${entry.presetKey} title`);
      assertAuthoredText(entry.conclusion, `Canvas ${entry.presetKey} conclusion`);
      const moduleKey = entry.presetKey;
      const category = authoredCategory(entry.kind);
      if (moduleKeys.has(moduleKey)) throw new Error(`moduleKey duplicate: ${moduleKey}`);
      moduleKeys.add(moduleKey);
      modules.push({
        moduleKey,
        title: entry.title,
        category,
        conclusion: entry.conclusion,
        webPath: `/collections/${encodeURIComponent(routeKey)}/explore/knowledge-canvas?preset=${encodeURIComponent(moduleKey)}`,
      });
      continue;
    }

    assertAuthoredText(entry.title, `MethodChain ${entry.viewKey} title`);
    assertAuthoredText(entry.conclusion, `MethodChain ${entry.viewKey} conclusion`);
    const moduleKey = entry.viewKey;
    if (moduleKeys.has(moduleKey)) throw new Error(`moduleKey duplicate: ${moduleKey}`);
    moduleKeys.add(moduleKey);
    modules.push({
      moduleKey,
      title: entry.title,
      category: "method",
      conclusion: entry.conclusion,
      webPath: sourceBookCount === 1
        ? null
        : `/collections/${encodeURIComponent(routeKey)}/explore/${encodeURIComponent(moduleKey)}`,
    });
  }

  return modules.sort((left, right) => left.moduleKey.localeCompare(right.moduleKey));
}

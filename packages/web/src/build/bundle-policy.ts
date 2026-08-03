export type BundleChunk = {
  readonly fileName: string;
  readonly content: string;
  /** Whether Vite's manifest marks this chunk as an entry point loaded on first paint. */
  readonly isInitial: boolean;
};

export type BundlePolicyViolation = { readonly rule: string; readonly detail: string };

/**
 * 逐个检查 marker 是否出现在任意 chunk 内容里——调用方负责传入具体、有辨识度的字符串
 * （包名、已知产物签名、fixture 原文），不是裸露的通用词（规格「不要用过宽的裸 ELK
 * 字符串匹配正常 UI 文案」）。用于两类场景：确认 elkjs 没有被打进浏览器 bundle
 * （§6.4：浏览器不得包含 ELK），以及确认测试 fixture 原文没有意外泄漏进生产产物。
 */
export function checkForbiddenMarkers(
  chunks: readonly BundleChunk[],
  markers: readonly string[],
): readonly BundlePolicyViolation[] {
  const violations: BundlePolicyViolation[] = [];
  for (const chunk of chunks) {
    for (const marker of markers) {
      if (chunk.content.includes(marker)) {
        violations.push({ rule: "forbidden-marker", detail: `${chunk.fileName} contains forbidden marker "${marker}"` });
      }
    }
  }
  return violations;
}

/**
 * Canvas（React Flow）和 Skill Markdown renderer 都只应该在真正访问对应路由时才按需加载
 * （`routes.tsx` 的 `lazy: async () => import(...)`）——首屏 Collection 列表不需要它们，
 * 混进 initial chunk 会不必要地拖慢每一次冷启动。只检查标记为 initial 的 chunk。
 */
export function checkHeavyRenderersOutsideInitialChunk(
  chunks: readonly BundleChunk[],
  markers: readonly string[],
): readonly BundlePolicyViolation[] {
  const violations: BundlePolicyViolation[] = [];
  for (const chunk of chunks) {
    if (!chunk.isInitial) continue;
    for (const marker of markers) {
      if (chunk.content.includes(marker)) {
        violations.push({
          rule: "heavy-renderer-in-initial-chunk",
          detail: `${chunk.fileName} (initial) contains "${marker}"`,
        });
      }
    }
  }
  return violations;
}

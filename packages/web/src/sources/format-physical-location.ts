import type { SourceDisplay } from "@bkg/schema";
import type { TFunction } from "i18next";

type Translate = TFunction;

/**
 * EPUB 没有稳定物理坐标（`physicalLocation` 为 null）时返回 null，调用方回退到段落范围展示。
 */
export function formatPhysicalLocation(location: SourceDisplay["physicalLocation"], t: Translate): string | null {
  if (!location) return null;
  switch (location.kind) {
    case "page":
      return location.pageStart === location.pageEnd
        ? t("knowledge:source.pageLabel", { page: location.pageStart })
        : t("knowledge:source.pageRange", { start: location.pageStart, end: location.pageEnd });
    case "block":
      return location.blockStart === location.blockEnd
        ? t("knowledge:source.blockLabel", { block: location.blockStart })
        : t("knowledge:source.blockRange", { start: location.blockStart, end: location.blockEnd });
    case "line":
      return location.lineStart === location.lineEnd
        ? t("knowledge:source.lineLabel", { line: location.lineStart })
        : t("knowledge:source.lineRange", { start: location.lineStart, end: location.lineEnd });
  }
}

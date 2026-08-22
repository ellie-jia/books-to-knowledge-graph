import { describe, expect, it } from "vitest";
import i18next, { i18nReady } from "./index.js";

describe("i18n runtime", () => {
  it("finishes initialisation before anything renders", async () => {
    await i18nReady;
    expect(i18next.isInitialized).toBe(true);
  });

  it("returns translations rather than echoing keys", async () => {
    await i18nReady;
    expect(i18next.t("navigation:page.collectionList")).toBe("书单");
    expect(i18next.t("navigation:page.overview")).toBe("概览");
    expect(i18next.t("navigation:page.overview")).not.toBe("page.overview");
  });

  it("interpolates the paragraph range template", async () => {
    await i18nReady;
    expect(i18next.t("knowledge:source.paragraphRange", { start: 42, end: 44 })).toBe(
      "段落 42–44",
    );
  });

  it("interpolates the portable physicalLocation templates for every format kind", async () => {
    await i18nReady;
    expect(i18next.t("knowledge:source.pageLabel", { page: 18 })).toBe("第 18 页");
    expect(i18next.t("knowledge:source.pageRange", { start: 18, end: 19 })).toBe("第 18–19 页");
    expect(i18next.t("knowledge:source.blockRange", { start: 3, end: 4 })).toBe("原文档第 3–4 块");
    expect(i18next.t("knowledge:source.lineRange", { start: 10, end: 12 })).toBe("第 10–12 行");
  });
});

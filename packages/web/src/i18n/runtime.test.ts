import { describe, expect, it } from "vitest";
import i18next, { i18nReady } from "./index.js";

describe("i18n runtime", () => {
  it("finishes initialisation before anything renders", async () => {
    await i18nReady;
    expect(i18next.isInitialized).toBe(true);
  });

  it("returns translations rather than echoing keys", async () => {
    await i18nReady;
    expect(i18next.t("navigation:page.collectionList")).toBe("Collections");
    expect(i18next.t("navigation:page.overview")).toBe("概览");
    expect(i18next.t("navigation:page.overview")).not.toBe("page.overview");
  });

  it("interpolates the paragraph range template", async () => {
    await i18nReady;
    expect(i18next.t("knowledge:source.paragraphRange", { start: 42, end: 44 })).toBe(
      "段落 42–44",
    );
  });
});

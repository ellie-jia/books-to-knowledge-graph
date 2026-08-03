import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCALE_STORAGE_KEY, resolveInitialLocale } from "./locale-preference.js";

const SUPPORTED = ["zh-CN", "en-US"] as const;

function stubNavigatorLanguages(languages: readonly string[]): void {
  vi.stubGlobal("navigator", { languages });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("resolveInitialLocale", () => {
  it("prefers a valid stored user selection over the browser language", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "en-US");
    stubNavigatorLanguages(["zh-CN"]);
    expect(resolveInitialLocale(SUPPORTED)).toBe("en-US");
  });

  it("falls back to the first supported browser language when storage has no valid selection", () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    stubNavigatorLanguages(["fr-FR", "en-US", "zh-CN"]);
    expect(resolveInitialLocale(SUPPORTED)).toBe("en-US");
  });

  it("ignores an unsupported stored value and falls back to the browser language", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "fr-FR");
    stubNavigatorLanguages(["en-US"]);
    expect(resolveInitialLocale(SUPPORTED)).toBe("en-US");
  });

  it("falls back to zh-CN when no browser language is supported", () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    stubNavigatorLanguages(["fr-FR", "de-DE"]);
    expect(resolveInitialLocale(SUPPORTED)).toBe("zh-CN");
  });

  it("falls back to zh-CN when navigator.languages is empty", () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    stubNavigatorLanguages([]);
    expect(resolveInitialLocale(SUPPORTED)).toBe("zh-CN");
  });

  it("returns zh-CN without touching localStorage or navigator when window is unavailable", () => {
    expect(resolveInitialLocale(SUPPORTED, { hasWindow: false })).toBe("zh-CN");
  });

  it("treats a localStorage read/write exception as 'no valid user selection' and continues to the browser language", () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error("storage disabled");
      },
    };
    vi.stubGlobal("localStorage", throwingStorage);
    stubNavigatorLanguages(["en-US"]);
    expect(() => resolveInitialLocale(SUPPORTED)).not.toThrow();
    expect(resolveInitialLocale(SUPPORTED)).toBe("en-US");
  });
});

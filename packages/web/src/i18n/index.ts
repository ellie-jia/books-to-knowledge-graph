import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { resolveInitialLocale } from "./locale-preference.js";

import zhCommon from "./locales/zh-CN/common.json";
import zhNavigation from "./locales/zh-CN/navigation.json";
import zhRelations from "./locales/zh-CN/relations.json";
import zhKnowledge from "./locales/zh-CN/knowledge.json";
import enCommon from "./locales/en-US/common.json";
import enNavigation from "./locales/en-US/navigation.json";
import enRelations from "./locales/en-US/relations.json";
import enKnowledge from "./locales/en-US/knowledge.json";

export const LOCALES = ["zh-CN", "en-US"] as const;
export const NAMESPACES = ["common", "navigation", "relations", "knowledge"] as const;

export const resources = {
  "zh-CN": { common: zhCommon, navigation: zhNavigation, relations: zhRelations, knowledge: zhKnowledge },
  "en-US": { common: enCommon, navigation: enNavigation, relations: enRelations, knowledge: enKnowledge },
} as const;

function flatten(value: unknown, prefix = ""): string[] {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      flatten(child, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

/** 任一 locale 缺 key 都会被列出；测试断言其为空数组。见规格 §14。 */
export function missingKeys(): string[] {
  const perLocale = LOCALES.map((locale) => new Set(flatten(resources[locale])));
  const union = new Set(perLocale.flatMap((keys) => [...keys]));
  const missing: string[] = [];
  for (const key of [...union].sort()) {
    LOCALES.forEach((locale, index) => {
      if (!perLocale[index]!.has(key)) missing.push(`${locale}:${key}`);
    });
  }
  return missing;
}

/**
 * 导出初始化 Promise，不要 `void` 丢弃。
 * `await import("./i18n/index.js")` 只保证模块求值完成，不保证 i18next 初始化完成——
 * 丢弃 Promise 会让测试偶发拿到 key 而不是译文。消费方 await `i18nReady`。
 */
export const i18nReady = i18next.use(initReactI18next).init({
  resources,
  lng: resolveInitialLocale(LOCALES),
  fallbackLng: "zh-CN",
  ns: [...NAMESPACES],
  defaultNS: "common",
  interpolation: { escapeValue: false },
  // 资源内联，无需异步加载；显式声明避免 Suspense 介入渲染时序
  react: { useSuspense: false },
});

// 初次加载和 LanguageSwitcher 的 changeLanguage() 共用同一处同步，`<html lang>` 不会只在
// 用户手动切换后才更新（规格 §5.4）。
if (typeof document !== "undefined") {
  i18next.on("languageChanged", (language) => {
    document.documentElement.lang = language;
  });
  void i18nReady.then(() => {
    document.documentElement.lang = i18next.language;
  });
}

export default i18next;

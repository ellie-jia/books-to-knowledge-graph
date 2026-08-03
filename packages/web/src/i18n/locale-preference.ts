export const LOCALE_STORAGE_KEY = "bkg.locale";

export type ResolveInitialLocaleOptions = {
  /** Overridable for tests; defaults to a real `typeof window` check. */
  readonly hasWindow?: boolean;
};

function storedLocale<T extends string>(supported: readonly T[]): T | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return stored !== null && (supported as readonly string[]).includes(stored) ? (stored as T) : null;
  } catch {
    // Disabled storage, private-mode exceptions, etc. count as "no valid selection" — never crash
    // the page over reading a preference (規格 §5.4).
    return null;
  }
}

function firstSupportedBrowserLocale<T extends string>(supported: readonly T[]): T | null {
  try {
    for (const language of navigator.languages ?? []) {
      if ((supported as readonly string[]).includes(language)) return language as T;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Priority order (规格 §5.4): `localStorage["bkg.locale"]` → first supported
 * `navigator.languages` entry → `zh-CN`. No `window` (SSR/tests) short-circuits straight to
 * `zh-CN` without touching storage or navigator.
 */
export function resolveInitialLocale<T extends string>(
  supported: readonly T[],
  options: ResolveInitialLocaleOptions = {},
): T | "zh-CN" {
  const hasWindow = options.hasWindow ?? typeof window !== "undefined";
  if (!hasWindow) return "zh-CN";
  return storedLocale(supported) ?? firstSupportedBrowserLocale(supported) ?? "zh-CN";
}

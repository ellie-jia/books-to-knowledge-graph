import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { LOCALES } from "../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../i18n/locale-preference.js";

/**
 * `<html lang>` sync happens centrally in `i18n/index.ts`'s `languageChanged` listener, shared
 * with the initial-load resolution — this component only drives the switch and persists it.
 * Persistence is gated on success: a failed `changeLanguage` must not write a preference the UI
 * never actually adopted (规格 §5.4).
 */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();

  async function handleChange(event: ChangeEvent<HTMLSelectElement>): Promise<void> {
    const next = event.target.value;
    try {
      await i18n.changeLanguage(next);
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Leave any existing stored preference untouched — the UI didn't actually change language.
    }
  }

  return (
    <label className="language-switcher">
      <span>{t("common:languageSwitcher.label")}</span>
      <select value={i18n.language} onChange={(event) => void handleChange(event)}>
        {LOCALES.map((locale) => (
          <option key={locale} value={locale}>
            {t(`common:languageSwitcher.options.${locale}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

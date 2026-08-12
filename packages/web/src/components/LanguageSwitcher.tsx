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

  async function chooseLocale(locale: (typeof LOCALES)[number]): Promise<void> {
    if (locale === i18n.language) return;
    try {
      await i18n.changeLanguage(locale);
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Leave any existing stored preference untouched — the UI didn't actually change language.
    }
  }

  return (
    <div className="language-switcher" role="group" aria-label={t("common:languageSwitcher.label")}>
      {LOCALES.map((locale, index) => (
        <span className="language-switcher-option" key={locale}>
          {index > 0 ? <span className="language-switcher-divider" aria-hidden="true">/</span> : null}
          <button
            type="button"
            lang={locale}
            aria-label={t(`common:languageSwitcher.options.${locale}`)}
            aria-pressed={i18n.language === locale}
            onClick={() => void chooseLocale(locale)}
          >
            <span className="locale-label-full" aria-hidden="true">
              {t(`common:languageSwitcher.options.${locale}`)}
            </span>
            <span className="locale-label-short" aria-hidden="true">
              {t(`common:languageSwitcher.shortOptions.${locale}`)}
            </span>
          </button>
        </span>
      ))}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

const TOAST_DURATION_MS = 2000;

export function LanguageNotice() {
  const { i18n, t } = useTranslation("common");
  const [noticeSequence, setNoticeSequence] = useState(0);
  const visible = noticeSequence > 0;

  useEffect(() => {
    if (!visible) return;

    const timeoutId = window.setTimeout(() => setNoticeSequence(0), TOAST_DURATION_MS);
    return () => window.clearTimeout(timeoutId);
  }, [noticeSequence, visible]);

  useEffect(() => {
    const showNotice = () => setNoticeSequence((sequence) => sequence + 1);
    i18n.on("languageChanged", showNotice);
    return () => {
      i18n.off("languageChanged", showNotice);
    };
  }, [i18n]);

  if (!visible) return null;

  return (
    <p className="app-language-toast" role="status" aria-live="polite">
      {t("languageSwitcher.notice")}
    </p>
  );
}

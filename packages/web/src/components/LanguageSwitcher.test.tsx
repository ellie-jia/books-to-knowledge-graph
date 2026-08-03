import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18next, { i18nReady } from "../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../i18n/locale-preference.js";
import { LanguageSwitcher } from "./LanguageSwitcher.js";

beforeAll(async () => {
  await i18nReady;
});

beforeEach(async () => {
  await i18next.changeLanguage("zh-CN");
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LanguageSwitcher", () => {
  it("renders a select with an accessible label naming both locale options", () => {
    render(<LanguageSwitcher />);
    const select = screen.getByRole("combobox", { name: /语言|language/i });
    expect(select).toBeTruthy();
    expect(screen.getByRole("option", { name: "简体中文" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "English" })).toBeTruthy();
  });

  it("reflects the current i18next language as the selected value", () => {
    render(<LanguageSwitcher />);
    expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("zh-CN");
  });

  it("switches the UI language, persists the choice, and syncs <html lang> on a successful change", async () => {
    const user = userEvent.setup();
    render(<LanguageSwitcher />);

    await user.selectOptions(screen.getByRole("combobox"), "en-US");

    expect(i18next.language).toBe("en-US");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en-US");
    expect(document.documentElement.lang).toBe("en-US");
  });

  it("does not persist a preference when changeLanguage fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(i18next, "changeLanguage").mockRejectedValueOnce(new Error("boom"));
    render(<LanguageSwitcher />);

    await user.selectOptions(screen.getByRole("combobox"), "en-US");

    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
  });
});

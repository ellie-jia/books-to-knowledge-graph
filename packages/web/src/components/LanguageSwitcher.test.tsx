import { render, screen, within } from "@testing-library/react";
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
  it("renders an accessible single-choice button group with full labels and compact labels", () => {
    render(<LanguageSwitcher />);
    expect(screen.queryByRole("combobox")).toBeNull();
    const group = screen.getByRole("group", { name: /界面语言|Interface language/i });
    expect(within(group).getByRole("button", { name: "简体中文" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByText("中")).toBeTruthy();
    expect(within(group).getByText("EN")).toBeTruthy();
  });

  it("switches the UI language, persists the choice, and syncs <html lang> on a successful change", async () => {
    const user = userEvent.setup();
    render(<LanguageSwitcher />);

    await user.click(screen.getByRole("button", { name: "English" }));

    expect(i18next.language).toBe("en-US");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en-US");
    expect(document.documentElement.lang).toBe("en-US");
  });

  it("does not persist a preference when changeLanguage fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(i18next, "changeLanguage").mockRejectedValueOnce(new Error("boom"));
    render(<LanguageSwitcher />);

    await user.click(screen.getByRole("button", { name: "English" }));

    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
  });
});

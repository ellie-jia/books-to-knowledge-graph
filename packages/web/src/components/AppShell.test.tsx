import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import i18next, { i18nReady } from "../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../i18n/locale-preference.js";
import { AppShell } from "./AppShell.js";

beforeAll(async () => {
  await i18nReady;
});

beforeEach(async () => {
  await i18next.changeLanguage("zh-CN");
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderAppShell() {
  const router = createMemoryRouter(
    [{ path: "/", element: <AppShell />, children: [{ index: true, element: <div>content</div> }] }],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
}

describe("AppShell", () => {
  it("shows the language-content notice as a transient toast after switching", async () => {
    const timeoutSpy = vi.spyOn(window, "setTimeout");
    const user = userEvent.setup();
    renderAppShell();

    expect(screen.queryByRole("status")).toBeNull();
    await user.selectOptions(screen.getByRole("combobox"), "en-US");

    expect(screen.getByRole("status")).toHaveTextContent("Book content is shown in its original language.");
    await vi.waitFor(() => expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2000));
    const dismissNotice = timeoutSpy.mock.calls.find(([, delay]) => delay === 2000)?.[0];
    act(() => {
      if (typeof dismissNotice === "function") dismissNotice();
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("updates the app-level language label when switching language", async () => {
    const user = userEvent.setup();
    renderAppShell();

    expect(screen.getByRole("combobox", { name: "界面语言" })).toBeTruthy();

    await user.selectOptions(screen.getByRole("combobox"), "en-US");

    expect(i18next.language).toBe("en-US");
    expect(screen.getByRole("combobox", { name: "Interface language" })).toBeTruthy();
  });
});

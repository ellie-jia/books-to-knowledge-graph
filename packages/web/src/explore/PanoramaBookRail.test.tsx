import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import type { PanoramaBook } from "./knowledge-panorama-model.js";
import { PanoramaBookRail } from "./PanoramaBookRail.js";

beforeAll(async () => {
  await i18nReady;
});

const BOOKS: PanoramaBook[] = Array.from({ length: 9 }, (_, index) => ({
  key: `book-${index + 1}`,
  title: `第 ${index + 1} 本书`,
  displayIndex: index + 1,
  colorToken: `book-${(index % 5) + 1}`,
  themeCount: index + 1,
}));

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  private readonly callback: ResizeObserverCallback;
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe() {}
  disconnect() {
    this.disconnected = true;
  }
  unobserve() {}

  trigger(target: Element) {
    if (this.disconnected) return;
    this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}

function setRailDimensions(list: HTMLElement, clientWidth: number, cardWidth: number, rectWidth = cardWidth): HTMLElement {
  Object.defineProperty(list, "clientWidth", { configurable: true, value: clientWidth });
  list.style.gap = "10px";
  list.style.columnGap = "10px";
  const firstCard = list.querySelector<HTMLElement>('[role="listitem"]')!;
  Object.defineProperty(firstCard, "offsetWidth", { configurable: true, value: cardWidth });
  Object.defineProperty(firstCard, "getBoundingClientRect", {
    configurable: true,
    value: vi.fn(() => ({ width: rectWidth }) as DOMRect),
  });
  return firstCard;
}

describe("PanoramaBookRail", () => {
  beforeEach(() => {
    FakeResizeObserver.instances = [];
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps all books in one touch-scrollable rail with range controls", async () => {
    const user = userEvent.setup();
    const onSelectBook = vi.fn();
    render(<PanoramaBookRail books={BOOKS} selectedBookKeys={["book-1"]} onSelectBook={onSelectBook} />);

    const list = screen.getByRole("list", { name: "可比较书籍" });
    setRailDimensions(list, 330, 150);
    act(() => FakeResizeObserver.instances[0]!.trigger(list));
    expect(screen.getByText("显示 1–2 / 9 本")).toBeTruthy();
    expect(list).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "第 9 本书" })).toBeTruthy();
    const scrollBy = vi.fn();
    Object.defineProperty(list, "scrollBy", { configurable: true, value: scrollBy });
    expect(screen.getByRole("button", { name: "上一组书籍" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "下一组书籍" }));

    expect(screen.getByText("显示 2–3 / 9 本")).toBeTruthy();
    expect(screen.getByRole("button", { name: "第 1 本书" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "第 5 本书" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "第 2 本书" })).toHaveAttribute("aria-pressed", "false");
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    await user.click(list);
    await user.keyboard("{ArrowRight}");
    expect(scrollBy).toHaveBeenCalledTimes(2);
    const scrollTo = vi.fn();
    Object.defineProperty(list, "scrollTo", { configurable: true, value: scrollTo });
    await user.keyboard("{End}");
    expect(screen.getByText("显示 8–9 / 9 本")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    Object.defineProperty(list, "scrollLeft", { configurable: true, value: 1120, writable: true });
    fireEvent.scroll(list);
    expect(screen.getByText("显示 8–9 / 9 本")).toBeTruthy();
    expect(screen.getByRole("button", { name: "上一组书籍" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "下一组书籍" })).toBeDisabled();
  });

  it("recalculates the visible range and button boundary when the rail resizes", async () => {
    const user = userEvent.setup();
    render(<PanoramaBookRail books={BOOKS} selectedBookKeys={[]} onSelectBook={vi.fn()} />);
    const list = screen.getByRole("list", { name: "可比较书籍" });
    setRailDimensions(list, 330, 150);
    act(() => FakeResizeObserver.instances[0]!.trigger(list));

    const scrollTo = vi.fn();
    Object.defineProperty(list, "scrollTo", { configurable: true, value: scrollTo });
    await user.click(list);
    await user.keyboard("{End}");
    expect(screen.getByText("显示 8–9 / 9 本")).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一组书籍" })).toBeDisabled();

    setRailDimensions(list, 650, 150);
    act(() => FakeResizeObserver.instances[0]!.trigger(list));
    expect(screen.getByText("显示 6–9 / 9 本")).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一组书籍" })).toBeDisabled();
  });

  it("uses fractional rendered card widths when calculating complete visible cards", () => {
    render(<PanoramaBookRail books={BOOKS} selectedBookKeys={[]} onSelectBook={vi.fn()} />);
    const list = screen.getByRole("list", { name: "可比较书籍" });
    setRailDimensions(list, 629, 150, 149.75);

    act(() => FakeResizeObserver.instances[0]!.trigger(list));

    expect(screen.getByText("显示 1–4 / 9 本")).toBeTruthy();
  });

  it("treats a native scroll at the physical right edge as the final logical range", () => {
    render(<PanoramaBookRail books={BOOKS} selectedBookKeys={[]} onSelectBook={vi.fn()} />);
    const list = screen.getByRole("list", { name: "可比较书籍" });
    setRailDimensions(list, 410, 100);
    Object.defineProperties(list, {
      scrollWidth: { configurable: true, value: 980 },
      scrollLeft: { configurable: true, value: 570, writable: true },
    });
    act(() => FakeResizeObserver.instances[0]!.trigger(list));

    fireEvent.scroll(list);

    expect(screen.getByText("显示 7–9 / 9 本")).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一组书籍" })).toBeDisabled();
  });

  it("disconnects resize measurement when unmounted", () => {
    const addEventListener = vi.spyOn(window, "addEventListener");
    const removeEventListener = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<PanoramaBookRail books={BOOKS} selectedBookKeys={[]} onSelectBook={vi.fn()} />);
    const resizeListener = addEventListener.mock.calls.find(([type]) => type === "resize")?.[1];
    expect(resizeListener).toEqual(expect.any(Function));
    const list = screen.getByRole("list", { name: "可比较书籍" });
    const firstCard = setRailDimensions(list, 330, 150);
    const observer = FakeResizeObserver.instances[0]!;
    const getBoundingClientRect = vi.mocked(firstCard.getBoundingClientRect);
    act(() => observer.trigger(list));
    getBoundingClientRect.mockClear();

    unmount();
    expect(observer.disconnected).toBe(true);
    expect(removeEventListener).toHaveBeenCalledWith("resize", resizeListener);
    act(() => observer.trigger(list));

    expect(getBoundingClientRect).not.toHaveBeenCalled();
  });

  it("uses instant programmatic scrolling when reduced motion is requested", async () => {
    const user = userEvent.setup();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn(() => ({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as typeof window.matchMedia;
    try {
      render(<PanoramaBookRail books={BOOKS} selectedBookKeys={["book-1"]} onSelectBook={vi.fn()} />);
      const list = screen.getByRole("list", { name: "可比较书籍" });
      const scrollBy = vi.fn();
      Object.defineProperty(list, "scrollBy", { configurable: true, value: scrollBy });
      await user.click(screen.getByRole("button", { name: "下一组书籍" }));
      expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ behavior: "auto" }));
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("keeps the four-book fallback when ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<PanoramaBookRail books={BOOKS} selectedBookKeys={[]} onSelectBook={vi.fn()} />);

    expect(screen.getByText("显示 1–4 / 9 本")).toBeTruthy();
  });

  it("marks selected books and reports selection", async () => {
    const user = userEvent.setup();
    const onSelectBook = vi.fn();
    render(<PanoramaBookRail books={BOOKS.slice(0, 2)} selectedBookKeys={["book-1"]} onSelectBook={onSelectBook} />);

    expect(screen.getByRole("button", { name: "第 1 本书" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "第 2 本书" }));
    expect(onSelectBook).toHaveBeenCalledWith("book-2");
  });
});

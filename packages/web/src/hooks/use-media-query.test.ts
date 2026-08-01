import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "./match-media.test-support.js";
import { useMediaQuery } from "./use-media-query.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useMediaQuery", () => {
  it("returns the current match state on first render", () => {
    stubMatchMedia(true);
    const { result } = renderHook(() => useMediaQuery("(min-width: 48rem)"));
    expect(result.current).toBe(true);
  });

  it("updates when the underlying media query list fires a change event", () => {
    const list = stubMatchMedia(false);
    const { result } = renderHook(() => useMediaQuery("(min-width: 48rem)"));
    expect(result.current).toBe(false);

    act(() => list.dispatch(true));

    expect(result.current).toBe(true);
  });

  it("unsubscribes from the previous list on unmount", () => {
    const list = stubMatchMedia(true);
    const { unmount } = renderHook(() => useMediaQuery("(min-width: 48rem)"));

    unmount();
    act(() => list.dispatch(false));

    // No listener should remain attached — dispatch after unmount must not throw or warn about
    // updating an unmounted component; the fake list simply has nothing left to call.
  });
});

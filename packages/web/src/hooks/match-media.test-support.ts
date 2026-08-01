import { vi } from "vitest";

export type StubbedMediaQueryList = {
  matches: boolean;
  addEventListener: (type: "change", listener: (event: { matches: boolean }) => void) => void;
  removeEventListener: (type: "change", listener: (event: { matches: boolean }) => void) => void;
  dispatch(matches: boolean): void;
};

/** jsdom doesn't implement matchMedia at all; every test that renders a useMediaQuery consumer needs this. */
export function stubMatchMedia(initialMatches: boolean): StubbedMediaQueryList {
  let listener: ((event: { matches: boolean }) => void) | undefined;
  const list: StubbedMediaQueryList = {
    matches: initialMatches,
    addEventListener: (_type, callback) => {
      listener = callback;
    },
    removeEventListener: (_type, callback) => {
      if (listener === callback) listener = undefined;
    },
    dispatch(matches) {
      list.matches = matches;
      listener?.({ matches });
    },
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => list),
  );
  return list;
}

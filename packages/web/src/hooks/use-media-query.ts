import { useCallback, useSyncExternalStore } from "react";

/** `matchMedia`-backed responsive hook. Placement (side vs bottom-sheet) reacts to live resizes, not just first render. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const mediaQueryList = window.matchMedia(query);
      mediaQueryList.addEventListener("change", onChange);
      return () => mediaQueryList.removeEventListener("change", onChange);
    },
    [query],
  );
  const getSnapshot = useCallback(() => (
    typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false
  ), [query]);

  return useSyncExternalStore(subscribe, getSnapshot);
}

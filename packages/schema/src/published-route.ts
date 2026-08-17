export type PublishedRouteDecision =
  | { readonly kind: "invalid" }
  | { readonly kind: "static"; readonly root: "dist" | "local-sources"; readonly path: string }
  | { readonly kind: "spa" };

function hasExtension(pathname: string): boolean {
  const slash = pathname.lastIndexOf("/");
  const dot = pathname.lastIndexOf(".");
  return dot > slash;
}

function decodePath(requestUrl: string): string | null {
  try {
    const pathname = decodeURIComponent(requestUrl.split("?", 1)[0] ?? "/");
    if (!pathname.startsWith("/") || pathname.includes("\\") || pathname.split("/").some((part) => part === ".." || part === ".")) return null;
    return pathname;
  } catch {
    return null;
  }
}

/** Shared terminal-static-prefix and extension-aware SPA routing contract. */
export function resolvePublishedRoute(method: string, requestUrl: string): PublishedRouteDecision {
  if (method !== "GET" && method !== "HEAD") return { kind: "invalid" };
  const pathname = decodePath(requestUrl);
  if (!pathname) return { kind: "invalid" };
  if (pathname === "/local-sources" || pathname.startsWith("/local-sources/")) {
    return { kind: "static", root: "local-sources", path: pathname === "/local-sources" ? "index.json" : pathname.slice("/local-sources/".length) };
  }
  if (["/assets", "/data", "/skills"].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return { kind: "static", root: "dist", path: pathname.slice(1) };
  }
  if (pathname === "/") return { kind: "static", root: "dist", path: "index.html" };
  if (hasExtension(pathname)) return { kind: "static", root: "dist", path: pathname.slice(1) };
  return { kind: "spa" };
}

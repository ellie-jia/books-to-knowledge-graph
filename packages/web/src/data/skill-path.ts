import { collectionSkillManifestSchema, type CollectionSkillManifest, type SkillBrowseFile } from "@bkg/schema/src/collection-skill-manifest.js";
import { DIST_DATA_BASE, DIST_SKILLS_BASE } from "../data-paths.js";
import { DataLoadError, fetchJson } from "./fetch-json.js";
import { fetchText } from "./fetch-text.js";

export function loadSkillManifest(routeKey: string, signal?: AbortSignal): Promise<CollectionSkillManifest> {
  return fetchJson(
    `${DIST_DATA_BASE}/collections/${encodeURIComponent(routeKey)}/skill.json`,
    collectionSkillManifestSchema,
    signal,
  );
}

/** Encodes each POSIX segment independently so the real `/` separators survive. */
function skillFileUrl(routeKey: string, path: string): string {
  const encodedSegments = path.split("/").map(encodeURIComponent).join("/");
  return `${DIST_SKILLS_BASE}/${encodeURIComponent(routeKey)}/${encodedSegments}`;
}

/**
 * Only fetches a path that exactly matches an entry in the already-validated manifest —
 * the manifest is the sole browsing whitelist (regulation §6.9). A path that isn't in `files`
 * never reaches the network, regardless of how it was derived (tree click or Markdown link).
 */
export async function loadSkillFile(
  routeKey: string,
  path: string,
  files: readonly SkillBrowseFile[],
  signal?: AbortSignal,
): Promise<string> {
  if (!files.some((file) => file.path === path)) {
    throw new DataLoadError(path, "schema", "path is not present in the Skill manifest's files list");
  }
  return fetchText(skillFileUrl(routeKey, path), signal);
}

export type SkillLinkResolution =
  | { readonly kind: "internal"; readonly path: string; readonly fragment: string | null }
  | { readonly kind: "unsafe" };

const HAS_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function splitFragment(href: string): readonly [string, string | null] {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return [href, null];
  return [href.slice(0, hashIndex), href.slice(hashIndex + 1)];
}

/**
 * CommonMark's own link-destination normalization percent-encodes non-ASCII characters (e.g. a
 * Chinese heading fragment) before this ever sees the href — decode defensively so it matches the
 * heading id it was authored against. A malformed sequence isn't a safety concern for a fragment
 * (worst case: a harmless scroll-to-heading miss), so fall back to the raw value instead of
 * rejecting the whole link the way an unparseable *path* segment would be.
 */
function decodeFragment(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Resolves a Markdown link found inside one Skill file against the already-validated manifest.
 * Rejects (as `unsafe`) anything that isn't a plain relative path within the manifest: absolute
 * schemes, protocol-relative `//`, root-relative `/`, query strings, `..` traversal past the
 * manifest root, and any resolved path the manifest does not list. See regulation §6.9.
 */
export function resolveSkillLink(
  currentPath: string,
  href: string,
  files: readonly SkillBrowseFile[],
): SkillLinkResolution {
  if (href.startsWith("#")) {
    return { kind: "internal", path: currentPath, fragment: decodeFragment(href.slice(1)) };
  }
  if (HAS_SCHEME.test(href) || href.startsWith("//") || href.startsWith("/")) {
    return { kind: "unsafe" };
  }

  const [rawPathPart, rawFragment] = splitFragment(href);
  const fragment = decodeFragment(rawFragment);
  if (rawPathPart.includes("?")) return { kind: "unsafe" };

  // Markdown authors (or an adversary trying to obscure a traversal segment) may percent-encode
  // path characters, e.g. "modules%2Fstalemate.md" — decode before matching against the manifest
  // so the safety checks below see the real segments, not an opaque encoded blob.
  let pathPart: string;
  try {
    pathPart = decodeURIComponent(rawPathPart);
  } catch {
    return { kind: "unsafe" };
  }

  const stack = currentPath.split("/").slice(0, -1);
  for (const segment of pathPart.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return { kind: "unsafe" };
      stack.pop();
      continue;
    }
    stack.push(segment);
  }

  const resolvedPath = stack.join("/");
  if (!files.some((file) => file.path === resolvedPath)) return { kind: "unsafe" };
  return { kind: "internal", path: resolvedPath, fragment };
}

import { OPEN_COLLECTIONS_ACTION } from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";

/**
 * The only producer of the `open_collections` action (product-spec §6.8, §9). Renders exactly the
 * canonical JSON for stdout — no trailing newline of its own, matching `renderWorkflowResponse`'s
 * convention: the caller's own `console.log`/`print` supplies exactly one. Never starts a Web
 * server, never guesses a port, and never calls into a GUI directly — the Agent that reads this
 * action is expected to open the given site-relative path with whatever browsing capability it
 * already has in the current session.
 */
export function renderOpenCollectionsAction(): string {
  return canonicalJson(OPEN_COLLECTIONS_ACTION);
}

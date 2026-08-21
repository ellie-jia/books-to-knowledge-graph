import type { LoadedCuration } from "../curation/load-curation.js";
import { assertBookMapRetrievalQuality } from "../agent-curation/validate-book-maps.js";
import { validateInventoryPublicationConnectionAuthorityLock } from "../agent-curation/connection-validation.js";
import { assertQualityFactsPass, collectLoadedQualityInputs, computeQualityFacts } from "../agent-curation/quality-facts.js";
import { createInventoryReader, type AuthorityInventory } from "./authority-inventory.js";

/** Validates generic republish authority solely through the already-frozen inventory view. */
export async function assertAuthorityPublicationInvariants(input: {
  readonly workspaceRoot: string;
  readonly loadedAuthority: ReadonlyMap<string, LoadedCuration>;
  readonly inventory: AuthorityInventory;
}): Promise<void> {
  const reader = createInventoryReader(input.inventory);
  for (const [routeKey, loaded] of input.loadedAuthority) {
    assertBookMapRetrievalQuality(new Map(loaded.books.map((book) => [book.manifest.bookKey, book.bookMap])));
    const connections = await validateInventoryPublicationConnectionAuthorityLock({
      workspaceRoot: input.workspaceRoot,
      reader,
      routeKey,
      collection: loaded.collection,
      bookMaps: loaded.books.map((book) => ({ bookKey: book.manifest.bookKey, bookMap: book.bookMap })),
    });
    const profile = loaded.curationLock?.descriptor.profile;
    if (!profile) throw new Error(`authority Collection 缺少有效 curation profile：${routeKey}`);
    try {
      assertQualityFactsPass(computeQualityFacts(await collectLoadedQualityInputs({
        loaded,
        profile,
        connections,
        processAudit: null,
      })));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`发布被阻断：authority product quality invariant failed (${detail})`, { cause: error });
    }
  }
}

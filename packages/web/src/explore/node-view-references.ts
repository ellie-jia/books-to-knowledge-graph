import type { ViewIndex } from "@bkg/schema";
import { classifyExploreEntry, exploreEntryHref, exploreEntryKey, type ExploreCategory } from "./explore-index-model.js";

export type NodeViewReference = {
  readonly key: string;
  readonly title: string;
  readonly category: ExploreCategory;
  readonly href: string;
};

export function buildNodeViewReferences(routeKey: string, nodeId: string, index: ViewIndex): readonly NodeViewReference[] {
  return index.entries
    .map((entry) => {
      const category = classifyExploreEntry(entry);
      return category === null || !entry.nodeIds.includes(nodeId)
        ? null
        : {
            key: exploreEntryKey(entry),
            title: entry.title,
            category,
            href: exploreEntryHref(routeKey, entry),
          };
    })
    .filter((reference): reference is NodeViewReference => reference !== null)
    .sort((left, right) => {
      const leftEntry = index.entries.find((entry) => exploreEntryKey(entry) === left.key)!;
      const rightEntry = index.entries.find((entry) => exploreEntryKey(entry) === right.key)!;
      return leftEntry.priority - rightEntry.priority || left.key.localeCompare(right.key);
    });
}

import type { BookCanvas, CanvasRuntimeGroup } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";
import { deriveEdgeId, deriveNodeId } from "./ids.js";
import { layoutPreset } from "./views/layout.js";

export async function buildBookCanvas(
  input: CompileInput,
  data: DistData,
  bookKey: string,
): Promise<BookCanvas> {
  const book = input.books.find((candidate) => candidate.manifest.bookKey === bookKey);
  if (!book) throw new Error(`单书 Canvas 引用了不存在的书：${bookKey}`);

  const containerId = `book/${bookKey}`;
  const groups: CanvasRuntimeGroup[] = [
    {
      id: containerId,
      key: bookKey,
      bookKey,
      parentGroupId: null,
      title: book.bookMap.short_title,
      order: 1,
      kind: "book",
      placement: null,
      nodeIds: [],
    },
    ...book.bookMap.themes.map((theme, index) => ({
      id: `${bookKey}/${theme.key}`,
      key: theme.key,
      bookKey,
      parentGroupId: containerId,
      title: theme.title,
      order: index + 2,
      kind: "semantic" as const,
      placement: null,
      nodeIds: theme.itemRefs.map((itemKey) => deriveNodeId(bookKey, itemKey)),
    })),
  ];
  const edgeIds = book.bookMap.relations.map((relation) => deriveEdgeId(bookKey, relation.key)).sort();
  const ownEdges = data.edges.filter((edge) => edgeIds.includes(edge.id));
  const laidOut = await layoutPreset(
    { kind: "full-graph", layout: "containers", highlightEdgeIds: edgeIds },
    groups,
    { edges: ownEdges, supportLinks: [] },
  );

  return {
    layout: "containers",
    groups,
    positions: laidOut.positions,
    edgeIds,
  };
}

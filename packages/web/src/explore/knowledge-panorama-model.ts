import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, KnowledgeEdgeType } from "@bkg/schema";

export type PanoramaBook = {
  readonly key: string;
  readonly title: string;
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly themeCount: number;
};

export type PanoramaTheme = {
  readonly id: string;
  readonly key: string;
  readonly bookKey: string;
  readonly bookTitle: string;
  readonly title: string;
  readonly summary: string;
  readonly nodeIds: readonly string[];
};

export type PanoramaRelationCell = {
  readonly rowThemeId: string;
  readonly columnThemeId: string;
  readonly edgeIds: readonly string[];
  readonly relationTypes: readonly KnowledgeEdgeType[];
};

export type PanoramaMatrix = {
  readonly rowBook: PanoramaBook;
  readonly columnBook: PanoramaBook;
  readonly rowThemes: readonly PanoramaTheme[];
  readonly columnThemes: readonly PanoramaTheme[];
  readonly cells: readonly PanoramaRelationCell[];
};

export type KnowledgePanoramaModel = {
  readonly books: readonly PanoramaBook[];
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly selectedBookKeys: readonly string[];
  readonly selectedThemes: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly relationCountByBookPair: Readonly<Record<string, number>>;
  readonly relationCountByBookKey: Readonly<Record<string, number>>;
  readonly matrix: PanoramaMatrix | null;
};

function sortedUnique<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function sameValues(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function bookSort(left: PanoramaBook, right: PanoramaBook): number {
  return left.displayIndex - right.displayIndex || left.key.localeCompare(right.key);
}

export function defaultPanoramaSelection(books: readonly BookRuntime[]): readonly string[] {
  return books
    .map((book) => ({ key: book.key, displayIndex: book.displayIndex }))
    .sort((left, right) => left.displayIndex - right.displayIndex || left.key.localeCompare(right.key))
    .slice(0, 2)
    .map((book) => book.key);
}

export function updatePanoramaSelection(current: readonly string[], clickedBookKey: string): readonly string[] {
  const selected = [...new Set(current)].filter((key) => key.length > 0);
  if (selected.includes(clickedBookKey)) {
    return selected.length === 1 ? selected : selected.filter((key) => key !== clickedBookKey);
  }
  if (selected.length === 0) return [clickedBookKey];
  if (selected.length === 1) return [...selected, clickedBookKey];
  return [selected[0]!, clickedBookKey];
}

function panoramaBooks(books: readonly BookRuntime[]): PanoramaBook[] {
  const result = books.map((book) => ({
    key: book.key,
    title: book.title,
    displayIndex: book.displayIndex,
    colorToken: book.colorToken,
    themeCount: book.themes.length,
  }));
  if (new Set(result.map((book) => book.key)).size !== result.length) {
    throw new Error("Knowledge panorama 的 BookRuntime bookKey 不得重复");
  }
  return result.sort(bookSort);
}

function themesForBook(book: BookRuntime, preset: CanvasRuntimePreset): PanoramaTheme[] {
  const runtimeThemes = new Map<string, BookRuntime["themes"][number]>();
  for (const theme of book.themes) {
    if (runtimeThemes.has(theme.key)) throw new Error(`BookRuntime 主题重复：${book.key}/${theme.key}`);
    runtimeThemes.set(theme.key, theme);
  }
  const containers = preset.groups.filter(
    (group) => group.kind === "book" && group.bookKey === book.key && group.parentGroupId === null,
  );
  if (containers.length !== 1) throw new Error(`full-graph 缺少唯一书籍容器：${book.key}`);
  const container = containers[0]!;
  const groups = preset.groups.filter(
    (group) => group.kind === "semantic" && group.bookKey === book.key && group.parentGroupId === container.id,
  );
  if (groups.length !== runtimeThemes.size) {
    throw new Error(`full-graph 与 BookRuntime 主题数量不一致：${book.key}`);
  }
  const seen = new Set<string>();
  return groups
    .slice()
    .sort((left, right) => left.order - right.order || left.key.localeCompare(right.key))
    .map((group) => {
      const theme = runtimeThemes.get(group.key);
      if (!theme) throw new Error(`full-graph 找不到 BookRuntime 主题：${book.key}/${group.key}`);
      if (seen.has(group.key)) throw new Error(`full-graph 主题重复：${book.key}/${group.key}`);
      seen.add(group.key);
      const runtimeNodeIds = sortedUnique(theme.nodeIds);
      const groupNodeIds = sortedUnique(group.nodeIds);
      if (group.title !== theme.title) throw new Error(`主题标题不一致：${book.key}/${group.key}`);
      if (!sameValues(runtimeNodeIds, groupNodeIds)) throw new Error(`主题节点集合不一致：${book.key}/${group.key}`);
      return {
        id: `theme:${book.key}:${theme.key}`,
        key: theme.key,
        bookKey: book.key,
        bookTitle: book.title,
        title: theme.title,
        summary: theme.summary,
        nodeIds: runtimeNodeIds,
      };
    });
}

export function buildPanoramaModel(input: {
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly preset: CanvasRuntimePreset;
  readonly selectedBookKeys: readonly string[];
}): KnowledgePanoramaModel {
  const books = panoramaBooks(input.books);
  const bookByKey = new Map(books.map((book) => [book.key, book]));
  const themesByBook = new Map(input.books.map((book) => [book.key, themesForBook(book, input.preset)]));
  const themesByBookRecord = Object.fromEntries(books.map((book) => [book.key, themesByBook.get(book.key) ?? []]));
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  for (const edge of input.edges) {
    if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) {
      throw new Error(`full-graph relation 引用了不存在的节点：${edge.id}`);
    }
  }
  const relationIdsByBookPair = new Map<string, Set<string>>();
  for (const edge of input.edges) {
    const fromBook = nodeById.get(edge.from)?.bookKey;
    const toBook = nodeById.get(edge.to)?.bookKey;
    if (!fromBook || !toBook || fromBook === toBook || !bookByKey.has(fromBook) || !bookByKey.has(toBook)) continue;
    const [lower, higher] = [fromBook, toBook].sort((left, right) => left.localeCompare(right));
    const pairKey = `${lower}|${higher}`;
    const ids = relationIdsByBookPair.get(pairKey) ?? new Set<string>();
    ids.add(edge.id);
    relationIdsByBookPair.set(pairKey, ids);
  }
  const relationCountByBookPair = Object.fromEntries(
    [...relationIdsByBookPair.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, ids]) => [key, ids.size]),
  );
  const selectedBookKeys = [...new Set(input.selectedBookKeys)]
    .filter((key) => bookByKey.has(key))
    .slice(0, 2);
  const normalizedSelection = selectedBookKeys.length > 0 ? selectedBookKeys : defaultPanoramaSelection(input.books);
  const selectedThemes = Object.fromEntries(
    normalizedSelection.map((bookKey) => [bookKey, themesByBook.get(bookKey) ?? []]),
  );
  const anchorKey = normalizedSelection[0];
  const relationCountByBookKey = Object.fromEntries(books.map((book) => {
    if (!anchorKey || book.key === anchorKey) {
      const selectedOther = normalizedSelection.find((key) => key !== anchorKey);
      const pairKey = anchorKey && selectedOther
        ? [anchorKey, selectedOther].sort((left, right) => left.localeCompare(right)).join("|")
        : null;
      return [book.key, pairKey ? relationCountByBookPair[pairKey] ?? 0 : 0];
    }
    const pairKey = [anchorKey, book.key].sort((left, right) => left.localeCompare(right)).join("|");
    return [book.key, relationCountByBookPair[pairKey] ?? 0];
  }));
  if (normalizedSelection.length < 2) {
    return { books, themesByBook: themesByBookRecord, selectedBookKeys: normalizedSelection, selectedThemes, relationCountByBookPair, relationCountByBookKey, matrix: null };
  }

  const selectedBooks = normalizedSelection.map((key) => bookByKey.get(key)!);
  const [firstBook, secondBook] = selectedBooks as [PanoramaBook, PanoramaBook];
  const rowBook = firstBook.themeCount > secondBook.themeCount
    || (firstBook.themeCount === secondBook.themeCount && bookSort(firstBook, secondBook) <= 0)
    ? firstBook
    : secondBook;
  const columnBook = rowBook.key === firstBook.key ? secondBook : firstBook;
  const rowThemes = selectedThemes[rowBook.key] ?? [];
  const columnThemes = selectedThemes[columnBook.key] ?? [];
  const edgeByTheme = (theme: PanoramaTheme): ReadonlySet<string> => new Set(theme.nodeIds);
  const cells = rowThemes.flatMap((rowTheme) => columnThemes.map((columnTheme) => {
    const rowNodeIds = edgeByTheme(rowTheme);
    const columnNodeIds = edgeByTheme(columnTheme);
    const cellEdges = input.edges.filter((edge) =>
      (rowNodeIds.has(edge.from) && columnNodeIds.has(edge.to))
      || (rowNodeIds.has(edge.to) && columnNodeIds.has(edge.from)),
    );
    for (const edge of cellEdges) {
      if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) {
        throw new Error(`full-graph relation 引用了不存在的节点：${edge.id}`);
      }
    }
    return {
      rowThemeId: rowTheme.id,
      columnThemeId: columnTheme.id,
      edgeIds: cellEdges.map((edge) => edge.id).sort((left, right) => left.localeCompare(right)),
      relationTypes: sortedUnique(cellEdges.map((edge) => edge.type)),
    };
  }));
  return {
    books,
    themesByBook: themesByBookRecord,
    selectedBookKeys: normalizedSelection,
    selectedThemes,
    relationCountByBookPair,
    relationCountByBookKey,
    matrix: { rowBook, columnBook, rowThemes, columnThemes, cells },
  };
}

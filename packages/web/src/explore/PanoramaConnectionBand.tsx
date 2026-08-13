import type { PanoramaBook } from "./knowledge-panorama-model.js";

export function PanoramaConnectionBand({ books, selectedBookKeys, relationCountByBookPair }: {
  readonly books: readonly PanoramaBook[];
  readonly selectedBookKeys: readonly string[];
  readonly relationCountByBookPair: Readonly<Record<string, number>>;
}) {
  if (books.length < 2 || books.length > 4) return null;
  const width = 720;
  const height = 92;
  const step = width / (books.length - 1);
  const selected = new Set(selectedBookKeys);
  return (
    <div className="panorama-connection-band" data-testid="panorama-connection-band">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-hidden="true" focusable="false">
        {books.slice(0, -1).map((book, index) => {
          const next = books[index + 1]!;
          const pairKey = [book.key, next.key].sort((left, right) => left.localeCompare(right)).join("|");
          const isSelected = selected.has(book.key) && selected.has(next.key);
          const weight = Math.min(8, 1 + (relationCountByBookPair[pairKey] ?? 0) / 2);
          const x1 = index * step;
          const x2 = (index + 1) * step;
          return <path key={pairKey} className={isSelected ? "is-selected" : undefined} d={`M ${x1} 68 C ${x1 + step / 2} 8, ${x2 - step / 2} 8, ${x2} 68`} strokeWidth={isSelected ? weight + 1 : weight} />;
        })}
      </svg>
    </div>
  );
}

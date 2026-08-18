import type { BookRuntime } from "@bkg/schema";
import { useEffect, useId, useState } from "react";

const SEGMENT_LIMIT = 3;

type BookPickerProps = {
  readonly books: readonly Pick<BookRuntime, "key" | "title" | "displayIndex">[];
  readonly activeBookKey: string;
  readonly label: string;
  readonly searchPlaceholder: string;
  readonly placement: "desktop" | "mobile";
  readonly variant?: "adaptive" | "strip";
  readonly onSelectBook: (bookKey: string) => void;
};

export function BookPicker({
  books,
  activeBookKey,
  label,
  searchPlaceholder,
  placement,
  variant = "adaptive",
  onSelectBook,
}: BookPickerProps) {
  const activeBook = books.find((book) => book.key === activeBookKey) ?? books[0];
  const inputId = useId();
  const listId = `${inputId}-options`;
  const optionLabel = (book: Pick<BookRuntime, "title" | "displayIndex">) => `${book.displayIndex}. ${book.title}`;
  const [query, setQuery] = useState(activeBook ? optionLabel(activeBook) : "");

  useEffect(() => {
    setQuery(activeBook ? optionLabel(activeBook) : "");
  }, [activeBook?.key, activeBook?.title, activeBook?.displayIndex]);

  const orderedBooks = [...books].sort((left, right) => left.displayIndex - right.displayIndex);

  if (variant === "strip") {
    return (
      <div className="source-book-picker source-book-picker--strip" role="group" aria-label={label}>
        {orderedBooks.map((book) => (
          <button
            key={book.key}
            type="button"
            aria-label={book.title}
            aria-pressed={book.key === activeBookKey}
            onClick={() => onSelectBook(book.key)}
          >
            <span>{book.displayIndex}.</span> {book.title}
          </button>
        ))}
      </div>
    );
  }

  if (placement === "mobile") {
    return (
      <label className="source-book-picker source-book-picker--mobile" htmlFor={inputId}>
        <span>{label}</span>
        <select id={inputId} value={activeBookKey} aria-label={label} onChange={(event) => onSelectBook(event.target.value)}>
          {books.map((book) => (
            <option key={book.key} value={book.key}>
              {book.title}
            </option>
          ))}
        </select>
      </label>
    );
  }

  if (books.length <= SEGMENT_LIMIT) {
    return (
      <div className="source-book-picker source-book-picker--desktop source-book-picker--segmented" role="group" aria-label={label}>
        {books.map((book) => (
          <button key={book.key} type="button" aria-pressed={book.key === activeBookKey} onClick={() => onSelectBook(book.key)}>
            {book.title}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="source-book-picker source-book-picker--desktop source-book-picker--searchable">
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        role="combobox"
        aria-autocomplete="list"
        aria-controls={listId}
        list={listId}
        value={query}
        placeholder={searchPlaceholder}
        onChange={(event) => {
          const nextQuery = event.target.value;
          setQuery(nextQuery);
          const match = books.find((book) => optionLabel(book) === nextQuery);
          if (match) onSelectBook(match.key);
        }}
        onBlur={() => setQuery(activeBook ? optionLabel(activeBook) : "")}
      />
      <datalist id={listId}>
        {books.map((book) => (
          <option key={book.key} value={optionLabel(book)} />
        ))}
      </datalist>
    </div>
  );
}

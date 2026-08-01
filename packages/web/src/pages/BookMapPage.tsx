import type { BookRuntime } from "@bkg/schema";
import { type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { loadBook } from "../data/runtime-data.js";

export type BookMapLoaderData = { readonly book: BookRuntime };

export async function loader({ params, request }: LoaderFunctionArgs): Promise<BookMapLoaderData> {
  const book = await loadBook(params.bookKey!, request.signal);
  return { book };
}

/** Task 5 stub: title + loader data probe only. Real theme-grouped map lands in Task 9. */
export function BookMapPage() {
  const { book } = useLoaderData() as BookMapLoaderData;

  return (
    <div data-testid="page-book">
      <h1>{book.title}</h1>
      <p data-testid="book-node-count">{book.nodeIds.length}</p>
    </div>
  );
}

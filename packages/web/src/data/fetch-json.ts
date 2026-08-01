import type { ZodType, ZodTypeDef } from "zod";

export type DataLoadErrorKind = "http" | "invalid-json" | "schema";

export class DataLoadError extends Error {
  constructor(
    readonly path: string,
    readonly kind: DataLoadErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(`${path}: ${message}`);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

// The Input parameter is pinned to `unknown` (not left to default to Output) so a schema with a
// `.default()` field — where Input and Output legitimately differ — can't pull T's inference
// toward the wider, still-optional Input shape; only the Output position drives T.
export async function fetchJson<T>(
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  // exactOptionalPropertyTypes forbids `{ signal: undefined }` from satisfying RequestInit's
  // `signal?: AbortSignal | null` — omit the key entirely rather than assigning it undefined.
  const response = await fetch(path, signal ? { signal } : {});
  if (!response.ok) throw new DataLoadError(path, "http", `HTTP ${response.status}`, response.status);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new DataLoadError(path, "invalid-json", "invalid JSON");
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new DataLoadError(path, "schema", parsed.error.message);
  return parsed.data;
}

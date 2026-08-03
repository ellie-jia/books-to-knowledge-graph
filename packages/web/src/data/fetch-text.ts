import { DataLoadError } from "./fetch-json.js";

/**
 * Raw-text fetch for Skill files: Markdown and JSON alike are read as text here.
 * JSON parsing for `.json` Skill files happens in the Skill browser UI, not in the data layer —
 * this loader has no opinion about the file's content shape, only whether the fetch succeeded.
 */
export async function fetchText(path: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(path, signal ? { signal } : {});
  if (!response.ok) throw new DataLoadError(path, "http", `HTTP ${response.status}`, response.status);
  return response.text();
}

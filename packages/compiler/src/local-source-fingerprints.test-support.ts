import type { CompileInput } from "./compile-input.js";
import { buildLocalSources } from "./emit-local-sources.js";

/**
 * 测试专用：buildDistData 不再兜底 localSourceFingerprint（Task 7），
 * 每个调用点都必须显式提供。真实调用链（cli.ts、compile staging）从 buildLocalSources
 * 算出真实指纹；测试没有理由重新发明这份配对逻辑，直接复用同一个函数即可。
 */
export function localSourceFingerprintsFor(input: CompileInput): Record<string, string> {
  return Object.fromEntries(
    buildLocalSources(input).books.map((book) => [book.bookKey, book.fingerprint]),
  );
}

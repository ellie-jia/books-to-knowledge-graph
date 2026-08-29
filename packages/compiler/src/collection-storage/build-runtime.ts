import type {
  BookRuntime,
  ChapterCoverageReport,
  ChapterDigestRuntime,
  CollectionOverview,
  KnowledgePresentation,
  MethodChainRuntime,
  PortableExcerptPolicy,
  ViewIndex,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildChapterDigestOutputs } from "../emit-chapter-digests.js";
import { buildDistData, type DistData } from "../emit-dist-data.js";
import { buildLocalSources, type LocalSources } from "../emit-local-sources.js";
import { buildOverview } from "../emit-overview.js";
import { buildCollectionSkill, type SkillBuild } from "../skill/build-skill.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "../views/emit-view-index.js";
import { registerSkillExcerptUsage } from "../portability/excerpt-budget.js";

export type CollectionRuntimeBuild = {
  readonly localSources: LocalSources;
  readonly data: DistData;
  readonly bookRuntimes: readonly BookRuntime[];
  readonly canvas: KnowledgePresentation;
  readonly methodChains: readonly MethodChainRuntime[];
  readonly viewIndex: ViewIndex;
  readonly overview: CollectionOverview;
  readonly skill: SkillBuild;
  readonly presentationKeys: readonly string[];
  readonly chapterDigests: readonly { readonly bookKey: string; readonly digest: ChapterDigestRuntime }[];
  readonly chapterCoverageReports: readonly ChapterCoverageReport[];
};

/**
 * Everything D1/D2/the Skill renderer compute purely from a `CompileInput`, shared by candidate
 * validation and direct activation so neither can silently diverge from the same chain.
 */
export async function buildCollectionRuntime(
  input: CompileInput,
  options: { readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy> } = {},
): Promise<CollectionRuntimeBuild> {
  const localSources = buildLocalSources(input);
  const localSourceFingerprints = Object.fromEntries(
    localSources.books.map((book) => [book.bookKey, book.fingerprint]),
  );
  const initialData = buildDistData(input, {
    localSourceFingerprints,
    ...(options.portableExcerptPolicy ? { portableExcerptPolicy: options.portableExcerptPolicy } : {}),
  });
  const bookRuntimes = await buildBookRuntimes(input, initialData);
  const canvas = await buildCanvas(input, initialData);
  const methodChains = buildMethodChains(input, initialData);
  const viewIndex = buildViewIndex(initialData, canvas, methodChains);
  const keys = presentationKeys(canvas, methodChains);
  const overview = buildOverview(input, initialData, viewIndex);
  const chapterDigests = input.books.flatMap((book) =>
    buildChapterDigestOutputs(book).map((entry) => ({ bookKey: book.manifest.bookKey, digest: entry.runtime })),
  );
  const chapterCoverageReports = input.books
    .map((book) => book.chapterDigests?.report)
    .filter((report): report is ChapterCoverageReport => report !== undefined);
  const skill = buildCollectionSkill({
    input,
    data: initialData,
    books: bookRuntimes,
    canvas,
    methodChains,
    viewIndex,
    chapterDigests,
    chapterCoverageReports,
  });
  const data: DistData = {
    ...initialData,
    excerptRegistry: registerSkillExcerptUsage(initialData.excerptRegistry, skill, input.collection.id, input.routeKey),
  };
  return {
    localSources,
    data,
    bookRuntimes,
    canvas,
    methodChains,
    viewIndex,
    overview,
    skill,
    presentationKeys: keys,
    chapterDigests,
    chapterCoverageReports,
  };
}

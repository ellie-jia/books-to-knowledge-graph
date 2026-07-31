import type { CollectionCuration, CollectionSynthesis, Connections } from "@bkg/schema";
import type { LoadedBook, LoadedCuration } from "./curation/load-curation.js";
import type { LoadedFixture } from "./load-fixture.js";
import type { LoadedViews } from "./views/load-views.js";

/**
 * 编译器的唯一输入形状。fixture 与正式策展各自适配到它，
 * 下游只认这一种类型——两条编译分支会让 fixture 测试全绿而正式构建全红，
 * 而 fixture 是 CI 唯一能跑的那条（样书受版权保护，不在版本控制内）。
 */
export type CompileInput = {
  readonly dataOrigin: "synthetic_fixture" | "formal_curation";
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly synthesis: CollectionSynthesis;
  readonly views: LoadedViews;
  readonly isolatedSourceRefs: readonly string[];
  readonly curationFingerprint: string;
};

/** Publication-only derived input. It is never written back to authoritative curation. */
export type PublicationProjection = Omit<CompileInput, "isolatedSourceRefs"> & {
  readonly isolatedSourceRefs: readonly [];
};

export function fixtureToCompileInput(fixture: LoadedFixture): CompileInput {
  return {
    dataOrigin: "synthetic_fixture",
    routeKey: fixture.routeKey,
    collection: fixture.collection,
    books: fixture.books,
    connections: fixture.connections,
    synthesis: fixture.synthesis,
    views: fixture.views,
    isolatedSourceRefs: fixture.isolatedSourceRefs,
    curationFingerprint: fixture.curationFingerprint,
  };
}

export function curationToCompileInput(curation: LoadedCuration): CompileInput {
  return {
    dataOrigin: "formal_curation",
    routeKey: curation.routeKey,
    collection: curation.collection,
    books: curation.books,
    connections: curation.connections,
    synthesis: curation.synthesis,
    views: curation.views,
    isolatedSourceRefs: curation.isolatedSourceRefs,
    curationFingerprint: curation.curationFingerprint,
  };
}

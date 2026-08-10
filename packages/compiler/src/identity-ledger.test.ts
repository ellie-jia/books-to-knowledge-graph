import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { identityLockSchema, type IdentityLock, type IdentityLockV1 } from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import { compile } from "./cli.js";
import { fixtureToCompileInput, type CompileInput, type PublicationProjection } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import {
  type Authoritative,
  buildIdentityCandidates,
  buildPublicationIdentityCandidates,
  loadAuthoritativeIdentity,
} from "./identity-ledger.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";
import { DIST_DIR, IDENTITY_NEXT_DIR } from "./paths.js";
import { buildIsolationPlan, projectCompileInput } from "./publication/isolation.js";
import { createInventoryReader, type AuthorityInventory } from "./publication/authority-inventory.js";

const FIXTURE = "fixtures/ui/minimal";

let outDir = "";

afterEach(async () => {
  if (outDir) await rm(outDir, { recursive: true, force: true });
  outDir = "";
});

async function compileToTemp(): Promise<string> {
  outDir = await mkdtemp(join(tmpdir(), "bkg-identity-"));
  await compile({ fixtureRoot: FIXTURE, outRoot: outDir });
  return outDir;
}

async function loadInput(): Promise<CompileInput> {
  return fixtureToCompileInput(await loadFixture(FIXTURE));
}

function build(input: CompileInput): DistData {
  return buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) });
}

function emptyLedger(): IdentityLockV1 {
  return { schemaVersion: 1, publishedKeys: { items: {}, relations: {}, sources: {}, presentations: {} } };
}

function ledgerWith(partial: Partial<IdentityLockV1["publishedKeys"]>): IdentityLockV1 {
  return { schemaVersion: 1, publishedKeys: { ...emptyLedger().publishedKeys, ...partial } };
}

function active(hash = `sha256:${"1".repeat(64)}`) {
  return { status: "active" as const, firstPublishedManifestHash: hash };
}

function retired(hash = `sha256:${"1".repeat(64)}`) {
  return { status: "retired" as const, firstPublishedManifestHash: hash };
}

/** 两本书各自新增一个语义 key 完全相同的 item，用于验证账本不会把两本书的同名局部 key 合并。 */
async function inputWithSharedItemKey(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => ({
    ...book,
    bookMap: {
      ...book.bookMap,
      items: [
        ...book.bookMap.items,
        {
          key: "shared-key",
          type: "claim" as const,
          title: "共享 key 占位项",
          summary: "用于验证账本不会把两本书的同名局部 key 合并成一份。",
          // 每本书用它自己已声明的 source label，不跨书借用。
          sourceRefs: [Object.keys(book.bookMap.sources)[0]!],
          provenance: "author_explicit" as const,
          titleSource: "curated_label" as const,
        },
      ],
    },
  }));
  return { ...input, books };
}

/** fixture-alpha 显式声明一个从未出现在 items 里的 retiredKey。 */
async function inputWithRetiredItem(): Promise<CompileInput> {
  const input = await loadInput();
  const books = input.books.map((book) => {
    if (book.manifest.bookKey !== "fixture-alpha") return book;
    return {
      ...book,
      bookMap: {
        ...book.bookMap,
        retiredKeys: {
          ...book.bookMap.retiredKeys,
          items: [...book.bookMap.retiredKeys.items, "retired-item"],
        },
      },
    };
  });
  return { ...input, books };
}

describe("identity ledger candidates", () => {
  it("keeps one ledger per book and one for the collection", async () => {
    const input = await loadInput();
    const candidates = buildIdentityCandidates(input, build(input), {});
    expect(Object.keys(candidates.books).sort()).toEqual(
      input.books.map((book) => book.manifest.bookKey).sort(),
    );
    expect(candidates.collection).toBeTruthy();
  });

  it("never merges two books into one ledger", async () => {
    const input = await inputWithSharedItemKey();
    const candidates = buildIdentityCandidates(input, build(input), {});
    for (const bookKey of Object.keys(candidates.books)) {
      expect(Object.keys(candidates.books[bookKey]!.publishedKeys.items)).toContain("shared-key");
    }
  });

  it("puts book-internal relations in the book ledger and cross-book ones in the collection ledger", async () => {
    const input = await loadInput();
    const candidates = buildIdentityCandidates(input, build(input), {});
    expect(Object.keys(candidates.books["fixture-alpha"]!.publishedKeys.relations)).toEqual([
      "suspend-before-confirm",
    ]);
    const crossKeys = input.connections.connections.map((connection) => connection.key).sort();
    expect(Object.keys(candidates.collection.publishedKeys.relations).sort()).toEqual(crossKeys);
  });

  it("satisfies the identity lock schema on every ledger", async () => {
    const input = await loadInput();
    const candidates = buildIdentityCandidates(input, build(input), {});
    for (const ledger of [...Object.values(candidates.books), candidates.collection]) {
      expect(identityLockSchema.parse(ledger)).toBeTruthy();
    }
  });

  it("preserves the first published hash for keys already in the authoritative ledger", async () => {
    /** 账本的全部意义：运行时 id 一旦发布就不能因为重新编译而漂移。 */
    const input = await loadInput();
    const pinned = "sha256:" + "9".repeat(64);
    const previous: Authoritative = {
      books: {
        "fixture-alpha": ledgerWith({ items: { "suspend-core-dispute": active(pinned) } }),
      },
      collection: emptyLedger(),
    };
    const next = buildIdentityCandidates(input, build(input), previous);
    expect(
      next.books["fixture-alpha"]!.publishedKeys.items["suspend-core-dispute"]!
        .firstPublishedManifestHash,
    ).toBe(pinned);
  });

  it("auto-retires a key that vanished from the current YAML", async () => {
    /** 规格 §7.2：即使 Agent 忘了写 retiredKeys。只处理 retiredKeys 等于信任 Agent
        记得声明删除，而 §14 要求账本能检测遗漏的删除。 */
    const input = await loadInput();
    const previous: Authoritative = {
      books: { "fixture-alpha": ledgerWith({ items: { "long-gone": active() } }) },
      collection: emptyLedger(),
    };
    const next = buildIdentityCandidates(input, build(input), previous);
    expect(next.books["fixture-alpha"]!.publishedKeys.items["long-gone"]!.status).toBe("retired");
  });

  it("retires a declared retiredKey instead of deleting it", async () => {
    /** 删掉等于让这个 key 重新变成可用，下一次策展可能把它分配给别的知识项。 */
    const input = await inputWithRetiredItem();
    const candidates = buildIdentityCandidates(input, build(input), {});
    const items = candidates.books["fixture-alpha"]!.publishedKeys.items;
    expect(items["retired-item"]!.status).toBe("retired");
  });

  it("fails the compile when a retired key reappears", async () => {
    /** 规格 §7.2：V1 不允许一个退休 key 静默指向新概念。 */
    const input = await loadInput();
    const previous: Authoritative = {
      books: {
        "fixture-alpha": ledgerWith({ items: { "suspend-core-dispute": retired() } }),
      },
      collection: emptyLedger(),
    };
    expect(() => buildIdentityCandidates(input, build(input), previous)).toThrow(/退休/);
  });

  it("is byte-identical across repeated compiles", async () => {
    const input = await loadInput();
    const data = build(input);
    const once = canonicalJsonFile(buildIdentityCandidates(input, data, {}));
    expect(canonicalJsonFile(buildIdentityCandidates(input, data, {}))).toBe(once);
  });

  it("writes .next files under identity-next, never into dist/data", async () => {
    const out = await compileToTemp();
    await expect(
      stat(join(out, IDENTITY_NEXT_DIR, "books/fixture-alpha/identity.lock.next.json")),
    ).resolves.toBeTruthy();
    await expect(
      stat(join(out, IDENTITY_NEXT_DIR, "collections/fixture-collection--f00001/identity.lock.next.json")),
    ).resolves.toBeTruthy();
    const distFiles = (await readdir(join(out, DIST_DIR), { recursive: true })).map(String);
    expect(distFiles.some((name) => name.includes("identity"))).toBe(false);
  });

  it("never writes an authoritative identity.lock.json", async () => {
    const out = await compileToTemp();
    const all = (await readdir(out, { recursive: true })).map(String);
    expect(all.filter((name) => name.endsWith("identity.lock.json"))).toEqual([]);
  });
});

describe("publication-aware identity candidates", () => {
  function asProjection(input: CompileInput): PublicationProjection {
    return { ...input, isolatedSourceRefs: [] };
  }

  function projectedPresentationKeys(projected: PublicationProjection): string[] {
    return [
      "full-graph",
      ...projected.views.presets.map((preset) => preset.key),
      ...projected.views.methodChains.map((chain) => chain.key),
    ];
  }

  it("emits a book-scoped v2 ledger only when a verified promotion finalization is supplied", async () => {
    const original = await loadInput();
    const projected = asProjection(original);
    const book = projected.books[0]!;
    const transitions = book.bookMap.items.map((item, index) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: `sha256:${String(index + 1).repeat(64).slice(0, 64)}`,
      nodeContentHash: `sha256:${String(index + 5).repeat(64).slice(0, 64)}`,
    }));
    const next = buildPublicationIdentityCandidates(
      original,
      projected,
      build(projected),
      {},
      projectedPresentationKeys(projected),
      { [book.manifest.bookKey]: { bookKey: book.manifest.bookKey, identityTransitions: transitions } },
    );
    expect(next.books[book.manifest.bookKey]).toMatchObject({ schemaVersion: 2, scope: "book" });
    expect(identityLockSchema.parse(next.books[book.manifest.bookKey])).toBeTruthy();
    expect(next.collection.schemaVersion).toBe(1);
  });

  it("restores profile-inactive identities only with the exact origin and content hashes", async () => {
    const original = await loadInput();
    const projected = asProjection(original);
    const book = projected.books[0]!;
    const transitions = book.bookMap.items.map((item, index) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: `sha256:${String(index + 1).repeat(64).slice(0, 64)}`,
      nodeContentHash: `sha256:${String(index + 5).repeat(64).slice(0, 64)}`,
    }));
    const published = buildPublicationIdentityCandidates(original, projected, build(projected), {}, projectedPresentationKeys(projected), {
      [book.manifest.bookKey]: { bookKey: book.manifest.bookKey, identityTransitions: transitions },
    });
    const target = transitions[0]!;
    const prior = published.books[book.manifest.bookKey]!;
    if (prior.schemaVersion !== 2) throw new Error("expected v2 ledger");
    const previousTarget = prior.publishedKeys.items[target.itemKey]!;
    if (previousTarget.status !== "active") throw new Error("expected active item");
    const inactive = {
      ...prior,
      publishedKeys: {
        ...prior.publishedKeys,
        items: { ...prior.publishedKeys.items, [target.itemKey]: { ...previousTarget, status: "profile_inactive" as const } },
      },
    };
    expect(() => buildPublicationIdentityCandidates(original, projected, build(projected), { books: { [book.manifest.bookKey]: inactive } }, projectedPresentationKeys(projected), {
      [book.manifest.bookKey]: { bookKey: book.manifest.bookKey, identityTransitions: transitions },
    })).not.toThrow();
    const changed = transitions.map((entry) => entry.itemKey === target.itemKey ? { ...entry, nodeContentHash: `sha256:${"f".repeat(64)}` } : entry);
    expect(() => buildPublicationIdentityCandidates(original, projected, build(projected), { books: { [book.manifest.bookKey]: inactive } }, projectedPresentationKeys(projected), {
      [book.manifest.bookKey]: { bookKey: book.manifest.bookKey, identityTransitions: changed },
    })).toThrow(/完全相同/);
  });

  it("keeps temporarily isolated active keys through degraded and repaired publications", async () => {
    const original = await loadInput();
    const normalProjection = asProjection(original);
    const normalData = build(normalProjection);
    const presentationKeys = ["full-graph"];
    const published = buildPublicationIdentityCandidates(
      original,
      normalProjection,
      normalData,
      {},
      presentationKeys,
    );
    const drifted = {
      ...original,
      isolatedSourceRefs: ["fixture-alpha/deadlock-peripheral-issues"],
    };
    const degradedProjection = projectCompileInput(drifted, buildIsolationPlan(drifted));
    const degraded = buildPublicationIdentityCandidates(
      drifted,
      degradedProjection,
      build(degradedProjection),
      published,
      presentationKeys,
    );

    expect(
      degraded.books["fixture-alpha"]!.publishedKeys.items["suspend-core-dispute"]!.status,
    ).toBe("active");
    expect(
      degraded.books["fixture-alpha"]!.publishedKeys.sources["deadlock-peripheral-issues"]!
        .status,
    ).toBe("active");
    const repaired = buildPublicationIdentityCandidates(
      original,
      normalProjection,
      normalData,
      degraded,
      presentationKeys,
    );
    expect(repaired.books["fixture-alpha"]!.publishedKeys.items["suspend-core-dispute"]!.status).toBe(
      "active",
    );
  });

  it("retires only keys that disappeared from the original curation", async () => {
    const original = await loadInput();
    const previous: Authoritative = {
      books: { "fixture-alpha": ledgerWith({ items: { "truly-removed": active() } }) },
    };
    const projected = asProjection(original);
    const next = buildPublicationIdentityCandidates(
      original,
      projected,
      build(projected),
      previous,
      projectedPresentationKeys(projected),
    );

    expect(next.books["fixture-alpha"]!.publishedKeys.items["truly-removed"]!.status).toBe("retired");
  });

  it("does not activate a new key that is isolated before its first publication", async () => {
    const input = await loadInput();
    const alpha = input.books[0]!;
    const newSource = alpha.bookMap.sources["deadlock-peripheral-issues"]!;
    const newItem = {
      key: "isolated-before-first-publish",
      type: "claim" as const,
      title: "首次发布前隔离",
      summary: "这个新 key 尚未进入任何成功 publication projection。",
      sourceRefs: ["new-isolated-source"],
      provenance: "author_explicit" as const,
      titleSource: "curated_label" as const,
    };
    const original: CompileInput = {
      ...input,
      books: [
        {
          ...alpha,
          bookMap: {
            ...alpha.bookMap,
            sources: { ...alpha.bookMap.sources, "new-isolated-source": newSource },
            items: [...alpha.bookMap.items, newItem],
            themes: alpha.bookMap.themes.map((theme, index) =>
              index === 0
                ? {
                    ...theme,
                    sourceRefs: [...theme.sourceRefs, "new-isolated-source"],
                    itemRefs: [...theme.itemRefs, newItem.key],
                  }
                : theme,
            ),
          },
        },
        input.books[1]!,
      ],
      isolatedSourceRefs: ["fixture-alpha/new-isolated-source"],
    };
    const projected = projectCompileInput(original, buildIsolationPlan(original));
    const next = buildPublicationIdentityCandidates(
      original,
      projected,
      build(projected),
      {},
      projectedPresentationKeys(projected),
    );

    expect(
      next.books["fixture-alpha"]!.publishedKeys.items["isolated-before-first-publish"],
    ).toBeUndefined();
    expect(
      next.books["fixture-alpha"]!.publishedKeys.sources["new-isolated-source"],
    ).toBeUndefined();
  });

  it("rejects a retired key that reappears in original even when projection isolates it", async () => {
    const original = await loadInput();
    const drifted = {
      ...original,
      isolatedSourceRefs: ["fixture-alpha/deadlock-peripheral-issues"],
    };
    const projected = projectCompileInput(drifted, buildIsolationPlan(drifted));
    const previous: Authoritative = {
      books: {
        "fixture-alpha": ledgerWith({ items: { "suspend-core-dispute": retired() } }),
      },
    };

    expect(() =>
      buildPublicationIdentityCandidates(
        drifted,
        projected,
        build(projected),
        previous,
        projectedPresentationKeys(projected),
      ),
    ).toThrow(/退休/);
  });

  it("rejects every omitted compiler, Canvas, and MethodChain presentation key", async () => {
    const original = fixtureToCompileInput(await loadFixture("fixtures/ui/publication"));
    const projected = asProjection({ ...original, isolatedSourceRefs: [] });
    const expected = projectedPresentationKeys(projected);
    const data = buildDistData(projected, {
      localSourceFingerprints: localSourceFingerprintsFor(projected),
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    });

    for (const omitted of expected) {
      expect(() =>
        buildPublicationIdentityCandidates(
          original,
          projected,
          data,
          {},
          expected.filter((key) => key !== omitted),
        ),
      ).toThrow(new RegExp(`presentationKeys.*缺少.*${omitted}`));
    }
  });

  it("rejects presentation keys that contain an extra key", async () => {
    const original = await loadInput();
    const projected = asProjection(original);

    expect(() =>
      buildPublicationIdentityCandidates(
        original,
        projected,
        build(projected),
        {},
        ["full-graph", "not-in-projection"],
      ),
    ).toThrow(/presentationKeys.*多余.*not-in-projection/);
  });

  it("rejects presentation keys inconsistent with projected Canvas and MethodChain keys", async () => {
    const original = fixtureToCompileInput(await loadFixture("fixtures/ui/publication"));
    const projected = asProjection({ ...original, isolatedSourceRefs: [] });
    const expected = projectedPresentationKeys(projected);
    const inconsistent = expected.map((key) =>
      key === "required-publication-chain" ? "wrong-method-chain" : key,
    );

    expect(() =>
      buildPublicationIdentityCandidates(
        original,
        projected,
        buildDistData(projected, {
          localSourceFingerprints: localSourceFingerprintsFor(projected),
          portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
        }),
        {},
        inconsistent,
      ),
    ).toThrow(/presentationKeys.*缺少.*required-publication-chain.*多余.*wrong-method-chain/);
  });

  it("rejects duplicate presentation keys", async () => {
    const original = await loadInput();
    const projected = asProjection(original);

    expect(() =>
      buildPublicationIdentityCandidates(
        original,
        projected,
        build(projected),
        {},
        ["full-graph", "full-graph"],
      ),
    ).toThrow(/presentationKeys.*重复.*full-graph/);
  });

  it("rejects duplicate keys inside projected Canvas and MethodChain declarations", async () => {
    const original = fixtureToCompileInput(await loadFixture("fixtures/ui/publication"));
    const projected = asProjection({ ...original, isolatedSourceRefs: [] });
    const duplicateProjection: PublicationProjection = {
      ...projected,
      views: {
        ...projected.views,
        methodChains: projected.views.methodChains.map((chain) => ({
          ...chain,
          key: "required-publication-preset",
        })),
      },
    };

    expect(() =>
      buildPublicationIdentityCandidates(
        original,
        duplicateProjection,
        buildDistData(projected, {
          localSourceFingerprints: localSourceFingerprintsFor(projected),
          portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
        }),
        {},
        projectedPresentationKeys(projected),
      ),
    ).toThrow(/projection 重复.*required-publication-preset/);
  });
});

describe("loadAuthoritativeIdentity bound to an AuthorityReader", () => {
  async function writeLedgerFiles(root: string, input: CompileInput, ledger: IdentityLock): Promise<void> {
    for (const book of input.books) {
      const dir = join(root, "curation", "books", book.manifest.bookKey);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "identity.lock.json"), canonicalJsonFile(ledger), "utf8");
    }
    const collectionDir = join(root, "curation", "collections", input.routeKey);
    await mkdir(collectionDir, { recursive: true });
    await writeFile(join(collectionDir, "identity.lock.json"), canonicalJsonFile(ledger), "utf8");
  }

  function fakeInventory(files: readonly { path: string; contents: string }[]): AuthorityInventory {
    return {
      files: files.map((file) => ({
        state: "buffered" as const,
        path: file.path,
        bytes: Buffer.from(file.contents, "utf8"),
        size: Buffer.byteLength(file.contents, "utf8"),
        modifiedAt: "2026-01-01T00:00:00.000Z",
        sha256: `sha256:${"0".repeat(64)}`,
      })),
      directories: [],
      expandedSourceInputs: [],
      resolverFingerprint: "resolver_aaaaaaaaaaaa",
      inventoryHash: `sha256:${"0".repeat(64)}`,
    };
  }

  it("resolves from the filesystem by default, matching pre-D3 behavior", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      await writeLedgerFiles(root, input, activeLedger());

      const authoritative = await loadAuthoritativeIdentity(root, input);

      expect(Object.keys(authoritative.books ?? {}).sort()).toEqual(
        input.books.map((book) => book.manifest.bookKey).sort(),
      );
      expect(authoritative.collection).toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resolves entirely from an injected AuthorityReader, ignoring what is actually on disk", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      // 磁盘上完全没有任何 ledger 文件——如果实现偷偷回退到 readFile，会得到空 Authoritative。
      const bookKey = input.books[0]!.manifest.bookKey;
      const inventory = fakeInventory([
        {
          path: `curation/books/${bookKey}/identity.lock.json`,
          contents: canonicalJsonFile(activeLedger()),
        },
        {
          path: `curation/collections/${input.routeKey}/identity.lock.json`,
          contents: canonicalJsonFile(activeLedger()),
        },
      ]);
      const reader = createInventoryReader(inventory);

      const authoritative = await loadAuthoritativeIdentity(root, input, { reader });

      expect(authoritative.books?.[bookKey]).toEqual(activeLedger());
      expect(authoritative.collection).toEqual(activeLedger());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("omits a book/collection ledger the reader reports as missing, exactly like a first publish", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const reader = createInventoryReader(fakeInventory([]));

      const authoritative = await loadAuthoritativeIdentity(root, input, { reader });

      expect(authoritative).toEqual({});
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function activeLedger(): IdentityLock {
  return {
    schemaVersion: 1,
    publishedKeys: {
      items: { "some-key": { status: "active", firstPublishedManifestHash: `sha256:${"2".repeat(64)}` } },
      relations: {},
      sources: {},
      presentations: {},
    },
  };
}

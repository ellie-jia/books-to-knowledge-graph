import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectionBuildManifestSchema,
  identityLockSchema,
  type BookIdentityLockV2,
  type CollectionBuildManifest,
  type ChapterDigestCuration,
  type IdentityLock,
  type IdentityLockV1,
  type PromotionAssessmentFile,
} from "@bkg/schema";
import { buildPromotionFinalizationReceipt } from "./agent-curation/finalize-promotions.js";
import { collectionCurrentRelativePath } from "./activation/transaction.js";
import { canonicalJsonFile } from "./canonical-json.js";
import { compile } from "./cli.js";
import { collectionBuildRoot } from "./collection-storage/paths.js";
import {
  CANONICAL_PACKAGE_BOOK_KEY,
  CANONICAL_PACKAGE_SOURCE_FILE,
  parserPackageRequestKey,
  treeHash,
} from "./collection-storage/source-library.js";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { hashCanonical } from "./fingerprint.js";
import {
  type Authoritative,
  buildIdentityCandidates,
  IdentityLedgerCorruptionError,
  loadAuthoritativeIdentity,
} from "./identity-ledger.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";
import { DIST_DIR, IDENTITY_NEXT_DIR } from "./paths.js";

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

  it("carries v2 forward when active hashes match and profile_inactive/retired items stay absent", async () => {
    /** import-legacy-seeds.ts's whole premise: replay already-curated content unchanged. A v2
     * ledger must never be silently downgraded to v1 just because this build recomputed it. */
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const v2Ledger: BookIdentityLockV2 = {
      schemaVersion: 2,
      scope: "book",
      publishedKeys: {
        items: Object.fromEntries(
          alpha.bookMap.items.map((item) => [
            item.key,
            {
              status: "active" as const,
              firstPublishedManifestHash: `sha256:${"3".repeat(64)}`,
              promotionOriginHash: `sha256:${"4".repeat(64)}`,
              nodeContentHash: hashCanonical(item),
            },
          ]),
        ),
        relations: Object.fromEntries(alpha.bookMap.relations.map((relation) => [relation.key, active()])),
        sources: Object.fromEntries(Object.keys(alpha.bookMap.sources).map((key) => [key, active()])),
        presentations: {},
      },
    };
    v2Ledger.publishedKeys.items["profile-deferred-item"] = {
      status: "profile_inactive",
      firstPublishedManifestHash: `sha256:${"3".repeat(64)}`,
      promotionOriginHash: `sha256:${"4".repeat(64)}`,
      nodeContentHash: `sha256:${"5".repeat(64)}`,
    };
    const previous: Authoritative = { books: { "fixture-alpha": v2Ledger }, collection: emptyLedger() };

    const next = buildIdentityCandidates(input, build(input), previous);

    expect(next.books["fixture-alpha"]).toEqual(v2Ledger);
  });

  it("upgrades a book ledger to v2 from run-bound promotion transitions", async () => {
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const transitions = alpha.bookMap.items.map((item, index) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: `sha256:${String(index + 1).repeat(64).slice(0, 64)}`,
      nodeContentHash: hashCanonical(item),
    }));
    const next = buildIdentityCandidates(input, build(input), {}, [], {
      "fixture-alpha": { bookKey: "fixture-alpha", identityTransitions: transitions },
    });
    expect(next.books["fixture-alpha"]).toMatchObject({ schemaVersion: 2, scope: "book" });
    expect(identityLockSchema.parse(next.books["fixture-alpha"])).toBeTruthy();
    expect(next.books["fixture-beta"]?.schemaVersion).toBe(1);
  });

  it("records receipt identity when v1 first becomes profile-inactive during v2 upgrade", async () => {
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const deferredKey = "previously-published-deferred";
    const firstPublishedManifestHash = `sha256:${"3".repeat(64)}`;
    const previous = ledgerWith({
      items: {
        ...Object.fromEntries(alpha.bookMap.items.map((item) => [item.key, active()])),
        [deferredKey]: { status: "active", firstPublishedManifestHash },
      },
    });
    const promotionOriginHash = `sha256:${"4".repeat(64)}`;
    const nodeContentHash = `sha256:${"5".repeat(64)}`;
    const identityTransitions = [
      ...alpha.bookMap.items.map((item) => ({
        itemKey: item.key,
        status: "active" as const,
        promotionOriginHash,
        nodeContentHash: hashCanonical(item),
      })),
      { itemKey: deferredKey, status: "profile_inactive" as const, promotionOriginHash, nodeContentHash },
    ];

    const next = buildIdentityCandidates(input, build(input), {
      books: { "fixture-alpha": previous },
    }, [], {
      "fixture-alpha": { bookKey: "fixture-alpha", identityTransitions },
    });

    expect(next.books["fixture-alpha"]?.publishedKeys.items[deferredKey]).toEqual({
      status: "profile_inactive",
      firstPublishedManifestHash,
      promotionOriginHash,
      nodeContentHash,
    });
  });

  it("rejects changed content when restoring a profile-inactive v2 identity", async () => {
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const transitions = alpha.bookMap.items.map((item) => ({
      itemKey: item.key,
      status: "active" as const,
      promotionOriginHash: `sha256:${"4".repeat(64)}`,
      nodeContentHash: hashCanonical(item),
    }));
    const first = buildIdentityCandidates(input, build(input), {}, [], {
      "fixture-alpha": { bookKey: "fixture-alpha", identityTransitions: transitions },
    });
    const previous = first.books["fixture-alpha"] as BookIdentityLockV2;
    const target = transitions[0]!;
    const targetBefore = previous.publishedKeys.items[target.itemKey]!;
    if (targetBefore.status !== "active") throw new Error("expected active item");
    const inactive: BookIdentityLockV2 = {
      ...previous,
      publishedKeys: {
        ...previous.publishedKeys,
        items: { ...previous.publishedKeys.items, [target.itemKey]: { ...targetBefore, status: "profile_inactive" } },
      },
    };
    const changed = transitions.map((transition) => transition.itemKey === target.itemKey
      ? { ...transition, nodeContentHash: `sha256:${"f".repeat(64)}` }
      : transition);
    expect(() => buildIdentityCandidates(input, build(input), {
      books: { "fixture-alpha": inactive },
    }, [], {
      "fixture-alpha": { bookKey: "fixture-alpha", identityTransitions: changed },
    })).toThrow(/完全相同/);
  });

  it("evolves active → profile-inactive → exact restore from real finalization receipts", async () => {
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const target = alpha.bookMap.items[0]!;
    const candidateRef = "fixture-alpha/ch01/receipt-transition";
    const digest = (definition: string): ChapterDigestCuration => ({
      schemaVersion: 1,
      bookKey: "fixture-alpha",
      chapterKey: "ch01",
      summary: { text: "Receipt transition fixture.", sourceRefs: [Object.keys(alpha.bookMap.sources)[0]!] },
      concepts: [{
        key: "receipt-transition",
        term: "Receipt transition",
        definition,
        sourceRefs: [Object.keys(alpha.bookMap.sources)[0]!],
        promotedNodeRefs: [],
      }],
      methods: [], mechanisms: [], conditions: [], limitations: [],
      zeroPromotionReason: "Awaiting projection.",
    });
    const assessment = (
      sourceDigest: ChapterDigestCuration,
      mode: "active" | "profile_inactive",
    ): PromotionAssessmentFile => ({
      schemaVersion: 1,
      bookKey: "fixture-alpha",
      digestSetHash: hashCanonical([sourceDigest]),
      assessments: [{
        schemaVersion: 1,
        candidateRef,
        decision: mode === "active" ? "reuse_node" : "keep_in_digest",
        eligiblePromotion: { kind: "reuse_node", targetNodeRef: `fixture-alpha/${target.key}` },
        targetNodeRef: mode === "active" ? `fixture-alpha/${target.key}` : null,
        proposedNodeRef: null,
        proposedNodeContentHash: null,
        evidenceSourceRefs: [`fixture-alpha/${target.sourceRefs[0]}`],
        comparedNodeRefs: [`fixture-alpha/${target.key}`],
        supportingCandidateRefs: [],
        convergenceCandidateRefs: mode === "active" ? [candidateRef] : [],
        valueSignals: {
          standalone: true,
          actionableOrExplanatory: true,
          reusableAcrossContexts: true,
          supportedAcrossChapters: false,
          supportedAcrossBooks: false,
        },
        reasonCode: mode === "active" ? "reuses_existing_identity" : "profile_cap_deferred",
        rationale: mode === "active" ? "Restore the same reusable node." : "Defer the reusable node under the current profile.",
      }],
    });
    const initialDigest = digest("Stable semantic meaning.");
    const targetBookMap = { ...alpha.bookMap, items: [target] };
    const activeInput: CompileInput = {
      ...input,
      books: input.books.map((book) => book.manifest.bookKey === "fixture-alpha"
        ? { ...book, bookMap: targetBookMap }
        : book),
    };
    const activeReceipt = buildPromotionFinalizationReceipt(assessment(initialDigest, "active"), targetBookMap, [initialDigest]);
    const initial = buildIdentityCandidates(activeInput, build(input), {}, [], {
      "fixture-alpha": activeReceipt,
    });
    const activeLedger = initial.books["fixture-alpha"] as BookIdentityLockV2;
    const activeIdentity = activeLedger.publishedKeys.items[target.key]!;
    expect(activeIdentity.status).toBe("active");

    const inactiveBookMap = {
      ...targetBookMap,
      items: [],
    };
    const inactiveInput: CompileInput = {
      ...activeInput,
      books: activeInput.books.map((book) => book.manifest.bookKey === "fixture-alpha"
        ? { ...book, bookMap: inactiveBookMap }
        : book),
    };
    const inactiveReceipt = buildPromotionFinalizationReceipt(
      assessment(initialDigest, "profile_inactive"),
      inactiveBookMap,
      [initialDigest],
    );
    expect(inactiveReceipt.identityTransitions).toMatchObject([{ itemKey: target.key, status: "profile_inactive" }]);
    const inactive = buildIdentityCandidates(inactiveInput, build(input), {
      books: { "fixture-alpha": activeLedger },
    }, [], { "fixture-alpha": inactiveReceipt });
    const inactiveLedger = inactive.books["fixture-alpha"] as BookIdentityLockV2;
    expect(inactiveLedger.publishedKeys.items[target.key]).toEqual({ ...activeIdentity, status: "profile_inactive" });

    const restored = buildIdentityCandidates(activeInput, build(input), {
      books: { "fixture-alpha": inactiveLedger },
    }, [], { "fixture-alpha": activeReceipt });
    expect(restored.books["fixture-alpha"]?.publishedKeys.items[target.key]).toEqual(activeIdentity);

    const changedDigest = digest("Changed semantic meaning must get a new identity.");
    const changedReceipt = buildPromotionFinalizationReceipt(
      assessment(changedDigest, "active"),
      targetBookMap,
      [changedDigest],
    );
    expect(() => buildIdentityCandidates(activeInput, build(input), {
      books: { "fixture-alpha": inactiveLedger },
    }, [], { "fixture-alpha": changedReceipt })).toThrow(/完全相同/);

    const changedContentBookMap = {
      ...targetBookMap,
      items: [{ ...target, summary: `${target.summary} Changed content.` }],
    };
    const changedContentInput: CompileInput = {
      ...activeInput,
      books: activeInput.books.map((book) => book.manifest.bookKey === "fixture-alpha"
        ? { ...book, bookMap: changedContentBookMap }
        : book),
    };
    const changedContentReceipt = buildPromotionFinalizationReceipt(
      assessment(initialDigest, "active"),
      changedContentBookMap,
      [initialDigest],
    );
    expect(() => buildIdentityCandidates(changedContentInput, build(input), {
      books: { "fixture-alpha": inactiveLedger },
    }, [], { "fixture-alpha": changedContentReceipt })).toThrow(/完全相同/);
  });

  it("fails v2 carry-forward when an item keeps its key but changes content", async () => {
    const input = await loadInput();
    const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    const v2Ledger: BookIdentityLockV2 = {
      schemaVersion: 2,
      scope: "book",
      publishedKeys: {
        items: Object.fromEntries(alpha.bookMap.items.map((item) => [item.key, {
          status: "active" as const,
          firstPublishedManifestHash: `sha256:${"3".repeat(64)}`,
          promotionOriginHash: `sha256:${"4".repeat(64)}`,
          nodeContentHash: hashCanonical({ ...item, summary: `${item.summary} changed` }),
        }])),
        relations: Object.fromEntries(alpha.bookMap.relations.map((relation) => [relation.key, active()])),
        sources: Object.fromEntries(Object.keys(alpha.bookMap.sources).map((key) => [key, active()])),
        presentations: {},
      },
    };

    expect(() => buildIdentityCandidates(input, build(input), {
      books: { "fixture-alpha": v2Ledger },
      collection: emptyLedger(),
    })).toThrow(/identity-relevant state/);
  });

  it.each(["relations", "sources", "presentations"] as const)(
    "fails v2 carry-forward when %s identity changes",
    async (scope) => {
      const input = await loadInput();
      const alpha = input.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
      const v2Ledger: BookIdentityLockV2 = {
        schemaVersion: 2,
        scope: "book",
        publishedKeys: {
          items: Object.fromEntries(alpha.bookMap.items.map((item) => [item.key, {
            status: "active" as const,
            firstPublishedManifestHash: `sha256:${"3".repeat(64)}`,
            promotionOriginHash: `sha256:${"4".repeat(64)}`,
            nodeContentHash: hashCanonical(item),
          }])),
          relations: Object.fromEntries(alpha.bookMap.relations.map((relation) => [relation.key, active()])),
          sources: Object.fromEntries(Object.keys(alpha.bookMap.sources).map((key) => [key, active()])),
          presentations: {},
        },
      };
      (v2Ledger.publishedKeys[scope] as Record<string, ReturnType<typeof active>>)["unexpected-key"] = active();

      expect(() => buildIdentityCandidates(input, build(input), {
        books: { "fixture-alpha": v2Ledger },
        collection: emptyLedger(),
      })).toThrow(/identity-relevant state/);
    },
  );

  it("fails rather than silently downgrading a v2 ledger when the active item set changed", async () => {
    const input = await loadInput();
    const v2Ledger: BookIdentityLockV2 = {
      schemaVersion: 2,
      scope: "book",
      publishedKeys: {
        items: {
          "some-item-no-longer-in-book-map": {
            status: "active",
            firstPublishedManifestHash: `sha256:${"3".repeat(64)}`,
            promotionOriginHash: `sha256:${"4".repeat(64)}`,
            nodeContentHash: `sha256:${"5".repeat(64)}`,
          },
        },
        relations: {},
        sources: {},
        presentations: {},
      },
    };
    const previous: Authoritative = { books: { "fixture-alpha": v2Ledger }, collection: emptyLedger() };

    expect(() => buildIdentityCandidates(input, build(input), previous)).toThrow(/identity v2/);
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

describe("loadAuthoritativeIdentity reads the currently active build's own authority/", () => {
  /**
   * Writes a real, hash-consistent sealed build (`build-manifest.json` + `authority/` + a matching
   * `current.json`) — never just the ledger files a hand-rolled fixture would skip straight to.
   * `loadAuthoritativeIdentity` now re-verifies the manifest hash and the authority tree hash
   * before trusting anything under it (Plan A build corruption must fail closed, not return `{}`),
   * so every happy-path test needs a build that actually satisfies those checks.
   */
  async function writeSealedBuild(
    root: string,
    input: CompileInput,
    ledger: IdentityLock,
    options: {
      /** bookKeys to actually write a ledger file for. Defaults to every book in `input`. */
      readonly bookKeys?: readonly string[];
      /**
       * bookKeys the sealed manifest itself claims were pinned. Defaults to `bookKeys` — pass a
       * superset to simulate a manifest/authority mismatch (a book the manifest lists but whose
       * ledger was never actually written), independent of the authority tree hash check: the
       * hash is always computed from what's *actually on disk*, so it stays self-consistent even
       * when `manifestBookKeys` diverges from `bookKeys`.
       */
      readonly manifestBookKeys?: readonly string[];
    } = {},
  ): Promise<{ readonly authorityRoot: string; readonly manifest: CollectionBuildManifest; readonly buildId: string }> {
    const bookKeys = [...(options.bookKeys ?? input.books.map((book) => book.manifest.bookKey))].sort();
    const manifestBookKeys = [...(options.manifestBookKeys ?? bookKeys)].sort();
    const stagedRoot = join(root, `.fixture-build-${Math.random().toString(16).slice(2)}`);
    const authorityRoot = join(stagedRoot, "authority");
    const occurrenceRaw = canonicalJsonFile({
      sourceFormat: "epub",
      parserProfile: "fixture",
      physicalUnitCount: 1,
      structureSource: "nav",
    });
    const occurrenceId = `occ_${createHash("sha256").update(occurrenceRaw).digest("hex")}`;
    const packageIdByBookKey = new Map<string, string>();
    const packageTreeHashByBookKey = new Map<string, string>();
    for (const bookKey of bookKeys) {
      const dir = join(authorityRoot, "books", bookKey);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "identity.lock.json"), canonicalJsonFile(ledger), "utf8");
      const occurrenceDir = join(dir, "occurrences", occurrenceId);
      await mkdir(occurrenceDir, { recursive: true });
      await writeFile(join(occurrenceDir, "parse-report.json"), occurrenceRaw, "utf8");
    }
    const collectionDir = join(authorityRoot, "collections", input.routeKey);
    await mkdir(collectionDir, { recursive: true });
    await writeFile(
      join(collectionDir, "collection.yaml"),
      canonicalJsonFile({ ...input.collection, bookKeys: manifestBookKeys }),
      "utf8",
    );
    await writeFile(join(collectionDir, "identity.lock.json"), canonicalJsonFile(ledger), "utf8");
    const runtimeRoot = join(stagedRoot, "runtime");
    await mkdir(join(runtimeRoot, "data/collections", input.routeKey), { recursive: true });
    await writeFile(
      join(runtimeRoot, "data/collections", input.routeKey, "collection.json"),
      canonicalJsonFile({
        ...buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) }).collection,
        bookKeys: manifestBookKeys,
      }),
      "utf8",
    );
    await mkdir(join(runtimeRoot, "data/collections", input.routeKey, "books"), { recursive: true });
    for (const bookKey of manifestBookKeys) {
      await writeFile(
        join(runtimeRoot, "data/collections", input.routeKey, "books", `${bookKey}.json`),
        canonicalJsonFile({ key: bookKey }),
        "utf8",
      );
    }
    const skillRoot = join(stagedRoot, "skill");
    await mkdir(skillRoot, { recursive: true });
    await writeFile(join(skillRoot, "SKILL.md"), `---\nname: ${input.collection.skill_name}\n---\n# Fixture\n`, "utf8");
    for (const bookKey of manifestBookKeys) {
      const book = input.books.find((candidate) => candidate.manifest.bookKey === bookKey)!;
      const packageId = `pkg_${parserPackageRequestKey(
        book.manifest.sourceSha256,
        book.manifest.parserFingerprint,
      )}`;
      packageIdByBookKey.set(bookKey, packageId);
      const packageRoot = join(root, "library/book-packages", packageId);
      await mkdir(packageRoot, { recursive: true });
      await writeFile(join(packageRoot, "manifest.json"), canonicalJsonFile({
        ...book.manifest,
        bookKey: CANONICAL_PACKAGE_BOOK_KEY,
        sourceFile: CANONICAL_PACKAGE_SOURCE_FILE,
      }), "utf8");
      await writeFile(join(packageRoot, "chapters.json"), canonicalJsonFile({
        ...book.chapters,
        bookKey: CANONICAL_PACKAGE_BOOK_KEY,
      }), "utf8");
      await writeFile(join(packageRoot, "anchors.json"), canonicalJsonFile({
        ...book.anchors,
        bookKey: CANONICAL_PACKAGE_BOOK_KEY,
      }), "utf8");
      await writeFile(
        join(packageRoot, "paragraphs.jsonl"),
        `${book.paragraphs.map((paragraph) => JSON.stringify(paragraph)).join("\n")}\n`,
        "utf8",
      );
      packageTreeHashByBookKey.set(bookKey, await treeHash(packageRoot));
      const libraryOccurrence = join(
        root,
        "library/book-package-occurrences",
        packageId,
        occurrenceId,
        "parse-report.json",
      );
      await mkdir(join(libraryOccurrence, ".."), { recursive: true });
      await writeFile(libraryOccurrence, occurrenceRaw, "utf8");
    }

    const manifest = collectionBuildManifestSchema.parse({
      schemaVersion: 1,
      collectionId: input.collection.id,
      routeKey: input.routeKey,
      curationDescriptorFingerprint: `sha256:${"3".repeat(64)}`,
      sourceInputs: input.collection.sourceInputs,
      books: manifestBookKeys.map((bookKey) => {
        const book = input.books.find((candidate) => candidate.manifest.bookKey === bookKey)!;
        return {
          bookKey,
          relativePath: `books/${bookKey}.epub`,
          sourceSha256: book.manifest.sourceSha256,
          sourceFormat: book.manifest.sourceFormat,
          parserProfile: book.manifest.parserProfile,
          parserFingerprint: book.manifest.parserFingerprint,
          packageId: packageIdByBookKey.get(bookKey)!,
          packageTreeHash: packageTreeHashByBookKey.get(bookKey)!,
          occurrenceId,
        };
      }),
      artifacts: {
        // Always the hash of what was actually written above, not of manifestBookKeys — a real
        // sealBuildAuthority hashes the tree it just wrote, it never trusts its own book list.
        authority: await treeHash(authorityRoot),
        runtime: await treeHash(runtimeRoot),
        skill: await treeHash(skillRoot),
      },
      validation: { passed: true, checkedRules: [] },
    });
    const buildId = `build_${hashCanonical(manifest).slice("sha256:".length)}`;
    const buildRoot = collectionBuildRoot(root, input.collection.id, buildId);
    await mkdir(buildRoot, { recursive: true });
    await cp(authorityRoot, join(buildRoot, "authority"), { recursive: true });
    await cp(runtimeRoot, join(buildRoot, "runtime"), { recursive: true });
    await cp(skillRoot, join(buildRoot, "skill"), { recursive: true });
    await writeFile(join(buildRoot, "build-manifest.json"), canonicalJsonFile(manifest), "utf8");

    await writeCurrentPointer(root, input, buildId, hashCanonical(manifest));
    return { authorityRoot: join(buildRoot, "authority"), manifest, buildId };
  }

  async function writeCurrentPointer(
    root: string,
    input: CompileInput,
    buildId: string,
    manifestHash: string,
  ): Promise<void> {
    const currentPath = join(root, collectionCurrentRelativePath(input.routeKey));
    await mkdir(join(currentPath, ".."), { recursive: true });
    await writeFile(
      currentPath,
      canonicalJsonFile({
        schemaVersion: 1,
        collectionId: input.collection.id,
        routeKey: input.routeKey,
        buildId,
        manifestHash,
      }),
      "utf8",
    );
  }

  it("is empty when the Collection has never been activated (no current.json)", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();

      const authoritative = await loadAuthoritativeIdentity(root, input);

      expect(authoritative).toEqual({});
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads every book and collection ledger from the build current.json names, not curation/", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      await writeSealedBuild(root, input, activeLedger());
      // A stray curation/ ledger must never be consulted — proves this reads builds/<buildId>/
      // authority/ specifically, not the shared global tree.
      const staleDir = join(root, "curation", "collections", input.routeKey);
      await mkdir(staleDir, { recursive: true });
      await writeFile(join(staleDir, "identity.lock.json"), canonicalJsonFile(emptyLedger()), "utf8");

      const authoritative = await loadAuthoritativeIdentity(root, input);

      expect(Object.keys(authoritative.books ?? {}).sort()).toEqual(
        input.books.map((book) => book.manifest.bookKey).sort(),
      );
      expect(authoritative.collection).toEqual(activeLedger());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("loads rename identity from the verified predecessor route instead of treating it as a first build", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-rename-"));
    try {
      const input = await loadInput();
      await writeSealedBuild(root, input, activeLedger());
      const renamed = { ...input, routeKey: "renamed-fixture--a00001" };

      const authoritative = await loadAuthoritativeIdentity(root, renamed, {
        collectionId: input.collection.id,
        routeKey: input.routeKey,
      });

      expect(authoritative.collection).toEqual(activeLedger());
      expect(Object.keys(authoritative.books ?? {}).sort()).toEqual(input.books.map((book) => book.manifest.bookKey).sort());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not throw for a book absent from the previous build's own manifest (legitimate first publish)", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const onlyBookKey = input.books[0]!.manifest.bookKey;
      // The previous sealed build only ever pinned one of the two books this candidate now has —
      // the other book is new to this Collection, so it legitimately has no prior ledger yet.
      await writeSealedBuild(root, input, activeLedger(), { bookKeys: [onlyBookKey] });

      const authoritative = await loadAuthoritativeIdentity(root, input);

      expect(Object.keys(authoritative.books ?? {})).toEqual([onlyBookKey]);
      expect(authoritative.collection).toEqual(activeLedger());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("retains a removed book ledger and rejects retired-key reuse when that book is re-added", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-readd-"));
    try {
      const input = await loadInput();
      const retainedKey = input.books[1]!.bookMap.items[0]!.key;
      const removedBookKey = input.books[1]!.manifest.bookKey;
      const retained: IdentityLock = {
        schemaVersion: 1,
        publishedKeys: {
          items: { [retainedKey]: { status: "retired", firstPublishedManifestHash: `sha256:${"4".repeat(64)}` } },
          relations: {},
          sources: {},
          presentations: {},
        },
      };
      // Start from a genuine A+B active build, then construct the remove-B candidate from its
      // verified authority. The loader must return B even though it is absent from the new input.
      await writeSealedBuild(root, input, retained);
      const keptBookKey = input.books[0]!.manifest.bookKey;
      const removedInput: CompileInput = {
        ...input,
        collection: { ...input.collection, bookKeys: [keptBookKey] },
        books: [input.books[0]!],
      };
      const beforeRemoval = await loadAuthoritativeIdentity(root, removedInput);
      const removalCandidates = buildIdentityCandidates(removedInput, build(input), beforeRemoval);
      expect(removalCandidates.books[removedBookKey]).toEqual(retained);

      // Model the sealed remove-B build: manifest roster is A, authority intentionally retains
      // both A and B ledgers. Re-adding B must recover that history and reject its retired key.
      await writeSealedBuild(root, input, retained, {
        bookKeys: input.books.map((book) => book.manifest.bookKey),
        manifestBookKeys: [keptBookKey],
      });
      const authoritative = await loadAuthoritativeIdentity(root, input);
      expect(authoritative.books?.[removedBookKey]).toEqual(retained);
      expect(() => buildIdentityCandidates(input, build(input), authoritative)).toThrow(/退休/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when current.json names a build with no build-manifest.json at all", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const buildId = `build_${"2".repeat(64)}`;
      // current.json points at a real-looking buildId, but nothing was ever sealed there — must
      // be treated as build corruption, never as an empty first-activation baseline.
      await writeCurrentPointer(root, input, buildId, `sha256:${"0".repeat(64)}`);

      await expect(loadAuthoritativeIdentity(root, input)).rejects.toThrow(IdentityLedgerCorruptionError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when current.json's manifestHash disagrees with the sealed build's own manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const { buildId } = await writeSealedBuild(root, input, activeLedger());
      // Overwrite current.json with a manifestHash that no longer matches the real manifest —
      // simulates a pointer written for a different build, or a manifest that changed after seal.
      await writeCurrentPointer(root, input, buildId, `sha256:${"9".repeat(64)}`);

      await expect(loadAuthoritativeIdentity(root, input)).rejects.toThrow(IdentityLedgerCorruptionError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when the persisted authority tree hash disagrees with the build manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const { authorityRoot } = await writeSealedBuild(root, input, activeLedger());
      // Mutate the persisted authority/ tree after sealing — the manifest's own authority hash no
      // longer matches what's actually on disk, exactly the tamper/corruption case Issue 4 covers.
      await writeFile(
        join(authorityRoot, "collections", input.routeKey, "identity.lock.json"),
        canonicalJsonFile(emptyLedger()),
        "utf8",
      );

      await expect(loadAuthoritativeIdentity(root, input)).rejects.toThrow(IdentityLedgerCorruptionError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when the manifest lists a book whose own ledger file is missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-identity-authority-"));
    try {
      const input = await loadInput();
      const allBookKeys = input.books.map((book) => book.manifest.bookKey);
      // The manifest claims every book was pinned, but only the first one actually got a ledger
      // written — sealBuildAuthority's own book loop silently skipping one, or a partial write
      // that finished the manifest without finishing every ledger file, would look exactly like
      // this. The authority tree hash still matches (it's computed from what's really on disk),
      // so this specifically exercises the per-book existence check, not the tree-hash check.
      await writeSealedBuild(root, input, activeLedger(), {
        bookKeys: [allBookKeys[0]!],
        manifestBookKeys: allBookKeys,
      });

      await expect(loadAuthoritativeIdentity(root, input)).rejects.toThrow(IdentityLedgerCorruptionError);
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

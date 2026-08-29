import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  legacySeedImportManifestSchema,
  packageIdSchema,
  scopedThemeKey,
  WORKFLOW_RUN_SCHEMA_VERSION,
  type GenerationDecision,
  type LegacySeedImportManifest,
  type ScopedThemeRef,
  type WorkflowRun,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { readCurrent } from "../activation/transaction.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { loadLegacyCurationIdentitySeed } from "../identity-ledger.js";
import { createFilesystemReader } from "../authority/reader.js";
import { COMPILED_BOOKS_DIR, CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import {
  materializeProjectedBookPackage,
  parserPackageRequestKey,
  readOccurrenceDiagnostics,
  readProjectedBookPackage,
  treeHash,
} from "../collection-storage/source-library.js";
import { containedJoin } from "../collection-storage/paths.js";
import { seedCandidateCurationForUpdate } from "../workflow/curation-handoff.js";
import { completeDirectBuild } from "../workflow/direct-activation.js";
import { readAuthoritySourceInventoryForUpdate } from "../workflow/legacy-source-manifest.js";
import { createRun } from "../workflow/run-store.js";
import { ensurePriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";
import { loadStageCandidateInputs } from "../agent-curation/candidate-validation.js";
import { loadRelevantPriorConnectionsFromSnapshot } from "../agent-curation/prior-connections.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { generateConnectionCandidates, mergeConnectionSupplements } from "../agent-curation/connection-candidates.js";
import { buildConnectionDispositionReceipt } from "../agent-curation/connection-disposition.js";

export class LegacySeedImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LegacySeedImportError";
  }
}

export type ImportLegacySeedsResult = {
  readonly outcome: "imported" | "already_imported";
  readonly routeKey: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
  readonly buildId: string;
  /** Always 0 — this importer never calls an Agent/LLM; it mechanically replays already-authored,
   * already-authoritative curation through the normal compile+seal+activate pipeline. */
  readonly llmInvocationCount: 0;
};

/** Lexicographic by UTF-16 code unit — matches every `sortedUniqueArray` schema this module's
 * output must satisfy (workflow-run.ts / legacy-seed-import.ts). Never `.localeCompare()`: locale
 * collation can reorder non-ASCII (e.g. CJK) keys differently than the schema's own comparator. */
function compareKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function freshRunId(): string {
  return `run_${randomBytes(16).toString("hex")}`;
}

function importManifestRelativePath(routeKey: string): string {
  return `.work/legacy-seed-imports/${routeKey}.json`;
}

async function readOptionalFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readExistingManifest(workspaceRoot: string, routeKey: string): Promise<LegacySeedImportManifest | null> {
  const raw = await readOptionalFile(join(resolve(workspaceRoot), importManifestRelativePath(routeKey)));
  if (raw === null) return null;
  return legacySeedImportManifestSchema.parse(JSON.parse(raw));
}

type StageLegacyBookPackageInput = {
  readonly workspaceRoot: string;
  readonly legacyPackageRoot: string;
  readonly candidatePackageRoot: string;
  readonly sourceBytes: Uint8Array;
  readonly bookKey: string;
};

/**
 * Stages one old global Book Package into an import run. If the same source/parser identity is
 * already present in the immutable library (possibly under another Collection-local bookKey),
 * use that strictly-verified package as the v4 source of truth and project it under this alias.
 *
 * The only legacy data normalized is occurrence diagnostics: pre-multi-format parse reports did
 * not carry the four required v4 fields. Those fields are copied from an immutable occurrence for
 * the exact same packageId, after checking every such occurrence agrees. Conflicting legacy
 * values, missing canonical diagnostics, or different parsed content fail closed. Ordinary
 * build/update code never calls this migration-only bridge.
 */
export async function stageLegacyBookPackage(input: StageLegacyBookPackageInput): Promise<{
  readonly packageId: string;
  readonly reusedCanonicalPackage: boolean;
}> {
  const manifestPath = join(input.legacyPackageRoot, "manifest.json");
  const manifestRaw = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
  const parserFingerprint = manifestRaw.parserFingerprint;
  const declaredSourceSha256 = manifestRaw.sourceSha256;
  if (typeof parserFingerprint !== "string" || typeof declaredSourceSha256 !== "string") {
    throw new LegacySeedImportError(`${manifestPath} 缺少 parserFingerprint/sourceSha256`);
  }
  const sourceSha256 = `sha256:${createHash("sha256").update(input.sourceBytes).digest("hex")}`;
  if (declaredSourceSha256 !== sourceSha256) {
    throw new LegacySeedImportError(`${input.bookKey}：legacy manifest 的 sourceSha256 与来源文件不一致`);
  }
  const packageId = packageIdSchema.parse(`pkg_${parserPackageRequestKey(sourceSha256, parserFingerprint)}`);
  const packageTreeHash = await treeHash(containedJoin(input.workspaceRoot, "library", "book-packages", packageId)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );

  let projected: Awaited<ReturnType<typeof readProjectedBookPackage>>;
  try {
    if (!packageTreeHash) throw Object.assign(new Error("canonical package absent"), { code: "ENOENT" });
    projected = await readProjectedBookPackage(input.workspaceRoot, packageId, input.bookKey, packageTreeHash);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await cp(input.legacyPackageRoot, input.candidatePackageRoot, { recursive: true });
    return { packageId, reusedCanonicalPackage: false };
  }
  if (
    projected.manifest.sourceSha256 !== sourceSha256 ||
    projected.manifest.parserFingerprint !== parserFingerprint
  ) {
    throw new LegacySeedImportError(`${input.bookKey}：canonical package 与 legacy source/parser identity 不一致`);
  }

  const legacy = await readBookPackageFiles(input.legacyPackageRoot);
  const semanticPackage = (book: {
    readonly manifest: typeof legacy.manifest;
    readonly chapters: typeof legacy.chapters;
    readonly anchors: typeof legacy.anchors;
    readonly paragraphs: typeof legacy.paragraphs;
  }) => ({
    manifest: {
      title: book.manifest.title,
      author: book.manifest.author,
      language: book.manifest.language,
      sourceGranularity: book.manifest.sourceGranularity,
      traceabilityStatus: book.manifest.traceabilityStatus,
      contentType: book.manifest.contentType,
    },
    chapters: book.chapters,
    anchors: book.anchors,
    paragraphs: book.paragraphs,
  });
  if (hashCanonical(semanticPackage(legacy)) !== hashCanonical(semanticPackage(projected))) {
    throw new LegacySeedImportError(
      `${input.bookKey}：legacy package 与同一 packageId 的 canonical parsed content 不一致`,
    );
  }

  const occurrenceRoot = containedJoin(
    input.workspaceRoot,
    "library",
    "book-package-occurrences",
    packageId,
  );
  const occurrenceIds = (await readdir(occurrenceRoot)).sort(compareKeys);
  const verifiedOccurrences = [];
  for (const occurrenceId of occurrenceIds) {
    const diagnostics = await readOccurrenceDiagnostics(input.workspaceRoot, packageId, occurrenceId);
    if (
      diagnostics.sourceFormat !== projected.manifest.sourceFormat ||
      diagnostics.parserProfile !== projected.manifest.parserProfile
    ) {
      throw new LegacySeedImportError(
        `${input.bookKey}：canonical package occurrence ${occurrenceId} 的 sourceFormat/parserProfile ` +
          `与 package manifest 不一致`,
      );
    }
    verifiedOccurrences.push(diagnostics);
  }
  if (verifiedOccurrences.length === 0) {
    throw new LegacySeedImportError(`${input.bookKey}：canonical package 没有可验证的 v4 occurrence diagnostics`);
  }
  const occurrenceMetadata = new Map(
    verifiedOccurrences.map((diagnostics) => [
      `${diagnostics.physicalUnitCount}\0${diagnostics.structureSource}`,
      diagnostics,
    ]),
  );
  if (occurrenceMetadata.size !== 1) {
    throw new LegacySeedImportError(`${input.bookKey}：canonical occurrences 的 physicalUnitCount/structureSource 不一致`);
  }
  const reference = occurrenceMetadata.values().next().value!;

  const reportPath = join(input.legacyPackageRoot, "parse-report.json");
  const legacyReport = JSON.parse(await readFile(reportPath, "utf8")) as Record<string, unknown>;
  const required = {
    sourceFormat: projected.manifest.sourceFormat,
    parserProfile: projected.manifest.parserProfile,
    physicalUnitCount: reference.physicalUnitCount,
    structureSource: reference.structureSource,
  } as const;
  for (const [key, value] of Object.entries(required)) {
    if (legacyReport[key] !== undefined && legacyReport[key] !== value) {
      throw new LegacySeedImportError(`${input.bookKey}：legacy parse-report.${key} 与 canonical occurrence 冲突`);
    }
  }

  await materializeProjectedBookPackage(
    input.workspaceRoot,
    packageId,
    input.bookKey,
    packageTreeHash!,
    input.candidatePackageRoot,
  );
  await writeFile(
    join(input.candidatePackageRoot, "parse-report.json"),
    canonicalJsonFile({ ...legacyReport, ...required, bookKey: input.bookKey }),
    "utf8",
  );
  return { packageId, reusedCanonicalPackage: true };
}

type LegacyCollectionYaml = {
  readonly id: string;
  readonly name: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  readonly bookKeys: readonly string[];
  readonly sourceInputs: readonly string[];
  readonly purpose: "synthesis";
  readonly depth: "reference" | "study";
};

/**
 * Reads just the fields a mechanical import needs from the legacy `collection.yaml` — never a
 * full `collectionSchema`/curation-descriptor parse, since this module must stay a one-way,
 * non-semantic reader (no legacy-to-new field comparison, per Task 7's own scope).
 */
async function readLegacyCollectionYaml(workspaceRoot: string, routeKey: string): Promise<LegacyCollectionYaml> {
  const path = join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml");
  const raw = await readOptionalFile(path);
  if (raw === null) {
    throw new LegacySeedImportError(`route ${routeKey} 在 curation/collections 下没有 collection.yaml，不是可导入的 legacy Collection：${path}`);
  }
  const parsed = parseYaml(raw) as Record<string, unknown>;
  const { id, name, skill_name: skillName, skillOutputPath, bookKeys, sourceInputs, purpose, depth } = parsed;
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof skillName !== "string" ||
    typeof skillOutputPath !== "string" ||
    !Array.isArray(bookKeys) ||
    bookKeys.length === 0 ||
    !bookKeys.every((key): key is string => typeof key === "string") ||
    !Array.isArray(sourceInputs) ||
    sourceInputs.length === 0 ||
    !sourceInputs.every((value): value is string => typeof value === "string")
  ) {
    throw new LegacySeedImportError(`${path} 缺少 legacy 导入所需字段（id/name/skill_name/skillOutputPath/bookKeys/sourceInputs）`);
  }
  if (purpose !== "synthesis") {
    throw new LegacySeedImportError(`${path}：purpose 必须是 synthesis（当前 ${JSON.stringify(purpose)}）`);
  }
  if (depth !== "reference" && depth !== "study") {
    throw new LegacySeedImportError(`${path}：depth 必须是 reference 或 study（当前 ${JSON.stringify(depth)}）`);
  }
  return { id, name, skillName, skillOutputPath, bookKeys, sourceInputs, purpose, depth };
}

/**
 * Imports one pre-isolation Collection's already-authoritative `curation/collections/<routeKey>`
 * and `curation/books/<bookKey>` content as the seed for a fresh, isolated build — the one-time
 * bridge from the old global-authority world into `current.json`-tracked, buildId-sealed
 * Collections (Tasks 4–6). Runs zero Agent/LLM steps: every semantic decision (themes, items,
 * relations, identity ledger) already lives in that tracked curation, authored by a prior,
 * separate curation pass — this function only replays it through the real compiler and activation
 * transaction so it gets a proper build history for the first time.
 *
 * Refuses to run twice: a route that already has a `current.json` not produced by this importer's
 * own recorded manifest is treated as an already-isolated Collection and rejected outright: this
 * is a one-way seed, never an update mechanism (see `workflow/update-coordinator.ts` for that).
 * Rerunning after a successful import is a no-op that returns the previously recorded build.
 */
export async function importLegacySeeds(
  workspaceRoot: string,
  routeKey: string,
  options: { readonly anchorResolverFingerprint: string; readonly clock?: () => string },
): Promise<ImportLegacySeedsResult> {
  const existingManifest = await readExistingManifest(workspaceRoot, routeKey);
  const current = await readCurrent(workspaceRoot, routeKey);

  if (existingManifest) {
    if (current && current.buildId === existingManifest.buildId) {
      return {
        outcome: "already_imported",
        routeKey,
        collectionId: existingManifest.collectionId,
        bookKeys: existingManifest.books.map((book) => book.bookKey),
        buildId: existingManifest.buildId,
        llmInvocationCount: 0,
      };
    }
    throw new LegacySeedImportError(
      `route ${routeKey} 已有一条导入记录（build ${existingManifest.buildId}），但 current.json ` +
        `${current ? `现在指向 build ${current.buildId}` : "已不存在"}——说明它已被后续更新覆盖，拒绝重新导入`,
    );
  }
  if (current) {
    throw new LegacySeedImportError(
      `route ${routeKey} 已经是一个 isolated Collection（存在 current.json，build ${current.buildId}），拒绝覆盖。` +
        "如果这是本导入器自己的上一次运行在写入 .work/legacy-seed-imports 记录前失败留下的，" +
        "需要人工核实 current.json 内容后再决定是否手动补一条导入记录，而不是直接重跑本命令。",
    );
  }

  const legacy = await readLegacyCollectionYaml(workspaceRoot, routeKey);
  const bookKeys = [...legacy.bookKeys].sort(compareKeys);

  const inventory = await readAuthoritySourceInventoryForUpdate(workspaceRoot, legacy.id);
  const fileByBookKey = new Map(inventory.files.map((file) => [file.bookKey, file]));
  const missingBookKeys = bookKeys.filter((bookKey) => !fileByBookKey.has(bookKey));
  if (missingBookKeys.length > 0) {
    throw new LegacySeedImportError(
      `route ${routeKey} 的 source-manifest.json 缺少这些 bookKey 的文件记录：${missingBookKeys.join(", ")}`,
    );
  }

  const runId = freshRunId();
  const candidateRoot = `.work/collections/${runId}/compiled`;
  const runRootAbsolute = join(resolve(workspaceRoot), `.work/collections/${runId}`);
  const requestPath = `.work/collections/${runId}/legacy-import-request.json`;

  const inputSnapshotFiles = bookKeys
    .map((bookKey) => {
      const file = fileByBookKey.get(bookKey)!;
      return {
        relativePath: file.relativePath,
        sha256: file.sha256,
        size: file.size,
        mtimeMs: Date.parse(file.modifiedAt),
        bookKey: file.bookKey,
      };
    })
    .sort((left, right) => compareKeys(left.relativePath, right.relativePath));

  const now = options.clock ?? (() => new Date().toISOString());
  const nowIso = now();
  const importContextHash = hashCanonical({
    kind: "legacy-seed-import",
    routeKey,
    collectionId: legacy.id,
    bookKeys,
  });

  const generationDecision: GenerationDecision = {
    bookKeys,
    collectionName: legacy.name,
    skillName: legacy.skillName,
    // generationDecisionSchema's skillOutputPath is a strict workspaceRelativePathSchema (no
    // trailing slash allowed) — unlike completeDirectBuild's own params.skillOutputPath below,
    // which resolveSkillDestination normalizes itself. Legacy collection.yaml conventionally
    // stores this with a trailing slash, so it must be stripped here specifically.
    skillOutputPath: legacy.skillOutputPath.replace(/\/+$/, ""),
    purpose: legacy.purpose,
    depth: legacy.depth,
    executionMode: "local",
    provider: null,
    remoteContentConsent: null,
    requestHash: importContextHash,
    presentationHash: importContextHash,
    presentationRevision: 0,
    chapterTransferEstimate: null,
    curationTransferEstimate: null,
  };

  const initialRun: WorkflowRun = {
    schemaVersion: WORKFLOW_RUN_SCHEMA_VERSION,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    targetCollectionId: legacy.id,
    targetRouteKey: routeKey,
    candidateRoot,
    inputSnapshot: {
      sourceInputs: [...new Set(legacy.sourceInputs)],
      files: inputSnapshotFiles,
    },
    changeSetHash: importContextHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    requestPath,
    generationRequestHash: importContextHash,
    nextRevision: 1,
  };

  await mkdir(runRootAbsolute, { recursive: true });
  await writeFile(
    join(resolve(workspaceRoot), requestPath),
    canonicalJsonFile({
      note: "mechanical legacy-seed import — no Agent generation involved, decision derived entirely from the existing collection.yaml",
      routeKey,
      collectionId: legacy.id,
      bookKeys,
    }),
    "utf8",
  );
  await createRun(workspaceRoot, initialRun);

  // Migration-only bridge: ordinary workflows hydrate from a verified predecessor/library. Stage
  // the old authority into this run's private candidate; when another alias already established
  // the same canonical package, project that verified v4 package instead of copying stale shape.
  for (const bookKey of bookKeys) {
    const file = fileByBookKey.get(bookKey)!;
    await stageLegacyBookPackage({
      workspaceRoot,
      legacyPackageRoot: join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey),
      candidatePackageRoot: join(runRootAbsolute, "compiled", "books", bookKey),
      sourceBytes: await readFile(join(resolve(workspaceRoot), file.relativePath)),
      bookKey,
    });
  }

  await seedCandidateCurationForUpdate(
    workspaceRoot,
    routeKey,
    join(runRootAbsolute, "curation"),
    bookKeys,
    join(resolve(workspaceRoot), "curation"),
  );

  // A legacy first import has no predecessor closure proof. Make that exceptional contract
  // explicit: freeze the empty/current roster and derive a receipt which preserves the legacy
  // connection set exactly (rather than letting ordinary activation invent an implicit proof).
  const priorSnapshot = await ensurePriorAuthoritySnapshot(workspaceRoot, runId);
  if (bookKeys.length > 1) {
    const stageInputs = await loadStageCandidateInputs({
      workspaceRoot,
      runCurationRoot: join(runRootAbsolute, "curation"),
      routeKey,
    });
    const prior = loadRelevantPriorConnectionsFromSnapshot(priorSnapshot, bookKeys);
    const documents = deriveThemeDocuments(stageInputs.bookMaps.map((entry) => entry.bookMap));
    const candidateSet = generateConnectionCandidates({ documents });
    const documentPairs = stageInputs.connections.connections.map((connection) => {
      const leftDocuments = documents.filter((document) => document.itemRefs.includes(connection.from));
      const rightDocuments = documents.filter((document) => document.itemRefs.includes(connection.to));
      const pairs = leftDocuments.flatMap((left) => rightDocuments
        .filter((right) => left.themeRef.bookKey !== right.themeRef.bookKey)
        .map((right) => [left.themeRef, right.themeRef] as const));
      if (pairs.length !== 1) {
        throw new LegacySeedImportError(`legacy connection ${connection.key} 无法唯一绑定到一对主题`);
      }
      return {
        connection,
        themeRefs: [...pairs[0]!].sort((left, right) => scopedThemeKey(left).localeCompare(scopedThemeKey(right))) as unknown as readonly [ScopedThemeRef, ScopedThemeRef],
      };
    });
    const supplements = documentPairs
      .filter(({ themeRefs }) => !candidateSet.candidates.some((candidate) =>
        scopedThemeKey(candidate.themeRefs[0]) === scopedThemeKey(themeRefs[0]) &&
        scopedThemeKey(candidate.themeRefs[1]) === scopedThemeKey(themeRefs[1])))
      .map(({ themeRefs }) => ({ themeRefs, reason: "Legacy import preserves an already-authoritative connection." }));
    const candidates = mergeConnectionSupplements(candidateSet.candidates, supplements, candidateSet.documents);
    const acceptedByCandidate = new Map<string, typeof stageInputs.connections.connections[number]>();
    for (const { connection, themeRefs } of documentPairs) {
      const candidate = candidates.find((value) =>
        scopedThemeKey(value.themeRefs[0]) === scopedThemeKey(themeRefs[0]) &&
        scopedThemeKey(value.themeRefs[1]) === scopedThemeKey(themeRefs[1]));
      if (!candidate || acceptedByCandidate.has(candidate.candidateKey)) {
        throw new LegacySeedImportError(`legacy connections 不能一一绑定到 connection candidates：${connection.key}`);
      }
      acceptedByCandidate.set(candidate.candidateKey, connection);
    }
    const receipt = buildConnectionDispositionReceipt({
      candidates,
      mode: candidateSet.mode,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      agentSupplementThemePairs: supplements,
      priorConnections: prior.priorConnections,
      priorAuthoritySnapshotHash: prior.priorAuthoritySnapshotHash,
      dispositions: [
        ...candidates.map((candidate) => ({
          candidateKey: candidate.candidateKey,
          priorRef: null,
          supplementThemeRefs: null,
          disposition: acceptedByCandidate.has(candidate.candidateKey) ? "accepted" as const : "rejected" as const,
          proposedConnection: acceptedByCandidate.get(candidate.candidateKey) ?? null,
          reason: "Legacy import preserves the already-authoritative connection set.",
        })),
        ...prior.priorConnections.map((connection) => ({
          candidateKey: null,
          priorRef: { routeKey: connection.ref.routeKey, connectionKey: connection.ref.connectionKey },
          supplementThemeRefs: null,
          disposition: "rejected" as const,
          proposedConnection: null,
          reason: "Legacy import preserves the already-authoritative connection set.",
        })),
      ],
      acceptedConnections: stageInputs.connections.connections,
    });
    const receiptPath = join(runRootAbsolute, "agent-curation/candidates/connection-disposition-receipt.json");
    await mkdir(join(receiptPath, ".."), { recursive: true });
    await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");
  }

  // The one-time exception: this route has never been activated (checked above), so
  // completeDirectBuild's own loadAuthoritativeIdentity would see no prior build and start from
  // an empty ledger. Seed it from the legacy global curation/ tree instead, so retired-key history
  // recorded under the old pre-isolation authority is still honored on this first isolated build.
  const legacyIdentitySeed = await loadLegacyCurationIdentitySeed(routeKey, bookKeys, {
    reader: createFilesystemReader(workspaceRoot),
  });

  const buildResult = await completeDirectBuild({
    workspaceRoot,
    runId,
    anchorResolverFingerprint: options.anchorResolverFingerprint,
    skillOutputPath: legacy.skillOutputPath,
    skillName: legacy.skillName,
    legacyIdentitySeed,
    ...(options.clock ? { clock: options.clock } : {}),
  });

  const books = await Promise.all(
    bookKeys.map(async (bookKey) => {
      const file = fileByBookKey.get(bookKey)!;
      const sourceBytes = await readFile(join(resolve(workspaceRoot), file.relativePath));
      const sourceSha256 = `sha256:${createHash("sha256").update(sourceBytes).digest("hex")}`;
      const { manifest } = await readBookPackageFiles(join(resolve(workspaceRoot), COMPILED_BOOKS_DIR, bookKey));
      const packageId = packageIdSchema.parse(`pkg_${parserPackageRequestKey(sourceSha256, manifest.parserFingerprint)}`);
      return { bookKey, sourceRelativePath: file.relativePath, sourceSha256, packageId };
    }),
  );

  const bookTreeHashes = await Promise.all(
    bookKeys.map(async (bookKey) => [bookKey, await treeHash(join(resolve(workspaceRoot), CURATION_BOOKS_DIR, bookKey))] as const),
  );
  const legacyAuthorityTreeHash = hashCanonical({
    collection: await treeHash(join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, routeKey)),
    books: Object.fromEntries(bookTreeHashes),
  });

  const manifest = legacySeedImportManifestSchema.parse({
    schemaVersion: 1,
    routeKey,
    collectionId: legacy.id,
    collectionName: legacy.name,
    skillName: legacy.skillName,
    books: [...books].sort((left, right) => compareKeys(left.bookKey, right.bookKey)),
    legacyAuthorityTreeHash,
    buildId: buildResult.buildId,
    importedAt: nowIso,
  });

  await mkdir(join(resolve(workspaceRoot), ".work/legacy-seed-imports"), { recursive: true });
  await writeFile(join(resolve(workspaceRoot), importManifestRelativePath(routeKey)), canonicalJsonFile(manifest), "utf8");

  return {
    outcome: "imported",
    routeKey,
    collectionId: legacy.id,
    bookKeys,
    buildId: buildResult.buildId,
    llmInvocationCount: 0,
  };
}

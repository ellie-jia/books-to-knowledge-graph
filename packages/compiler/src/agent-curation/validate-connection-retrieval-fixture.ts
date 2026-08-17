import {
  CONNECTION_RETRIEVAL_FIXTURE_SCHEMA_VERSION,
  CONNECTION_RETRIEVAL_FIXTURE_VERSION,
  RESERVED_COLLECTION_SCOPE,
  connectionRetrievalFixtureSchema,
  type ConnectionRetrievalFixture,
  type ConnectionRetrievalFixtureCase,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

export const FROZEN_CONNECTION_RETRIEVAL_FIXTURE_ID = "connection-retrieval-golden" as const;
/** Checked-in identity; update only with an explicit fixture version bump and review. */
export const FROZEN_CONNECTION_RETRIEVAL_FIXTURE_HASH = "sha256:d908b7f9a320057712efd6d783f9bfe6b2de4104010955e2d08f372e6addc529" as const;

export class ConnectionRetrievalFixtureValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionRetrievalFixtureValidationError";
  }
}

function inputHashPayload(cases: readonly ConnectionRetrievalFixtureCase[]) {
  return cases.map(({ caseId, left, right }) => ({ caseId, left, right }));
}

function outputHashPayload(cases: readonly ConnectionRetrievalFixtureCase[]) {
  return cases.map(({ caseId, kind, expected }) => ({ caseId, kind, expected }));
}

function fixtureHashPayload(fixture: ConnectionRetrievalFixture) {
  const { fixtureHash: _fixtureHash, ...payload } = fixture;
  return payload;
}

function assertNoReservedCollectionScope(input: unknown): void {
  if (typeof input !== "object" || input === null) return;
  const record = input as Record<string, unknown>;
  const books = Array.isArray(record.books) ? record.books : [];
  if (books.some((book) => book === RESERVED_COLLECTION_SCOPE)) {
    throw new ConnectionRetrievalFixtureValidationError(`黄金检索 fixture books 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}`);
  }
  const cases = Array.isArray(record.cases) ? record.cases : [];
  for (const [index, candidate] of cases.entries()) {
    if (typeof candidate !== "object" || candidate === null) continue;
    for (const sideName of ["left", "right"] as const) {
      const side = (candidate as Record<string, unknown>)[sideName];
      if (typeof side !== "object" || side === null) continue;
      const sideRecord = side as Record<string, unknown>;
      const themeRef = sideRecord.themeRef;
      if (typeof themeRef === "object" && themeRef !== null && (themeRef as Record<string, unknown>).bookKey === RESERVED_COLLECTION_SCOPE) {
        throw new ConnectionRetrievalFixtureValidationError(`黄金检索 cases[${index}].${sideName}.themeRef 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}`);
      }
      const evidenceRef = sideRecord.evidenceRef;
      if (typeof evidenceRef === "string" && evidenceRef.startsWith(`${RESERVED_COLLECTION_SCOPE}/`)) {
        throw new ConnectionRetrievalFixtureValidationError(`黄金检索 cases[${index}].${sideName}.evidenceRef 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}`);
      }
    }
  }
}

function assertGlobalReferenceUniqueness(fixture: ConnectionRetrievalFixture): void {
  if (fixture.policy.referenceUniqueness !== "global") return;
  const themeRefs = new Set<string>();
  const evidenceRefs = new Set<string>();
  for (const entry of fixture.cases) {
    for (const side of [entry.left, entry.right]) {
      const themeRef = `${side.themeRef.bookKey}/${side.themeRef.themeKey}`;
      if (themeRefs.has(themeRef)) throw new ConnectionRetrievalFixtureValidationError(`黄金检索 themeRef 重复：${themeRef}`);
      themeRefs.add(themeRef);
      if (evidenceRefs.has(side.evidenceRef)) throw new ConnectionRetrievalFixtureValidationError(`黄金检索 evidenceRef 重复：${side.evidenceRef}`);
      evidenceRefs.add(side.evidenceRef);
    }
  }
}

function assertFrozenIdentity(fixture: ConnectionRetrievalFixture): void {
  if (fixture.schemaVersion !== CONNECTION_RETRIEVAL_FIXTURE_SCHEMA_VERSION) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixture schemaVersion 已漂移");
  }
  if (fixture.fixtureId !== FROZEN_CONNECTION_RETRIEVAL_FIXTURE_ID) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixtureId 已漂移");
  }
  if (fixture.fixtureVersion !== CONNECTION_RETRIEVAL_FIXTURE_VERSION) {
    throw new ConnectionRetrievalFixtureValidationError(`黄金检索 fixtureVersion 必须是 ${CONNECTION_RETRIEVAL_FIXTURE_VERSION}`);
  }
  if (fixture.fixtureHash !== FROZEN_CONNECTION_RETRIEVAL_FIXTURE_HASH) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixture 的 frozen identity hash 已漂移");
  }
}

export function connectionRetrievalFixtureInputHash(fixture: Pick<ConnectionRetrievalFixture, "cases">): string {
  return hashCanonical(inputHashPayload(fixture.cases));
}

export function connectionRetrievalFixtureOutputHash(fixture: Pick<ConnectionRetrievalFixture, "cases">): string {
  return hashCanonical(outputHashPayload(fixture.cases));
}

export function connectionRetrievalFixtureContentHash(fixture: ConnectionRetrievalFixture): string {
  return hashCanonical(fixtureHashPayload(fixture));
}

/**
 * Validates only the frozen retrieval fixture contract. This deliberately does
 * not rank, retrieve, or otherwise generate candidates.
 */
export function validateConnectionRetrievalFixture(input: unknown): ConnectionRetrievalFixture {
  assertNoReservedCollectionScope(input);
  const fixture = connectionRetrievalFixtureSchema.parse(input);
  assertGlobalReferenceUniqueness(fixture);
  assertFrozenIdentity(fixture);
  if (fixture.inputHash !== connectionRetrievalFixtureInputHash(fixture)) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixture 的 inputHash 不匹配 cases");
  }
  if (fixture.outputHash !== connectionRetrievalFixtureOutputHash(fixture)) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixture 的 outputHash 不匹配 expected labels");
  }
  if (fixture.fixtureHash !== connectionRetrievalFixtureContentHash(fixture)) {
    throw new ConnectionRetrievalFixtureValidationError("黄金检索 fixture 的 fixtureHash 不匹配冻结内容");
  }
  return fixture;
}

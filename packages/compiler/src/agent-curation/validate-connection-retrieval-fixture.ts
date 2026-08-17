import {
  connectionRetrievalFixtureSchema,
  type ConnectionRetrievalFixture,
  type ConnectionRetrievalFixtureCase,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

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
  const fixture = connectionRetrievalFixtureSchema.parse(input);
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

import { parseScopedRef, type Connection } from "@bkg/schema";

export type ComputeBookParticipationInput = {
  readonly collectionBookKeys: readonly string[];
  readonly acceptedConnections: readonly Pick<Connection, "key" | "from" | "to">[];
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
};

export type BookParticipation = {
  readonly byBook: Readonly<Record<string, number>>;
  readonly candidateCountsByBook: Readonly<Record<string, number>>;
  readonly isolatedBookKeys: readonly string[];
  readonly asymmetric: boolean;
};

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
}

function assertCollectionBookKeysUnique(collectionBookKeys: readonly string[]): void {
  if (new Set(collectionBookKeys).size !== collectionBookKeys.length) {
    throw new Error("collectionBookKeys must be unique");
  }
}

function assertExactRecordKeys(
  record: Readonly<Record<string, number>>,
  collectionBookKeys: readonly string[],
  label: string,
): void {
  const actual = Object.keys(record).sort(compareCodePoints);
  const expected = [...collectionBookKeys].sort(compareCodePoints);
  if (actual.length !== expected.length) {
    throw new Error(`${label} keys do not match collectionBookKeys`);
  }
  for (let index = 0; index < actual.length; index += 1) {
    if (actual[index] !== expected[index]) {
      throw new Error(`${label} keys do not match collectionBookKeys`);
    }
  }
}

function normalizeCandidateCountsByBook(input: ComputeBookParticipationInput): Readonly<Record<string, number>> {
  assertExactRecordKeys(input.candidateCountsByBook, input.collectionBookKeys, "candidateCountsByBook");

  const counts: Record<string, number> = {};
  for (const bookKey of input.collectionBookKeys) {
    const rawCount = input.candidateCountsByBook[bookKey];
    if (rawCount === undefined || !Number.isSafeInteger(rawCount) || rawCount < 0) {
      throw new RangeError(`candidateCountsByBook.${bookKey} must be a non-negative safe integer`);
    }
    counts[bookKey] = rawCount;
  }
  return Object.freeze(counts);
}

export function computeBookParticipation(input: ComputeBookParticipationInput): BookParticipation {
  assertCollectionBookKeysUnique(input.collectionBookKeys);

  const collectionBookKeySet = new Set(input.collectionBookKeys);
  const candidateCountsByBook = normalizeCandidateCountsByBook(input);
  const byBook: Record<string, number> = Object.fromEntries(
    input.collectionBookKeys.map((bookKey) => [bookKey, 0]),
  );

  for (const [index, connection] of input.acceptedConnections.entries()) {
    const endpointBooks = new Set<string>();
    for (const endpoint of ["from", "to"] as const) {
      const scopedRef = parseScopedRef(connection[endpoint]);
      if (!collectionBookKeySet.has(scopedRef.scope)) {
        throw new Error(
          `acceptedConnections[${index}].${endpoint} endpoint book 不属于当前 collection：${scopedRef.scope}`,
        );
      }
      endpointBooks.add(scopedRef.scope);
    }

    for (const bookKey of endpointBooks) {
      const count = byBook[bookKey];
      if (count === undefined) throw new Error(`acceptedConnections[${index}] resolved unknown book: ${bookKey}`);
      byBook[bookKey] = count + 1;
    }
  }

  const isolatedBookKeys = input.collectionBookKeys.length === 1
    ? []
    : input.collectionBookKeys.filter((bookKey) => byBook[bookKey] === 0);

  return Object.freeze({
    byBook: Object.freeze(byBook),
    candidateCountsByBook,
    isolatedBookKeys: Object.freeze([...isolatedBookKeys]),
    asymmetric: isolatedBookKeys.length > 0 && input.collectionBookKeys.some((bookKey) => byBook[bookKey]! > 0),
  });
}

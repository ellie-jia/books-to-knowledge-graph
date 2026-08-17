import { CONNECTIONS_CONTRACT_VERSION, CURATION_PROFILE_CONTRACT_VERSION, QUALITY_REVIEW_CONTRACT_VERSION, curationDescriptorSchema, curationLockSchema, type CollectionCuration, type CurationDescriptor, type CurationLock, type PromotionCommitment } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { loadSkillContract, type LoadedSkillContract } from "./load-skill-contract.js";

const DEFAULT_SKILL_ROOT = ".agents/skills/curate-book-collection";

export type DescriptorOptions = {
  readonly workspaceRoot: string;
  readonly collection: CollectionCuration;
  readonly routeKey: string;
  readonly skillRoot?: string;
};

function withoutFingerprint(descriptor: CurationDescriptor): Omit<CurationDescriptor, "fingerprint"> {
  const { fingerprint: _fingerprint, ...content } = descriptor;
  return content;
}

export function descriptorFingerprint(descriptor: CurationDescriptor): string {
  return hashCanonical(withoutFingerprint(descriptor));
}

export function buildCurationDescriptor(options: DescriptorOptions): CurationDescriptor {
  const skill: LoadedSkillContract = loadSkillContract(options.skillRoot ?? `${options.workspaceRoot}/${DEFAULT_SKILL_ROOT}`);
  const descriptor = curationDescriptorSchema.parse({
    schemaVersion: 1,
    collectionId: options.collection.id,
    routeKey: options.routeKey,
    profile: options.collection.curationProfile,
    agentSkill: { name: skill.name, skillVersion: skill.skillVersion, treeHash: skill.treeHash },
    contracts: {
      curationProfile: CURATION_PROFILE_CONTRACT_VERSION,
      chapterDigest: "1.0.0",
      bookMap: "1.2.0",
      connections: CONNECTIONS_CONTRACT_VERSION,
      presentations: "1.0.0",
      viewGuide: "1.0.0",
      qualityReview: QUALITY_REVIEW_CONTRACT_VERSION,
    },
    promptVersions: skill.promptVersions,
    dependencyScopes: skill.dependencyScopes,
    fingerprint: "sha256:" + "0".repeat(64),
  });
  return { ...descriptor, fingerprint: descriptorFingerprint(descriptor) };
}

export function buildCurationLock(descriptor: CurationDescriptor, promotionCommitments: readonly PromotionCommitment[] = []): CurationLock {
  return curationLockSchema.parse({
    schemaVersion: 1,
    descriptor,
    promotionCommitments: [...promotionCommitments].sort((left, right) => left.bookKey < right.bookKey ? -1 : left.bookKey > right.bookKey ? 1 : 0),
  });
}

export function parseCurationLock(raw: string): CurationLock {
  const lock = curationLockSchema.parse(JSON.parse(raw));
  const actual = descriptorFingerprint(lock.descriptor);
  if (lock.descriptor.fingerprint !== actual) {
    throw new Error(`curation descriptor fingerprint 不匹配：期望 ${actual}，实际 ${lock.descriptor.fingerprint}`);
  }
  return lock;
}

export function assertCurationLockIdentity(
  lock: CurationLock,
  collection: CollectionCuration,
  routeKey: string,
): void {
  if (lock.descriptor.collectionId !== collection.id) throw new Error("curation lock 的 Collection id 不匹配");
  if (lock.descriptor.routeKey !== routeKey) throw new Error("curation lock 的 routeKey 不匹配");
  if (lock.descriptor.profile !== collection.curationProfile) throw new Error("curation lock 的 profile 不匹配");
}

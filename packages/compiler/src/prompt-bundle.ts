import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { lstatSync, readFileSync, readdirSync } from "node:fs";

/**
 * Generic prompt-bundle hashing shared by every generation contract (book-knowledge,
 * collection-synthesis, and any future generator). A "bundle" is either one prompt file or a
 * directory tree of them — the plan's "prompt bundle/tree" wording covers both.
 *
 * Distinct from `agent-curation/load-skill-contract.ts`'s `computeSkillTreeHash`, which validates
 * a specific Claude Code Skill package shape (`SKILL.md` + `references/`) for the existing
 * Collection-scoped curation Skill. This hashes an arbitrary prompt bundle with no assumption
 * about Skill packaging, since Book Knowledge and Collection Synthesis prompts are not Skills.
 */

function collectFiles(dir: string, out: string[]): void {
  const entries = [...readdirSync(dir, { withFileTypes: true })].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`prompt bundle 不能包含符号链接：${full}`);
    if (entry.isDirectory()) {
      collectFiles(full, out);
      continue;
    }
    if (!entry.isFile()) throw new Error(`prompt bundle 只能包含普通文件：${full}`);
    if (entry.name === ".DS_Store") throw new Error(`prompt bundle 不得包含 .DS_Store：${full}`);
    out.push(full);
  }
}

/**
 * Hashes every file's root-relative path and bytes into one running SHA-256, so renaming,
 * reordering, or editing any prompt file changes the result. Paths are relative, never absolute,
 * so the fingerprint is filesystem-independent. Throws on a missing path — an absent prompt must
 * never silently reuse a stale fingerprint — and on symlinks or non-regular files.
 */
export function hashPromptBundle(bundlePath: string): string {
  const root = resolve(bundlePath);
  let stat;
  try {
    stat = lstatSync(root);
  } catch {
    throw new Error(`prompt bundle 路径不存在：${root}`);
  }
  if (stat.isSymbolicLink()) throw new Error(`prompt bundle 路径不能是符号链接：${root}`);

  const files: string[] = [];
  if (stat.isDirectory()) {
    collectFiles(root, files);
    if (files.length === 0) throw new Error(`prompt bundle 目录为空：${root}`);
  } else if (stat.isFile()) {
    files.push(root);
  } else {
    throw new Error(`prompt bundle 路径既不是文件也不是目录：${root}`);
  }

  const labelRoot = stat.isDirectory() ? root : dirname(root);
  const hash = createHash("sha256");
  for (const file of files) {
    const label = relative(labelRoot, file);
    hash.update(label, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(readFileSync(file));
    hash.update(Buffer.from([0]));
  }
  return `sha256:${hash.digest("hex")}`;
}

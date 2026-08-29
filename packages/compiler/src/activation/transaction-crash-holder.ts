import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  beginActivation,
  recoverActivation,
  runActivation,
  sealActivationCandidate,
  collectionCurrentRelativePath,
  type ActivationTarget,
} from "./transaction.js";
import { withPublicationWriteLock } from "../publication/publication-lock.js";

const [workspaceRoot, stopAfterLabel] = process.argv.slice(2);
if (!workspaceRoot || !stopAfterLabel) {
  throw new Error("usage: transaction-crash-holder <workspaceRoot> <stopAfterLabel>");
}

const CURRENT_RELATIVE_PATH = collectionCurrentRelativePath("route-x");

const targets: ActivationTarget[] = [
  { id: "current-target", kind: "collection-current", relativePath: CURRENT_RELATIVE_PATH },
  { id: "dir-target", kind: "dist", relativePath: "dist" },
  { id: "retired-skill-target", kind: "remove", relativePath: ".agents/skills/old-skill" },
];

await withPublicationWriteLock(workspaceRoot, async () => {
  await recoverActivation(workspaceRoot);
  const handle = await beginActivation(workspaceRoot, targets);
  const currentCandidatePath = join(handle.candidateRoot, CURRENT_RELATIVE_PATH);
  await mkdir(dirname(currentCandidatePath), { recursive: true });
  await writeFile(currentCandidatePath, '{"marker":"new"}', "utf8");
  await mkdir(join(handle.candidateRoot, "dist"), { recursive: true });
  await writeFile(join(handle.candidateRoot, "dist", "data.json"), '{"marker":"new"}', "utf8");
  await sealActivationCandidate(workspaceRoot, handle);

  await runActivation(workspaceRoot, handle, {
    onStep: async (label: string) => {
      if (label === stopAfterLabel) {
        process.stdout.write(`READY:${label}\n`);
        // The parent test SIGKILLs this process right after seeing the marker above. This never
        // resolves on its own; a clean exit would mean the boundary was never actually hit.
        await new Promise<never>(() => undefined);
      }
    },
  });
});

process.stdout.write("DONE\n");

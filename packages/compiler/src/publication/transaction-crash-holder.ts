import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  beginPublicationTransaction,
  commitPublicationTransaction,
  sealPublicationCandidate,
  type TransactionTarget,
} from "./transaction.js";

const [workspaceRoot, stopAfterLabel] = process.argv.slice(2);
if (!workspaceRoot || !stopAfterLabel) {
  throw new Error("usage: transaction-crash-holder <workspaceRoot> <stopAfterLabel>");
}

const targets: TransactionTarget[] = [
  { id: "file-target", kind: "build-report", relativePath: "build-report.json" },
  { id: "dir-target", kind: "dist", relativePath: "dist" },
];

const handle = await beginPublicationTransaction(workspaceRoot, targets);
await writeFile(join(handle.candidateRoot, "build-report.json"), '{"marker":"new"}', "utf8");
await mkdir(join(handle.candidateRoot, "dist"), { recursive: true });
await writeFile(join(handle.candidateRoot, "dist", "data.json"), '{"marker":"new"}', "utf8");
await sealPublicationCandidate(workspaceRoot, handle);

await commitPublicationTransaction(workspaceRoot, handle, {
  onStep: async (label) => {
    if (label === stopAfterLabel) {
      process.stdout.write(`READY:${label}\n`);
      // The parent test SIGKILLs this process right after seeing the marker above. This never
      // resolves on its own; a clean exit would mean the boundary was never actually hit.
      await new Promise<never>(() => undefined);
    }
  },
});

process.stdout.write("DONE\n");

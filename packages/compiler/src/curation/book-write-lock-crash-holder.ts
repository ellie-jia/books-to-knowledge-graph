import { acquireBookWriteLock } from "./book-write-lock.js";

const [workspaceRoot, bookKey] = process.argv.slice(2);
if (!workspaceRoot || !bookKey) {
  throw new Error("usage: book-write-lock-crash-holder <workspaceRoot> <bookKey>");
}

await acquireBookWriteLock(workspaceRoot, bookKey, { operation: "crash-holder" });
process.stdout.write("LOCKED\n");

// The parent test terminates this process without calling release. The broker's
// stdin must close and the kernel lock must become immediately reusable.
await new Promise<never>(() => undefined);

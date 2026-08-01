import { withPublicationReadLock, withPublicationWriteLock } from "./publication-lock.js";

const [workspaceRoot, mode] = process.argv.slice(2);
if (!workspaceRoot || (mode !== "shared" && mode !== "exclusive")) {
  throw new Error("usage: publication-lock-crash-holder <workspaceRoot> <shared|exclusive>");
}

async function holdForever(): Promise<never> {
  process.stdout.write("LOCKED\n");
  return new Promise<never>(() => undefined);
}

if (mode === "shared") {
  await withPublicationReadLock(workspaceRoot, holdForever);
} else {
  await withPublicationWriteLock(workspaceRoot, holdForever);
}

// The parent test terminates this process without ever letting the lock body return. The
// broker's stdin must close and the kernel lock must become immediately reusable.

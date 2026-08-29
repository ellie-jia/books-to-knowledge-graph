import { withWorkspaceReadLock, withWorkspaceWriteLock } from "./workspace-lock.js";

const [workspaceRoot, mode] = process.argv.slice(2);
if (!workspaceRoot || (mode !== "shared" && mode !== "exclusive")) {
  throw new Error("usage: workspace-lock-crash-holder <workspaceRoot> <shared|exclusive>");
}
const holdForever = async (): Promise<never> => {
  console.log("LOCKED");
  await new Promise<never>(() => undefined);
  throw new Error("unreachable");
};
if (mode === "shared") await withWorkspaceReadLock(workspaceRoot, holdForever);
else await withWorkspaceWriteLock(workspaceRoot, holdForever);

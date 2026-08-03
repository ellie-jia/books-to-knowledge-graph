// @vitest-environment node
//
// Real filesystem + a real HTTP server on a real socket — nothing here touches the DOM, and jsdom
// (this project's default test environment) has no reason to be in the loop. See
// vite-static-roots.test.ts for the same reasoning.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createPublishedDistServer } from "./published-dist-server.js";

let root: string;
let distRoot: string;
let localSourcesRoot: string;
let baseUrl: string;
let server: ReturnType<typeof createPublishedDistServer>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "bkg-published-dist-"));
  distRoot = join(root, "dist");
  localSourcesRoot = join(root, "local-sources");

  await mkdir(join(distRoot, "assets"), { recursive: true });
  await mkdir(join(distRoot, "data", "collections"), { recursive: true });
  await mkdir(join(distRoot, "skills"), { recursive: true });
  await mkdir(localSourcesRoot, { recursive: true });

  await writeFile(join(distRoot, "index.html"), "<!doctype html><title>shell</title>");
  await writeFile(join(distRoot, "assets", "index.js"), "console.log('shell');");
  await writeFile(join(distRoot, "data", "index.json"), '{"schemaVersion":1,"collections":[]}');
  await writeFile(join(distRoot, "skills", "SKILL.md"), "# Skill");
  await writeFile(join(localSourcesRoot, "index.json"), '{"books":[]}');

  server = createPublishedDistServer({ distRoot, localSourcesRoot });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});

afterEach(async () => {
  // Path-traversal test writes a file outside distRoot; nothing else in this file mutates state,
  // so a targeted cleanup is enough — no need to re-scaffold the whole fixture tree per test.
  await rm(join(root, "secret.txt"), { force: true }).catch(() => {});
});

describe("published dist server — real files", () => {
  it("serves the root shell HTML with the correct content type", async () => {
    const response = await fetch(`${baseUrl}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("<title>shell</title>");
  });

  it("serves a real asset file with a JS content type", async () => {
    const response = await fetch(`${baseUrl}/assets/index.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    expect(await response.text()).toContain("console.log");
  });

  it("serves a real data file with a JSON content type", async () => {
    const response = await fetch(`${baseUrl}/data/index.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("json");
  });

  it("serves a real skill file", async () => {
    const response = await fetch(`${baseUrl}/skills/SKILL.md`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("# Skill");
  });

  it("serves local-sources from the separate repo-root local-sources/ directory", async () => {
    const response = await fetch(`${baseUrl}/local-sources/index.json`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"books":[]}');
  });
});

describe("published dist server — the four static prefixes 404 on miss, never SPA fallback", () => {
  it.each(["/assets/does-not-exist.js", "/data/does-not-exist.json", "/skills/does-not-exist.md", "/local-sources/does-not-exist.json"])(
    "returns a terminal 404 (not index.html) for a missing %s",
    async (path) => {
      const response = await fetch(`${baseUrl}${path}`);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("<title>shell</title>");
    },
  );
});

describe("published dist server — SPA fallback", () => {
  it("falls back to index.html for an extension-less deep client route", async () => {
    const response = await fetch(`${baseUrl}/collections/negotiation-strategy--a13f2c/books/advantage`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<title>shell</title>");
  });

  it("does not fall back to index.html for a missing path that has a file extension", async () => {
    const response = await fetch(`${baseUrl}/some/missing/image.png`);
    expect(response.status).toBe(404);
  });
});

describe("published dist server — method and path safety", () => {
  it("rejects a non-GET/HEAD method", async () => {
    const response = await fetch(`${baseUrl}/`, { method: "POST" });
    expect(response.status).toBe(404);
  });

  it("responds to HEAD the same as GET, without a body", async () => {
    const response = await fetch(`${baseUrl}/assets/index.js`, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("never escapes distRoot via a path-traversal attempt", async () => {
    await writeFile(join(root, "secret.txt"), "should never be servable");
    const response = await fetch(`${baseUrl}/assets/../../secret.txt`);
    expect(response.status).not.toBe(200);
  });
});

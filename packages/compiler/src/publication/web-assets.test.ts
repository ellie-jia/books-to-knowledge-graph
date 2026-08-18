import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebAssetInventoryError, captureWebAssetInventory } from "./web-assets.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWebDistRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-web-assets-"));
  const root = join(tempRoot, "web-dist");
  await mkdir(root, { recursive: true });
  return root;
}

type WriteValidBuildOptions = {
  readonly indexHtml?: string;
  readonly jsContents?: string;
  readonly cssContents?: string;
  readonly extraAssetFile?: { readonly name: string; readonly contents: string };
};

/** 写出一份最小但结构真实的 Vite build 输出：index.html + .vite/manifest.json + assets/*.{js,css}。 */
async function writeValidBuild(root: string, options: WriteValidBuildOptions = {}): Promise<void> {
  const indexHtml =
    options.indexHtml ??
    '<!doctype html><html><head></head><body><div id="root"></div>' +
      '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
      '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
      "</body></html>";
  await writeFile(join(root, "index.html"), indexHtml, "utf8");

  await mkdir(join(root, ".vite"), { recursive: true });
  await writeFile(
    join(root, ".vite/manifest.json"),
    JSON.stringify({
      "src/main.tsx": {
        file: "assets/index-abc123.js",
        css: ["assets/index-def456.css"],
        isEntry: true,
        src: "src/main.tsx",
      },
    }),
    "utf8",
  );

  await mkdir(join(root, "assets"), { recursive: true });
  await writeFile(join(root, "assets/index-abc123.js"), options.jsContents ?? "console.log('ok');", "utf8");
  await writeFile(join(root, "assets/index-def456.css"), options.cssContents ?? "body{margin:0}", "utf8");
  if (options.extraAssetFile) {
    await writeFile(join(root, "assets", options.extraAssetFile.name), options.extraAssetFile.contents, "utf8");
  }
}

describe("captureWebAssetInventory", () => {
  it("captures a normal Vite index.html and every manifest-referenced asset, sorted by path", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);

    const inventory = await captureWebAssetInventory(root);

    expect(inventory.assets.map((asset) => asset.path)).toEqual([
      ".vite/manifest.json",
      "assets/index-abc123.js",
      "assets/index-def456.css",
      "index.html",
    ]);
    expect(inventory.assets.every((asset) => asset.sha256.startsWith("sha256:"))).toBe(true);
    expect(inventory.inventoryHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("rejects a multi-entry manifest because the Web shell contract is a single-page app", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<script type="module" crossorigin src="/assets/admin-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        '<link rel="stylesheet" crossorigin href="/assets/admin-def456.css">' +
        "</head><body><div id=\"root\"></div></body></html>",
    });
    await writeFile(join(root, "assets/admin-abc123.js"), "console.log('admin');", "utf8");
    await writeFile(join(root, "assets/admin-def456.css"), "body{color:#000}", "utf8");
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({
        "src/main.tsx": {
          file: "assets/index-abc123.js",
          css: ["assets/index-def456.css"],
          isEntry: true,
        },
        "src/admin.tsx": {
          file: "assets/admin-abc123.js",
          css: ["assets/admin-def456.css"],
          isEntry: true,
        },
      }),
      "utf8",
    );

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/恰好一个 entry/);
  });

  it("is deterministic for identical content", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);

    const first = await captureWebAssetInventory(root);
    const second = await captureWebAssetInventory(root);

    expect(first.inventoryHash).toBe(second.inventoryHash);
    expect(first).toEqual(second);
  });

  it("changes the hash when a referenced asset's content changes", async () => {
    const rootA = await freshWebDistRoot();
    await writeValidBuild(rootA, { jsContents: "console.log('version-a');" });
    const inventoryA = await captureWebAssetInventory(rootA);

    const rootB = await freshWebDistRoot();
    await writeValidBuild(rootB, { jsContents: "console.log('version-b');" });
    const inventoryB = await captureWebAssetInventory(rootB);

    expect(inventoryA.inventoryHash).not.toBe(inventoryB.inventoryHash);
  });

  it("rejects a build missing index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await rm(join(root, "index.html"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(WebAssetInventoryError);
  });

  it("rejects a build missing the manifest", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await rm(join(root, ".vite/manifest.json"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(WebAssetInventoryError);
  });

  it("rejects a build missing a manifest-referenced asset", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await rm(join(root, "assets/index-def456.css"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(WebAssetInventoryError);
  });

  it("rejects an index.html reference whose manifest asset is missing from disk", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/missing-abc123.js"></script></body></html>',
    });
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({ "src/main.tsx": { file: "assets/missing-abc123.js", isEntry: true } }),
      "utf8",
    );
    await rm(join(root, "assets/index-abc123.js"));
    await rm(join(root, "assets/index-def456.css"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/index\.html.*不存在/);
  });

  it("rejects an index.html entry reference outside the manifest", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/not-in-manifest-abc123.js"></script>' +
        '<link rel="stylesheet" href="/assets/index-def456.css"></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/manifest 外/);
  });

  it("rejects a remote script in index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="https://example.test/entry.js"></script>' +
        '<link rel="stylesheet" href="/assets/index-def456.css"></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/远程|根相对/);
  });

  it("rejects a script missing src even when a nonce keeps its attribute count unchanged", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin nonce="unexpected"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css"></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(WebAssetInventoryError);
  });

  it("rejects a stylesheet missing href even when a media attribute keeps its count unchanged", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin media="screen"></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(WebAssetInventoryError);
  });

  it("rejects a remote modulepreload link in index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head>' +
        '<link rel="modulepreload" href="https://example.test/chunk.js">' +
        '</head><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/资源属性|modulepreload|stylesheet/);
  });

  it("rejects a script exposed by malformed comment recovery", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head><!--><script type="module" crossorigin src="https://evil.test/entry.js"></script>-->' +
        '</head><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|script|根相对/);
  });

  it("rejects an img element recovered from malformed tag syntax", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><img/src="https://evil.test/pixel.png"><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|img|资源/);
  });

  it("rejects a modulepreload whose quoted attribute contains a greater-than sign", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head>' +
        '<link title=">" rel="modulepreload" href="https://evil.test/chunk.js">' +
        '</head><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/资源属性|modulepreload/);
  });

  it("rejects an index.html start tag with an unclosed quote", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        '<meta name="unterminated></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|未闭合.*引号/);
  });

  it("rejects an index.html start tag without its closing greater-than sign", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        '<meta name="unterminated"',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|未闭合.*标签/);
  });

  it("rejects browser-recovery event-handler syntax after a div tag name", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div/onmouseover="alert(1)" id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|非法|事件处理器/);
  });

  it("rejects browser-recovery http-equiv syntax after a meta tag name", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head><meta/http-equiv="refresh" content="0;url=https://evil.test">' +
        '</head><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/HTML5|非法|http-equiv/);
  });

  it("accepts a standard self-closing static metadata tag", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><head><meta name="description" content="static metadata" />' +
        '</head><body><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).resolves.toMatchObject({ assets: expect.any(Array) });
  });

  it("rejects an object data reference in index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><object data="/assets/index-abc123.js"></object><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/object|资源属性/);
  });

  it("rejects a protocol-relative embed source in index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><embed src="//example.test/plugin"></embed><div id="root"></div>' +
        '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
        '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
        "</body></html>",
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/embed|资源属性/);
  });

  it("rejects a manifest entry that index.html does not reference", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, {
      indexHtml:
        '<!doctype html><html><body><div id="root"></div>' +
        '<link rel="stylesheet" href="/assets/index-def456.css"></body></html>',
    });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/未引用 entry/);
  });

  it("rejects a stale asset file not referenced by the manifest", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root, { extraAssetFile: { name: "leftover-abc.js", contents: "stale" } });

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/stale/);
  });

  it("rejects an asset with an unsupported extension, including a lingering source map", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await mkdir(join(root, ".vite"), { recursive: true });
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({
        "src/main.tsx": { file: "assets/index-abc123.js", css: ["assets/index-def456.css"], isEntry: true },
        "src/main.tsx.map": { file: "assets/index-abc123.js.map" },
      }),
      "utf8",
    );
    await writeFile(join(root, "assets/index-abc123.js.map"), "{}", "utf8");

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/扩展名/);
  });

  it("rejects a manifest asset path that attempts to traverse outside the dist root", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await mkdir(join(root, ".vite"), { recursive: true });
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({ "src/main.tsx": { file: "../outside.js" } }),
      "utf8",
    );

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/非法相对路径/);
  });

  it("rejects a manifest asset path containing Windows-style backslashes", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({ "src/main.tsx": { file: "..\\outside.js", isEntry: true } }),
      "utf8",
    );

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/非法相对路径/);
  });

  it("rejects a manifest asset path that conflicts with the dist/data or dist/skills partitions", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    await mkdir(join(root, ".vite"), { recursive: true });
    await writeFile(
      join(root, ".vite/manifest.json"),
      JSON.stringify({ "src/main.tsx": { file: "data/index.js" } }),
      "utf8",
    );
    await mkdir(join(root, "data"), { recursive: true });
    await writeFile(join(root, "data/index.js"), "console.log(1);", "utf8");

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/发布分区冲突/);
  });

  it("rejects a symlinked index.html", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    const realIndex = join(root, "real-index.html");
    await writeFile(realIndex, "<html></html>", "utf8");
    await rm(join(root, "index.html"));
    await symlink(realIndex, join(root, "index.html"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/symbolic link/);
  });

  it("rejects a manifest whose .vite ancestor directory is a symlink", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    const externalViteDir = join(tempRoot, "external-vite");
    await rename(join(root, ".vite"), externalViteDir);
    await symlink(externalViteDir, join(root, ".vite"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/symbolic link/);
  });

  it("rejects assets whose ancestor directory is a symlink", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    const externalAssetsDir = join(tempRoot, "external-assets");
    await rename(join(root, "assets"), externalAssetsDir);
    await symlink(externalAssetsDir, join(root, "assets"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/symbolic link/);
  });

  it("rejects a symlinked asset file", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    const realJs = join(root, "real.js");
    await writeFile(realJs, "console.log('real');", "utf8");
    await rm(join(root, "assets/index-abc123.js"));
    await symlink(realJs, join(root, "assets/index-abc123.js"));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/symbolic link/);
  });

  it("rejects non-UTF-8 asset content", async () => {
    const root = await freshWebDistRoot();
    await writeValidBuild(root);
    // 0xFF 0xFE 不是合法 UTF-8 序列。
    await writeFile(join(root, "assets/index-abc123.js"), Buffer.from([0xff, 0xfe, 0x00, 0x01]));

    await expect(captureWebAssetInventory(root)).rejects.toThrow(/UTF-8/);
  });
});

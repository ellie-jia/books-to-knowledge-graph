import type { CollectionSkillManifest } from "@bkg/schema/src/collection-skill-manifest.js";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { Overlay } from "../components/Overlay.js";
import { PageStatus } from "../components/PageStatus.js";
import { isAbortError } from "../data/fetch-json.js";
import { loadSkillFile, loadSkillManifest } from "../data/skill-path.js";
import { SkillDocument } from "../skill/SkillDocument.js";
import { SkillFileTree } from "../skill/SkillFileTree.js";
import { buildSkillTree } from "../skill/skill-tree.js";

export type SkillBrowserLoaderData = {
  readonly routeKey: string;
  readonly manifest: CollectionSkillManifest;
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<SkillBrowserLoaderData> {
  const routeKey = params.routeKey!;
  const manifest = await loadSkillManifest(routeKey, request.signal);
  return { routeKey, manifest };
}

type FileContentState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly content: string }
  | { readonly status: "error" };

/**
 * 只读 Skill 浏览页（规格 §6.9）。文件树只由已校验的 manifest.files 生成，当前文件内容
 * 按需读取，从不复制进 UI 数据。桌面文件树与正文双栏；移动把文件树折进单一可关闭
 * overlay，选中文件后自动关闭，与正文共享同一层覆盖优先级。
 */
export function SkillBrowserPage() {
  const { t } = useTranslation();
  const { routeKey, manifest } = useLoaderData() as SkillBrowserLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const [treeOpen, setTreeOpen] = useState(false);
  const [fragment, setFragment] = useState<string | null>(null);
  const [contentState, setContentState] = useState<FileContentState>({ status: "loading" });

  const tree = useMemo(() => buildSkillTree(manifest.files), [manifest]);

  const requestedFile = searchParams.get("file");
  const isKnownFile = requestedFile !== null && manifest.files.some((file) => file.path === requestedFile);
  const isInvalidFile = requestedFile !== null && !isKnownFile;
  const currentPath = isKnownFile ? requestedFile : manifest.entryFile;
  const currentFile = manifest.files.find((file) => file.path === currentPath)!;

  // 无效/缺失的 ?file= 一律 replace 规范化为 entryFile——不产生可回退的历史记录，也不渲染
  // 部分损坏的正文（规格「invalid/missing replace 为 entryFile」）。
  useEffect(() => {
    if (!isInvalidFile) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("file");
        return next;
      },
      { replace: true },
    );
  }, [isInvalidFile, setSearchParams]);

  useEffect(() => {
    const controller = new AbortController();
    setContentState({ status: "loading" });
    loadSkillFile(routeKey, currentPath, manifest.files, controller.signal)
      .then((content) => setContentState({ status: "loaded", content }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setContentState({ status: "error" });
      });
    return () => controller.abort();
  }, [routeKey, currentPath, manifest.files]);

  function handleSelectFile(path: string, nextFragment: string | null = null): void {
    setFragment(nextFragment);
    setTreeOpen(false);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("file", path);
      return next;
    });
  }

  return (
    <div data-testid="page-skill">
      <h1>{t("common:skill.heading", { name: manifest.name })}</h1>

      <button type="button" className="skill-tree-toggle" onClick={() => setTreeOpen(true)}>
        {t("common:skill.toggleFileTree")}
      </button>

      <Overlay
        placement="side"
        open={treeOpen}
        labelledBy="skill-tree-heading"
        onClose={() => setTreeOpen(false)}
      >
        <h2 id="skill-tree-heading">{t("common:skill.fileTreeLabel")}</h2>
        <SkillFileTree tree={tree} currentPath={currentPath} onSelectFile={(path) => handleSelectFile(path)} />
      </Overlay>

      <div className="skill-browser-layout">
        <div className="skill-tree-desktop">
          <SkillFileTree tree={tree} currentPath={currentPath} onSelectFile={(path) => handleSelectFile(path)} />
        </div>

        <div className="skill-browser-content">
          {contentState.status === "loading" ? <p role="status">{t("common:loading")}</p> : null}
          {contentState.status === "error" ? (
            <div data-testid="skill-file-error">
              <PageStatus
                variant="error"
                title={t("common:routeError.loadFailedTitle")}
                description={t("common:routeError.loadFailedDescription")}
              />
            </div>
          ) : null}
          {contentState.status === "loaded" ? (
            <SkillDocument
              path={currentFile.path}
              mediaType={currentFile.mediaType}
              content={contentState.content}
              files={manifest.files}
              fragment={fragment}
              onNavigate={handleSelectFile}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

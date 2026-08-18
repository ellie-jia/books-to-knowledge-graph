import type { CollectionSkillManifest } from "@bkg/schema/src/collection-skill-manifest.js";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { Overlay } from "../components/Overlay.js";
import { PageStatus } from "../components/PageStatus.js";
import { DIST_SKILLS_BASE } from "../data-paths.js";
import { isAbortError } from "../data/fetch-json.js";
import { loadSkillFile, loadSkillManifest } from "../data/skill-path.js";
import { SkillDocument } from "../skill/SkillDocument.js";
import { SkillFileTree, type SkillTreeExpandRequest } from "../skill/SkillFileTree.js";
import { buildSkillDeliveryModel } from "../skill/skill-delivery-model.js";
import { parseSkillFrontmatter } from "../skill/skill-frontmatter.js";
import { buildSkillTree } from "../skill/skill-tree.js";

export type SkillBrowserLoaderData = {
  readonly routeKey: string;
  readonly manifest: CollectionSkillManifest;
  readonly entryContent: string;
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<SkillBrowserLoaderData> {
  const routeKey = params.routeKey!;
  const manifest = await loadSkillManifest(routeKey, request.signal);
  const entryContent = await loadSkillFile(routeKey, manifest.entryFile, manifest.files, request.signal);
  return { routeKey, manifest, entryContent };
}

type FileContentState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly content: string }
  | { readonly status: "error" };

type CopyState = "idle" | "copied" | "failed";

/**
 * 只读 Skill 浏览页（规格 §6.9）。文件树只由已校验的 manifest.files 生成，当前文件内容
 * 按需读取，从不复制进 UI 数据。桌面文件树与正文双栏；移动把文件树折进单一可关闭
 * overlay，选中文件后自动关闭，与正文共享同一层覆盖优先级。
 */
export function SkillBrowserPage() {
  const { t } = useTranslation();
  const { routeKey, manifest, entryContent } = useLoaderData() as SkillBrowserLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFile = searchParams.get("file");
  const [treeOpen, setTreeOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(requestedFile !== null);
  const [treeExpandRequest, setTreeExpandRequest] = useState<SkillTreeExpandRequest | null>(null);
  const [fragment, setFragment] = useState<string | null>(null);
  const [contentState, setContentState] = useState<FileContentState>({ status: "loading" });

  const tree = useMemo(() => buildSkillTree(manifest.files), [manifest]);

  const isKnownFile = requestedFile !== null && manifest.files.some((file) => file.path === requestedFile);
  const isInvalidFile = requestedFile !== null && !isKnownFile;
  const currentPath = isKnownFile ? requestedFile : manifest.entryFile;
  const currentFile = manifest.files.find((file) => file.path === currentPath)!;
  const { frontmatter } = parseSkillFrontmatter(entryContent);
  const delivery = useMemo(
    () => buildSkillDeliveryModel(manifest, (skillKey) => t("common:skill.invocationValue", { skillKey })),
    [manifest, t],
  );
  const entryDownloadUrl = `${DIST_SKILLS_BASE}/${encodeURIComponent(routeKey)}/${encodeURIComponent(manifest.entryFile)}`;
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    setCopyState("idle");
  }, [delivery.invocationValue]);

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
    if (currentPath === manifest.entryFile) {
      setContentState({ status: "loaded", content: entryContent });
      return () => controller.abort();
    }
    setContentState({ status: "loading" });
    loadSkillFile(routeKey, currentPath, manifest.files, controller.signal)
      .then((content) => setContentState({ status: "loaded", content }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setContentState({ status: "error" });
      });
    return () => controller.abort();
  }, [routeKey, currentPath, manifest.entryFile, manifest.files, entryContent]);

  function handleSelectFile(path: string, nextFragment: string | null = null): void {
    setFragment(nextFragment);
    setSourceOpen(true);
    setTreeOpen(false);
    if (path.startsWith("modules/")) {
      setTreeExpandRequest((previous) => ({ path: "modules", requestId: (previous?.requestId ?? 0) + 1 }));
    }
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("file", path);
      return next;
    });
  }

  async function copyInvocation(): Promise<void> {
    try {
      await navigator.clipboard.writeText(delivery.invocationValue);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="skill-delivery-page" data-testid="page-skill">
      <section className="skill-delivery-header" aria-labelledby="skill-delivery-title">
        <p className="skill-delivery-eyebrow">{t("common:skill.eyebrow")}</p>
        <div className="skill-delivery-heading-row">
          <div>
            <h1 id="skill-delivery-title">{manifest.name}</h1>
            <p className="skill-delivery-lede">
              {frontmatter.description ?? t("common:skill.descriptionUnavailable")}
            </p>
          </div>
          <span className="skill-delivery-file-count">{t("common:skill.fileCount", { count: delivery.fileCount })}</span>
        </div>
        <p className="skill-delivery-facts facts">
          <span><b>{t("common:skill.modeLabel")}</b> {t(`common:skill.modes.${delivery.mode}`)}</span>
          <span><b>{t("common:skill.sourceBooks")}</b> {t("common:skill.sourceBookCount", { count: delivery.sourceBookCount })}</span>
          <span><b>{t("common:skill.filesLabel")}</b> {t("common:skill.fileCount", { count: delivery.fileCount })}</span>
          <span><b>{t("common:skill.modulesLabel")}</b> {t("common:skill.moduleCount", { count: delivery.moduleCount })}</span>
        </p>
      </section>

      <section className="skill-usage" aria-labelledby="skill-usage-heading">
        <div>
          <h2 id="skill-usage-heading">{t("common:skill.usageHeading")}</h2>
          <p>{t("common:skill.usageDescription")}</p>
          <code className="skill-invocation prompt">{delivery.invocationValue}</code>
          <p className="skill-copy-status copy-status" aria-live="polite">
            {copyState === "copied" ? t("common:skill.copySuccess") : null}
            {copyState === "failed" ? t("common:skill.copyFailure") : null}
          </p>
        </div>
        <div className="skill-usage-actions">
          <button className="copy-button skill-copy-button skill-action-primary" type="button" onClick={() => void copyInvocation()}>
            {t("common:skill.copyInvocation")}
          </button>
          <a className="skill-action-secondary" href={entryDownloadUrl} download={`${delivery.skillKey}.SKILL.md`}>
            {t("common:skill.download")}
          </a>
        </div>
      </section>

      <section className="skill-capabilities" aria-labelledby="skill-capabilities-heading">
        <div className="skill-section-heading">
          <div>
            <p className="skill-delivery-eyebrow">{t("common:skill.capabilitiesEyebrow")}</p>
            <h2 id="skill-capabilities-heading">{t("common:skill.capabilitiesHeading")}</h2>
          </div>
          <span>{t("common:skill.capabilityCount", { count: delivery.capabilities.length })}</span>
        </div>
        <p className="skill-section-lede">{t("common:skill.capabilitiesDescription")}</p>
        <ul className="skill-capability-list caps">
          {delivery.capabilities.map((capability) => (
            <li className={`skill-capability skill-capability-row cap ${capability.enabled ? "on" : "off"}`} key={capability.key}>
              <i aria-hidden="true">{capability.enabled ? "✓" : "—"}</i>
              <span>{t(`common:skill.capabilities.${capability.key}.label`)}</span>
              <span>{t(`common:skill.capabilities.${capability.key}.${capability.enabled ? "enabled" : "unavailable"}`)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="skill-modules mods" aria-labelledby="skill-modules-heading">
        <div className="skill-section-heading skill-section-title sechead">
          <div>
            <p className="skill-delivery-eyebrow">{t("common:skill.modulesEyebrow")}</p>
            <h2 id="skill-modules-heading">{t("common:skill.modulesHeading")}</h2>
          </div>
          <span>{t("common:skill.moduleCount", { count: delivery.moduleCount })}</span>
        </div>
        <p className="skill-section-lede seclede">{t("common:skill.modulesDescription")}</p>
        <ul className="skill-modules-list">
          {delivery.modules.map((module) => {
            const categoryKey = module.category === "cross_book" ? "crossBook" : module.category;
            return (
              <li className="skill-module skill-module-row mod" key={module.moduleKey}>
                <div className="skill-module-main modmain">
                  <span className="skill-module-title modt">{module.title}</span>
                  <span className="skill-module-conclusion modc">{module.conclusion}</span>
                </div>
                <div className="skill-module-actions">
                  <span className="skill-module-category modcat">{t(`common:skill.moduleCategories.${categoryKey}`)}</span>
                  {module.webPath !== null ? (
                    <Link className="skill-module-web-link" to={module.webPath}>
                      {t("common:skill.openModuleView")}
                    </Link>
                  ) : (
                    <span className="skill-module-no-web">{t("common:skill.moduleFileOnly")}</span>
                  )}
                  <button type="button" className="skill-module-file-action" onClick={() => handleSelectFile(`modules/${module.moduleKey}.md`)}>
                    {t("common:skill.openModuleFile")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="skill-technical">
        <details
          className="skill-source-files technical-details"
          open={sourceOpen}
          onToggle={(event) => setSourceOpen(event.currentTarget.open)}
        >
          <summary>
            <span>
              <strong>{t("common:skill.technicalFiles")}</strong>
              <small>{t("common:skill.technicalFilesHint")}</small>
            </span>
            <span className="skill-source-file-count">{delivery.fileCount}</span>
          </summary>

          <div className="skill-technical-body">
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
            <SkillFileTree
              tree={tree}
              currentPath={currentPath}
              onSelectFile={(path) => handleSelectFile(path)}
              expandRequest={treeExpandRequest}
            />
          </Overlay>

            <div className="skill-browser-layout">
              <div className="skill-tree-desktop">
                <SkillFileTree
                  tree={tree}
                  currentPath={currentPath}
                  onSelectFile={(path) => handleSelectFile(path)}
                  expandRequest={treeExpandRequest}
                />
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
        </details>
      </section>
    </div>
  );
}

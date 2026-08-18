# Collection discovery and delivery surfaces — acceptance record

Date: 2026-08-14
Target: `design/explore-ui-samples`
Normative sources: the actual HTML/CSS in `docs/design/explore-samples/o-collection-list-codex.html`, `n-skill-codex.html`, `m-sources-codex.html`, and `docs/design/design-system.css`. No screenshot was used to infer production styling.

## Browser journeys

The default-server journey uses `registerE2RuntimeFixtures(page)` and covers 1440, 900, 768, 375, 390, and 320 CSS px. It also exercises reduced motion, forced colors, URL-backed mode/book/chapter/source selection, no `/local-sources` request in evidence mode, 44px targets, overflow, and the Skill technical file overlay.

The published journey is no-mock: it reads `/data/index.json`, the published Skill manifest/files, portable Sources data, and the real local-source route. The published configuration prepares the Web artifact and publishes all authority routes before starting the static server.

## Visual convergence map

| Prototype role | Production selector | Desktop computed values | Mobile computed values | Result |
| --- | --- | --- | --- | --- |
| directory display heading | `.collection-list-header h1` | serif stack; `40px`, `52px` line-height | serif stack; `28px`, `36.4px` line-height | PASS |
| directory eyebrow | `.collection-list-eyebrow` | mono stack; `11.5px`; `rgb(98, 105, 99)` | same | PASS |
| directory lede | `.collection-list-lede` | serif stack; `17px`, `31.45px` | same | PASS |
| directory row title/description/facts | `.collection-directory-title`, `.collection-directory-description`, `.collection-directory-facts` | `17px` / `13px` / `11.5px`; description `rgb(98, 105, 99)` | same sizes; facts move below description | PASS |
| Skill display heading/lede | `.skill-delivery-header h1`, `.skill-delivery-lede` | serif stack; `40px`; lede `16px`, `29.6px` | serif stack; `28px`; lede `16px`, `29.6px` | PASS |
| Skill invocation | `.skill-invocation` | mono stack; sole bordered usage panel | same; one-column action split | PASS — the route-owned responsive override was verified at 375px, 390px, and 320px; invocation text wraps normally and the action group follows it |
| Skill section/module/category | `.skill-section-title`, `.skill-module-title`, `.skill-module-category` | `24px` / `16px` / `11.5px` | same | PASS |
| Sources heading/lede | `.source-browser-header h1`, `.source-browser-lede` | serif stack; `40px`; lede `16px`, `29.6px` | serif stack; `28px`; lede `16px`, `29.6px` | PASS |
| Sources joined mode switch | `.source-mode-switch`, `.source-mode-switch b` | two equal rendered columns; title `17px` | two equal rendered columns; title `17px` | PASS |
| Sources evidence quote/location | `.source-evidence-quote`, `.source-evidence-location` | sans/mono stacks; `13px` / `11.5px`; quote `rgb(98, 105, 99)` | same | PASS |
| Sources desktop workspace | `.source-workspace`, `.source-chapter-rail` | rendered `320px + flexible`, sticky rail | rail replaced below 62rem | PASS |
| Sources mobile context | `.source-mobile-context` | hidden above mobile | sole chapter mechanism at 768px and below | PASS — real Chromium verifies the context control is visible at exactly 768px, 375px, and 390px while the native select is hidden |

The family values above are the production CSS stacks (`Songti SC`, `-apple-system`/`PingFang SC`, and `SF Mono` with their declared fallbacks); Chromium resolves the first installed face in the stack. Colors are the actual computed RGB values of the production tokens. The shared geometry values are `max-width: 1280px` for the route host, `max-width: 704px` for directory controls, `320px` for the desktop source rail, and `672px` for the source reader.

## Geometry and order

- Collection directory controls resolve to one column below the mobile breakpoint and remain within the 44rem control measure; the ruled list uses the full route measure.
- Skill desktop and Sources desktop roots align with their shared workspace content host within 1 CSS px; the directory root aligns with the padded `#main-content` content box.
- Sources at 900px exposes the native chapter select and hides the sticky rail. At exactly 768px and 390px the existing mobile context control precedes the workspace, while the native select remains hidden.
- Evidence mode renders coverage before the chapter workspace and does not request `/local-sources`; reader mode loads the selected local chapter and highlights the source anchors.
- No document-level horizontal overflow was observed in the passing journeys at 1440, 900, 768, 375, 390, or 320 CSS px.

## Screenshots

Eight macOS Chromium baselines under `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/` pass unchanged after the responsive behavior fix. The Skill mobile baseline reflects the route-owned one-column override, and all 8 visual assertions pass.

## Text zoom

Manual 200% browser text-zoom verification was not performed in this headless run. It remains a required manual check for `/collections`, Skill, Sources reader, and Sources evidence, including no horizontal document overflow, complete control labels, and reachable content.

## Environment note

The sandbox rejected both `::1:5173` and `127.0.0.1:5173` with `listen EPERM`; the focused Playwright runs therefore required explicit escalated local-server permission. The Playwright config now binds Vite explicitly to `127.0.0.1` so future runs do not depend on IPv6 localhost resolution.

The published no-mock run was also attempted on `PORT=4174` after the existing server on 4173 was left untouched. Publication stopped before Playwright started because the repository's `advantage` source authority inventory has no Book Package file matching `sourceSha256=sha256:90adb2c987d3e044486e99d0a3884aea26590c7f8c2f5947e9a38e34640d778f`; `prepare:e2e:published` therefore exited 1 while publishing `negotiation-strategy--a13f2c` and `regenerative-growing--477e79`.

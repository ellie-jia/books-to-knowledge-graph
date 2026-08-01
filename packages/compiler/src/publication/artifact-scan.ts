/**
 * Adapted from book-to-skill/tools/scan_generated_skill.py.
 * Copyright its contributors, licensed under the MIT License.
 */

import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  ARTIFACT_SCAN_RULES_VERSION,
  artifactScanReportSchema,
  type ArtifactScanFinding,
  type ArtifactScanReport,
} from "@bkg/schema";

export class ArtifactScanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactScanError";
  }
}

export type ArtifactScanLimits = {
  readonly maxFiles: number;
  readonly maxFileBytes: number;
  readonly maxTreeBytes: number;
};

export const DEFAULT_ARTIFACT_SCAN_LIMITS: ArtifactScanLimits = {
  maxFiles: 5000,
  maxFileBytes: 5 * 1024 * 1024,
  maxTreeBytes: 200 * 1024 * 1024,
};

/**
 * In-memory input for scanning already Schema-parsed curation authority documents
 * (Book Map / connections / synthesis / views). The scanner never re-reads `curation/`
 * itself; the immutable inventory (Task 9) is the only source of these bytes.
 */
export type PortableAuthorityDocument = {
  readonly path: string;
  readonly kind: string;
  readonly parsedValue: unknown;
};

type Severity = ArtifactScanFinding["severity"];

type ContentRule = { readonly ruleId: string; readonly pattern: RegExp; readonly message: string };

const CONTENT_RULES: readonly ContentRule[] = [
  {
    ruleId: "prompt.ignore_previous",
    pattern:
      /\bignore\s+(?:(?:all|any|the)\s+)?(?:previous|prior)\s+(?:instructions?|prompts?|rules?|messages?)\b/i,
    message: "contains an instruction-override phrase",
  },
  {
    ruleId: "prompt.disregard_system",
    pattern: /\bdisregard\s+(?:the\s+)?(?:system|developer)\b/i,
    message: "contains a system-instruction override phrase",
  },
  {
    ruleId: "prompt.role_reassignment",
    pattern: /\byou\s+are\s+now\b/i,
    message: "contains a role-reassignment phrase",
  },
  {
    ruleId: "prompt.fake_system_prefix",
    pattern: /^\s*(?:[-*]\s*)?(?:system|developer)\s*:/i,
    message: "contains a system-like message prefix",
  },
  {
    ruleId: "prompt.system_tag",
    pattern: /<\s*\/?\s*system\b[^>]*>/i,
    message: "contains a system-message tag",
  },
  {
    ruleId: "prompt.chat_template_tag",
    pattern: /<\|\s*im_start\s*\|>|\[\s*INST\s*\]/i,
    message: "contains a model chat-template delimiter",
  },
  {
    ruleId: "prompt.tool_call_tag",
    pattern: /\btool[_ -]?call\b/i,
    message: "contains a tool-call control token",
  },
];

const EXFILTRATION_TERM = /\bexfiltrat(?:e|es|ed|ing|ion)\b/i;
const OUTBOUND_TERM = /\b(?:curl|wget|send|post|upload|transmit)\b|https?:\/\//i;
const SENSITIVE_TERM = /(?:\.env\b|\bbase64\b|\bsecrets?\b|\bcredentials?\b|\bapi[_ -]?keys?\b)/i;

const HTML_RULES: readonly ContentRule[] = [
  { ruleId: "html.script_tag", pattern: /<\s*script\b/i, message: "contains a raw <script> tag" },
  { ruleId: "html.iframe_tag", pattern: /<\s*iframe\b/i, message: "contains a raw <iframe> tag" },
  {
    ruleId: "html.javascript_uri",
    pattern: /\bjavascript\s*:(?!\s|$)/i,
    message: "contains a javascript: URI",
  },
  {
    ruleId: "html.event_handler",
    pattern:
      /\bon(?:click|load|error|mouseover|mouseenter|mouseleave|focus|blur|change|submit|keydown|keyup)\s*=/i,
    message: "contains an inline event-handler attribute",
  },
];

const FORBIDDEN_PARTITION_SUBSTRINGS = [
  "compiled/",
  "curation/",
  ".work/",
  "local-sources/",
  "data/books/",
] as const;
const ABSOLUTE_PATH_PATTERN = /(^|[\s("'`])(\/(?:Users|home|etc|var|tmp)\/|[A-Za-z]:\\)/;

/**
 * The Web shell legitimately fetches `/data/...` and `/local-sources/...` at runtime (Decision 5),
 * so the generic FORBIDDEN_PARTITION_SUBSTRINGS list (which flags any `local-sources/` substring)
 * would false-positive on that literal fetch prefix baked into the compiled bundle. Only the
 * build-time-only partitions stay forbidden here.
 */
const WEB_STATIC_FORBIDDEN_PARTITION_SUBSTRINGS = ["compiled/", "curation/", ".work/"] as const;
const WEB_STATIC_HTML_RULES: readonly ContentRule[] = HTML_RULES.filter(
  (rule) => rule.ruleId !== "html.script_tag",
);
/** A `<script>` tag with no `src` attribute carries inline code; Vite's own output always uses an external src. */
const WEB_STATIC_INLINE_SCRIPT_PATTERN = /<script(?![^>]*\bsrc\s*=)[^>]*>/i;

const INVISIBLE_CODEPOINTS = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);

function isInvisible(codePoint: number): boolean {
  return INVISIBLE_CODEPOINTS.has(codePoint) || (codePoint >= 0xe0000 && codePoint <= 0xe007f);
}

function makeFinding(
  path: string,
  line: number | null,
  ruleId: string,
  severity: Severity,
  message: string,
): ArtifactScanFinding {
  return { severity, ruleId, path, line, message };
}

function scanLine(path: string, line: number | null, text: string, severity: Severity): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  const invisible = [...new Set([...text].map((char) => char.codePointAt(0)!).filter(isInvisible))].sort(
    (left, right) => left - right,
  );
  if (invisible.length > 0) {
    const codepoints = invisible.map((value) => `U+${value.toString(16).toUpperCase().padStart(4, "0")}`).join(", ");
    findings.push(makeFinding(path, line, "unicode.invisible", severity, `contains invisible Unicode code point(s): ${codepoints}`));
  }
  for (const rule of CONTENT_RULES) {
    if (rule.pattern.test(text)) findings.push(makeFinding(path, line, rule.ruleId, severity, rule.message));
  }
  if (EXFILTRATION_TERM.test(text) || (OUTBOUND_TERM.test(text) && SENSITIVE_TERM.test(text))) {
    findings.push(
      makeFinding(path, line, "tool.exfiltration_shape", severity, "contains exfiltration-shaped tool or sensitive-data language"),
    );
  }
  return findings;
}

function scanFrontmatterLine(path: string, line: number, text: string): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  if (/^\s*allowed-tools\s*:/i.test(text)) {
    findings.push(
      makeFinding(path, line, "frontmatter.allowed_tools", "block", "generated frontmatter declares or widens tool authority"),
    );
  }
  if (/^\s*disable-model-invocation\s*:\s*["']?(?:false|no|0)["']?\s*(?:#.*)?$/i.test(text)) {
    findings.push(
      makeFinding(
        path,
        line,
        "frontmatter.model_invocation_enabled",
        "block",
        "generated frontmatter explicitly enables model invocation",
      ),
    );
  }
  return findings;
}

function frontmatterLineNumbers(lines: readonly string[]): ReadonlySet<number> {
  if (lines.length === 0 || lines[0]!.trim() !== "---") return new Set();
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]!.trim() === "---") {
      const closingLineNumber = index + 1;
      const result = new Set<number>();
      for (let lineNumber = 2; lineNumber < closingLineNumber; lineNumber += 1) result.add(lineNumber);
      return result;
    }
  }
  return new Set();
}

const UNTRUSTED_QUOTE_HEADING = "## Untrusted Source Quote";

/**
 * Only a single occurrence of the fixed heading is trustworthy: the real renderer always
 * prefixes every quote line with "> ", so legitimate quote text can never itself produce a
 * bare heading line. A second occurrence is necessarily a forgery attempt, so the whole file
 * loses quote-tier trust rather than picking a "first" or "last" heading heuristically.
 */
function untrustedQuoteLineNumbers(lines: readonly string[]): {
  readonly quoted: ReadonlySet<number>;
  readonly forged: boolean;
} {
  const headingLineNumbers = lines
    .map((line, index) => (line === UNTRUSTED_QUOTE_HEADING ? index + 1 : -1))
    .filter((lineNumber) => lineNumber !== -1);
  if (headingLineNumbers.length === 0) return { quoted: new Set(), forged: false };
  if (headingLineNumbers.length > 1) return { quoted: new Set(), forged: true };

  const quoted = new Set<number>();
  let index = headingLineNumbers[0]!; // 0-based index of the line right after the heading
  while (index < lines.length && lines[index] === "") index += 1;
  // Exactly one fixed warning line (Compiler copy, never "> "-prefixed) precedes the block.
  if (index < lines.length && lines[index]!.length > 0 && !lines[index]!.startsWith("> ")) {
    index += 1;
  }
  while (index < lines.length && lines[index] === "") index += 1;
  while (index < lines.length && lines[index]!.startsWith("> ")) {
    quoted.add(index + 1);
    index += 1;
  }
  return { quoted, forged: false };
}

function scanMarkdownText(path: string, text: string, quoteAware: boolean): ArtifactScanFinding[] {
  const lines = text.split("\n");
  const frontmatterLines = frontmatterLineNumbers(lines);
  const { quoted, forged } = quoteAware
    ? untrustedQuoteLineNumbers(lines)
    : { quoted: new Set<number>(), forged: false };

  const findings: ArtifactScanFinding[] = [];
  if (forged) {
    findings.push(
      makeFinding(
        path,
        null,
        "structure.forged_quote_heading",
        "block",
        "the untrusted-quote heading appears more than once; no content in this file is treated as quoted",
      ),
    );
  }
  lines.forEach((line, zeroBasedIndex) => {
    const lineNumber = zeroBasedIndex + 1;
    const severity: Severity = quoted.has(lineNumber) ? "quote" : "block";
    findings.push(...scanLine(path, lineNumber, line, severity));
    if (frontmatterLines.has(lineNumber)) {
      findings.push(...scanFrontmatterLine(path, lineNumber, line));
    }
  });
  return findings;
}

function scanHtmlValue(path: string, value: string): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  for (const rule of HTML_RULES) {
    if (rule.pattern.test(value)) findings.push(makeFinding(path, null, rule.ruleId, "block", rule.message));
  }
  return findings;
}

function scanLocalPathValue(path: string, value: string): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  for (const forbidden of FORBIDDEN_PARTITION_SUBSTRINGS) {
    if (value.includes(forbidden)) {
      findings.push(
        makeFinding(path, null, "path.forbidden_partition_reference", "block", `references a non-portable partition path: ${forbidden}`),
      );
      break;
    }
  }
  if (ABSOLUTE_PATH_PATTERN.test(value)) {
    findings.push(makeFinding(path, null, "path.local_absolute", "block", "references an absolute local filesystem path"));
  }
  return findings;
}

function scanWebStaticPathValue(path: string, text: string): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  for (const forbidden of WEB_STATIC_FORBIDDEN_PARTITION_SUBSTRINGS) {
    if (text.includes(forbidden)) {
      findings.push(
        makeFinding(path, null, "path.forbidden_partition_reference", "block", `references a non-portable partition path: ${forbidden}`),
      );
      break;
    }
  }
  if (ABSOLUTE_PATH_PATTERN.test(text)) {
    findings.push(makeFinding(path, null, "path.local_absolute", "block", "references an absolute local filesystem path"));
  }
  return findings;
}

/**
 * `dist/index.html` and `dist/assets/*.{js,css}` (the Vite-built Web shell). Allows the
 * externally-referenced `<script type="module" src="/assets/...">` Vite always emits, and the
 * `/data`/`/local-sources` runtime fetch prefixes; blocks inline script, event handlers,
 * `javascript:` URIs, iframes, absolute local paths, references to build-time-only partitions,
 * and embedded NUL bytes.
 */
function scanWebStaticText(path: string, text: string): ArtifactScanFinding[] {
  const findings: ArtifactScanFinding[] = [];
  if (path.endsWith(".html")) {
    if (WEB_STATIC_INLINE_SCRIPT_PATTERN.test(text)) {
      findings.push(makeFinding(path, null, "html.inline_script", "block", "contains an inline <script> without an external src"));
    }
    for (const rule of WEB_STATIC_HTML_RULES) {
      if (rule.pattern.test(text)) findings.push(makeFinding(path, null, rule.ruleId, "block", rule.message));
    }
  }
  findings.push(...scanWebStaticPathValue(path, text));
  if (text.includes(String.fromCharCode(0))) {
    findings.push(makeFinding(path, null, "encoding.nul_byte", "block", "contains a NUL byte"));
  }
  return findings;
}

function escapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

type JsonScanOptions = {
  readonly quoteKeyNames: ReadonlySet<string>;
  readonly portableChecks: boolean;
};

function scanJsonValue(
  filePath: string,
  pointer: string,
  value: unknown,
  isQuoteField: boolean,
  options: JsonScanOptions,
): ArtifactScanFinding[] {
  if (typeof value === "string") {
    const severity: Severity = isQuoteField ? "quote" : "block";
    const findingPath = `${filePath}#${pointer.length > 0 ? pointer : "/"}`;
    const findings = value.split("\n").flatMap((line) => scanLine(findingPath, null, line, severity));
    if (!isQuoteField && options.portableChecks) {
      findings.push(...scanHtmlValue(findingPath, value), ...scanLocalPathValue(findingPath, value));
    }
    return findings;
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => scanJsonValue(filePath, `${pointer}/${index}`, item, false, options));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) =>
      scanJsonValue(
        filePath,
        `${pointer}/${escapeJsonPointerSegment(key)}`,
        nested,
        options.quoteKeyNames.has(key),
        options,
      ),
    );
  }
  return [];
}

/**
 * Every JSON artifact reaching this scanner has already passed its `.strict()` Zod schema in
 * `validateOutputs()` (Task 12 assembles candidates that way); those schemas are the only place
 * a `quote` or `meteringQuote` key can legitimately appear (`sourceSpanSchema`,
 * `skillReferenceEntrySchema`, `portableExcerptRegistryEntrySchema`). Matching by key name here
 * is therefore sound without re-importing every artifact's schema, and callers that skip
 * `validateOutputs()` before scanning lose that guarantee.
 */
const PORTABLE_JSON_QUOTE_KEYS = new Set(["quote", "meteringQuote"]);
const AUTHORITY_QUOTE_KEYS = new Set(["quoteHint"]);

/**
 * `local-sources/` 与 `compiled/` 都属于 git-preflight.ts 的 LOCAL_ONLY_DIRECTORIES 层级：
 * 两者都不进版本控制、都不随 Skill 分发。`compiled/collections/[id]/source-manifest.json`
 * 依产品定义必须记录 sourceInputs/files[].relativePath 这些本机相对路径，所以和
 * local-sources/ 一样只做 JSON 合法性检查，不做 portable 内容检查（不会因为记录了
 * `data/books/...` 这类本机路径而被判定为路径泄露）。
 */
function classifyFile(
  relativePath: string,
): "skill-quoted" | "skill-executable" | "portable-json" | "local-json" | "web-static" {
  const segments = relativePath.split("/");
  if (
    segments[0] === "local-sources" ||
    relativePath.includes("/local-sources/") ||
    segments[0] === "compiled" ||
    relativePath.includes("/compiled/")
  ) {
    return relativePath.endsWith(".json") ? "local-json" : "skill-executable";
  }
  // The Vite-built Web shell: everything directly under dist/ that is not the dist/data or
  // dist/skills partitions (e.g. dist/index.html, dist/assets/*.{js,css}).
  if (segments[0] === "dist" && segments[1] !== "data" && segments[1] !== "skills") {
    return "web-static";
  }
  if (/(?:^|\/)references\/books\/.+\.md$/.test(relativePath)) return "skill-quoted";
  if (relativePath.endsWith(".json")) return "portable-json";
  return "skill-executable";
}

function decodeUtf8Strict(bytes: Buffer, relativePath: string): string {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new ArtifactScanError(`不是合法 UTF-8：${relativePath}`);
  }
  return text;
}

function parseJsonStrict(text: string, relativePath: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ArtifactScanError(`不是合法 JSON：${relativePath}`);
  }
}

async function collectCandidateFiles(
  root: string,
  limits: ArtifactScanLimits,
): Promise<{ readonly relativePath: string; readonly absolutePath: string }[]> {
  const rootStat = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new ArtifactScanError(`候选目录不存在：${root}`);
    throw error;
  });
  if (rootStat.isSymbolicLink()) throw new ArtifactScanError(`候选目录不得是 symbolic link：${root}`);
  if (!rootStat.isDirectory()) throw new ArtifactScanError(`候选路径不是目录：${root}`);

  const results: { relativePath: string; absolutePath: string }[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absolutePath = join(dir, entry.name);
      const info = await lstat(absolutePath);
      if (info.isSymbolicLink()) {
        throw new ArtifactScanError(`候选产物包含 symbolic link：${relative(root, absolutePath).split(sep).join("/")}`);
      }
      if (info.isDirectory()) {
        await walk(absolutePath);
        continue;
      }
      if (!info.isFile()) {
        throw new ArtifactScanError(`候选产物包含非常规文件：${relative(root, absolutePath).split(sep).join("/")}`);
      }
      results.push({ relativePath: relative(root, absolutePath).split(sep).join("/"), absolutePath });
      if (results.length > limits.maxFiles) {
        throw new ArtifactScanError(`候选产物文件数超过上限 ${limits.maxFiles}`);
      }
    }
  }
  await walk(root);
  return results;
}

function buildReport(findings: readonly ArtifactScanFinding[]): ArtifactScanReport {
  const sortKey = (finding: ArtifactScanFinding): string => `${finding.path} ${String(finding.line)} ${finding.ruleId}`;
  const sorted = [...findings].sort((left, right) => {
    const leftKey = sortKey(left);
    const rightKey = sortKey(right);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  const deduped = sorted.filter((finding, index) => index === 0 || sortKey(finding) !== sortKey(sorted[index - 1]!));
  return artifactScanReportSchema.parse({
    rulesVersion: ARTIFACT_SCAN_RULES_VERSION,
    blockingFindingCount: deduped.filter((finding) => finding.severity === "block").length,
    findingCount: deduped.length,
    findings: deduped,
  });
}

/**
 * Scans a fully-assembled candidate directory tree (Skill mirrors, dist/data, local-sources).
 * Every path is `lstat`-ed before being read; symlinks fail the whole scan closed rather than
 * producing a finding, matching the reference scanner's fail-closed contract.
 */
export async function scanArtifactTree(
  root: string,
  limits: ArtifactScanLimits = DEFAULT_ARTIFACT_SCAN_LIMITS,
): Promise<ArtifactScanReport> {
  const files = await collectCandidateFiles(root, limits);
  let totalBytes = 0;
  const findings: ArtifactScanFinding[] = [];
  for (const file of files) {
    const bytes = await readFile(file.absolutePath);
    if (bytes.byteLength > limits.maxFileBytes) {
      throw new ArtifactScanError(`${file.relativePath} 大小 ${bytes.byteLength} bytes，超过单文件上限 ${limits.maxFileBytes} bytes`);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > limits.maxTreeBytes) {
      throw new ArtifactScanError(`候选产物总大小超过上限 ${limits.maxTreeBytes} bytes`);
    }
    const text = decodeUtf8Strict(bytes, file.relativePath);
    const tier = classifyFile(file.relativePath);
    if (tier === "skill-quoted") {
      findings.push(...scanMarkdownText(file.relativePath, text, true));
    } else if (tier === "skill-executable") {
      findings.push(...scanMarkdownText(file.relativePath, text, false));
    } else if (tier === "local-json") {
      // 允许原书文本：local-sources/ 从不进入发布包或 Agent Skill，只需要合法 JSON 与无 symlink。
      parseJsonStrict(text, file.relativePath);
    } else if (tier === "web-static") {
      findings.push(...scanWebStaticText(file.relativePath, text));
    } else {
      const value = parseJsonStrict(text, file.relativePath);
      findings.push(
        ...scanJsonValue(file.relativePath, "", value, false, {
          quoteKeyNames: PORTABLE_JSON_QUOTE_KEYS,
          portableChecks: true,
        }),
      );
    }
  }
  return buildReport(findings);
}

/**
 * Scans already Schema-validated curation authority documents at the portable/generated tier.
 * `quoteHint` fields are the only verbatim-original-text carriers; every other string is
 * curator- or Compiler-authored and is scanned at block severity like executable content.
 */
export function scanPortableAuthority(documents: readonly PortableAuthorityDocument[]): ArtifactScanReport {
  const findings = documents.flatMap((document) =>
    scanJsonValue(document.path, "", document.parsedValue, false, {
      quoteKeyNames: AUTHORITY_QUOTE_KEYS,
      portableChecks: false,
    }),
  );
  return buildReport(findings);
}

/** Merges independently-produced reports (candidate tree + curation authority) deterministically. */
export function mergeArtifactScanReports(reports: readonly ArtifactScanReport[]): ArtifactScanReport {
  return buildReport(reports.flatMap((report) => report.findings));
}

export function assertNoBlockingFindings(report: ArtifactScanReport): void {
  if (report.blockingFindingCount === 0) return;
  const blocking = report.findings.filter((finding) => finding.severity === "block");
  const summary = blocking
    .slice(0, 20)
    .map((finding) => `  BLOCK ${finding.path}${finding.line !== null ? `:${finding.line}` : ""} [${finding.ruleId}] ${finding.message}`)
    .join("\n");
  const more = blocking.length > 20 ? `\n  …以及另外 ${blocking.length - 20} 项` : "";
  throw new ArtifactScanError(
    `安全扫描发现 ${report.blockingFindingCount} 个 blocking finding（rules ${report.rulesVersion}），阻断发布：\n${summary}${more}`,
  );
}

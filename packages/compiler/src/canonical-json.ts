/**
 * 确定性 JSON 序列化：递归键排序、无多余空白、拒绝会导致静默丢字段的值。
 * 所有落盘产物必须经过这里，见规格 §8.2。
 */
function normalize(value: unknown, path: string): unknown {
  if (value === undefined) {
    throw new TypeError(`canonicalJson: ${path} 是 undefined，会被静默丢弃`);
  }
  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError(`canonicalJson: ${path} 是不可序列化的 ${typeof value}`);
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new TypeError(`canonicalJson: ${path} 必须是有限数值`);
  }
  if (value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item, index) => normalize(item, `${path}[${index}]`));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = normalize(record[key], `${path}.${key}`);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value, "$"));
}

/** 落盘用：canonical JSON 加一个结尾换行，便于 git diff。 */
export function canonicalJsonFile(value: unknown): string {
  return `${canonicalJson(value)}\n`;
}

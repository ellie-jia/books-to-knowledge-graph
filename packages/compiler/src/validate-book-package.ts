import { createHash } from "node:crypto";
import type { LoadedBook } from "./load-fixture.js";

/**
 * 每个文件各自的 Schema 校验（manifest/chapters/anchors/paragraphs/book-map）不检查
 * 跨文件是否一致：bookKey 是否处处相同、chapters.json 列出的 anchorId 是否真的存在于
 * anchors.json 与 paragraphs.jsonl、三处记录的 chapterKey/段落序号是否互相印证、
 * 章节与段落是否唯一且互不重复。emit-dist-data.ts 用非空断言消费由这些文件构建出的
 * 映射，一旦真实 Parser/Agent 数据出现不一致，编译期只会得到一个指不清楚具体原因的
 * TypeError，而不是明确的校验错误；重复段落或孤儿锚点更会被静默丢弃或静默重复。
 *
 * anchors.json 内部的 anchorId 唯一性已经由 anchorsFileSchema 自己的 superRefine
 * 保证（Task 8），这里不重复检查；paragraphs.jsonl 是逐行独立解析的 JSONL，
 * 没有任何数组级 Schema 能保证它，必须在这里显式检查。
 */
export function validateBookPackageConsistency(book: LoadedBook): void {
  const bookKey = book.manifest.bookKey;

  if (book.chapters.bookKey !== bookKey) {
    throw new Error(
      `${bookKey}：chapters.json 的 bookKey（${book.chapters.bookKey}）与 manifest.json 不一致`,
    );
  }
  if (book.anchors.bookKey !== bookKey) {
    throw new Error(
      `${bookKey}：anchors.json 的 bookKey（${book.anchors.bookKey}）与 manifest.json 不一致`,
    );
  }
  if (book.bookMap.book !== bookKey) {
    throw new Error(
      `${bookKey}：book-map.yaml 的 book（${book.bookMap.book}）与 manifest.json 不一致`,
    );
  }

  for (const anchor of book.anchors.anchors) {
    if (anchor.sourcePosition.kind !== book.manifest.sourceFormat) {
      throw new Error(
        `${bookKey}：anchorId ${anchor.anchorId} 的 sourcePosition.kind（${anchor.sourcePosition.kind}）` +
          `与 manifest.sourceFormat（${book.manifest.sourceFormat}）不一致`,
      );
    }
  }

  const seenChapterKeys = new Set<string>();
  const seenChapterOrders = new Set<number>();
  for (const chapter of book.chapters.chapters) {
    if (seenChapterKeys.has(chapter.chapterKey)) {
      throw new Error(`${bookKey}：chapters.json 中的 chapterKey 重复：${chapter.chapterKey}`);
    }
    seenChapterKeys.add(chapter.chapterKey);

    if (seenChapterOrders.has(chapter.order)) {
      throw new Error(
        `${bookKey}：chapters.json 中的章节序号（order）重复：${chapter.order}（章节 ${chapter.chapterKey}）`,
      );
    }
    seenChapterOrders.add(chapter.order);

    // 同一章节的 anchorIds 数组内部也不得重复，否则 emit-local-sources.ts 按
    // anchorIds 拼出的章节分片会把同一段落重复写入两次。
    const seenAnchorIdsInChapter = new Set<string>();
    for (const anchorId of chapter.anchorIds) {
      if (seenAnchorIdsInChapter.has(anchorId)) {
        throw new Error(
          `${bookKey}：章节 ${chapter.chapterKey} 的 anchorIds 中重复：${anchorId}`,
        );
      }
      seenAnchorIdsInChapter.add(anchorId);
    }
  }

  const anchorRecordById = new Map(book.anchors.anchors.map((anchor) => [anchor.anchorId, anchor]));

  const paragraphById = new Map<string, LoadedBook["paragraphs"][number]>();
  for (const paragraph of book.paragraphs) {
    if (paragraphById.has(paragraph.anchorId)) {
      throw new Error(`${bookKey}：paragraphs.jsonl 中的 anchorId 重复：${paragraph.anchorId}`);
    }
    paragraphById.set(paragraph.anchorId, paragraph);
  }

  // 段落序号（paragraphOrder）必须是全书唯一且连续的 1..N：parser/books_to_kg/
  // anchors.py::build_anchors 按解析顺序把它赋值为全书 position + 1，不是逐章节
  // 各自从 1 计数。verifyAnchorIdentityReproducible 按这个全书顺序对 anchors 排序
  // 后取相邻关系来重算 previousHash/nextHash；如果只检查"同一章节内唯一"，两个
  // 不同章节的锚点完全可以共享同一个 paragraphOrder 值，届时那次全书排序里的
  // 并列关系会按 anchors.json 的原始数组顺序（Array.sort 的稳定排序）打破，可能
  // 把本不相邻的两个段落错误地判定为相邻，让重算结果"恰好"通过校验，但并不
  // 反映真实解析顺序——这正是 Book Package 应该但没能检测出的篡改路径。
  const totalAnchors = book.anchors.anchors.length;
  const seenOrders = new Set<number>();
  for (const anchor of book.anchors.anchors) {
    if (seenOrders.has(anchor.paragraphOrder)) {
      throw new Error(`${bookKey}：全书段落序号（paragraphOrder）重复：${anchor.paragraphOrder}`);
    }
    seenOrders.add(anchor.paragraphOrder);
  }
  for (let expected = 1; expected <= totalAnchors; expected += 1) {
    if (!seenOrders.has(expected)) {
      throw new Error(`${bookKey}：全书段落序号（paragraphOrder）不连续，缺少 ${expected}`);
    }
  }

  for (const chapter of book.chapters.chapters) {
    for (const anchorId of chapter.anchorIds) {
      const anchorRecord = anchorRecordById.get(anchorId);
      if (!anchorRecord) {
        throw new Error(
          `${bookKey}：章节 ${chapter.chapterKey} 引用的 anchorId ${anchorId} 不在 anchors.json 中`,
        );
      }
      if (anchorRecord.chapterKey !== chapter.chapterKey) {
        throw new Error(
          `${bookKey}：anchorId ${anchorId} 在 chapters.json 中属于章节 ${chapter.chapterKey}，` +
            `但 anchors.json 记录为 ${anchorRecord.chapterKey}`,
        );
      }

      const paragraph = paragraphById.get(anchorId);
      if (!paragraph) {
        throw new Error(
          `${bookKey}：anchorId ${anchorId} 存在于 chapters.json/anchors.json，` +
            `但 paragraphs.jsonl 中缺失对应段落`,
        );
      }
      if (paragraph.chapterKey !== chapter.chapterKey) {
        throw new Error(
          `${bookKey}：anchorId ${anchorId} 在 chapters.json 中属于章节 ${chapter.chapterKey}，` +
            `但 paragraphs.jsonl 记录为 ${paragraph.chapterKey}`,
        );
      }
      if (paragraph.order !== anchorRecord.paragraphOrder) {
        throw new Error(
          `${bookKey}：anchorId ${anchorId} 的段落序号不一致：` +
            `anchors.json=${anchorRecord.paragraphOrder}，paragraphs.jsonl=${paragraph.order}`,
        );
      }
    }
  }

  // 双向孤儿校验：anchors.json 中没有被任何章节引用的锚点，与 paragraphs.jsonl
  // 中没有被任何章节引用的段落，都说明 Book Package 内部不一致——前者意味着
  // 存在一段永远无法通过章节结构到达的锚点，后者意味着一段正文没有归属。
  const referencedAnchorIds = new Set(
    book.chapters.chapters.flatMap((chapter) => chapter.anchorIds),
  );
  for (const anchor of book.anchors.anchors) {
    if (!referencedAnchorIds.has(anchor.anchorId)) {
      throw new Error(
        `${bookKey}：anchors.json 中的 anchorId ${anchor.anchorId} 没有被任何章节引用`,
      );
    }
  }
  for (const paragraph of book.paragraphs) {
    if (!referencedAnchorIds.has(paragraph.anchorId)) {
      throw new Error(
        `${bookKey}：paragraphs.jsonl 中的 anchorId ${paragraph.anchorId} 没有被任何章节引用`,
      );
    }
  }
}

function sha256OfText(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/** parser/books_to_kg/anchors.py::compute_anchor_id 的逐字节 TypeScript 镜像。 */
function computeAnchorId(documentRef: string, textHash: string, occurrenceIndex: number): string {
  const payload = [documentRef, textHash, String(occurrenceIndex)].join("\0");
  const digest = createHash("sha256").update(payload, "utf8").digest("hex");
  return `pa_${digest.slice(0, 12)}`;
}

/**
 * 当前段落正文必须能重新推出 anchors.json 记录的锚点身份（textHash / occurrenceIndex /
 * anchorId / previousHash / nextHash）。这是 parser/books_to_kg/anchors.py::build_anchors
 * 的 TypeScript 镜像，只用于正式 curation 加载路径——`validateBookPackageConsistency`
 * 保持不变，因为它同时也被使用占位哈希的 synthetic fixture 消费。
 *
 * occurrenceIndex/previousHash/nextHash 只在同一 documentRef 内计数/相邻，与章节归属无关，
 * 因此必须按全书 canonical 顺序（paragraphOrder 升序，即 Parser 原始解析顺序）重建，
 * 不能按章节分别处理。
 */
export function verifyAnchorIdentityReproducible(book: LoadedBook): void {
  const bookKey = book.manifest.bookKey;
  const paragraphByAnchorId = new Map(book.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]));
  const orderedAnchors = [...book.anchors.anchors].sort(
    (left, right) => left.paragraphOrder - right.paragraphOrder,
  );

  const textHashes = orderedAnchors.map((anchorRecord) => {
    const paragraph = paragraphByAnchorId.get(anchorRecord.anchorId);
    if (!paragraph) {
      throw new Error(`${bookKey}：anchorId ${anchorRecord.anchorId} 缺少对应的段落正文`);
    }
    return sha256OfText(paragraph.text);
  });

  const occurrenceSeen = new Map<string, number>();
  orderedAnchors.forEach((anchorRecord, index) => {
    const textHash = textHashes[index]!;
    const occurrenceKey = `${anchorRecord.documentRef}\0${textHash}`;
    const occurrenceIndex = occurrenceSeen.get(occurrenceKey) ?? 0;
    occurrenceSeen.set(occurrenceKey, occurrenceIndex + 1);

    if (textHash !== anchorRecord.textHash) {
      throw new Error(
        `${bookKey}：anchorId ${anchorRecord.anchorId} 的当前段落正文重算 textHash 与 anchors.json 不一致`,
      );
    }
    if (occurrenceIndex !== anchorRecord.occurrenceIndexAmongSameHash) {
      throw new Error(
        `${bookKey}：anchorId ${anchorRecord.anchorId} 的 occurrenceIndexAmongSameHash 重算结果` +
          `（${occurrenceIndex}）与 anchors.json 记录（${anchorRecord.occurrenceIndexAmongSameHash}）不一致`,
      );
    }
    const recomputedAnchorId = computeAnchorId(anchorRecord.documentRef, textHash, occurrenceIndex);
    if (recomputedAnchorId !== anchorRecord.anchorId) {
      throw new Error(
        `${bookKey}：anchorId ${anchorRecord.anchorId} 无法由当前段落正文重新推出（重算得到 ${recomputedAnchorId}）`,
      );
    }

    const previousSameDoc =
      index > 0 && orderedAnchors[index - 1]!.documentRef === anchorRecord.documentRef;
    const nextSameDoc =
      index + 1 < orderedAnchors.length &&
      orderedAnchors[index + 1]!.documentRef === anchorRecord.documentRef;
    const expectedPreviousHash = previousSameDoc ? textHashes[index - 1]! : null;
    const expectedNextHash = nextSameDoc ? textHashes[index + 1]! : null;
    if (anchorRecord.previousHash !== expectedPreviousHash) {
      throw new Error(
        `${bookKey}：anchorId ${anchorRecord.anchorId} 的 previousHash 与当前段落正文重算结果不一致`,
      );
    }
    if (anchorRecord.nextHash !== expectedNextHash) {
      throw new Error(
        `${bookKey}：anchorId ${anchorRecord.anchorId} 的 nextHash 与当前段落正文重算结果不一致`,
      );
    }
  });
}

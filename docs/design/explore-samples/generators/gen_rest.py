#!/usr/bin/env python3
"""生成 来源 / Collection Skill / 书单列表 三张样张。

用法: gen_rest.py <sources|skill|collections> <out.html> <tpl.html>
"""
import json, sys, pathlib, collections

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect

ROOT = pathlib.Path("dist/data")
BASE = ROOT / "collections" / "negotiation-strategy--a13f2c"
KIND, OUT, TPL = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])

coll = json.loads((BASE / "collection.json").read_text())
books = {}
for key in coll["bookKeys"]:
    b = json.loads((ROOT / "books" / f"{key}.json").read_text())
    books[key] = {"key": key, "title": b["title"], "author": b.get("author", ""),
                  "displayIndex": b["displayIndex"], "colorToken": b["colorToken"],
                  "outline": b["outline"]}


def build_sources():
    nodes = {n["id"]: n for n in json.loads((BASE / "nodes.json").read_text())}
    sources = json.loads((BASE / "sources.json").read_text())
    by_book = collections.defaultdict(lambda: collections.defaultdict(list))
    for s in sources:
        by_book[s["bookKey"]][s["chapterKey"]].append(s)

    out_books = []
    for key, book in books.items():
        cov = json.loads((ROOT / "books" / key / "chapter-coverage.json").read_text())
        cov_by_chapter = {c["chapterKey"]: c for c in cov["chapters"]}
        chapters = []
        for entry in book["outline"]:
            ck = entry["chapterKey"]
            c = cov_by_chapter.get(ck, {})
            items = []
            for s in by_book[key].get(ck, []):
                d = s["display"]
                items.append({
                    "key": s["key"], "from": d["paragraphStart"], "to": d["paragraphEnd"],
                    "span": d["paragraphEnd"] - d["paragraphStart"] + 1,
                    "quote": s["quote"],
                    # 反向指回引用它的知识点——这是「核对」的闭环，来源页存在的理由。
                    "usedBy": [{"id": n, "title": nodes[n]["title"]}
                               for n in s["referencedByNodeIds"] if n in nodes],
                })
            items.sort(key=lambda x: x["span"])
            chapters.append({
                "chapterKey": ck, "title": entry["title"], "order": entry["order"],
                "state": c.get("state", "unknown"),
                "units": c.get("semanticUnitCount", 0),
                "promoted": len(c.get("promotedNodeIds", [])),
                "zeroReason": c.get("zeroPromotionReason"),
                "sources": items,
            })
        out_books.append({
            **{k: book[k] for k in ("key", "title", "author", "displayIndex", "colorToken")},
            "chapters": chapters,
            "coverage": {"parsed": cov["parsedChapterCount"], "analyzed": cov["analyzedChapterCount"],
                         "ratio": cov["coverageRatio"], "units": cov["semanticUnitCount"],
                         "promoted": cov["promotedNodeCount"],
                         "unavailable": cov["unavailableChapterCount"]},
            "sourceCount": sum(len(c["sources"]) for c in chapters),
        })
    return {"collection": {"name": coll["name"]}, "books": out_books,
            "totals": {"sources": len(sources),
                       "chapters": sum(len(b["chapters"]) for b in out_books)}}


def build_skill():
    skill = json.loads((BASE / "skill.json").read_text())
    reach = collect(BASE)
    by_value = {v["value"]: v for v in reach["views"]}
    # moduleKeys 恰好是 7 个非全景视图——Skill 模块就是策展视图的导出，不是另一套东西。
    modules = []
    for key in skill["moduleKeys"]:
        v = by_value.get(f"c:{key}") or by_value.get(f"m:{key}")
        modules.append({"key": key,
                        "title": v["title"] if v else key,
                        "category": v["category"] if v else None,
                        "conclusion": (v["conclusion"] or v["reason"]) if v else "",
                        "value": v["value"] if v else None})
    tree = collections.Counter(
        (f["path"].split("/")[0] if "/" in f["path"] else "（根目录）") for f in skill["files"])
    return {
        "collection": {"name": coll["name"]},
        "skill": {"name": skill["name"], "key": skill["key"], "mode": skill["mode"],
                  "entryFile": skill["entryFile"], "browsePath": skill["skillBrowsePath"],
                  "fileCount": len(skill["files"]),
                  "capabilities": skill["capabilities"],
                  "indexes": {k: skill[k] for k in
                              ("bookIndexPath", "moduleIndexPath", "glossaryIndexPath",
                               "playbookIndexPath", "sourceIndexPath", "catalogPath")}},
        "modules": modules,
        "tree": [{"dir": d, "n": n} for d, n in tree.most_common()],
        "books": [books[k] for k in skill["sourceBookKeys"] if k in books],
        "categoryLabel": reach["categoryLabel"],
    }


def build_collections():
    index = json.loads((ROOT / "index.json").read_text())
    palette = {}
    items = []
    for c in index["collections"]:
        for i, b in enumerate(c["books"]):
            palette.setdefault(b["bookKey"], f"book-{(i % 6) + 1}")
        items.append({
            "routeKey": c["routeKey"], "name": c["name"], "description": c["description"],
            "bookCount": c["bookCount"],
            "books": [{"key": b["bookKey"], "title": b["title"],
                       "colorToken": palette[b["bookKey"]], "displayIndex": i + 1}
                      for i, b in enumerate(c["books"])],
            # 书单之间最有区分度的指标：接得紧不紧。
            "crossBookEdges": c["crossBookEdgeCount"],
            "views": c["presentationCount"], "hasSkill": c["hasSkill"],
            # 两件不同的事，不能合并判断：
            #   名字本身是 slug（negotiation-collection）→ 真的没起名
            #   name == description（再生种植知识）→ 名字正常，只是缺描述
            "unnamed": c["name"] == c["routeKey"].rsplit("--", 1)[0],
            "noDescription": c["name"] == c["description"],
        })
    items.sort(key=lambda x: (-x["crossBookEdges"], x["name"]))
    return {"collections": items,
            "totals": {"n": len(items),
                       "books": sum(i["bookCount"] for i in items),
                       "edges": sum(i["crossBookEdges"] for i in items)}}


DATA = {"sources": build_sources, "skill": build_skill, "collections": build_collections}[KIND]()
OUT.write_text(TPL.read_text().replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
print(f"wrote {OUT}  kind={KIND} size={OUT.stat().st_size // 1024}KB")

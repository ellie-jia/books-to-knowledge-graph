#!/usr/bin/env python3
"""生成「概览」样张。数据来自 collection.json / books/*.json / views/overview.json。"""
import json, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect

BASE = pathlib.Path("dist/data/collections/negotiation-strategy--a13f2c")
BOOKS = pathlib.Path("dist/data/books")
OUT = pathlib.Path(sys.argv[1])

coll = json.loads((BASE / "collection.json").read_text())
overview = json.loads((BASE / "views" / "overview.json").read_text())
nodes = {n["id"]: n for n in json.loads((BASE / "nodes.json").read_text())}
reach = collect(BASE)

recommended = set(overview["recommendedConnectionKeys"])
coverage_by_book = {}
for theme in overview["themeCoverage"]:
    coverage_by_book.setdefault(theme["bookKey"], []).append(theme)

# 哪些主题有跨书连接——概览要能说出「哪一块只有单一来源」。
linked_themes = set()
node_to_theme = {nid: f"{t['bookKey']}/{t['key']}"
                 for t in overview["themeCoverage"] for nid in t["nodeIds"]}
for connection in overview["connections"]:
    for nid in connection["nodeIds"]:
        if nid in node_to_theme:
            linked_themes.add(node_to_theme[nid])

books = []
for key in coll["bookKeys"]:
    b = json.loads((BOOKS / f"{key}.json").read_text())
    themes = coverage_by_book.get(key, [])
    books.append({
        "key": key, "title": b["title"], "author": b.get("author", ""),
        "displayIndex": b["displayIndex"], "colorToken": b["colorToken"],
        "focusSummary": b.get("focusSummary", ""),
        "chapters": len(b["outline"]), "nodes": len(b["nodeIds"]),
        # 主题一览直接放在书架上：点进单书地图之前就该知道这本书讲什么。
        "themes": [{"key": t["key"], "title": t["title"], "n": t["nodeCount"],
                    "summary": t["summary"],
                    "linked": (key + "/" + t["key"]) in linked_themes}
                   for t in themes],
    })

book_title = {b["key"]: b["title"] for b in books}
connections = []
for c in overview["connections"]:
    connections.append({
        "key": c["connectionKey"], "title": c["title"], "type": c["type"],
        "why": c["explanation"],
        "books": [book_title.get(k, k) for k in c["bookKeys"]],
        "bookKeys": c["bookKeys"],
        "nodes": [nodes[n]["title"] for n in c["nodeIds"] if n in nodes],
        "recommended": c["connectionKey"] in recommended,
        "target": c["target"],
    })
# 推荐的排前面；其余按类型的「值得先看」程度排：分歧 > 一致 > 其他。
WEIGHT = {"diverges": 0, "contradicts": 0, "convergent_conclusion": 1}
connections.sort(key=lambda c: (not c["recommended"], WEIGHT.get(c["type"], 2), c["title"]))

DATA = {
    "collection": {"name": coll["name"], "description": coll["description"],
                   "skillName": coll.get("skillName")},
    "books": books,
    "connections": connections,
    "views": reach["views"],
    "categoryLabel": reach["categoryLabel"],
    "totals": {
        "books": len(books),
        "themes": len(overview["themeCoverage"]),
        "nodes": len(nodes),
        "connections": len(connections),
        "linkedThemes": len(linked_themes),
        "curatedNodes": len(reach["nodeViews"]),
    },
}

TEMPLATE = pathlib.Path(sys.argv[2]).read_text()
OUT.write_text(TEMPLATE.replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
print(f"wrote {OUT}  books={len(books)} themes={DATA['totals']['themes']} "
      f"connections={len(connections)} linkedThemes={DATA['totals']['linkedThemes']}")

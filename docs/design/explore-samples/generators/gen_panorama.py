#!/usr/bin/env python3
"""生成「知识全景」样张。数据全部来自 dist/data，不手写。"""
import json, re, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect, theme_views

BASE = pathlib.Path("dist/data/collections/negotiation-strategy--a13f2c")
OUT = pathlib.Path(sys.argv[1])

nodes = {x["id"]: x for x in json.loads((BASE / "nodes.json").read_text())}
edges = json.loads((BASE / "edges.json").read_text())
kc = json.loads((BASE / "knowledge-canvas.json").read_text())
coll = json.loads((BASE / "collection.json").read_text())

books = {}
for key in coll["bookKeys"]:
    b = json.loads(pathlib.Path(f"dist/data/books/{key}.json").read_text())
    books[key] = {"key": key, "title": b["title"], "author": b.get("author", ""),
                  "displayIndex": b["displayIndex"], "colorToken": b["colorToken"]}


def theme_summaries(book_key):
    """book-map.yaml 里每个主题的 summary 是必填的 2-3 句；编译时被丢掉了，这里直接读源文件。"""
    text = pathlib.Path(f"curation/books/{book_key}/book-map.yaml").read_text()
    out, cur = {}, None
    for line in text.splitlines():
        m = re.match(r"\s*-\s+key:\s*(\S+)", line)
        if m:
            cur = m.group(1)
            out[cur] = {}
            continue
        if not cur:
            continue
        m = re.match(r"\s+summary:\s*(.+)", line)
        if m:
            out[cur]["summary"] = m.group(1).strip()
    return out


summaries = {k: theme_summaries(k) for k in coll["bookKeys"]}
full_graph = next(p for p in kc["presets"] if p["key"] == "full-graph")
sources = {s["key"]: s for s in json.loads((BASE / "sources.json").read_text())}
reach = collect(BASE)


def node_sources(node):
    """一个节点可能引用多条来源，粒度还不同（13–14 段是直接依据，1–17 段是整节背景）。
    按段落跨度从窄到宽排——窄的先给。"""
    out = []
    for key in node["sourceKeys"]:
        s = sources.get(key)
        if not s:
            continue
        d = s["display"]
        out.append({"key": key, "chapterKey": s["chapterKey"], "chapterLabel": d["chapterLabel"],
                    "from": d["paragraphStart"], "to": d["paragraphEnd"],
                    "span": d["paragraphEnd"] - d["paragraphStart"],
                    "quote": s["quote"]})
    return sorted(out, key=lambda x: x["span"])


def node_relations(node_id, book_titles):
    """书内 followed_by 和跨书语义关系分开返回——前者是这本书的阅读顺序，
    后者是另一本书对同一件事的说法。混成一个「相关知识点」列表会抹掉这个区别。"""
    prev_ids, next_ids, semantic = [], [], []
    for e in edges:
        if e["type"] == "followed_by":
            if e["to"] == node_id:
                prev_ids.append(e["from"])
            elif e["from"] == node_id:
                next_ids.append(e["to"])
            continue
        if e["from"] != node_id and e["to"] != node_id:
            continue
        other = e["to"] if e["from"] == node_id else e["from"]
        semantic.append({
            "id": other, "title": nodes[other]["title"],
            "bookKey": nodes[other]["bookKey"],
            "bookTitle": book_titles.get(nodes[other]["bookKey"], ""),
            "type": e["type"], "crossBook": e["crossBook"],
            "direction": "→" if e["from"] == node_id else "←",
            "why": e["explanation"],
            "themeA": None, "themeB": None,
        })
    label = lambda ids: [{"id": i, "title": nodes[i]["title"]} for i in ids]
    return label(prev_ids), label(next_ids), semantic

book_titles = {k: books[k]["title"] for k in books}

themes = []
for group in full_graph["groups"]:
    if group["kind"] == "semantic" and group["bookKey"] and group["parentGroupId"]:
        node_models = []
        for nid in group["nodeIds"]:
            prev, nxt, semantic = node_relations(nid, book_titles)
            node_models.append({
                "id": nid, "title": nodes[nid]["title"], "summary": nodes[nid]["summary"],
                "type": nodes[nid]["type"],
                "sources": node_sources(nodes[nid]),
                "prev": prev, "next": nxt, "relations": semantic,
                "views": reach["nodeViews"].get(nid, []),
            })
        themes.append({
            "id": group["id"], "book": group["bookKey"], "key": group["key"],
            "title": group["title"], "n": len(group["nodeIds"]),
            "summary": summaries[group["bookKey"]].get(group["key"], {}).get("summary", ""),
            "nodes": node_models,
        })

theme_of = {nid: t["id"] for t in themes for nid in [n["id"] for n in t["nodes"]]}

# 跨书关系两端的主题 id 补上——节点详情里要能直接跳到全景的那一格。
for t in themes:
    for n in t["nodes"]:
        for r in n["relations"]:
            r["themeA"] = t["id"]
            r["themeB"] = theme_of.get(r["id"])

reach = collect(BASE)

links = []
for edge in edges:
    if not edge["crossBook"]:
        continue
    links.append({
        "a": theme_of.get(edge["from"]), "b": theme_of.get(edge["to"]),
        "type": edge["type"],
        "from": nodes[edge["from"]]["title"], "to": nodes[edge["to"]]["title"],
        "fromBook": nodes[edge["from"]]["bookKey"], "toBook": nodes[edge["to"]]["bookKey"],
        "why": edge["explanation"],
        # 这条跨书关系被哪些作者视图展开——4 个桥梁视图本来就是单条关系加上下文。
        "views": reach["edgeViews"].get(edge["id"], []),
    })

synthesis = [n for n in nodes.values() if n["bookKey"] is None]

DATA = {
    "collection": {"name": coll["name"], "description": coll["description"]},
    "books": [books[k] for k in coll["bookKeys"]],
    "themes": themes,
    "links": links,
    "synthesis": [{"title": n["title"], "summary": n["summary"]} for n in synthesis],
    "totals": {"nodes": len(nodes), "themes": len(themes), "links": len(links),
               "curated": len(reach["nodeViews"])},
    "views": reach["views"],
    "categoryLabel": reach["categoryLabel"],
    "themeViews": theme_views(themes, reach["nodeViews"]),
}

TEMPLATE = pathlib.Path(sys.argv[2]).read_text()
OUT.write_text(TEMPLATE.replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
print(f"wrote {OUT}  books={len(DATA['books'])} themes={len(themes)} links={len(links)} nodes={len(nodes)}")

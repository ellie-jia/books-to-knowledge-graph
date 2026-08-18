#!/usr/bin/env python3
"""生成「单书地图」样张。优势谈判：10 主题 / 66 章 / 65 节点，含每章 digest。"""
import json, re, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect

BOOK = "advantage"
BASE = pathlib.Path("dist/data/collections/negotiation-strategy--a13f2c")
BOOKS = pathlib.Path("dist/data/books")
OUT = pathlib.Path(sys.argv[1])

book = json.loads((BOOKS / f"{BOOK}.json").read_text())
nodes = {n["id"]: n for n in json.loads((BASE / "nodes.json").read_text())}
edges = json.loads((BASE / "edges.json").read_text())
sources = {s["key"]: s for s in json.loads((BASE / "sources.json").read_text())}
canvas = json.loads((BASE / "knowledge-canvas.json").read_text())
full_graph = next(p for p in canvas["presets"] if p["kind"] == "full-graph")

other_titles = {}
for key in json.loads((BASE / "collection.json").read_text())["bookKeys"]:
    other_titles[key] = json.loads((BOOKS / f"{key}.json").read_text())["title"]


def theme_summaries():
    """book-map.yaml 里主题的 summary 是必填的 2-3 句；编译到画布运行时被丢了，直接读源。"""
    text = pathlib.Path(f"curation/books/{BOOK}/book-map.yaml").read_text()
    out, cur = {}, None
    for line in text.splitlines():
        m = re.match(r"\s*-\s+key:\s*(\S+)", line)
        if m:
            cur = m.group(1)
            continue
        if cur:
            m = re.match(r"\s+summary:\s*(.+)", line)
            if m:
                out[cur] = m.group(1).strip()
                cur = None
    return out


SUMMARIES = theme_summaries()
OUTLINE = {c["chapterKey"]: c for c in book["outline"]}


def chapters_of(node_id):
    return sorted({sources[k]["chapterKey"] for k in nodes[node_id]["sourceKeys"] if k in sources})


def digest_of(chapter_key):
    """只取要渲染的字段——原始 digest 66 个文件 247KB，整包塞进样张没必要。"""
    path = BOOKS / BOOK / "chapter-digests" / f"{chapter_key}.json"
    if not path.exists():
        return None
    d = json.loads(path.read_text())
    first = lambda items, *fields: (
        {f: items[0].get(f) for f in fields} if items else None)
    return {
        "summary": (d.get("summary") or {}).get("text"),
        "concept": first(d.get("concepts", []), "term", "definition"),
        "mechanism": first(d.get("mechanisms", []), "title", "explanation"),
        "method": first(d.get("methods", []), "how"),
        "condition": first(d.get("conditions", []), "text"),
        "limitation": first(d.get("limitations", []), "text"),
    }


REACH = collect(BASE)
VIEW_TITLE = {v["value"]: v["title"] for v in REACH["views"]}

# 节点 → 它在全景里所属的主题组 id（bookKey/themeKey）。跳转要靠它定位矩阵格。
THEME_OF_NODE = {
    nid: g["id"]
    for g in full_graph["groups"]
    if g["kind"] == "semantic" and g["bookKey"] and g["parentGroupId"]
    for nid in g["nodeIds"]
}


def cross_links(node_id):
    out = []
    for e in edges:
        if not e["crossBook"]:
            continue
        if e["from"] == node_id:
            other, direction = e["to"], "→"
        elif e["to"] == node_id:
            other, direction = e["from"], "←"
        else:
            continue
        out.append({
            "type": e["type"], "direction": direction,
            "other": nodes[other]["title"],
            "otherBookKey": nodes[other]["bookKey"],
            "otherBook": other_titles[nodes[other]["bookKey"]],
            "why": e["explanation"],
            # 跳回全景要能直接落到那一格：两端的主题 id + 两本书。
            "themeA": THEME_OF_NODE.get(node_id),
            "themeB": THEME_OF_NODE.get(other),
            "bookA": BOOK,
            # 已经有作者视图展开这条关系时，优先给那个——它是策展好的解释。
            "views": [{"value": v, "title": VIEW_TITLE[v]} for v in REACH["edgeViews"].get(e["id"], [])],
        })
    return out


def runs(orders):
    """把章节序号切成连续段。schema 不保证主题的章节连续，所以这里必须算，不能假设。"""
    out = []
    for o in sorted(orders):
        if out and o == out[-1][1] + 1:
            out[-1][1] = o
        else:
            out.append([o, o])
    return [tuple(r) for r in out]


themes = []
for group in full_graph["groups"]:
    if not (group["kind"] == "semantic" and group["bookKey"] == BOOK and group["parentGroupId"]):
        continue
    # 按章分组而不是按节点：一章可能挂多个节点（哈佛「同理心之力」7 节点 6 章），
    # 一个节点也可能跨多章（优势谈判 ch65+ch66 共用一个）。节点和章是多对多。
    by_chapter = {}
    for node_id in group["nodeIds"]:
        node = nodes[node_id]
        for chapter_key in chapters_of(node_id):
            entry = OUTLINE.get(chapter_key, {})
            row = by_chapter.setdefault(chapter_key, {
                "chapterKey": chapter_key,
                "chapterTitle": entry.get("title", chapter_key),
                "order": entry.get("order", 0),
                "digest": digest_of(chapter_key),
                "nodes": [],
            })
            row["nodes"].append({
                "id": node_id, "title": node["title"], "summary": node["summary"],
                "type": node["type"], "cross": cross_links(node_id),
                "source": next((sources[k]["display"] for k in node["sourceKeys"] if k in sources), None),
                "spansChapters": len(chapters_of(node_id)) > 1,
            })
    chapter_rows = sorted(by_chapter.values(), key=lambda r: r["order"])
    segments = runs([r["order"] for r in chapter_rows])
    themes.append({
        "key": group["key"], "title": group["title"], "order": group["order"],
        "summary": SUMMARIES.get(group["key"], ""),
        "chapters": chapter_rows,
        "nodeCount": len(group["nodeIds"]),
        "runs": segments,
        "contiguous": len(segments) == 1,
    })
themes.sort(key=lambda t: t["order"])

DATA = {
    "book": {k: book.get(k) for k in ("title", "fullTitle", "author", "displayIndex",
                                      "colorToken", "focusSummary")},
    "totals": {"themes": len(themes), "chapters": len(book["outline"]),
               "nodes": sum(t["nodeCount"] for t in themes)},
    "themes": themes,
}

TEMPLATE = pathlib.Path(sys.argv[2]).read_text()
OUT.write_text(TEMPLATE.replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
size = OUT.stat().st_size
print(f"wrote {OUT}  themes={len(themes)} chapters={DATA['totals']['chapters']} "
      f"nodes={DATA['totals']['nodes']} size={size // 1024}KB")

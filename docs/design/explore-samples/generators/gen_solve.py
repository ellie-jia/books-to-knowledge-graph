#!/usr/bin/env python3
"""生成「问题求解」样张。内容全部来自 restart-stalled-negotiation 预设，坐标由脚本算。"""
import json, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect

BASE = pathlib.Path("dist/data/collections/negotiation-strategy--a13f2c")
OUT = pathlib.Path(sys.argv[1])

nodes = {x["id"]: x for x in json.loads((BASE / "nodes.json").read_text())}
edges = {e["id"]: e for e in json.loads((BASE / "edges.json").read_text())}
sources = {s["key"]: s for s in json.loads((BASE / "sources.json").read_text())}
kc = json.loads((BASE / "knowledge-canvas.json").read_text())
coll = json.loads((BASE / "collection.json").read_text())
preset = next(p for p in kc["presets"] if p["key"] == "restart-stalled-negotiation")

books = {}
for key in coll["bookKeys"]:
    b = json.loads(pathlib.Path(f"dist/data/books/{key}.json").read_text())
    books[key] = {"key": key, "title": b["title"], "author": b.get("author", ""),
                  "displayIndex": b["displayIndex"], "colorToken": b["colorToken"]}

# ── 版面：三列横向（书 A｜书 B｜合成结论）。
# 合成节点原本放在下方，画面比例约 1.53:1；图版停靠时槽位又宽又扁，
# 竖版必然两侧大量留白。改成横排后比例接近 2.3:1，停靠槽填得满。
# 坐标全部算出来，不手写。 ──
NW, NH, VGAP = 250, 72, 20
TOP, HGAP = 32, 80
COL_X = {"advantage": 20, "harvard": 20 + NW + HGAP}
SYN_X = COL_X["harvard"] + NW + HGAP
SYN_H = 104
VIEW_W = SYN_X + NW + 20

order = {"advantage": [], "harvard": [], None: []}
for group in preset["groups"]:
    order[group["bookKey"]].extend(group["nodeIds"])

rows = max(len(order["advantage"]), len(order["harvard"]))
VIEW_H = TOP + rows * (NH + VGAP) + 12

layout = {}
for book_key, ids in (("advantage", order["advantage"]), ("harvard", order["harvard"])):
    for i, nid in enumerate(ids):
        layout[nid] = {"x": COL_X[book_key], "y": TOP + i * (NH + VGAP), "w": NW, "h": NH}
for nid in order[None]:
    layout[nid] = {"x": SYN_X, "y": TOP + (rows * (NH + VGAP) - VGAP - SYN_H) / 2,
                   "w": NW, "h": SYN_H}
SYN = {"x": SYN_X}

def box(nid):
    b = layout[nid]
    return {"l": b["x"], "r": b["x"] + b["w"], "t": b["y"], "b": b["y"] + b["h"],
            "cx": b["x"] + b["w"] / 2, "cy": b["y"] + b["h"] / 2}

def edge_path(edge):
    """书内边走列内竖线；跨书边从右列边缘连到左列边缘。"""
    a, b = box(edge["from"]), box(edge["to"])
    if edge["crossBook"]:
        mid = (a["r"] + b["l"]) / 2
        return f"M{a['r']},{a['cy']} C{mid},{a['cy']} {mid},{b['cy']} {b['l']},{b['cy']}"
    if abs(a["cx"] - b["cx"]) < 1 and abs(a["b"] - b["t"]) < VGAP + 1:
        return f"M{a['cx']},{a['b']} V{b['t']}"
    # 同列但不相邻：绕到列外侧，避免穿过中间的节点
    side = a["r"] + 20
    return f"M{a['r']},{a['cy']} H{side} V{b['cy']} H{b['r']}"

layout_edges = []
for eid in preset["layoutEdgeIds"]:
    e = edges[eid]
    layout_edges.append({
        "id": eid, "type": e["type"], "cross": e["crossBook"], "d": edge_path(e),
        "from": e["from"], "to": e["to"], "why": e["explanation"],
        "hot": eid in preset["highlightEdgeIds"],
    })

support = []
syn = box(order[None][0])
for i, link in enumerate(preset["supportLinks"]):
    a = box(link["fromNodeId"])
    # 从节点右缘扇入合成节点左缘；入点沿左缘均分，避免多条线叠成一根。
    entry = syn["t"] + (syn["b"] - syn["t"]) * (i + 1) / (len(preset["supportLinks"]) + 1)
    ctrl = (a["r"] + syn["l"]) / 2
    support.append({"from": link["fromNodeId"],
                    "d": f"M{a['r']},{a['cy']} C{ctrl},{a['cy']} {ctrl},{entry} {syn['l']},{entry}"})

def source_label(key):
    s = sources[key]
    book = books[key.split("/")[0]]
    return f"《{book['title']}》{s['display']['chapterLabel']}"

reach = collect(BASE)
CURRENT = f"c:{preset['key']}"
book_titles = {k: books[k]["title"] for k in books}


def node_detail(nid):
    """节点详情的完整内容。书内顺序和跨书关系分开——前者是这本书接下来讲什么，
    后者是另一本书对同一件事的说法，混成一个「相关知识点」列表会抹掉这个区别。"""
    node = nodes[nid]
    src = []
    for key in node["sourceKeys"]:
        s = sources.get(key)
        if not s:
            continue
        d = s["display"]
        src.append({"label": d["chapterLabel"], "from": d["paragraphStart"],
                    "to": d["paragraphEnd"], "span": d["paragraphEnd"] - d["paragraphStart"] + 1,
                    "quote": s["quote"], "bookKey": s["bookKey"]})
    src.sort(key=lambda x: x["span"])
    prev, nxt, rel = [], [], []
    for e in edges.values():
        if e["type"] == "followed_by":
            if e["to"] == nid: prev.append(e["from"])
            elif e["from"] == nid: nxt.append(e["to"])
            continue
        if e["from"] != nid and e["to"] != nid:
            continue
        other = e["to"] if e["from"] == nid else e["from"]
        rel.append({"id": other, "title": nodes[other]["title"],
                    "bookKey": nodes[other]["bookKey"],
                    "bookTitle": book_titles.get(nodes[other]["bookKey"], ""),
                    "type": e["type"], "crossBook": e["crossBook"],
                    "direction": "→" if e["from"] == nid else "←",
                    "why": e["explanation"]})
    label = lambda ids: [{"id": i, "title": nodes[i]["title"]} for i in ids]
    return {"id": nid, "title": node["title"], "summary": node["summary"],
            "type": node["type"], "bookKey": node["bookKey"],
            "sources": src, "prev": label(prev), "next": label(nxt), "relations": rel,
            "views": [v for v in reach["nodeViews"].get(nid, []) if v != CURRENT]}

guide = preset["guide"]
DATA = {
    "books": [books[k] for k in coll["bookKeys"]],
    "view": {"title": preset["title"], "reason": preset["reason"], "kind": preset["kind"]},
    "views": reach["views"],
    "categoryLabel": reach["categoryLabel"],
    "current": CURRENT,
    # 图版里的节点还出现在哪些别的视图里——横跳的依据，可派生。
    "nodeViews": {nid: [v for v in reach["nodeViews"].get(nid, []) if v != CURRENT] for nid in layout},
    "nodeDetails": {nid: node_detail(nid) for nid in layout},
    "guide": {
        "conclusion": guide["conclusion"], "summary": guide["summary"],
        "steps": [{
            "key": s["key"], "title": s["title"], "explanation": s["explanation"],
            "why": s["why"], "how": s["how"], "nodeIds": s["nodeIds"],
            "sources": [source_label(k) for k in s["sourceKeys"]],
        } for s in guide["steps"]],
        "conditions": [c["text"] for c in guide["conditions"]],
        "limitations": [c["text"] for c in guide["limitations"]],
    },
    "figure": {
        "viewW": VIEW_W, "viewH": VIEW_H,
        "groups": [{"title": g["title"], "bookKey": g["bookKey"], "kind": g["kind"],
                    "nodeIds": g["nodeIds"]} for g in preset["groups"]],
        "nodes": [{"id": nid, "title": nodes[nid]["title"], "summary": nodes[nid]["summary"],
                   "type": nodes[nid]["type"], "bookKey": nodes[nid]["bookKey"], **layout[nid]}
                  for nid in layout],
        "edges": layout_edges, "support": support,
    },
}

TEMPLATE = pathlib.Path(sys.argv[2]).read_text()
OUT.write_text(TEMPLATE.replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
print(f"wrote {OUT}  steps={len(DATA['guide']['steps'])} nodes={len(DATA['figure']['nodes'])} "
      f"edges={len(layout_edges)} support={len(support)}")

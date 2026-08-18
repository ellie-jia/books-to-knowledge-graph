"""两张样张共用的视图清单与可达关系。分类判据照抄 ViewPicker.tsx:27-32，不另发明一套。"""
import json, pathlib

# ViewPicker 的四类：知识全景 / 问题探索 / 跨书主题 / 方法路径
CATEGORY_LABEL = {
    "panorama": "知识全景",
    "question": "问题探索",
    "crossbook": "跨书主题",
    "method": "方法路径",
}


def _category(entry):
    if entry["type"] == "method-chain":
        return "method"
    if entry["kind"] == "full-graph":
        return "panorama"
    if entry["kind"] in ("common-question", "multi-perspective"):
        return "question"
    if entry["kind"] in ("local-bridge", "layered"):
        return "crossbook"
    return "crossbook"


def _value(entry):
    return f"c:{entry['presetKey']}" if entry["type"] == "canvas" else f"m:{entry['viewKey']}"


def collect(base: pathlib.Path):
    """返回视图清单，以及 主题/节点/跨书关系 → 视图 的可达映射。全部可派生，无新增策展。"""
    index = json.loads((base / "views" / "index.json").read_text())
    canvas = json.loads((base / "knowledge-canvas.json").read_text())
    presets = {p["key"]: p for p in canvas["presets"]}
    nodes = {n["id"]: n for n in json.loads((base / "nodes.json").read_text())}
    book_order = json.loads((base / "collection.json").read_text())["bookKeys"]

    chains = {}
    for entry in index["entries"]:
        if entry["type"] == "method-chain":
            chains[entry["viewKey"]] = json.loads((base / "views" / f"{entry['viewKey']}.json").read_text())

    views, node_views, edge_views = [], {}, {}
    for entry in sorted(index["entries"], key=lambda e: e["priority"]):
        value, category = _value(entry), _category(entry)
        if entry["type"] == "canvas":
            preset = presets[entry["presetKey"]]
            node_ids = [nid for g in preset["groups"] for nid in g["nodeIds"]]
            edge_ids = list(preset["layoutEdgeIds"])
            reason, guide = preset["reason"], preset["guide"]
        else:
            chain = chains[entry["viewKey"]]
            node_ids = [s["nodeId"] for s in chain["steps"]]
            edge_ids = [t["edgeId"] for t in chain["transitions"]]
            reason, guide = chain["goal"], chain["guide"]

        views.append({
            "value": value, "category": category,
            # full-graph 显示固定标签，和 ViewPicker.displayTitle 一致
            "title": "知识全景" if category == "panorama" else entry["title"],
            "reason": reason,
            "conclusion": guide["conclusion"] if guide else None,
            "requiredForRelease": entry["requiredForRelease"],
            "nodeCount": len(node_ids),
            # 这个视图涉及哪几本书——列表里要成列对齐，靠它渲染色标
            "books": [b for b in book_order
                      if any(nodes[nid]["bookKey"] == b for nid in node_ids)],
        })
        # 全景包含所有节点，把它算进可达映射会让每个主题都"通向全景"，等于没信息。
        if category == "panorama":
            continue
        for nid in node_ids:
            node_views.setdefault(nid, []).append(value)
        for eid in edge_ids:
            edge_views.setdefault(eid, []).append(value)

    return {"views": views, "nodeViews": node_views, "edgeViews": edge_views,
            "categoryLabel": CATEGORY_LABEL}


def theme_views(themes, node_views):
    """主题 → 用到它节点的视图（去重、保持 views 的 priority 顺序由调用方保证）。"""
    out = {}
    for theme in themes:
        seen = []
        node_ids = theme.get("nodeIds") or [n["id"] for n in theme["nodes"]]
        for nid in node_ids:
            for value in node_views.get(nid, []):
                if value not in seen:
                    seen.append(value)
        out[theme["id"]] = seen
    return out

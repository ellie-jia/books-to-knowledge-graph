#!/usr/bin/env python3
"""生成「方法路径 / 跨书主题」样张。

同一套版式吃两种视图，因为它们同构：桥梁就是一条 2 步的链，而且它的转移就是全部重点。
  · 方法链：3 步、2 条转移、有 role（judgment→method→action）、有 entryNodeIds
  · 桥梁  ：2 步、1 条核心跨书边、无 role、第 2 步同时引用两端（那一步就是转移本身）
差异用数据表达，不靠两套模板：无 role 时不渲染角色与形状行；
预设里有而导读没引用的节点单列成「顺带牵扯到」。

用法: gen_chain.py <out.html> <tpl.html> [viewKey|presetKey]
"""
import json, sys, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from viewdata import collect

BASE = pathlib.Path("dist/data/collections/negotiation-strategy--a13f2c")
BOOKS = pathlib.Path("dist/data/books")
TARGET = sys.argv[3] if len(sys.argv) > 3 else "stalemate-to-audience"
OUT = pathlib.Path(sys.argv[1])

chain_path = BASE / "views" / f"{TARGET}.json"
IS_CHAIN = chain_path.exists()
if IS_CHAIN:
    CHAIN = TARGET
    chain = json.loads(chain_path.read_text())
else:
    # 桥梁：从 canvas 预设合成同一套形状，让版式不必知道自己在渲染哪一种。
    CHAIN = TARGET
    kc = json.loads((BASE / "knowledge-canvas.json").read_text())
    preset = next(p for p in kc["presets"] if p["key"] == TARGET)
    guide = preset["guide"]
    # 每个导读步骤取它「新引入」的那个节点当步骤主体：桥梁第 2 步同时引用两端，
    # 主体应该是右端，左端是它承接的上一步。
    seen, steps_ = set(), []
    for gs in guide["steps"]:
        fresh = [n for n in gs["nodeIds"] if n not in seen] or list(gs["nodeIds"])
        seen.update(gs["nodeIds"])
        steps_.append({"nodeId": fresh[-1], "role": None})
    core = preset["highlightEdgeIds"][0] if preset["highlightEdgeIds"] else None
    chain = {
        "key": TARGET, "title": preset["title"], "goal": preset["reason"],
        "requiredForRelease": preset["requiredForRelease"],
        "guide": guide, "steps": steps_, "phases": [], "branches": [],
        "entryNodeIds": [steps_[0]["nodeId"]] if steps_ else [],
        "transitions": ([{"fromNodeId": steps_[0]["nodeId"], "toNodeId": steps_[1]["nodeId"],
                          "edgeId": core}] if core and len(steps_) > 1 else []),
        "presetNodeIds": [nid for g in preset["groups"] for nid in g["nodeIds"]],
    }
nodes = {n["id"]: n for n in json.loads((BASE / "nodes.json").read_text())}
edges = {e["id"]: e for e in json.loads((BASE / "edges.json").read_text())}
sources = {s["key"]: s for s in json.loads((BASE / "sources.json").read_text())}
coll = json.loads((BASE / "collection.json").read_text())
reach = collect(BASE)

books = {}
for key in coll["bookKeys"]:
    b = json.loads((BOOKS / f"{key}.json").read_text())
    books[key] = {"key": key, "title": b["title"], "displayIndex": b["displayIndex"],
                  "colorToken": b["colorToken"]}

entry = set(chain["entryNodeIds"])
guide_by_node = {}
for gs in chain["guide"]["steps"]:
    for nid in gs["nodeIds"]:
        guide_by_node.setdefault(nid, gs)

# 转移按「从哪一步出发」索引：它要渲染在两步之间，而不是当成独立列表。
transition_from = {t["fromNodeId"]: t for t in chain["transitions"]}

steps = []
for index, step in enumerate(chain["steps"]):
    nid = step["nodeId"]
    node = nodes[nid]
    gs = guide_by_node.get(nid)
    src = []
    for key in (gs["sourceKeys"] if gs else node["sourceKeys"]):
        s = sources.get(key)
        if s:
            src.append({"label": s["display"]["chapterLabel"],
                        "from": s["display"]["paragraphStart"], "to": s["display"]["paragraphEnd"],
                        "quote": s["quote"], "bookKey": s["bookKey"]})
    out = {
        "index": index + 1, "nodeId": nid, "role": step["role"],
        "isEntry": nid in entry,
        "node": {"title": node["title"], "summary": node["summary"],
                 "type": node["type"], "bookKey": node["bookKey"]},
        # guide 的步骤和链路步骤在这条链里是 1:1；标题和「怎么做」来自 guide。
        "title": gs["title"] if gs else node["title"],
        "explanation": gs["explanation"] if gs else "",
        "why": gs["why"] if gs else "",
        "how": list(gs["how"]) if gs else [],
        "sources": src,
        "views": [v for v in reach["nodeViews"].get(nid, [])
                  if v != (f"m:{CHAIN}" if IS_CHAIN else f"c:{CHAIN}")],
        "branches": [],
    }
    t = transition_from.get(nid)
    if t:
        e = edges[t["edgeId"]]
        out["transition"] = {
            "toNodeId": t["toNodeId"], "toTitle": nodes[t["toNodeId"]]["title"],
            "type": e["type"], "crossBook": e["crossBook"], "why": e["explanation"],
            "fromBook": books[node["bookKey"]]["title"],
            "toBook": books[nodes[t["toNodeId"]]["bookKey"]]["title"],
        }
    steps.append(out)

# 分支挂到它的起点步骤上。当前数据里 branches 为空，但版面必须能容纳。
by_node = {s["nodeId"]: s for s in steps}
for branch in chain["branches"]:
    holder = by_node.get(branch.get("fromNodeId"))
    if holder:
        holder["branches"].append({
            "when": branch["when"],
            "nodes": [nodes[n]["title"] for n in branch["nodeIds"] if n in nodes],
        })

role_order = ["principle", "judgment", "method", "action"]
# 桥梁没有 role，形状行就不渲染——不为「没有」编一个默认值。
shape = ([{"role": r, "n": sum(1 for s in steps if s["role"] == r)} for r in role_order]
         if any(s["role"] for s in steps) else [])

# 预设里有、但没有任何导读步骤引用的节点 = 上下文。4 条桥梁里有 2 条带这样的节点。
step_ids = {s["nodeId"] for s in steps}
context = [{"title": nodes[n]["title"], "summary": nodes[n]["summary"],
            "bookKey": nodes[n]["bookKey"]}
           for n in chain.get("presetNodeIds", []) if n not in step_ids]

DATA = {
    "collection": {"name": coll["name"]},
    "chain": {"title": chain["title"], "goal": chain["goal"],
              "requiredForRelease": chain["requiredForRelease"],
              "conclusion": chain["guide"]["conclusion"], "summary": chain["guide"]["summary"],
              "conditions": [c["text"] for c in chain["guide"]["conditions"]],
              "limitations": [c["text"] for c in chain["guide"]["limitations"]],
              "phases": chain["phases"], "branchCount": len(chain["branches"]),
              "kind": "method" if IS_CHAIN else "crossbook"},
    "context": context,
    "steps": steps,
    "shape": [s for s in shape if s["n"]],
    "books": [books[k] for k in coll["bookKeys"]
              if any(s["node"]["bookKey"] == k for s in steps)
              or any(c["bookKey"] == k for c in context)],
    "views": reach["views"],
    "categoryLabel": reach["categoryLabel"],
    "current": (f"m:{CHAIN}" if IS_CHAIN else f"c:{CHAIN}"),
    "crossBookAt": [s["index"] for s in steps if s.get("transition", {}).get("crossBook")],
}

TEMPLATE = pathlib.Path(sys.argv[2]).read_text()
OUT.write_text(TEMPLATE.replace("/*__DATA__*/null", json.dumps(DATA, ensure_ascii=False)))
print(f"wrote {OUT}  kind={DATA['chain']['kind']} steps={len(steps)} "
      f"transitions={len(chain['transitions'])} context={len(context)} "
      f"roles={[s['role'] for s in steps]} crossBookAt={DATA['crossBookAt']}")

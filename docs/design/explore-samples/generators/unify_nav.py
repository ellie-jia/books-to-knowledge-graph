#!/usr/bin/env python3
"""把四张样张的页头统一成同一套 masthead + nav + breadcrumb。

规则（对齐 CollectionWorkspaceNav / CollectionBreadcrumb 已有的推理）：
  · nav 只承载「区域」，单书地图不是第六个 tab —— 它属于概览，用 aria-current="location"
    表达所属，不是 "page"，否则辅助技术会把概览误报成当前页面。
  · breadcrumb 第一段永远是书单名（有下级时是链接），负责持续身份，因为 nav 刻意不重复它。
  · 第三段只在「区域内还有具体对象」时出现（视图页），区域根页不出现。
  · 分隔符统一 ›；最后一段不是链接。
  · masthead 只放 wordmark 和「全部书单」这条向上的路——原来那条 crumb 和面包屑重复。
"""
import pathlib, re, sys

CSS = """
.masthead{border-bottom:1px solid var(--rule-strong);background:var(--sheet)}
.masthead-inner{max-width:var(--page);margin:0 auto;padding:var(--s3) var(--s6);
  display:flex;align-items:center;gap:var(--s5)}
.wordmark{font-family:var(--serif);font-size:15px;letter-spacing:.14em;text-transform:uppercase;
  font-weight:600;white-space:nowrap;color:inherit;text-decoration:none;
  display:inline-flex;align-items:center;min-height:var(--tap)}
.upnav{margin-inline-start:auto;display:inline-flex;align-items:center;min-height:var(--tap);
  font-size:13px;color:var(--ink-3);text-decoration:none}
.upnav:hover{color:var(--ink)}
.folio{border-bottom:1px solid var(--rule);background:var(--sheet)}
.folio-inner{max-width:var(--page);margin:0 auto;padding:0 var(--s6);display:flex;gap:var(--s6);flex-wrap:wrap}
.folio-inner a{display:flex;align-items:center;min-height:var(--tap);font-size:14px;color:var(--ink-3);
  text-decoration:none;border-bottom:2px solid transparent}
.folio-inner a[aria-current="page"]{color:var(--ink);font-weight:600;border-bottom-color:var(--ink)}
/* 所属区域：视觉上高亮，但语义上不是当前页面。 */
.folio-inner a[aria-current="location"]{color:var(--ink-2);font-weight:600;border-bottom-color:var(--rule-strong)}
.trail{background:var(--paper);border-bottom:1px solid var(--rule)}
.trail-inner{max-width:var(--page);margin:0 auto;padding:0 var(--s6);
  display:flex;align-items:center;gap:var(--s3);flex-wrap:wrap}
.trail ol{list-style:none;margin:0;padding:0;display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap}
.trail li{display:flex;align-items:center;gap:var(--s2);font-size:13px;color:var(--ink-3)}
.trail li+li::before{content:"›";color:var(--rule-strong)}
.trail a{display:inline-flex;align-items:center;min-height:var(--tap);color:var(--ink-2);
  text-decoration:none;border-bottom:1px solid transparent}
.trail a:hover{color:var(--ink);border-bottom-color:var(--rule-strong)}
.trail [aria-current="page"]{color:var(--ink);font-weight:600;
  display:inline-flex;align-items:center;min-height:var(--tap)}
"""

TABS = [("概览", "j-collection-overview.html"), ("探索", "g-knowledge-panorama.html"),
        ("Collection Skill", None), ("来源", None)]


def header(active, active_kind, trail, tail_html=""):
    """active_kind: 'page' 当前页就在这个区域根；'location' 属于该区域但不是它本身。"""
    tabs = "".join(
        f'<a href="{href or "#"}"'
        + (f' aria-current="{active_kind}"' if label == active else "")
        + f">{label}</a>"
        for label, href in TABS)
    crumbs = "".join(
        f'<li><a href="{item[1]}">{item[0]}</a></li>' if item[1]
        else f'<li><span aria-current="page">{item[0]}</span></li>'
        for item in trail)
    return f"""<header class="masthead"><div class="masthead-inner">
  <a class="wordmark" href="j-collection-overview.html">Books to Knowledge Graph</a>
  <a class="upnav" href="#">全部书单 ↗</a>
</div></header>

<nav class="folio" aria-label="工作区"><div class="folio-inner">{tabs}</div></nav>

<div class="trail"><div class="trail-inner">
  <nav aria-label="位置"><ol>{crumbs}</ol></nav>{tail_html}
</div></div>"""


# 每张样张：nav 高亮 / 高亮语义 / 面包屑（(标签, 链接或 None)，None 表示当前页）
PAGES = {
    "overview.tpl.html": ("概览", "page", [("谈判策略", None)], ""),
    "bookmap.tpl.html": ("概览", "location",
                         [("谈判策略", "j-collection-overview.html"), ("优势谈判", None)], ""),
    "panorama.tpl.html": ("探索", "page",
                          [("谈判策略", "j-collection-overview.html"), ("探索", None)], ""),
    "solve.tpl.html": ("探索", "page",
                       [("谈判策略", "j-collection-overview.html"),
                        ("探索", "g-knowledge-panorama.html"),
                        ("如何让停滞的谈判重新推进？", None)],
                       '\n  <details class="switcher" id="switcher">\n'
                       '    <summary>切换视图 ▾</summary>\n'
                       '    <div class="switchpanel" id="switchpanel"></div>\n'
                       '  </details>'),
}

SP = pathlib.Path(sys.argv[1])
for name, (active, kind, trail, tail) in PAGES.items():
    path = SP / name
    s = path.read_text()

    # 1) 替换旧的 masthead + nav（以及 solve 里那条自造的 .wayfind）
    s = re.sub(r'<header class="masthead">.*?</nav>\n', header(active, kind, trail, tail) + "\n",
               s, count=1, flags=re.S)
    s = re.sub(r'\s*<div class="wayfind">.*?</div>\n\s*</div>\n', "\n", s, count=1, flags=re.S)

    # 2) 换掉旧的页头 CSS 段
    s = re.sub(r'\n\.masthead\{.*?\.folio-inner a\[aria-current\][^\n]*\n', CSS, s, count=1, flags=re.S)

    path.write_text(s)
    print(f"{name}: nav={active}({kind}) trail={' › '.join(t[0] for t in trail)}")

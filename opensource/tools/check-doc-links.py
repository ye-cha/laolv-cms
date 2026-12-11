#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""文档判据：md 与 docs-en html 里的相对链接必须指向真实存在的文件。

为什么要有这条：上一轮真的出过 —— `opensource/README.md` 里写「英文文档 README.en.md」，
而 `docs-en/` 里那两份副本早就漂移了；`blogsrv/README.md` 还指着 `../docs/…`，
那个目录在公开仓库里根本不存在。死链在 GitHub 上不报错，点下去才发现，
而且往往是用户先发现。

用法：
    python3 opensource/tools/check-doc-links.py [仓库根]
退出码 0 = 无死链。
"""
import io
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = os.path.abspath(ROOT)

MD_LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
HTML_LINK = re.compile(r'(?:href|src)="([^"#?][^"]*)"')

SKIP_DIRS = ("node_modules", "dist", "tmp", "_backup-v1", ".git", "data", ".workbuddy", "docs", "release", "migrate", "themes", "legacy-urls", "mini-stats")

SKIP_PREFIX = ("http://", "https://", "mailto:", "#", "javascript:", "data:", "/")
WHITELIST = {"README.md", "opensource/CHANGELOG.md"}

def check(paths, finder):
    bad, total = [], 0
    for rel in paths:
        rel_dir = os.path.dirname(rel)
        s = io.open(os.path.join(ROOT, rel), encoding="utf-8", errors="replace").read()
        for m in finder.finditer(s):
            url = m.group(1).strip()
            if not url or url.startswith(SKIP_PREFIX):
                continue
            if "..." in url or url.endswith(("...", "…")):
                continue
            clean = url.split("#")[0].split("?")[0]
            if not clean:
                continue
            total += 1
            target = os.path.normpath(os.path.join(rel_dir, clean))
            if not os.path.exists(os.path.join(ROOT, target)):
                bad.append((rel, url, target))
    return total, bad

def collect(exts):
    out = []
    for dp, dn, fn in os.walk(ROOT):
        dn[:] = [d for d in dn if d not in SKIP_DIRS]
        for f in fn:
            if f.endswith(exts):
                out.append(os.path.relpath(os.path.join(dp, f), ROOT).replace("\\", "/"))
    return sorted(out)

mds = collect((".md",))
htmls = [p for p in collect((".html",)) if p.startswith("opensource/docs-en/")]

t1, b1 = check(mds, MD_LINK)
t2, b2 = check(htmls, HTML_LINK)

print("=== 扫描范围 ===")
print("  md      %2d 个文件，相对链接 %d 条" % (len(mds), t1))
print("  docs-en %2d 个 html，链接 %d 条" % (len(htmls), t2))
print("\n=== 死链 ===")
allbad = b1 + b2
if not allbad:
    print("  无（0 条）")
for src, url, target in allbad:
    print("  ✗ %s -> %s（解析为 %s）" % (src, url, target))
print("\n判决：%s" % ("PASS" if not allbad else "FAIL"))
sys.exit(0 if not allbad else 1)

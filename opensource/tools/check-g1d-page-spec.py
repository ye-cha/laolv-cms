#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""G1d · 页面规范判据：四个壳的首页 head 字段必须齐全，且不指向别人的域名。

为什么需要这一道（G1/G1b/G1c 都不管这件事）：
  G1  只判「/login 能打开」
  G1b 只判「能登录」
  G1c 只判「首页有该壳的特征词、不出现 laolv.org、/admin 门控对」
  —— 三道都过了，页面仍可能没有 description、没有 og:title、canonical 指着
     localhost。搜索引擎和社交分享只看 head 这几个字段，缺一个就是另一回事。

判据（每壳首页，全部必须成立）：
  1. charset / viewport / title / description 存在且非空
  2. og:title / og:description / og:url 存在（分享卡片靠它们）
  3. canonical 存在，且 host 必须是本机（127.0.0.1 / localhost）——
     不是就说明写死了别人的域名（1.0.0 的 stat 壳就干过这件事）

用法：
  BASE=/path/to/base python3 opensource/tools/check-g1d-page-spec.py
  （BASE 下要有 src/opensource/docker-compose.yml，与 G1/G1b/G1c 一致）
"""
import os
import re
import subprocess
import sys
import time

BASE = os.environ.get("BASE", "/opt/laolv-open")
SRC = os.path.join(BASE, "src", "opensource")

SHELLS = [
    # 名字, compose 服务名, 容器内端口
    ("blog", "app-blog", "3300"),
    ("forum", "bbssrv", "3400"),
    ("stat", "app-stat", "3100"),
    ("corp", "app-corp", "3300"),
]


def run(cmd, timeout=300):
    return subprocess.run(cmd, shell=True, cwd=SRC, capture_output=True,
                          text=True, timeout=timeout)


def up(shell):
    return run("sudo -n docker compose --profile core --profile %s up -d" % shell)


def down(shell):
    return run("sudo -n docker compose --profile core --profile %s down -v --remove-orphans" % shell,
               timeout=180)


def port_of(svc, inner):
    r = run("sudo -n docker compose --profile core --profile %s port %s %s" %
            ("x", svc, inner))  # profile 不影响 port 查询，但 compose 需要文件解析
    # 直接查任意 profile 都能拿到，这里只取最后一段
    r = run("sudo -n docker port $(sudo -n docker compose ps -q %s) %s/tcp" % (svc, inner))
    out = (r.stdout or "").strip().splitlines()
    if not out:
        return None
    m = re.search(r":(\d+)$", out[-1].strip())
    return m.group(1) if m else None


FIELDS = [
    ("charset", r"charset=[\"']?([\w-]+)"),
    ("viewport", r'name="viewport"\s+content="([^"]+)"'),
    ("title", r"<title>(.*?)</title>"),
    ("description", r'name="description"\s+content="([^"]*)"'),
    ("og:title", r'property="og:title"\s+content="([^"]*)"'),
    ("og:description", r'property="og:description"\s+content="([^"]*)"'),
    ("og:url", r'property="og:url"\s+content="([^"]*)"'),
    ("canonical", r'rel="canonical"\s+href="([^"]*)"'),
]


def head_of(html):
    m = re.search(r"<head[^>]*>(.*?)</head>", html, re.S | re.I)
    return m.group(1) if m else html[:6000]


def check(shell, port):
    r = run("curl -s -m 10 http://127.0.0.1:%s/" % port)
    html = r.stdout or ""
    h = head_of(html)
    problems = []
    vals = {}
    for name, pat in FIELDS:
        m = re.search(pat, h, re.I | re.S)
        v = (m.group(1) if m else "").strip()
        vals[name] = v
        if not v:
            problems.append("%s 缺失" % name)
    # canonical 必须是本机（不能是别人的域名）
    can = vals.get("canonical", "")
    if can:
        m = re.search(r"https?://([^/]+)", can)
        host = m.group(1) if m else can
        if not re.match(r"^(127\.0\.0\.1|localhost)(:\d+)?$", host):
            problems.append("canonical 指向 %s（应为本机）" % host)
    # title 不应出现别人的品牌
    if "laolv.org" in html:
        problems.append("页面出现 laolv.org")
    return vals, problems


def main():
    if not os.path.exists(SRC):
        print("FATAL: 找不到 %s —— BASE 指错了，后续判据一律不算" % SRC)
        return 1

    print("=== G1d · 页面规范（四壳首页 head）===")
    print("  BASE = %s\n" % BASE)

    total = passed = 0
    for shell, svc, inner in SHELLS:
        total += 1
        down(shell)
        up(shell)
        time.sleep(7)
        port = port_of(svc, inner)
        if not port:
            print("  FAIL %-6s 起不来 / 拿不到端口" % shell)
            down(shell)
            continue
        vals, problems = check(shell, port)
        if problems:
            print("  FAIL %-6s %s" % (shell, " · ".join(problems)))
            print("           title=%r canonical=%r" % (vals.get("title", "")[:40], vals.get("canonical", "")[:50]))
        else:
            passed += 1
            print("  PASS %-6s title=%r" % (shell, vals.get("title", "")[:36]))
            print("           desc=%r" % vals.get("description", "")[:44])
            print("           canonical=%s" % vals.get("canonical", ""))
        down(shell)

    print("\n=== 合计 ===")
    print("  %d/%d PASS" % (passed, total))
    print("判决：%s" % ("PASS" if passed == total and total == 4 else "FAIL"))
    return 0 if passed == total and total == 4 else 1


if __name__ == "__main__":
    sys.exit(main())

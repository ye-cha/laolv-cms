#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
批量把 uploads 里的 jpeg/png 转成同名 .webp（原文件保留）

为什么要转：
    JPEG 在网页显示上比 WebP 大 30~50%。文章页两张图 53KB，转完约 25KB。
    163 张被引用的图共 35.7MB，转完大约 15MB。

为什么保留原文件、不改文章内容：
    改数据库正文是不可逆操作（`![](a.jpeg)` 变 `a.webp`，想回滚得逐篇改）。
    这里只新增 .webp 文件，渲染层发现同名 .webp 就用它 —— 删掉 .webp 立刻回到原图。

参数取舍：
    quality=82 是肉眼与体积的平衡点（茶图多为实拍，82 已经看不出块状）。
    PNG 截图带文字，用 88 保清晰。RGBA 保持透明度（很多 logo/示意图是透明底）。
    长边超过 1600 的缩到 1600 —— 正文最宽也就 900px，1600 足够 2x 屏。

用法：
    python tools/to-webp.py [--apply] [--dir data/uploads]
    不带 --apply 只统计不写文件。
"""
import os
import sys
import re
import argparse
from PIL import Image

def target_size(w, h, cap=1600):
    if max(w, h) <= cap:
        return w, h
    k = cap / max(w, h)
    return int(w * k), int(h * k)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default='data/uploads')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--cap', type=int, default=1600)
    args = ap.parse_args()

    files = []
    for root, dirs, fs in os.walk(args.dir):
        for f in fs:
            if re.search(r'\.(jpe?g|png)$', f, re.I):
                files.append(os.path.join(root, f))
    files.sort()

    total_in = total_out = 0
    done = skip = fail = 0
    biggest = []

    for f in files:
        out = os.path.splitext(f)[0] + '.webp'
        size_in = os.path.getsize(f)
        total_in += size_in

        if os.path.exists(out):
            skip += 1
            total_out += os.path.getsize(out)
            continue

        try:
            im = Image.open(f)
            im.load()
        except Exception as e:
            fail += 1
            print('  跳过（不是有效图片）:', f, '|', str(e)[:60])
            continue

        try:
            has_alpha = im.mode in ('RGBA', 'LA', 'PA') or (im.mode == 'P' and 'transparency' in im.info)
            if has_alpha:
                im = im.convert('RGBA')
            else:
                im = im.convert('RGB')

            w, h = target_size(im.width, im.height, args.cap)
            if (w, h) != (im.width, im.height):
                im = im.resize((w, h), Image.LANCZOS)

            q = 88 if f.lower().endswith('.png') else 82
            if args.apply:
                im.save(out, 'WEBP', quality=q, method=6)
                size_out = os.path.getsize(out)
            else:
                # 只估算：写到内存
                import io
                buf = io.BytesIO()
                im.save(buf, 'WEBP', quality=q, method=4)
                size_out = buf.tell()
            total_out += size_out
            done += 1
            if size_in > 300 * 1024:
                biggest.append((size_in, size_out, f))
        except Exception as e:
            fail += 1
            print('  失败:', f, '|', str(e)[:80])

    print()
    print('候选 %d 张：转换 %d，已存在跳过 %d，失败 %d' % (len(files), done, skip, fail))
    print('原始 %.1f MB → WebP %.1f MB（省 %d%%）' % (
        total_in / 1048576, total_out / 1048576,
        round((1 - total_out / max(1, total_in)) * 100)))
    if biggest:
        print('\n最大的几个：')
        for a, b, f in sorted(biggest, reverse=True)[:8]:
            print('  %6.0fKB → %5.0fKB  %s' % (a / 1024, b / 1024, f))
    if not args.apply:
        print('\n（预览模式，没写文件；加 --apply 真正转换）')

if __name__ == '__main__':
    main()

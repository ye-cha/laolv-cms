#!/usr/bin/env python3
"""
把多张 PNG 合成一个多尺寸 favicon.ico（每个尺寸用各自的原始像素）

为什么不用 PIL 的 sizes= 参数：
  那个是从单张源图**缩放**生成所有尺寸。我要的是每档都用专门优化过的图
  （16px 去掉中轴连笔、32/48 保留），缩放会把 16px 那版优化掉。
  ICO 本质上就是个简单容器（ICONDIR + 若干 PNG 数据），直接手工写。

ICO 格式（Vista 之后允许内嵌 PNG，比 BMP 小得多）：
  ICONDIR      6 字节：reserved=0, type=1(图标), count
  ENTRY*count  16 字节：w,h,色数,保留,平面,位深,数据长度,数据偏移
  DATA...      每档的 PNG 原始字节

用法：python tools/mkico.py out.ico 16.png 32.png 48.png
"""
import struct
import sys
from pathlib import Path


def build_ico(out_path, png_paths):
    entries = []
    blobs = []
    offset = 6 + 16 * len(png_paths)

    for p in png_paths:
        data = Path(p).read_bytes()
        # 从 PNG 的 IHDR 读宽高（偏移 16,20），比再开一次 PIL 快也少依赖
        w = struct.unpack('>I', data[16:20])[0]
        h = struct.unpack('>I', data[20:24])[0]
        # 256 在 ICO 里用 0 表示
        entries.append((w, h, len(data), offset))
        blobs.append(data)
        offset += len(data)

    with open(out_path, 'wb') as f:
        f.write(struct.pack('<HHH', 0, 1, len(entries)))
        for (w, h, size, off) in entries:
            f.write(struct.pack('<BBBBHHII',
                                0 if w >= 256 else w,
                                0 if h >= 256 else h,
                                0, 0, 1, 32, size, off))
        for b in blobs:
            f.write(b)
    return [(e[0], e[1], e[2]) for e in entries]


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    info = build_ico(sys.argv[1], sys.argv[2:])
    print('ico 已写入', sys.argv[1])
    for w, h, size in info:
        print(f'  {w}x{h}  {size}B')

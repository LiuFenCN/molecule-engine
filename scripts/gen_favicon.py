# -*- coding: utf-8 -*-
"""生成「六分link」站点 favicon / PWA 图标。

设计：深蓝紫渐变圆角方块 + 白色双环链接符（∞ 形链环意象）+ 中心点。
小尺寸下只保留链接符本体，不画文字，保证 16px 仍可辨识。
"""
import os
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)))
NAVC = r"F:\work\web\blogyinqin\public\navcathi"
PUB = r"F:\work\web\blogyinqin\public"

# 品牌渐变（与导航站 accent / 液态玻璃蓝紫一致）
C1 = (56, 118, 246)    # #3876F6
C2 = (124, 77, 255)    # #7C4DFF
C3 = (34, 211, 238)    # #22D3EE


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, c1=C1, c2=C2):
    """对角线性渐变底"""
    img = Image.new("RGB", (size, size), c1)
    d = ImageDraw.Draw(img)
    for y in range(size):
        for_x = y / max(1, size - 1)
        d.line([(0, y), (size, y)], fill=lerp(c1, c2, for_x))
    return img


def rounded_mask(size, radius_ratio=0.235):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1],
                                        radius=int(size * radius_ratio), fill=255)
    return m


def draw_link(d, S, color=(255, 255, 255), alpha=255):
    """双环链条：两个 45° 斜置的圆角方环交叠，形成「链接」意象。"""
    w = max(2, int(S * 0.085))          # 环线宽
    side = S * 0.40                     # 单环边长
    r = side * 0.34                     # 圆角半径
    cy = S * 0.5
    off = S * 0.135                     # 两环中心偏移

    for cx in (S * 0.5 - off, S * 0.5 + off):
        box = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(box).rounded_rectangle(
            [cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2],
            radius=r, outline=color + (alpha,), width=w)
        box = box.rotate(45, resample=Image.BICUBIC, center=(cx, cy))
        d._image.alpha_composite(box)



def build(size, with_glow=True):
    base = gradient(size)
    # 右上角青色光晕，增加层次（小尺寸下会自然融合，不影响辨识）
    if with_glow and size >= 64:
        glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        rr = size * 0.42
        gd.ellipse([size * 0.62 - rr, -rr * 0.45, size * 0.62 + rr, rr * 1.55],
                   fill=C3 + (76,))
        base = Image.alpha_composite(base.convert("RGBA"), glow.filter(ImageFilter.GaussianBlur(size * 0.09)))

    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw_link(ImageDraw.Draw(layer), size)
    # 轻微投影，保证白环在浅色底上也立得住
    if with_glow:
        sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        sh.paste((10, 16, 40, 96), (0, int(size * 0.022)), layer.split()[3])
        base = Image.alpha_composite(base.convert("RGBA"), sh.filter(ImageFilter.GaussianBlur(size * 0.028)))

    base = Image.alpha_composite(base, layer)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(base, (0, 0), rounded_mask(size))
    return out


targets = [
    (os.path.join(NAVC, "favicon.png"), 512),
    (os.path.join(PUB, "favicon.png"), 512),
    (os.path.join(PUB, "icon-192.png"), 192),
    (os.path.join(PUB, "icon-512.png"), 512),
    (os.path.join(PUB, "apple-touch-icon.png"), 180),
]

master = None
for path, size in targets:
    img = build(size)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, "PNG", optimize=True)
    print("wrote", path, size)
    if size == 512 and "navcathi" in path:
        master = img

# 16/32/48 小尺寸（浏览器标签页实际使用）
ico_base = build(256)
ico_base.save(os.path.join(PUB, "favicon.ico"),
              format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("wrote favicon.ico")
ico_base.resize((256, 256), Image.LANCZOS).save(os.path.join(NAVC, "favicon.ico"), format="ICO",
                                                 sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
print("wrote navcathi/favicon.ico")

# 预览图（用于交付展示）
prev = Image.new("RGBA", (560, 200), (245, 246, 250, 255))
for i, s in enumerate([16, 32, 48, 128, 180]):
    im = build(s)
    prev.paste(im, (24 + i * 108, 100 - s // 2), im)
prev.convert("RGB").save(os.path.join(OUT, "favicon_preview.png"))
print("wrote preview")

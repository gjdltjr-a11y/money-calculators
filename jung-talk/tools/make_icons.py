"""정부동산 사내 메신저 — 앱 아이콘 생성 (PWA용 PNG + SVG)."""
from PIL import Image, ImageDraw

S = 1024  # supersample


def gradient(size, top, bot):
    img = Image.new("RGBA", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
        d.line([(0, y), (size, y)], fill=c)
    return img


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def make(size, maskable=False):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bg = gradient(S, (27, 86, 164), (12, 38, 74))
    if maskable:
        img.paste(bg, (0, 0))
        scale = 0.66  # 안전 영역 안쪽
    else:
        img.paste(bg, (0, 0), rounded_mask(S, int(S * 0.22)))
        scale = 0.78

    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    # 확대/축소 기준으로 그리기 (중앙 정렬)
    def P(x, y):
        cx = cy = S / 2
        return (cx + (x - cx) * scale, cy + (y - cy) * scale)

    def R(box):
        p1, p2 = P(box[0], box[1]), P(box[2], box[3])
        return p1[0], p1[1], p2[0], p2[1]

    # 말풍선 본체 (흰색, 둥근 사각형)
    bx1, by1, bx2, by2 = R((196, 250, 828, 690))
    radius = int(150 * scale)
    d.rounded_rectangle([bx1, by1, bx2, by2], radius=radius, fill=(255, 255, 255, 255))

    # 꼬리 (왼쪽 아래)
    tail = [P(300, 640), P(330, 830), P(480, 660)]
    d.polygon(tail, fill=(255, 255, 255, 255))

    # 점 3개 (네이비)
    dot_r = int(46 * scale)
    cy = (by1 + by2) / 2
    for x in (365, 512, 659):
        px, py = P(x, 470)
        d.ellipse([px - dot_r, py - dot_r, px + dot_r, py + dot_r], fill=(18, 48, 92, 255))

    # 오른쪽 위 강조 배지 (파랑)
    br = int(74 * scale)
    ex, ey = P(812, 268)
    d.ellipse([ex - br, ey - br, ex + br, ey + br], fill=(59, 130, 246, 255))
    d.ellipse([ex - br, ey - br, ex + br, ey + br], outline=(255, 255, 255, 255), width=int(14 * scale))

    img.alpha_composite(layer)
    return img.resize((size, size), Image.LANCZOS)


make(512).save("icons/icon-512.png")
make(192).save("icons/icon-192.png")
make(180).save("icons/icon-180.png")
make(512, maskable=True).save("icons/icon-maskable-512.png")
make(512).resize((48, 48), Image.LANCZOS).save("icons/favicon-48.png")

svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#1b56a4"/><stop offset="1" stop-color="#0c264a"/></linearGradient></defs>
<rect width="512" height="512" rx="113" fill="url(#g)"/>
<rect x="98" y="125" width="316" height="220" rx="75" fill="#fff"/>
<path d="M150 320 L165 415 L240 330 Z" fill="#fff"/>
<circle cx="182" cy="235" r="23" fill="#12305c"/>
<circle cx="256" cy="235" r="23" fill="#12305c"/>
<circle cx="330" cy="235" r="23" fill="#12305c"/>
<circle cx="406" cy="134" r="37" fill="#3b82f6" stroke="#fff" stroke-width="7"/>
</svg>
"""
open("icons/favicon.svg", "w", encoding="utf-8").write(svg)
print("icons done")

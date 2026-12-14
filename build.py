#!/usr/bin/env python3
"""머니계산소 배포 빌드 — 설정 한 곳(site.config.json)에서 주소·연락처·AdSense 값을 반영한다.

    python3 build.py --base-url https://아이디.github.io/money-calculators \
                     --email 문의주소@example.com \
                     --adsense ca-pub-1234567890123456

인자 없이 실행하면 site.config.json 의 현재 값으로 다시 빌드한다.
- sitemap.xml, robots.txt, ads.txt(게시자 ID가 있을 때)를 새로 쓴다
- 각 HTML 의 canonical 주소를 절대 URL 로 바꾼다
- contact.html 의 문의 주소를 바꾼다
- assets/js/config.js 를 다시 쓴다
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "site.config.json"
PAGES = {
    "index.html": "",
    "jeonse.html": "jeonse.html",
    "vat.html": "vat.html",
    "salary.html": "salary.html",
    "fortune.html": "fortune.html",
    "about.html": "about.html",
    "privacy.html": "privacy.html",
    "contact.html": "contact.html",
    "free/checklist.html": "free/checklist.html",
}
# 계산기 페이지는 검색 유입을 노리므로 우선순위를 높게 준다
CALC_PAGES = {"jeonse.html", "vat.html", "salary.html", "fortune.html"}
FREE_PAGES = {"free/checklist.html"}
PLACEHOLDER_EMAIL = "hello@your-domain.com"
PLACEHOLDER_BASE = "https://your-domain.example"


def load_config():
    with CONFIG_PATH.open(encoding="utf-8") as fh:
        return json.load(fh)


def save_config(cfg):
    with CONFIG_PATH.open("w", encoding="utf-8") as fh:
        json.dump(cfg, fh, ensure_ascii=False, indent=2)
        fh.write("\n")


def write_config_js(cfg):
    slots = cfg.get("adsenseSlots") or {}
    body = {
        "siteName": cfg.get("siteName", "머니계산소"),
        "baseUrl": cfg.get("baseUrl", ""),
        "contactEmail": cfg.get("contactEmail", ""),
        "adsenseClient": cfg.get("adsenseClient", ""),
        "adsenseSlots": {
            "top": slots.get("top", ""),
            "mid": slots.get("mid", ""),
            "bottom": slots.get("bottom", ""),
        },
        "affiliateSlots": cfg.get("affiliateSlots") or {},
        "updated": cfg.get("updated", ""),
    }
    text = "/* config.js — build.py 가 site.config.json 으로 생성합니다. 직접 고쳐도 되지만 다음 빌드에서 덮어씁니다. */\n"
    text += "window.SITE_CONFIG = " + json.dumps(body, ensure_ascii=False, indent=2) + ";\n"
    (ROOT / "assets" / "js" / "config.js").write_text(text, encoding="utf-8")


def write_sitemap(cfg):
    base = (cfg.get("baseUrl") or "").rstrip("/") or PLACEHOLDER_BASE
    lastmod = cfg.get("updated", "2026-12-09")
    entries = []
    for rel, path in PAGES.items():
        loc = base + ("/" if path == "" else "/" + path)
        if path == "":
            priority, changefreq = "1.0", "weekly"
        elif rel in CALC_PAGES:
            priority, changefreq = "0.9", "monthly"
        elif rel in FREE_PAGES:
            priority, changefreq = "0.6", "monthly"
        elif rel == "about.html":
            priority, changefreq = "0.5", "yearly"
        else:
            priority, changefreq = "0.4", "yearly"
        entries.append(
            "  <url>\n"
            f"    <loc>{loc}</loc>\n"
            f"    <lastmod>{lastmod}</lastmod>\n"
            f"    <changefreq>{changefreq}</changefreq>\n"
            f"    <priority>{priority}</priority>\n"
            "  </url>"
        )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(entries)
        + "\n</urlset>\n"
    )
    (ROOT / "sitemap.xml").write_text(xml, encoding="utf-8")
    return base


def write_robots(base):
    text = f"User-agent: *\nAllow: /\n\nSitemap: {base}/sitemap.xml\n"
    (ROOT / "robots.txt").write_text(text, encoding="utf-8")


def write_ads_txt(cfg):
    client = (cfg.get("adsenseClient") or "").strip()
    path = ROOT / "ads.txt"
    if not client:
        if path.exists():
            path.unlink()
        return None
    pub = client.replace("ca-", "")  # ca-pub-… → pub-…
    path.write_text(f"google.com, {pub}, DIRECT, f08c47fec0942fa0\n", encoding="utf-8")
    return pub


ADSENSE_BLOCK_RE = re.compile(r"\n?<!-- adsense:start -->.*?<!-- adsense:end -->\n?", re.S)


def adsense_head_block(cfg):
    """<head> 에 들어갈 AdSense 소유권 확인용 메타 태그 + 로더 스니펫.

    메타 태그(google-adsense-account)는 사이트 소유권 확인에, 스니펫은 광고 게재에 쓴다.
    게시자 ID가 없으면 빈 문자열을 돌려주어 기존 블록을 지운다.
    """
    client = (cfg.get("adsenseClient") or "").strip()
    if not client:
        return ""
    return (
        "<!-- adsense:start -->\n"
        f'<meta name="google-adsense-account" content="{client}">\n'
        f'<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client={client}" crossorigin="anonymous"></script>\n'
        "<!-- adsense:end -->"
    )


def rewrite_pages(cfg, base):
    email = (cfg.get("contactEmail") or "").strip()
    adsense = adsense_head_block(cfg)
    changed = []
    for rel, path in PAGES.items():
        fp = ROOT / rel
        html = fp.read_text(encoding="utf-8")
        original = html
        # AdSense 확인 태그·스니펫 (있으면 교체, 없으면 </head> 앞에 삽입)
        if adsense:
            if ADSENSE_BLOCK_RE.search(html):
                html = ADSENSE_BLOCK_RE.sub("\n" + adsense + "\n", html, count=1)
            else:
                html = html.replace("</head>", adsense + "\n</head>", 1)
        else:
            html = ADSENSE_BLOCK_RE.sub("", html)
        # canonical — 주소 미설정 시에는 상대 경로로 둔다
        has_base = bool((cfg.get("baseUrl") or "").strip())
        canon = (base + ("/" if path == "" else "/" + path)) if has_base else ("/" + path)
        html = re.sub(r'(<link rel="canonical" href=")[^"]*(")', r"\g<1>" + canon + r"\g<2>", html, count=1)
        # 문의 주소
        if email:
            html = html.replace(PLACEHOLDER_EMAIL, email)
        fp.write_text(html, encoding="utf-8")
        if html != original:
            changed.append(rel)
    return changed


def main():
    ap = argparse.ArgumentParser(description="머니계산소 빌드")
    ap.add_argument("--base-url", help="사이트 주소 (예: https://id.github.io/money-calculators)")
    ap.add_argument("--email", help="문의 수신 이메일")
    ap.add_argument("--adsense", help="AdSense 게시자 ID (ca-pub-… 16자리)")
    ap.add_argument("--slot-top")
    ap.add_argument("--slot-mid")
    ap.add_argument("--slot-bottom")
    args, _unknown = ap.parse_known_args()

    cfg = load_config()
    if args.base_url:
        cfg["baseUrl"] = args.base_url.strip().rstrip("/")
    if args.email:
        cfg["contactEmail"] = args.email.strip()
    if args.adsense:
        cfg["adsenseClient"] = args.adsense.strip()
    slots = cfg.setdefault("adsenseSlots", {})
    for key in ("top", "mid", "bottom"):
        value = getattr(args, f"slot_{key}")
        if value:
            slots[key] = value.strip()

    client = (cfg.get("adsenseClient") or "").strip()
    if client and not re.fullmatch(r"ca-pub-\d{16}", client):
        sys.exit(f"AdSense 게시자 ID 형식이 아닙니다: {client} (ca-pub- + 16자리 숫자)")

    save_config(cfg)
    write_config_js(cfg)
    base = write_sitemap(cfg)
    write_robots(base)
    pub = write_ads_txt(cfg)
    changed = rewrite_pages(cfg, base)

    print("빌드 완료")
    print(f"  사이트 주소 : {base}")
    print(f"  문의 이메일 : {cfg.get('contactEmail') or '(미설정 — contact.html 기본 주소 사용)'}")
    print(f"  AdSense     : {client or '(미설정 — 광고 슬롯은 비어 있는 상태로 표시)'}")
    if pub:
        print(f"  ads.txt     : google.com, {pub}, DIRECT, f08c47fec0942fa0")
    print(f"  갱신한 페이지: {', '.join(changed) if changed else '없음'}")

    warnings = []
    if not cfg.get("baseUrl"):
        warnings.append("baseUrl 이 비어 있어 sitemap·canonical 이 예시 주소입니다. 배포 후 --base-url 로 다시 빌드하세요.")
    if not cfg.get("contactEmail"):
        warnings.append("contactEmail 이 비어 있어 문의 페이지에 예시 주소가 남아 있습니다.")
    for w in warnings:
        print("  ! " + w)


if __name__ == "__main__":
    main()

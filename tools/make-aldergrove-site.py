#!/usr/bin/env python3
"""Generate the fictional Alder Grove example site (the demo's host site) from data/raw.json.

Usage: python3 tools/make-aldergrove-site.py
Writes the static site next to wrangler.jsonc in build/aldergrove-site/public/ (Worker `aldergrove`).
The page text lives in data/raw.json; the org handbook in org/aldergrove/shelter-handbook.md. Set ALDERGROVE_OUT to choose the output directory.
"""
import html
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RAW = os.path.join(ROOT, "data", "raw.json")
OUT = os.environ.get("ALDERGROVE_OUT", os.path.join(os.path.dirname(ROOT), "aldergrove-site", "public"))

CSS = """
@font-face{font-family:'Figtree';src:url('/fonts/figtree-var-latin.woff2') format('woff2');font-weight:400 700;font-style:normal;font-display:swap}
@font-face{font-family:'Literata';src:url('/fonts/literata-var-latin.woff2') format('woff2');font-weight:400 600;font-style:normal;font-display:swap}
@font-face{font-family:'Literata';src:url('/fonts/literata-var-italic-latin.woff2') format('woff2');font-weight:400 600;font-style:italic;font-display:swap}
:root{--bg:#F2F6EF;--surface:#FBFDFA;--ink:#112C1D;--body:#2A4A37;--muted:#4F6E5B;--line:rgba(17, 44, 29,.14);--green:#1E5C38;--mint:#DCEEDF}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--body);font:16px/1.65 'Figtree',-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--green)}
.wrap{max-width:880px;margin:0 auto;padding:0 22px}
header.top{padding:20px 0;border-bottom:1px solid var(--line);background:rgba(251, 253, 250,.7)}
header.top .wrap{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);font-weight:700;font-size:20px}
.brand .mark{flex:none;width:34px;height:34px;border-radius:10px;background:var(--green);color:#F2F6EF;display:grid;place-items:center;font:700 13px/1 sans-serif;letter-spacing:.04em}
.suburb{font-size:12px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted)}
.call{margin-left:auto;background:var(--ink);color:#fff;text-decoration:none;padding:9px 14px;border-radius:999px;font-size:13px;font-weight:700}
nav.main{padding:14px 0;border-bottom:1px solid var(--line);font-size:14px}
nav.main a{text-decoration:none;color:var(--body)}
nav.main a:hover{color:var(--green);text-decoration:underline}
nav.main a.on{color:var(--green);font-weight:700}
main{padding:34px 0 40px}
h1{font-family:'Literata',Georgia,serif;font-weight:600;font-size:clamp(28px,4vw,40px);line-height:1.08;letter-spacing:-.02em;color:var(--ink);margin:0 0 18px;max-width:22ch}
h3{font-family:'Literata',Georgia,serif;font-weight:600;font-size:19px;color:var(--ink);margin:26px 0 6px}
p{margin:0 0 14px;max-width:68ch}
ul{margin:0 0 16px;padding-left:20px;max-width:68ch}
li{margin-bottom:6px}
footer.foot{border-top:1px solid var(--line);padding:22px 0 40px;font-size:13px;color:var(--muted)}
footer.foot p{max-width:70ch}
"""

NAV = [
    ("", "Home"), ("crisis-line", "Crisis line"), ("shelter", "Shelter"), ("get-help", "Get help"),
    ("counseling", "Counseling"), ("legal-advocacy", "Legal help"), ("support-groups", "Groups"),
    ("technology-safety", "Tech safety"), ("faq", "FAQ"), ("contact", "Contact"), ("about", "About"),
]


def slug(url):
    path = re.sub(r"^https?://[^/]+", "", url)
    return path.strip("/")


def body_html(text, title):
    out, in_ul = [], False
    for line in [l.strip() for l in text.strip().split("\n") if l.strip()][1:]:
        if line.startswith("- "):
            if not in_ul:
                out.append("<ul>"); in_ul = True
            out.append("<li>" + html.escape(line[2:]) + "</li>")
            continue
        if in_ul:
            out.append("</ul>"); in_ul = False
        if line.endswith("?") and len(line) < 100:
            out.append("<h3>" + html.escape(line) + "</h3>")
        else:
            out.append("<p>" + html.escape(line) + "</p>")
    if in_ul:
        out.append("</ul>")
    return "\n".join(out)


def page_html(p, cur):
    lines = [l.strip() for l in p["text"].strip().split("\n") if l.strip()]
    title = lines[0] if lines else p["title"]
    nav = "".join(
        f'<a href="/{s}/" class="on">{n}</a>' if s == cur else f'<a href="/{s}/">{n}</a>'
        for s, n in NAV
    )
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(p['title'])}</title>
<style>{CSS}</style>
<link rel="preload" href="/fonts/literata-var-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/figtree-var-latin.woff2" as="font" type="font/woff2" crossorigin>
</head>
<body>
<header class="top"><div class="wrap">
  <a class="brand" href="/"><span class="mark">AG</span><span>Alder Grove <span class="suburb">· Alder Valley, Connecticut</span></span></a>
  <a class="call" href="tel:+18605550140">24/7 · 860-555-0140</a>
</div></header>
<nav class="main"><div class="wrap" style="display:flex;gap:6px 16px;flex-wrap:wrap">{nav}</div></nav>
<main><div class="wrap">
<h1>{html.escape(title)}</h1>
{body_html(p['text'], title)}
</div></main>
<footer class="foot"><div class="wrap">
<p><strong>Alder Grove</strong> · 214 Larkspur Avenue, Alder Valley, CT 06000 · 24-hour crisis line (860) 555-0140 · office (860) 555-0132</p>
<p>Alder Grove is a fictional example program, written to demonstrate PrivateLantern. <a href="https://privatelantern.com/">privatelantern.com</a></p>
</div></footer>
<script src="https://demo.privatelantern.com/c/aldergrove.js" async></script>
</body>
</html>"""


def main():
    raw = json.load(open(RAW, encoding="utf-8"))
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT, exist_ok=True)
    for p in raw:
        s = slug(p["url"])
        d = os.path.join(OUT, s) if s else OUT
        os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(page_html(p, s))
    shutil.copytree(os.path.join(ROOT, "static", "fonts"), os.path.join(OUT, "fonts"))
    open(os.path.join(OUT, "404.html"), "w", encoding="utf-8").write("<!doctype html><h1>Not found</h1>")
    print("wrote", OUT)


if __name__ == "__main__":
    main()

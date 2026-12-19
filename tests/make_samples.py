# 動作確認用の EPUB を作る: python make_samples.py <出力先>
# 縦書き小説 / 横書きの本(EPUB2) / 漫画(固定レイアウト) / 宣言のない漫画 / 壊れた本 / DRM付き
import io
import sys
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
CONTAINER = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
NS = 'xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"'


def img(text, w=900, h=1300, color="#ddd", fmt="JPEG"):
    im = Image.new("RGB", (w, h), color)
    d = ImageDraw.Draw(im)
    d.rectangle((10, 10, w - 11, h - 11), outline="red", width=8)
    d.text((w / 2, h / 2), text, fill="black", font_size=160, anchor="mm")
    b = io.BytesIO()
    im.save(b, fmt)
    return b.getvalue()


def page(body, css="", head=""):
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html {NS}><head><title>t</title>{css and "<link rel=stylesheet href=style.css />".replace("stylesheet", chr(34) + "stylesheet" + chr(34)).replace("style.css", chr(34) + css + chr(34))}{head}</head><body>{body}</body></html>'


def opf(title, items, spine, meta="", sattr=""):
    return f'<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">urn:x:{title}</dc:identifier><dc:title>{title}</dc:title><dc:creator>試験 著者</dc:creator>{meta}</metadata><manifest>{items}</manifest><spine {sattr}>{spine}</spine></package>'


def write(name, files):
    with zipfile.ZipFile(out / name, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("mimetype", "application/epub+zip", zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", CONTAINER)
        for k, v in files.items():
            z.writestr(k if k.startswith("META") else "OEBPS/" + k, v)


X = "application/xhtml+xml"
item = lambda i, h, t=X, p="": f'<item id="{i}" href="{h}" media-type="{t}" properties="{p}"/>'.replace(' properties=""', "")
ref = lambda i, p="": f'<itemref idref="{i}" properties="{p}"/>'.replace(' properties=""', "")

# --- 縦書き小説(進む向きの指定なし。章の途中の見出しにも目次がある) ---
para = "<ruby>吾輩<rt>わがはい</rt></ruby>は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。<span class='tcy'>12</span>月の薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。「ここで始めて人間というものを見た。」"
files = {"style.css": "html{-epub-writing-mode:vertical-rl}body{margin:5%;line-height:1.8;font-family:serif}.tcy{-epub-text-combine:horizontal}h1{font-size:1.8em}p{text-indent:1em;margin:0}",
         "cover.jpg": img("表紙", color="#b7cdd6"), "fig.png": img("挿絵", 1400, 700, "#eee", "PNG"),
         "cover.xhtml": page('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="0 0 900 1300" preserveAspectRatio="none"><image width="900" height="1300" xlink:href="cover.jpg"/></svg>')}
items, spine, nav = item("cv", "cover.xhtml") + item("css", "style.css", "text/css") + item("ci", "cover.jpg", "image/jpeg", "cover-image") + item("fi", "fig.png", "image/png"), ref("cv"), ""
for c in range(1, 9):
    ps = "".join(f"<p>【{c}-{i}】{para}</p>" + ("<div><img src='fig.png' alt=''/></div>" if i == 20 else "") + (f"<h2 id='mid'>{c}章の中見出し</h2>" if i == 30 else "") for i in range(60))
    extra = "<p><a id='jump' href='c3.xhtml#mid'>三章の中見出しへ</a>&nbsp;<a href='https://example.com/'>外部</a></p>" if c == 1 else ""
    files[f"c{c}.xhtml"] = page(f"<h1>第{c}章 猫の話</h1>{extra}{ps}", "style.css")
    items += item(f"c{c}", f"c{c}.xhtml")
    spine += ref(f"c{c}")
    nav += f'<li><a href="c{c}.xhtml">第{c}章 猫の話</a><ol><li><a href="c{c}.xhtml#mid">中見出し</a></li></ol></li>'
files["yoko.xhtml"] = page("<h1>奥付</h1>" + "<p>横書きの奥付ページです。縦書きの本に混ざっています。</p>" * 60)
items += item("yk", "yoko.xhtml") + item("nav", "nav.xhtml", X, "nav")
spine += ref("yk")
files["nav.xhtml"] = page(f'<nav epub:type="toc"><ol>{nav}<li><a href="yoko.xhtml">奥付</a></li></ol></nav>')
files["content.opf"] = opf("縦書きの小説", items, spine)
write("tate.epub", files)

# --- 横書き EPUB2(NCX、Shift_JIS、壊れた XHTML、px 指定、表、コード、スクリプト) ---
eng = "The quick brown fox jumps over the lazy dog, and then considers the nature of typography. "
files = {"s t.css": "body{font-size:14px;width:600px;margin:40px auto}pre{background:#eee}"}
items, spine, ncx = item("css", "s%20t.css", "text/css") + item("ncx", "toc.ncx", "application/x-dtbncx+xml"), "", ""
for c in range(1, 7):
    body = f"<h1 id='a'>Chapter {c}</h1>" + "".join(f"<p>[{c}-{i}] {eng * 4}</p>" for i in range(40))
    body += "<pre>" + "x = 1  # very long line " * 20 + "</pre><table border='1'><tr><td>a</td><td>b</td></tr></table>"
    if c == 2: body += "<script>parent.document.title='HACKED';document.body.innerHTML='HACKED'</script><img src='x' onerror=\"parent.HACKED=1\"/>"
    t = page(body, "s%20t.css")
    if c == 3: t = t.replace("<p>[3-5]", "<p><b>[3-5] 閉じ忘れ & 生の記号<a id='z'/>")
    files[f"ch{c}.html"] = t.replace("UTF-8", "Shift_JIS").replace("[4-1]", "日本語の章").encode("cp932") if c == 4 else t
    items += item(f"c{c}", f"ch{c}.html")
    spine += ref(f"c{c}")
    ncx += f'<navPoint id="n{c}"><navLabel><text>Chapter&nbsp;{c}</text></navLabel><content src="ch{c}.html#a"/></navPoint>'
files["toc.ncx"] = f'<?xml version="1.0"?><!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd"><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>{ncx}</navMap></ncx>'
files["content.opf"] = opf("横書きの本", items, spine, sattr='toc="ncx"')
write("yoko.epub", files)


# --- 漫画 ---
def manga(name, title, fixed):
    files, items, spine = {}, "", ""
    for i in range(1, 25):
        wide = i == 10
        w, h = (1800, 1300) if wide else (900, 1300)
        files[f"i/{i}.jpg"] = img(str(i), w, h, "#e8e4d8" if i % 2 else "#d8e4e8")
        head = f'<meta name="viewport" content="width={w}, height={h}"/>' if fixed else ""
        files[f"p{i}.xhtml"] = page(f'<div><img src="i/{i}.jpg" alt=""/></div>', head=head)
        items += item(f"i{i}", f"i/{i}.jpg", "image/jpeg") + item(f"p{i}", f"p{i}.xhtml")
        side = "" if not fixed or i == 1 or wide else "page-spread-right" if (i % 2 == 0) == (i < 10) else "page-spread-left"
        spine += ref(f"p{i}", side)
    meta = '<meta property="rendition:layout">pre-paginated</meta>' if fixed else ""
    files["content.opf"] = opf(title, items, spine, meta, 'page-progression-direction="rtl"')
    write(name, files)


manga("manga.epub", "固定レイアウトの漫画", True)
manga("manga2.epub", "宣言のない漫画", False)

# --- 開けない本 ---
(out / "broken.epub").write_bytes(b"this is not a zip" * 100)
write("drm.epub", {"content.opf": opf("DRM", item("a", "a.xhtml"), ref("a")), "a.xhtml": "xx",
                   "META-INF/encryption.xml": '<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OEBPS/a.xhtml"/></CipherData></EncryptedData></encryption>'})
print(*sorted(p.name for p in out.iterdir()))

# --- 目次のない本(見出しタグあり/「第◯章」の行だけ/区切りの手がかりなし) ---
def notoc(name, title, bodies):
    files = {"style.css": "html{writing-mode:vertical-rl}.big{font-size:1.6em}"}
    items, spine = item("css", "style.css", "text/css"), ""
    for i, b in enumerate(bodies):
        files[f"t{i}.xhtml"] = page(b, "style.css")
        items += item(f"t{i}", f"t{i}.xhtml")
        spine += ref(f"t{i}")
    files["content.opf"] = opf(title, items, spine)
    write(name, files)


text = "".join(f"<p>{para}</p>" for _ in range(25))
notoc("notoc_h.epub", "見出しタグの本", [f"<h1><ruby>第{i}章<rt>だい</rt></ruby>　旅</h1>{text}<h2>その{i}の二</h2>{text}" for i in range(1, 5)])
notoc("notoc_p.epub", "章の行だけの本", [
    "<p>目次</p>" + "".join(f"<p>第{k}章　あらすじ</p>" for k in "一二三四五六"),
    f"<p>プロローグ</p>{text}<p>第一章　出発</p>{text}<p>第一章のことを思い出した。</p>{text}",
    f"<p>第二章　山の中</p>{text}<p class='big'>雨の夜</p>{text}<p>「第三章」</p>{text}",
    f"<p>第三章</p>{text}<p>あとがき</p>{text}"])
notoc("notoc_none.epub", "手がかりのない本", [f"<p>{i}番目の書き出しの文です。</p>{text}" for i in range(1, 4)])

# --- 同じ名前の本(巻数違いと、題名が完全に同じもの) ---
for name, title in (("s1", "猫の旅 1"), ("s2", "猫の旅 第2巻 出会いの町"), ("s10", "猫の旅 10"), ("same_a", "同じ題名の本"), ("same_b", "同じ題名の本")):
    write(f"{name}.epub", {"cover.jpg": img(name, color="#b7cdd6"), "t.xhtml": page(f"<h1>{name}</h1>{text}"),
                           "content.opf": opf(title, item("ci", "cover.jpg", "image/jpeg", "cover-image") + item("t", "t.xhtml"), ref("t"))})

# --- 解析を長引かせる細工をした本 ---
evil = {"content.opf": opf("細工", "".join(item(f"e{i}", f"e{i}.xhtml") for i in range(5)), "".join(ref(f"e{i}") for i in range(5)))}
for i, junk in enumerate(("<!--", "<title>", "<meta ", "<a '", "<img src='")):
    evil[f"e{i}.xhtml"] = page("<p>ok</p>" + junk * 300000)
write("evil.epub", evil)

# --- 大きな本: 長編(約180万字・120章)と 300ページの漫画 ---
files, items, spine = {"style.css": "html{writing-mode:vertical-rl}"}, item("css", "style.css", "text/css"), ""
for c in range(120):
    files[f"c{c}.xhtml"] = page(f"<h1>{c}</h1>" + "".join(f"<p>{i}{para}</p>" for i in range(130)), "style.css")
    items += item(f"c{c}", f"c{c}.xhtml")
    spine += ref(f"c{c}")
files["content.opf"] = opf("長編", items, spine)
write("big.epub", files)
noise = Image.effect_noise((1600, 2300), 60).convert("RGB")
b = io.BytesIO(); noise.save(b, "JPEG", quality=85)
files, items, spine = {}, "", ""
for c in range(300):
    files[f"{c}.jpg"], files[f"p{c}.xhtml"] = b.getvalue(), page(f'<img src="{c}.jpg"/>')
    items += item(f"i{c}", f"{c}.jpg", "image/jpeg") + item(f"p{c}", f"p{c}.xhtml")
    spine += ref(f"p{c}")
files["content.opf"] = opf("大きな漫画", items, spine, sattr='page-progression-direction="rtl"')
write("bigmanga.epub", files)

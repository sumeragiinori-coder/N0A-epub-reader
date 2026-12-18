# アイコン生成: 角を折ったページ
from pathlib import Path
from PIL import Image, ImageDraw

im = Image.new("RGBA", (1024, 1024))
d = ImageDraw.Draw(im)
d.rounded_rectangle((90, 40, 934, 984), 80, fill="#b7c7e6")
d.polygon([(200, 130), (640, 130), (824, 314), (824, 894), (200, 894)], fill="#fbfcfa")
d.polygon([(640, 130), (640, 314), (824, 314)], fill="#d9a85b")
for y in (430, 540, 650, 760):
    d.rounded_rectangle((300, y, 724, y + 34), 17, fill="#c9d1e2")
im.resize((256, 256), Image.LANCZOS).save(Path(__file__).with_name("app.ico"), sizes=[(x, x) for x in (16, 24, 32, 48, 64, 128, 256)])

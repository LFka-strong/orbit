"""Собирает terminal.html из src/. Запуск из папки проекта: python build.py"""
import base64
import os
from pathlib import Path
R = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: open(os.path.join(R, "src", n), encoding="utf-8").read().strip("\n") + "\n"
lib = rd("vendor/lightweight-charts.standalone.production.js")
assert "</script" not in lib.lower()

def background(name):
    for ext, mime in (("webp", "webp"), ("png", "png"), ("jpg", "jpeg"), ("svg", "svg+xml")):
        path = Path(R, "src", "cards", name + "." + ext)
        if path.is_file():
            return "data:image/" + mime + ";base64," + base64.b64encode(path.read_bytes()).decode("ascii")
    raise FileNotFoundError(name)

cards = rd("trade-card.js").replace("@PROFIT@", background("profit")).replace("@LOSS@", background("loss"))
page = (rd("head.html").rstrip("\n").removesuffix("<script>")
        + "<script>\n" + lib + "</script>\n<script>\n"
        + rd("feed.js") + rd("core.js") + rd("stats.js") + cards + rd("ui.js") + rd("accounts.js") + rd("telegram.js")
        + "const Chart=(()=>{\n" + rd("indicators.js") + rd("chart.js") + rd("chart-height.js") + rd("chart-price-touch.js") + rd("draw.js")
        + "return {start,sync,reset,stale,redraw,precision:precisionOf,loading:on=>{$('loadNote').hidden=!on},show(){full=true;sync();redraw()},leaveFull(){if(isFull())setFull(false)}};\n})();\n" + rd("boot.js") + "</script>\n</body>\n</html>\n")
open(os.path.join(R, "terminal.html"), "w", encoding="utf-8", newline="\n").write(page)
print(len(page.encode()), "terminal.html")

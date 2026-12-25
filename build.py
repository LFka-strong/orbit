"""Собирает terminal.html из src/. Запуск из папки проекта: python build.py"""
import os
R = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: open(os.path.join(R, "src", n), encoding="utf-8").read().strip("\n") + "\n"
lib = rd("vendor/lightweight-charts.standalone.production.js")
assert "</script" not in lib.lower()
page = (rd("head.html").rstrip("\n").removesuffix("<script>")
        + "<script>\n" + lib + "</script>\n<script>\n"
        + rd("feed.js") + rd("core.js") + rd("stats.js") + rd("ui.js") + rd("accounts.js") + rd("telegram.js")
        + "const Chart=(()=>{\n" + rd("indicators.js") + rd("chart.js") + rd("chart-height.js") + rd("chart-price-touch.js") + rd("draw.js")
        + "return {start,sync,reset,stale,redraw,precision:precisionOf,loading:on=>{$('loadNote').hidden=!on},show(){full=true;sync();redraw()},leaveFull(){if(isFull())setFull(false)}};\n})();\n" + rd("boot.js") + "</script>\n</body>\n</html>\n")
open(os.path.join(R, "terminal.html"), "w", encoding="utf-8", newline="\n").write(page)
print(len(page.encode()), "terminal.html")

import functools, http.server, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
DOCS = Path("docs"); OUT = Path("pictures"); OUT.mkdir(exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
h = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory="docs")); threading.Thread(target=h.serve_forever, daemon=True).start()
U = f"http://127.0.0.1:{h.server_address[1]}/index.html?data=dev-data/#l=it&c=EUR&r=10Y"
with sync_playwright() as p:
    for eng in ("webkit", "firefox"):
        b = getattr(p, eng).launch()
        iphone = dict(p.devices["iPhone 15"]) if eng == "webkit" else dict(viewport={"width": 390, "height": 700}); iphone.pop("default_browser_type", None)
        c = b.new_context(**iphone); g = c.new_page(); g.goto(U); g.wait_for_selector("body.ready"); g.wait_for_timeout(2500)
        for part in ("chart", "mix", "analysis"):
            g.click(f"[data-go={part}]"); g.wait_for_timeout(900); g.screenshot(path=OUT / f"{eng}-phone-{part}.png")
        c.close()
        for w, hh in ((640, 800), (1366, 768)):
            g = b.new_page(viewport={"width": w, "height": hh}); g.goto(U + ("&x=1&t=optimize" if w > 1000 else "")); g.wait_for_selector("body.ready"); g.wait_for_timeout(2500); g.screenshot(path=OUT / f"{eng}-{w}.png")
            if w > 1000:
                g.evaluate("document.querySelector('#kpis').scrollIntoView()"); g.wait_for_timeout(2500); g.screenshot(path=OUT / f"{eng}-{w}-tabs.png")
        b.close()

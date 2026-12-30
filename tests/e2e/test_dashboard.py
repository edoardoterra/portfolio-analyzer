"""End-to-end tests of the dashboard in a real browser (Chromium via Playwright).

    pip install -e ".[dev,e2e]" && playwright install chromium
    pytest -m e2e
    E2E_BROWSER=webkit pytest -m e2e      # or firefox: the engine of Safari, and of Firefox

The page is served from docs/ with SIMULATED market data written to
docs/dev-data/ (ignored by git), so the tests never touch the network.
"""

import functools
import http.server
import json
import os
import re
import shutil
import threading
from pathlib import Path

import pytest

pytestmark = pytest.mark.e2e
playwright = pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
TABS = ["overview", "risk", "optimize", "backtest", "stress", "factors", "projection", "holdings", "details"]
ENGINE = os.environ.get("E2E_BROWSER", "chromium")  # chromium, firefox or webkit (Safari)
MIX = "#p=SPY:40,EFA:20,TLT:25,GLD:15&b=ACWI&c=EUR&r=10Y"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def server():
    from portfolio_analyzer import factors, inflation, market

    out = DOCS / "dev-data"
    if out.exists():
        shutil.rmtree(out)
    manifest = market.simulate_dataset(out)
    spy = next(a for a in manifest["assets"] if a["symbol"] == "SPY")
    dates = market._read_json(out / spy["file"])["dates"]
    factors.simulate_factors(out, dates, manifest["updated_at"])
    inflation.simulate_inflation(out, manifest["updated_at"])

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(DOCS)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}/index.html?data=dev-data/"
    httpd.shutdown()


@pytest.fixture(scope="module")
def browser():
    with playwright.sync_playwright() as p:
        b = getattr(p, ENGINE).launch()
        yield b
        b.close()


@pytest.fixture()
def new_page(browser):
    """Opens pages that record their errors; the test fails if there are any."""
    contexts, pages = [], []

    def make(width=1366, height=900, **options):
        context = browser.new_context(viewport={"width": width, "height": height}, locale=options.pop("locale", "en-US"),
                                      accept_downloads=True, **options)
        page = context.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.on("console", lambda m: page.errors.append(m.text) if m.type == "error" else None)
        contexts.append(context)
        pages.append(page)
        return page

    yield make
    errors = [e for p in pages for e in p.errors]
    for c in contexts:
        c.close()
    assert errors == []


@pytest.fixture()
def page(new_page):
    return new_page()


def open_dashboard(page, server, hash_="", simple=False):
    """Opens the full view, unless the test is about the simple one, which is what a new visitor gets."""
    page.goto(server + hash_ + ("" if simple else ("&" if hash_ else "#") + "x=1"))
    page.wait_for_selector("body.ready", timeout=30_000)


def go_to(page, part):
    """On a phone the page has three parts: chart, mix, analysis."""
    if page.is_visible("#dock"):
        page.click(f"[data-go={part}]")


def too_wide(page):
    """What sticks out of the window on the right, if the page can be scrolled sideways."""
    return page.evaluate("""() => {
      const w = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= w) return [];
      const out = [...document.querySelectorAll("body *")].filter((n) => n.getBoundingClientRect().right > w + 0.5);
      const name = (n) => `${n.tagName}#${n.id}.${n.getAttribute("class")} ${Math.round(n.getBoundingClientRect().right)}`;
      return [document.documentElement.scrollWidth - w, ...out.slice(0, 12).map(name)];
    }""")


def middle(page, selector, fx=0.5, fy=0.5):
    box = page.locator(selector).bounding_box()
    return box["x"] + box["width"] * fx, box["y"] + box["height"] * fy


# ------------------------------------------------------------------ content
def test_every_tab_renders(page, server):
    open_dashboard(page, server, MIX)
    assert "€10,000 invested" in page.inner_text("#hero-sentence")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(700)
        assert page.get_attribute(f"#tabbtn-{tab}", "aria-selected") == "true"
        assert page.is_visible(f"#tab-{tab}")
    assert page.locator("#bt-table tbody tr").count() == 5
    assert page.locator("#var-table tbody tr").count() == 4
    assert page.locator("#stress-table tbody tr").count() == 11
    assert page.locator("#factor-table tbody tr").count() == 7
    assert page.locator("#kpis .kpi").count() == 8


def test_every_chart_is_on_screen_and_says_what_it_shows(page, server):
    open_dashboard(page, server, MIX)
    for tab in ["risk", "optimize", "backtest", "stress", "factors", "projection"]:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_function("t => !document.querySelector('#tab-' + t + ' .loading')", arg=tab, timeout=20_000)
        page.wait_for_timeout(300)
        charts = page.evaluate("""t => [...document.querySelectorAll("#tab-" + t + " .plot")].map((n) => {
          const c = n.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width || 1, c.height || 1).data;
          let ink = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) ink++;
          const say = document.querySelector("[data-guide=" + n.id + "]");
          return { id: n.id, height: n.clientHeight, ink: ink / (d.length / 4), say: say ? say.innerText : "" };
        })""", tab)
        for c in charts:
            assert c["height"] >= 100 and c["ink"] > 0.002, c
            assert len(c["say"]) > 40 and "How to read it" in c["say"] and "{" not in c["say"], c


@pytest.mark.parametrize("width,height", [(915, 666), (1366, 768), (1920, 1080)])
def test_the_first_screen_holds_the_chart_and_the_timeline(new_page, server, width, height):
    page = new_page(width=width, height=height)
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(300)
    bottom = page.evaluate("document.querySelector('#timeline').getBoundingClientRect().bottom")
    assert bottom <= height
    assert page.evaluate("document.querySelector('#chart-growth').clientHeight") >= 208


@pytest.mark.parametrize("width,height", [(915, 666), (1366, 768), (390, 844)])
def test_a_click_on_a_tab_shows_its_chart(new_page, server, width, height):
    page = new_page(width=width, height=height)
    open_dashboard(page, server, MIX)
    go_to(page, "analysis")
    for tab in ["optimize", "backtest", "stress", "factors", "projection"]:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(1300)
        visible = page.evaluate("""tab => {
          const r = document.querySelector("#tab-" + tab + " .plot").getBoundingClientRect();
          return (Math.min(innerHeight, r.bottom) - Math.max(0, r.top)) / r.height;
        }""", tab)
        assert visible > 0.75, (tab, visible)
    if width < 700:
        assert page.is_hidden("#to-mix")  # the bar at the bottom does that
        return
    page.click("#to-mix")
    page.wait_for_function("scrollY === 0")
    assert page.is_hidden("#to-mix")


@pytest.mark.parametrize("lang", ["en", "it", "fr"])
def test_nothing_overflows_at_any_width(new_page, server, lang):
    page = new_page(width=1500)
    open_dashboard(page, server, MIX + f"&l={lang}")
    for width in [320, 340, 360, 390, 430, 480, 540, 560, 600, 640, 700, 768, 800, 820, 900, 902, 960, 1024, 1180, 1280, 1500]:
        page.set_viewport_size({"width": width, "height": 800})
        page.wait_for_timeout(120)
        for _ in range(25):  # a busy machine takes a moment to lay the timeline out again
            if not too_wide(page):
                break
            page.wait_for_timeout(100)
        assert too_wide(page) == [], width
        edge = page.evaluate("document.querySelector('#langs').getBoundingClientRect().right")
        assert edge <= width, width  # the switches of the header stay on screen


@pytest.mark.parametrize("lang", ["en", "it", "fr"])
@pytest.mark.parametrize("width", [902, 1000, 1185, 1366])
def test_no_button_is_cut(new_page, server, lang, width):
    page = new_page(width=width, height=666)
    open_dashboard(page, server, MIX + f"&l={lang}")
    for group in ["#stage-view", "#period-presets"]:
        cut = page.evaluate("g => { const n = document.querySelector(g); return n.scrollWidth - n.clientWidth; }", group)
        assert cut <= 0, group
    assert too_wide(page) == []


def test_examples(page, server):
    open_dashboard(page, server, MIX)
    page.click("#examples summary")
    count = page.locator("#examples-list button").count()
    assert count >= 5
    page.click("#examples-list button >> nth=2")
    page.wait_for_function("document.querySelectorAll('.asset').length === 4 && location.hash.includes('SHY:25')")
    assert page.locator("#examples[open]").count() == 0


def test_a_young_benchmark_does_not_hide_older_history(page, server):
    manifest = json.loads((DOCS / "dev-data" / "manifest.json").read_text(encoding="utf-8"))
    path = DOCS / "dev-data" / next(a["file"] for a in manifest["assets"] if a["symbol"] == "ACWI")
    original = path.read_text(encoding="utf-8")
    history = json.loads(original)
    k = next(i for i, d in enumerate(history["dates"]) if d >= "2012-01-01")
    path.write_text(json.dumps({**history, **{f: history[f][k:] for f in ("dates", "close", "adjclose")}}), encoding="utf-8")
    try:
        open_dashboard(page, server, MIX)
        assert page.locator("#kpis .kpi-label").last.inner_text().startswith("Alpha")
        page.locator(".tl-event").nth(1).click()  # 2008, before the benchmark
        page.wait_for_timeout(700)
        assert page.input_value("#start").startswith("2007-10")
        assert "no comparison: ACWI starts in Jan 2012" in page.inner_text("#period-note")
        for tab in ["risk", "optimize", "stress", "details"]:
            page.click(f"#tabbtn-{tab}")
            page.wait_for_timeout(500)
        page.click('[data-period="5Y"]')
        page.wait_for_timeout(700)
        assert "no comparison" not in page.inner_text("#period-note")
    finally:
        path.write_text(original, encoding="utf-8")


@pytest.mark.parametrize("tab", ["optimize", "backtest", "stress", "factors"])
def test_charts_show_that_they_are_being_computed(page, server, tab):
    open_dashboard(page, server, MIX)
    seen = page.evaluate("""tab => {
      document.getElementById("tabbtn-" + tab).click();
      const charts = [...document.querySelectorAll("#tab-" + tab + " .plot")];
      return charts.length > 0 && charts.every((c) => c.classList.contains("loading") && c.querySelector(".loader"));
    }""", tab)
    assert seen
    page.wait_for_function("tab => !document.querySelector('#tab-' + tab + ' .loading')", arg=tab, timeout=20_000)


def test_the_author_and_his_website_are_on_the_page(page, server):
    open_dashboard(page, server)
    link = page.locator("header a", has_text="Edoardo Terra")
    assert link.get_attribute("href") == "https://edoardoterra.com/"
    assert "edoardoterra.com" in link.inner_text()
    assert "Developed by" in page.inner_text(".byline") and "Edoardo Terra" in page.inner_text(".footer")


@pytest.mark.parametrize("lang,sentence", [("it", "stessi soldi"), ("fr", "même argent")])
def test_languages(new_page, server, lang, sentence):
    page = new_page()
    open_dashboard(page, server, MIX)
    page.click(f"#langs [data-lang={lang}]")
    page.wait_for_function(f"document.documentElement.lang === '{lang}'")
    page.wait_for_function(f"document.querySelector('#hero-sentence').textContent.includes('{sentence}')")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(300)
    page.reload()  # the choice is remembered
    page.wait_for_selector("body.ready")
    assert page.evaluate("document.documentElement.lang") == lang
    page.click("#langs [data-lang=en]")
    page.wait_for_function("document.querySelector('#hero-sentence').textContent.includes('The same money')")


def test_the_browser_language_is_the_default(new_page, server):
    page = new_page(locale="it-IT")
    open_dashboard(page, server)
    assert page.evaluate("document.documentElement.lang") == "it"


@pytest.mark.parametrize("lang", ["en", "it", "fr"])
def test_nothing_overflows_on_a_phone(new_page, server, lang):
    page = new_page(width=390, height=844, has_touch=True)
    open_dashboard(page, server, MIX + f"&l={lang}")
    go_to(page, "mix")
    assert too_wide(page) == []
    go_to(page, "analysis")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(300)
        assert too_wide(page) == [], tab


# --------------------------------------------------------------- navigation
def test_measure_zoom_and_undo_on_the_main_chart(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(900)
    first = page.input_value("#start"), page.input_value("#end")
    numbers = page.locator("#kpis .kpi-value").all_inner_texts()

    page.mouse.move(*middle(page, "#chart-growth", 0.3))
    page.mouse.down()
    page.mouse.move(*middle(page, "#chart-growth", 0.5), steps=6)
    page.mouse.up()
    page.click("#chart-growth .measure .solid")  # Zoom to these dates
    page.wait_for_timeout(900)
    zoomed = page.input_value("#start"), page.input_value("#end")
    assert first[0] < zoomed[0] < zoomed[1] < first[1]
    page.wait_for_timeout(800)  # the numbers run to their new value
    assert page.locator("#kpis .kpi-value").all_inner_texts() != numbers  # every number follows
    assert f"r={zoomed[0]}_{zoomed[1]}" in page.evaluate("location.hash")

    page.click("#period-back")
    page.wait_for_timeout(700)
    assert (page.input_value("#start"), page.input_value("#end")) == first


def test_wheel_timeline_and_crisis(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(900)
    start = page.input_value("#start")
    page.mouse.move(*middle(page, "#chart-growth"))
    page.keyboard.down("Control")
    page.mouse.wheel(0, -300)
    page.keyboard.up("Control")
    page.wait_for_timeout(600)
    assert page.input_value("#start") > start

    x, y = middle(page, ".tl-handle >> nth=0")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 200, y, steps=8)
    page.mouse.up()
    page.wait_for_timeout(400)
    assert page.input_value("#start") < start

    page.locator(".tl-event").nth(1).click()  # the 2008 crisis
    page.wait_for_timeout(700)
    assert page.input_value("#start").startswith("2007-10")


def test_keyboard_and_play(page, server):
    open_dashboard(page, server, MIX)
    page.focus("#chart-growth")
    page.keyboard.press("End")
    page.keyboard.press("ArrowLeft")
    assert "Portfolio" in page.inner_text("#chart-growth [aria-live]")
    page.click("#play")
    page.wait_for_selector("#play-hud:not([hidden])")
    page.click("#play")
    page.wait_for_selector("#play-hud", state="hidden")


def test_chart_tools(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(900)
    tools = page.locator("#stage-chart .tools button")
    tools.nth(0).click()
    assert page.locator("#table-body tbody tr").count() == 400
    page.click("#table-close")
    with page.expect_download() as download:
        tools.nth(1).click()
    assert Path(download.value.path()).read_bytes().startswith(b"\x89PNG")
    tools.nth(2).click()
    page.wait_for_selector("#stage-chart.expanded")
    page.wait_for_timeout(500)
    page.keyboard.press("Escape")
    page.wait_for_selector(".expanded", state="detached")


# ---------------------------------------------------------------- portfolio
def test_search_adds_an_asset_and_the_link_restores_it(new_page, server):
    page = new_page()
    open_dashboard(page, server)
    page.fill("#asset-search", "ENI")
    page.keyboard.press("Enter")
    page.wait_for_function("location.hash.includes('ENI.MI')")
    link = page.evaluate("location.hash")

    other = new_page()
    open_dashboard(other, server, link)
    assert "ENI.MI" in other.inner_text("#weights")

    other.evaluate("location.hash = '#p=SPY:60,TLT:40'")  # a link pasted on the open page
    other.wait_for_function("document.body.classList.contains('ready') && document.querySelectorAll('.asset').length === 2")


# --------------------------------------------------- the simple view, the phone
def test_a_new_visitor_gets_the_simple_view(new_page, server):
    page = new_page()
    open_dashboard(page, server, MIX, simple=True)
    assert page.evaluate("document.documentElement.dataset.view") == "simple"
    assert page.locator("#kpis .kpi").count() == 4
    assert page.locator("#tabs [role=tab]:visible").count() == 4
    parts = [".rail", "#hero-sentence", "#stage-chart .chart-head", "#kpis", "#tabs", "#tab-overview"]
    seen = " ".join(page.inner_text(part) for part in parts)
    for word in ["Sharpe", "Beta", "Alpha", "VaR", "Volatility", "Monte Carlo", "Rebalanced", "Log scale"]:
        assert not re.search(rf"\b{word}\b", seen), word
    assert "world shares (ACWI)" in page.inner_text("#hero-sentence")
    for tab in ["risk", "stress", "projection"]:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(900)
        assert "Sharpe" not in page.inner_text(f"#tab-{tab}") and page.locator(f"#tab-{tab} .plot:visible").count() >= 1
    # everything else is one click away, and the choice is remembered
    page.click(".deeper button")
    page.wait_for_function("document.querySelectorAll('#kpis .kpi').length === 8")
    assert page.locator("#tabs [role=tab]:visible").count() == 9 and "x=1" in page.evaluate("location.hash")
    page.goto(server.split("?")[0] + "?data=dev-data/&again=1")
    page.wait_for_selector("body.ready")
    assert page.evaluate("document.documentElement.dataset.view") == "full"
    page.click("#tabbtn-optimize")
    page.click(".in-header [data-view-mode=simple]")
    page.wait_for_function("document.querySelectorAll('#kpis .kpi').length === 4")
    assert page.is_visible("#tab-overview") and page.is_hidden("#tab-optimize")


@pytest.mark.parametrize("lang", ["en", "it", "fr"])
@pytest.mark.parametrize("full", [False, True])
def test_the_names_of_the_numbers_are_never_cut(new_page, server, lang, full):
    page = new_page(width=1500)
    open_dashboard(page, server, MIX + f"&l={lang}", simple=not full)
    for width in [340, 390, 480, 600, 700, 768, 900, 1024, 1200, 1366, 1500]:
        page.set_viewport_size({"width": width, "height": 800})
        go_to(page, "analysis")
        page.wait_for_timeout(150)
        cut = page.evaluate("""[...document.querySelectorAll('.kpi-label span:first-child')]
          .filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent)""")
        assert cut == [], width


def test_a_link_to_an_advanced_section_opens_the_full_view(page, server):
    open_dashboard(page, server, MIX + "&t=optimize", simple=True)
    assert page.evaluate("document.documentElement.dataset.view") == "full" and page.is_visible("#tab-optimize")


@pytest.mark.parametrize("lang", ["en", "it", "fr"])
def test_a_phone_shows_one_part_at_a_time(new_page, server, lang):
    page = new_page(width=390, height=664, has_touch=True)
    open_dashboard(page, server, MIX + f"&l={lang}", simple=True)
    screens = "document.documentElement.scrollHeight / innerHeight"
    assert page.is_visible("#chart-growth") and page.is_hidden("#weights") and page.is_hidden("#kpis")
    assert page.evaluate(screens) < 1.7  # it was three and a half screens before the analysis
    page.click("[data-go=mix]")
    assert page.is_visible("#weights") and page.is_hidden("#chart-growth")
    page.wait_for_function("""[...document.querySelectorAll('.asset .spark')].every((c) =>
      c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v))""")  # the day of each asset is drawn
    before = page.inner_text("#mini-value")
    page.locator("#weights input[type=number]").first.fill("80")
    page.locator("#weights input[type=number]").first.press("Enter")
    page.wait_for_function("t => document.querySelector('#mini-value').innerText !== t", arg=before)  # the result is in sight
    page.click("#mini-undo")
    page.wait_for_function("t => document.querySelector('#mini-value').innerText === t", arg=before)
    page.wait_for_timeout(1200)  # the tables are written again when the weights have arrived
    page.click("[data-go=analysis]")
    assert page.is_visible("#kpis") and page.is_hidden("#weights")
    page.locator("#monthly-table tbody td button").first.click()  # a month goes to the chart
    page.wait_for_function("document.body.dataset.screen === 'chart'")
    assert too_wide(page) == []
    page.set_viewport_size({"width": 1366, "height": 768})  # a wider window shows everything again
    assert page.is_visible("#weights") and page.is_visible("#chart-growth") and page.is_visible("#kpis")


# ------------------------------------------------------------- missing data
def test_a_ticker_without_data_opens_a_window(page, server):
    open_dashboard(page, server)
    page.fill("#asset-search", "NOPE123")
    page.press("#asset-search", "Enter")
    assert "NOPE123" in page.inner_text("#gap-title")
    link = page.locator(".gap-actions a").get_attribute("href")
    assert "template=ticker-request.yml" in link and "ticker=NOPE123" in link
    page.keyboard.press("Escape")
    assert not page.is_visible("#gap-dialog")
    # AA is Alcoa: it must not become Apple in silence, only be proposed
    page.fill("#asset-search", "aa")
    page.press("#asset-search", "Enter")
    assert "AA" in page.inner_text("#gap-title") and "AAPL" in page.inner_text(".gap-matches")
    assert page.locator(".asset").count() == 4
    page.click(".gap-matches button >> nth=0")
    page.wait_for_function("document.querySelectorAll('.asset').length === 5")
    # the names people use work without a window
    page.fill("#asset-search", "google")
    page.press("#asset-search", "Enter")
    page.wait_for_function("document.querySelector('#weights').innerText.includes('GOOGL')")
    assert not page.is_visible("#gap-dialog")


def test_a_link_with_unknown_tickers_says_which(page, server):
    open_dashboard(page, server, "#p=SPY:50,XYZ:50&b=QWE&c=EUR")
    page.wait_for_selector("#gap-dialog[open]")
    assert "XYZ, QWE" in page.inner_text("#gap-body")
    assert page.locator(".asset").count() == 1


def test_a_failed_download_can_be_retried_or_left_out(new_page, server):
    page = new_page()
    page.route("**/history/NVDA.json*", lambda r: r.abort())
    open_dashboard(page, server, MIX)
    page.fill("#asset-search", "NVDA")
    page.press("#asset-search", "Enter")
    page.wait_for_selector("#gap-dialog[open]")
    assert "NVDA" in page.inner_text("#gap-title")
    page.click(".gap-actions .btn >> nth=1")
    page.wait_for_function("document.querySelectorAll('.asset').length === 4")
    page.wait_for_timeout(800)
    assert not page.is_visible("#gap-dialog") and "invested 10 years ago" in page.inner_text("#hero-sentence")
    page.unroute("**/history/NVDA.json*")
    page.errors.clear()  # the request that failed on purpose


def edited_manifest(page, change):
    """Serves the market data with the list of assets changed by ``change``."""
    def handler(route):
        data = route.fetch().json()
        change(data)
        route.fulfill(json=data)
    page.route("**/manifest.json*", handler)


def test_old_prices_are_marked(new_page, server):
    from datetime import datetime, timedelta, timezone

    def change(m):
        m["simulated"] = False
        m["updated_at"] = (datetime.now(timezone.utc) - timedelta(hours=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
        for a in m["assets"]:
            if a["symbol"] == "SPY":
                a["quote"]["market_open"] = True
            if a["symbol"] == "TLT":
                a["last_date"] = "2026-01-15"

    page = new_page()
    edited_manifest(page, change)
    open_dashboard(page, server, MIX)
    assert "late" in page.get_attribute("#data-status", "class")  # markets open, prices five hours old
    assert page.locator(".stuck").count() == 1
    page.click(".stuck")
    assert "TLT" in page.inner_text("#gap-title") and "15 Jan 2026" in page.inner_text("#gap-body")
    page.click(".gap-actions .solid")
    page.wait_for_function("document.querySelectorAll('.asset').length === 3")


def test_the_refresh_button(new_page, server):
    state = {"at": "2026-12-30T08:00:00Z"}

    def change(m):
        m["simulated"], m["updated_at"] = False, state["at"]

    page = new_page()
    edited_manifest(page, change)
    open_dashboard(page, server, MIX)
    page.click("#refresh")
    assert page.is_disabled("#refresh")  # it turns while it looks
    page.wait_for_selector("#toast:not([hidden])")
    assert "already have the latest prices" in page.inner_text("#toast")
    state["at"] = "2026-12-30T09:00:00Z"
    page.wait_for_selector("#refresh:enabled")
    page.click("#refresh")
    page.wait_for_function("document.querySelector('#toast').innerText === 'New prices loaded'")
    page.unroute("**/manifest.json*")
    page.route("**/manifest.json*", lambda r: r.abort())
    page.wait_for_selector("#refresh:enabled")
    page.click("#refresh")
    page.wait_for_selector("#gap-dialog[open]")
    assert "No new prices" in page.inner_text("#gap-title")
    page.errors.clear()  # the request that failed on purpose


# ------------------------------------------------- the plan and inflation
def test_monthly_deposits_on_past_history(page, server):
    open_dashboard(page, server, MIX)
    page.fill("#plan-monthly", "200")
    page.press("#plan-monthly", "Enter")
    page.wait_for_function("location.hash.includes('mo=200')")
    text = page.inner_text("#hero-sentence")
    assert "plus €200 every month" in text and "You paid in €34,000" in text  # 10,000 and 120 deposits
    paid = page.evaluate("PAApp.stage.spec.marks.find((m) => m.id === 'paid').y")
    assert paid[0] == 10000 and paid[-1] == 34000 and paid == sorted(paid)
    assert page.input_value("#mc-monthly") == "200"  # the projection follows the same plan


def test_amounts_in_todays_money(new_page, server):
    page = new_page()
    open_dashboard(page, server, MIX)
    ends = "(() => { const y = PAApp.stage.spec.marks.find((m) => m.id === 'portfolio').y; return [y[0], y[y.length - 1]]; })()"
    page.wait_for_timeout(1700)
    before = page.evaluate(ends)
    page.click("#real-money")
    page.wait_for_function("location.hash.includes('i=1')")
    page.wait_for_timeout(800)
    after = page.evaluate(ends)
    assert after[0] == pytest.approx(10000 * 1.025 ** 10, rel=0.01)  # simulated prices rise 2.5% a year
    assert after[1] == pytest.approx(before[1])  # what is in the account today is already today's money
    assert "beyond inflation" in page.inner_text("#hero-sentence") and "OECD" in page.inner_text("#period-note")
    assert "Real return" in page.inner_text("#kpis")

    other = new_page()
    open_dashboard(other, server, page.evaluate("location.hash"))
    other.wait_for_function("document.querySelector('#hero-sentence').innerText.includes('beyond inflation')")
    other.select_option("#base-currency", "local")  # many currencies have no single inflation
    other.wait_for_function("!document.querySelector('#hero-sentence').innerText.includes('inflation')")
    other.click("#real-money")
    assert other.is_visible("#gap-dialog")
    other.click(".gap-actions .btn >> nth=0")
    other.wait_for_function("document.querySelector('#hero-sentence').innerText.includes('beyond inflation')")
    assert other.input_value("#base-currency") == "EUR"


# --------------------------------------------------------------- the zoom
def test_a_new_period_is_a_zoom_that_ends_on_the_right_dates(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(1700)
    page.click('[data-period="3Y"]')
    assert page.evaluate("PAApp.stage.zooming()")
    days = page.evaluate("PAApp.stage.spec.dates.length")
    page.wait_for_function("!PAApp.stage.zooming()")
    short = page.evaluate("[PAApp.stage.spec.dates.length, PAApp.last().data.dates.length]")
    assert short[0] == short[1] < days  # travelling on the long calendar, arriving on the short one
    page.click('[data-period="10Y"]')
    x, y = middle(page, "#chart-growth")
    page.mouse.move(x, y)
    page.mouse.down()  # touching the chart takes it to the end at once
    assert not page.evaluate("PAApp.stage.zooming()")
    page.mouse.up()
    assert page.evaluate("PAApp.stage.spec.dates.length") == page.evaluate("PAApp.last().data.dates.length")


def test_twelve_assets(page, server):
    names = "SPY,EFA,TLT,GLD,QQQ,EEM,ENI.MI,AAPL,MSFT,BTC-USD,SAP.DE,LQD".split(",")
    open_dashboard(page, server, "#p=" + ",".join(f"{n}:5" for n in names) + "&b=ACWI&r=5Y")
    assert page.locator(".asset").count() == 12
    assert page.is_disabled("#asset-search")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(500)
    assert page.locator("#bt-table tbody tr").count() == 5


def test_one_asset(page, server):
    open_dashboard(page, server, "#p=BTC-USD:100&b=&c=USD&r=5Y")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(500)
    page.click("#tabbtn-optimize")
    assert "second asset" in page.inner_text("#frontier-note")
    page.fill("#asset-search", "GLD")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector('#frontier-note').textContent.includes('Ledoit-Wolf')")
    assert page.is_enabled("#risk-dial")


def test_presets_add_up_to_100(page, server):
    open_dashboard(page, server, MIX)
    for preset in ["equal_weight", "min_variance", "max_sharpe", "risk_parity"]:
        page.click(f"[data-preset={preset}]")
        page.wait_for_timeout(900)
        weights = [float(page.input_value(f"#w-{i}")) for i in range(4)]
        assert sum(weights) == pytest.approx(100, abs=1e-6), preset
        assert page.is_hidden("#weights-total")


def weights(page):
    return page.evaluate("Object.assign({}, PAApp.state.weights)")


def drag(page, x, y, dx=0, dy=0, steps=10):
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=steps)
    page.mouse.up()


def test_a_slider_keeps_the_total_at_100_and_can_be_undone(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(600)
    slider = page.locator(".asset input[type=range]").first
    box = slider.bounding_box()
    x, y = box["x"] + 7 + (box["width"] - 14) * 0.4, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"], y, steps=8)  # all the way to 100%...
    page.mouse.move(x + 60, y, steps=8)  # ...and back: the others keep their proportions
    page.wait_for_selector("#change:not([hidden])")
    page.mouse.up()
    page.wait_for_timeout(500)
    w = weights(page)
    assert w["SPY"] > 50 and sum(w.values()) == pytest.approx(100, abs=1e-6)
    assert w["EFA"] / w["GLD"] == pytest.approx(20 / 15, rel=0.03)
    assert page.locator("#change-rows .change-row").count() == 4
    page.click("#change-undo")
    page.wait_for_timeout(700)
    assert weights(page) == {"SPY": 40, "EFA": 20, "TLT": 25, "GLD": 15}
    assert page.is_hidden("#change") and page.is_hidden("#mix-undo")


def test_undo_goes_back_through_assets_and_presets(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(500)
    page.fill("#asset-search", "QQQ")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelectorAll('.asset').length === 5")
    page.click("[data-preset=equal_weight]")
    page.wait_for_function("PAApp.state.weights.QQQ === 20")
    page.click("#chart-growth", position={"x": 5, "y": 5})  # the focus leaves the search box
    page.keyboard.press("Control+z")
    page.wait_for_function("PAApp.state.weights.EFA !== 20")
    page.keyboard.press("Control+z")
    page.wait_for_function("document.querySelectorAll('.asset').length === 4")
    assert weights(page) == {"SPY": 40, "EFA": 20, "TLT": 25, "GLD": 15}


def test_typed_weights_can_be_brought_to_100(page, server):
    open_dashboard(page, server, MIX)
    page.fill("#w-0", "100")
    page.wait_for_selector("#weights-total:not([hidden])")
    page.click("#weights-fix")
    page.wait_for_selector("#weights-total", state="hidden")
    w = weights(page)
    assert sum(w.values()) == pytest.approx(100, abs=1e-6) and w["SPY"] == pytest.approx(62.5)


def test_weights_can_be_dragged_in_the_risk_chart(page, server):
    open_dashboard(page, server, MIX + "&t=risk")
    page.wait_for_timeout(1500)
    page.locator("#chart-risk").scroll_into_view_if_needed()
    box = page.locator("#chart-risk").bounding_box()
    spot = page.evaluate("""() => { const c = PAApp.charts["chart-risk"], g = c.geo;
      return { x: g.marks.get("w").values[0], y: g.T + g.rh * 0.75, scale: (g.R - g.L) / (g.hi - g.lo) }; }""")
    drag(page, box["x"] + spot["x"], box["y"] + spot["y"], dx=-0.2 * spot["scale"])
    page.wait_for_timeout(500)
    w = weights(page)
    assert w["SPY"] == pytest.approx(20, abs=1) and sum(w.values()) == pytest.approx(100, abs=1e-6)


def test_the_amount_is_edited_in_the_headline_and_kept_in_the_link(new_page, server):
    page = new_page()
    open_dashboard(page, server, MIX)
    before = page.inner_text("#hero-sentence b >> nth=0")
    page.click("#hero-sentence .amount")
    page.keyboard.type("25,000")
    page.keyboard.press("Enter")
    page.wait_for_function("location.hash.includes('a=25000')")
    page.wait_for_timeout(900)  # the value counts up to the new one
    assert page.inner_text("#hero-sentence .amount") == "€25,000"
    after = page.inner_text("#hero-sentence b >> nth=0")
    number = [float(t.replace("€", "").replace(",", "")) for t in (before, after)]
    assert number[1] == pytest.approx(number[0] * 2.5, rel=1e-3)

    other = new_page()
    open_dashboard(other, server, page.evaluate("location.hash"))
    assert other.inner_text("#hero-sentence .amount") == "€25,000"
    other.click("#tabbtn-projection")
    assert other.input_value("#mc-amount") == "25000"


def test_a_click_on_a_number_explains_it_with_the_amount(page, server):
    open_dashboard(page, server, MIX)
    for i in range(8):
        page.locator("#kpis .kpi-value").nth(i).click()
        assert "{" not in page.inner_text("#popover")
        assert page.locator("#popover .mine").count() == 1, i
        page.keyboard.press("Escape")
        assert page.is_hidden("#popover")


@pytest.mark.parametrize("width,height", [(1366, 768), (390, 844)])
def test_every_guided_reading(new_page, server, width, height):
    page = new_page(width=width, height=height)
    open_dashboard(page, server, MIX)

    def walk(button):
        page.locator(button).scroll_into_view_if_needed()
        page.click(button)
        texts = []
        while page.locator(".guide-card").count():
            texts.append(page.inner_text(".guide-card p"))
            box = page.locator(".guide-card").bounding_box()
            assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1, texts
            page.click(".guide-actions .solid")
        assert len(texts) >= 2 and not any("{" in t or "undefined" in t or "NaN" in t for t in texts), texts

    for view in ["growth", "drawdown", "relative"]:
        page.click(f"[data-view={view}]")
        page.wait_for_timeout(700)
        walk("#guide-growth")
    go_to(page, "analysis")
    for tab in ["risk", "optimize", "backtest", "stress", "factors", "projection"]:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_function("t => !document.querySelector('#tab-' + t + ' .loading')", arg=tab, timeout=20_000)
        page.wait_for_timeout(300)
        for i in range(page.locator(f"#tab-{tab} .guide-open").count()):
            walk(f"#tab-{tab} .guide-open >> nth={i}")


def test_a_guided_reading_follows_the_chart_and_closes(page, server):
    open_dashboard(page, server, MIX)
    page.wait_for_timeout(1200)
    page.click("#guide-growth")
    first = page.inner_text(".guide-card p")
    page.click('[data-period="5Y"]')
    page.wait_for_timeout(1200)
    assert page.inner_text(".guide-card p") != first  # the same step, the new numbers
    page.keyboard.press("Escape")
    assert page.locator(".guide-card").count() == 0
    assert page.evaluate("PAApp.stage.spot") is None


def test_a_crisis_can_be_relived_and_changed(page, server):
    open_dashboard(page, server, MIX + "&t=stress")
    page.wait_for_function("document.querySelector('#path-say').innerText.includes('worst day')")
    title = page.inner_text("#path-title")
    page.click("#path-play")
    page.wait_for_function("document.querySelector('#path-say').innerText.startsWith('Day ')")
    page.click("#path-play")
    page.wait_for_function("document.querySelector('#path-say').innerText.includes('worst day')")
    page.click("#path-next") if page.is_enabled("#path-next") else page.click("#path-prev")
    page.wait_for_function("t => document.querySelector('#path-title').innerText !== t", arg=title)


def test_goal_and_monthly_deposits(page, server):
    open_dashboard(page, server, MIX + "&t=projection")
    page.wait_for_timeout(2200)
    chance = "Number(document.querySelector('#mc-say').innerText.match(/in ([\\d.]+)% of/)[1])"
    before = page.evaluate(chance)
    page.locator("#chart-mc").scroll_into_view_if_needed()
    box = page.locator("#chart-mc").bounding_box()
    y = page.evaluate("(() => { const c = PAApp.charts['chart-mc']; return c.geo.y(c.spec.hlines[0].value); })()")
    drag(page, box["x"] + 200, box["y"] + y, dy=40)  # a lower goal is easier
    page.wait_for_timeout(700)
    lower = page.evaluate(chance)
    assert lower > before and "g=" in page.evaluate("location.hash")
    goal = page.input_value("#mc-goal")
    page.fill("#mc-monthly", "200")
    page.press("#mc-monthly", "Tab")
    page.wait_for_timeout(700)
    assert page.evaluate(chance) > lower and page.input_value("#mc-goal") == goal
    assert "€34,000 paid in" in page.inner_text("#mc-note")  # 10,000 and 120 deposits of 200


def test_the_ring_moves_along_the_frontier(page, server):
    open_dashboard(page, server, MIX + "&t=optimize")
    page.wait_for_timeout(2500)
    page.locator("#chart-frontier").scroll_into_view_if_needed()
    box = page.locator("#chart-frontier").bounding_box()
    x, y = page.evaluate("PAApp.charts['chart-frontier'].geo.marks.get('dial').p[0]")
    before = page.inner_text("#dial-out")
    drag(page, box["x"] + x, box["y"] + y, dx=-120)
    assert page.inner_text("#dial-out") != before
    assert weights(page)["SPY"] == 40  # looking is free: nothing is loaded


def test_pin_and_compare(page, server):
    open_dashboard(page, server, "#p=SPY:60,TLT:40")
    page.click("#pin-portfolio")
    page.wait_for_timeout(600)
    page.click("[data-preset=min_variance]")
    page.wait_for_function("document.querySelectorAll('#compare-table tbody tr').length >= 4")
    assert "cmp=" in page.evaluate("location.hash")


def test_without_benchmark_and_in_local_currencies(page, server):
    open_dashboard(page, server, "#p=SPY:50,ENI.MI:50&b=&c=local&r=5Y")
    assert page.is_disabled("#view-relative")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(400)
    assert page.locator("#kpis .kpi").count() == 8


def test_expected_return_moves_the_projection(page, server):
    open_dashboard(page, server, MIX + "&t=projection")
    page.wait_for_timeout(900)
    before = page.inner_text("#mc-note")
    page.locator("#mc-return").evaluate("""n => {
      n.value = 0;
      for (const type of ["input", "change"]) n.dispatchEvent(new Event(type));
    }""")
    page.wait_for_timeout(900)
    assert page.inner_text("#mc-note") != before
    page.click("#mc-history")
    page.wait_for_timeout(900)
    assert page.inner_text("#mc-note") == before


# ---------------------------------------------------------------- own files
def test_import_positions_from_a_broker(page, server, tmp_path):
    f = tmp_path / "positions.csv"
    f.write_text("Symbol;Quantity;Average price\nSPY;10;400,5\nENI;200;12,3\nXXXX;1;1\n", encoding="utf-8")
    open_dashboard(page, server, MIX + "&t=holdings")
    page.set_input_files("#positions-file", str(f))
    page.wait_for_function("document.querySelectorAll('.asset').length === 2")
    text = page.inner_text("#weights")
    assert "SPY" in text and "ENI.MI" in text
    assert "XXXX" in page.inner_text("#import-note") and "XXXX" in page.inner_text("#gap-body")
    values = page.eval_on_selector_all("#holdings-table input[type=number]", "l => l.map((n) => Number(n.value))")
    assert values == [10, 400.5, 200, 12.3]  # decimal commas are read


def test_own_price_file(page, server):
    open_dashboard(page, server)
    page.set_input_files("#file-input", str(ROOT / "examples" / "sample_prices.csv"))
    page.wait_for_function("document.body.classList.contains('mode-file')")
    page.wait_for_timeout(700)
    assert "sample_prices.csv" in page.inner_text("#data-status")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(400)


def test_a_broken_file_explains_itself(new_page, server, tmp_path):
    f = tmp_path / "broken.csv"
    f.write_text("date,A\n2024-01-01,1\n2024-01-01,2\n2024-01-03,3\n", encoding="utf-8")
    page = new_page()
    open_dashboard(page, server)
    page.set_input_files("#file-input", str(f))
    page.wait_for_selector("#data-error:not([hidden])")
    assert "Each date must appear only once." in page.inner_text("#data-error")
    page.errors.clear()  # the error is logged on purpose


def test_exports(page, server):
    open_dashboard(page, server, MIX)
    page.locator("#data-menu").evaluate("n => { n.open = true; }")
    with page.expect_download() as download:
        page.click("#export-json")
    report = json.loads(Path(download.value.path()).read_text(encoding="utf-8"))
    assert report["period"]["observations"] > 2000
    assert "_series" not in report
    page.locator("#data-menu").evaluate("n => { n.open = true; }")
    with page.expect_download() as download:
        page.click("#export-csv")
    assert Path(download.value.path()).read_text(encoding="utf-8").startswith("date,portfolio_value")


def test_the_pdf_report_is_light_and_the_page_comes_back(new_page, server):
    page = new_page(color_scheme="dark")
    open_dashboard(page, server, MIX)
    page.evaluate("""() => {
      window.print = () => { window.printed = document.documentElement.dataset.theme + " " + document.body.className; };
    }""")
    page.keyboard.press("Control+p")
    page.wait_for_function("window.printed")
    assert "light" in page.evaluate("window.printed") and "printing" in page.evaluate("window.printed")
    assert page.is_visible("#chart-risk") and page.is_visible("#chart-stress")
    page.evaluate("dispatchEvent(new Event('afterprint'))")
    assert page.evaluate("document.documentElement.dataset.theme") == "dark"
    assert page.is_hidden("#chart-stress")


def test_the_page_is_always_black(new_page, server):
    page = new_page(color_scheme="light")  # whatever the system prefers
    open_dashboard(page, server)
    for part in ("body", ".stage"):
        assert page.evaluate("s => getComputedStyle(document.querySelector(s)).backgroundColor", part) == "rgb(0, 0, 0)"


def test_falls_back_to_sample_data(new_page, server):
    page = new_page()
    page.goto(server.replace("dev-data/", "missing/") + "#x=1")
    page.wait_for_selector("body.ready", timeout=30_000)
    assert "simulated" in page.inner_text("#notice")
    assert "simulated" in page.inner_text("#gap-body")  # a window says it too
    page.keyboard.press("Escape")
    page.click("#tabbtn-backtest")
    page.wait_for_function("document.querySelectorAll('#bt-table tbody tr').length === 5", timeout=20_000)
    page.errors.clear()  # the missing file is reported by the browser

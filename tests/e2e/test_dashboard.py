"""End-to-end tests of the dashboard in a real browser (Chromium via Playwright).

    pip install -e ".[dev,e2e]" && playwright install chromium
    pytest -m e2e

The page is served from docs/ with SIMULATED market data written to
docs/dev-data/ (ignored by git), so the tests never touch the network.
"""

import functools
import http.server
import shutil
import threading
from pathlib import Path

import pytest

pytestmark = pytest.mark.e2e
playwright = pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
TABS = ["overview", "risk", "optimize", "backtest", "stress", "factors", "projection", "holdings", "details"]


@pytest.fixture(scope="module")
def server():
    from portfolio_analyzer import factors, market

    out = DOCS / "dev-data"
    if out.exists():
        shutil.rmtree(out)
    manifest = market.simulate_dataset(out)
    spy = next(a for a in manifest["assets"] if a["symbol"] == "SPY")
    dates = market._read_json(out / spy["file"])["dates"]
    factors.simulate_factors(out, dates, manifest["updated_at"])

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(DOCS))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}/index.html?data=dev-data/"
    httpd.shutdown()


@pytest.fixture()
def page(server):
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page(viewport={"width": 1366, "height": 900})
        pg.errors = []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        pg.on("console", lambda m: pg.errors.append(m.text) if m.type == "error" else None)
        yield pg
        browser.close()


def open_dashboard(page, server, hash_=""):
    page.goto(server + hash_)
    page.wait_for_selector("body.ready", timeout=30_000)


def test_every_tab_renders_without_errors(page, server):
    open_dashboard(page, server, "#p=SPY:40,EFA:20,TLT:25,GLD:15&b=ACWI&c=EUR&r=10Y")
    assert "this portfolio" in page.inner_text("#hero-sentence")
    for tab in TABS:
        page.click(f"#tabbtn-{tab}")
        page.wait_for_timeout(1500)
        assert page.get_attribute(f"#tabbtn-{tab}", "aria-selected") == "true"
        assert page.is_visible(f"#tab-{tab}")
    page.wait_for_function("document.querySelectorAll('#bt-table tbody tr').length === 5", timeout=20_000)
    assert page.locator("#var-table tbody tr").count() == 4
    assert page.locator("#stress-table tbody tr").count() == 11
    assert page.errors == []


def test_search_adds_an_asset_and_the_link_restores_it(page, server):
    open_dashboard(page, server)
    page.fill("#asset-search", "ENI")
    page.keyboard.press("Enter")
    page.wait_for_function("location.hash.includes('ENI.MI')")
    link = page.evaluate("location.hash")
    page.goto(server + link)
    page.wait_for_selector("body.ready")
    assert "ENI.MI" in page.inner_text("#weights")
    assert page.errors == []


def test_unknown_ticker_offers_a_request(page, server):
    open_dashboard(page, server)
    page.fill("#asset-search", "NOPE123")
    link = page.locator("#search-results a")
    assert "template=ticker-request.yml" in link.get_attribute("href")


def test_pin_and_compare(page, server):
    open_dashboard(page, server, "#p=SPY:60,TLT:40")
    page.click("#pin-portfolio")
    page.wait_for_timeout(800)
    page.click("button[data-preset=min_variance]")
    page.wait_for_function("document.querySelectorAll('#compare-table tbody tr').length === 5")
    assert "cmp=" in page.evaluate("location.hash")


def test_falls_back_to_sample_data(page, server):
    page.goto(server.replace("dev-data/", "missing/"))
    page.wait_for_selector("body.ready", timeout=30_000)
    assert page.is_visible("#notice")
    page.click("#tabbtn-backtest")
    page.wait_for_function("document.querySelectorAll('#bt-table tbody tr').length === 5", timeout=20_000)

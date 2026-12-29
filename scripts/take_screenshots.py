"""Take the README pictures from the dashboard, live or local.

    pip install -e ".[e2e]" && playwright install chromium
    python scripts/take_screenshots.py                               # the live site
    python scripts/take_screenshots.py --url http://localhost:8000/index.html

The pictures always show real prices: simulated data is refused.
"""

import argparse
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

LIVE = "https://edoardoterra.github.io/portfolio-analyzer/"
ASSETS = Path(__file__).resolve().parent.parent / "docs" / "assets"
MIX = "#p=SPY:40,EFA:20,TLT:25,GLD:15&b=ACWI&c=EUR&r=10Y&rb=monthly&rf=2&l=en"
TABS = {"frontier": "optimize", "backtest": "backtest", "var": "risk"}
ARTICLE = {"frontier": "#chart-frontier", "backtest": "#chart-bt", "var": "#chart-var"}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=LIVE)
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 900}, color_scheme="light", device_scale_factor=2)
        page.add_init_script("localStorage.setItem('pa-hint', '1')")  # no first-visit hint in the pictures
        page.goto(args.url + MIX)
        page.wait_for_selector("body.ready", timeout=60_000)
        if "mode-live" not in page.evaluate("document.body.className") or page.is_visible("#dev-banner"):
            print("The page is not showing live prices: no picture taken.")
            return 1
        page.wait_for_timeout(2_500)
        page.screenshot(path=ASSETS / "screenshot.png")
        for name, tab in TABS.items():
            page.click(f"#tabbtn-{tab}")
            page.wait_for_timeout(3_000)
            article = page.locator("article", has=page.locator(ARTICLE[name]))
            article.scroll_into_view_if_needed()
            page.evaluate("document.querySelector('#tabs').style.position = 'static'")
            page.add_style_tag(content=".to-mix { display: none !important; }")
            article.screenshot(path=ASSETS / f"{name}.png")
        # the picture shown when the link is shared, 1200 x 630
        page.set_viewport_size({"width": 1200, "height": 630})
        page.evaluate("scrollTo(0, 0)")
        page.wait_for_timeout(1_500)
        page.screenshot(path=ASSETS / "social.png", scale="css")
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

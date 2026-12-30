# Portfolio Analyzer

[![tests](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml)
[![coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/edoardoterra/portfolio-analyzer/badges/coverage.json)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml)
[![market data](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![live demo](https://img.shields.io/badge/demo-live-0c1a2e.svg)](https://edoardoterra.github.io/portfolio-analyzer/)

Build a mix of stocks, ETFs, bonds, currencies and crypto on real market data, and see how it behaved: its risk, its worst falls, how it crossed eleven market crises, what drove its returns, and whether an optimizer would really have done better.

It is two things that compute the same numbers: a tested **Python package with a command line**, and an **interactive dashboard** in English, Italian and French that runs entirely in the browser. No server, no build step, no JavaScript libraries.

**[Open the live dashboard](https://edoardoterra.github.io/portfolio-analyzer/)**, by [Edoardo Terra](https://edoardoterra.com/)

![The dashboard: the mix on the left, its history in the middle and the timeline that sets the period of every number](docs/assets/screenshot.png)

## Two views, one page

New visitors get the **simple** view: the mix, what it would have become, four numbers in plain words and four sections. **Full** opens everything else: optimization, backtests, VaR models, factors, Black-Litterman, positions and all the settings. A link keeps the view it was made in. On a phone the page shows one part at a time, with a bar at the bottom: the result, the mix, the analysis.

## Moving around the charts

The period on the timeline is the period of every number on the page. Whatever changes it, all the charts, tables and metrics follow while you move.

| To do this | Do this |
|---|---|
| Read values | Point at a chart: the same day is marked on every chart with dates |
| Measure between two dates | Drag across a chart: return, yearly return, worst fall inside, each asset |
| Zoom to those dates | Press the button on the measuring card, or drag the window on the timeline |
| Zoom in and out | <kbd>Ctrl</kbd> or <kbd>Cmd</kbd> + wheel, or pinch; double click to go back |
| Pan | <kbd>Shift</kbd> + drag |
| See a crisis | Click its red mark on the timeline |
| Watch history unfold | **Play** |
| Understand a chart | Read the sentence above it, then **How to read it**: a guided reading on the real chart |
| Try another mix | Drag a slider: the others make room, everything is computed again at every step |
| See what the change did, or take it back | The **Before and now** card on the chart; **Undo** or <kbd>Ctrl</kbd> + <kbd>Z</kbd> |
| Change the amount, or add a monthly deposit | **How much you invest**, in the panel on the left, or click the amount in the headline |
| Take inflation out | **In today's money** |
| Look for new prices | **Refresh data**, at the top |
| Load an optimized mix | Click a point on the efficient frontier, or drag the ring along it |
| Balance the risk | Drag the handles in the risk chart |
| Ask how likely a goal is | Drag the goal in the projection |
| Go through a crisis | **Relive it**, day by day |
| Start from a known portfolio | **Examples**: 60/40, permanent, all-weather and others |
| Compare two mixes | **Pin to compare**, then change the weights |
| Use the keyboard | Arrows to read, <kbd>+</kbd> <kbd>−</kbd> to zoom, <kbd>0</kbd> to reset |

Every chart can show its numbers as a table, download them as CSV, save itself as an image or fill the screen. Every metric has an **info point (i)** with what it means for the portfolio on screen, a plain explanation, the exact formula and how to read the result.

## What it does

| Area | Included |
|---|---|
| **Data** | 335 assets, plus any Yahoo Finance ticker on request; daily adjusted prices since 2000, quotes refreshed several times a day; automatic checks for suspicious jumps, frozen or stale prices; a window says what is missing and what can be done about it |
| **Your plan** | An amount at the start and one every month, on the real history and in the projection; amounts and returns net of inflation, with OECD consumer prices for five currencies |
| **Return and risk** | CAGR, volatility, the five worst falls with recovery, skewness, kurtosis, Sharpe **with its 95% interval**, Sortino, Calmar, monthly returns |
| **Tail risk** | Historical, Gaussian and Cornish-Fisher VaR, CVaR; VaR models **tested day by day**: historical, Gaussian, EWMA and GARCH(1,1), with Kupiec and Christoffersen tests and Basel zones |
| **Benchmark** | Any asset: beta, alpha, tracking error, information ratio, rolling beta |
| **Optimization** | Minimum variance, maximum Sharpe, risk parity and the efficient frontier on a Ledoit-Wolf or sample covariance; Black-Litterman with your own views and confidence |
| **Backtest** | Walk-forward, out-of-sample test of five allocation rules with trading costs, and a **paired block bootstrap** that says whether their differences could be luck |
| **Stress tests** | Eleven market episodes since 2000, day by day, in your currency |
| **Factors** | Daily Fama-French five factors plus momentum (US or developed markets), Newey-West errors, return attribution |
| **Projection** | Monte Carlo by block bootstrap, with an expected return you can change, monthly deposits and the probability of reaching a goal |
| **Your money** | Positions with units, cost and purchase date, typed or **imported from a broker's CSV**; profit or loss split between price and exchange rate |
| **Output** | A link for every mix and setting, PDF report, JSON report, CSV series |

![Efficient frontier with random portfolios, optimized portfolios and the weights along the curve](docs/assets/frontier.png)

![Out-of-sample backtest of five allocation rules, with confidence intervals of their Sharpe ratios](docs/assets/backtest.png)

![VaR forecasts tested day by day with Kupiec and Christoffersen tests](docs/assets/var.png)

## How it stays honest

- **What hindsight promises is next to what the rule delivered.** The Optimize tab sees the whole period. The Backtest tab lets the same rules see only the past, charges costs, and shows both Sharpe ratios. In December 2026, on the mix in the picture, Max Sharpe promised 0.79 over ten years; choosing from the two years before each date it delivered 0.50, and traded 268% of the portfolio a year.
- **Uncertainty is on the page.** Ten years of daily returns leave more than one point of doubt on a Sharpe ratio. The dashboard shows the interval and, when the data cannot rank the rules, says so in words.
- **Years are calendar years.** A mix of US, Italian and Japanese shares has about 231 common trading days a year, crypto alone 365. Annual figures use the number each mix really has, not a fixed 252.
- **Two implementations check each other.** Python is the reference; the browser engine is a port with no dependencies. The parity tests run both on the same data and compare every number.
- **The optimizers are exact.** Both languages solve the quadratic problems with the same active-set method. On 4,000 random problems the largest gap from the optimality conditions was 2 × 10⁻¹³.

## How the live data works

```text
 GitHub Actions                    data branch                  your browser
┌──────────────────────────┐      ┌───────────────────────┐      ┌───────────────────────────┐
│ update-data.yml          │      │ manifest.json         │      │ live.js      load, convert│
│  quotes, daily history,  │ ───► │  quotes, data checks  │ ───► │              currencies   │
│  factors, consumer prices│      │ history/<TICKER>.json │      │ engine.js    metrics,     │
│ request-ticker.yml       │      │ factors, inflation    │      │ models.js    optimizers,  │
│  adds tickers from issues│      │ custom.json           │      │              backtests    │
└──────────────────────────┘      └───────────────────────┘      └───────────────────────────┘
```

- **Refresh.** The workflow is scheduled every half hour in trading hours, but GitHub starts scheduled runs only when it has capacity: in practice prices are updated several times a day. The age of the prices is always written at the top of the page, which looks for new ones every 5 minutes or when **Refresh data** is pressed. The button reads what has been published: it cannot make GitHub download prices sooner. The dot next to the age is green only when the markets are open and the prices are less than an hour old, amber when they are older.
- **All free.** Prices come from Yahoo Finance, factors from the Kenneth R. French Data Library, consumer prices from the [OECD](https://data-explorer.oecd.org/) (CC BY 4.0). Actions and Pages cost nothing on a public repository.
- **Any ticker.** Search for one that is missing and a window proposes the closest matches and links to an issue form. A workflow checks it on Yahoo Finance, adds it, answers and closes the issue. The issue text is never placed in a shell command.
- **Nothing is left out in silence.** A window opens when a ticker has no data, when a link or a file asks for one, when a download fails, when an asset has stopped trading, and when there is no inflation for the currency in use. The period note says when a young asset shortens the history.
- **Failures are contained.** Assets that cannot be refreshed keep their last data and are marked stale; a total outage never overwrites good data. If fewer than 90% refresh, the workflow opens an issue and closes it when updates work again.
- **Fallback.** Without live data the page runs on simulated prices, clearly labeled, or on your own CSV.

## Quick start

```bash
git clone https://github.com/edoardoterra/portfolio-analyzer.git
cd portfolio-analyzer
pip install -e ".[dev,live]"

# Live data from Yahoo Finance in euros, with the advanced sections
portfolio-analyzer --tickers SPY,EFA,TLT,GLD --weights SPY=0.4,EFA=0.2,TLT=0.25,GLD=0.15 \
  --period max --currency EUR --benchmark SPY --backtest --var-test --stress

# Or any CSV of daily prices
portfolio-analyzer examples/sample_prices.csv --optimize max-sharpe --max-weight 0.6 --json report.json
```

As a library:

```python
import numpy as np
from portfolio_analyzer import analyze, backtest, covariance, market, metrics, riskmodels

prices = market.prices_from_yahoo(["SPY", "TLT", "GLD", "VWCE.DE"], period="max", base="EUR")
report = analyze(prices, {"SPY": 0.4, "TLT": 0.3, "GLD": 0.1, "VWCE.DE": 0.2}, rebalance="quarterly", rf=0.02)

w = np.array([0.4, 0.3, 0.1, 0.2])
returns = prices.pct_change().dropna()
per_year = metrics.observed_periods_per_year(prices.index)           # trading days these assets share in a year
cov, delta = covariance.ledoit_wolf(returns.to_numpy(), per_year)    # shrunk covariance and its intensity
oos = backtest.walk_forward(returns, w, lookback=504)                # rules that only see the past
var = riskmodels.var_backtest((returns @ w).to_numpy(), level=0.99)  # Kupiec, Christoffersen, Basel zones
```

The dashboard on your computer, with simulated prices in the live format:

```bash
python scripts/update_market_data.py --out docs/dev-data --simulate
python -m http.server --directory docs 8000
# open http://localhost:8000/index.html?data=dev-data/
```

## Project structure

```text
portfolio_analyzer/      Python package
  metrics.py             return, risk, tail-risk and benchmark metrics, Sharpe interval, worst falls
  portfolio.py           rebalancing, risk contributions, rolling and monthly views
  optimize.py            exact quadratic solver, min variance, max Sharpe, risk parity, frontier
  covariance.py          sample and Ledoit-Wolf covariance
  backtest.py            walk-forward backtest with costs, bootstrap of the Sharpe ratios
  riskmodels.py          EWMA, GARCH(1,1), VaR forecasts and their tests
  plan.py  inflation.py  monthly deposits on real history, consumer prices
  stress.py  factors.py  blacklitterman.py  simulation.py
  market.py              universe, downloads, data checks, ticker requests, currencies
  analysis.py  cli.py    one-call report and command line
docs/                    the dashboard, served by GitHub Pages
  js/engine.js           the Python calculations, ported
  js/models.js           backtest, VaR models, stress tests, factors, Black-Litterman
  js/kit.js              canvas charts: animation, measuring, zoom, timeline, keyboard
  js/guide.js            the guided reading of each chart
  js/gaps.js             the window that opens when data are missing
  js/live.js  app.js  sections.js  format.js  info.js
  js/i18n.js  js/lang/   English, Italian, French
scripts/                 data updater, ticker requests, sample data, pictures, file stamps
tests/                   unit, parity, language and browser tests
```

Every formula and design choice is explained in the [study guide](STUDY_GUIDE.md); changes are in the [changelog](CHANGELOG.md).

## Tests

```bash
pytest                      # unit, Python/JavaScript parity and translations
pytest -m e2e tests/e2e     # the dashboard in Chromium (pip install -e ".[e2e]" && playwright install chromium)
E2E_BROWSER=webkit pytest -m e2e tests/e2e     # the same in Safari's engine, or firefox
ruff check . && mypy        # style and types
```

- **Known values and properties:** hand-computed metrics, GARCH parameters recovered from simulated data, the Basel table, factor betas recovered from synthetic returns, a cost-free backtest equal to the plain simulation, Black-Litterman returning the starting weights without views.
- **Parity:** every metric, optimizer, backtest, VaR test, stress test and regression computed in Python and in Node on the same data.
- **Languages:** no text without a translation, no translation without a text, the same placeholders in all three.
- **Browser:** every tab in every language, zoom, timeline, crises, every guided reading, every handle, missing data, every width from 320 to 1500 pixels, undo, import, exports, 12 assets, a phone screen; any console error fails the test.

CI runs on Python 3.10 to 3.13, and in the browser engines of Chrome, Firefox and Safari (WebKit on Linux: close to Safari on a Mac or an iPhone, not identical).

## Limitations

- **Survivorship bias.** The list of assets was written today, from companies and funds that still exist. Backtests on it look better than an investor's real choices would have.
- **Yahoo Finance is an unofficial source.** Prices can be late, revised or wrong, and its terms allow personal, non-commercial use only.
- **Indices are price indices.** `^GSPC` and similar leave out dividends, funds and shares include them. Compare with a fund such as SPY or ACWI.
- **Inflation is the national average** of the currency in use, published about a month late; until the next figure the last one is kept.
- **Expected returns are past averages,** the least reliable input of every optimizer and of the projection.
- **Fama-French factors** are in US dollars and about a month late; the regression uses the portfolio in dollars.
- Markets are compared on their common dates; different closing times lower the measured correlations a little.
- Long-only portfolios without debt. Costs are proportional; taxes and market impact are left out.

## Disclaimer

Educational project. Nothing here is investment advice, and past performance does not predict future returns.

This is a personal project. The views, code, and opinions expressed here are my own and do not represent those of my current or past employers.

## License

MIT, see [LICENSE](LICENSE). IBM Plex Sans and Newsreader are bundled under the SIL Open Font License.

Made by [Edoardo Terra](https://edoardoterra.com/).

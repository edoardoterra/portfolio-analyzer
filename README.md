# Portfolio Analyzer

[![tests](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml)
[![coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/edoardoterra/portfolio-analyzer/badges/coverage.json)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml)
[![market data](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![live demo](https://img.shields.io/badge/demo-live-14233a.svg)](https://edoardoterra.github.io/portfolio-analyzer/)

Live portfolio analytics on real market data. Build a mix of 150+ stocks, ETFs, indices, bonds, currencies and crypto, and see how it really behaves: risk and return, out-of-sample backtests of the optimizers, VaR models tested day by day, historical stress tests, Fama-French factor exposures, Black-Litterman views and Monte Carlo projections.

It is two things that compute the same numbers: a tested **Python package with a CLI**, and an **interactive dashboard** that runs entirely in the browser and refreshes its prices every time you open it.

**[Open the live dashboard](https://edoardoterra.github.io/portfolio-analyzer/)**

![Dashboard with the summary sentence, live prices and key metrics](docs/assets/screenshot.png)

## What it does

| Area | Included |
|---|---|
| **Live data** | 158 assets plus any Yahoo Finance ticker on request; quotes every 30 minutes; daily adjusted prices since 2000; automatic checks for suspicious jumps, frozen or stale prices |
| **Return and risk** | CAGR, volatility, maximum drawdown with recovery, skewness, kurtosis, Sharpe, Sortino, Calmar, monthly returns |
| **Tail risk** | Historical, Gaussian and Cornish-Fisher VaR, CVaR; **VaR models backtested day by day**: historical, Gaussian, EWMA and GARCH(1,1), with Kupiec and Christoffersen tests and Basel traffic-light zones |
| **Benchmark** | Any asset: beta, alpha, tracking error, information ratio, rolling beta |
| **Optimization** | Minimum variance, maximum Sharpe, risk parity and efficient frontier on the sample or **Ledoit-Wolf shrunk covariance**; **Black-Litterman** with your own views and confidence |
| **Backtest** | **Walk-forward, out-of-sample** test of five allocation rules with monthly or quarterly rebalancing and trading costs, against their in-sample promise |
| **Stress tests** | Eleven market episodes since 2000 (dot-com, 2008, euro crisis, Covid-19, 2022 rates, 2025 tariffs…), buy and hold, in your currency |
| **Factors** | Daily **Fama-French five factors plus momentum** regression (US or developed markets) with Newey-West t-stats and return attribution |
| **Your money** | Positions with units, cost and purchase date: value and profit or loss split between price and exchange rate; a pinned portfolio to **compare** two mixes side by side |
| **Currencies** | Every price converted to USD, EUR, GBP, CHF or JPY with daily exchange rates, or kept local |
| **Simulation** | Monte Carlo by bootstrap of historical returns (daily or 20-day blocks) |
| **Output** | Share link for every portfolio and setting, printable PDF report, JSON report, CSV series |

Every metric, setting and chart has an **info point (i)** with a plain-language explanation, the exact formula and how to read the number.

![Efficient frontier with Ledoit-Wolf covariance, random portfolios and optimized portfolios](docs/assets/frontier.png)

The backtest keeps the optimizers honest. In December 2026, with hindsight, Max Sharpe promised a Sharpe ratio of 0.80 on this mix over ten years; choosing its weights only from the past two years, it delivered 0.49, with 270% turnover a year. In the VaR test, GARCH(1,1) had the breach count closest to the target.

![Out-of-sample backtest of five allocation rules on real data](docs/assets/backtest.png)

![VaR forecasts tested day by day with Kupiec and Christoffersen tests](docs/assets/var.png)

## How the live data works

```
GitHub Actions                                   data branch                         your browser
┌───────────────────────────────┐  force-push  ┌─────────────────────────┐  fetch  ┌──────────────────────────────┐
│ update-data.yml, every 30 min │ ───────────► │ manifest.json           │ ──────► │ live.js    load, convert,    │
│  yfinance: quotes (5-min)     │              │  quotes, data checks    │         │            align             │
│  yfinance: daily since 2000   │              │ history/<TICKER>.json   │         │ engine.js  metrics           │
│  Ken French: factors (daily)  │              │ factors/us.json …       │         │ models.js  backtest, GARCH,  │
│ request-ticker.yml, on issue  │              │ custom.json (requests)  │         │            factors, BL …     │
└───────────────────────────────┘              └─────────────────────────┘         └──────────────────────────────┘
```

- **No server.** Workflows download prices from Yahoo Finance (through [yfinance](https://github.com/ranaroussi/yfinance)) and factors from the [Kenneth R. French Data Library](https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html), and publish static JSON on the `data` branch. The page reads it on every visit and checks for new prices every 5 minutes.
- **Any ticker.** Search for a ticker that is not tracked and the page offers a link to a GitHub issue form. A workflow checks the ticker on Yahoo Finance, adds it, answers on the issue and closes it; it is in the search a few minutes later. The issue text is never placed in a shell command.
- **Self-monitoring.** If fewer than 90% of the assets refresh, the workflow opens an issue (and closes it when updates work again). It also keeps its own schedule enabled, since GitHub pauses scheduled workflows after 60 days without activity.
- **Small and safe.** The `data` branch always holds a single amended commit. Failed assets keep their last data and are marked stale; a total outage never overwrites good data. If live data cannot be loaded, the page runs on simulated sample prices, or on your own CSV.

## Quick start

### In the browser

Open the [live dashboard](https://edoardoterra.github.io/portfolio-analyzer/). Search tickers in the side panel, set weights, pick a currency and a benchmark, and explore the tabs. **Copy share link** sends the exact portfolio; **Save report as PDF** prints the overview, risk and stress tabs.

### Python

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
from portfolio_analyzer import analyze, backtest, covariance, market, riskmodels, stress

prices = market.prices_from_yahoo(["SPY", "TLT", "GLD", "VWCE.DE"], period="max", base="EUR")
report = analyze(prices, {"SPY": 0.4, "TLT": 0.3, "GLD": 0.1, "VWCE.DE": 0.2}, rebalance="quarterly", rf=0.02)

w = np.array([0.4, 0.3, 0.1, 0.2])
returns = prices.pct_change().dropna()
cov, delta = covariance.ledoit_wolf(returns.to_numpy())             # shrunk covariance and intensity
oos = backtest.walk_forward(returns, w, lookback=504)               # out-of-sample rules
var = riskmodels.var_backtest((returns @ w).to_numpy(), level=0.99)  # Kupiec, Christoffersen, zones
crises = stress.stress_table({c: prices[c] for c in prices}, report["weights"])
```

### Run the dashboard locally

```bash
python scripts/update_market_data.py --out docs/dev-data --simulate   # simulated prices and factors, live format
python -m http.server --directory docs 8000
# open http://localhost:8000/index.html?data=dev-data/
```

## Design

- **One set of formulas, two implementations.** `portfolio_analyzer/` (Python, NumPy/pandas/SciPy) is the reference. `docs/js/engine.js` and `docs/js/models.js` are dependency-free ports used by the dashboard. The parity tests run them in Node on the same data and check that every number matches Python: metrics to 1e-9, Ledoit-Wolf, GARCH, VaR forecasts and backtests, stress tests, factor regressions and Black-Litterman exactly; optimizer-based results to solver precision.
- **Deterministic GARCH.** The GARCH(1,1) estimates come from a fixed pattern search with variance targeting, the same steps in both languages, so the browser and Python agree to the last digit.
- **Honest optimization.** The Optimize tab shows what hindsight promises; the Backtest tab shows what the same rules deliver when they only see the past. Ledoit-Wolf shrinkage is the default for the optimizers.
- **Conventions:** 252 periods per year; per-period risk-free rate `(1 + rf)^(1/252) − 1`; sample standard deviation; population skewness and kurtosis; linear-interpolation quantiles; adjusted closes (total return).
- **Interface:** a research-note layout (IBM Plex Sans and Newsreader, bundled), Chart.js with small custom plugins and synchronized zoom, a colorblind-checked palette, keyboard-accessible tabs and info points, reduced motion respected, light and dark themes. Everything is bundled in `docs/vendor/`: no CDN at runtime.

Every formula is in [`STUDY_GUIDE.md`](STUDY_GUIDE.md) and in the Methodology section of the dashboard.

## Project structure

```
portfolio_analyzer/      Python package
  metrics.py             return, risk, tail-risk and benchmark metrics
  portfolio.py           rebalancing, risk contributions, rolling and monthly views
  optimize.py            min variance, max Sharpe, risk parity, efficient frontier
  covariance.py          sample and Ledoit-Wolf (constant correlation) covariance
  backtest.py            walk-forward out-of-sample backtest with costs
  riskmodels.py          EWMA, GARCH(1,1), VaR forecasts, Kupiec, Christoffersen, traffic light
  stress.py              historical stress scenarios
  factors.py             Fama-French data and Newey-West factor regression
  blacklitterman.py      implied returns and posterior with views
  simulation.py          bootstrap Monte Carlo
  market.py              universe, Yahoo Finance downloads, data checks, ticker requests, currencies
  analysis.py, cli.py    one-call report and command-line interface
docs/                    the dashboard (GitHub Pages)
  js/engine.js  js/models.js  js/live.js  js/charts.js  js/sections.js  js/app.js  js/info.js
scripts/                 market data updater, ticker request handler, sample data
tests/                   unit, parity (Python vs JavaScript) and browser end-to-end tests
.github/workflows/       tests, market data, ticker requests, release
```

## Tests

```bash
pytest                      # 84 unit and parity tests
pytest -m e2e tests/e2e     # 5 browser tests (pip install -e ".[e2e]" && playwright install chromium)
ruff check . && mypy        # style and types
```

Known-value checks for every metric; GARCH parameter recovery on simulated data; the Basel traffic-light table; Christoffersen detecting clustered breaches; a fixed-weight backtest without costs matching the plain simulation exactly; factor betas recovered from synthetic data; Black-Litterman returning the starting weights without views; the data pipeline with fake providers (history since 2000, data checks, failures keep previous data, ticker validation); and Python/JavaScript parity for all of it. The browser tests open every tab with simulated data and fail on any console error. CI runs on Python 3.10 to 3.13 and publishes the coverage badge.

## Releases and PyPI

Publishing a GitHub release builds the wheel and source archive and attaches them to the release. PyPI upload (package name `portfolio-analyzer-live`) uses trusted publishing and turns on when the repository variable `PYPI_PUBLISH` is `true`; see the comments in `.github/workflows/release.yml`. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Limitations

- Yahoo Finance is an unofficial source: data can be delayed, revised or briefly unavailable, and its terms limit use to personal, non-commercial purposes. This project is educational.
- Fama-French factors are US-dollar returns published with a delay of about a month; the regression uses the portfolio converted to dollars.
- Expected returns are noisy whatever the method; the backtest shows how much that matters. Stress tests replay history and do not predict the next crisis.
- Markets with different holidays are compared on common dates; different closing times slightly lower measured correlations.
- Long-only, fully invested portfolios; the backtest charges proportional costs but no taxes or market impact.

## Disclaimer

Educational project. Nothing here is investment advice.

This is a personal project. The views, code, and opinions expressed here are my own and do not represent those of my current or past employers.

## License

MIT, see [LICENSE](LICENSE). Chart.js, chartjs-plugin-zoom and Hammer.js are bundled under their MIT licenses; IBM Plex Sans and Newsreader under the SIL Open Font License.

Made by [Edoardo Terra](https://edoardoterra.com).

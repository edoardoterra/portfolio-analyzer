# Portfolio Analyzer

[![tests](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/tests.yml)
[![market data](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml/badge.svg)](https://github.com/edoardoterra/portfolio-analyzer/actions/workflows/update-data.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![live demo](https://img.shields.io/badge/demo-live-black.svg)](https://edoardoterra.github.io/portfolio-analyzer/)

Live portfolio analytics on real market data: risk, return, long-only optimization and Monte Carlo projections for any mix of 150+ stocks, ETFs, indices, currencies and crypto. A tested **Python package with a CLI**, and an **interactive dashboard** that runs the same calculations in the browser and refreshes its prices every time you open it.

**[Open the live dashboard →](https://edoardoterra.github.io/portfolio-analyzer/)**

![Dashboard with live prices, KPIs and charts](docs/assets/screenshot.png)

## What it does

| Area | Included |
|---|---|
| **Live data** | 158 assets (US and European stocks, ETFs, indices, bonds, gold, currencies, crypto), quotes every 30 minutes, 10 years of daily adjusted prices |
| **Return** | CAGR, total return, best day, share of positive days, monthly and yearly returns |
| **Risk** | Annualized volatility, maximum drawdown with peak, trough and recovery dates, skewness, excess kurtosis |
| **Tail risk** | Value at Risk: historical, Gaussian and Cornish-Fisher; CVaR (Expected Shortfall) |
| **Risk-adjusted** | Sharpe, Sortino, Calmar |
| **Benchmark** | Any tracked asset: beta, Jensen's alpha, correlation, tracking error, information ratio, rolling beta |
| **Currencies** | Every price converted to USD, EUR, GBP, CHF or JPY with daily exchange rates, or kept in local currencies |
| **Portfolio construction** | Daily, monthly, quarterly rebalancing or buy and hold, with weights that drift between rebalances |
| **Diversification** | Risk contribution per asset (Euler decomposition), diversification ratio, correlation matrix |
| **Optimization** | Minimum variance, maximum Sharpe, risk parity, efficient frontier, optional weight cap |
| **Simulation** | Monte Carlo projection by bootstrap of historical returns (daily or 20-day blocks) |

The dashboard adds a scrolling market tape, live price cards with intraday sparklines and market status, ticker search, a shareable link for every portfolio, interactive charts (synchronized zoom and crosshair across time charts, click the efficient frontier to load a portfolio, animated transitions) and an **info point (ⓘ) on every metric, setting and chart** with a plain-language explanation, the exact formula and how to read the number.

![Efficient frontier with random portfolios, capital market line and optimized portfolios](docs/assets/frontier.png)

## How the live data works

```
GitHub Actions (every 30 min)                     data branch                     your browser
┌──────────────────────────────┐   force-push   ┌──────────────────────┐  fetch  ┌─────────────────────────────┐
│ scripts/update_market_data.py │ ─────────────► │ manifest.json        │ ──────► │ live.js: merge quote into   │
│  yfinance → quotes (5-min)    │                │  quotes + sparklines │         │  history, convert currency, │
│  yfinance → 10y daily history │                │ history/<TICKER>.json│         │  align dates                │
│  (history refreshed daily)    │                │  daily adjusted close│         │ engine.js: every metric     │
└──────────────────────────────┘                └──────────────────────┘         │ charts.js: interactive plots│
                                                                                  └─────────────────────────────┘
```

- **No server.** `.github/workflows/update-data.yml` downloads prices from Yahoo Finance (through the open-source [yfinance](https://github.com/ranaroussi/yfinance) library) and publishes them as static JSON files on the `data` branch. The page reads them from `raw.githubusercontent.com` every time it opens and checks for new data every 5 minutes while it stays open.
- **Always current.** The latest quote is appended to each daily history, so the last point of every chart is at most about 30 minutes old (plus the delay of each exchange on Yahoo Finance).
- **Small and safe.** The `data` branch always holds one commit, amended on every run, so the repository does not grow. If the source is down, assets keep their last data and are marked stale; a total outage never overwrites good data.
- **Fallback.** If live data cannot be loaded, the page says so and runs on simulated sample prices. You can also upload your own CSV.

## Quick start

### In the browser

Open the [live dashboard](https://edoardoterra.github.io/portfolio-analyzer/). Search for tickers in the side panel, set weights, pick a currency and a benchmark, and use **Copy share link** to send the exact portfolio to someone.

### Python

```bash
git clone https://github.com/edoardoterra/portfolio-analyzer.git
cd portfolio-analyzer
pip install -e ".[dev,live]"

# Live data from Yahoo Finance, converted to euros
portfolio-analyzer --tickers SPY,EFA,TLT,GLD --weights SPY=0.4,EFA=0.2,TLT=0.25,GLD=0.15 \
  --period 10y --currency EUR --benchmark SPY

# Or any CSV of daily prices
portfolio-analyzer examples/sample_prices.csv --optimize max-sharpe --max-weight 0.6 --json report.json
```

Other options: `--optimize max-sharpe|min-variance|risk-parity`, `--rebalance daily|monthly|quarterly|none`, `--risk-free 0.03`, `--var-level 0.99`, `--start/--end YYYY-MM-DD`.

As a library:

```python
from portfolio_analyzer import analyze, market, bootstrap_paths, fan, simulate

prices = market.prices_from_yahoo(["SPY", "TLT", "GLD", "VWCE.DE"], period="5y", base="EUR")
report = analyze(prices, {"SPY": 0.4, "TLT": 0.3, "GLD": 0.1, "VWCE.DE": 0.2}, rebalance="quarterly", rf=0.02)
report["summary"]["Portfolio"]["sharpe"]
report["optimal"]["risk_parity"]["weights"]

returns, held_weights = simulate(prices, {"SPY": 0.6, "TLT": 0.4}, "none")
bands = fan(bootstrap_paths(returns, years=5, block=20))["bands"]   # 5th..95th percentiles
```

### Run the dashboard locally

```bash
python scripts/update_market_data.py --out docs/dev-data --simulate   # simulated prices, same format as live
python -m http.server --directory docs 8000
# open http://localhost:8000/index.html?data=dev-data/
```

## Input format for your own data

A CSV with a date column (`YYYY-MM-DD`) followed by one column of daily prices per asset (up to 8), comma or semicolon separated. Use prices adjusted for dividends and splits. Rows where any asset has no price are dropped.

```
Date,EQUITY,BONDS,COMMODITY,GROWTH
2021-01-04,100.0,100.0,100.0,100.0
2021-01-05,100.2645,100.1669,99.3673,98.8742
```

`examples/sample_prices.csv` is **simulated** (see `scripts/make_sample_data.py`).

## Design

- **One set of formulas, two implementations.** `portfolio_analyzer/` (Python, NumPy/pandas/SciPy) is the reference. `docs/js/engine.js` is a dependency-free port used by the dashboard. `tests/test_js_parity.py` runs the JavaScript engine in Node on the same data and checks that every number matches Python (to 1e-9 for the metrics), including currency conversion and date alignment, and that the JavaScript optimizer lands on SciPy's optimum.
- **Conventions:** 252 periods per year; per-period risk-free rate `(1 + rf)^(1/252) − 1`; sample standard deviation; population skewness and kurtosis; linear-interpolation quantiles; adjusted closes (total return).
- **Optimizers:** SciPy SLSQP in Python. In the browser, an accelerated projected-gradient solver (FISTA with restart) on the capped simplex, a sweep over risk aversion for the frontier, and a golden-section search for the tangency portfolio. Risk parity uses the same cyclical coordinate descent in both.
- **Charts:** Chart.js with small custom plugins (linked crosshair, drawdown band, collision-free labels, VaR lines, reveal animation) and chartjs-plugin-zoom, all bundled in `docs/vendor/` so the page has no runtime dependency on a CDN. Colors come from a colorblind-checked palette; animations turn off when the system asks for reduced motion.

Every formula is in [`STUDY_GUIDE.md`](STUDY_GUIDE.md) and in the Methodology section of the dashboard.

## Project structure

```
portfolio_analyzer/      Python package
  data.py                CSV loading and validation
  metrics.py             return, risk, tail-risk and benchmark metrics
  portfolio.py           rebalancing, risk contributions, rolling and monthly views
  optimize.py            min variance, max Sharpe, risk parity, efficient frontier
  simulation.py          bootstrap Monte Carlo
  market.py              tracked universe, Yahoo Finance downloads, currency conversion, alignment
  analysis.py            one call that returns the full report as JSON-ready data
  cli.py                 command-line interface
  data/universe.json     the 158 tracked assets
docs/                    the dashboard (GitHub Pages)
  js/engine.js           calculations     js/live.js     data loading
  js/charts.js           charts           js/app.js      interface
  js/info.js             info points      vendor/        Chart.js, zoom plugin, Hammer.js
scripts/                 market data updater, sample data generator
tests/                   pytest suite, including the Python/JavaScript parity tests
.github/workflows/       tests, and the 30-minute market data update
```

## Tests

```bash
pytest -v
```

55 tests: known-value checks for every metric, rebalancing behavior, optimizer properties (minimum variance beats 3,000 random portfolios, risk parity equalizes contributions, caps are respected), the market data pipeline with a fake provider (fresh history is not downloaded twice, failures keep the previous data, a total outage does not overwrite anything), currency conversion with gaps in exchange rates, input validation, CLI, and Python/JavaScript parity. GitHub Actions runs them on Python 3.10 to 3.13.

## Limitations

- Yahoo Finance is an unofficial source: data can be delayed, revised or briefly unavailable, and its terms limit use to personal, non-commercial purposes. This project is educational.
- All estimates are historical. Expected returns in particular are noisy, so optimized weights can change a lot with the period chosen.
- Markets with different holidays are compared only on common dates; different closing times across time zones slightly lower measured correlations.
- No transaction costs, taxes or slippage; long-only, fully invested portfolios.
- GitHub can pause scheduled workflows in public repositories after 60 days without activity. If the prices stop updating, re-enable *update market data* from the Actions tab.

## Disclaimer

Educational project. Nothing here is investment advice.

## License

MIT, see [LICENSE](LICENSE). Chart.js, chartjs-plugin-zoom and Hammer.js are bundled under their own MIT licenses.

Made by [Edoardo Terra](https://edoardoterra.com).

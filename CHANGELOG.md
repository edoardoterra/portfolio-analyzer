# Changelog

All notable changes to this project. Versions follow [semantic versioning](https://semver.org/).

## [1.0.0] - 2026-12-20

First public release.

### Analytics
- Risk and return metrics, tail risk (historical, Gaussian and Cornish-Fisher VaR, CVaR), benchmark statistics, rebalancing with drifting weights, risk contributions, monthly returns.
- Long-only optimization: minimum variance, maximum Sharpe, risk parity, efficient frontier, weight caps.
- Ledoit-Wolf covariance shrinkage (constant-correlation target), used by the optimizers by default in the dashboard.
- Walk-forward out-of-sample backtest of five allocation rules with trading costs and turnover.
- VaR models (historical, Gaussian, EWMA, GARCH(1,1)) forecast day by day and backtested with Kupiec, Christoffersen and conditional coverage tests and Basel traffic-light zones.
- Eleven historical stress scenarios from 2000 to 2025.
- Fama-French five factors plus momentum regression (US and developed markets) with Newey-West standard errors.
- Black-Litterman expected returns and weights from user views with confidence levels.
- Monte Carlo projection by bootstrap.

### Data
- 158 tracked assets, quotes every 30 minutes and daily history since 2000 from Yahoo Finance, published on the `data` branch by GitHub Actions.
- Data checks for suspicious jumps, frozen and stale prices.
- "Request a ticker" issue form handled by a workflow.
- Automatic issue when the data update fails, closed when it recovers; the schedule keeps itself enabled.
- Currency conversion to USD, EUR, GBP, CHF or JPY.

### Dashboard
- Research-note design with a plain-language summary sentence, tabs, light and dark themes, bundled fonts.
- Holdings with profit or loss split between price and exchange rate; pinned portfolio comparison; printable report; share links.
- Info point on every metric, setting and chart.

### Engineering
- Python package and CLI (`--backtest`, `--var-test`, `--stress`), browser engine with Python/JavaScript parity tests, Playwright end-to-end tests, ruff, mypy, coverage badge, release workflow with optional PyPI trusted publishing.

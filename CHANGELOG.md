# Changelog

All notable changes to this project. Versions follow [semantic versioning](https://semver.org/).

## [2.4.0] - 2026-12-30

### Easier to start with
- **A simple view for new visitors**: the mix, its result, four numbers in plain words (return a year, worst fall, a bad day in money, a normal year) and four sections. No Sharpe ratios, no settings to choose first. **Full** in the header brings back everything, and the choice is remembered. A link to an advanced section opens the full view by itself.
- In the simple view the usual benchmarks are called by what they are: "world shares (ACWI)".

### Phones
- One part of the page at a time, with a bar at the bottom: the result, the mix, the analysis. Before, the analysis was more than three screens below.
- While the mix changes, its value, return and worst fall stay at the top with a small chart, what the change did, and **Undo**.

### More assets
- 335 instead of 158: the Italian large companies, most of the largest European ones, more US and Asian shares, the funds most used in Europe, more crypto. Same free source.

### Every browser
- The browser tests now run in the engines of Chrome, Firefox and Safari. They found one defect in Safari: between 560 and 700 pixels the page could scroll sideways.
- A pinch on a Mac trackpad zooms the charts in Safari too.

## [2.3.0] - 2026-12-30

### Your plan
- Monthly deposits on the real history, not only in the projection: the headline says what you paid in, what you gained and the return a year on those deposits, and the chart shows the money paid in.
- **In today's money** takes inflation out of the amounts and of the return, with consumer prices from the OECD for dollars, euros, pounds, Swiss francs and yen.

### Missing data is always said
- A window opens when a ticker has no data. It proposes the closest matches, links to the request that adds it for free, and offers to use a file instead. It also covers links and broker files with unknown tickers, downloads that fail (try again, or go on without that asset), assets that stopped trading, and currencies without a single inflation.
- The search no longer adds an asset that only looks like the ticker typed: `BA` used to add Bank of America. It also understands common names, such as Google, and ignores accents.
- When a young asset shortens the history, the period says it.
- The dot next to the age of the prices turns amber when the markets are open and the prices are more than an hour old. Before, it stayed green.

### Charts
- Changing period is a continuous zoom: the dates travel, on the chart and on the timeline together.
- The portfolio stands out from the other lines, with its value in a filled label. What comes after the day under the pointer steps back, and the value is written on the axis.
- New entrances: axes, lines, then names; bars that land, the cloud of the frontier that opens from its centre, simulated futures one after the other, tables of colours cell by cell. Charts below the window wait to be seen.
- The cloud of random mixes is coloured by return per unit of risk. Pointing at a stacked chart lights up one asset.

### Dashboard
- The page is black, always: the light theme and its switch are gone. Only the PDF stays on white paper.
- **Refresh data** at the top looks for new prices at once and says how it went.
- The header no longer runs off the screen between 560 and 780 pixels, or on very small phones.

### Package
- New modules `plan` (`plan.plan`, `plan.yearly_return`) and `inflation`, equal in the browser engine.

## [2.2.0] - 2026-12-29

### Easier to understand
- Every chart starts with a sentence that says what it shows, in plain words and with the numbers on screen. The technical note comes after it.
- **How to read it**: a guided reading on every chart. It points at the real marks, one step at a time, with the numbers of the portfolio you are looking at.
- Money instead of an index: the headline, the main chart and the backtest say what an amount would have become. The amount is a click away, in the headline.
- A click on any of the eight numbers explains what it means for your portfolio, before the definition and the formula.

### More interactive
- Before and now: a change of the mix shows its effect on value, return, volatility and worst fall, with the old portfolio as a dotted line. **Undo** goes back one change at a time.
- Moving a slider keeps the total at 100%: the other weights give way in proportion.
- Handles to drag: the weights in the risk chart, the ring along the efficient frontier, the goal in the projection.
- Projection with monthly deposits and a goal: how likely it is, and when half of the futures reach it.
- **Relive it** plays a crisis day by day; two buttons move to the previous and the next one.
- Pointing at an asset in the list lights up its line on every chart.

### Fixed
- The chart of the weights along the efficient frontier was hidden by a style rule since 2.1.0.
- The stress tests open on the worst crisis in which every asset already had prices. Before, a crisis lived through by one asset out of four could come first.
- The projection now ends on the last day of the horizon instead of a few days before.

### Package
- `simulation.bootstrap_paths` has `monthly_contribution`, and `simulation.fan` has `invested`, equal in the browser engine.

## [2.1.0] - 2026-12-29

### Dashboard
- The first screen fits the window: the mix, the chart and the timeline are visible together on a laptop or beside a side panel.
- A click on a tab brings its first chart on screen. Before, most of it stayed below the edge of the window.
- A young benchmark no longer hides the older history of the portfolio: the default mix now starts in 2004 instead of 2008, with the 2008 crisis on the timeline. Before the benchmark's first price the comparison is left out, and the page says so.
- Example portfolios to start from: 60/40, permanent, all-weather and others.
- A short hint on what the main chart can do, and a button to go back to the mix.
- Text on colored cells always has a contrast of at least 4.5 to 1; clearer names for screen readers.

### Engineering
- Styles and scripts carry a stamp of their content, so an update reaches every browser at once.
- GitHub Actions on their current versions.

## [2.0.0] - 2026-12-29

### Changed: numbers
- **Annual figures use calendar years.** The number of returns in a year is measured from the dates instead of assuming 252. Mixes of markets with different holidays, and crypto, were overstated or understated: an 8% growth rate could read 8.8% on a US, Italian and Japanese mix, or 5.4% on crypto.
- **Exact optimizers.** Minimum variance and maximum Sharpe use the same active-set method in Python and JavaScript. The search used before in the browser could stop at the wrong maximum on some windows.
- Ledoit-Wolf is the default covariance everywhere: the Python package used the sample covariance while the dashboard used shrinkage.
- The simulated data reproduces the past crises, so the demo without live prices is realistic.

### Added: analytics
- 95% interval on every Sharpe ratio (Mertens, 2002).
- Paired block bootstrap in the backtest: it says whether the differences between the rules could be luck.
- The five worst falls with peak, lowest point and recovery.
- Expected return as an input of the Monte Carlo projection.
- Up to 12 assets (8 before).
- Positions imported from a broker's CSV.

### Changed: dashboard
- New design: one screen with the mix, its history and a timeline with the market crises on it.
- The period on the timeline is the period of every number. Charts can be measured, zoomed, panned, played and read with the keyboard; tables and metrics follow while you move.
- New chart engine on canvas, written for this project. Chart.js, its zoom plugin and Hammer.js are gone: the dashboard has no JavaScript dependencies.
- Every chart has its table, CSV, image and full screen.
- A loading graphic on the charts that need time, and tabs that open many times faster.
- Efficient frontier with a slider along the curve and the weights at every point.
- English, Italian and French.
- The page states its limits: survivorship bias, price indices, taxes and fees.
- PDF report redrawn for white paper, with the weights.
- A link pasted on the open page now loads its portfolio.

### Changed: data
- The text no longer promises prices every 30 minutes: GitHub skips many scheduled runs. Prices are updated several times a day and the page shows their age.
- The schedule covers trading hours instead of the whole night.

### Engineering
- Tests for translations, bootstrap, intervals, worst falls and exact optimizers in both languages; browser tests for navigation, languages, phone screens, import, export and print.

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

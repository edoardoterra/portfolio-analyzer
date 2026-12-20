# Study guide

This guide walks through the project in the order the data flows, explains every formula and design choice, and points to the function that implements it. Python names refer to `portfolio_analyzer/`; JavaScript names refer to `docs/js/engine.js`, which mirrors Python one function at a time.

Suggested reading order: `data.py` → `metrics.py` → `portfolio.py` → `optimize.py` → `simulation.py` → `market.py` → `analysis.py` → `cli.py`, then `engine.js`, `live.js`, `charts.js` and `app.js`, then the tests.

---

## 1. From prices to returns

`data.load_prices` reads a wide CSV (date, then one column per asset), sorts by date, drops rows with a missing price, and rejects non-positive prices, duplicated dates and more than 8 assets. Dates must be ISO (`YYYY-MM-DD`) so Python and JavaScript parse them identically.

`data.simple_returns`: `r_t = P_t / P_{t−1} − 1`.

**Why simple returns, not log returns?** A portfolio's return over one period is the weighted sum of its assets' *simple* returns, `r_p = Σ w_i r_i`. That property does not hold for log returns. Log returns add up over time; simple returns add up across assets. A portfolio tool needs the second property.

## 2. Annualization

With `P = 252` trading days:

- mean return: `μ_annual = mean(r) × P`
- volatility: `σ_annual = stdev(r) × √P`. Variances add over independent periods, so variance scales with time and volatility with its square root.

The annual risk-free rate becomes a per-period rate by compounding: `rf_p = (1 + rf)^(1/P) − 1` (`metrics.per_period_rate`).

## 3. Return metrics (`metrics.py`)

- **Total return** `Π(1 + r_t) − 1`.
- **CAGR** `(Π(1 + r_t))^(P/n) − 1`. It is lower than the arithmetic mean whenever returns vary: approximately `CAGR ≈ μ − σ²/2` (volatility drag). Example: +50% then −50% has an arithmetic mean of 0% but a CAGR of −13.4%.
- **Hit rate**: share of periods with `r_t > 0`.

## 4. Risk metrics

- **Volatility**: sample standard deviation (divides by `n − 1`).
- **Drawdown** (`metrics.drawdown_series`): build the wealth path `W_0 = 1, W_t = W_{t−1}(1 + r_t)`, keep its running maximum, then `DD_t = W_t / max(W_0..W_t) − 1`. One pass, O(n).
- **Maximum drawdown with dates** (`metrics.max_drawdown`): the trough is the argmin of `DD`; the peak is the argmax of `W` before the trough; the recovery is the first date after the trough where `W` is back to the peak value (or `None`). Position 0 of the wealth path is the date of the first price, which is why the function takes `start_date`.
- **Skewness and excess kurtosis**: population moments, `S = m₃/m₂^1.5`, `K = m₄/m₂² − 3`, with `m_k = mean((r − r̄)^k)`.

## 5. Tail risk: VaR and CVaR

All are 1-day measures, reported as positive losses.

- **Historical VaR** `−quantile(r, 1 − α)`. The quantile uses linear interpolation between order statistics (NumPy's default, "type 7"); `engine.quantile` implements the same rule, so the two agree to the last digit.
- **CVaR / Expected Shortfall** `−mean(r | r ≤ quantile(r, 1 − α))`. It answers "when it is bad, how bad on average?" and is always ≥ VaR.
- **Gaussian VaR** `−(μ + z σ)` with `z = Φ⁻¹(1 − α)` (−1.645 at 95%). Python uses SciPy's `norm.ppf`; JavaScript uses Acklam's rational approximation (relative error < 1.2e-9).
- **Cornish-Fisher VaR** replaces `z` with a quantile corrected for skewness and kurtosis:
  `z_cf = z + (z²−1)S/6 + (z³−3z)K/24 − (2z³−5z)S²/36`.
  With S = K = 0 it reduces to the Gaussian VaR (there is a test for this).

## 6. Risk-adjusted ratios

- **Sharpe** `mean(r − rf_p) / stdev(r − rf_p) × √P`. Numerator and denominator are annualized consistently.
- **Sortino** uses the downside deviation `√mean(min(r − rf_p, 0)²)` over *all* periods (zeros for the good ones), annualized with `√P`.
- **Calmar** `CAGR / |MDD|`.

## 7. Benchmark statistics (`metrics.benchmark_stats`)

- **Beta** `cov(r_p, r_b) / var(r_b)`: the slope of a regression of portfolio returns on benchmark returns.
- **Jensen's alpha** `[mean(r_p − rf_p) − β mean(r_b − rf_p)] × P`: the CAPM intercept, annualized.
- **Tracking error** `stdev(r_p − r_b) × √P`; **information ratio** `mean(r_p − r_b) × P / TE`.

## 8. Rebalancing (`portfolio.simulate`)

The weights `w` are held during period t, so `r_p,t = Σ w_i r_i,t`. After the period they drift with prices:

```
w_i ← w_i (1 + r_i,t) / (1 + r_p,t)
```

On a rebalancing date they are reset to the target. Monthly and quarterly rebalancing happen at the close of the last trading day of the month or quarter (`portfolio._rebalance_flags` compares each date's year-month key with the next one).

Two checks follow from the algebra and are tested:
- **daily** rebalancing gives exactly `r_p,t = w · r_t` every day;
- **buy and hold** ends at `Σ w_i P_i,T / P_i,0`, the weighted price ratio.

## 9. Covariance and risk decomposition

`portfolio.annualized_moments` returns `μ = mean(r) × P` and `Σ = cov(r) × P`. Portfolio volatility is `σ_p = √(w'Σw)`.

**Euler decomposition.** `σ_p` is homogeneous of degree 1 in `w` (doubling all weights doubles it), so by Euler's theorem `σ_p = Σ_i w_i ∂σ_p/∂w_i`. The partial derivative is the **marginal risk** `(Σw)_i / σ_p`, and `RC_i = w_i (Σw)_i / σ_p` is the **risk contribution**. The contributions add up exactly to `σ_p` (tested), so `RC_i / σ_p` is the share of risk.

**Diversification ratio** `Σ w_i σ_i / σ_p ≥ 1`, with equality only if all assets are perfectly correlated.

## 10. Optimization

All problems are long-only and fully invested, with an optional cap: `Σ w_i = 1, 0 ≤ w_i ≤ cap`.

| Portfolio | Problem |
|---|---|
| Minimum variance | `min w'Σw` |
| Maximum Sharpe | `max (w'μ − rf) / √(w'Σw)` |
| Efficient frontier | `min w'Σw` s.t. `w'μ = target`, for a grid of targets |
| Risk parity | `w_i (Σw)_i` equal for all i |

**Python** (`optimize.py`) uses SciPy's SLSQP. Maximum Sharpe is restarted from several points and keeps the best result, because the ratio is not a convex function of `w`.

**JavaScript** has no SciPy, so `engine.js` solves the same problems from first principles:

1. **Projection onto the capped simplex** (`projectCappedSimplex`): the closest point to `v` with `Σw = 1, 0 ≤ w ≤ cap` has the form `w_i = clip(v_i − τ, 0, cap)`. The sum is monotone in `τ`, so a bisection on `τ` finds it.
2. **Accelerated projected gradient (FISTA)** (`solveQP`) minimizes `½ w'Aw − b'w` on that set: a gradient step of size `1/L` (with `L` the largest eigenvalue of `A`, from power iteration), a projection, and Nesterov momentum. Momentum is reset whenever it points uphill (adaptive restart).
3. **The frontier by risk aversion** (`frontier`): maximizing `w'μ − (λ/2) w'Σw` gives a frontier portfolio for every `λ > 0`. Sweeping λ from 0.01 to 10⁵, with warm starts, traces the curve from the maximum-return corner to the minimum-variance portfolio. The parity test checks every JavaScript point against SciPy's minimum variance at the same return.
4. **Maximum Sharpe** (`maxSharpe`): the tangency portfolio is on the frontier, and the Sharpe ratio is unimodal along it. A coarse grid over `log λ` followed by a golden-section search finds the maximum.

**Risk parity** uses the same algorithm in both languages: cyclical coordinate descent on `½ x'Σx − Σ b_i ln x_i` over `x > 0`. The first-order condition `x_i (Σx)_i = b_i` means equal risk contributions when `b_i = 1/n`. Each coordinate update is the positive root of `Σ_ii x_i² + c_i x_i − b_i = 0`, with `c_i = Σ_{j≠i} Σ_ij x_j`. The result is then rescaled to sum to 1.

**A useful identity.** The optimizers use `rf_annual = rf_p × P`. With daily rebalancing, the portfolio's daily returns are `w · r_t`, so their mean is `w'μ/P` and their variance is `w'Σw/P`. The optimizer's Sharpe `(w'μ − rf_p P) / √(w'Σw)` is then *exactly* the historical Sharpe ratio of section 6. `test_optimizer_sharpe_equals_historical_sharpe` checks it.

## 11. Monte Carlo (`simulation.py`, `engine.monteCarlo`)

The **bootstrap** builds future paths by drawing historical daily returns at random, with replacement. No distribution is assumed, so fat tails and skew in the data are kept. The **block bootstrap** draws runs of 20 consecutive days instead, which keeps short-term dependence such as volatility clustering. The chart shows the 5th, 25th, 50th, 75th and 95th percentile of wealth at each step, plus the share of paths ending below the starting value.

The main limitation is the assumption that the future resembles the sample, including its average return.

## 12. Live market data (`market.py`, `update-data.yml`)

**Universe.** `portfolio_analyzer/data/universe.json` lists the 158 tracked assets with name, category, quote currency and type, plus the exchange-rate tickers used for conversion and the default portfolio.

**Download** (`market.update`). For each asset, in a pool of 4 threads:

1. *History*, once a day: `yfinance.Ticker(symbol).history(period="max", interval="1d", auto_adjust=False)` gives close and adjusted close; `history_payload` keeps the dates from 2000 on (enough for the stress scenarios), drops empty rows, keeps one row per local exchange date, rounds to 7 significant digits, and `quality_flags` adds warnings for one-day moves beyond a limit (35%, 50% for crypto, 10% for currencies), ten or more identical prices in a row and no new price for a week.
2. *Quote*, every run: the last 5 days of 5-minute prices. `quote_payload` takes the last session, computes the change against the previous session's close, downsamples the session to at most 96 points for the sparkline, and reads `currentTradingPeriod` to know whether the market is open.
3. Every call is retried with growing waits. If an asset still fails, it keeps its previous files and is marked `stale`; the manifest is not written at all if every asset failed.

The metadata keys are read one by one with `.get()`: yfinance exposes them as a lazy mapping, and touching some keys would trigger extra requests.

**Publishing.** The workflow restores the previous `data` branch, runs the update, **amends** the single commit and force-pushes. Because the old commit is fetched first, git only uploads the files that changed (the manifest every time, the histories once a day), and the branch never accumulates history.

**In the browser** (`live.js`). The manifest is fetched with a one-minute cache key; history files use the time they were fetched as cache key, so they are downloaded once a day. `withQuote` appends the latest quote to each history (or replaces today's partial bar), so analysis always ends at the latest price.

## 13. Currencies and alignment

To express a price in a base currency, everything goes through USD:

```
P_base,t = P_local,t × (USD per local)_t / (USD per base)_t
```

`usd_per_unit` turns the exchange-rate series into "USD per unit" (inverting quotes like USD/JPY). Pence (`GBp`, used on the London Stock Exchange) are GBP / 100.

**A bug worth remembering.** The first version divided the two exchange-rate series directly. pandas aligns two series on the union of their dates before dividing, so wherever one rate was missing the result was NaN, and those prices silently disappeared. The fix: forward-fill *each* rate onto the price dates first, then combine. `test_convert_to_base_with_forward_fill` reproduces the case, and the JavaScript version (`forwardFill`, `convertToBase`) follows the same order and is checked against Python by `test_currency_conversion_matches`.

**Alignment** (`align`): after conversion, the assets (and the benchmark) are joined on the dates where all of them have a price. Markets with different holidays lose a few days; crypto, which trades every day, is compared only on weekdays.

## 14. Covariance shrinkage (`covariance.py`, `models.ledoitWolf`)

With N assets the covariance matrix has N(N+1)/2 numbers to estimate; with a few years of daily data many of them are mostly noise. An optimizer treats noise as information: an asset whose correlations happen to look low gets a large weight. **Ledoit-Wolf** shrinks the sample matrix S towards a structured target F:

    Σ = δ F + (1 − δ) S,   F_ii = s_ii,   F_ij = r̄ √(s_ii s_jj)

F keeps every variance and replaces each correlation with the average correlation r̄. The intensity δ is not a tuning knob: it is estimated to minimize the expected squared distance between Σ and the true matrix, δ = max(0, min(1, (π̂ − ρ̂) / γ̂ / T)), where π̂ measures how noisy the entries of S are, ρ̂ how much of that noise the target shares, and γ̂ how far the target is from S. More data → smaller π̂ → smaller δ. The code follows Ledoit and Wolf (2004) line by line, including the asymptotic covariances θ between squared and cross products.

Things to notice in the dashboard: δ is shown under the frontier. With two assets the target equals S (one correlation is its own average), so shrinkage changes nothing.

## 15. Walk-forward backtest (`backtest.py`, `models.walkForward`)

The efficient frontier uses the same data to choose the weights and to judge them, so it always looks good. The walk-forward backtest separates the two:

1. At the close of a rebalancing day t, take the previous L returns (t − L + 1 … t).
2. Estimate what the rule needs (covariance with the chosen estimator, mean returns for Max Sharpe) and set the weights.
3. Hold them, letting them drift with prices, until the next rebalancing day: w ← w (1 + r) / (1 + r_p).
4. On a rebalancing day, the cost is bp × Σ|w_new − w_drifted| and the day's return becomes (1 + r_p)(1 − cost) − 1.

Two details worth studying. The "Your weights" rule with zero costs gives exactly the same returns as `portfolio.simulate` started on the same day (there is a test for it): the backtest machinery adds nothing by itself. And when no asset beat the risk-free rate in the window, maximum Sharpe is not meaningful (every Sharpe ratio is negative), so the rule holds the minimum-variance mix instead; without that rule Python's SLSQP and the browser's solver chose different, equally meaningless corners.

What you usually see: Max Sharpe's out-of-sample Sharpe is far below its in-sample value, with turnover several times higher than the other rules. That gap is estimation error, and it is the main argument for shrinkage, risk parity and Black-Litterman.

## 16. Volatility models and VaR backtesting (`riskmodels.py`)

**EWMA (RiskMetrics):** σ²_{t+1} = λ σ²_t + (1 − λ) r²_t with λ = 0.94, started from the mean squared return of the first 30 days. Recent days weigh more, so the forecast reacts to a volatility spike within days.

**GARCH(1,1):** σ²_{t+1} = ω + α ε²_t + β σ²_t, ε_t = r_t − μ. With *variance targeting* ω = v(1 − α − β), so the long-run variance equals the sample variance v and only α and α + β (the persistence) are estimated, by maximizing the Gaussian log-likelihood −½ Σ (ln σ²_t + ε²_t / σ²_t). The optimizer is a deterministic pattern search: try ±step on each parameter, move to the best improvement, halve the steps when nothing improves. It is slower than a quasi-Newton method but gives bit-identical results in Python and JavaScript. In the backtest GARCH is re-estimated every 250 days on all data so far; the variance recursion runs on without a break.

**Backtesting a VaR model.** A breach is a day with r_t < −VaR_t. If the model is right, breaches are independent Bernoulli(p) events with p = 1 − level.

- *Kupiec (proportion of failures):* LR = −2 ln[(1−p)^(n−x) p^x] + 2 ln[(1−π̂)^(n−x) π̂^x], π̂ = x/n, compared with a χ²(1). Too many breaches → risk underestimated; too few → capital wasted.
- *Christoffersen (independence):* compares the probability of a breach after a breach (π₁ = n₁₁/(n₁₀+n₁₁)) with after a quiet day (π₀). Clustered breaches mean the model reacts too slowly. χ²(1); conditional coverage adds both, χ²(2).
- *Basel traffic light:* the cumulative binomial probability of seeing x or fewer breaches; green below 95%, yellow below 99.99%, red beyond. For 250 days at 99% this gives the familiar 0–4 green, 5–9 yellow, 10+ red (tested).

χ² tail probabilities: for 1 degree of freedom P(X > x) = erfc(√(x/2)); for 2, e^(−x/2). The browser uses a Chebyshev approximation of erfc accurate to 1.2e-7.

## 17. Stress tests (`stress.py`)

For each episode: start price = last close on or before the start date (at most 7 days before), end price = last close on or before the end date, return = P_end / P_start − 1 per asset, in the chosen currency. The portfolio is bought and held, so its return is Σ w_i R_i. Assets without prices are dropped and the remaining weights scaled to 100%, and the result is marked partial. Using each asset's own dates (not the aligned table) lets a scenario use an asset that trades on different holidays.

## 18. Factor regression (`factors.py`)

The Kenneth French files are zipped CSVs in percent, with text before and after the daily table; `parse_french_csv` finds the header line that starts with a comma, reads rows that start with an 8-digit date and stops at the first line that does not. Momentum is "Mom" in the US file and "WML" in the international ones.

Regression: y_t = r_p,t − RF_t on X_t = [1, Mkt-RF, SMB, HML, RMW, CMA, MOM] by OLS, β = (X'X)⁻¹X'y (Gauss-Jordan inverse with partial pivoting, identical steps in both languages). Daily returns have heteroskedasticity and some autocorrelation, so standard errors are **Newey-West**: S = Σ x_t x_t' e²_t + Σ_l w_l Σ_t e_t e_{t−l} (x_t x'_{t−l} + x_{t−l} x'_t), w_l = 1 − l/(L+1), L = ⌊4 (T/100)^(2/9)⌋, Var(β) = (X'X)⁻¹ S (X'X)⁻¹. Return attribution: β_k × mean(f_k) × 252. Alpha is annualized ×252. Because the factors are dollar returns, the dashboard rebuilds the portfolio in USD before regressing.

## 19. Black-Litterman (`blacklitterman.py`)

1. *Implied returns:* if the reference portfolio w_ref is optimal for a mean-variance investor with risk aversion δ, its expected excess returns must be π = δ Σ w_ref.
2. *Views:* each view is a row p_k of P and a number q_k: "SPY returns 8%" → p = (1, 0, …), q = 8% − rf; "EFA beats SPY by 2%" → p = (−1 on SPY, +1 on EFA), q = 2%.
3. *Uncertainty:* Ω diagonal, ω_k = (1 − c)/c × p_k τΣ p_k'. At 50% confidence the view is as uncertain as the prior; at 100% (capped at 99.9%) it is almost certain.
4. *Posterior:* μ = π + τΣP'(PτΣP' + Ω)⁻¹(Q − Pπ), Σ_post = Σ + τΣ − τΣP'(PτΣP' + Ω)⁻¹PτΣ.
5. *Weights:* long-only maximum Sharpe on (μ + rf, Σ_post).

Check yourself: with no views Σ_post = (1 + τ)Σ, and maximizing Sharpe on π gives weights proportional to Σ⁻¹π = δ w_ref, which normalize back to w_ref. The test suite checks this.

## 20. The web dashboard

- `engine.js`: calculations only, no DOM. It loads in Node too (`module.exports`), which makes the parity tests possible.
- `live.js`: data loading, quote merge, currency conversion, alignment.
- `charts.js`: Chart.js setup and every chart. Custom plugins:
  - **linkedCrosshair** stores the hovered date and redraws every time chart, so one hairline moves across all of them;
  - **bands** shades the maximum drawdown on the growth chart and keeps its label inside the plot;
  - **endLabels** and **pointLabels** place names next to lines and points without overlaps (greedy placement with collision checks);
  - **vlines** draws VaR and CVaR on the histogram;
  - **reveal** clips the plot area and widens the clip frame by frame, which animates thousands of points at almost no cost.
- **Zoom.** chartjs-plugin-zoom handles drag, pinch and Ctrl+wheel. `syncZoom` converts the zoomed index range to dates and applies the same dates to the other time charts (their labels differ: rolling charts start later). One subtle point: the plugin calls `onZoomComplete` from `resetZoom` too, so `resetZoom` sets a guard flag, otherwise a reset would be recorded as a zoom over the old data.
- `app.js`: state, controls, ticker search (keyboard-accessible combobox), shareable URL (`#p=SPY:40,TLT:30&b=ACWI&c=EUR…`), KPI tiles that count up to new values, live price cards and market tape, a check for new data every 5 minutes, and a fallback to simulated data.
- Asset names come from data files, so they are inserted with `textContent`, never as HTML.
- With `prefers-reduced-motion`, Chart.js animations, the reveal and the tape are turned off.

## 21. Testing strategy

- **Known values**: drawdown on a hand-made path, CAGR of a constant return, Sharpe and Sortino computed by hand.
- **Properties**: risk contributions sum to volatility; risk parity equalizes them; minimum variance beats 3,000 random portfolios; maximum Sharpe beats them too and respects the cap; the frontier increases; buy and hold equals the weighted price ratio.
- **Market data with a fake provider** (`tests/test_market.py`): payloads, deduplication, market status, history not downloaded twice while fresh, stale assets keep their data, a total outage does not overwrite the manifest, exchange currency wins over the universe file, simulated data has the live format.
- **Parity**: `tests/test_js_parity.py` runs `engine.js` in Node through `tests/js_runner.js`: four full-report scenarios, time series, frontier, currency conversion with gaps in the rates, alignment and an external benchmark. Metrics must match to 1e-9 relative (1e-7 for the two VaR measures that use the inverse normal), minimum variance and risk parity weights to about 1e-6, and the maximum Sharpe ratio to 1e-6 (its weights within 0.2 percentage points, because the ratio is flat near its maximum).

## 22. Exercises

1. Set rebalancing to *Never* and compare the risk contribution chart with *Daily*: which asset takes over the risk, and why?
2. Switch VaR to 99% and compare historical, Gaussian and Cornish-Fisher VaR. What does the gap say about the tails?
3. Set a 40% maximum weight and watch the frontier and the maximum Sharpe portfolio move.
4. Pick the period Jan–Oct 2022 only (the stress period in the sample) and load the maximum Sharpe portfolio. Then select the whole period. How stable are the weights?
5. Prove on paper the buy-and-hold identity in section 8.
6. Add an option for log returns in `metrics.py` and explain why the portfolio simulation must keep simple returns.
7. Add transaction costs to `portfolio.simulate`: a cost proportional to turnover `Σ|w_target − w_drifted|` on each rebalancing date.
8. Implement Ledoit-Wolf shrinkage of the covariance matrix and compare the minimum variance weights before and after.
9. In the dashboard, build the same portfolio in USD and in EUR. Which metrics change, and why does correlation with a US benchmark move?
10. Spread the daily history refresh over several runs in `market.update` (for example at most 40 assets per run), so the source never sees 158 history downloads at once.
11. Set the backtest lookback to 1 year and then 3 years. Which rule is most sensitive to it, and why?
12. Build a portfolio of SPY and TLT and open the Stress tests tab: in which scenario did bonds fail to protect, and what was different about it?
13. On the Risk tab, switch the VaR level to 99%. Which models move from green to yellow? Relate it to fat tails (excess kurtosis on the All metrics tab).
14. Add a Black-Litterman view at 100% confidence and compare the result with the Max Sharpe portfolio. Then lower the confidence step by step and watch the weights.
15. Read `garch_fit` and replace the pattern search with SciPy's L-BFGS-B. Do the estimates change? What happens to the parity test?

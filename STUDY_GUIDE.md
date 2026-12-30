# Study guide

This guide walks through the project in the order the data flows, explains every formula and design choice, and points to the function that implements it. Python names refer to `portfolio_analyzer/`; JavaScript names refer to `docs/js/engine.js` and `docs/js/models.js`, which mirror Python one function at a time.

Suggested reading order: `data.py` → `metrics.py` → `portfolio.py` → `optimize.py` → `simulation.py` → `market.py` → `analysis.py` → `cli.py`, then `engine.js`, `models.js`, `live.js`, `kit.js`, `app.js` and `sections.js`, then the tests.

---

## 1. From prices to returns

`data.load_prices` reads a wide CSV (date, then one column per asset), sorts by date, drops rows with a missing price, and rejects non-positive prices, duplicated dates and more than 12 assets. Dates must be ISO (`YYYY-MM-DD`) so Python and JavaScript parse them identically.

`data.simple_returns`: `r_t = P_t / P_{t−1} − 1`.

**Why simple returns, not log returns?** A portfolio's return over one period is the weighted sum of its assets' *simple* returns, `r_p = Σ w_i r_i`. That property does not hold for log returns. Log returns add up over time; simple returns add up across assets. A portfolio tool needs the second property.

## 2. Annualization

Annual numbers need `P`, the number of returns in a year. The usual answer is 252, and for this project it is wrong: assets are compared on their *common* dates, so a mix of US, Italian and Japanese shares has about 231 returns a year, and crypto alone has 365. `metrics.observed_periods_per_year` (`engine.periodsPerYear`) measures it from the dates:

    P = n × 365.25 / (days between the first and the last date)

With 252 instead of 231, an 8% CAGR would be shown as 8.8%, because the same growth would look as if it had taken less time. Periods shorter than 30 days are too short to measure and use 252. Then:

- mean return: `μ_annual = mean(r) × P`
- volatility: `σ_annual = stdev(r) × √P`. Variances add over independent periods, so variance scales with time and volatility with its square root.

A pleasant consequence: with the measured `P`, the CAGR is exactly `(W_n)^(365.25 / days) − 1`, the growth rate per calendar year.

The annual risk-free rate becomes a per-period rate by compounding: `rf_p = (1 + rf)^(1/P) − 1` (`metrics.per_period_rate`).

## 3. Return metrics (`metrics.py`)

- **Total return** `Π(1 + r_t) − 1`.
- **CAGR** `(Π(1 + r_t))^(P/n) − 1`. It is lower than the arithmetic mean whenever returns vary: approximately `CAGR ≈ μ − σ²/2` (volatility drag). Example: +50% then −50% has an arithmetic mean of 0% but a CAGR of −13.4%.
- **Hit rate**: share of periods with `r_t > 0`.

## 4. Risk metrics

- **Volatility**: sample standard deviation (divides by `n − 1`).
- **Drawdown** (`metrics.drawdown_series`): build the wealth path `W_0 = 1, W_t = W_{t−1}(1 + r_t)`, keep its running maximum, then `DD_t = W_t / max(W_0..W_t) − 1`. One pass, O(n).
- **Maximum drawdown with dates** (`metrics.max_drawdown`): the trough is the argmin of `DD`; the peak is the argmax of `W` before the trough; the recovery is the first date after the trough where `W` is back to the peak value (or `None`). Position 0 of the wealth path is the date of the first price, which is why the function takes `start_date`.
- **The worst falls** (`metrics.drawdown_episodes`): one walk along the wealth path. A new high closes the fall that was open; the five deepest are kept, each with its peak, lowest point and recovery. The deepest one is the maximum drawdown (tested).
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
- **How sure is a Sharpe ratio?** (`metrics.sharpe_interval`) The estimate has a standard error (Mertens, 2002): `√[(1 − S·SR + (K + 2)/4 · SR²) / (n − 1)]` with SR per period, S the skewness and K the excess kurtosis. Annualized, it is about `1/√years`: ten years of data give ± 0.62 at 95%. Most differences between portfolios are smaller than that. This is why the dashboard always shows the interval.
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

Both languages solve these problems in the same way, to the last digits.

1. **The quadratic problem** (`optimize.solve_qp`, `engine.solveQP`): minimize `½ w'Aw − b'w` with `Σw = 1, 0 ≤ w ≤ cap`. This is an *active-set* method. Suppose you knew which weights sit at 0 and which at the cap. The others would solve a small linear system (the KKT conditions), directly. So: guess the sets, solve, and walk towards the solution. If a weight hits a bound on the way, stop there and fix it. If you arrive, look at the multipliers of the fixed weights: a negative one means the objective would improve by letting that weight go, so free it and repeat. The set can never repeat because the objective always falls, so the method ends, at the exact solution and not at an approximation. With at most 12 assets it takes a handful of small systems. A ridge of 10⁻¹² on the diagonal keeps the system solvable when two assets are identical.
2. **The frontier by risk aversion** (`frontier`): maximizing `w'μ − (λ/2) w'Σw` gives a frontier portfolio for every `λ > 0`. Sweeping λ from 0.01 to 10⁵ traces the curve from the maximum-return corner to the minimum-variance portfolio. Python's `efficient_frontier` fixes a grid of target returns instead and uses SciPy's SLSQP; the parity test checks one against the other.
3. **Maximum Sharpe** (`max_sharpe`): the ratio `(w'μ − rf) / σ(w)` is not a quadratic function, but it can be reached with quadratic problems. If the best ratio were known, say `S`, the best portfolio would be the one that maximizes `w'μ − rf − S σ(w)`, and at the solution this is the frontier portfolio with `λ = S / σ(w)`. So start from a portfolio, compute its own `λ = (w'μ − rf) / σ²(w)`, solve for that λ, and repeat. The ratio can only rise, and it settles in a few steps (this is Dinkelbach's idea for fractional programs).

**A bug worth remembering.** Version 1 used projected gradient and a golden-section search in JavaScript, and SLSQP with restarts in Python. They agreed on the test data, within a tolerance. On some real one-year windows they did not: the search along the frontier had more than one local maximum on its grid and stopped at the wrong one. The rule learned: when two implementations have to agree, a tolerance that is "good enough" can hide a mistake. The same exact algorithm on both sides removes the tolerance. On 4,000 random problems the largest violation of the KKT conditions is 2 × 10⁻¹³, and the walk-forward backtest became about 60 times faster.

**Risk parity** uses the same algorithm in both languages: cyclical coordinate descent on `½ x'Σx − Σ b_i ln x_i` over `x > 0`. The first-order condition `x_i (Σx)_i = b_i` means equal risk contributions when `b_i = 1/n`. Each coordinate update is the positive root of `Σ_ii x_i² + c_i x_i − b_i = 0`, with `c_i = Σ_{j≠i} Σ_ij x_j`. The result is then rescaled to sum to 1.

**A useful identity.** The optimizers use `rf_annual = rf_p × P`. With daily rebalancing, the portfolio's daily returns are `w · r_t`, so their mean is `w'μ/P` and their variance is `w'Σw/P`. The optimizer's Sharpe `(w'μ − rf_p P) / √(w'Σw)` is then *exactly* the historical Sharpe ratio of section 6. `test_optimizer_sharpe_equals_historical_sharpe` checks it.

## 11. Monte Carlo (`simulation.py`, `engine.monteCarlo`)

The **bootstrap** builds future paths by drawing historical daily returns at random, with replacement. No distribution is assumed, so fat tails and skew in the data are kept. The **block bootstrap** draws runs of 20 consecutive days instead, which keeps short-term dependence such as volatility clustering. The chart shows the band that holds nine paths out of ten, the band that holds half, and the middle path. At any point you can read the share of paths above that value.

**The expected return is an input.** A bootstrap silently assumes that the future average equals the past one, and after a good decade that is generous. The `expected_return` option changes the average and nothing else: every daily growth factor is multiplied by `[(1 + g) / (1 + CAGR)]^(1/P)`. The compound growth of the sample becomes exactly `g`; the volatility, the shape of the tails and the order of the days stay the same. Move the slider to see how much the result depends on this one number.

**Monthly deposits** (`monthly_contribution`) arrive at the end of every month: `W_t = W_(t−1) (1 + r_t) + c` on those days. Python computes the same thing without a loop. If `G_t` is the growth of one unit from the start, a deposit made on day `s` is worth `c G_t / G_s` on day `t`, so `W_t = G_t (1 + Σ_(s ≤ t) c / G_s)`, a cumulative sum. The probability of a loss compares the final value with everything paid in, not with the first amount.

**A goal** is a horizontal line, and its probability is the share of paths above it on the last day. The page also says when the middle path crosses it. That is not the average time to reach the goal: a path can touch it and fall back.

**The same plan on real history** (`plan.py`, `engine.plan`). An amount at the start and a deposit on the first trading day of every month buy "units" of the portfolio: `units += deposit / W_t`, `value_t = units × W_t`. The gain is the final value less everything paid in. The return a year needs more care, because the money was not all there from the start: `yearly_return` looks for the one rate `i` at which the deposits would have grown to the final value, `Σ d_k (1 + i)^(years left) = V`. This is the **money-weighted** return. The CAGR of the portfolio is **time-weighted**: it ignores when money came in. Over the same ten years the two can differ in both directions, and neither is wrong: the first is the investor's, the second the portfolio's.

**In today's money** (`inflation.py`, `engine.priceLevel`). A consumer price index of the OECD for each currency is placed on the 15th of its month and joined with straight lines, then divided by its latest value. An amount of a past day divided by that number is what it would be at today's prices. The last value does not change, the first one goes up, and the return becomes `(1 + CAGR) × (level at the start)^(1/years) − 1`. Note what stays the same: volatility, falls and ratios are measured on market prices, because inflation moves too slowly to matter from one day to the next.

## 12. Live market data (`market.py`, `update-data.yml`)

**Universe.** `portfolio_analyzer/data/universe.json` lists the 335 tracked assets with name, category, quote currency and type, plus the exchange-rate tickers used for conversion and the default portfolio.

**How often.** The workflow asks for a run every half hour in trading hours. GitHub does not promise to start scheduled runs on time, and drops many of them when it is busy: over 25 runs of the first version, scheduled every 30 minutes all day, the average distance was 6 hours and the longest 11. So nothing in the interface promises more than "several times a day", and the page always shows how old its prices are.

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

**Is the difference real?** (`backtest.sharpe_bootstrap`, `models.sharpeBootstrap`) A few years of returns are one history among many that could have happened. The *circular block bootstrap* writes 1,000 others by joining random runs of 21 consecutive days. The same runs are used for every rule: this is what *paired* means. The rules hold the same assets, so they rise and fall together, and the pairing cancels that shared part. The interval of the *difference* between two Sharpe ratios is therefore much tighter than the two separate intervals suggest. If it contains zero, the data cannot say which rule is better. Both languages draw the runs from the same small random generator (mulberry32), so they give the same intervals.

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

Regression: y_t = r_p,t − RF_t on X_t = [1, Mkt-RF, SMB, HML, RMW, CMA, MOM] by OLS, β = (X'X)⁻¹X'y (Gauss-Jordan inverse with partial pivoting, identical steps in both languages). Daily returns have heteroskedasticity and some autocorrelation, so standard errors are **Newey-West**: S = Σ x_t x_t' e²_t + Σ_l w_l Σ_t e_t e_{t−l} (x_t x'_{t−l} + x_{t−l} x'_t), w_l = 1 − l/(L+1), L = ⌊4 (T/100)^(2/9)⌋, Var(β) = (X'X)⁻¹ S (X'X)⁻¹. Return attribution: β_k × mean(f_k) × P. Alpha is annualized × P, with P measured on the dates in common. Because the factors are dollar returns, the dashboard rebuilds the portfolio in USD before regressing.

## 19. Black-Litterman (`blacklitterman.py`)

1. *Implied returns:* if the reference portfolio w_ref is optimal for a mean-variance investor with risk aversion δ, its expected excess returns must be π = δ Σ w_ref.
2. *Views:* each view is a row p_k of P and a number q_k: "SPY returns 8%" → p = (1, 0, …), q = 8% − rf; "EFA beats SPY by 2%" → p = (−1 on SPY, +1 on EFA), q = 2%.
3. *Uncertainty:* Ω diagonal, ω_k = (1 − c)/c × p_k τΣ p_k'. At 50% confidence the view is as uncertain as the prior; at 100% (capped at 99.9%) it is almost certain.
4. *Posterior:* μ = π + τΣP'(PτΣP' + Ω)⁻¹(Q − Pπ), Σ_post = Σ + τΣ − τΣP'(PτΣP' + Ω)⁻¹PτΣ.
5. *Weights:* long-only maximum Sharpe on (μ + rf, Σ_post).

Check yourself: with no views Σ_post = (1 + τ)Σ, and maximizing Sharpe on π gives weights proportional to Σ⁻¹π = δ w_ref, which normalize back to w_ref. The test suite checks this.

## 20. The web dashboard

Plain JavaScript, no libraries and no build step: what is in `docs/` is what the browser runs.

**One idea holds the interface together: the period on the timeline is the period of every number.** Zooming a chart, dragging the timeline, clicking a crisis and typing a date all end in the same function (`setRange` in `app.js`), and everything is computed again on those dates. There is no "visual zoom" that leaves the numbers behind.

- `engine.js` and `models.js`: calculations only, no DOM. They load in Node too (`module.exports`), which makes the parity tests possible.
- `live.js`: data loading, quote merge, currency conversion, alignment.
- `kit.js`: the charts, drawn on canvas. A chart is described by data (dates, a list of *marks*, an axis); the kit decides how to draw it.
  - **Two layers.** The lines are on one canvas and the crosshair on another above it, so pointing at a chart never redraws thousands of points.
  - **Morph.** When the data changes, the new and the old series are resampled on the same grid and the chart moves from one to the other, axes included. When there is nothing to start from, it is *revealed* from left to right.
  - **Zoom.** Two periods of the same history share a calendar, so going from one to the other is a movement of the window, not a new picture. `zoomPlan` finds the shorter period inside the longer one, `zoomFrame` draws the longer series through a window that travels at a constant *ratio* (each frame shrinks it by the same factor, which is what looks steady). Since every period restarts from the same amount, the values blend from one scale to the other on the way.
  - **Entrance.** Axes first, then the portfolio with the others just behind, then names and values. A chart below the edge of the window is drawn complete and plays its entrance when it is seen, so a missed event never leaves a blank.
  - **Measuring.** A drag selects two dates and asks the section what happened between them (`measure`). Ctrl + wheel and pinch call `onGesture` with a factor and an anchor, and the app turns them into a new period.
  - **Linked hover.** Charts with dates share the day under the pointer, and pointing at an asset in the list lights up its line everywhere.
  - **Handles.** A line, a dot or a bar with `grip` can be taken with the pointer; the chart turns pixels into values and calls the section's `onDrag`. While a handle moves the scale stands still, otherwise the axis would run away from the pointer.
  - **End labels** are placed next to the end of each line and pushed apart when they would overlap.
  - **Keyboard.** A chart takes the focus; the arrows move the crosshair and a live region reads the values to screen readers.
- `app.js`: state, controls, search, period history, languages, the link (`#p=SPY:40,TLT:30&b=ACWI&c=EUR…`), the PDF report. `sections.js`: one function for each tab, which runs only when the tab is open.
- `guide.js`: the guided readings. Each chart has a function that returns its steps, written from the marks on screen: a sentence with the current numbers, the point it talks about and the marks that stay lit. When the chart changes, the steps are written again.
- **Two views.** `data-view` on the root element says which one is on. What needs a finance course has the class `adv` and a style rule hides it in the simple view, so there is one page and one set of calculations, not two. Titles with a plainer version carry it in `data-simple`. The four numbers of the simple view are the same metrics said in money or in words: the bad day is the 95% VaR times the amount, the normal year is the yearly return plus or minus one volatility.
- **Phones.** `data-screen` on the body says which of the three parts is on; the others are not displayed, and the charts draw themselves when they become visible.
- `gaps.js`: missing data. Each case has a function that says what is missing, why, and what can be done. For an unknown ticker it proposes the closest ones by edit distance. The search never guesses: `AA` is Alcoa, so it does not add Apple, it asks.
- **Words first.** `say()` in `sections.js` writes the sentence above each chart from the same numbers the chart draws, so the two cannot disagree. Italian needs one extra rule: the article changes with the number or date that follows (*il 21,5%*, *l'11,5%*, *lo 0,5%*), and `i18n.js` takes care of it.
- **Sliders that add up.** A slider remembers the weights of the others when it is taken and shares what is left in those proportions. Going to 100% and back therefore changes nothing, which would not be true if every step started from the previous one.
- **Before and now.** Every change of the mix first stores the old one (`rememberMix`). The old mix is simulated on the same dates as the new, so the comparison and the dotted line stay correct even when a new asset shortens the history.
- **Speed.** While a slider or the timeline is moving, `compute` runs in *light* mode: what is on screen, once per frame, without the optimizers. When the movement ends, everything else follows. The full analysis of four assets over ten years took 17 ms in the test environment.
- **Languages** (`i18n.js`). The English text is the key: `T("Worst fall")` returns the text in the current language. Numbers and dates follow (decimal comma, month names). A new language is one file in `js/lang/`, and the test says which texts are missing.
- **Color.** The page is black. Assets take the eight colors of a palette checked for color blindness on that background and on the white of the PDF, always in the same order; from the ninth on, lines are dashed. The portfolio is always the text color, and the blue-violet accent is only for things you can operate.
- Asset names come from data files, so they are inserted with `textContent`, never as HTML.
- With `prefers-reduced-motion`, nothing moves by itself.

## 21. Testing strategy

- **Known values**: drawdown on a hand-made path, CAGR of a constant return, Sharpe and Sortino computed by hand.
- **Properties**: risk contributions sum to volatility; risk parity equalizes them; minimum variance beats 3,000 random portfolios; maximum Sharpe beats them too and respects the cap; the frontier increases; buy and hold equals the weighted price ratio.
- **Languages** (`tests/test_languages.py`): collects every text of the interface and checks that each exists in Italian and French, with the same placeholders, and that no translation is left without a text.
- **Market data with a fake provider** (`tests/test_market.py`): payloads, deduplication, market status, history not downloaded twice while fresh, stale assets keep their data, a total outage does not overwrite the manifest, exchange currency wins over the universe file, simulated data has the live format.
- **Parity**: `tests/test_js_parity.py` and `tests/test_models_parity.py` run the two JavaScript files in Node through `tests/js_runner.js`: full reports, time series, worst falls, frontier, optimizers, backtests with their bootstrap intervals, VaR models, stress tests, factor regressions, Black-Litterman, currency conversion with gaps in the rates and alignment. Metrics must match to 1e-9 relative (1e-7 for the two VaR measures that use the inverse normal).
- **Browser** (`tests/e2e`): Chromium, Firefox and WebKit, the engine of Safari, open every tab in every language, drags, zooms, clicks a crisis, plays, imports files, prints and exports, on a desktop and on a phone. Any error in the console fails the test.

## 22. Exercises

1. Set rebalancing to *Never* and compare the risk contribution chart with *Daily*: which asset takes over the risk, and why?
2. Switch VaR to 99% and compare historical, Gaussian and Cornish-Fisher VaR. What does the gap say about the tails?
3. Set a 40% maximum weight and watch the frontier and the maximum Sharpe portfolio move.
4. Pick the period Jan–Oct 2022 only (the stress period in the sample) and load the maximum Sharpe portfolio. Then select the whole period. How stable are the weights?
5. Prove on paper the buy-and-hold identity in section 8.
6. Add an option for log returns in `metrics.py` and explain why the portfolio simulation must keep simple returns.
7. Add transaction costs to `portfolio.simulate`: a cost proportional to turnover `Σ|w_target − w_drifted|` on each rebalancing date.
8. Switch the covariance from Ledoit-Wolf to sample on the Optimize tab with 12 assets and one year of data. Which weights change most, and what does δ say?
9. In the dashboard, build the same portfolio in USD and in EUR. Which metrics change, and why does correlation with a US benchmark move?
10. Spread the daily history refresh over several runs in `market.update` (for example at most 40 assets per run), so the source never sees 335 history downloads at once.
11. Set the backtest lookback to 1 year and then 3 years. Which rule is most sensitive to it, and why?
12. Build a portfolio of SPY and TLT and open the Stress tests tab: in which scenario did bonds fail to protect, and what was different about it?
13. On the Risk tab, switch the VaR level to 99%. Which models move from green to yellow? Relate it to fat tails (excess kurtosis on the All metrics tab).
14. Add a Black-Litterman view at 100% confidence and compare the result with the Max Sharpe portfolio. Then lower the confidence step by step and watch the weights.
15. Read `garch_fit` and replace the pattern search with SciPy's L-BFGS-B. Do the estimates change? What happens to the parity test?

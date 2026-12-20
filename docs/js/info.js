/*
 * Text for the info points (the "i" buttons) and the methodology section.
 * Each entry: title, what (plain explanation), formula, read (how to interpret).
 * Notation: r_t = return of period t, P = 252 periods per year, rf = annual
 * risk-free rate, rf_p = (1 + rf)^(1/P) - 1, W_t = value of 1 invested.
 */
window.PA_INFO = {
  // ------------------------------------------------------------ returns
  cagr: {
    group: "Return", title: "CAGR (compound annual growth rate)",
    what: "The constant yearly growth rate that turns the starting value into the final value over the period.",
    formula: "CAGR = (W_n)^(P / n) − 1,   W_n = Π (1 + r_t),   n = number of returns",
    read: "It is the return you actually experienced, compounded. Unlike the average return, it already accounts for volatility drag: a +50% year followed by −50% gives a CAGR of −13%, not 0%."
  },
  total_return: {
    group: "Return", title: "Total return",
    what: "The cumulative gain or loss over the whole selected period.",
    formula: "Total return = Π (1 + r_t) − 1",
    read: "Depends on the length of the period, so it is not comparable across periods of different length: use CAGR for that."
  },
  best_period: {
    group: "Return", title: "Best day",
    what: "The largest single-period (daily) return in the sample.",
    formula: "max(r_t)",
    read: "Together with the worst day, it shows the range of daily outcomes."
  },
  worst_period: {
    group: "Risk", title: "Worst day",
    what: "The largest single-period (daily) loss in the sample.",
    formula: "min(r_t)",
    read: "A single number from the tail of the distribution: compare it with VaR and CVaR to see how extreme it is."
  },
  hit_rate: {
    group: "Return", title: "Positive days",
    what: "The share of periods with a positive return.",
    formula: "count(r_t > 0) / n",
    read: "Close to 50% for most assets on daily data. A high value does not mean a good asset: a few large losses can outweigh many small gains."
  },
  // --------------------------------------------------------------- risk
  volatility: {
    group: "Risk", title: "Volatility (annualized)",
    what: "How much returns move around their average, scaled to one year.",
    formula: "σ = stdev(r_t) × √P   (sample standard deviation, n − 1)",
    read: "Higher means a bumpier ride. Under a normal distribution, about two years out of three fall within ±1σ of the average yearly return. It treats gains and losses the same way."
  },
  max_drawdown: {
    group: "Risk", title: "Maximum drawdown",
    what: "The largest fall from a previous peak to a later low, before a new peak is reached.",
    formula: "DD_t = W_t / max(W_0 … W_t) − 1,   MDD = min(DD_t)",
    read: "The worst loss an investor who bought at the top would have suffered. It also tells you how long recovery took. A −50% drawdown needs a +100% gain to recover."
  },
  var_historical: {
    group: "Risk", title: "Value at Risk, historical (1 day)",
    what: "The daily loss that was not exceeded on the chosen share of days (for example 95%).",
    formula: "VaR_α = − quantile(r_t, 1 − α)   (linear interpolation)",
    read: "With 95% VaR of 1.4%: on 19 days out of 20 the loss was smaller than 1.4%. It says nothing about how bad the other day was: that is what CVaR measures."
  },
  cvar_historical: {
    group: "Risk", title: "CVaR / Expected Shortfall (1 day)",
    what: "The average loss on the days that were at or beyond the VaR.",
    formula: "CVaR_α = − mean(r_t | r_t ≤ quantile(r, 1 − α))",
    read: "Always at least as large as VaR. It describes the tail: how much you lose, on average, on bad days. Regulators prefer it to VaR because it sees the size of extreme losses."
  },
  var_gaussian: {
    group: "Risk", title: "Value at Risk, Gaussian (1 day)",
    what: "VaR assuming returns follow a normal distribution with the sample mean and volatility.",
    formula: "VaR_α = − (μ + z_(1−α) × σ),   z_0.05 ≈ −1.645",
    read: "Compare it with the historical VaR: if the historical one is larger, the real distribution has fatter tails than the normal one."
  },
  var_cornish_fisher: {
    group: "Risk", title: "Value at Risk, Cornish-Fisher (1 day)",
    what: "Gaussian VaR with the quantile corrected for skewness (S) and excess kurtosis (K).",
    formula: "z_cf = z + (z² − 1)S/6 + (z³ − 3z)K/24 − (2z³ − 5z)S²/36;   VaR = − (μ + z_cf × σ)",
    read: "A middle ground between the Gaussian and historical VaR: it keeps a formula but adapts to asymmetric or fat-tailed returns."
  },
  skewness: {
    group: "Risk", title: "Skewness",
    what: "The asymmetry of the return distribution.",
    formula: "S = m₃ / m₂^1.5,   m_k = mean((r_t − r̄)^k)",
    read: "Negative: large losses are more frequent than large gains of the same size (typical of equities). Zero for a symmetric distribution."
  },
  excess_kurtosis: {
    group: "Risk", title: "Excess kurtosis",
    what: "How heavy the tails are compared with a normal distribution.",
    formula: "K = m₄ / m₂² − 3",
    read: "Above zero: extreme days happen more often than a normal distribution would predict, so Gaussian VaR underestimates risk."
  },
  // ---------------------------------------------------- risk-adjusted
  sharpe: {
    group: "Risk-adjusted", title: "Sharpe ratio",
    what: "Return above the risk-free rate per unit of volatility.",
    formula: "Sharpe = mean(r_t − rf_p) / stdev(r_t − rf_p) × √P",
    read: "Higher is better. Around 0.5 is typical for a diversified equity portfolio over long periods, above 1 is very good. It penalizes upside and downside volatility alike."
  },
  sortino: {
    group: "Risk-adjusted", title: "Sortino ratio",
    what: "Like the Sharpe ratio, but only volatility below the risk-free rate counts as risk.",
    formula: "Sortino = mean(r_t − rf_p) × P / (√mean(min(r_t − rf_p, 0)²) × √P)",
    read: "Higher than the Sharpe ratio when losses are smaller or rarer than gains. More meaningful for asymmetric return profiles."
  },
  calmar: {
    group: "Risk-adjusted", title: "Calmar ratio",
    what: "Compound annual return per unit of maximum drawdown.",
    formula: "Calmar = CAGR / |MDD|",
    read: "How many years of average growth the worst fall would wipe out (inverted). Useful when the worry is deep losses rather than day-to-day noise."
  },
  // --------------------------------------------------------- benchmark
  beta: {
    group: "Benchmark", title: "Beta",
    what: "How much the portfolio tends to move when the benchmark moves.",
    formula: "β = cov(r_p, r_b) / var(r_b)",
    read: "β = 1 moves one-for-one with the benchmark; 0.6 moves 60% as much on average; negative moves the opposite way."
  },
  alpha: {
    group: "Benchmark", title: "Alpha (Jensen, annualized)",
    what: "The part of the excess return not explained by exposure to the benchmark.",
    formula: "α = [mean(r_p − rf_p) − β × mean(r_b − rf_p)] × P",
    read: "Positive alpha means the portfolio did better than its beta alone would suggest. On historical data it is backward-looking and noisy."
  },
  tracking_error: {
    group: "Benchmark", title: "Tracking error",
    what: "The volatility of the difference between portfolio and benchmark returns.",
    formula: "TE = stdev(r_p − r_b) × √P",
    read: "How far, and how unpredictably, the portfolio drifts from the benchmark. Index funds aim for a tracking error close to zero."
  },
  information_ratio: {
    group: "Benchmark", title: "Information ratio",
    what: "Average active return (portfolio minus benchmark) per unit of tracking error.",
    formula: "IR = mean(r_p − r_b) × P / TE",
    read: "The Sharpe ratio of beating the benchmark. Above 0.5 is considered good for an active strategy."
  },
  bench_correlation: {
    group: "Benchmark", title: "Correlation with the benchmark",
    what: "How closely daily portfolio and benchmark returns move together.",
    formula: "ρ = cov(r_p, r_b) / (σ_p × σ_b)",
    read: "From −1 to 1. Close to 1: the benchmark explains most of the portfolio's moves."
  },
  // ------------------------------------------------------ diversification
  diversification_ratio: {
    group: "Diversification", title: "Diversification ratio",
    what: "Weighted average volatility of the assets divided by the volatility of the portfolio.",
    formula: "DR = Σ w_i σ_i / σ_p",
    read: "1 means no diversification benefit (assets move together). The higher, the more volatility the mix removes compared with holding the assets separately."
  },
  risk_contribution: {
    group: "Diversification", title: "Risk contribution",
    what: "How much of the portfolio's volatility each asset is responsible for.",
    formula: "RC_i = w_i × (Σw)_i / σ_p,   Σ RC_i = σ_p;   share_i = RC_i / σ_p",
    read: "Weights and risk are different things: a 25% weight in a volatile asset can carry more than half of the risk. Bars far above the weight show where the risk is concentrated."
  },
  correlation_matrix: {
    group: "Diversification", title: "Correlation matrix",
    what: "Pairwise correlation of daily asset returns over the period.",
    formula: "ρ_ij = cov(r_i, r_j) / (σ_i σ_j)",
    read: "Blue cells (positive) move together; red cells (negative) move in opposite directions. Low or negative correlations are what make diversification work."
  },
  // ----------------------------------------------------------- settings
  period: {
    group: "Settings", title: "Analysis period",
    what: "The dates used for every number and chart on the page: the last 1, 3, 5 or 10 years, the full common history, or custom dates.",
    formula: "Only dates where every asset (and the benchmark) has a price are kept.",
    read: "Results depend strongly on the period: a portfolio can look safe in a calm decade and fragile in a crisis. Try different windows."
  },
  weights: {
    group: "Settings", title: "Target weights",
    what: "The share of the portfolio held in each asset after each rebalancing.",
    formula: "w_i ≥ 0, normalized so that Σ w_i = 100%",
    read: "If the sliders do not add up to 100%, they are scaled proportionally. The portfolio is long-only: no short positions or leverage."
  },
  rebalance: {
    group: "Settings", title: "Rebalancing",
    what: "How often the portfolio is reset to the target weights. Between resets, weights drift with prices.",
    formula: "Between rebalances: w_i ← w_i (1 + r_i) / (1 + r_p).  Monthly/quarterly: reset at the close of the last trading day of the period.",
    read: "Daily keeps weights constant. Buy and hold never resets, so winners grow into a bigger share. Rebalancing sells what went up and buys what went down."
  },
  risk_free: {
    group: "Settings", title: "Risk-free rate",
    what: "The annual return of a riskless investment (for example short-term government bills), used by Sharpe, Sortino and alpha.",
    formula: "Per-period rate: rf_p = (1 + rf)^(1/P) − 1",
    read: "A higher risk-free rate lowers every Sharpe ratio: risky assets must earn more to be worth it."
  },
  var_level: {
    group: "Settings", title: "VaR confidence level",
    what: "The share of days the VaR loss is not exceeded.",
    formula: "α = 90%, 95% or 99%",
    read: "99% looks further into the tail, so the VaR is larger and estimated from fewer observations."
  },
  benchmark: {
    group: "Settings", title: "Benchmark",
    what: "Any tracked asset to compare the portfolio with, inside or outside the portfolio. It enables beta, alpha, tracking error, information ratio and rolling beta, and is drawn dashed on the charts.",
    formula: "Aligned on the same dates and converted to the same currency as the portfolio.",
    read: "Pick the alternative you would hold anyway: a global equity ETF such as ACWI for a diversified portfolio, the S&P 500 for US equities."
  },
  base_currency: {
    group: "Settings", title: "Currency",
    what: "Every price is converted into this currency before any calculation, with the daily exchange rate.",
    formula: "P_base,t = P_local,t × (USD per local currency)_t / (USD per base currency)_t;  each rate forward-filled to the price dates.  GBp (pence) = GBP / 100.",
    read: "Returns include the currency effect: a US stock bought by a euro investor gains when the dollar strengthens. Choose 'Local currencies' to see pure asset returns, ignoring exchange rates."
  },
  live_data: {
    group: "Data", title: "Live data",
    what: "Prices for about 150 assets are downloaded from Yahoo Finance every 30 minutes by a GitHub workflow and published as files. This page reads them every time it is opened and checks for new ones every 5 minutes while it stays open.",
    formula: "History: 10 years of daily adjusted closes, refreshed daily. Quotes: latest price and 5-minute intraday prices, every 30 minutes. The latest quote is appended to the history, so the last day is current.",
    read: "Prices can be up to about 30 minutes old, plus the delay of each exchange on Yahoo Finance. Use the share link to send someone this exact portfolio and settings."
  },
  asset_search: {
    group: "Data", title: "Adding assets",
    what: "Search the tracked assets by symbol, name or category (for example 'gold', 'bond', 'Italian'). Up to 8 assets per portfolio.",
    formula: "Symbols use Yahoo Finance conventions: ^GSPC (index), VWCE.DE (Xetra), ENI.MI (Milan), EURUSD=X (currency), BTC-USD (crypto).",
    read: "A new asset gets an equal-share weight; the other weights stay as they are and everything is scaled to 100%. Click an item in the ticker tape to add it too."
  },
  adjusted_prices: {
    group: "Data", title: "Adjusted prices and common dates",
    what: "Analysis uses adjusted closes, which include dividends and splits, so returns are total returns. Assets are compared only on dates when all of them have a price.",
    formula: "r_t = AdjClose_t / AdjClose_(t−1) − 1;  dates = intersection of each asset's trading days",
    read: "Mixing markets with different holidays (or crypto, which trades every day) removes some days. Different closing times across time zones lower measured correlations slightly."
  },
  quotes: {
    group: "Data", title: "Latest prices",
    what: "Last price, change since the previous session's close, and today's 5-minute price path for each asset in the portfolio.",
    formula: "Change = last price / previous close − 1  (price only, without dividends)",
    read: "Green and up arrow for gains, red and down arrow for losses. 'Open' means the exchange is in its regular session now."
  },
  zoom: {
    group: "Charts", title: "Zoom and pan",
    what: "The time charts share one zoom: zoom one and the others follow, and a hairline follows the pointer on all of them at once.",
    formula: "Drag to zoom · Shift+drag to pan · Ctrl+wheel to zoom · pinch on touch screens · double-click or Reset zoom to go back",
    read: "Zooming only changes the view. To recompute every metric on a shorter window, use the period buttons above the charts."
  },
  rolling_window: {
    group: "Settings", title: "Rolling window",
    what: "The number of trading days used by each point of the rolling charts.",
    formula: "63 ≈ 3 months, 126 ≈ 6 months, 252 ≈ 1 year",
    read: "Short windows react faster but are noisier; long windows are smoother but lag."
  },
  max_weight: {
    group: "Settings", title: "Maximum weight per asset",
    what: "A cap applied by the optimizers (minimum variance, maximum Sharpe, frontier, random portfolios).",
    formula: "0 ≤ w_i ≤ cap,  cap × number of assets ≥ 100%",
    read: "Without a cap, optimizers often put everything into one or two assets. A cap forces diversification and makes results less sensitive to estimation errors."
  },
  // ------------------------------------------------------------- presets
  equal_weight: {
    group: "Portfolios", title: "Equal weight",
    what: "The same weight in every asset.",
    formula: "w_i = 1 / N",
    read: "A simple benchmark that needs no estimates. Hard to beat out of sample."
  },
  min_variance: {
    group: "Portfolios", title: "Minimum variance",
    what: "The long-only mix with the lowest possible volatility, given the historical covariance matrix.",
    formula: "min w'Σw   s.t.  Σ w_i = 1,  0 ≤ w_i ≤ cap",
    read: "Ignores expected returns, which are the hardest number to estimate. Tends to concentrate in the least volatile and least correlated assets."
  },
  max_sharpe: {
    group: "Portfolios", title: "Maximum Sharpe (tangency portfolio)",
    what: "The long-only mix with the highest historical Sharpe ratio: where the capital market line touches the frontier.",
    formula: "max (w'μ − rf) / √(w'Σw)   s.t.  Σ w_i = 1,  0 ≤ w_i ≤ cap",
    read: "Optimal in theory, fragile in practice: small changes in the estimated returns can change the weights a lot. Past returns are a weak guide to future ones."
  },
  risk_parity: {
    group: "Portfolios", title: "Risk parity (equal risk contribution)",
    what: "Weights chosen so that every asset contributes the same share of portfolio volatility.",
    formula: "w_i (Σw)_i = w_j (Σw)_j for all i, j  (solved by cyclical coordinate descent)",
    read: "Uses only the covariance matrix. Typically gives large weights to low-volatility assets such as bonds."
  },
  // --------------------------------------------------------------- charts
  growth: {
    group: "Charts", title: "Growth of 1",
    what: "The value over time of 1 unit invested at the start, for the portfolio and for each asset.",
    formula: "W_t = Π_(s ≤ t) (1 + r_s)",
    read: "Use the log scale to compare growth rates: on a log axis, equal slopes mean equal percentage growth. Click a legend entry to hide or show a line."
  },
  drawdown: {
    group: "Charts", title: "Drawdown (underwater chart)",
    what: "How far the portfolio is below its previous peak at each date.",
    formula: "DD_t = W_t / max(W_0 … W_t) − 1",
    read: "Zero means a new high. The depth shows the loss from the top; the width shows how long it took to recover."
  },
  rolling_vol: {
    group: "Charts", title: "Rolling volatility",
    what: "Annualized volatility measured over a moving window.",
    formula: "σ_t = stdev(r_(t−k+1) … r_t) × √P",
    read: "Volatility is not constant: it clusters in stress periods. Peaks show when the portfolio was hardest to hold."
  },
  rolling_sharpe: {
    group: "Charts", title: "Rolling Sharpe ratio",
    what: "The Sharpe ratio measured over a moving window.",
    formula: "Sharpe_t computed on r_(t−k+1) … r_t",
    read: "Shows whether the risk-adjusted performance was stable or came from one lucky stretch."
  },
  rolling_beta: {
    group: "Charts", title: "Rolling beta",
    what: "Beta against the benchmark measured over a moving window.",
    formula: "β_t = cov(r_p, r_b) / var(r_b) on the last k periods",
    read: "A changing beta means the portfolio's exposure to the benchmark is not stable over time."
  },
  frontier: {
    group: "Charts", title: "Efficient frontier",
    what: "Each point is a portfolio, placed by its annualized volatility (x) and expected return (y), both from historical data. The line is the efficient frontier: the highest return for each level of risk. The dashed line is the capital market line from the risk-free rate through the maximum-Sharpe portfolio.",
    formula: "Frontier: max w'μ − (λ/2) w'Σw for λ from 0.01 to 10⁵.  Gray dots: random long-only portfolios (Dirichlet).",
    read: "Portfolios below the line are inefficient: another mix had more return for the same risk. Click any dot or frontier point to load its weights."
  },
  distribution: {
    group: "Charts", title: "Return distribution",
    what: "Histogram of daily portfolio returns, with a normal curve of the same mean and volatility.",
    formula: "Normal curve: n × bin width × φ((x − μ)/σ) / σ",
    read: "Bars above the curve in the tails mean fat tails: extreme days are more common than the normal distribution predicts. The vertical lines mark VaR and CVaR."
  },
  monte_carlo: {
    group: "Charts", title: "Monte Carlo projection",
    what: "Simulated future values of the portfolio, built by drawing historical daily returns at random (bootstrap).",
    formula: "W_T = Π (1 + r*_t), r*_t drawn from the history.  Block bootstrap draws 20-day blocks to keep volatility clusters.",
    read: "The bands contain 50% (dark) and 90% (light) of the simulated paths. It assumes the future looks like the past, which is the main limitation."
  },
  monthly: {
    group: "Charts", title: "Monthly returns",
    what: "The portfolio's compounded return in each calendar month, and in each year.",
    formula: "R_month = Π_(t in month) (1 + r_t) − 1",
    read: "Blue months were positive, red months negative; darker means larger. Useful to spot seasonality or a single month driving the result."
  },
  metrics_table: {
    group: "Charts", title: "Metrics table",
    what: "Every metric for the portfolio and for each asset, over the same period.",
    formula: "Same formulas as the tiles above.",
    read: "Compare the portfolio column with the single assets: diversification shows up as lower volatility and drawdown than most of its parts."
  }
};

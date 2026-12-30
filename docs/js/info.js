/*
 * Text for the info points (the "i" buttons) and the methodology section.
 * Each entry: title, what (plain explanation), formula, read (how to interpret).
 * Notation: r_t = return of period t, P = returns per calendar year measured
 * from the dates (about 251 for US shares, 231 for a mix of US, Italian and
 * Japanese ones, 365 for crypto alone), rf = annual
 * risk-free rate, rf_p = (1 + rf)^(1/P) - 1, W_t = value of 1 invested.
 */
window.PA_INFO = {
  // ------------------------------------------------------------ returns
  cagr: {
    group: "Return", title: "CAGR (compound annual growth rate)",
    what: "The constant yearly growth rate that turns the starting value into the final value over the period.",
    formula: "CAGR = (W_n)^(P / n) − 1, W_n = Π (1 + r_t), n = number of returns, P = returns per calendar year",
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
    formula: "σ = stdev(r_t) × √P (sample standard deviation, n − 1; P = returns per calendar year)",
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
    what: "Return above the risk-free rate per unit of volatility, with the range that the length of the sample allows.",
    formula: "Sharpe = mean(r_t − rf_p) / stdev(r_t − rf_p) × √P. 95% interval (Mertens, 2002): ± 1.96 × √[(1 − S·SR + (K + 2)/4 · SR²) / (n − 1)] × √P, with SR per period, S skewness, K excess kurtosis",
    read: "Higher is better. Around 0.5 is typical for a diversified equity portfolio over long periods, above 1 is very good. Look at the interval before comparing two portfolios: even ten years of data leave a range of more than one point."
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
    read: "Weights and risk are different things: a 25% weight in a volatile asset can carry more than half of the risk. Bars far above the weight show where the risk is concentrated. Drag the handles to change the weights and watch the risk move."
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
    what: "The dates used for every number and chart on the page. Choose a length, type two dates, drag the timeline or zoom on a chart: it is always the same period.",
    formula: "Only dates where every asset (and the benchmark) has a price are kept. If the period starts before the benchmark does, the comparison is left out.",
    read: "Results depend strongly on the period: a portfolio can look safe in a calm decade and fragile in a crisis. Try different windows."
  },
  weights: {
    group: "Settings", title: "Target weights",
    what: "The share of the portfolio held in each asset after each rebalancing.",
    formula: "w_i ≥ 0, normalized so that Σ w_i = 100%",
    read: "Move a slider and every chart follows: the other weights give way in proportion, so the total stays at 100%. A number you type changes only that weight, and the analysis scales the total to 100%. Undo goes back one change at a time. The portfolio is long-only: no short positions, no borrowing."
  },
  rebalance: {
    group: "Settings", title: "Rebalancing",
    what: "How often the portfolio is reset to the target weights. Between resets, weights drift with prices.",
    formula: "Between rebalances: w_i ← w_i (1 + r_i) / (1 + r_p).  Monthly/quarterly: reset at the close of the last trading day of the period.",
    read: "Daily keeps weights constant. Buy and hold never resets, so winners grow into a bigger share. Rebalancing sells what went up and buys what went down."
  },
  plan: {
    group: "Settings", title: "How much you invest",
    what: "The money put in at the start and, if you like, the same amount again every month. The headline, the main chart and the projection all follow it.",
    formula: "V_t = V_(t−1) (1 + r_t) + deposit on the first trading day of each month.  Yearly return on the deposits: the rate i with Σ deposit_k (1 + i)^(years left) = final value",
    read: "With monthly deposits the return a year is measured on the time each deposit was really invested, so it differs from the return of the portfolio: money put in just before a rise counts more than money put in after it. Risk and falls are always those of the portfolio, without deposits."
  },
  real_money: {
    group: "Settings", title: "In today's money (inflation)",
    what: "The same amount bought more in the past. With this on, every amount of the past is turned into what it would be worth at today's prices, so the growth you see is what you gained in purchasing power.",
    formula: "Real amount_t = amount_t × CPI_last / CPI_t;   real return a year = (1 + CAGR) × (CPI_start / CPI_end)^(1/years) − 1",
    read: "The final value does not change, because it is already in today's money: the amount at the start goes up. Consumer prices are those of the currency in use (United States, euro area, United Kingdom, Switzerland, Japan), published by the OECD about a month late. They change the headline, the main chart and the return, not the measures of risk."
  },
  risk_free: {
    group: "Settings", title: "What cash earns (risk-free rate)",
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
    what: "Prices of more than 300 assets are downloaded from Yahoo Finance several times a day by a GitHub workflow and published as files. This page reads them every time it is opened and looks for new ones every 5 minutes while it stays open.",
    formula: "History: daily adjusted closes since 2000, refreshed once a day and checked for suspicious jumps, frozen or stale prices. Quotes: latest price and 5-minute prices of the last session, at every run. Fama-French factors: once a day.",
    read: "These are not real-time prices: the top of the page says how old they are. Use the link button to send someone this exact portfolio and its settings."
  },
  asset_search: {
    group: "Data", title: "Adding assets",
    what: "Search by ticker, name or category (for example 'gold', 'bond', 'Italian'). Up to 12 assets in a mix.",
    formula: "Symbols use Yahoo Finance conventions: ^GSPC (index), VWCE.DE (Xetra), ENI.MI (Milan), EURUSD=X (currency), BTC-USD (crypto).",
    read: "A new asset gets an equal share and the others make room in proportion. Not in the list? The search offers a link to ask for any Yahoo Finance ticker: a bot checks it and adds it."
  },
  adjusted_prices: {
    group: "Data", title: "Adjusted prices and common dates",
    what: "The analysis uses adjusted closes, which include dividends and splits, so returns are total returns. The exception is indices such as ^GSPC: Yahoo publishes them without dividends. Assets are compared only on dates when all of them have a price.",
    formula: "r_t = AdjClose_t / AdjClose_(t−1) − 1; dates = intersection of each asset's trading days",
    read: "Mixing markets with different holidays, or crypto, which trades every day, removes some days. Annualized numbers count the days that are left, so they stay correct. Different closing times lower measured correlations slightly."
  },
  quotes: {
    group: "Data", title: "Latest prices",
    what: "Last price, change since the previous session's close, and today's 5-minute price path for each asset in the portfolio.",
    formula: "Change = last price / previous close − 1  (price only, without dividends)",
    read: "Green and up arrow for gains, red and down arrow for losses. 'Open' means the exchange is in its regular session now."
  },
  zoom: {
    group: "Charts", title: "Moving through time",
    what: "The timeline, the charts and the period buttons all set the same thing: the dates of every number on the page.",
    formula: "Drag the window or its edges on the timeline. On a chart: drag to measure two dates and zoom there, Ctrl (or Cmd) and wheel or pinch to zoom, Shift and drag to move. Keyboard: arrows, + and −, 0 to reset. Double-click to go back.",
    read: "Red bars on the timeline are market crises: click one to see how this portfolio went through it. 'Previous period' undoes the last change."
  },
  rolling_window: {
    group: "Settings", title: "Rolling window",
    what: "The number of trading days used by each point of the rolling charts.",
    formula: "63 ≈ 3 months, 126 ≈ 6 months, 252 ≈ 1 year",
    read: "Short windows react faster but are noisier; long windows are smoother but lag. The days before the period are used too, so the line starts on its first day."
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
    group: "Charts", title: "Value of the money invested",
    what: "The value over time of the amount invested at the start, for the portfolio and for each asset. Click the amount in the headline to change it.",
    formula: "W_t = amount × Π_(s ≤ t) (1 + r_s)",
    read: "Use the log scale to compare growth rates: equal slopes mean equal percentage growth. Click a name to hide its line. 'Play' replays the period day by day."
  },
  drawdown: {
    group: "Charts", title: "Falls from the peak (drawdown)",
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
    formula: "Frontier: max w'μ − (λ/2) w'Σw for λ from 0.01 to 10⁵. Gray dots: random long-only portfolios (Dirichlet).",
    read: "Portfolios below the line are inefficient: another mix had more return for the same risk. Click a point to load its weights, or drag the ring along the line: the chart below shows what each point holds."
  },
  distribution: {
    group: "Charts", title: "Return distribution",
    what: "Histogram of daily portfolio returns, with a normal curve of the same mean and volatility.",
    formula: "Normal curve: n × bin width × φ((x − μ)/σ) / σ",
    read: "Bars above the curve in the tails mean fat tails: extreme days are more common than the normal distribution predicts. Drag the vertical line to count the days beyond any loss."
  },
  monte_carlo: {
    group: "Charts", title: "Monte Carlo projection",
    what: "1,500 possible futures of the portfolio, built by drawing blocks of past days at random (bootstrap).",
    formula: "W_t = W_(t−1) (1 + r*_t) + monthly deposit, r*_t drawn from the history in 20-day blocks. With another expected return g, every daily growth factor is multiplied by [(1 + g) / (1 + CAGR)]^(1/P): same ups, downs and tails, different trend.",
    read: "Half of the futures end in the dark band, nine out of ten in the light one. Drag the goal to read how likely it is, or point anywhere for the chance of being above that value on that day. The result depends above all on the expected return, which nobody knows: a good past decade makes an optimistic projection, so try lower ones."
  },
  monthly: {
    group: "Charts", title: "Monthly returns",
    what: "The portfolio's compounded return in each calendar month, and in each year.",
    formula: "R_month = Π_(t in month) (1 + r_t) − 1",
    read: "Blue months were positive, red months negative; darker means larger. Useful to spot a single month driving the result."
  },
  metrics_table: {
    group: "Charts", title: "Metrics table",
    what: "Every metric for the portfolio and for each asset, over the same period.",
    formula: "Same formulas as the numbers at the top of the page.",
    read: "Compare the portfolio column with the single assets: diversification shows up as lower volatility and drawdown than most of its parts."
  },

  // ------------------------------------------------------------ models
  compare: {
    group: "Portfolios", title: "Pinned portfolio",
    what: "A snapshot of the weights at the moment you pin them. Change the weights afterwards and both portfolios are drawn on the growth and drawdown charts, with a table of the differences.",
    formula: "Both are computed on the same dates, currency and rebalancing rule. The pinned weights travel in the share link.",
    read: "Useful to answer 'what if I added gold?' or 'is the optimized mix really better than mine?' without losing the starting point."
  },
  ledoit_wolf: {
    group: "Models", title: "Ledoit-Wolf covariance shrinkage",
    what: "The sample covariance is noisy, and optimizers amplify the noise: they pile into assets whose risk or correlations happen to look low. Shrinkage blends the sample estimate with a simple, stable target: every asset keeps its own variance, and every correlation is replaced by the average correlation.",
    formula: "Σ = δ F + (1 − δ) S, F_ij = r̄ σ_i σ_j, δ chosen to minimize the expected squared error (Ledoit and Wolf, 2004)",
    read: "δ near 0: the data is informative enough, little change. Larger δ: the sample is too short for that many assets, and the optimized weights become less extreme. Used by the frontier, the ready-made mixes and the backtest, here and in the Python package."
  },
  black_litterman: {
    group: "Models", title: "Black-Litterman",
    what: "Instead of historical means, it starts from the returns that would make a reference portfolio optimal (implied returns), then moves them towards your views, as far as your confidence in each view allows.",
    formula: "π = δ Σ w_ref;   μ = π + τΣP'(PτΣP' + Ω)⁻¹(Q − Pπ);   Ω_k = (1 − c)/c · p_k τΣ p_k';   δ = risk aversion, τ = 0.05",
    read: "With no views you get back the starting weights. A view held with 100% confidence is matched almost exactly; at 50% it moves the returns about halfway. The weights stay diversified because only the assets in your views (and their correlated peers) move."
  },
  walk_forward: {
    group: "Models", title: "Out-of-sample (walk-forward) backtest",
    what: "The optimizers on the Optimize tab use hindsight: they see the whole period, including the returns they are judged on. Here, at every rebalancing date each rule only sees the previous one to three years, picks its weights, and holds them until the next date.",
    formula: "Weights set at the close of day t from returns t − L + 1 … t; cost = bp × Σ|w_new − w_drifted| charged on the rebalancing day. If no asset beat cash in the window, Max Sharpe holds the minimum-variance mix.",
    read: "Compare the Sharpe ratios here with the ones promised by hindsight: the gap is the price of estimation error. Simple rules often hold up better than Max Sharpe, which chases past winners and trades a lot. Your own weights are not out of sample, and assets that failed are missing from the list, so all results lean on the bright side."
  },
  sharpe_bootstrap: {
    group: "Models", title: "Is the difference real or luck?",
    what: "A few years of daily returns say little about a Sharpe ratio. The history is redrawn 1,000 times in blocks of 21 days, the same blocks for every rule, and the ratios are computed again each time.",
    formula: "Paired circular block bootstrap. Interval = 2.5th to 97.5th percentile of the 1,000 Sharpe ratios, and of the differences from your weights.",
    read: "If the interval of a difference contains zero, the data cannot tell which of the two rules is better, however far apart they look on the chart. This is the most common result, and the most useful one to know."
  },
  var_backtest: {
    group: "Models", title: "VaR models and their backtest",
    what: "Four ways to forecast tomorrow's Value at Risk from data up to today: the historical quantile and a normal distribution on the last 250 days, RiskMetrics EWMA volatility (λ = 0.94), and GARCH(1,1), re-estimated every 250 days on all data so far.",
    formula: "GARCH: σ²_{t+1} = ω + α ε²_t + β σ²_t, with ω = v(1 − α − β). Kupiec: LR = −2 ln[(1−p)^(n−x) p^x] + 2 ln[(1−x/n)^(n−x) (x/n)^x] ~ χ²(1). Christoffersen: likelihood ratio of breach after breach vs after no breach ~ χ²(1).",
    read: "A good model has about the expected number of breaches (Kupiec p-value above 0.05) and no clusters (Christoffersen p-value above 0.05). Static models tend to fail in volatile years because they react slowly; EWMA and GARCH adapt. Basel zone: green below the 95% binomial quantile, red beyond 99.99%."
  },
  stress: {
    group: "Models", title: "Historical stress tests",
    what: "How the portfolio, held without rebalancing, would have done in eleven market episodes since 2000, from the S&P 500's peak to its trough (or the start and end of the shock).",
    formula: "Return = Σ w_i (P_i,end / P_i,start − 1), with each asset's own prices in the chosen currency. Assets without prices are left out and the others scaled up (marked *).",
    read: "A stress test asks 'what if it happened again'. Look for scenarios where the portfolio falls as much as the stock market: that is where diversification did not work. Note that bonds fell with stocks in 2022. 'Relive it' replays a crisis day by day."
  },
  factors: {
    group: "Models", title: "Fama-French factor regression",
    what: "Explains the portfolio's daily returns over cash with six well-known return drivers: the stock market, size, value, profitability, investment and momentum, published by Kenneth French.",
    formula: "r_p − rf = α + β_MKT MKT + β_SMB SMB + β_HML HML + β_RMW RMW + β_CMA CMA + β_MOM MOM + ε, by least squares with Newey-West standard errors",
    read: "A beta of 1 on the market means the portfolio moves one for one with stocks. Positive HML = value tilt, negative = growth tilt; positive SMB = small companies. Alpha is the part not explained by the factors; with |t| below 2 it may just be luck. Factors are in US dollars, so the regression uses the portfolio in dollars."
  },
  holdings: {
    group: "Portfolios", title: "Positions and profit or loss",
    what: "Enter the units you own and the price you paid; the table values them at the latest price and splits the profit or loss in your currency between the asset's price and the exchange rate.",
    formula: "Value = units × price × FX_now; P&L = units × (price × FX_now − cost × FX_buy); FX effect = units × cost × (FX_now − FX_buy)",
    read: "Without a purchase date, today's exchange rate is used for the cost, so the exchange-rate effect is zero. The import reads the ticker, quantity and average price columns of a broker's CSV file. Positions are saved in this browser only and never leave it."
  }
};

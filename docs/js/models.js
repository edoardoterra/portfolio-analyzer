/*
 * Portfolio Analyzer - advanced models for the browser.
 *
 * Mirrors portfolio_analyzer/{covariance,backtest,riskmodels,stress,factors,blacklitterman}.py
 * step by step; tests/test_js_parity.py checks both give the same numbers.
 * Asset returns are passed as ar[asset][day], as in engine.js.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"));
  else root.PAModels = factory(root.PAEngine);
})(typeof self !== "undefined" ? self : this, function (E) {
  "use strict";

  var DEFAULT_P = E.P;

  function zeros(n) { var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function matrix(n, m) { var a = []; for (var i = 0; i < n; i++) a.push(zeros(m)); return a; }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function matMul(a, b) {
    var n = a.length, m = b[0].length, k = b.length, out = matrix(n, m);
    for (var i = 0; i < n; i++) for (var j = 0; j < m; j++) { var s = 0; for (var l = 0; l < k; l++) s += a[i][l] * b[l][j]; out[i][j] = s; }
    return out;
  }
  function transpose(a) { return a[0].map(function (_, j) { return a.map(function (row) { return row[j]; }); }); }
  function matVec(m, v) { return m.map(function (row) { return dot(row, v); }); }

  /* Gauss-Jordan inverse with partial pivoting (same steps as factors._inverse). */
  function inverse(a) {
    var n = a.length, m = a.map(function (row, i) { var r = row.slice(); for (var j = 0; j < n; j++) r.push(i === j ? 1 : 0); return r; });
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
      if (Math.abs(m[piv][col]) < 1e-15) throw new Error("The factors are collinear on these dates.");
      var tmp = m[col]; m[col] = m[piv]; m[piv] = tmp;
      var d = m[col][col];
      m[col] = m[col].map(function (v) { return v / d; });
      for (var row = 0; row < n; row++) {
        if (row === col) continue;
        var f = m[row][col];
        for (var c = 0; c < 2 * n; c++) m[row][c] -= f * m[col][c];
      }
    }
    return m.map(function (row) { return row.slice(n); });
  }

  /* erfc with fractional error below 1.2e-7 (Numerical Recipes, Chebyshev fit). */
  function erfc(x) {
    var z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    var r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
      t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }

  // ------------------------------------------------------------ covariance
  function sampleCovariance(ar, P) { return E.annualizedMoments(ar, P).cov; }

  var ledoitWolf = E.ledoitWolf;

  function estimateCov(ar, method, P) {
    if (method === "sample") return sampleCovariance(ar, P);
    if (method === "ledoit_wolf") return ledoitWolf(ar, P).cov;
    throw new Error("Unknown covariance estimator: " + method);
  }

  // -------------------------------------------------------------- backtest
  var STRATEGIES = ["your_weights", "equal_weight", "min_variance", "max_sharpe", "risk_parity"];
  var STRATEGY_NAMES = { your_weights: "Your weights", equal_weight: "Equal weight", min_variance: "Min variance", max_sharpe: "Max Sharpe", risk_parity: "Risk parity" };

  function windowOf(ar, from, to) { return ar.map(function (r) { return r.slice(from, to); }); }

  function strategyWeights(strategy, win, target, estimator, rfA, cap, P, covs, at) {
    var n = win.length;
    if (strategy === "your_weights") return target.slice();
    if (strategy === "equal_weight") return win.map(function () { return 1 / n; });
    var cov = covs[at] || (covs[at] = estimateCov(win, estimator, P)); // shared by the three optimizers
    if (strategy === "min_variance") return E.minVariance(cov, cap);
    if (strategy === "risk_parity") return E.riskParity(cov);
    if (strategy === "max_sharpe") {
      var mu = win.map(function (r) { return E.mean(r) * P; });
      // No asset beat the risk-free rate in the window: hold the minimum-variance mix.
      if (Math.max.apply(null, mu) <= rfA) return E.minVariance(cov, cap);
      return E.maxSharpe(mu, cov, rfA, cap);
    }
    throw new Error("Unknown strategy " + strategy);
  }

  function rebalanceFlags(dates, rule) {
    var n = dates.length, flags = new Array(n).fill(false);
    for (var i = 0; i < n - 1; i++) {
      var y0 = +dates[i].slice(0, 4), m0 = +dates[i].slice(5, 7), y1 = +dates[i + 1].slice(0, 4), m1 = +dates[i + 1].slice(5, 7);
      var k0 = 100 * y0 + (rule === "monthly" ? m0 : Math.floor((m0 - 1) / 3));
      var k1 = 100 * y1 + (rule === "monthly" ? m1 : Math.floor((m1 - 1) / 3));
      flags[i] = k0 !== k1;
    }
    return flags;
  }

  /* Paired circular block bootstrap of the Sharpe ratios (backtest.sharpe_bootstrap):
     95% interval of each rule, and of its difference from the reference rule. */
  function sharpeBootstrap(strategies, rf, P, reference, nBoot, block, seed) {
    reference = reference || "your_weights"; nBoot = nBoot || 1000;
    var names = Object.keys(strategies), n = strategies[names[0]].returns.length, size = Math.min(block || 21, n);
    var nBlocks = Math.floor(n / size), m = nBlocks * size, rnd = E.mulberry32(seed || 17), rfp = E.perPeriodRate(rf, P);
    var starts = new Int32Array(nBoot * nBlocks), i, b, sh = {}, out = {};
    for (i = 0; i < starts.length; i++) starts[i] = Math.floor(rnd() * n);
    names.forEach(function (k) {
      var r = strategies[k].returns, c1 = new Float64Array(n + size + 1), c2 = new Float64Array(n + size + 1);
      for (i = 0; i < n + size; i++) { var x = r[i % n] - rfp; c1[i + 1] = c1[i] + x; c2[i + 1] = c2[i] + x * x; }
      sh[k] = new Float64Array(nBoot);
      for (b = 0; b < nBoot; b++) {
        var s1 = 0, s2 = 0;
        for (i = 0; i < nBlocks; i++) { var s = starts[b * nBlocks + i]; s1 += c1[s + size] - c1[s]; s2 += c2[s + size] - c2[s]; }
        var sd = Math.sqrt(Math.max(s2 - s1 * s1 / m, 0) / (m - 1));
        sh[k][b] = sd > 0 ? s1 / m / sd * Math.sqrt(P) : 0;
      }
    });
    names.forEach(function (k) {
      var d = sh[reference] ? Array.prototype.map.call(sh[k], function (v, j) { return v - sh[reference][j]; }) : null;
      out[k] = { sharpe_low: E.quantile(sh[k], 0.025), sharpe_high: E.quantile(sh[k], 0.975),
        sharpe_diff_low: d ? E.quantile(d, 0.025) : null, sharpe_diff_high: d ? E.quantile(d, 0.975) : null };
    });
    return out;
  }

  /* Walk-forward backtest (backtest.walk_forward). ar[asset][day], dates[day] (dates of the returns). */
  function walkForward(ar, dates, target, opts) {
    opts = opts || {};
    var lookback = opts.lookback || 504, rule = opts.rebalance || "monthly", estimator = opts.estimator || "ledoit_wolf";
    var cost = (opts.costBps === undefined ? 10 : opts.costBps) / 10000, rf = opts.rf === undefined ? 0.02 : opts.rf;
    var cap = opts.maxWeight || 1, strategies = opts.strategies || STRATEGIES;
    if (rule !== "monthly" && rule !== "quarterly") throw new Error("rebalance must be 'monthly' or 'quarterly'");
    var T = ar[0].length, n = ar.length;
    var first = Math.max(lookback, opts.start || 0);
    if (T - first < 21) throw new Error("Not enough history for this lookback: pick a shorter lookback or a longer period.");
    var P = E.periodsPerYear(dates), flags = rebalanceFlags(dates, rule), rfA = E.perPeriodRate(rf, P) * P, out = {}, covs = {};
    strategies.forEach(function (st) {
      var w = strategyWeights(st, windowOf(ar, first - lookback, first), target, estimator, rfA, cap, P, covs, first);
      var rets = new Array(T - first), turnoverTotal = 0, history = [[dates[first - 1], w.slice()]];
      for (var t = first; t < T; t++) {
        var rp = 0, j;
        for (j = 0; j < n; j++) rp += w[j] * ar[j][t];
        var drifted = new Array(n);
        for (j = 0; j < n; j++) drifted[j] = w[j] * (1 + ar[j][t]) / (1 + rp);
        if (flags[t] && t < T - 1) {
          var nw = strategyWeights(st, windowOf(ar, t - lookback + 1, t + 1), target, estimator, rfA, cap, P, covs, t + 1);
          var turnover = 0;
          for (j = 0; j < n; j++) turnover += Math.abs(nw[j] - drifted[j]);
          turnoverTotal += turnover;
          rp = (1 + rp) * (1 - cost * turnover) - 1;
          w = nw;
          history.push([dates[t], w.slice()]);
        } else {
          w = drifted;
        }
        rets[t - first] = rp;
      }
      var s = E.summary(rets, rf, 0.95, P), years = rets.length / P;
      out[st] = {
        name: STRATEGY_NAMES[st], returns: rets, cagr: s.cagr, volatility: s.volatility, sharpe: s.sharpe,
        max_drawdown: s.max_drawdown, turnover: years > 0 ? turnoverTotal / years : null, weights: history
      };
    });
    var boot = sharpeBootstrap(out, rf, P);
    Object.keys(out).forEach(function (k) { Object.assign(out[k], boot[k]); });
    return {
      start: dates[first], end: dates[T - 1], observations: T - first, periods_per_year: P, dates: dates.slice(first),
      settings: { lookback: lookback, rebalance: rule, estimator: estimator, cost_bps: cost * 10000, rf: rf, max_weight: cap },
      strategies: out
    };
  }

  // ----------------------------------------------------------- risk models
  var MODELS = ["historical", "gaussian", "ewma", "garch"];
  var MODEL_NAMES = { historical: "Historical", gaussian: "Gaussian", ewma: "EWMA", garch: "GARCH(1,1)" };

  function ewmaVariance(r, lam, init) {
    lam = lam === undefined ? 0.94 : lam; init = init || 30;
    var s2 = new Array(r.length + 1), m = Math.min(init, r.length), acc = 0;
    for (var i = 0; i < m; i++) acc += r[i] * r[i];
    s2[0] = acc / m;
    for (var t = 0; t < r.length; t++) s2[t + 1] = lam * s2[t] + (1 - lam) * r[t] * r[t];
    return s2;
  }

  function garchLoglik(e, v, a, p) {
    var b = p - a, omega = v * (1 - p), s2 = v, ll = 0;
    for (var i = 0; i < e.length; i++) {
      var x = e[i];
      ll -= 0.5 * (Math.log(s2) + x * x / s2);
      s2 = omega + a * x * x + b * s2;
    }
    return ll;
  }

  /* GARCH(1,1) with variance targeting, deterministic pattern search (riskmodels.garch_fit). */
  function garchFit(r, P) {
    P = P || DEFAULT_P;
    var mu = E.mean(r), e = r.map(function (v) { return v - mu; }), v = 0;
    for (var i = 0; i < e.length; i++) v += e[i] * e[i];
    v /= e.length;
    var a = 0.08, p = 0.97, da = 0.04, dp = 0.02, best = garchLoglik(e, v, a, p);
    function feasible(a_, p_) { return a_ >= 0.001 && a_ <= 0.5 && p_ >= 0.5 && p_ <= 0.9995 && a_ <= p_; }
    for (var it = 0; it < 500; it++) {
      var cand = null, moves = [[a + da, p], [a - da, p], [a, p + dp], [a, p - dp]];
      for (var k = 0; k < 4; k++) {
        if (!feasible(moves[k][0], moves[k][1])) continue;
        var ll = garchLoglik(e, v, moves[k][0], moves[k][1]);
        if (ll > best && (cand === null || ll > cand[0])) cand = [ll, moves[k][0], moves[k][1]];
      }
      if (cand !== null) { best = cand[0]; a = cand[1]; p = cand[2]; }
      else {
        da /= 2; dp /= 2;
        if (da < 1e-5 && dp < 1e-6) break;
      }
    }
    return { mu: mu, omega: v * (1 - p), alpha: a, beta: p - a, persistence: p, long_run_vol: Math.sqrt(v * P), loglik: best };
  }

  function varForecasts(r, level, window, garchMin, refit, lam, P) {
    level = level || 0.95; window = window || 250; garchMin = garchMin || 500; refit = refit || 250;
    var n = r.length, z = E.normInv(1 - level), out = {}, t;
    MODELS.forEach(function (m) { out[m] = new Array(n).fill(NaN); });
    for (t = window; t < n; t++) {
      var w = r.slice(t - window, t);
      out.historical[t] = -E.quantile(w, 1 - level);
      out.gaussian[t] = -(E.mean(w) + z * E.std(w));
    }
    var s2 = ewmaVariance(r, lam);
    for (t = window; t < n; t++) out.ewma[t] = -z * Math.sqrt(s2[t]);
    var last = n >= window ? r.slice(n - window) : null;
    var next = {
      historical: last ? -E.quantile(last, 1 - level) : NaN,
      gaussian: last ? -(E.mean(last) + z * E.std(last)) : NaN,
      ewma: -z * Math.sqrt(s2[n]), garch: NaN
    };
    var fits = [];
    if (n > garchMin) {
      var params = garchFit(r.slice(0, garchMin), P);
      fits.push(Object.assign({ date_index: garchMin }, params));
      var g = params.omega / (1 - params.persistence);
      for (t = 0; t < n; t++) {
        if (t >= garchMin) {
          if (t > garchMin && (t - garchMin) % refit === 0) {
            params = garchFit(r.slice(0, t), P);
            fits.push(Object.assign({ date_index: t }, params));
          }
          out.garch[t] = -(params.mu + z * Math.sqrt(g));
        }
        var e = r[t] - params.mu;
        g = params.omega + params.alpha * e * e + params.beta * g;
      }
      next.garch = -(params.mu + z * Math.sqrt(g));
    }
    return { "var": out, garch_fits: fits, z: z, next: next };
  }

  function xlogy(x, y) { return x === 0 ? 0 : x * Math.log(y); }
  function chi2Sf(x, dof) {
    if (x <= 0) return 1;
    if (dof === 1) return erfc(Math.sqrt(x / 2));
    if (dof === 2) return Math.exp(-x / 2);
    throw new Error("dof must be 1 or 2");
  }
  function kupiec(x, n, p) {
    var pi = x / n;
    var lr = -2 * (xlogy(n - x, 1 - p) + xlogy(x, p)) + 2 * (xlogy(n - x, 1 - pi) + xlogy(x, pi));
    lr = Math.max(lr, 0);
    return { lr: lr, p_value: chi2Sf(lr, 1) };
  }
  function christoffersen(hits) {
    var n00 = 0, n01 = 0, n10 = 0, n11 = 0;
    for (var i = 1; i < hits.length; i++) {
      var a = hits[i - 1], b = hits[i];
      if (!a && !b) n00++; else if (!a && b) n01++; else if (a && !b) n10++; else n11++;
    }
    var pi0 = n00 + n01 ? n01 / (n00 + n01) : 0, pi1 = n10 + n11 ? n11 / (n10 + n11) : 0;
    var pi = (n01 + n11) / (n00 + n01 + n10 + n11);
    var l0 = xlogy(n00 + n10, 1 - pi) + xlogy(n01 + n11, pi);
    var l1 = xlogy(n00, 1 - pi0) + xlogy(n01, pi0) + xlogy(n10, 1 - pi1) + xlogy(n11, pi1);
    var lr = Math.max(-2 * (l0 - l1), 0);
    return { lr: lr, p_value: chi2Sf(lr, 1), n11: n11 };
  }
  function binomialCdf(x, n, p) {
    var pmf = Math.pow(1 - p, n), total = pmf;
    for (var k = 0; k < x; k++) { pmf *= (n - k) / (k + 1) * p / (1 - p); total += pmf; }
    return Math.min(total, 1);
  }
  function trafficLight(x, n, p) {
    var c = binomialCdf(x, n, p);
    return c < 0.95 ? "green" : (c < 0.9999 ? "yellow" : "red");
  }

  /* riskmodels.var_backtest */
  function varBacktest(r, level, start, window, garchMin, refit, P) {
    level = level || 0.95; window = window || 250; garchMin = garchMin || 500; refit = refit || 250;
    var fc = varForecasts(r, level, window, garchMin, refit, undefined, P);
    var first = Math.max(start || 0, window, garchMin);
    if (r.length - first < 100) throw new Error("The VaR backtest needs at least 100 days after the first two years of data.");
    var p = 1 - level, days = r.length - first, models = {};
    MODELS.forEach(function (m) {
      var hits = [], x = 0, sumV = 0;
      for (var t = first; t < r.length; t++) {
        var h = r[t] < -fc["var"][m][t] ? 1 : 0;
        hits.push(h); x += h; sumV += fc["var"][m][t];
      }
      var k = kupiec(x, days, p), c = christoffersen(hits);
      models[m] = {
        name: MODEL_NAMES[m], breaches: x, expected: days * p, rate: x / days,
        kupiec_lr: k.lr, kupiec_p: k.p_value, christoffersen_lr: c.lr, christoffersen_p: c.p_value,
        cc_p: chi2Sf(k.lr + c.lr, 2), zone: trafficLight(x, days, p), average_var: sumV / days
      };
    });
    return {
      first_index: first, days: days, level: level, models: models,
      garch: fc.garch_fits.length ? fc.garch_fits[fc.garch_fits.length - 1] : null,
      next: fc.next, forecasts: fc["var"]
    };
  }

  // ---------------------------------------------------------------- stress
  var SCENARIOS = [
    { id: "dotcom", name: "Dot-com bust", short: "Dot-com", start: "2000-03-24", end: "2002-10-09", about: "Technology shares collapse after the late-1990s bubble." },
    { id: "gfc", name: "Global financial crisis", short: "2008", start: "2007-10-09", end: "2009-03-09", about: "US housing and bank losses turn into a global credit crisis; Lehman fails in September 2008." },
    { id: "euro2011", name: "Euro debt crisis and US downgrade", short: "Euro crisis", start: "2011-04-29", end: "2011-10-03", about: "Doubts about Greece, Italy and Spain; S&P cuts the US credit rating in August 2011." },
    { id: "taper", name: "Taper tantrum", short: "Taper", start: "2013-05-21", end: "2013-06-24", about: "Bond yields jump when the Fed signals it will slow its bond purchases." },
    { id: "china2015", name: "China devaluation and oil slump", short: "China", start: "2015-08-17", end: "2016-02-11", about: "The yuan devaluation and a falling oil price hit global growth expectations." },
    { id: "volmageddon", name: "Volatility spike", short: "Volatility", start: "2018-01-26", end: "2018-02-08", about: "A sudden jump in volatility wipes out short-volatility funds." },
    { id: "q4_2018", name: "Q4 2018 sell-off", short: "Q4 2018", start: "2018-09-20", end: "2018-12-24", about: "Fed rate hikes and US-China trade tensions." },
    { id: "covid", name: "Covid-19 crash", short: "Covid-19", start: "2020-02-19", end: "2020-03-23", about: "The fastest 30% fall in S&P 500 history as the pandemic spreads." },
    { id: "rates2022", name: "2022 inflation and rate hikes", short: "2022 rates", start: "2022-01-03", end: "2022-10-12", about: "Shares and bonds fall together as central banks raise rates quickly." },
    { id: "carry2024", name: "Yen carry-trade unwind", short: "Yen", start: "2024-07-16", end: "2024-08-05", about: "A stronger yen forces investors to close positions funded in yen." },
    { id: "tariffs2025", name: "US tariff shock", short: "Tariffs", start: "2025-04-02", end: "2025-04-08", about: "Markets fall after the US announces broad import tariffs on 2 April 2025." }
  ];

  function priceOnOrBefore(s, date) {
    var lo = 0, hi = s.dates.length - 1, idx = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (s.dates[mid] <= date) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    return idx < 0 ? null : { date: s.dates[idx], price: s.values[idx] };
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

  /* stress.scenario: series = {symbol: {dates, values}} in the base currency, weights = {symbol: w}. */
  function scenario(series, weights, start, end) {
    var assets = {};
    Object.keys(series).forEach(function (sym) {
      var a = priceOnOrBefore(series[sym], start), b = priceOnOrBefore(series[sym], end);
      var ok = a && b && b.date > a.date && daysBetween(a.date, start) <= 7;
      assets[sym] = ok ? b.price / a.price - 1 : null;
    });
    var total = 0, acc = 0, all = 0;
    Object.keys(weights).forEach(function (sym) {
      all += weights[sym];
      if (assets[sym] !== null && assets[sym] !== undefined && weights[sym] > 0) { total += weights[sym]; acc += weights[sym] * assets[sym]; }
    });
    return { assets: assets, portfolio: total > 0 ? acc / total : null, coverage: total > 0 ? total / all : 0 };
  }
  function stressTable(series, weights) {
    return SCENARIOS.map(function (sc) { return Object.assign({}, sc, scenario(series, weights, sc.start, sc.end)); });
  }

  // --------------------------------------------------------------- factors
  var FACTORS = ["Mkt-RF", "SMB", "HML", "RMW", "CMA", "MOM"];

  /* factors.regression: OLS with Newey-West standard errors. f[t][k]. */
  function factorRegression(y, f, names, lags, P) {
    P = P || DEFAULT_P;
    var T = y.length, K = names.length, i, j, t;
    if (T < 60) throw new Error("The factor regression needs at least 60 days in common with the factor data.");
    var X = f.map(function (row) { return [1].concat(row); }), Xt = transpose(X);
    var xtxInv = inverse(matMul(Xt, X));
    var beta = matVec(xtxInv, matVec(Xt, y));
    var resid = y.map(function (v, tt) { return v - dot(X[tt], beta); });
    lags = lags === undefined ? Math.floor(4 * Math.pow(T / 100, 2 / 9)) : lags;
    var xe = X.map(function (row, tt) { return row.map(function (v) { return v * resid[tt]; }); });
    var S = matMul(transpose(xe), xe), D = K + 1;
    for (var lag = 1; lag <= lags; lag++) {
      var w = 1 - lag / (lags + 1), G = matrix(D, D);
      for (t = lag; t < T; t++) for (i = 0; i < D; i++) for (j = 0; j < D; j++) G[i][j] += xe[t][i] * xe[t - lag][j];
      for (i = 0; i < D; i++) for (j = 0; j < D; j++) S[i][j] += w * (G[i][j] + G[j][i]);
    }
    var cov = matMul(matMul(xtxInv, S), xtxInv);
    var se = cov.map(function (row, ii) { return Math.sqrt(row[ii]); });
    var ym = E.mean(y), tss = 0, rss = 0;
    for (t = 0; t < T; t++) { tss += Math.pow(y[t] - ym, 2); rss += resid[t] * resid[t]; }
    var r2 = 1 - rss / tss, rm = E.mean(resid), rv = 0;
    for (t = 0; t < T; t++) rv += Math.pow(resid[t] - rm, 2);
    var out = { observations: T, lags: lags, alpha: beta[0] * P, alpha_t: beta[0] / se[0], betas: {}, t_stats: {}, contribution: {},
      r2: r2, adj_r2: 1 - (1 - r2) * (T - 1) / (T - K - 1), residual_vol: Math.sqrt(rv / (T - K - 1)) * Math.sqrt(P) };
    names.forEach(function (nm, k) {
      var mf = 0; for (t = 0; t < T; t++) mf += f[t][k]; mf /= T;
      out.betas[nm] = beta[k + 1]; out.t_stats[nm] = beta[k + 1] / se[k + 1]; out.contribution[nm] = beta[k + 1] * mf * P;
    });
    return out;
  }

  /* factors.regress_portfolio: returns on `dates`, factor payload {dates, factors}. */
  function regressPortfolio(returns, dates, payload, names) {
    names = names || FACTORS;
    var idx = {}; payload.dates.forEach(function (d, i) { idx[d] = i; });
    var y = [], f = [], used = [];
    dates.forEach(function (d, t) {
      var i = idx[d];
      if (i === undefined) return;
      var row = names.map(function (nm) { return payload.factors[nm][i]; });
      if (row.some(function (v) { return v === null || v === undefined || v !== v; })) return;
      y.push(returns[t] - payload.factors.RF[i]); f.push(row); used.push(d);
    });
    var res = factorRegression(y, f, names, undefined, E.periodsPerYear(used));
    res.start = used[0]; res.end = used[used.length - 1];
    return res;
  }

  // -------------------------------------------------------- Black-Litterman
  function viewMatrices(views, assets, rfA) {
    rfA = rfA || 0;
    var Pm = views.map(function () { return zeros(assets.length); }), Q = [], conf = [];
    views.forEach(function (v, k) {
      Pm[k][assets.indexOf(v.asset)] = 1;
      if (v.type === "relative") { Pm[k][assets.indexOf(v.versus)] = -1; Q.push(v.value); }
      else Q.push(v.value - rfA);
      conf.push(Math.min(Math.max(v.confidence, 0.001), 0.999));
    });
    return { P: Pm, Q: Q, confidence: conf };
  }

  /* blacklitterman.posterior */
  function blPosterior(cov, wRef, Pm, Q, conf, delta, tau) {
    delta = delta === undefined ? 2.5 : delta; tau = tau === undefined ? 0.05 : tau;
    var n = cov.length, pi = matVec(cov, wRef).map(function (v) { return v * delta; });
    var ts = cov.map(function (row) { return row.map(function (v) { return v * tau; }); });
    if (!Q.length) return { implied: pi, posterior: pi.slice(), cov: cov.map(function (row, i) { return row.map(function (v, j) { return v + ts[i][j]; }); }), omega: [] };
    var omega = Pm.map(function (p, k) { return (1 - conf[k]) / conf[k] * dot(p, matVec(ts, p)); });
    var PT = transpose(Pm), mid = matMul(matMul(Pm, ts), PT);
    for (var k = 0; k < Q.length; k++) mid[k][k] += omega[k];
    var gain = matMul(matMul(ts, PT), inverse(mid));
    var surprise = Q.map(function (q, kk) { return q - dot(Pm[kk], pi); });
    var mu = pi.map(function (v, i) { return v + dot(gain[i], surprise); });
    var adj = matMul(matMul(gain, Pm), ts), post = matrix(n, n);
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) post[i][j] = cov[i][j] + ts[i][j] - adj[i][j];
    return { implied: pi, posterior: mu, cov: post, omega: omega };
  }

  return {
    inverse: inverse, erfc: erfc,
    sampleCovariance: sampleCovariance, ledoitWolf: ledoitWolf, estimateCov: estimateCov,
    STRATEGIES: STRATEGIES, STRATEGY_NAMES: STRATEGY_NAMES, walkForward: walkForward, sharpeBootstrap: sharpeBootstrap,
    MODELS: MODELS, MODEL_NAMES: MODEL_NAMES, ewmaVariance: ewmaVariance, garchFit: garchFit,
    varForecasts: varForecasts, kupiec: kupiec, christoffersen: christoffersen, binomialCdf: binomialCdf,
    trafficLight: trafficLight, varBacktest: varBacktest,
    SCENARIOS: SCENARIOS, scenario: scenario, stressTable: stressTable,
    FACTORS: FACTORS, factorRegression: factorRegression, regressPortfolio: regressPortfolio,
    viewMatrices: viewMatrices, blPosterior: blPosterior
  };
});

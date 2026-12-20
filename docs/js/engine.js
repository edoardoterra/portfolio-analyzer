/*
 * Portfolio Analyzer - calculation engine for the browser.
 *
 * This file mirrors the Python package (portfolio_analyzer/) formula by formula,
 * and tests/test_js_parity.py checks that both give the same numbers on the same
 * data. It has no dependencies and works both in the browser (window.PAEngine)
 * and in Node (module.exports).
 *
 * Conventions: P = 252 periods per year; rf_p = (1 + rf)^(1/P) - 1; sample
 * standard deviation (n - 1); population skewness/kurtosis; linear quantiles.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PAEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var P = 252;
  var MAX_ASSETS = 8;
  var REBALANCE_RULES = ["daily", "monthly", "quarterly", "none"];

  // ------------------------------------------------------------ basic stats
  function sum(x) { var s = 0; for (var i = 0; i < x.length; i++) s += x[i]; return s; }
  function mean(x) { return sum(x) / x.length; }
  function std(x) {
    var m = mean(x), s = 0;
    for (var i = 0; i < x.length; i++) s += (x[i] - m) * (x[i] - m);
    return Math.sqrt(s / (x.length - 1));
  }
  function covariance(x, y) {
    var mx = mean(x), my = mean(y), s = 0;
    for (var i = 0; i < x.length; i++) s += (x[i] - mx) * (y[i] - my);
    return s / (x.length - 1);
  }
  function quantile(x, p) {
    var s = Array.prototype.slice.call(x).sort(function (a, b) { return a - b; });
    var h = (s.length - 1) * p, lo = Math.floor(h);
    return lo + 1 < s.length ? s[lo] + (h - lo) * (s[lo + 1] - s[lo]) : s[lo];
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function matVec(m, v) { return m.map(function (row) { return dot(row, v); }); }
  function quad(w, m) { return dot(w, matVec(m, w)); }

  /* Inverse of the standard normal CDF (Acklam's algorithm, relative error
     below 1.2e-9: far below the noise of any return series). */
  function normInv(p) {
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
    var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    var q, r, x;
    if (p < 0.02425) {
      q = Math.sqrt(-2 * Math.log(p));
      x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    } else if (p <= 1 - 0.02425) {
      q = p - 0.5; r = q * q;
      x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    return x;
  }
  function normPdf(x) { return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }

  // ------------------------------------------------------------------- data
  function DataError(message) { this.name = "DataError"; this.message = message; }
  DataError.prototype = Object.create(Error.prototype);

  function splitLine(line, sep) {
    return line.split(sep).map(function (c) { return c.trim().replace(/^"(.*)"$/, "$1").trim(); });
  }

  /* Parse a wide CSV: date column first, then one price column per asset. */
  function parseCSV(text) {
    var lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
    if (lines.length < 2) throw new DataError("The file is empty or has no data rows.");
    var header = lines[0];
    var sep = [",", ";", "\t"].reduce(function (best, s) {
      return header.split(s).length > header.split(best).length ? s : best;
    }, ",");
    var cols = splitLine(header, sep);
    if (cols.length < 2) throw new DataError("The file needs a date column followed by at least one price column.");
    var assets = cols.slice(1);
    if (new Set(assets).size !== assets.length) throw new DataError("Asset names must be unique.");
    if (assets.length > MAX_ASSETS) throw new DataError("At most " + MAX_ASSETS + " assets are supported, found " + assets.length + ".");

    var rows = [], seen = {};
    for (var i = 1; i < lines.length; i++) {
      var cells = splitLine(lines[i], sep);
      var date = cells[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + "T00:00:00Z"))) {
        throw new DataError("Unreadable date: '" + date + "'. Use the YYYY-MM-DD format.");
      }
      if (seen[date]) throw new DataError("Each date must appear only once.");
      seen[date] = true;
      var values = [], complete = true;
      for (var j = 0; j < assets.length; j++) {
        var raw = cells[j + 1];
        var v = raw === undefined || raw === "" ? NaN : Number(raw);
        if (!isFinite(v)) { complete = false; break; }
        values.push(v);
      }
      if (complete) rows.push({ date: date, values: values });
    }
    rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var data = { assets: assets, dates: rows.map(function (r) { return r.date; }), prices: rows.map(function (r) { return r.values; }) };
    return validate(data);
  }

  function validate(data) {
    if (data.dates.length < 3) throw new DataError("At least 3 dates with a price for every asset are needed.");
    data.prices.forEach(function (row) {
      row.forEach(function (v) { if (!(v > 0)) throw new DataError("All prices must be greater than zero."); });
    });
    return data;
  }

  function slice(data, start, end) {
    var idx = [];
    data.dates.forEach(function (d, i) { if ((!start || d >= start) && (!end || d <= end)) idx.push(i); });
    return validate({
      assets: data.assets,
      dates: idx.map(function (i) { return data.dates[i]; }),
      prices: idx.map(function (i) { return data.prices[i]; })
    });
  }

  /* Simple returns per asset: columns[asset][t] = P_t / P_{t-1} - 1. */
  function assetReturns(data) {
    return data.assets.map(function (_, j) {
      var out = new Array(data.dates.length - 1);
      for (var t = 1; t < data.dates.length; t++) out[t - 1] = data.prices[t][j] / data.prices[t - 1][j] - 1;
      return out;
    });
  }

  // ---------------------------------------------------------------- metrics
  function perPeriodRate(rf) { return Math.pow(1 + rf, 1 / P) - 1; }

  function wealth(r) {
    var w = new Array(r.length + 1); w[0] = 1;
    for (var i = 0; i < r.length; i++) w[i + 1] = w[i] * (1 + r[i]);
    return w;
  }
  function totalReturn(r) { return wealth(r)[r.length] - 1; }
  function cagr(r) { return Math.pow(wealth(r)[r.length], P / r.length) - 1; }
  function volatility(r) { return std(r) * Math.sqrt(P); }

  function sharpe(r, rf) {
    var rfp = perPeriodRate(rf), ex = r.map(function (v) { return v - rfp; }), sd = std(ex);
    return sd > 0 ? mean(ex) / sd * Math.sqrt(P) : null;
  }
  function sortino(r, rf) {
    var rfp = perPeriodRate(rf), ex = r.map(function (v) { return v - rfp; });
    var down = Math.sqrt(mean(ex.map(function (v) { return v < 0 ? v * v : 0; })));
    return down > 0 ? mean(ex) / down * Math.sqrt(P) : null;
  }

  function drawdownSeries(r) {
    var w = wealth(r), peak = -Infinity;
    return w.map(function (v) { peak = Math.max(peak, v); return v / peak - 1; });
  }

  /* wealthDates has one more element than r: the date of the first price comes first. */
  function maxDrawdown(r, wealthDates) {
    var w = wealth(r), dd = drawdownSeries(r);
    var trough = 0;
    for (var i = 1; i < dd.length; i++) if (dd[i] < dd[trough]) trough = i;
    var peak = 0;
    for (var k = 1; k <= trough; k++) if (w[k] > w[peak]) peak = k;
    var recovery = null;
    if (trough > 0) for (var m = trough; m < w.length; m++) if (w[m] >= w[peak]) { recovery = m; break; }
    var lab = function (i) { return wealthDates ? wealthDates[i] : i; };
    return {
      max_drawdown: dd[trough],
      peak: lab(peak),
      trough: lab(trough),
      recovery: recovery === null ? null : lab(recovery),
      periods_to_trough: trough - peak,
      periods_to_recovery: recovery === null ? null : recovery - trough
    };
  }

  function moments(r) {
    var m = mean(r), m2 = 0, m3 = 0, m4 = 0;
    r.forEach(function (v) { var d = v - m; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; });
    m2 /= r.length; m3 /= r.length; m4 /= r.length;
    return { skew: m2 > 0 ? m3 / Math.pow(m2, 1.5) : null, kurt: m2 > 0 ? m4 / (m2 * m2) - 3 : null };
  }

  function varHistorical(r, level) { return -quantile(r, 1 - level); }
  function cvarHistorical(r, level) {
    var q = quantile(r, 1 - level), tail = r.filter(function (v) { return v <= q; });
    return -mean(tail);
  }
  function varGaussian(r, level) { return -(mean(r) + normInv(1 - level) * std(r)); }
  function varCornishFisher(r, level) {
    var z = normInv(1 - level), mo = moments(r), s = mo.skew, k = mo.kurt;
    var zcf = z + (z * z - 1) * s / 6 + (z * z * z - 3 * z) * k / 24 - (2 * z * z * z - 5 * z) * s * s / 36;
    return -(mean(r) + zcf * std(r));
  }

  function benchmarkStats(rp, rb, rf) {
    var rfp = perPeriodRate(rf);
    var beta = covariance(rp, rb) / covariance(rb, rb);
    var alpha = (mean(rp) - rfp - beta * (mean(rb) - rfp)) * P;
    var active = rp.map(function (v, i) { return v - rb[i]; });
    var te = std(active) * Math.sqrt(P);
    return {
      beta: beta,
      alpha: alpha,
      correlation: covariance(rp, rb) / (std(rp) * std(rb)),
      tracking_error: te,
      information_ratio: te > 0 ? mean(active) * P / te : null
    };
  }

  function summary(r, rf, level) {
    var mdd = maxDrawdown(r).max_drawdown, mo = moments(r), g = cagr(r);
    return {
      total_return: totalReturn(r),
      cagr: g,
      volatility: volatility(r),
      sharpe: sharpe(r, rf),
      sortino: sortino(r, rf),
      max_drawdown: mdd,
      calmar: mdd < 0 ? g / Math.abs(mdd) : null,
      var_historical: varHistorical(r, level),
      cvar_historical: cvarHistorical(r, level),
      var_gaussian: varGaussian(r, level),
      var_cornish_fisher: varCornishFisher(r, level),
      skewness: mo.skew,
      excess_kurtosis: mo.kurt,
      best_period: Math.max.apply(null, r),
      worst_period: Math.min.apply(null, r),
      hit_rate: r.filter(function (v) { return v > 0; }).length / r.length
    };
  }

  // -------------------------------------------------------------- portfolio
  function normalizeWeights(weights, assets) {
    Object.keys(weights).forEach(function (k) {
      if (assets.indexOf(k) === -1) throw new Error("Unknown asset in weights: " + k);
    });
    var w = assets.map(function (a) { return Number(weights[a] || 0); });
    if (w.some(function (v) { return v < 0; })) throw new Error("Weights must be zero or positive (long-only).");
    var total = sum(w);
    if (!(total > 0)) throw new Error("At least one weight must be positive.");
    return w.map(function (v) { return v / total; });
  }

  function rebalanceFlags(dates, rule) {
    if (REBALANCE_RULES.indexOf(rule) === -1) throw new Error("Unknown rebalance rule: " + rule);
    var n = dates.length, flags = new Array(n).fill(rule === "daily");
    if (rule === "monthly" || rule === "quarterly") {
      var key = dates.map(function (d) {
        var y = +d.slice(0, 4), m = +d.slice(5, 7);
        return 100 * y + (rule === "monthly" ? m : Math.floor((m - 1) / 3));
      });
      for (var i = 0; i < n - 1; i++) flags[i] = key[i + 1] !== key[i];
      flags[n - 1] = false;
    }
    return flags;
  }

  /* Portfolio returns with drifting weights between rebalancing dates. */
  function simulate(data, target, rule, ar) {
    ar = ar || assetReturns(data);
    var dates = data.dates.slice(1), flags = rebalanceFlags(dates, rule);
    var n = ar.length, w = target.slice(), out = new Array(dates.length), held = new Array(dates.length);
    for (var t = 0; t < dates.length; t++) {
      held[t] = w.slice();
      var rp = 0;
      for (var j = 0; j < n; j++) rp += w[j] * ar[j][t];
      out[t] = rp;
      if (flags[t]) w = target.slice();
      else for (var k = 0; k < n; k++) w[k] = w[k] * (1 + ar[k][t]) / (1 + rp);
    }
    return { returns: out, held: held, dates: dates };
  }

  function annualizedMoments(ar) {
    var mu = ar.map(function (r) { return mean(r) * P; });
    var cov = ar.map(function (ri) { return ar.map(function (rj) { return covariance(ri, rj) * P; }); });
    return { mu: mu, cov: cov };
  }

  function riskContributions(w, cov) {
    var sigma = Math.sqrt(quad(w, cov));
    var marginal = matVec(cov, w).map(function (v) { return v / sigma; });
    var contrib = w.map(function (v, i) { return v * marginal[i]; });
    return { volatility: sigma, marginal: marginal, contribution: contrib, percent: contrib.map(function (c) { return c / sigma; }) };
  }

  function diversificationRatio(w, cov) {
    return dot(w, cov.map(function (row, i) { return Math.sqrt(row[i]); })) / Math.sqrt(quad(w, cov));
  }

  function rolling(r, window, fn) {
    var out = [];
    for (var t = window - 1; t < r.length; t++) out.push(fn(r.slice(t - window + 1, t + 1), t));
    return out;
  }
  function rollingVolatility(r, window) { return rolling(r, window, volatility); }
  function rollingSharpe(r, window, rf) { return rolling(r, window, function (x) { return sharpe(x, rf); }); }
  function rollingBeta(rp, rb, window) {
    return rolling(rp, window, function (x, t) {
      var y = rb.slice(t - window + 1, t + 1);
      return covariance(x, y) / covariance(y, y);
    });
  }

  function monthlyReturns(r, dates) {
    var table = {}, years = {};
    r.forEach(function (v, i) {
      var y = dates[i].slice(0, 4), m = String(+dates[i].slice(5, 7));
      table[y] = table[y] || {};
      table[y][m] = (table[y][m] === undefined ? 1 : table[y][m]) * (1 + v);
      years[y] = (years[y] === undefined ? 1 : years[y]) * (1 + v);
    });
    var out = {};
    Object.keys(table).sort().forEach(function (y) {
      out[y] = {};
      for (var m = 1; m <= 12; m++) out[y][String(m)] = table[y][m] === undefined ? null : table[y][m] - 1;
      out[y].Year = years[y] - 1;
    });
    return out;
  }

  function correlationMatrix(ar, assets) {
    var out = {};
    assets.forEach(function (a, i) {
      out[a] = {};
      assets.forEach(function (b, j) {
        out[a][b] = covariance(ar[i], ar[j]) / (std(ar[i]) * std(ar[j]));
      });
    });
    return out;
  }

  // -------------------------------------------------------------- optimizer
  /* Euclidean projection onto {w : sum(w) = 1, 0 <= w <= cap}, by bisection on the shift. */
  function projectCappedSimplex(v, cap) {
    var lo = Math.min.apply(null, v) - 1, hi = Math.max.apply(null, v);
    for (var it = 0; it < 100; it++) {
      var tau = (lo + hi) / 2, s = 0;
      for (var i = 0; i < v.length; i++) s += Math.min(cap, Math.max(0, v[i] - tau));
      if (s > 1) lo = tau; else hi = tau;
    }
    var tauF = (lo + hi) / 2;
    return v.map(function (x) { return Math.min(cap, Math.max(0, x - tauF)); });
  }

  function largestEigenvalue(m) {
    var v = m.map(function () { return 1; }), lambda = 0;
    for (var it = 0; it < 200; it++) {
      var mv = matVec(m, v), norm = Math.sqrt(dot(mv, mv));
      if (norm === 0) return 0;
      v = mv.map(function (x) { return x / norm; });
      lambda = norm;
    }
    return lambda;
  }

  /* Minimize 0.5 w'Aw - b'w on the capped simplex with accelerated projected
     gradient (FISTA) and adaptive restart. */
  function solveQP(A, b, cap, x0, L) {
    var n = b.length;
    L = L || largestEigenvalue(A) || 1;
    var x = projectCappedSimplex(x0 || new Array(n).fill(1 / n), cap), y = x.slice(), t = 1;
    for (var it = 0; it < 20000; it++) {
      var grad = matVec(A, y).map(function (g, i) { return g - b[i]; });
      var xNew = projectCappedSimplex(y.map(function (v, i) { return v - grad[i] / L; }), cap);
      var diff = 0;
      for (var i = 0; i < n; i++) diff = Math.max(diff, Math.abs(xNew[i] - x[i]));
      // restart momentum when it points uphill
      var up = 0;
      for (var k = 0; k < n; k++) up += grad[k] * (xNew[k] - x[k]);
      var tNew = up > 0 ? 1 : (1 + Math.sqrt(1 + 4 * t * t)) / 2;
      var beta = up > 0 ? 0 : (t - 1) / tNew;
      y = xNew.map(function (v, j) { return v + beta * (v - x[j]); });
      x = xNew; t = tNew;
      if (diff < 1e-14) break;
    }
    return x;
  }

  function checkCap(n, cap) {
    if (cap * n < 1 - 1e-12) throw new Error("max weight " + cap + " is too low for " + n + " assets: weights cannot sum to 1.");
  }

  function portfolioStats(w, mu, cov, rfA) {
    var ret = dot(w, mu), vol = Math.sqrt(quad(w, cov));
    return { "return": ret, volatility: vol, sharpe: (ret - rfA) / vol };
  }

  function minVariance(cov, cap) {
    checkCap(cov.length, cap);
    return solveQP(cov, cov.map(function () { return 0; }), cap);
  }

  function maxReturnCorner(mu, cap) {
    var order = mu.map(function (_, i) { return i; }).sort(function (a, b) { return mu[b] - mu[a]; });
    var w = mu.map(function () { return 0; }), left = 1;
    order.forEach(function (i) { w[i] = Math.min(cap, left); left -= w[i]; });
    return w;
  }

  /* Mean-variance solution max w'mu - (lambda/2) w'Σw for a given risk aversion. */
  function meanVariance(mu, cov, lambda, cap, x0, Lcov) {
    var A = cov.map(function (row) { return row.map(function (v) { return v * lambda; }); });
    return solveQP(A, mu, cap, x0, Lcov * lambda);
  }

  /* Efficient frontier traced by sweeping the risk aversion lambda. */
  function frontier(mu, cov, cap, rfA, nPoints) {
    checkCap(mu.length, cap);
    nPoints = nPoints || 120;
    var Lcov = largestEigenvalue(cov), pts = [], x = maxReturnCorner(mu, cap);
    pts.push(x);
    for (var i = 0; i < nPoints; i++) {
      var lambda = Math.pow(10, -2 + 7 * i / (nPoints - 1));
      x = meanVariance(mu, cov, lambda, cap, x, Lcov);
      pts.push(x);
    }
    pts.push(minVariance(cov, cap));
    var out = pts.map(function (w) { var s = portfolioStats(w, mu, cov, rfA); s.weights = w; return s; });
    out.sort(function (a, b) { return a.volatility - b.volatility; });
    return out.filter(function (p, i) {
      return i === 0 || p.volatility - out[i - 1].volatility > 1e-6 || p["return"] - out[i - 1]["return"] > 1e-6;
    });
  }

  /* Tangency portfolio: maximize the Sharpe ratio along the frontier
     (golden-section search on log(lambda), refined from a coarse grid). */
  function maxSharpe(mu, cov, rfA, cap) {
    checkCap(mu.length, cap);
    var Lcov = largestEigenvalue(cov);
    var cache = {};
    function solve(logL, x0) {
      if (cache[logL]) return cache[logL];
      var w = meanVariance(mu, cov, Math.pow(10, logL), cap, x0, Lcov);
      return (cache[logL] = { w: w, s: portfolioStats(w, mu, cov, rfA).sharpe });
    }
    var grid = [], prev = maxReturnCorner(mu, cap);
    for (var i = 0; i <= 60; i++) { var g = solve(-2 + 8 * i / 60, prev); prev = g.w; grid.push({ t: -2 + 8 * i / 60, r: g }); }
    var best = 0;
    grid.forEach(function (g, i) { if (g.r.s > grid[best].r.s) best = i; });
    var candidates = [grid[best].r,
      { w: maxReturnCorner(mu, cap), s: portfolioStats(maxReturnCorner(mu, cap), mu, cov, rfA).sharpe }];
    var a = grid[Math.max(0, best - 1)].t, b = grid[Math.min(grid.length - 1, best + 1)].t;
    var phi = (Math.sqrt(5) - 1) / 2, x0 = grid[best].r.w;
    var c = b - phi * (b - a), d = a + phi * (b - a);
    var fc = solve(c, x0), fd = solve(d, x0);
    for (var it = 0; it < 80 && b - a > 1e-12; it++) {
      if (fc.s > fd.s) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = solve(c, fd.w); }
      else { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = solve(d, fc.w); }
    }
    candidates.push(fc, fd);
    candidates.sort(function (p, q) { return q.s - p.s; });
    return candidates[0].w;
  }

  /* Equal risk contribution by cyclical coordinate descent (same as Python). */
  function riskParity(cov) {
    var n = cov.length, b = 1 / n;
    var x = cov.map(function (row, i) { return 1 / Math.sqrt(row[i]); });
    var s0 = sum(x); x = x.map(function (v) { return v / s0; });
    for (var it = 0; it < 10000; it++) {
      var maxDiff = 0;
      for (var i = 0; i < n; i++) {
        var c = dot(cov[i], x) - cov[i][i] * x[i];
        var xi = (-c + Math.sqrt(c * c + 4 * cov[i][i] * b)) / (2 * cov[i][i]);
        maxDiff = Math.max(maxDiff, Math.abs(xi - x[i]));
        x[i] = xi;
      }
      if (maxDiff < 1e-12) break;
    }
    var s = sum(x);
    return x.map(function (v) { return v / s; });
  }

  // ------------------------------------------------------------ randomness
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* Uniform random long-only weights (Dirichlet(1,...,1)), rejecting those above the cap. */
  function randomPortfolios(nAssets, count, seed, cap) {
    checkCap(nAssets, cap);
    var rnd = mulberry32(seed || 1), out = [], tries = 0;
    while (out.length < count && tries < count * 200) {
      tries++;
      var e = [];
      for (var i = 0; i < nAssets; i++) e.push(-Math.log(1 - rnd()));
      var s = sum(e), w = e.map(function (v) { return v / s; });
      if (w.every(function (v) { return v <= cap + 1e-12; })) out.push(w);
    }
    return out;
  }

  /* Monte Carlo: resample historical returns (iid or in blocks) and return
     percentile bands of wealth every `stride` steps. */
  function monteCarlo(r, opts) {
    var years = opts.years || 5, nPaths = opts.paths || 1000, block = Math.max(1, opts.block || 1);
    var stride = opts.stride || 5, rnd = mulberry32(opts.seed || 7);
    var steps = Math.round(years * P), nOut = Math.floor(steps / stride) + 1;
    var samples = [];
    for (var k = 0; k < nOut; k++) samples.push(new Float64Array(nPaths));
    var terminal = new Float64Array(nPaths);
    for (var p = 0; p < nPaths; p++) {
      var w = 1, pos = 0, left = 0;
      samples[0][p] = 1;
      for (var s = 1; s <= steps; s++) {
        if (left === 0) { pos = Math.floor(rnd() * (r.length - block + 1)); left = block; }
        w *= 1 + r[pos]; pos++; left--;
        if (s % stride === 0) samples[s / stride][p] = w;
      }
      terminal[p] = w;
    }
    var pct = [5, 25, 50, 75, 95], bands = {};
    pct.forEach(function (q) { bands[q] = []; });
    samples.forEach(function (col) {
      var sorted = Array.prototype.slice.call(col).sort(function (a, b) { return a - b; });
      pct.forEach(function (q) { bands[q].push(quantile(sorted, q / 100)); });
    });
    var losses = 0;
    for (var i = 0; i < nPaths; i++) if (terminal[i] < 1) losses++;
    return {
      years: samples.map(function (_, k) { return k * stride / P; }),
      bands: bands,
      prob_loss: losses / nPaths,
      median_terminal: quantile(terminal, 0.5)
    };
  }

  function histogram(r, bins) {
    var lo = Math.min.apply(null, r), hi = Math.max.apply(null, r), width = (hi - lo) / bins;
    var counts = new Array(bins).fill(0);
    r.forEach(function (v) { counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++; });
    return { lo: lo, width: width, counts: counts, centers: counts.map(function (_, i) { return lo + (i + 0.5) * width; }) };
  }

  // ------------------------------------------------- currencies and alignment
  /* USD value of one unit of each currency, from FX price series
     (mirrors market.usd_per_unit). fx: {symbol: {dates, values}}. */
  function usdPerUnit(fx, fxConfig) {
    var out = {};
    Object.keys(fxConfig).forEach(function (cur) {
      var cfg = fxConfig[cur], s = fx[cfg.symbol];
      if (!s) return;
      out[cur] = { dates: s.dates, values: s.values.map(function (v) { return cfg.invert ? 1 / v : v; }) };
    });
    return out;
  }

  /* Value of a series (or constant) on each target date, using the latest
     observation on or before it; null before the first observation. */
  function forwardFill(series, dates) {
    if (typeof series === "number") return dates.map(function () { return series; });
    var out = new Array(dates.length), j = -1;
    for (var i = 0; i < dates.length; i++) {
      while (j + 1 < series.dates.length && series.dates[j + 1] <= dates[i]) j++;
      out[i] = j >= 0 ? series.values[j] : null;
    }
    return out;
  }

  function usdFactor(currency, usdPer) {
    if (currency === "USD") return 1;
    if (currency === "GBp") {
      var gbp = usdFactor("GBP", usdPer);
      return typeof gbp === "number" ? gbp / 100 : { dates: gbp.dates, values: gbp.values.map(function (v) { return v / 100; }) };
    }
    if (!usdPer[currency]) throw new Error("No exchange rate available for " + currency);
    return usdPer[currency];
  }

  /* Express {dates, values} in the base currency (mirrors market.convert_to_base):
     each rate is forward-filled onto the price dates before the two are combined. */
  function convertToBase(series, currency, base, usdPer) {
    if (!base || base === currency) return series;
    var num = forwardFill(usdFactor(currency, usdPer), series.dates);
    var den = forwardFill(usdFactor(base, usdPer), series.dates);
    var dates = [], values = [];
    series.dates.forEach(function (d, i) {
      if (num[i] === null || den[i] === null) return;
      dates.push(d); values.push(series.values[i] * num[i] / den[i]);
    });
    return { dates: dates, values: values };
  }

  /* Inner join on dates (mirrors market.align). series: {name: {dates, values}}. */
  function align(series, names) {
    names = names || Object.keys(series);
    var count = {};
    names.forEach(function (n) {
      series[n].dates.forEach(function (d, i) {
        if (series[n].values[i] !== null && isFinite(series[n].values[i])) count[d] = (count[d] || 0) + 1;
      });
    });
    var dates = Object.keys(count).filter(function (d) { return count[d] === names.length; }).sort();
    var lookup = names.map(function (n) {
      var m = {}; series[n].dates.forEach(function (d, i) { m[d] = series[n].values[i]; }); return m;
    });
    return {
      assets: names,
      dates: dates,
      prices: dates.map(function (d) { return lookup.map(function (m) { return m[d]; }); })
    };
  }

  // ---------------------------------------------------------------- analyze
  function toObject(keys, values) {
    var o = {}; keys.forEach(function (k, i) { o[k] = values[i]; }); return o;
  }

  /* Same structure as portfolio_analyzer.analysis.analyze in Python. */
  function analyze(data, opts) {
    opts = opts || {};
    var assets = data.assets;
    var rule = opts.rebalance || "monthly", rf = opts.rf === undefined ? 0.02 : opts.rf;
    var level = opts.level || 0.95, cap = opts.maxWeight || 1, bench = opts.benchmark || null;
    var target = normalizeWeights(opts.weights || toObject(assets, assets.map(function () { return 1; })), assets);
    var ar = assetReturns(data);
    var sim = simulate(data, target, rule, ar);
    var rp = sim.returns;

    var summ = { Portfolio: summary(rp, rf, level) };
    assets.forEach(function (a, j) { summ[a] = summary(ar[j], rf, level); });

    // Benchmark: one of the assets, or an external price series aligned to data.dates.
    var benchStats = null, benchReturns = null;
    if (opts.benchmarkPrices) {
      var bp = opts.benchmarkPrices;
      if (bp.length !== data.dates.length || bp.some(function (v) { return !(v > 0); })) {
        throw new Error("The benchmark needs a price on every date of the portfolio.");
      }
      benchReturns = bp.slice(1).map(function (v, i) { return v / bp[i] - 1; });
      bench = bench || "Benchmark";
    } else if (bench !== null) {
      var bi = assets.indexOf(bench);
      if (bi === -1) throw new Error("Benchmark '" + bench + "' is not one of the assets.");
      benchReturns = ar[bi];
    }
    if (benchReturns) benchStats = benchmarkStats(rp, benchReturns, rf);

    var m = annualizedMoments(ar), rc = riskContributions(target, m.cov);
    var rfA = perPeriodRate(rf) * P;
    var optimal = {};
    [["min_variance", minVariance(m.cov, cap)], ["max_sharpe", maxSharpe(m.mu, m.cov, rfA, cap)], ["risk_parity", riskParity(m.cov)]]
      .forEach(function (pair) {
        var s = portfolioStats(pair[1], m.mu, m.cov, rfA);
        optimal[pair[0]] = { weights: toObject(assets, pair[1]), "return": s["return"], volatility: s.volatility, sharpe: s.sharpe };
      });

    return {
      period: { start: data.dates[0], end: data.dates[data.dates.length - 1], observations: rp.length },
      settings: { rebalance: rule, risk_free: rf, var_level: level, benchmark: bench, max_weight: cap },
      assets: assets,
      weights: toObject(assets, target),
      summary: summ,
      drawdown: maxDrawdown(rp, data.dates),
      benchmark: benchStats,
      risk: {
        volatility: rc.volatility,
        marginal: toObject(assets, rc.marginal),
        contribution: toObject(assets, rc.contribution),
        percent: toObject(assets, rc.percent),
        diversification_ratio: diversificationRatio(target, m.cov)
      },
      expected: { mu: toObject(assets, m.mu), rf_annual: rfA },
      correlation: correlationMatrix(ar, assets),
      optimal: optimal,
      monthly: monthlyReturns(rp, sim.dates),
      // Extra series for the charts (not part of the Python report).
      _series: { returns: rp, dates: sim.dates, assetReturns: ar, held: sim.held, target: target, moments: m, rfA: rfA, benchmarkReturns: benchReturns }
    };
  }

  return {
    P: P, MAX_ASSETS: MAX_ASSETS, DataError: DataError,
    parseCSV: parseCSV, slice: slice, assetReturns: assetReturns,
    mean: mean, std: std, quantile: quantile, normInv: normInv, normPdf: normPdf,
    perPeriodRate: perPeriodRate, wealth: wealth, drawdownSeries: drawdownSeries, maxDrawdown: maxDrawdown,
    summary: summary, benchmarkStats: benchmarkStats,
    normalizeWeights: normalizeWeights, simulate: simulate, annualizedMoments: annualizedMoments,
    riskContributions: riskContributions, diversificationRatio: diversificationRatio,
    rollingVolatility: rollingVolatility, rollingSharpe: rollingSharpe, rollingBeta: rollingBeta,
    monthlyReturns: monthlyReturns, correlationMatrix: correlationMatrix,
    portfolioStats: portfolioStats, minVariance: minVariance, maxSharpe: maxSharpe, riskParity: riskParity,
    frontier: frontier, maxReturnCorner: maxReturnCorner, randomPortfolios: randomPortfolios,
    monteCarlo: monteCarlo, histogram: histogram, analyze: analyze,
    usdPerUnit: usdPerUnit, forwardFill: forwardFill, convertToBase: convertToBase, align: align
  };
});

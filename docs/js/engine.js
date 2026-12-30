/*
 * Portfolio Analyzer - calculation engine for the browser.
 *
 * This file mirrors the Python package (portfolio_analyzer/) formula by formula,
 * and tests/test_js_parity.py checks that both give the same numbers on the same
 * data. It has no dependencies and works both in the browser (window.PAEngine)
 * and in Node (module.exports).
 *
 * Conventions: P = returns per calendar year, measured from the dates
 * (periodsPerYear), 252 only as a fallback; rf_p = (1 + rf)^(1/P) - 1; sample
 * standard deviation (n - 1); population skewness/kurtosis; linear quantiles.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PAEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DEFAULT_P = 252;
  var MAX_ASSETS = 12;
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
  /* Returns per calendar year for these price dates (metrics.observed_periods_per_year). */
  function periodsPerYear(dates) {
    var n = dates.length - 1;
    if (n < 2) return DEFAULT_P;
    var days = Math.round((Date.parse(dates[n]) - Date.parse(dates[0])) / 86400000);
    return days >= 30 ? n * 365.25 / days : DEFAULT_P;
  }
  function perPeriodRate(rf, P) { return Math.pow(1 + rf, 1 / (P || DEFAULT_P)) - 1; }

  function wealth(r) {
    var w = new Array(r.length + 1); w[0] = 1;
    for (var i = 0; i < r.length; i++) w[i + 1] = w[i] * (1 + r[i]);
    return w;
  }
  function totalReturn(r) { return wealth(r)[r.length] - 1; }
  function cagr(r, P) { return Math.pow(wealth(r)[r.length], (P || DEFAULT_P) / r.length) - 1; }
  function volatility(r, P) { return std(r) * Math.sqrt(P || DEFAULT_P); }

  function sharpe(r, rf, P) {
    P = P || DEFAULT_P;
    var rfp = perPeriodRate(rf, P), ex = r.map(function (v) { return v - rfp; }), sd = std(ex);
    return sd > 0 ? mean(ex) / sd * Math.sqrt(P) : null;
  }
  /* 95% confidence interval of the annualized Sharpe ratio (metrics.sharpe_interval). */
  function sharpeInterval(r, rf, P) {
    P = P || DEFAULT_P;
    var s = sharpe(r, rf, P);
    if (s === null) return [null, null];
    var sr = s / Math.sqrt(P), mo = moments(r);
    var v = (1 - mo.skew * sr + (mo.kurt + 2) / 4 * sr * sr) / (r.length - 1), half = 1.959963984540054 * Math.sqrt(Math.max(v, 0));
    return [(sr - half) * Math.sqrt(P), (sr + half) * Math.sqrt(P)];
  }
  function sortino(r, rf, P) {
    P = P || DEFAULT_P;
    var rfp = perPeriodRate(rf, P), ex = r.map(function (v) { return v - rfp; });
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

  /* The deepest falls, each from its peak to the day the peak is seen again (metrics.drawdown_episodes). */
  function drawdownEpisodes(r, wealthDates, top) {
    var w = wealth(r), out = [], peak = 0, trough = 0;
    function close(end) {
      if (trough > peak) out.push({ depth: w[trough] / w[peak] - 1, peak: wealthDates[peak], trough: wealthDates[trough], recovery: end === null ? null : wealthDates[end] });
    }
    for (var i = 1; i < w.length; i++) {
      if (w[i] >= w[peak]) { close(i); peak = trough = i; }
      else if (trough === peak || w[i] < w[trough]) trough = i;
    }
    close(null);
    out.sort(function (a, b) { return a.depth - b.depth; });
    return out.slice(0, top || 5);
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

  function benchmarkStats(rp, rb, rf, P) {
    P = P || DEFAULT_P;
    var rfp = perPeriodRate(rf, P);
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

  function summary(r, rf, level, P) {
    P = P || DEFAULT_P;
    var mdd = maxDrawdown(r).max_drawdown, mo = moments(r), g = cagr(r, P), ci = sharpeInterval(r, rf, P);
    return {
      total_return: totalReturn(r),
      cagr: g,
      volatility: volatility(r, P),
      sharpe: sharpe(r, rf, P),
      sharpe_low: ci[0],
      sharpe_high: ci[1],
      sortino: sortino(r, rf, P),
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

  function annualizedMoments(ar, P) {
    P = P || DEFAULT_P;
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
  function rollingVolatility(r, window, P) { return rolling(r, window, function (x) { return volatility(x, P); }); }
  function rollingSharpe(r, window, rf, P) { return rolling(r, window, function (x) { return sharpe(x, rf, P); }); }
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

  // ------------------------------------------------------------ covariance
  function matrix(n, m) { var a = []; for (var i = 0; i < n; i++) a.push(new Array(m).fill(0)); return a; }

  /* Ledoit-Wolf shrinkage towards the constant-correlation matrix (covariance.ledoit_wolf). */
  function ledoitWolf(ar, P) {
    P = P || DEFAULT_P;
    var n = ar.length, t = ar[0].length, i, j, k;
    if (t < 2) throw new Error("Ledoit-Wolf needs at least two observations.");
    var x = ar.map(function (r) { var m = mean(r); return r.map(function (v) { return v - m; }); });
    var s = matrix(n, n);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) s[i][j] = dot(x[i], x[j]) / t;
    var v = s.map(function (row, ii) { return row[ii]; }), sd = v.map(Math.sqrt);
    if (n === 1) return { cov: [[s[0][0] * P]], delta: 0 };
    var corrSum = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) corrSum += s[i][j] / (sd[i] * sd[j]);
    var rbar = (corrSum - n) / (n * (n - 1));
    var target = matrix(n, n);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) target[i][j] = i === j ? v[i] : rbar * sd[i] * sd[j];
    var y = x.map(function (r) { return r.map(function (q) { return q * q; }); });
    var piMat = matrix(n, n), piHat = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) { piMat[i][j] = dot(y[i], y[j]) / t - s[i][j] * s[i][j]; piHat += piMat[i][j]; }
    var x3 = x.map(function (r) { return r.map(function (q) { return q * q * q; }); });
    var rhoOff = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) {
      if (i === j) continue;
      var thIJ = dot(x3[i], x[j]) / t - v[i] * s[i][j], thJI = dot(x3[j], x[i]) / t - v[j] * s[j][i];
      rhoOff += rbar / 2 * (Math.sqrt(v[j] / v[i]) * thIJ + Math.sqrt(v[i] / v[j]) * thJI);
    }
    var rhoHat = 0; for (i = 0; i < n; i++) rhoHat += piMat[i][i]; rhoHat += rhoOff;
    var gamma = 0;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) gamma += Math.pow(target[i][j] - s[i][j], 2);
    if (!(gamma > 0)) return { cov: s.map(function (row) { return row.map(function (q) { return q * P; }); }), delta: 0 };
    var delta = Math.max(0, Math.min(1, (piHat - rhoHat) / gamma / t));
    var cov = matrix(n, n);
    for (i = 0; i < n; i++) for (k = 0; k < n; k++) cov[i][k] = (delta * target[i][k] + (1 - delta) * s[i][k]) * P;
    return { cov: cov, delta: delta };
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

  /* Solve the symmetric system M x = y by Gaussian elimination with pivoting; null if singular. */
  function solveLinear(M, y) {
    var n = y.length, i, j, k;
    for (k = 0; k < n; k++) {
      var piv = k;
      for (i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[piv][k])) piv = i;
      if (Math.abs(M[piv][k]) < 1e-300) return null;
      if (piv !== k) { var tr = M[k]; M[k] = M[piv]; M[piv] = tr; var ty = y[k]; y[k] = y[piv]; y[piv] = ty; }
      for (i = k + 1; i < n; i++) {
        var f = M[i][k] / M[k][k];
        if (f === 0) continue;
        for (j = k; j < n; j++) M[i][j] -= f * M[k][j];
        y[i] -= f * y[k];
      }
    }
    for (i = n - 1; i >= 0; i--) {
      for (j = i + 1; j < n; j++) y[i] -= M[i][j] * y[j];
      y[i] /= M[i][i];
    }
    return y;
  }

  /* Minimize 0.5 w'Aw - b'w on the capped simplex with a primal active-set method:
     solve the equality-constrained problem on the free weights, stop at the first
     bound on the way, and release the bound with the most wrong multiplier. Exact
     after a handful of small linear systems, hundreds of times faster than the
     projected gradient below, which stays as a fallback for degenerate inputs. */
  function solveQP(A, b, cap, x0, L) {
    return activeSetQP(A, b, cap, x0) || solveQPGradient(A, b, cap, x0, L);
  }
  function activeSetQP(A, b, cap, x0) {
    var n = b.length, hi = cap >= 1 ? Infinity : cap, i, j, k, ridge = 0;
    // A trace of ridge keeps the systems solvable when two assets are copies of each other.
    for (i = 0; i < n; i++) ridge += A[i][i];
    ridge = 1e-12 * ridge / n + 1e-18;
    A = A.map(function (row, r) { var c = row.slice(); c[r] += ridge; return c; });
    var x = projectCappedSimplex(x0 || new Array(n).fill(1 / n), cap);
    var scale = 0; for (i = 0; i < n; i++) scale = Math.max(scale, Math.abs(A[i][i]), Math.abs(b[i]));
    var tolX = 1e-13, tolG = 1e-13 * (scale || 1), st = new Array(n); // 0 free, -1 at zero, 1 at the cap
    for (i = 0; i < n; i++) { st[i] = x[i] <= tolX ? -1 : (x[i] >= hi - tolX ? 1 : 0); if (st[i] < 0) x[i] = 0; else if (st[i] > 0) x[i] = hi; }
    for (var it = 0; it < 60 * n; it++) {
      var F = []; for (i = 0; i < n; i++) if (st[i] === 0) F.push(i);
      var m = F.length, nu = null, g;
      if (m > 0) {
        var M = [], y = [], rest = 1;
        for (i = 0; i < n; i++) if (st[i] === 1) rest -= hi;
        for (k = 0; k < m; k++) {
          var row = new Array(m + 1), rhs = b[F[k]];
          for (j = 0; j < m; j++) row[j] = A[F[k]][F[j]];
          row[m] = 1;
          for (i = 0; i < n; i++) if (st[i] === 1) rhs -= A[F[k]][i] * hi;
          M.push(row); y.push(rhs);
        }
        var lastRow = new Array(m + 1).fill(1); lastRow[m] = 0; M.push(lastRow); y.push(rest);
        var sol = solveLinear(M, y);
        if (!sol) return null;
        var alpha = 1, block = -1, side = 0;
        for (k = 0; k < m; k++) {
          var cur = x[F[k]], d = sol[k] - cur, a = 1;
          if (sol[k] < 0) a = cur / -d; else if (sol[k] > hi) a = (hi - cur) / d; else continue;
          if (a < alpha) { alpha = Math.max(0, a); block = F[k]; side = sol[k] < 0 ? -1 : 1; }
        }
        for (k = 0; k < m; k++) x[F[k]] += alpha * (sol[k] - x[F[k]]);
        if (block >= 0) { st[block] = side; x[block] = side < 0 ? 0 : hi; continue; }
        nu = sol[m];
      }
      g = matVec(A, x).map(function (v, q) { return v - b[q]; });
      if (nu === null) {
        // Every weight sits on a bound: compare the best and worst pair.
        var up = -1, down = -1;
        for (i = 0; i < n; i++) {
          if (st[i] === 1 && (up < 0 || g[i] > g[up])) up = i;
          if (st[i] === -1 && (down < 0 || g[i] < g[down])) down = i;
        }
        if (up < 0 || down < 0 || g[up] - g[down] <= tolG) return x;
        st[up] = 0; st[down] = 0;
        continue;
      }
      var worst = tolG, pick = -1;
      for (i = 0; i < n; i++) {
        var viol = st[i] === -1 ? -(g[i] + nu) : st[i] === 1 ? g[i] + nu : 0;
        if (viol > worst) { worst = viol; pick = i; }
      }
      if (pick < 0) return x;
      st[pick] = 0;
    }
    return null;
  }

  /* The same problem with accelerated projected gradient (FISTA) and adaptive restart. */
  function solveQPGradient(A, b, cap, x0, L) {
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

  /* Tangency portfolio (optimize.max_sharpe). Each step solves a mean-variance
     problem with risk aversion lambda = excess return / variance of the current
     weights; the Sharpe ratio never falls from one step to the next, and at the
     fixed point lambda is the tangency portfolio's own. If no mix beats the
     risk-free rate the ratio has no useful maximum: hold the highest return. */
  function maxSharpe(mu, cov, rfA, cap) {
    checkCap(mu.length, cap);
    var w = maxReturnCorner(mu, cap), s = portfolioStats(w, mu, cov, rfA), Lcov = 0;
    if (!(s["return"] - rfA > 0)) return w;
    for (var it = 0; it < 500; it++) {
      var lambda = (s["return"] - rfA) / (s.volatility * s.volatility);
      var next = meanVariance(mu, cov, lambda, cap, w, Lcov || (Lcov = largestEigenvalue(cov)));
      var sn = portfolioStats(next, mu, cov, rfA), move = 0;
      for (var i = 0; i < w.length; i++) move = Math.max(move, Math.abs(next[i] - w[i]));
      w = next; s = sn;
      if (move < 1e-12) break;
    }
    return w;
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

  /* Consumer prices on each date, relative to the latest published month (= 1): inflation.price_level.
     The index of a month sits on its 15th day, with a straight line in between. */
  function priceLevel(series, dates) {
    var y0 = +series.start.slice(0, 4), m0 = +series.start.slice(5, 7) - 1, idx = series.index, last = idx[idx.length - 1];
    var x = idx.map(function (_, i) { return Date.UTC(y0, m0 + i, 15) / 864e5; }), k = 0;
    return dates.map(function (d) {
      var t = Date.parse(d + "T00:00:00Z") / 864e5; if (t <= x[0]) return idx[0] / last; if (t >= x[x.length - 1]) return 1;
      if (x[k] > t) k = 0; while (x[k + 1] <= t) k++;
      return (idx[k] + (idx[k + 1] - idx[k]) * (t - x[k]) / (x[k + 1] - x[k])) / last;
    });
  }

  /* An amount at the start and a deposit on the first trading day of every month (plan.plan).
     wealth is the growth of 1 from the first date; with level, everything is in the money of the latest month. */
  function plan(wealth, dates, amount, monthly, level) {
    var n = wealth.length, value = new Array(n), paid = new Array(n), flows = new Array(n), units = 0, sum = 0;
    for (var i = 0; i < n; i++) {
      var f = i === 0 ? amount : monthly && dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7) ? monthly : 0, l = level ? level[i] : 1;
      units += f / wealth[i]; flows[i] = f / l; sum += flows[i]; value[i] = wealth[i] * units / l; paid[i] = sum;
    }
    return { value: value, paid: paid, flows: flows };
  }

  /* The constant yearly rate at which the deposits would have become `final` (plan.yearly_return). */
  function yearlyReturn(flows, dates, final) {
    var end = Date.parse(dates[dates.length - 1]), fl = [], yr = [];
    flows.forEach(function (f, i) { if (f) { fl.push(f); yr.push((end - Date.parse(dates[i])) / 864e5 / 365.25); } });
    if (!(final > 0) || !(yr[0] > 0)) return NaN;
    var lo = -0.9999, hi = 100;
    for (var k = 0; k < 200; k++) { var mid = (lo + hi) / 2, v = 0; for (var i = 0; i < fl.length; i++) v += fl[i] * Math.pow(1 + mid, yr[i]); if (v < final) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  /* Monte Carlo: resample historical returns (iid or in blocks) and return
     percentile bands of wealth every `stride` steps and on the last day, plus every simulated value
     sorted by step (used to read probabilities off the chart). With
     opts.expectedReturn the history is rescaled to compound at that rate
     (simulation.bootstrap_paths). opts.monthly is money added at the end of every
     month, as a fraction of the starting amount. */
  function monteCarlo(r, opts) {
    var P = opts.P || DEFAULT_P;
    if (opts.expectedReturn !== undefined && opts.expectedReturn !== null) r = rescaleGrowth(r, opts.expectedReturn, P);
    var years = opts.years || 5, nPaths = opts.paths || 1000, block = Math.max(1, opts.block || 1);
    var stride = opts.stride || 5, rnd = mulberry32(opts.seed || 7);
    var steps = Math.round(years * P), nOut = Math.ceil(steps / stride) + 1;
    var samples = [];
    for (var k = 0; k < nOut; k++) samples.push(new Float64Array(nPaths));
    var terminal = new Float64Array(nPaths), keep = Math.min(opts.keepPaths || 0, nPaths), paths = [];
    for (var kp = 0; kp < keep; kp++) paths.push(new Array(nOut));
    var add = opts.monthly || 0, deposit = new Float64Array(steps + 1), invested = [1], paid = 1;
    if (add) for (var m = 1, months = Math.round(steps * 12 / P); m <= months; m++) deposit[Math.min(steps, Math.max(1, Math.floor(m * P / 12 + 0.5)))] += add;
    for (var d = 1; d <= steps; d++) { paid += deposit[d]; if (d % stride === 0 || d === steps) invested.push(paid); }
    for (var p = 0; p < nPaths; p++) {
      var w = 1, pos = 0, left = 0;
      samples[0][p] = 1;
      for (var s = 1; s <= steps; s++) {
        if (left === 0) { pos = Math.floor(rnd() * (r.length - block + 1)); left = block; }
        w = w * (1 + r[pos]) + deposit[s]; pos++; left--;
        if (s % stride === 0) samples[s / stride][p] = w;
        else if (s === steps) samples[nOut - 1][p] = w;
      }
      terminal[p] = w;
    }
    paths.forEach(function (path, q) { for (var j = 0; j < nOut; j++) path[j] = samples[j][q]; });
    var pct = [5, 25, 50, 75, 95], bands = {};
    pct.forEach(function (q) { bands[q] = []; });
    samples.forEach(function (col) {
      col.sort(); // Float64Array sorts numerically, in place
      pct.forEach(function (q) { bands[q].push(sortedQuantile(col, q / 100)); });
    });
    var losses = 0;
    for (var i = 0; i < nPaths; i++) if (terminal[i] < paid) losses++;
    return {
      years: samples.map(function (_, k) { return k === nOut - 1 ? years : k * stride / P; }),
      bands: bands,
      sorted: samples,
      paths: paths,
      invested: invested,
      prob_loss: losses / nPaths,
      median_terminal: quantile(terminal, 0.5)
    };
  }

  function sortedQuantile(s, p) {
    var h = (s.length - 1) * p, lo = Math.floor(h);
    return lo + 1 < s.length ? s[lo] + (h - lo) * (s[lo + 1] - s[lo]) : s[lo];
  }
  /* Same ups and downs, different compound growth rate. */
  function rescaleGrowth(r, annual, P) {
    var acc = 0;
    for (var i = 0; i < r.length; i++) acc += Math.log1p(r[i]);
    var k = Math.pow(1 + annual, 1 / P) / Math.exp(acc / r.length);
    return r.map(function (v) { return (1 + v) * k - 1; });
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

  /* Same structure as portfolio_analyzer.analysis.analyze in Python. With opts.light
     only what changes on screen while a period is being dragged is computed. */
  function analyze(data, opts) {
    opts = opts || {};
    var assets = data.assets;
    var rule = opts.rebalance || "monthly", rf = opts.rf === undefined ? 0.02 : opts.rf;
    var level = opts.level || 0.95, cap = opts.maxWeight || 1, bench = opts.benchmark || null;
    var estimator = opts.estimator || "ledoit_wolf", P = opts.P || periodsPerYear(data.dates);
    var target = normalizeWeights(opts.weights || toObject(assets, assets.map(function () { return 1; })), assets);
    var ar = assetReturns(data);
    var sim = simulate(data, target, rule, ar);
    var rp = sim.returns;

    var summ = { Portfolio: summary(rp, rf, level, P) };
    if (!opts.light) assets.forEach(function (a, j) { summ[a] = summary(ar[j], rf, level, P); });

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
    if (benchReturns) benchStats = benchmarkStats(rp, benchReturns, rf, P);

    var m = annualizedMoments(ar, P), rc = riskContributions(target, m.cov);
    var rfA = perPeriodRate(rf, P) * P;
    // The optimizers use the chosen covariance; descriptive risk keeps the sample one.
    if (estimator !== "ledoit_wolf" && estimator !== "sample") throw new Error("Unknown covariance estimator: " + estimator);
    var lw = estimator === "ledoit_wolf" && !opts.light ? ledoitWolf(ar, P) : null, optCov = lw ? lw.cov : m.cov;
    var optimal = {};
    if (!opts.light) [["min_variance", minVariance(optCov, cap)], ["max_sharpe", maxSharpe(m.mu, optCov, rfA, cap)], ["risk_parity", riskParity(optCov)]]
      .forEach(function (pair) {
        var s = portfolioStats(pair[1], m.mu, optCov, rfA);
        optimal[pair[0]] = { weights: toObject(assets, pair[1]), "return": s["return"], volatility: s.volatility, sharpe: s.sharpe };
      });

    return {
      period: { start: data.dates[0], end: data.dates[data.dates.length - 1], observations: rp.length, periods_per_year: P },
      settings: { rebalance: rule, risk_free: rf, var_level: level, benchmark: bench, max_weight: cap, covariance: estimator },
      assets: assets,
      weights: toObject(assets, target),
      summary: summ,
      drawdown: maxDrawdown(rp, data.dates),
      worst_falls: opts.light ? [] : drawdownEpisodes(rp, data.dates, 5),
      benchmark: benchStats,
      risk: {
        volatility: rc.volatility,
        marginal: toObject(assets, rc.marginal),
        contribution: toObject(assets, rc.contribution),
        percent: toObject(assets, rc.percent),
        diversification_ratio: diversificationRatio(target, m.cov)
      },
      expected: { mu: toObject(assets, m.mu), rf_annual: rfA, shrinkage: lw ? lw.delta : null },
      correlation: opts.light ? null : correlationMatrix(ar, assets),
      optimal: optimal,
      monthly: opts.light ? null : monthlyReturns(rp, sim.dates),
      // Extra series for the charts (not part of the Python report).
      _series: { returns: rp, dates: sim.dates, assetReturns: ar, held: sim.held, target: target, moments: m, optCov: optCov, rfA: rfA, P: P, benchmarkReturns: benchReturns }
    };
  }

  return {
    P: DEFAULT_P, periodsPerYear: periodsPerYear, MAX_ASSETS: MAX_ASSETS, DataError: DataError,
    parseCSV: parseCSV, slice: slice, assetReturns: assetReturns,
    mean: mean, std: std, quantile: quantile, normInv: normInv, normPdf: normPdf,
    perPeriodRate: perPeriodRate, wealth: wealth, drawdownSeries: drawdownSeries, maxDrawdown: maxDrawdown, drawdownEpisodes: drawdownEpisodes,
    summary: summary, sharpeInterval: sharpeInterval, benchmarkStats: benchmarkStats, ledoitWolf: ledoitWolf,
    normalizeWeights: normalizeWeights, simulate: simulate, annualizedMoments: annualizedMoments,
    riskContributions: riskContributions, diversificationRatio: diversificationRatio,
    rollingVolatility: rollingVolatility, rollingSharpe: rollingSharpe, rollingBeta: rollingBeta,
    monthlyReturns: monthlyReturns, correlationMatrix: correlationMatrix,
    portfolioStats: portfolioStats, solveQP: solveQP, solveQPGradient: solveQPGradient, minVariance: minVariance, maxSharpe: maxSharpe, riskParity: riskParity,
    frontier: frontier, maxReturnCorner: maxReturnCorner, randomPortfolios: randomPortfolios,
    mulberry32: mulberry32, rescaleGrowth: rescaleGrowth, monteCarlo: monteCarlo, priceLevel: priceLevel, plan: plan, yearlyReturn: yearlyReturn, histogram: histogram, analyze: analyze,
    usdPerUnit: usdPerUnit, forwardFill: forwardFill, convertToBase: convertToBase, align: align
  };
});

/*
 * Portfolio Analyzer - the tabs built on models.js: VaR model tests, Black-Litterman,
 * out-of-sample backtest, stress tests, factor regression and holdings.
 * Each renderer receives `A` (helpers and state from app.js) and `res` (the
 * current analysis). Heavy results are cached by their inputs, so switching
 * tabs does not recompute them.
 */
(function () {
  "use strict";
  var E = window.PAEngine, M = window.PAModels, C = window.PACharts, L = window.PALive;
  var memo = {};
  function cached(name, key, fn) {
    if (memo[name] && memo[name].key === key) return memo[name].value;
    var value = fn();
    memo[name] = { key: key, value: value };
    return value;
  }

  // ---------------------------------------------------------------- helpers
  function table(A, id, head, rows, caption) {
    var t = A.$(id), el = A.el;
    t.textContent = "";
    t.appendChild(el("thead", null, [el("tr", null, head.map(function (h) { return el("th", { scope: "col" }, Array.isArray(h) ? h : [h]); }))]));
    var tb = el("tbody");
    rows.forEach(function (r) { tb.appendChild(r); });
    t.appendChild(tb);
    if (caption) t.appendChild(el("caption", { text: caption }));
    return t;
  }
  function signed(A, v, digits) {
    if (v === null || v === undefined || v !== v) return "n/a";
    digits = digits === undefined ? 1 : digits;
    var f = Math.pow(10, digits + 2), r = Math.round(v * f) / f;   // no "-0.0%"
    return (r > 0 ? "+" : r < 0 ? A.MINUS : "") + A.pct(Math.abs(r), digits);
  }
  function signClass(v) { return v > 0 ? "num-pos" : v < 0 ? "num-neg" : ""; }
  function fullWeights(A) {
    var w = {}, any = false;
    A.state.symbols.forEach(function (s) { w[s] = A.state.weights[s]; if (w[s] > 0) any = true; });
    if (!any) A.state.symbols.forEach(function (s) { w[s] = 1; });
    return w;
  }
  function weightKey(A) { return A.state.symbols.map(function (s) { return s + ":" + A.state.weights[s]; }).join(","); }
  function monthAxis(A) {
    var ax = C.dateAxis();
    ax.ticks.callback = function (v) { return C.fmtMonth(this.getLabelForValue(v)); };
    return ax;
  }
  function emptyChart(id) { var ch = C.charts[id]; if (ch) { ch.destroy(); delete C.charts[id]; } }
  function setNote(A, id, text) { A.$(id).textContent = text; }

  /* Portfolio returns on the whole dataset (all dates), with the analysis window's position in it. */
  function fullReturns(A, res) {
    var full = A.dataset.data, target = E.normalizeWeights(fullWeights(A), full.assets);
    var key = [full.dates[0], full.dates.length, weightKey(A), A.state.rebalance, A.dataset.base].join("|");
    var sim = cached("fullReturns", key, function () { return E.simulate(full, target, A.state.rebalance); });
    return { returns: sim.returns, dates: sim.dates, start: res.range[0], end: res.range[1] };
  }

  // ----------------------------------------------------- VaR model backtest
  function riskModels(A, res, o) {
    var fr = fullReturns(A, res), level = A.state.level;
    var r = fr.returns.slice(0, fr.end), dates = fr.dates.slice(0, fr.end);
    var key = [r.length, r[r.length - 1], fr.start, level, weightKey(A)].join("|");
    var bt;
    try {
      bt = cached("varbt", key, function () { return M.varBacktest(r, level, fr.start, 250, 500, 250); });
    } catch (err) {
      setNote(A, "var-note", err.message + " Pick a longer period or assets with a longer history.");
      A.$("var-table").textContent = ""; emptyChart("chart-var");
      return;
    }
    var model = A.$("var-model").value, first = bt.first_index, g = bt.garch;
    var labels = dates.slice(first), ret = r.slice(first), line = bt.forecasts[model].slice(first).map(function (v) { return -v; });
    var hits = ret.map(function (v, i) { return v < line[i] ? v : null; });
    setNote(A, "var-note", "From " + A.fmtDate(labels[0]) + " to " + A.fmtDate(labels[labels.length - 1]) + " (" + bt.days.toLocaleString("en-US") +
      " days). Each model forecasts tomorrow's " + Math.round(level * 100) + "% VaR from data up to today's close; a breach is a day when the loss was larger." +
      (g ? " GARCH(1,1) now: alpha " + A.num(g.alpha, 3) + ", beta " + A.num(g.beta, 3) + ", persistence " + A.num(g.persistence, 3) +
        ", long-run volatility " + A.pct(g.long_run_vol, 1) + "." : "") +
      (fr.start < first ? " The test starts later than the period because the models need two years of data first." : ""));
    C.draw("chart-var", {
      type: "bar",
      data: { labels: labels, datasets: [
        { type: "line", label: M.MODEL_NAMES[model] + " VaR", data: line, borderColor: A.css("--ink"), backgroundColor: A.css("--ink"), borderWidth: 1.5, pointRadius: 0, order: 1 },
        { type: "line", label: "Breach", data: hits, showLine: false, pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: A.css("--down"), pointBorderColor: A.css("--surface"), pointBorderWidth: 1, borderColor: A.css("--down"), backgroundColor: A.css("--down"), order: 0 },
        { label: "Daily return", data: ret, backgroundColor: A.css("--axis"), borderWidth: 0, barPercentage: 1, categoryPercentage: 1, order: 2 }
      ] },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        scales: { x: C.dateAxis(), y: C.valueAxis(function (v) { return A.pct(v, 0); }) },
        plugins: { legend: C.legend(), tooltip: C.tooltip({ callbacks: {
          title: function (it) { return A.fmtDate(it[0].label); },
          label: function (c) { return c.raw === null ? null : A.pct(c.raw, 2) + "  " + c.dataset.label; } } }) }
      }
    }, { reveal: o.reveal });
    var rows = M.MODELS.map(function (m) {
      var x = bt.models[m], el = A.el;
      return el("tr", { class: m === model ? "highlight" : null }, [
        el("th", { scope: "row", text: x.name }),
        el("td", { text: x.breaches + " / " + A.num(x.expected, 1) }),
        el("td", { text: A.pct(x.rate, 2) }),
        el("td", { text: A.num(x.kupiec_p, 3) }),
        el("td", { text: A.num(x.christoffersen_p, 3) }),
        el("td", null, [el("span", { class: "zone " + x.zone, text: x.zone[0].toUpperCase() + x.zone.slice(1) })]),
        el("td", { text: A.pct(bt.next[m], 2) })
      ]);
    });
    table(A, "var-table", ["Model", "Breaches / expected", "Breach rate", "Kupiec p-value", "Christoffersen p-value", "Basel zone", "VaR for tomorrow"], rows,
      "p-values below 0.05 reject the model: Kupiec tests the number of breaches, Christoffersen whether they come in clusters. Zones follow the Basel traffic light on a binomial test.");
  }

  // ---------------------------------------------------------- Black-Litterman
  var bl = { views: null };
  function blackLitterman(A, res, o) {
    var assets = res.data.assets, el = A.el, box = A.$("bl-views");
    if (!bl.views) bl.views = [];
    bl.views = bl.views.filter(function (v) { return assets.indexOf(v.asset) > -1 && (v.type !== "relative" || assets.indexOf(v.versus) > -1); });
    function rerun() { blackLitterman(A, window.PAApp ? window.PAApp.last() : res, { animate: true }); }
    var rerunSoon = A.debounce(rerun, 150);
    // views editor
    box.textContent = "";
    if (!bl.views.length) box.appendChild(el("p", { class: "block-note", text: "No views yet. Example: “" + assets[0] + " will return 8% a year, 50% confident”." }));
    bl.views.forEach(function (v, k) {
      var type = el("select", { "aria-label": "View type" }, [el("option", { value: "absolute", text: "will return" }), el("option", { value: "relative", text: "will beat" })]);
      type.value = v.type;
      var a1 = el("select", { "aria-label": "Asset" }, assets.map(function (a) { return el("option", { value: a, text: a }); })); a1.value = v.asset;
      var a2 = el("select", { "aria-label": "Compared with" }, assets.map(function (a) { return el("option", { value: a, text: a }); }));
      a2.value = v.versus || assets[assets.length > 1 ? 1 : 0]; a2.hidden = v.type !== "relative";
      var val = el("input", { type: "number", step: "0.5", value: String(Math.round(v.value * 1000) / 10), "aria-label": "Return, percent a year" });
      var conf = el("input", { type: "range", min: "5", max: "100", step: "5", value: String(Math.round(v.confidence * 100)), "aria-label": "Confidence" });
      var confLabel = el("span", { class: "conf", text: Math.round(v.confidence * 100) + "% sure" });
      var del = el("button", { type: "button", class: "remove", "aria-label": "Remove this view", text: "×" });
      function update() {
        v.type = type.value; v.asset = a1.value; v.versus = a2.value; a2.hidden = v.type !== "relative";
        v.value = (Number(val.value) || 0) / 100; v.confidence = Number(conf.value) / 100;
        confLabel.textContent = conf.value + "% sure";
      }
      [type, a1, a2, val].forEach(function (c) { c.addEventListener("change", function () { update(); rerun(); }); });
      conf.addEventListener("input", function () { update(); rerunSoon(); });
      del.addEventListener("click", function () { bl.views.splice(k, 1); rerun(); });
      box.appendChild(el("div", { class: "view-row" }, [a1, type, a2, val, el("span", { text: v.type === "relative" ? "% a year more" : "% a year" }), conf, confLabel, del]));
    });
    A.$("bl-add").hidden = bl.views.length >= 6 || !assets.length;

    var s = res.report._series, cov = res.opt.cov, rfA = s.rfA, n = assets.length;
    var wRef = A.$("bl-ref").value === "equal" ? assets.map(function () { return 1 / n; }) : s.target.slice();
    var delta = Math.max(0.5, Number(A.$("bl-delta").value) || 2.5);
    var vm = M.viewMatrices(bl.views.filter(function (v) { return v.type !== "relative" || v.versus !== v.asset; }), assets, rfA);
    var post = M.blPosterior(cov, wRef, vm.P, vm.Q, vm.confidence, delta, 0.05);
    var cap = Math.max(A.state.cap, Math.ceil(100 / n) / 100);
    var muTot = post.posterior.map(function (v) { return v + rfA; });
    var wBL = Math.max.apply(null, muTot) > rfA ? E.maxSharpe(muTot, post.cov, rfA, cap) : E.minVariance(post.cov, cap);
    C.draw("chart-bl", {
      type: "bar",
      data: { labels: assets, datasets: [
        { label: "Implied by the starting weights", data: post.implied.map(function (v) { return v + rfA; }), backgroundColor: A.css("--axis"), borderRadius: 3 },
        { label: "With your views", data: muTot, backgroundColor: A.css("--accent"), borderRadius: 3 }
      ] },
      options: { responsive: true, maintainAspectRatio: false,
        scales: { x: { grid: { display: false }, ticks: { color: A.css("--ink-2") } }, y: C.valueAxis(function (v) { return A.pct(v, 0); }) },
        plugins: { legend: C.legend(), tooltip: C.tooltip({ callbacks: { label: function (c) { return A.pct(c.raw, 1) + "  " + c.dataset.label; } } }) } }
    }, { animate: o.animate });
    var rows = assets.map(function (a, i) {
      return el("tr", null, [el("th", { scope: "row" }, [el("span", { class: "col-key", style: "background:" + A.seriesColor(i) }), a]),
        el("td", { text: A.pct(wRef[i], 1) }), el("td", { text: A.pct(post.implied[i] + rfA, 1) }), el("td", { text: A.pct(muTot[i], 1) }),
        el("td", { text: A.pct(wBL[i], 1) }), el("td", { class: signClass(Math.round((wBL[i] - wRef[i]) * 1000)), text: signed(A, wBL[i] - wRef[i]) })]);
    });
    var load = el("button", { type: "button", class: "ghost small", text: "Load these weights" });
    load.addEventListener("click", function () {
      var w = {}; assets.forEach(function (a, i) { w[a] = wBL[i]; });
      A.setWeights(w); A.markPreset(null); A.compute({ animate: true }); A.toast("Loaded the Black-Litterman weights");
    });
    rows.push(el("tr", null, [el("th", { scope: "row", text: "" }), el("td"), el("td"), el("td"), el("td", null, [load]), el("td")]));
    table(A, "bl-table", ["Asset", "Starting weight", "Implied return", "Return with views", "Black-Litterman weight", "Change"], rows,
      "Returns are expected total returns a year. Weights maximize the Sharpe ratio on the new returns and covariance, long only, within the max weight.");
  }
  function bindBL(A) {
    A.$("bl-add").addEventListener("click", function () {
      var res = window.PAApp.last(); if (!res) return;
      var a = res.data.assets;
      bl.views.push({ type: "absolute", asset: a[0], versus: a[1] || a[0], value: 0.08, confidence: 0.5 });
      blackLitterman(A, res, { animate: true });
    });
    ["bl-ref", "bl-delta"].forEach(function (id) {
      A.$(id).addEventListener("change", function () { var res = window.PAApp.last(); if (res) blackLitterman(A, res, { animate: true }); });
    });
  }

  // ----------------------------------------------------------------- backtest
  var BT_COLORS = { your_weights: "--ink", equal_weight: "--ink-3", min_variance: "--s3", max_sharpe: "--s2", risk_parity: "--s1" };
  function backtest(A, res, o) {
    var full = A.dataset.data, el = A.el;
    var ar = E.assetReturns(full), dates = full.dates.slice(1), end = res.range[1];
    ar = ar.map(function (x) { return x.slice(0, end); }); dates = dates.slice(0, end);
    var opts = { lookback: Number(A.$("bt-lookback").value), rebalance: A.$("bt-rebalance").value, estimator: A.state.estimator,
      costBps: Math.max(0, Number(A.$("bt-cost").value) || 0), rf: A.state.rf, maxWeight: Math.max(A.state.cap, Math.ceil(100 / full.assets.length) / 100),
      start: res.range[0] };
    var target = E.normalizeWeights(fullWeights(A), full.assets);
    var key = JSON.stringify([opts, dates.length, dates[0], weightKey(A), A.dataset.base]);
    if (!memo.bt || memo.bt.key !== key) {
      setNote(A, "bt-note", "Running the backtest…");
      setTimeout(function () {
        try { memo.bt = { key: key, value: M.walkForward(ar, dates, target, opts) }; }
        catch (err) { memo.bt = { key: key, value: { error: err.message } }; }
        backtest(A, res, o);
      }, 30);
      return;
    }
    var bt = memo.bt.value;
    if (bt.error) { setNote(A, "bt-note", bt.error); A.$("bt-table").textContent = ""; emptyChart("chart-bt"); emptyChart("chart-bt-weights"); return; }
    var ins = res.report.optimal.max_sharpe.sharpe, oos = bt.strategies.max_sharpe.sharpe;
    setNote(A, "bt-note", "From " + A.fmtDate(bt.start) + " to " + A.fmtDate(bt.end) + ". At every " + (opts.rebalance === "monthly" ? "month" : "quarter") +
      "-end each rule sees only the previous " + Math.round(opts.lookback / 252) + " year" + (opts.lookback > 252 ? "s" : "") + " of returns, sets its weights, then lives with them; trading costs " +
      opts.costBps + " bp of turnover. Max Sharpe looked like a Sharpe of " + A.num(ins) + " with hindsight on the Optimize tab; out of sample it delivered " + A.num(oos) + "." +
      (opts.start < opts.lookback ? " The test starts after the first " + Math.round(opts.lookback / 252) + " year(s) of data." : ""));
    var datasets = M.STRATEGIES.map(function (k) {
      var st = bt.strategies[k];
      return C.lineDataset(st.name, E.wealth(st.returns), A.css(BT_COLORS[k]), { borderWidth: k === "your_weights" ? 2.5 : 1.6, borderDash: k === "equal_weight" ? [5, 4] : undefined });
    });
    C.draw("chart-bt", {
      type: "line",
      data: { labels: [dates[bt.observations ? dates.length - bt.observations - 1 : 0]].concat(bt.dates), datasets: datasets },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        scales: { x: C.dateAxis(), y: C.valueAxis(function (v) { return A.num(v, 2); }) },
        plugins: { legend: C.legend(), tooltip: C.tooltip({ itemSort: function (a, b) { return b.raw - a.raw; }, callbacks: {
          title: function (it) { return A.fmtDate(it[0].label); }, label: function (c) { return A.num(c.raw, 3) + "  " + c.dataset.label; } } }) } }
    }, { reveal: o.reveal });
    var best = M.STRATEGIES.reduce(function (b, k) { return bt.strategies[k].sharpe > bt.strategies[b].sharpe ? k : b; }, "your_weights");
    var rows = M.STRATEGIES.map(function (k) {
      var st = bt.strategies[k];
      return el("tr", { class: k === "your_weights" ? "highlight" : null }, [
        el("th", { scope: "row" }, [el("span", { class: "col-key", style: "background:" + A.css(BT_COLORS[k]) }), st.name + (k === best ? " (best Sharpe)" : "")]),
        el("td", { text: A.pct(st.cagr, 1) }), el("td", { text: A.pct(st.volatility, 1) }), el("td", { text: A.num(st.sharpe) }),
        el("td", { text: A.pct(st.max_drawdown, 1) }), el("td", { text: A.pct(st.turnover, 0) })]);
    });
    table(A, "bt-table", ["Rule", "CAGR", "Volatility", "Sharpe ratio", "Max drawdown", "Turnover a year"], rows,
      "Turnover a year: total weight traded per year (100% = the whole portfolio once). Covariance: " +
      (opts.estimator === "ledoit_wolf" ? "Ledoit-Wolf shrinkage" : "sample") + ", as chosen on the Optimize tab.");
    // weights over time
    var sel = A.$("bt-strategy");
    if (!sel.options.length) {
      M.STRATEGIES.forEach(function (k) { sel.appendChild(el("option", { value: k, text: M.STRATEGY_NAMES[k] })); });
      sel.value = "min_variance";
      sel.addEventListener("change", function () { var r2 = window.PAApp.last(); if (r2) backtest(A, r2, { animate: true }); });
    }
    var hist = bt.strategies[sel.value].weights;
    C.draw("chart-bt-weights", {
      type: "line",
      data: { labels: hist.map(function (h) { return h[0]; }), datasets: full.assets.map(function (a, j) {
        return { label: a, data: hist.map(function (h) { return h[1][j]; }), borderColor: A.seriesColor(j), backgroundColor: C.rgba(A.seriesColor(j), 0.55),
          fill: j === 0 ? "origin" : "-1", stepped: true, pointRadius: 0, borderWidth: 1 };
      }) },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        scales: { x: monthAxis(A), y: C.valueAxis(function (v) { return A.pct(v, 0); }, { stacked: true, min: 0, max: 1 }) },
        plugins: { legend: C.legend(), tooltip: C.tooltip({ callbacks: { title: function (it) { return "Set on " + A.fmtDate(it[0].label); },
          label: function (c) { return A.pct(c.raw, 1) + "  " + c.dataset.label; } } }) } }
    }, { animate: o.animate });
  }

  // ------------------------------------------------------------------ stress
  function stress(A, res, o) {
    var el = A.el, assets = res.data.assets, bench = res.benchmarkName && res.benchmarkPrices ? res.benchmarkName : null;
    var series = {};
    if (A.dataset.series) {
      assets.forEach(function (a) { series[a] = A.dataset.series[a]; });
      if (bench && A.dataset.series[bench]) series[bench] = A.dataset.series[bench];
    } else {
      var d = A.dataset.data;
      d.assets.forEach(function (a, j) { series[a] = { dates: d.dates, values: d.prices.map(function (row) { return row[j]; }) }; });
    }
    var w = {}; assets.forEach(function (a) { w[a] = res.report.weights[a]; });
    var rows = M.stressTable(series, w), benchRows = bench ? M.stressTable(series, (function () { var b = {}; b[bench] = 1; return b; })()) : null;
    var covered = rows.filter(function (r) { return r.portfolio !== null; });
    setNote(A, "stress-note", covered.length ?
      "The portfolio is bought at the close of the first day and held without rebalancing to the last day, with prices in " + (A.dataset.base || "local currencies") +
      ". Dates run from the S&P 500's peak to its trough. Assets that did not exist yet are left out and the others scaled up to 100% (marked *)." :
      "None of these assets has prices in any of the scenarios. Add assets with a longer history (for example SPY, TLT or GLD).");
    var labels = rows.map(function (r) { return r.name; });
    var ds = [{ label: "Portfolio", data: rows.map(function (r) { return r.portfolio; }), backgroundColor: A.css("--ink"), borderRadius: 2, barPercentage: 0.8, categoryPercentage: 0.75 }];
    if (benchRows) ds.push({ label: bench, data: benchRows.map(function (r) { return r.portfolio; }), backgroundColor: A.css("--axis"), borderRadius: 2, barPercentage: 0.8, categoryPercentage: 0.75 });
    C.draw("chart-stress", {
      type: "bar", data: { labels: labels, datasets: ds },
      options: { indexAxis: "y", responsive: true, maintainAspectRatio: false,
        scales: { y: { grid: { display: false }, ticks: { color: A.css("--ink-2"), font: { size: 11 } } }, x: C.valueAxis(function (v) { return A.pct(v, 0); }) },
        plugins: { legend: C.legend(ds.length > 1), tooltip: C.tooltip({ callbacks: { label: function (c) { return c.raw === null ? "no prices" : signed(A, c.raw) + "  " + c.dataset.label; } } }) } }
    }, { animate: o.animate });
    var worst = Math.min.apply(null, rows.map(function (r) { return r.portfolio === null ? 0 : r.portfolio; }).concat(benchRows ? benchRows.map(function (r) { return r.portfolio || 0; }) : [])) || -1;
    function barCell(v, partial) {
      if (v === null) return el("td", { class: "muted", text: "n/a", title: "No prices on these dates" });
      var width = Math.min(90, Math.round(Math.abs(v) / Math.abs(worst) * 90));
      return el("td", null, [el("div", { class: "bar-cell" }, [el("span", { class: signClass(v), text: signed(A, v) + (partial ? "*" : "") }),
        el("i", { class: v >= 0 ? "pos" : null, style: "width:" + Math.max(2, width) + "px" })])]);
    }
    var trs = rows.map(function (r, i) {
      var cells = [el("td", null, [r.name + " ", el("small", { text: A.fmtDate(r.start) + " to " + A.fmtDate(r.end) + ". " + r.about })]),
        barCell(r.portfolio, r.portfolio !== null && r.coverage < 0.999)];
      if (benchRows) cells.push(barCell(benchRows[i].portfolio));
      assets.forEach(function (a) { var v = r.assets[a]; cells.push(el("td", { class: v === null ? "muted" : signClass(v), text: v === null ? "n/a" : signed(A, v) })); });
      return el("tr", null, cells);
    });
    table(A, "stress-table", ["Scenario", "Portfolio"].concat(benchRows ? [bench] : []).concat(assets), trs);
  }

  // ----------------------------------------------------------------- factors
  var FACTOR_TEXT = {
    "Mkt-RF": "Stock market minus cash", SMB: "Small minus big companies", HML: "Value minus growth (book-to-market)",
    RMW: "Profitable minus unprofitable companies", CMA: "Conservative minus aggressive investment", MOM: "Past winners minus past losers"
  };
  function factors(A, res, o) {
    var el = A.el, region = A.$("factor-region").value;
    if (A.state.mode !== "live") {
      setNote(A, "factor-note", "Factor regressions need the live data: the factor returns are in US dollars and dated like the market data.");
      A.$("factor-table").textContent = ""; emptyChart("chart-factors"); return;
    }
    var r0 = res.data.dates[0], r1 = res.data.dates[res.data.dates.length - 1];
    var usd = A.dataset.base === "USD" ? Promise.resolve({ returns: res.report._series.returns, dates: res.report._series.dates }) :
      L.buildDataset(A.state.symbols, { base: "USD" }).then(function (ds) {
        var d = ds.data, i0 = d.dates.findIndex(function (x) { return x >= r0; }), i1 = d.dates.length - 1;
        while (i1 > 0 && d.dates[i1] > r1) i1--;
        var sl = { assets: d.assets, dates: d.dates.slice(i0, i1 + 1), prices: d.prices.slice(i0, i1 + 1) };
        var sim = E.simulate(sl, E.normalizeWeights(fullWeights(A), d.assets), A.state.rebalance);
        return { returns: sim.returns, dates: sim.dates };
      });
    setNote(A, "factor-note", "Loading the factor data…");
    Promise.all([L.factors(region), usd]).then(function (pair) {
      var payload = pair[0], port = pair[1], reg;
      try { reg = M.regressPortfolio(port.returns, port.dates, payload); }
      catch (err) { setNote(A, "factor-note", err.message + " The factor files are published with a delay of about a month."); A.$("factor-table").textContent = ""; emptyChart("chart-factors"); return; }
      setNote(A, "factor-note", "Daily regression of the portfolio's return over cash, in US dollars, on the " + payload.name + " factors from " +
        A.fmtDate(reg.start) + " to " + A.fmtDate(reg.end) + " (" + reg.observations.toLocaleString("en-US") + " days; the factor files end about a month ago). The factors explain " +
        A.pct(reg.r2, 0) + " of the daily ups and downs. Alpha is " + signed(A, reg.alpha) + " a year (t = " + A.num(reg.alpha_t, 1) + "): with |t| below 2 it is not distinguishable from zero.");
      var names = M.FACTORS, betas = names.map(function (k) { return reg.betas[k]; });
      var ci = names.map(function (k) { var se = Math.abs(reg.betas[k] / reg.t_stats[k]); return [reg.betas[k] - 1.96 * se, reg.betas[k] + 1.96 * se]; });
      C.draw("chart-factors", {
        type: "bar",
        data: { labels: names, datasets: [
          { type: "line", label: "Exposure (beta)", data: betas, showLine: false, pointRadius: 5, pointHoverRadius: 6, pointStyle: "rectRot",
            pointBackgroundColor: A.css("--ink"), borderColor: A.css("--ink"), backgroundColor: A.css("--ink"), order: 0 },
          { label: "95% confidence interval", data: ci, backgroundColor: C.rgba(A.css("--accent"), 0.25), borderColor: A.css("--accent"), borderWidth: 1, borderSkipped: false, barPercentage: 0.5, order: 1 }
        ] },
        options: { indexAxis: "y", responsive: true, maintainAspectRatio: false,
          scales: { y: { grid: { display: false }, ticks: { color: A.css("--ink-2") } }, x: C.valueAxis(function (v) { return A.num(v, 1); }) },
          plugins: { legend: C.legend(), tooltip: C.tooltip({ callbacks: { label: function (c) {
            return Array.isArray(c.raw) ? "95% interval " + A.num(c.raw[0], 2) + " to " + A.num(c.raw[1], 2) : "Beta " + A.num(c.raw, 2); } } }) } }
      }, { animate: o.animate });
      var rows = names.map(function (k) {
        var t = reg.t_stats[k];
        return el("tr", null, [el("th", { scope: "row", text: k }), el("td", { class: "muted left", text: FACTOR_TEXT[k] }), el("td", { text: A.num(reg.betas[k], 2) }),
          el("td", { class: Math.abs(t) >= 2 ? null : "muted", text: A.num(t, 1) }), el("td", { class: signClass(Math.round(reg.contribution[k] * 1000)), text: signed(A, reg.contribution[k]) })]);
      });
      rows.push(el("tr", { class: "highlight" }, [el("th", { scope: "row", text: "Alpha" }), el("td", { class: "muted left", text: "What the factors do not explain" }),
        el("td", { text: signed(A, reg.alpha) }), el("td", { text: A.num(reg.alpha_t, 1) }), el("td", { text: "" })]));
      table(A, "factor-table", ["Factor", "Meaning", "Beta", "t-stat", "Return from it, a year"], rows,
        "t-stats use Newey-West standard errors (" + reg.lags + " lags). Return from a factor = beta × its average return. Adjusted R² " + A.num(reg.adj_r2, 2) +
        ", residual volatility " + A.pct(reg.residual_vol, 1) + ". Source: " + payload.source + ".");
    }).catch(function () {
      setNote(A, "factor-note", "Factor data is not available yet: the data workflow downloads it once a day.");
      A.$("factor-table").textContent = ""; emptyChart("chart-factors");
    });
  }

  // ----------------------------------------------------------------- holdings
  var HOLD_KEY = "pa-holdings";
  function readHoldings(A) { try { return JSON.parse(A.storage(HOLD_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function holdings(A, res) {
    var el = A.el, t = A.$("holdings-table"), ds = A.dataset;
    if (A.state.mode !== "live" || !ds.local) {
      t.textContent = ""; t.appendChild(el("caption", { text: "Positions work with the live data." })); return;
    }
    var pos = readHoldings(A), base = ds.base, assets = A.state.symbols;
    function fx(cur, date) {
      if (!base || cur === base) return 1;
      try { var v = E.convertToBase({ dates: [date], values: [1] }, cur, base, ds.usdPer).values; return v.length ? v[0] : null; }
      catch (e) { return null; }
    }
    function save() { A.storage(HOLD_KEY, JSON.stringify(pos)); }
    var total = 0, totalPnl = 0, totalFx = 0, rows = [], values = {};
    assets.forEach(function (sym, j) {
      var h = ds.local[sym], last = h.dates.length - 1, price = h.close[last], cur = L.currencyOf(sym), today = h.dates[last];
      var p = pos[sym] || {}, qty = Number(p.qty) || 0, cost = Number(p.cost) || 0;
      var fxNow = fx(cur, today), fxBuy = p.date ? fx(cur, p.date) : fxNow;
      if (fxBuy === null) fxBuy = fxNow;
      var value = qty * price * (fxNow || 1), pnlLocal = qty * (price - cost), pnlBase = qty * price * (fxNow || 1) - qty * cost * (fxBuy || 1);
      var fxPart = qty * cost * ((fxNow || 1) - (fxBuy || 1));
      values[sym] = value; total += value;
      if (qty && cost) { totalPnl += pnlBase; totalFx += fxPart; }
      function input(field, type, ph) {
        var i = el("input", { type: type, value: p[field] !== undefined ? String(p[field]) : "", placeholder: ph, "aria-label": field + " " + sym, step: "any", min: type === "number" ? "0" : null });
        i.addEventListener("change", function () { pos[sym] = pos[sym] || {}; pos[sym][field] = i.value === "" ? undefined : (type === "number" ? Number(i.value) : i.value); save(); holdings(A, res); });
        return i;
      }
      rows.push({ sym: sym, cells: [
        el("th", { scope: "row" }, [el("span", { class: "col-key", style: "background:" + A.seriesColor(j) }), sym]),
        el("td", null, [input("qty", "number", "0")]), el("td", null, [input("cost", "number", A.money(price))]), el("td", null, [input("date", "date", "")]),
        el("td", { text: A.money(price) + " " + cur }),
        el("td", { text: base ? A.money(value) : A.money(qty * price) + " " + cur }),
        el("td", { "data-weight": sym }),
        el("td", { class: qty && cost ? signClass(pnlLocal) : "muted", text: qty && cost ? (pnlLocal >= 0 ? "+" : A.MINUS) + A.money(Math.abs(pnlLocal)) + " (" + signed(A, price / cost - 1) + ")" : "" }),
        el("td", { class: qty && cost && base ? signClass(pnlBase) : "muted", text: qty && cost && base ? (pnlBase >= 0 ? "+" : A.MINUS) + A.money(Math.abs(pnlBase)) : "" }),
        el("td", { class: "muted", text: qty && cost && base && cur !== base ? (fxPart >= 0 ? "+" : A.MINUS) + A.money(Math.abs(fxPart)) : "" })
      ] });
    });
    t.textContent = "";
    var cur = base || "local";
    t.appendChild(el("thead", null, [el("tr", null, ["Asset", "Units", "Cost per unit", "Bought on", "Price now", "Value, " + cur, "Weight",
      "Profit or loss, local", "Profit or loss, " + cur, "of which exchange rate"].map(function (h) { return el("th", { scope: "col", text: h }); }))]));
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr", null, r.cells);
      var wc = tr.querySelector("[data-weight]"); wc.textContent = total > 0 && base ? A.pct(values[r.sym] / total, 1) : "";
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    if (base) {
      t.appendChild(el("tfoot", null, [el("tr", null, [el("th", { scope: "row", text: "Total" }), el("td"), el("td"), el("td"), el("td"),
        el("td", { text: A.money(total) }), el("td", { text: total > 0 ? "100%" : "" }), el("td"),
        el("td", { class: signClass(totalPnl), text: totalPnl ? (totalPnl >= 0 ? "+" : A.MINUS) + A.money(Math.abs(totalPnl)) : "" }),
        el("td", { class: "muted", text: totalFx ? (totalFx >= 0 ? "+" : A.MINUS) + A.money(Math.abs(totalFx)) : "" })])]));
    }
    A.$("holdings-apply").disabled = !(total > 0 && base);
    A.$("holdings-apply").title = base ? "" : "Pick a currency in Settings to add up positions in different currencies";
    A.$("holdings-apply").onclick = function () {
      var w = {}; assets.forEach(function (s) { w[s] = values[s] / total; });
      A.setWeights(w); A.markPreset(null); A.compute({ animate: true }); A.toast("Weights set from your positions' market values");
    };
    A.$("holdings-clear").onclick = function () { pos = {}; save(); holdings(A, res); };
  }

  window.PASections = {
    riskModels: riskModels, blackLitterman: blackLitterman, backtest: backtest, stress: stress, factors: factors, holdings: holdings,
    bind: function (A) {
      bindBL(A);
      A.$("var-model").addEventListener("change", function () { var r = window.PAApp.last(); if (r) riskModels(A, r, { animate: false }); });
      ["bt-lookback", "bt-rebalance", "bt-cost"].forEach(function (id) {
        A.$(id).addEventListener("change", function () { var r = window.PAApp.last(); if (r) backtest(A, r, { reveal: true }); });
      });
      A.$("factor-region").addEventListener("change", function () { var r = window.PAApp.last(); if (r) factors(A, r, { animate: true }); });
    }
  };
})();

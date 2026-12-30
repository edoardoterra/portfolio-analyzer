/*
 * The tabs under the first screen. render(tab, res, how) draws one tab from the
 * current analysis `res`; how is "reveal", "morph" or "none" (see kit.js).
 * Heavy results are kept until one of their inputs changes.
 */
(function () {
  "use strict";
  const E = window.PAEngine, M = window.PAModels, L = window.PALive, F = window.PAF, Kit = window.PAKit, I = window.PAI18n, Guide = window.PAGuide;
  const { $, el, pct, num, signed, money, date } = F, T = I.T;
  let A, C;
  const memo = {};
  function cached(name, key, fn) { if (!memo[name] || memo[name].key !== key) memo[name] = { key, value: fn() }; return memo[name].value; }
  const tone = (v, d = 1) => { const r = Math.round(v * 10 ** (d + 2)); return r > 0 ? "pos" : r < 0 ? "neg" : ""; };
  const key = (c) => el("i", { class: "key", style: `--c:var(${c})` });
  const td = (text, cls) => el("td", { text, class: cls || null });
  const note = (id, text) => { $(id).textContent = text; };
  const b = (text) => el("b", { text });
  /* The sentence above each chart: what it says, in plain words and with the numbers on screen.
     say(id, text, nodes, action) writes it; a link next to it opens the explanation of the chart. */
  function say(id, text, nodes, action) {
    const p = $(id); if (!p.firstChild) { const span = el("span"), act = el("button", { type: "button", class: "textlink", hidden: true }), g = p.dataset.guide ? el("button", { type: "button", class: "textlink guide-open", "aria-expanded": "false" }, [F.icon("guide"), el("span")]) : ""; if (g) g.addEventListener("click", () => Guide.start(p.dataset.guide, g)); p.append(span, " ", act, " ", g); }
    const [span, act] = [p.children[0], p.children[1]], g = p.querySelector(".guide-open"); span.textContent = ""; if (text) span.append(...I.rich(text, nodes || {}));
    p.hidden = !text; act.hidden = !action; if (action) { act.textContent = action[0]; act.onclick = action[1]; } if (g) g.lastChild.textContent = T("How to read it");
  }
  function table(id, head, rows, caption) {
    const t = $(id); t.textContent = "";
    t.append(el("thead", null, [el("tr", null, head.map((h) => el("th", { scope: "col", class: h instanceof Node && h.className === "left" ? "left" : null }, [].concat(h))))]), el("tbody", null, rows));
    if (caption) t.append(el("caption", { text: caption })); return t;
  }
  const weightKey = () => A.state.symbols.map((s) => s + A.state.weights[s]).join() + A.state.rebalance + A.dataset.base + A.dataset.data.dates.length + A.dataset.data.dates[A.dataset.data.dates.length - 1];
  const mixText = (w, assets) => assets.map((a, i) => [w[i], a]).filter((x) => x[0] > 0.005).sort((x, y) => y[0] - x[0]).map((x) => pct(x[0], 0) + " " + x[1]).join(", ");
  const level = () => Math.round(A.state.level * 100);

  // -------------------------------------------------------------- overview
  function overview(res) {
    // pinned mix
    const c = res.compare; $("compare-block").hidden = !c;
    if (c) {
      note("compare-note", T("Pinned: {mix}.", { mix: mixText(c.weights, c.assets) }));
      const p = res.report.summary.Portfolio, rows = [[T("Return a year"), "cagr", 1, 2], [T("Volatility"), "volatility", -1, 2], [T("Sharpe ratio"), "sharpe", 1, 0], [T("Worst fall"), "max_drawdown", 1, 2], ["VaR " + level() + "%", "var_historical", -1, 2]];
      table("compare-table", [el("span", { class: "visually-hidden", text: T("Metric") }), T("Current"), T("Pinned"), T("Difference")], rows.map(([name, k, good, isPct]) => { const a = p[k], b = c.summary[k], d = a - b; return el("tr", null, [el("th", { scope: "row", text: name }), td(isPct ? pct(a) : num(a)), td(isPct ? pct(b) : num(b)), td(isPct ? signed(d, 2) : F.signedNum(d), Math.abs(d) < 5e-5 ? "muted" : d * good > 0 ? "pos" : "neg")]); }));
    }
    monthly(res); falls(res);
  }
  /* The first time a table of colours is seen, its cells arrive one diagonal after the other. */
  function wave(id) {
    if (F.reducedMotion || !window.IntersectionObserver) return;
    const seen = new IntersectionObserver((list) => {
      if (!list.some((e) => e.isIntersecting)) return; seen.disconnect();
      [...$(id).querySelectorAll("tbody tr")].forEach((tr, i) => [...tr.children].forEach((td, j) => { const c = td.querySelector("button"); if (c && j) c.animate([{ opacity: 0, transform: "scale(.7)" }, { opacity: 1, transform: "none" }], { duration: 360, delay: Math.min(900, (i + j) * 18), fill: "backwards", easing: "cubic-bezier(.2,.8,.2,1)" }); }));
    }, { threshold: 0.15 });
    seen.observe($(id));
  }
  function heat(v, scale) { const t = Math.max(-1, Math.min(1, v / scale)), root = document.documentElement, mid = F.cssVar(root, "--div-mid"), bg = F.mix(mid, F.cssVar(root, t < 0 ? "--div-neg" : "--div-pos"), Math.abs(t)); return `--c:${bg};--t:${F.inkOn(bg)}`; }
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  function monthly(res) {
    const mo = res.report.monthly, years = Object.keys(mo), vals = []; for (const y of years) for (let m = 1; m <= 12; m++) if (mo[y][m] !== null) vals.push(Math.abs(mo[y][m]));
    const scale = Math.max(0.01, E.quantile(vals, 0.95)), ys = Math.max(0.01, ...years.map((y) => Math.abs(mo[y].Year))), t = $("monthly-table"); t.textContent = "";
    t.append(el("thead", null, [el("tr", null, [el("th", { scope: "col" }, [el("span", { class: "visually-hidden", text: T("Year") })]), ...I.months().map((m) => el("th", { scope: "col", text: m.replace(".", "") })), el("th", { scope: "col", text: T("Year") })])]));
    const cell = (v, sc, title, from, to, cls) => (v === null ? el("td") : el("td", { class: cls }, [el("button", { type: "button", style: heat(v, sc), title: title + ": " + pct(v, 2), text: num(v * 100, 1), onclick: () => A.showDates(from, to) })]));
    t.append(el("tbody", null, years.slice().reverse().map((y) => el("tr", null, [el("th", { scope: "row", text: y }), ...I.months().map((name, k) => cell(mo[y][k + 1], scale, name + " " + y, lastDay(+y, k), lastDay(+y, k + 1))), cell(mo[y].Year, ys, y, y - 1 + "-12-31", y + "-12-31", "total")]))));
    const all = []; for (const y of years) for (let m = 1; m <= 12; m++) if (mo[y][m] !== null) all.push([mo[y][m], I.months()[m - 1] + " " + y]); const up = all.filter((x) => x[0] > 0).length; all.sort((x, y) => x[0] - y[0]);
    if (all.length > 1) say("monthly-say", "{up} months out of {n} ended with a gain. The best was {best}, {a}; the worst {worst}, {b}.", { up: b(up), n: all.length, best: all[all.length - 1][1], a: b(signed(all[all.length - 1][0])), worst: all[0][1], b: b(signed(all[0][0])) }); else say("monthly-say", "");
  }
  function falls(res) {
    const list = res.report.worst_falls, days = (a, b) => F.span(F.daysBetween(a, b));
    table("falls-table", [T("Fall"), T("Peak"), T("Lowest point"), T("Time to recover")], list.map((f) => el("tr", { tabindex: 0, onclick: () => A.showDates(f.peak, f.recovery || "9999-12-31"), onkeydown: (e) => { if (e.key === "Enter") A.showDates(f.peak, f.recovery || "9999-12-31"); } },
      [el("td", { class: "neg", text: pct(f.depth, 1) }), td(date(f.peak)), td(date(f.trough)), td(f.recovery ? days(f.trough, f.recovery) : T("not yet"), f.recovery ? "" : "muted")])));
    const f = list[0]; if (!f || f.depth > -0.0005) { say("falls-say", ""); return; }
    say("falls-say", f.recovery ? "Buying at the worst moment, on {date}, meant waiting {time} to be back even." : "Those who bought at the worst moment, on {date}, are still {fall} below what they paid.", { date: date(f.peak), time: f.recovery ? b(days(f.peak, f.recovery)) : "", fall: f.recovery ? "" : b(pct(1 - now(res) / valueAt(res, f.peak), 1)) });
  }

  const curve = (res) => cached("curve", res.report.period.start + res.report.period.end + weightKey(), () => E.wealth(res.report._series.returns));
  const valueAt = (res, day) => curve(res)[Math.max(0, res.data.dates.indexOf(day))], now = (res) => curve(res)[curve(res).length - 1];

  // ------------------------------------------------------------------ risk
  function risk(res, how) { contributions(res, how); distribution(res, how); varModels(res, how); rolling(res, how); correlations(res); }
  function contributions(res, how) {
    const r = res.report, a = r.assets, many = a.length > 1, k = a.reduce((q, x) => (r.risk.percent[x] - r.weights[x] > r.risk.percent[q] - r.weights[q] ? x : q), a[0]);
    if (many) say("risk-say", r.risk.percent[k] - r.weights[k] > 0.02 ? "{asset} holds {w} of the money but causes {r} of the risk." : "The risk is spread like the money: no asset weighs on the portfolio more than its share.", { asset: b(k), w: b(pct(r.weights[k], 0)), r: b(pct(r.risk.percent[k], 0)) }); else say("risk-say", "All the risk comes from one asset. Add a second one to see how they balance.");
    note("dr-note", T("Weight and share of the portfolio's volatility ({vol}). A bar longer than its weight is an asset that drives the risk. Drag the handles to change the weights.", { vol: pct(r.risk.volatility, 1) }));
    C["chart-risk"].update({ label: T("Weight and share of risk of each asset"), rows: a.map((s) => ({ key: s, label: s })), rowHeight: 46, x: { format: F.pctTick },
      marks: [{ id: "risk", type: "bar", name: T("Share of risk"), color: "--ink", colors: (i) => A.assetColor(i), values: a.map((s) => r.risk.percent[s]) }, { id: "w", type: "bar", name: T("Weight"), color: "--ink-3", colors: (i) => A.assetColor(i), alpha: 0.4, values: a.map((s) => r.weights[s]) }],
      drag: many ? { mark: "w", onDrag: (i, v) => A.slide(a[i], Math.round(v * 1000) / 10), onDrop: () => A.release() } : null,
      tip: (i) => ({ title: a[i], rows: [{ name: T("of the risk"), value: pct(r.risk.percent[a[i]], 1) }, { name: T("of the money"), value: pct(r.weights[a[i]], 1) }], note: many ? T("Drag the handle to change its weight.") : null }),
      table: () => ({ head: [T("Asset"), T("Weight"), T("Share of risk")], rows: a.map((s) => [s, pct(r.weights[s], 1), pct(r.risk.percent[s], 1)]) }) }, how);
  }
  let cutoff = null;
  function distribution(res, how) {
    const r = res.report, x = r._series.returns, sm = r.summary.Portfolio, n = x.length, bins = Math.min(64, Math.max(17, Math.round(Math.sqrt(n) * 1.2))), h = E.histogram(x, bins), mu = E.mean(x), sd = E.std(x);
    const edges = h.counts.map((_, i) => h.lo + i * h.width).concat(h.lo + bins * h.width), at = cutoff === null ? -sm.var_historical : cutoff, curve = { x: [], y: [] };
    for (let k = 0; k <= 160; k++) { const v = edges[0] + (edges[bins] - edges[0]) * k / 160; curve.x.push(v); curve.y.push(n * h.width * E.normPdf((v - mu) / sd) / sd); }
    const worse = x.filter((v) => v < at).length, avg = worse ? E.mean(x.filter((v) => v < at)) : null;
    const typical = cached("typical", res.report.period.start + res.report.period.end + weightKey(), () => E.quantile(x.map(Math.abs), 0.5)), amount = A.state.amount;
    say("dist-say", "One day in two moves the portfolio by less than {x}. One day in {n} costs more than {v}: {loss} on {amount}.", { x: b(pct(typical, 1)), n: worse ? F.count(n / worse) : "–", v: b(pct(Math.abs(at), 1)), loss: b(A.cash(Math.abs(at) * amount)), amount: A.cash(amount) });
    note("dist-note", T("{n} days out of {total} ({share}) were worse than {cut}: on average they returned {avg}. Drag the line to ask about another loss.", { n: F.count(worse), total: F.count(n), share: pct(worse / n, 1), cut: pct(at, 1), avg: avg === null ? "–" : pct(avg, 1) }));
    C["chart-dist"].update({ label: T("How often each daily return happened"), top: 6, x: { domain: [edges[0], edges[bins]], format: F.pctTick }, y: { zero: true, format: (v) => F.count(v) },
      marks: [{ id: "days", type: "bars", name: T("Days"), color: "--ink-3", edges, values: h.counts, colors: (i) => (h.centers[i] < at ? "--down" : "--ink-3") }, { id: "normal", type: "line", name: T("If returns were normal"), color: "--ink-2", dash: [6, 4], width: 1.6, x: curve.x, y: curve.y }],
      vlines: [{ value: at, grip: true, label: cutoff === null ? "VaR " + pct(level() / 100, 0) + ": " + pct(at, 1) : pct(at, 1), onDrag: (v) => { cutoff = v; distribution(A.last, "none"); } }],
      probe: (v, _, g, px) => { const i = Math.max(0, Math.min(bins - 1, Math.floor((v - h.lo) / h.width))); return { x: px, tip: { title: T("From {a} to {b}", { a: pct(edges[i], 1), b: pct(edges[i + 1], 1) }), rows: [{ color: h.centers[i] < at ? "--down" : "--ink-3", swatch: "box", value: F.count(h.counts[i]), name: T("days") }, { color: "--ink-2", swatch: "dash", value: num(n * h.width * E.normPdf((h.centers[i] - mu) / sd) / sd, 1), name: T("if returns were normal") }] }, at: [px, 60] }; },
      onReset: () => { cutoff = null; distribution(A.last, "morph"); },
      table: () => ({ head: [T("From"), T("to"), T("Days")], rows: h.counts.map((c, i) => [pct(edges[i], 2), pct(edges[i + 1], 2), F.count(c)]) }) }, how);
  }
  function varModels(res, how) {
    const f = res.full, r = f.returns.slice(0, res.range[1]), dates = f.dates.slice(0, res.range[1]), chart = C["chart-var"]; let bt;
    try { bt = cached("var", [weightKey(), r.length, res.range[0], A.state.level].join("|"), () => M.varBacktest(r, A.state.level, res.range[0], 250, 500, 250, f.P)); }
    catch (err) { say("var-say", ""); note("var-note", T("This test needs two years of prices before the period starts, and 100 days inside it. Choose a longer period.")); $("var-table").textContent = ""; chart.clear(T("Not enough days")); return; }
    const model = $("var-model").value, k = bt.first_index, g = bt.garch, ds = dates.slice(k), ret = r.slice(k), line = bt.forecasts[model].slice(k).map((v) => -v), hits = []; ret.forEach((v, i) => { if (v < line[i]) hits.push({ x: i, y: v }); });
    const x = bt.models[model], fits = !(x.kupiec_p < 0.05);
    say("var-say", fits ? "This model gets the number of bad days right: {n} days beyond its limit, {exp} expected." : x.breaches > x.expected ? "This model underestimates the risk: {n} days beyond its limit, {exp} expected." : "This model is too cautious: {n} days beyond its limit, {exp} expected.", { n: b(x.breaches), exp: b(num(x.expected, 0)) });
    note("var-note", T("Every evening each model forecasts the next day's {lv}% VaR from the data so far. {model} was broken on {n} days out of {total}; {exp} were expected.", { lv: level(), model: T(x.name), n: x.breaches, total: F.count(bt.days), exp: num(x.expected, 0) }) + (g && model === "garch" ? " " + T("Today's estimate: alpha {a}, beta {b}, long-run volatility {v}.", { a: num(g.alpha, 2), b: num(g.beta, 2), v: pct(g.long_run_vol, 1) }) : ""));
    chart.update(Object.assign({ label: T("Daily returns, forecast VaR and the days that broke it"), dates: ds, y: { zero: true, format: F.pctTick, tip: (v) => pct(v, 2) },
      marks: [{ id: "ret", type: "columns", name: T("Daily return"), color: "--axis", y: ret }, { id: "var", type: "line", name: T("{model} VaR", { model: T(x.name) }), color: "--ink", width: 1.75, y: line }, { id: "hit", type: "dots", name: T("Broken"), color: "--down", r: 3.5, data: hits }] }, A.nav(ds)), how);
    table("var-table", [T("Model"), T("Days broken / expected"), T("Share"), T("Right number? (Kupiec p)"), T("Spread out? (Christoffersen p)"), T("Basel zone"), T("VaR for tomorrow")], M.MODELS.map((m) => {
      const q = bt.models[m]; return el("tr", { class: m === model ? "highlight" : null, onclick: () => { $("var-model").value = m; varModels(A.last, "morph"); } }, [el("th", { scope: "row", text: T(q.name) }), td(q.breaches + " / " + num(q.expected, 1)), td(pct(q.rate, 2)), td(num(q.kupiec_p, 3), q.kupiec_p < 0.05 ? "neg" : ""), td(num(q.christoffersen_p, 3), q.christoffersen_p < 0.05 ? "neg" : ""), el("td", null, [el("span", { class: "zone " + q.zone, text: T({ green: "Green", yellow: "Yellow", red: "Red" }[q.zone]) })]), td(pct(bt.next[m], 2))]);
    }), T("A p-value below 0.05 rejects the model. Click a row to draw it."));
  }
  /* Rolling charts use the days before the period too, so the line starts on its first day. */
  function rolling(res, how) {
    const st = A.state, f = res.full, k = st.window, chart = C["chart-rolling"], bench = res.benchmarkName, full = A.dataset.data, assets = full.assets;
    if (st.roll === "beta" && !bench) st.roll = "vol";
    if (!st.pair || st.pair.some((a) => !assets.includes(a))) st.pair = assets.length > 1 ? [assets[0], assets[1]] : null;
    if (st.roll === "corr" && !st.pair) st.roll = "vol";
    $("roll-beta").disabled = !bench; $("roll-corr").disabled = !st.pair; for (const b of $("rolling-view").children) b.setAttribute("aria-pressed", String(b.dataset.roll === st.roll));
    const br = bench ? cached("bench", bench + weightKey(), () => { const p = A.dataset.benchmarkPrices || full.prices.map((row) => row[assets.indexOf(bench)]); return p.slice(1).map((v, i) => (p[i] > 0 && v > 0 ? v / p[i] - 1 : NaN)); }) : null;
    if (f.returns.length < k + 2) { chart.clear(T("Not enough days")); note("rolling-note", ""); say("rolling-say", ""); return; }
    const cut = (arr, name) => { const pad = new Array(k - 1).fill(null).concat(arr); return pad.slice(Math.max(0, res.range[0] - 0), res.range[1]); };
    const dates = f.dates.slice(res.range[0], res.range[1]), mk = [weightKey(), k, st.rf, bench].join("|"), marks = [], P = T("Portfolio"); let y, text, hl = [];
    if (st.roll === "vol" || st.roll === "sharpe") {
      const fn = st.roll === "vol" ? (r) => E.rollingVolatility(r, k, f.P) : (r) => E.rollingSharpe(r, k, st.rf, f.P);
      if (br) marks.push({ id: "b", type: "line", name: bench, color: "--ink-3", dash: [6, 4], width: 1.6, tag: true, y: cut(cached(st.roll + "b", mk, () => fn(br))) });
      marks.push({ id: "p", type: "line", name: P, color: "--ink", width: 2.25, tag: true, y: cut(cached(st.roll, mk, () => fn(f.returns))), fill: st.roll === "vol" ? "base" : undefined, fillAlpha: 0.12 });
      y = st.roll === "vol" ? { format: F.pctTick, tip: (v) => pct(v, 1), min: 0 } : { format: F.numTick, tip: (v) => num(v, 2) }; text = st.roll === "vol" ? T("Annualized volatility over the previous {w}.", { w: windowName(k) }) : T("Sharpe ratio over the previous {w}. Short windows swing a lot: read the trend, not the peaks.", { w: windowName(k) });
      if (st.roll === "sharpe") hl = [{ value: 0 }];
    } else if (st.roll === "beta") {
      marks.push({ id: "p", type: "line", name: T("Beta against {bench}", { bench }), color: "--ink", width: 2.25, y: cut(cached("beta", mk, () => E.rollingBeta(f.returns, br, k))) }); y = { format: F.numTick, tip: (v) => num(v, 2) }; hl = [{ value: 1, label: T("moves one for one") }]; text = T("How much the portfolio moved for each 1% move of {bench}.", { bench });
    } else {
      const [a, b] = st.pair, ra = full.prices.slice(1).map((row, i) => row[assets.indexOf(a)] / full.prices[i][assets.indexOf(a)] - 1), rb = full.prices.slice(1).map((row, i) => row[assets.indexOf(b)] / full.prices[i][assets.indexOf(b)] - 1);
      const corr = cached("corr", mk + a + b, () => { const out = []; let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0; for (let t = 0; t < ra.length; t++) { sa += ra[t]; sb += rb[t]; saa += ra[t] ** 2; sbb += rb[t] ** 2; sab += ra[t] * rb[t]; if (t >= k) { const q = t - k; sa -= ra[q]; sb -= rb[q]; saa -= ra[q] ** 2; sbb -= rb[q] ** 2; sab -= ra[q] * rb[q]; } if (t >= k - 1) out.push((sab - sa * sb / k) / Math.sqrt((saa - sa * sa / k) * (sbb - sb * sb / k))); } return out; });
      marks.push({ id: "p", type: "line", name: a + " / " + b, color: "--ink", width: 2.25, y: cut(corr), fill: 0, fillAlpha: 0.12 }); y = { format: F.numTick, tip: (v) => num(v, 2), domain: [-1, 1] }; hl = [{ value: 0 }]; text = T("Correlation of {a} and {b} over the previous {w}. When it climbs in a crisis, diversification is leaving.", { a, b, w: windowName(k) });
    }
    note("rolling-note", text); for (const m of marks) m.tagFormat = y.tip;
    const line = marks[marks.length - 1].y, seen = line.map((v, i) => [v, i]).filter((q) => q[0] !== null && !Number.isNaN(q[0]));
    if (seen.length > 1) {
      const lo = seen.reduce((q, v) => (v[0] < q[0] ? v : q)), hi = seen.reduce((q, v) => (v[0] > q[0] ? v : q)), end = seen[seen.length - 1], isNow = res.range[1] === full.dates.length - 1;
      const name = st.roll === "vol" ? T("Volatility") : st.roll === "sharpe" ? T("Sharpe ratio") : st.roll === "beta" ? T("Beta") : T("Correlation");
      say("rolling-say", isNow ? "{name} today: {v}. Lowest in this period {lo} ({a}), highest {hi} ({b})." : "{name} at the end of the period: {v}. Lowest {lo} ({a}), highest {hi} ({b}).", { name, v: b(y.tip(end[0])), lo: b(y.tip(lo[0])), hi: b(y.tip(hi[0])), a: F.month(dates[lo[1]]), b: F.month(dates[hi[1]]) });
    } else say("rolling-say", "");
    chart.update(Object.assign({ label: text, dates, marks, y, hlines: hl, legendAlways: true }, A.nav(dates)), how);
  }
  const windowName = (k) => T({ 63: "3 months", 126: "6 months", 252: "1 year" }[k]);
  function correlations(res) {
    const corr = res.report.correlation, a = res.report.assets, t = $("corr-table"); t.textContent = "";
    t.append(el("thead", null, [el("tr", null, [el("th", { scope: "col" }, [el("span", { class: "visually-hidden", text: T("Asset") })]), ...a.map((s) => el("th", { scope: "col", text: s }))])]), el("tbody", null, a.map((s, i) => el("tr", null, [el("th", { scope: "row", text: s }), ...a.map((q, j) => (j > i ? el("td", { style: "background:none" }) : j === i ? el("td", { class: "muted", text: "1" }) : el("td", null, [el("button", { type: "button", style: heat(corr[s][q], 1), text: num(corr[s][q]), title: s + " / " + q, onclick: () => { A.state.roll = "corr"; A.state.pair = [q, s]; rolling(A.last, "morph"); $("rolling-title").scrollIntoView({ block: "start", behavior: F.reducedMotion ? "auto" : "smooth" }); } })])))]))));
    const pairs = []; a.forEach((s, i) => a.forEach((q, j) => { if (j < i) pairs.push([corr[s][q], q, s]); })); pairs.sort((x, y) => x[0] - y[0]);
    if (pairs.length > 1) { const x = pairs[0], y = pairs[pairs.length - 1]; say("corr-say", "{a} and {b} move together the most ({v}); {c} and {d} protect each other the best ({w}).", { a: b(y[1]), b: b(y[2]), v: num(y[0]), c: b(x[1]), d: b(x[2]), w: num(x[0]) }); }
    else say("corr-say", pairs.length ? "{a} and {b} have a correlation of {v}: 1 means they always move together, 0 that they ignore each other." : "", pairs.length ? { a: b(pairs[0][1]), b: b(pairs[0][2]), v: b(num(pairs[0][0])) } : null);
  }

  // -------------------------------------------------------------- optimize
  let dial = null, dialKey = "";
  function optimize(res, how) { frontierChart(res, how); optimalTable(res); views(res, how); }
  function frontierPoint(line, u) { const lo = line[0].volatility, hi = line[line.length - 1].volatility, v = lo + (hi - lo) * u; let k = line.findIndex((p) => p.volatility >= v - 1e-12); if (k < 1) return line[Math.max(0, k)]; const a = line[k - 1], b = line[k], t = (v - a.volatility) / (b.volatility - a.volatility || 1); return { weights: a.weights.map((w, i) => w + (b.weights[i] - w) * t) }; }
  function frontierChart(res, how) {
    if (res.report.assets.length < 2) { // nothing to optimize
      const text = T("Add a second asset to see how mixing them changes risk and return.");
      say("frontier-say", ""); say("map-say", ""); note("frontier-note", text); C["chart-frontier"].clear(""); C["chart-map"].clear(""); $("risk-dial").disabled = $("dial-load").disabled = true; $("dial-out").textContent = ""; return;
    }
    $("risk-dial").disabled = $("dial-load").disabled = false;
    const r = res.report, s = r._series, assets = r.assets, fr = A.frontier(), line = fr.line, opt = r.optimal, stats = (w) => Object.assign(E.portfolioStats(w, res.opt.mu, res.opt.cov, s.rfA), { weights: w });
    const pt = (w, label) => { const q = stats(w); return { x: q.volatility, y: q.return, w, sharpe: q.sharpe, label }; }, me = stats(s.target), arr = (k) => assets.map((a) => opt[k].weights[a]);
    const k = [r.period.start, r.period.end, assets, res.cap, A.state.estimator].join(); if (dial === null || dialKey !== k) { dialKey = k; const lo = line[0].volatility, hi = line[line.length - 1].volatility; dial = Math.max(0, Math.min(1, (opt.max_sharpe.volatility - lo) / (hi - lo || 1))); }
    const here = pt(frontierPoint(line, dial).weights), sh = opt.max_sharpe.sharpe, xs = line.map((p) => p.volatility).concat(assets.map((_, j) => Math.sqrt(res.opt.cov[j][j]))), xMax = Math.max(...xs), xMin = Math.min(...xs) * 0.82;
    const lo = line[0].volatility, hi = line[line.length - 1].volatility, level_ = Math.max(0, Math.min(1, (me.volatility - lo) / (hi - lo || 1))), twin = stats(frontierPoint(line, level_).weights), gain = twin.return - me.return;
    say("frontier-say", gain > 0.002 ? "With the same risk as yours, another mix of these assets returned {a} a year instead of {b}." : "Your mix is already on the edge: with the same risk, no other mix of these assets did better.", { a: b(pct(twin.return, 1)), b: b(pct(me.return, 1)) },
      gain > 0.002 ? [T("Show it on the curve"), () => { dial = level_; frontierChart(A.last, "morph"); }] : null);
    const move = (x) => { dial = Math.max(0, Math.min(1, (x - lo) / (hi - lo || 1))); frontierChart(A.last, "none"); };
    note("frontier-note", (res.shrinkage !== null ? T("Covariance shrunk {p} of the way to a simple target (Ledoit-Wolf).", { p: pct(res.shrinkage, 0) }) : T("Sample covariance.")) + " " + T("Expected returns are past averages, the least reliable number here. Click a point to load its weights; drag the background to move, Ctrl and wheel to zoom."));
    const sharpes = fr.cloud.map((p) => p.sharpe), low = E.quantile(sharpes, 0.05), wide = E.quantile(sharpes, 0.98) - low || 1, shades = sharpes.map((v) => 1 - Math.max(0, Math.min(1, (v - low) / wide)));
    const chart = C["chart-frontier"];
    chart.update({ label: T("Risk and return of portfolios made with these assets"), x: { format: F.pctTick, title: T("Volatility a year") }, y: { format: F.pctTick }, pan2d: true, onView: (on) => { $("frontier-reset").hidden = !on; }, onReset: () => chart.resetView(),
      marks: [
        { id: "cloud", type: "dots", small: true, name: T("Random mixes, stronger colour for more return per unit of risk"), color: "--cloud-2", color2: "--cloud-1", alpha: 0.75, r: 2.2, shade: shades, data: fr.cloud.map((p) => ({ x: p.volatility, y: p.return, w: p.weights, sharpe: p.sharpe })) },
        { id: "cml", type: "line", name: T("With cash (capital market line)"), color: "--ink-3", dash: [6, 4], width: 1.5, scale: false, delay: 0.2, x: [xMin, xMax], y: [s.rfA + sh * xMin, s.rfA + sh * xMax] },
        { id: "line", type: "line", name: T("Efficient frontier"), color: "--ink", width: 2.75, lead: true, delay: 0.3, x: line.map((p) => p.volatility), y: line.map((p) => p.return) },
        { id: "assets", type: "dots", name: T("Single assets"), color: "--ink-2", legend: false, labels: true, r: 0, tip: false, data: [] },
        ...assets.map((a, j) => ({ id: "a:" + a, type: "dots", name: a, legend: false, color: A.assetColor(j), r: 6, labels: true, prio: 1, data: [pt(assets.map((_, i) => (i === j ? 1 : 0)), a)] })),
        { id: "min_variance", type: "dots", name: T("Min variance"), color: "--ink", legend: false, shape: "triangle", r: 7, labels: true, prio: 3, data: [pt(arr("min_variance"), T("Min variance"))] },
        { id: "risk_parity", type: "dots", name: T("Risk parity"), color: "--ink", legend: false, shape: "diamond", r: 6, labels: true, prio: 2, data: [pt(arr("risk_parity"), T("Risk parity"))] },
        { id: "max_sharpe", type: "dots", name: T("Max Sharpe"), color: "--ink", legend: false, shape: "star", r: 8, labels: true, prio: 4, data: [pt(arr("max_sharpe"), T("Max Sharpe"))] },
        { id: "me", type: "dots", name: T("Your mix"), color: "--ink", legend: false, hollow: true, r: 7, labels: true, prio: 5, data: [pt(s.target, T("Your mix"))] },
        { id: "dial", type: "dots", name: T("On the frontier"), color: "--accent", legend: false, grip: true, onDrag: move, r: 8, data: [here] }],
      dotTip: (d, m) => ({ title: m.name, rows: [{ name: T("return a year"), value: pct(d.y, 1) }, { name: T("volatility"), value: pct(d.x, 1) }, { name: T("Sharpe ratio"), value: num(d.sharpe) }], note: mixText(d.w, assets) + ". " + T("Click to load these weights.") }),
      onClick: (h) => A.loadWeights(h.datum.w, T("Loaded: {name}", { name: mixText(h.datum.w, assets) })),
      table: () => ({ head: [T("Volatility"), T("Return"), T("Sharpe ratio"), ...assets], rows: line.filter((_, i) => i % 4 === 0).map((p) => [pct(p.volatility, 1), pct(p.return, 1), num(p.sharpe), ...p.weights.map((w) => pct(w, 0))]) }) }, how);
    $("risk-dial").value = dial * 100; $("risk-dial").style.setProperty("--v", dial * 100 + "%"); $("dial-out").textContent = T("Return {r}, volatility {v}: {mix}", { r: pct(here.y, 1), v: pct(here.x, 1), mix: mixText(here.w, assets) }); $("dial-load").onclick = () => A.loadWeights(here.w, T("Loaded: {name}", { name: mixText(here.w, assets) }));
    // what the frontier holds, stacked by asset
    say("map-say", "At {v} of volatility the best mix was {mix}.", { v: b(pct(here.x, 1)), mix: b(mixText(here.w, assets)) });
    const X = line.map((p) => p.volatility); let base = X.map(() => 0); const layers = assets.map((a, j) => { const y0 = base, y1 = base.map((v, i) => v + line[i].weights[j]); base = y1; return { id: "a:" + a, type: "area", name: a, color: A.assetColor(j), opacity: 0.9, edge: true, x: X, y0, y1 }; });
    if (X[X.length - 1] - X[0] < 1e-6) { C["chart-map"].clear(T("These assets leave only one efficient mix.")); return; }
    C["chart-map"].update({ label: T("Weights of the efficient mixes at each level of volatility"), top: 20, x: { domain: [X[0], X[X.length - 1]], format: F.pctTick }, y: { domain: [0, 1], format: F.pctTick }, marks: layers,
      vlines: [{ value: X[0] + (X[X.length - 1] - X[0]) * dial, grip: true, label: "", onDrag: (v) => { dial = (v - X[0]) / (X[X.length - 1] - X[0]); frontierChart(A.last, "none"); } }],
      probe: (v, _, g, px) => { const p = stats(frontierPoint(line, (v - X[0]) / (X[X.length - 1] - X[0])).weights); return { x: px, at: [px, 70], tip: { title: T("Volatility {v}, return {r}", { v: pct(p.volatility, 1), r: pct(p.return, 1) }), rows: assets.map((a, j) => ({ color: A.assetColor(j), swatch: "box", name: a, value: pct(p.weights[j], 0), v: p.weights[j] })).filter((q) => q.v > 0.004).sort((a, b) => b.v - a.v) } }; } }, how);
  }
  function optimalTable(res) {
    const r = res.report, s = r._series, a = r.assets, rows = [["", T("Your mix"), s.target], ["equal_weight", T("Equal weight"), a.map(() => 1 / a.length)], ...[["min_variance", T("Min variance")], ["max_sharpe", T("Max Sharpe")], ["risk_parity", T("Risk parity")]].map(([k, name]) => [k, name, a.map((x) => r.optimal[k].weights[x])])];
    table("optimal-table", [T("Mix"), T("Return"), T("Volatility"), T("Sharpe ratio"), ...a.map((x, j) => [key(A.assetColor(j)), x]), el("span", { class: "visually-hidden", text: T("Load") })], rows.map(([k, name, w]) => { const st = E.portfolioStats(w, res.opt.mu, res.opt.cov, s.rfA); return el("tr", { class: k ? null : "highlight" }, [el("th", { scope: "row" }, [name + " ", k ? A.infoButton(k) : ""]), td(pct(st.return, 1)), td(pct(st.volatility, 1)), td(num(st.sharpe)), ...w.map((v) => td(pct(v, 1), v < 0.0005 ? "muted" : "")), el("td", null, [k ? el("button", { type: "button", class: "btn small", text: T("Load"), onclick: () => A.loadWeights(w, T("Loaded: {name}", { name }), k) }) : ""])]); }),
      T("Returns here are arithmetic averages, a little higher than the compound return at the top of the page."));
  }
  let viewList = [];
  function views(res, how) {
    const a = res.report.assets, box = $("bl-views"), s = res.report._series, n = a.length; box.textContent = "";
    viewList = viewList.filter((v) => a.includes(v.asset) && (v.type !== "relative" || a.includes(v.versus)));
    const again = () => views(A.last, "morph"), soon = F.debounce(again, 120), opts = (v) => { const q = el("select", null, a.map((x) => el("option", { value: x, text: x }))); q.value = v; return q; };
    if (!viewList.length) box.append(el("p", { class: "block-note", text: T("No views yet. For example: “{asset} will return 8% a year, and I am 50% sure”.", { asset: a[0] }) }));
    viewList.forEach((v, i) => {
      const who = opts(v.asset), type = el("select", { "aria-label": T("Kind of view") }, [el("option", { value: "absolute", text: T("will return") }), el("option", { value: "relative", text: T("will beat") })]), vs = opts(v.versus), val = el("input", { type: "number", step: 0.5, value: Math.round(v.value * 1000) / 10, "aria-label": T("Percent a year") }), sure = el("input", { type: "range", min: 5, max: 100, step: 5, value: v.confidence * 100, "aria-label": T("Confidence") }), out = el("span", { class: "conf", text: T("{p}% sure", { p: Math.round(v.confidence * 100) }) });
      type.value = v.type; vs.hidden = v.type !== "relative"; const read = () => { v.asset = who.value; v.type = type.value; v.versus = vs.value; v.value = (Number(val.value) || 0) / 100; v.confidence = Number(sure.value) / 100; out.textContent = T("{p}% sure", { p: sure.value }); };
      for (const c of [who, type, vs, val]) c.addEventListener("change", () => { read(); again(); }); sure.addEventListener("input", () => { read(); }); sure.addEventListener("change", () => { read(); soon(); });
      box.append(el("div", { class: "view-row" }, [who, type, vs, v.type === "relative" ? T("by|amount") : "", val, T("% a year"), sure, out, el("button", { type: "button", class: "iconbtn", "aria-label": T("Remove this view"), onclick: () => { viewList.splice(i, 1); again(); } }, [F.icon("close")])]));
    });
    $("bl-add").hidden = viewList.length >= 6;
    const rfA = s.rfA, ref = $("bl-ref").value === "equal" ? a.map(() => 1 / n) : s.target, delta = Math.max(0.5, Number($("bl-delta").value) || 2.5), vm = M.viewMatrices(viewList.filter((v) => v.type !== "relative" || v.versus !== v.asset), a, rfA), post = M.blPosterior(res.opt.cov, ref, vm.P, vm.Q, vm.confidence, delta, 0.05);
    const before = post.implied.map((v) => v + rfA), after = post.posterior.map((v) => v + rfA), w = Math.max(...after) > rfA ? E.maxSharpe(after, post.cov, rfA, res.cap) : E.minVariance(post.cov, res.cap);
    const moved = after.map((v, i) => [Math.abs(v - before[i]), i]).sort((x, y) => y[0] - x[0])[0], j = moved[1];
    say("bl-say", moved[0] > 5e-4 ? "Your views move {asset} the most: from {a} to {b} expected a year." : "With these weights you are betting that {asset} earns the most: {a} a year.", moved[0] > 5e-4 ? { asset: b(a[j]), a: b(pct(before[j], 1)), b: b(pct(after[j], 1)) } : { asset: b(a[before.indexOf(Math.max(...before))]), a: b(pct(Math.max(...before), 1)) });
    C["chart-bl"].update({ label: T("Expected return of each asset before and after your views"), rows: a.map((x) => ({ key: x, label: x })), x: { format: F.pctTick }, rowHeight: 36,
      marks: [{ id: "link", type: "link", color: "--accent", lo: before, hi: after }, { id: "before", type: "point", hollow: true, name: T("Implied by the starting weights"), color: "--ink-2", values: before }, { id: "after", type: "point", name: T("With your views"), color: "--accent", values: after }], value: (i) => pct(after[i], 1),
      tip: (i) => ({ title: a[i], rows: [{ color: "--ink-2", swatch: "dot", name: T("implied"), value: pct(before[i], 1) }, { color: "--accent", swatch: "dot", name: T("with your views"), value: pct(after[i], 1) }] }), table: () => ({ head: [T("Asset"), T("Implied return"), T("Return with views")], rows: a.map((x, i) => [x, pct(before[i], 1), pct(after[i], 1)]) }) }, how);
    table("bl-table", [T("Asset"), T("Starting weight"), T("Implied return"), T("Return with views"), T("Suggested weight"), T("Change")], [...a.map((x, i) => el("tr", null, [el("th", { scope: "row" }, [key(A.assetColor(i)), x]), td(pct(ref[i], 1)), td(pct(before[i], 1)), td(pct(after[i], 1)), td(pct(w[i], 1)), td(signed(w[i] - ref[i]), tone(w[i] - ref[i]))])), el("tr", null, [td(""), td(""), td(""), td(""), el("td", null, [el("button", { type: "button", class: "btn small", text: T("Load"), onclick: () => A.loadWeights(w, T("Loaded: {name}", { name: "Black-Litterman" })) })]), td("")])]);
  }

  // -------------------------------------------------------------- backtest
  const RULE = { your_weights: "--ink", equal_weight: "--ink-3", min_variance: "--s6", max_sharpe: "--s7", risk_parity: "--s5" }; // not the first asset colors, which appear in the same tab
  let btRule = "max_sharpe";
  function backtest(res, how) {
    const full = A.dataset.data, end = res.range[1], opts = { lookback: Number($("bt-lookback").value), rebalance: $("bt-rebalance").value, estimator: A.state.estimator, costBps: Math.max(0, Number($("bt-cost").value) || 0), rf: A.state.rf, maxWeight: res.cap, start: res.range[0] };
    const k = JSON.stringify([opts, end, weightKey()]), years = Math.round(opts.lookback / 252); let bt;
    try { bt = cached("bt", k, () => M.walkForward(E.assetReturns(full).map((x) => x.slice(0, end)), full.dates.slice(1, end + 1), E.normalizeWeights(A.activeWeights(), full.assets), opts)); }
    catch (err) { for (const id of ["bt-say", "ci-say", "btw-say"]) say(id, ""); note("bt-note", T("The rules need {n} years of prices before they can start. Choose a longer period or a shorter estimate.", { n: years })); note("ci-note", ""); $("bt-table").textContent = ""; for (const c of ["chart-bt", "chart-ci", "chart-bt-weights"]) C[c].clear(T("Not enough days")); return; }
    const st = bt.strategies, names = Object.fromEntries(M.STRATEGIES.map((q) => [q, T(M.STRATEGY_NAMES[q])])), dates = [full.dates[end - bt.observations], ...bt.dates];
    note("bt-note", T(years === 1 ? "At each date the rules see only the previous year, choose their weights and live with them, paying {c} basis points on what they trade." : "At each date the rules see only the previous {n} years, choose their weights and live with them, paying {c} basis points on what they trade.", { n: years, c: opts.costBps }) + " " + T("With hindsight Max Sharpe promised a Sharpe ratio of {a}; here it delivered {b}.", { a: num(res.report.optimal.max_sharpe.sharpe), b: num(st.max_sharpe.sharpe) }));
    const amount = A.state.amount, marks = M.STRATEGIES.map((q) => ({ id: q, type: "line", name: names[q], color: RULE[q], width: q === "your_weights" ? 2.75 : 1.75, delay: q === "your_weights" ? 0 : 0.1, y: E.wealth(st[q].returns).map((v) => v * amount), dash: q === "equal_weight" ? [6, 4] : undefined, tag: true, tagFormat: A.cash, lead: q === "your_weights" })).reverse();
    const ends = M.STRATEGIES.map((q) => [marks.find((m) => m.id === q).y[dates.length - 1], q]).sort((x, y) => y[0] - x[0]), top = ends[0], mine = ends.find((q) => q[1] === "your_weights");
    if (top[1] === "your_weights") while (ends.length > 2 && ends[1][0] > top[0] * 0.9999) ends.splice(1, 1); // the same weights under another name
    say("bt-say", top[1] === "your_weights" ? "Your mix finished first: {amount} became {v}. Second was {rule}, with {w}." : "Without knowing the future, the best rule was {rule}: {amount} became {v}, against {w} with your mix.", { amount: A.cash(amount), v: b(A.cash(top[0])), w: b(A.cash(top[1] === "your_weights" ? ends[1][0] : mine[0])), rule: b(names[top[1] === "your_weights" ? ends[1][1] : top[1]]) });
    C["chart-bt"].update(Object.assign({ label: T("Value of each rule, out of sample"), dates, marks, y: { format: (v, step) => F.cashTick(v, step, A.dataset.base), tip: A.cash }, measure: (a, b) => ({ title: T("{start} to {end}, {span}", { start: date(dates[a]), end: date(dates[b]), span: F.span(F.daysBetween(dates[a], dates[b])) }), rows: marks.slice().reverse().map((m) => ({ color: m.color, name: m.name, value: signed(m.y[b] / m.y[a] - 1) })) }) }, A.nav(dates)), how);
    // intervals
    const apart = M.STRATEGIES.filter((q) => q !== "your_weights" && (st[q].sharpe_diff_low > 0 || st[q].sharpe_diff_high < 0));
    if (apart.length) say("ci-say", "Only these differ from your weights by more than chance: {list}.", { list: b(apart.map((q) => names[q]).join(", ")) }); else say("ci-say", "No. Over {span} the differences from your weights could all be luck.", { span: b(F.span(F.daysBetween(bt.start, bt.end))) });
    note("ci-note", T("Dots are the Sharpe ratios, bars their 95% intervals from 1,000 resampled histories."));
    const R = M.STRATEGIES; C["chart-ci"].update({ label: T("Sharpe ratio of each rule with its 95% interval"), rows: R.map((q) => ({ key: q, label: names[q], strong: q === "your_weights" })), x: { format: F.numTick }, value: (i) => num(st[R[i]].sharpe),
      marks: [{ id: "ci", type: "interval", color: "--ink-3", colors: (i) => RULE[R[i]], lo: R.map((q) => st[q].sharpe_low), hi: R.map((q) => st[q].sharpe_high) }, { id: "sr", type: "point", color: "--ink", colors: (i) => RULE[R[i]], values: R.map((q) => st[q].sharpe) }],
      tip: (i) => ({ title: names[R[i]], rows: [{ name: T("Sharpe ratio"), value: num(st[R[i]].sharpe) }, { name: T("95% interval"), value: num(st[R[i]].sharpe_low, 1) + " – " + num(st[R[i]].sharpe_high, 1) }, ...(i ? [{ name: T("difference from yours"), value: F.signedNum(st[R[i]].sharpe_diff_low, 1) + " – " + F.signedNum(st[R[i]].sharpe_diff_high, 1) }] : [])] }),
      table: () => ({ head: [T("Rule"), T("Sharpe ratio"), T("Low"), T("High")], rows: R.map((q) => [names[q], num(st[q].sharpe), num(st[q].sharpe_low), num(st[q].sharpe_high)]) }) }, how);
    table("bt-table", [T("Rule"), T("Return a year"), T("Volatility"), T("Sharpe ratio"), T("Worst fall"), T("Traded a year")], R.map((q) => el("tr", { class: q === "your_weights" ? "highlight" : null }, [el("th", { scope: "row" }, [key(RULE[q]), names[q]]), td(pct(st[q].cagr, 1)), td(pct(st[q].volatility, 1)), td(num(st[q].sharpe)), td(pct(st[q].max_drawdown, 1)), td(pct(st[q].turnover, 0))])),
      T("Traded a year: purchases plus sales, 200% means the whole portfolio was replaced once. Your own weights are not out of sample: you chose them knowing the past."));
    // weights through time
    const seg = $("bt-strategy"); seg.textContent = ""; for (const q of R.slice(1)) seg.append(el("button", { type: "button", "aria-pressed": String(q === btRule), text: names[q], onclick: () => { btRule = q; backtest(A.last, "morph"); } }));
    say("btw-say", "{rule} bought and sold {t} of the portfolio in a year, on average.", { rule: b(names[btRule]), t: b(pct(st[btRule].turnover, 0)) });
    const hist = st[btRule].weights, wd = hist.map((h) => h[0]); let base = wd.map(() => 0);
    C["chart-bt-weights"].update({ label: T("Weights chosen by the rule at each date"), dates: wd, y: { domain: [0, 1], format: F.pctTick, tip: (v) => pct(v, 1) }, marks: full.assets.map((a, j) => { const y = hist.map((h) => h[1][j]), y0 = base, y1 = base.map((v, i) => v + y[i]); base = y1; return { id: "a:" + a, type: "area", name: a, color: A.assetColor(j), opacity: 0.9, edge: true, step: true, y, y0, y1 }; }) }, how);
  }

  // ---------------------------------------------------------------- stress
  let picked = null;
  function seriesOf(sym) { const ds = A.dataset; if (ds.series && ds.series[sym]) return ds.series[sym]; return cached("series" + sym, weightKey() + sym, () => ({ dates: ds.data.dates, values: ds.data.prices.map((row) => row[ds.data.assets.indexOf(sym)]) })); }
  function stress(res, how) {
    const a = res.report.assets, w = res.report.weights, bench = res.benchmarkName, series = {}; for (const s of a) series[s] = seriesOf(s);
    const rows = M.stressTable(series, w), br = bench ? M.stressTable({ [bench]: seriesOf(bench) }, { [bench]: 1 }) : null, ok = rows.map((r) => r.portfolio !== null);
    const whole = rows.map((r) => r.portfolio !== null && r.coverage > 0.999), pool = whole.some(Boolean) ? whole : ok; // with missing assets the result is another portfolio's
    const worst = rows.map((r, i) => [pool[i] ? r.portfolio : Infinity, i]).sort((x, y) => x[0] - y[0])[0][1]; if (picked === null || !ok[picked]) picked = ok.some(Boolean) ? worst : null;
    if (picked !== null) { const k = worst, amount = A.state.amount; say("stress-say", "In the worst of these crises, {name}, {amount} would have become {v}.", { name: b(T(rows[k].name)), amount: A.cash(amount), v: b(A.cash(amount * (1 + rows[k].portfolio))) }); } else say("stress-say", "");
    note("stress-note", picked === null ? T("None of these assets has prices in any of these crises. Add one with a longer history, such as SPY, TLT or GLD.") : T("Bought on the first day and held to the last, from the peak of the S&P 500 to its lowest point. Click a crisis to follow it day by day. A * marks assets that did not exist yet: the others are scaled up."));
    C["chart-stress"].update({ label: T("Return of the portfolio in each crisis"), rows: rows.map((r) => ({ key: r.id, label: T(r.name), muted: r.portfolio === null })), worst, rowHeight: br ? 42 : 36, selected: picked === null ? -1 : picked, x: { format: F.pctTick }, value: (i) => (rows[i].portfolio === null ? T("n/a") : signed(rows[i].portfolio) + (rows[i].coverage < 0.999 ? "*" : "")), legendAlways: false,
      marks: [{ id: "p", type: "bar", name: T("Portfolio"), color: "--ink", values: rows.map((r) => r.portfolio) }, ...(br ? [{ id: "b", type: "bar", name: bench, color: "--ink-3", values: br.map((r) => r.portfolio) }] : [])],
      onClick: (i) => { if (ok[i]) { picked = i; stress(A.last, "morph"); } }, tip: (i) => ({ title: date(rows[i].start) + " – " + date(rows[i].end), rows: ok[i] ? [{ color: "--ink", swatch: "box", name: T("Portfolio"), value: signed(rows[i].portfolio) }, ...(br && br[i].portfolio !== null ? [{ color: "--ink-3", swatch: "box", name: bench, value: signed(br[i].portfolio) }] : [])] : [], note: T(rows[i].about) }),
      table: () => ({ head: [T("Crisis"), T("From"), T("to"), T("Portfolio"), ...a], rows: rows.map((r) => [T(r.name), date(r.start), date(r.end), signed(r.portfolio), ...a.map((s) => signed(r.assets[s]))]) }) }, how);
    table("stress-table", [T("Crisis"), T("Portfolio"), ...(br ? [bench] : []), ...a.map((s, j) => [key(A.assetColor(j)), s])], rows.map((r, i) => el("tr", { class: i === picked ? "highlight" : null }, [el("th", { scope: "row", text: T(r.name) }), td(signed(r.portfolio) + (r.portfolio !== null && r.coverage < 0.999 ? "*" : ""), r.portfolio === null ? "muted" : tone(r.portfolio)), ...(br ? [td(signed(br[i].portfolio), br[i].portfolio === null ? "muted" : tone(br[i].portfolio))] : []), ...a.map((s) => td(signed(r.assets[s]), r.assets[s] === null ? "muted" : tone(r.assets[s])))])));
    for (const id of ["path-prev", "path-next", "path-play", "path-zoom"]) $(id).disabled = picked === null;
    if (picked === null) { C["chart-path"].clear(""); say("path-say", ""); return; }
    const step = (d) => { for (let i = picked + d; i >= 0 && i < ok.length; i += d) if (ok[i]) return i; return -1; };
    for (const [id, d] of [["path-prev", -1], ["path-next", 1]]) { const i = step(d); $(id).disabled = i < 0; $(id).title = i < 0 ? "" : T(rows[i].name); $(id).onclick = () => { picked = i; stress(A.last, "morph"); }; }
    path(rows[picked], a, w, bench, how);
  }
  function path(sc, a, w, bench, how) {
    const live = a.filter((s) => sc.assets[s] !== null && w[s] > 0), total = live.reduce((x, s) => x + w[s], 0), ref = seriesOf(live[0]), lb = (d) => { let p = 0, q = ref.dates.length; while (p < q) { const m = (p + q) >> 1; if (ref.dates[m] <= d) p = m + 1; else q = m; } return p - 1; };
    const i0 = lb(sc.start), i1 = lb(sc.end), i2 = Math.min(ref.dates.length - 1, i1 + Math.max(21, Math.round((i1 - i0) * 0.6))), dates = ref.dates.slice(i0, i2 + 1), rel = (s) => { const v = E.forwardFill(seriesOf(s), dates); return v.map((x) => (x === null ? null : x / v[0] - 1)); };
    const each = Object.fromEntries(live.map((s) => [s, rel(s)])), port = dates.map((_, t) => live.reduce((x, s) => x + w[s] / total * each[s][t], 0)), marks = live.map((s) => ({ id: "a:" + s, type: "line", name: s, color: A.assetColor(a.indexOf(s)), dash: A.assetDash(a.indexOf(s)), width: 1.4, y: each[s], tag: live.length <= 6 }));
    if (bench && !live.includes(bench)) { const b = rel(bench); if (b[0] !== null) marks.push({ id: "bench", type: "line", name: bench, color: "--ink-3", dash: [6, 4], width: 1.6, y: b, tag: true }); }
    marks.push({ id: "p", type: "line", name: T("Portfolio"), color: "--ink", width: 2.75, y: port, tag: true, lead: true }); for (const m of marks) m.tagFormat = (v) => signed(v, 0);
    $("path-title").textContent = T(sc.name); const gone = a.filter((s) => w[s] > 0 && !live.includes(s)); note("path-note", T(sc.about) + (gone.length ? " " + T("Without {list}, which had no prices yet: the others are scaled up.", { list: gone.join(", ") }) : "") + " " + T("The shaded part is the fall of the S&P 500; after it, the first weeks of the recovery.")); $("path-zoom").onclick = () => A.showDates(sc.start, dates[dates.length - 1]);
    // the sentence: the worst day, or the day on screen while the crisis is played again
    const amount = A.state.amount, low = port.reduce((q, v, i) => (v < port[q] ? i : q), 0), back = port.findIndex((v, i) => i > low && v >= 0), chart = C["chart-path"], button = $("path-play");
    const rest = () => { button.replaceChildren(F.icon("play"), el("span", { text: T("Relive it") })); say("path-say", back > 0 ? "On the worst day, {date}, {amount} had become {v}. By {end} the loss was recovered." : "On the worst day, {date}, {amount} had become {v}. At the end of the chart it was {w}.", { date: b(date(dates[low])), amount: A.cash(amount), v: b(A.cash(amount * (1 + port[low]))), end: back > 0 ? date(dates[back]) : "", w: b(A.cash(amount * (1 + port[port.length - 1]))) }); };
    const day = (i) => say("path-say", "Day {n}, {date}: {amount} has become {v}, {ret}.", { n: b(i + 1), date: date(dates[i]), amount: A.cash(amount), v: b(A.cash(amount * (1 + port[i]))), ret: b(signed(port[i])) });
    rest(); button.onclick = () => { if (chart.play(Math.min(14000, 4000 + dates.length * 40), rest)) button.replaceChildren(F.icon("stop"), el("span", { text: T("Stop") })); };
    C["chart-path"].update({ label: T("The portfolio and its assets during the crisis"), onPlay: day, title: T(sc.name), dates, marks, y: { zero: true, format: F.pctTick, tip: (v) => signed(v) }, regions: [{ i0: 0, i1: i1 - i0, color: "--down" }] }, how);
  }

  // --------------------------------------------------------------- factors
  const FACTOR = { "Mkt-RF": ["Market", "shares minus cash"], SMB: ["Size", "small companies minus big ones"], HML: ["Value", "cheap companies minus expensive ones"], RMW: ["Profitability", "profitable companies minus weak ones"], CMA: ["Investment", "prudent companies minus aggressive ones"], MOM: ["Momentum", "recent winners minus recent losers"] };
  let factorRun = 0;
  function factors(res, how) {
    const chart = C["chart-factors"], region = $("factor-region").value, run = ++factorRun, fail = (text) => { say("factor-say", ""); note("factor-note", text); $("factor-table").textContent = ""; chart.clear(""); };
    if (A.state.mode !== "live") { fail(T("This analysis needs the live prices, because the factors are published in US dollars by date.")); return; }
    const r0 = res.data.dates[0], r1 = res.data.dates[res.data.dates.length - 1], weights = A.activeWeights();
    const usd = A.dataset.base === "USD" ? Promise.resolve(res.report._series) : L.buildDataset(A.state.symbols, { base: "USD" }).then((ds) => { const d = ds.data, i0 = d.dates.findIndex((x) => x >= r0); let i1 = d.dates.length - 1; while (i1 > 0 && d.dates[i1] > r1) i1--; return E.simulate({ assets: d.assets, dates: d.dates.slice(i0, i1 + 1), prices: d.prices.slice(i0, i1 + 1) }, E.normalizeWeights(weights, d.assets), A.state.rebalance); });
    chart.loading(true);
    return Promise.all([L.factors(region), usd]).then(([file, port]) => {
      if (run !== factorRun) return; let g; try { g = M.regressPortfolio(port.returns, port.dates, file); } catch (err) { fail(T("The factors are published about a month late, and this period has fewer than 60 days in common with them. Choose a longer period.")); return; }
      note("factor-note", T("The factors explain {r2} of the daily ups and downs in dollars, from {start} to {end}. What is left over is {alpha} a year (t {t}): {verdict}.", { r2: pct(g.r2, 0), start: date(g.start), end: date(g.end), alpha: signed(g.alpha), t: num(g.alpha_t, 1), verdict: Math.abs(g.alpha_t) < 2 ? T("not distinguishable from zero") : T("more than chance would explain") }));
      say("factor-say", "When the market gains 1%, this portfolio tends to move by {v}%. All the factors together explain {r2} of its daily moves.", { v: b(F.signedNum(g.betas["Mkt-RF"])), r2: b(pct(g.r2, 0)) });
      const N = M.FACTORS, betas = N.map((k) => g.betas[k]), se = N.map((k) => Math.abs(g.betas[k] / g.t_stats[k]));
      chart.update({ label: T("Exposure of the portfolio to each factor"), rows: N.map((k) => ({ key: k, label: T(FACTOR[k][0]) })), rowHeight: 38, x: { format: F.numTick }, value: (i) => num(betas[i]), marks: [{ id: "ci", type: "interval", name: T("95% interval"), color: "--ink-3", lo: betas.map((v, i) => v - 1.96 * se[i]), hi: betas.map((v, i) => v + 1.96 * se[i]) }, { id: "beta", type: "point", name: T("Exposure (beta)"), color: "--ink", values: betas }],
        tip: (i) => ({ title: T(FACTOR[N[i]][0]) + ", " + T(FACTOR[N[i]][1]), rows: [{ name: T("beta"), value: num(betas[i]) }, { name: T("95% interval"), value: num(betas[i] - 1.96 * se[i]) + " – " + num(betas[i] + 1.96 * se[i]) }, { name: T("of return a year"), value: signed(g.contribution[N[i]]) }] }), table: () => ({ head: [T("Factor"), "Beta", "t"], rows: N.map((k) => [T(FACTOR[k][0]), num(g.betas[k]), num(g.t_stats[k], 1)]) }) }, how);
      table("factor-table", [T("Factor"), el("span", { class: "left", text: T("What it is") }), T("Beta"), "t", T("Return from it, a year")], [...N.map((k) => el("tr", null, [el("th", { scope: "row", text: T(FACTOR[k][0]) + " (" + k + ")" }), td(T(FACTOR[k][1]), "muted left"), td(num(g.betas[k])), td(num(g.t_stats[k], 1), Math.abs(g.t_stats[k]) < 2 ? "muted" : ""), td(signed(g.contribution[k]), tone(g.contribution[k]))])), el("tr", { class: "highlight" }, [el("th", { scope: "row", text: "Alpha" }), td(T("what the factors do not explain"), "left"), td(""), td(num(g.alpha_t, 1)), td(signed(g.alpha), tone(g.alpha))])],
        T("t-statistics use Newey-West standard errors; below 2 in absolute value, an exposure may be chance. Source: {source}.", { source: file.source }));
    }).catch(() => { if (run === factorRun) fail(T("The factor file is not available yet: the data workflow downloads it once a day.")); });
  }

  // ------------------------------------------------------------ projection
  function yearTicks(y) { const s = y <= 1 ? 0.25 : y <= 3 ? 0.5 : y <= 10 ? 1 : 2, out = []; for (let v = 0; v <= y; v += s) out.push(v); return out; }
  const GOAL = { 1: 1.1, 3: 1.25, 5: 1.5, 10: 2, 20: 3 }; // the goal proposed for each horizon, in times the money paid in
  const round2 = (v) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; };
  function projection(res, how, dragging) {
    const mc = A.state.mc, amount = A.state.amount, s = res.report._series, past = res.report.summary.Portfolio.cagr, own = mc.ret !== null, g = own ? mc.ret : past, slider = $("mc-return"), cur = A.dataset.base || "";
    if (document.activeElement !== slider) slider.value = Math.round(g * 1000) / 10; slider.style.setProperty("--v", (Number(slider.value) + 5) / 25 * 100 + "%"); $("mc-return-out").textContent = own ? pct(g, 1) : T("{r}, the average of the period above", { r: pct(g, 1) }); $("mc-history").hidden = !own;
    const opts = { years: mc.years, paths: 1500, block: Math.min(mc.block, s.returns.length), stride: Math.max(1, Math.round(mc.years * s.P / 240)), seed: mc.seed, P: s.P, expectedReturn: g, keepPaths: 28, monthly: A.state.monthly / amount };
    const sim = cached("mc", weightKey() + res.report.period.start + res.report.period.end + JSON.stringify(opts), () => E.monteCarlo(s.returns, opts)), n = sim.years.length - 1, X = sim.years, up = (arr) => Array.from(arr, (v) => v * amount), paid = sim.invested[n] * amount, goal = mc.goal || round2(paid * GOAL[mc.years]);
    const below = (v, k) => { const col = sim.sorted[k]; let a = 0, b = col.length; while (a < b) { const m = (a + b) >> 1; if (col[m] < v) a = m + 1; else b = m; } return a / col.length; };
    const chance = 1 - below(goal / amount, n), span = mc.years === 1 ? T("1 year") : T("{n} years", { n: mc.years }), half = X.findIndex((_, k) => k > 0 && below(goal / amount, k) <= 0.5), show = (p) => pct(p, p > 0 && p < 0.01 ? 1 : 0);
    if (document.activeElement !== $("mc-goal")) $("mc-goal").value = Math.round(goal);
    say("mc-say", half > 0 ? "If the average return stays at {r} a year, you reach {goal} within {y} in {p} of the simulated futures. After {t} years half of them are already above it." : "If the average return stays at {r} a year, you reach {goal} within {y} in {p} of the simulated futures.", { r: b(pct(g, 1)), p: b(show(chance)), goal: b(A.cash(goal)), y: span, t: b(num(X[Math.max(0, half)], 1)) });
    note("mc-note", T("After {y}, half of 1,500 simulated futures are above {mid}. Nine out of ten end between {lo} and {hi}, and {p} end below the {amt} paid in.", { y: span, mid: A.cash(sim.bands[50][n] * amount), lo: A.cash(sim.bands[5][n] * amount), hi: A.cash(sim.bands[95][n] * amount), p: show(sim.prob_loss), amt: A.cash(paid) }) + (A.state.real && A.inflationPace() !== null ? " " + T("These are amounts of that time: with prices rising {p} a year, the average of the last ten years, {mid} in {y} would buy what {w} buys today.", { p: pct(A.inflationPace(), 1), mid: A.cash(sim.bands[50][n] * amount), y: span, w: A.cash(sim.bands[50][n] * amount / (1 + A.inflationPace()) ** mc.years) }) : ""));
    const drag = (v) => { mc.goal = round2(Math.max(1, v)); projection(A.last, "none", true); };
    C["chart-mc"].update({ label: T("Simulated future values of the portfolio"), x: { domain: [0, X[n]], ticks: yearTicks(mc.years), format: (v) => (v === 0 ? T("Today") : T("year {n}", { n: F.numTick(v, v % 1 ? v % 0.5 ? 0.01 : 0.1 : 1) })) }, y: { format: (v, step) => F.cashTick(v, step, cur), min: 0 }, revealMs: 1600, legendAlways: true,
      marks: [...sim.paths.map((p, i) => ({ id: "path" + i, type: "line", color: "--s7", width: 1, alpha: 0.32, scale: false, delay: 0.02 + i * 0.014, x: X, y: up(p) })), { id: "p90", type: "area", name: T("9 out of 10 futures"), color: "--s7", opacity: 0.13, x: X, y0: up(sim.bands[5]), y1: up(sim.bands[95]) }, { id: "p50", type: "area", name: T("half of them"), color: "--s7", opacity: 0.22, x: X, y0: up(sim.bands[25]), y1: up(sim.bands[75]) }, { id: "paid", type: "line", name: T("Money paid in"), color: "--ink-2", dash: [6, 4], width: 1.5, x: X, y: up(sim.invested) }, { id: "mid", type: "line", name: T("Middle one"), color: "--ink", width: 2.5, lead: true, delay: 0.42, x: X, y: up(sim.bands[50]) }],
      hlines: [{ value: goal, label: T("Goal {goal}: {p}", { goal: A.cash(goal), p: show(chance) }), color: "--accent", over: true, grip: true, scale: dragging ? false : undefined, onDrag: drag, onDrop: () => { projection(A.last, "morph"); A.writeHash(); } }], fixedY: dragging,
      probe: (xv, yv, G, px, py) => { const k = Math.max(0, Math.min(n, Math.round(xv / mc.years * n))); return { x: px, y: py, cross: true, at: [px, py], tip: { title: k ? T("After {n} years", { n: num(X[k], 1) }) : T("Today"), rows: [{ strong: true, value: pct(1 - below(yv / amount, k), 0), name: T("chance of more than {v}", { v: A.cash(yv) }) }, { color: "--ink", value: A.cash(sim.bands[50][k] * amount), name: T("middle one") }, { color: "--s7", swatch: "box", value: F.compact(sim.bands[5][k] * amount) + " – " + F.compact(sim.bands[95][k] * amount), name: T("9 out of 10") }, { color: "--ink-2", swatch: "dash", value: A.cash(sim.invested[k] * amount), name: T("paid in") }] } }; },
      table: () => ({ head: [T("Years"), T("Money paid in"), "5%", "25%", "50%", "75%", "95%"], rows: X.map((x, k) => [num(x, 2), money(sim.invested[k] * amount), ...[5, 25, 50, 75, 95].map((q) => money(sim.bands[q][k] * amount))]).filter((_, k) => k % 12 === 0) }) }, how);
  }

  // ------------------------------------------------------------- positions
  const HOLD = "pa-holdings", readPos = () => { try { return JSON.parse(F.store.get(HOLD) || "{}") || {}; } catch (e) { return {}; } };
  function holdings(res) {
    const t = $("holdings-table"), ds = A.dataset; t.textContent = "";
    if (A.state.mode !== "live" || !ds.local) { t.append(el("caption", { text: T("Positions work with the live prices.") })); return; }
    const pos = readPos(), base = ds.base, save = () => F.store.set(HOLD, JSON.stringify(pos)), fx = (cur, d) => { if (!base || cur === base) return 1; try { const v = E.convertToBase({ dates: [d], values: [1] }, cur, base, ds.usdPer).values; return v.length ? v[0] : null; } catch (e) { return null; } };
    let total = 0, pnl = 0, fxs = 0; const vals = {}, rows = A.state.symbols.map((s, j) => {
      const h = ds.local[s], n = h.dates.length - 1, price = h.close[n], cur = L.currencyOf(s), p = pos[s] || {}, q = Number(p.qty) || 0, cost = Number(p.cost) || 0, now = fx(cur, h.dates[n]) || 1, buy = (p.date && fx(cur, p.date)) || now, value = q * price * now, gain = q * price * now - q * cost * buy, part = q * cost * (now - buy);
      vals[s] = value; total += value; if (q && cost) { pnl += gain; fxs += part; }
      const input = (f, type, ph, label) => { const i = el("input", { type, value: p[f] === undefined ? "" : p[f], placeholder: ph, step: "any", min: type === "number" ? 0 : null, "aria-label": label + " " + s }); i.addEventListener("change", () => { pos[s] = pos[s] || {}; pos[s][f] = i.value === "" ? undefined : type === "number" ? Number(i.value) : i.value; save(); holdings(A.last); }); return i; };
      return { s, tr: el("tr", null, [el("th", { scope: "row" }, [key(A.assetColor(j)), s]), el("td", null, [input("qty", "number", "0", T("Units"))]), el("td", null, [input("cost", "number", num(price), T("Paid per unit"))]), el("td", null, [input("date", "date", "", T("Bought on"))]), td(money(price, cur)), td(base ? money(value) : money(q * price, cur)), el("td", { class: "w" }), td(q && cost ? signed(price / cost - 1) : "", tone(price - cost)), td(q && cost && base ? (gain >= 0 ? "+" : F.MINUS) + money(Math.abs(gain)) : "", tone(gain)), td(q && cost && base && p.date ? (part >= 0 ? "+" : F.MINUS) + money(Math.abs(part)) : "", "muted")]) };
    });
    for (const r of rows) r.tr.querySelector(".w").textContent = total > 0 && base ? pct(vals[r.s] / total, 1) : "";
    const c = base ? " (" + base + ")" : ""; table("holdings-table", [T("Asset"), T("Units"), T("Paid per unit"), T("Bought on"), T("Price now"), T("Value") + c, T("Weight"), T("Price change"), T("Profit or loss") + c, T("of which exchange rate")], rows.map((r) => r.tr));
    if (base) t.append(el("tfoot", null, [el("tr", null, [el("th", { scope: "row", text: T("Total") }), td(""), td(""), td(""), td(""), td(money(total)), td(total > 0 ? pct(1, 0) : ""), td(""), td(pnl ? (pnl >= 0 ? "+" : F.MINUS) + money(Math.abs(pnl)) : "", tone(pnl)), td(fxs ? (fxs >= 0 ? "+" : F.MINUS) + money(Math.abs(fxs)) : "", "muted")])]));
    const ap = $("holdings-apply"); ap.disabled = !(total > 0 && base); ap.title = base ? "" : T("Choose one currency at the top first."); ap.onclick = () => { const w = {}; for (const s of A.state.symbols) w[s] = vals[s] / total; A.markPreset(null); A.setWeights(w, T("Weights set from the value of your positions.")); }; $("holdings-clear").onclick = () => { F.store.set(HOLD, "{}"); $("import-note").hidden = true; holdings(A.last); };
  }
  /* A position file from a broker: finds the ticker, quantity and price columns by name,
     in English, Italian, French or German, with comma or point decimals. */
  function parsePositions(text) {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim()), names = { sym: /^(symbol|ticker|simbolo|symbole|kürzel|code|codice)\b/i, qty: /(quantity|^qty|units|shares|quantit|q\.t[aà]|quantité|nombre|stück|anzahl|menge)/i, cost: /(avg|average|cost|purchase|carico|medio|prix de revient|\bpru\b|prix moyen|einstand|kaufkurs)/i };
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      const sep = [";", "\t", ","].map((s) => [lines[i].split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1], split = (l) => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur.trim()); cur = ""; } else cur += ch; } out.push(cur.trim()); return out; };
      const head = split(lines[i]), at = {}; for (const k of Object.keys(names)) at[k] = head.findIndex((h) => names[k].test(h.trim())); if (at.sym < 0 || at.qty < 0) continue;
      const number = (v) => { let s = String(v || "").replace(/[^\d.,-]/g, ""); const c = s.lastIndexOf(","), p = s.lastIndexOf("."); if (c > p) s = s.replace(/\./g, "").replace(",", "."); else if (c > -1 && (p > -1 || /,\d{3}$/.test(s))) s = s.replace(/,/g, ""); return Number(s); };
      return lines.slice(i + 1).map(split).map((c) => ({ sym: (c[at.sym] || "").toUpperCase(), qty: number(c[at.qty]), cost: at.cost < 0 ? undefined : number(c[at.cost]) })).filter((r) => r.sym && r.qty > 0);
    }
    throw new Error("No ticker and quantity columns found in this file.");
  }
  function importPositions(text) {
    const known = new Map(A.universe().map((a) => [a.symbol.toUpperCase(), a.symbol])), bare = new Map(); for (const s of known.values()) { const b = s.split(".")[0].toUpperCase(); if (!bare.has(b)) bare.set(b, s); }
    const pos = readPos(), missing = [], found = []; for (const r of parsePositions(text)) { const s = known.get(r.sym) || bare.get(r.sym.split(/[.:\s]/)[0]); if (!s) { missing.push(r.sym); continue; } if (!found.includes(s)) found.push(s); pos[s] = { qty: r.qty, cost: r.cost > 0 ? r.cost : undefined }; }
    const out = $("import-note"); out.hidden = false; if (missing.length) window.PAGaps.fromFile(missing, found.length > 0); if (!found.length) { out.textContent = T("None of the tickers in this file is among the assets on file: {list}.", { list: missing.slice(0, 12).join(", ") }); return; }
    const use = found.slice(0, window.PA_CONFIG.maxAssets); F.store.set(HOLD, JSON.stringify(pos)); A.state.symbols = use; A.state.weights = Object.fromEntries(use.map((s) => [s, 100 / use.length])); A.state.pair = null;
    out.textContent = T("Imported {n} positions.", { n: use.length }) + (missing.length ? " " + T("Not on file: {list}.", { list: missing.slice(0, 12).join(", ") }) : "") + (found.length > use.length ? " " + T("Only the first {n} fit in the mix.", { n: use.length }) : "");
    A.buildWeights(); A.loadDataset("morph").then(() => { holdings(A.last); if (!$("holdings-apply").disabled) $("holdings-apply").click(); });
  }

  // ----------------------------------------------------------- all metrics
  function details(res) {
    const r = res.report, cols = ["Portfolio", ...r.assets], lv = level(), P2 = (v) => pct(v, 2), N2 = (v) => num(v), groups = [
      ["Return", [["cagr", T("Return a year (CAGR)"), P2], ["total_return", T("Total return"), P2], ["best_period", T("Best day"), P2], ["hit_rate", T("Positive days"), (v) => pct(v, 1)]]],
      ["Risk", [["volatility", T("Volatility"), P2], ["max_drawdown", T("Worst fall"), P2], ["var_historical", T("VaR {lv}%, historical", { lv }), P2], ["cvar_historical", T("CVaR {lv}%, historical", { lv }), P2], ["var_gaussian", T("VaR {lv}%, Gaussian", { lv }), P2], ["var_cornish_fisher", T("VaR {lv}%, Cornish-Fisher", { lv }), P2], ["worst_period", T("Worst day"), P2], ["skewness", T("Skewness"), N2], ["excess_kurtosis", T("Excess kurtosis"), N2]]],
      ["Risk-adjusted", [["sharpe", T("Sharpe ratio"), N2], ["sharpe_ci", T("Sharpe, 95% interval"), null], ["sortino", T("Sortino ratio"), N2], ["calmar", T("Calmar ratio"), N2]]]], bs = res.benchmarkSummary, withBench = bs && !r.assets.includes(res.benchmarkName), rows = [];
    const all = cols.map((c) => r.summary[c]).concat(withBench ? [bs] : []);
    for (const [g, list] of groups) { rows.push(el("tr", { class: "group" }, [el("th", { colspan: all.length + 1, scope: "rowgroup", text: T(g) })])); for (const [k, name, f] of list) rows.push(el("tr", null, [el("th", { scope: "row" }, [name + " ", A.infoButton(k === "sharpe_ci" ? "sharpe" : k)]), ...all.map((s) => td(f ? f(s[k]) : num(s.sharpe_low, 1) + " – " + num(s.sharpe_high, 1)))])); }
    if (r.benchmark) { rows.push(el("tr", { class: "group" }, [el("th", { colspan: all.length + 1, scope: "rowgroup", text: T("Against {bench}", { bench: res.benchmarkName }) })])); for (const [k, name, f] of [["beta", T("Beta"), N2], ["alpha", T("Alpha"), (v) => signed(v, 2)], ["tracking_error", T("Tracking error"), P2], ["information_ratio", T("Information ratio"), N2], ["bench_correlation", T("Correlation"), N2]]) rows.push(el("tr", null, [el("th", { scope: "row" }, [name + " ", A.infoButton(k)]), td(f(r.benchmark[k === "bench_correlation" ? "correlation" : k])), ...all.slice(1).map(() => td(""))])); }
    rows.push(el("tr", { class: "group" }, [el("th", { colspan: all.length + 1, scope: "rowgroup", text: T("Diversification") })]), el("tr", null, [el("th", { scope: "row" }, [T("Diversification ratio") + " ", A.infoButton("diversification_ratio")]), td(num(r.risk.diversification_ratio)), ...all.slice(1).map(() => td(""))]));
    table("metrics-table", [T("Metric"), T("Portfolio"), ...r.assets.map((a, j) => [key(A.assetColor(j)), a]), ...(withBench ? [res.benchmarkName] : [])], rows);
  }

  // ---------------------------------------------------------------- wiring
  const TABS = { overview, risk, optimize, backtest, stress, factors, projection, holdings, details };
  window.PASections = {
    init(app) {
      wave("monthly-table"); wave("corr-table");
      A = app; C = A.charts; const plot = (id, opts) => { C[id] = new Kit.Plot($(id), opts || {}); }, rows = (id, opts) => { C[id] = new Kit.Rows($(id), opts || {}); };
      rows("chart-risk", { legend: $("legend-risk") }); plot("chart-dist", { legend: $("legend-dist") }); plot("chart-var", { time: true, legend: $("legend-var") }); plot("chart-rolling", { time: true, legend: $("legend-rolling") });
      plot("chart-frontier", { legend: $("legend-frontier") }); plot("chart-map", { legend: $("legend-map") }); rows("chart-bl", { legend: $("legend-bl") });
      plot("chart-bt", { time: true, legend: $("legend-bt") }); rows("chart-ci"); plot("chart-bt-weights", { time: true, legend: $("legend-btw") });
      rows("chart-stress", { legend: $("legend-stress") }); plot("chart-path", {}); rows("chart-factors", { legend: $("legend-factors") }); plot("chart-mc", { legend: $("legend-mc") });
      const on = (id, fn, ev = "change") => $(id).addEventListener(ev, () => { if (A.last) fn($(id).value); });
      on("var-model", () => varModels(A.last, "morph")); for (const b of $("rolling-view").children) b.addEventListener("click", () => { A.state.roll = b.dataset.roll; if (A.last) rolling(A.last, "morph"); });
      for (const id of ["bt-lookback", "bt-rebalance", "bt-cost"]) on(id, () => backtest(A.last, "morph")); on("factor-region", () => factors(A.last, "morph"));
      on("risk-dial", (v) => { dial = Number(v) / 100; frontierChart(A.last, "none"); }, "input"); $("frontier-reset").addEventListener("click", () => C["chart-frontier"].resetView());
      $("bl-add").addEventListener("click", () => { if (!A.last) return; const a = A.last.report.assets; viewList.push({ type: "absolute", asset: a[Math.min(viewList.length, a.length - 1)], versus: a[1] || a[0], value: 0.08, confidence: 0.5 }); views(A.last, "morph"); }); on("bl-ref", () => views(A.last, "morph")); on("bl-delta", () => views(A.last, "morph"));
      on("mc-amount", (v) => A.setAmount(Number(v) || 0)); on("mc-years", (v) => { A.state.mc.years = Number(v); projection(A.last, "reveal"); A.writeHash(); });
      on("mc-monthly", A.setMonthly); on("mc-goal", (v) => { A.state.mc.goal = Number(v) > 0 ? Number(v) : null; $("mc-goal").blur(); projection(A.last, "morph"); A.writeHash(); }); on("mc-block", (v) => { A.state.mc.block = Number(v); projection(A.last, "morph"); });
      on("mc-return", (v) => { A.state.mc.ret = Number(v) / 100; projection(A.last, "none"); }, "input"); $("mc-history").addEventListener("click", () => { A.state.mc.ret = null; $("mc-return").blur(); if (A.last) projection(A.last, "morph"); }); $("mc-play").addEventListener("click", () => { A.state.mc.seed++; if (A.last) projection(A.last, "reveal"); });
      $("positions-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) f.text().then(importPositions).catch((err) => { $("import-note").hidden = false; $("import-note").textContent = T(err.message); }); e.target.value = ""; });
    },
    /* Returns a promise when the tab has to wait for a file. */
    render(tab, res, how) { return TABS[tab](res, how); },
    /* While a period is being dragged: only what can keep up. */
    live(tab, res) { if (tab === "risk") { contributions(res, "none"); rolling(res, "none"); } },
    translated() { /* every text is rebuilt at the next render */ },
    parsePositions
  };
})();

/*
 * Portfolio Analyzer - application shell: state, controls, live data and the first screen.
 *   engine.js, models.js  calculations (the Python package, function by function)
 *   live.js               market data from the `data` branch
 *   kit.js                interactive charts
 *   sections.js           the tabs below the first screen
 *   guide.js              the explanation of each chart, on the chart
 *   gaps.js               the window that opens when data are missing
 *   i18n.js, lang/        languages
 *
 * One idea holds the page together: the period on the timeline is the period of
 * every number. Zooming a chart, dragging the timeline or clicking a crisis all do
 * the same thing, they change that period.
 * The second idea: a change of the mix always shows what it changed, and can be undone.
 */
(function () {
  "use strict";
  const E = window.PAEngine, M = window.PAModels, L = window.PALive, F = window.PAF, Kit = window.PAKit, I = window.PAI18n, S = window.PASections, Guide = window.PAGuide, Gaps = window.PAGaps, CFG = window.PA_CONFIG;
  const { $, el, icon, pct, num, money, date } = F, T = I.T;
  const TABS = ["overview", "risk", "optimize", "backtest", "stress", "factors", "projection", "holdings", "details"];
  const PERIODS = { "1Y": 1, "3Y": 3, "5Y": 5, "10Y": 10, "20Y": 20, MAX: 0 };
  const MIN_DAYS = 20;
  /* Two views of the same page. The simple one leaves out what needs a finance course (class "adv" in index.html). */
  const SIMPLE_TABS = ["overview", "risk", "stress", "projection"];
  const simple = () => document.documentElement.dataset.view === "simple", tabsNow = () => (simple() ? SIMPLE_TABS : TABS);
  const phone = () => matchMedia("(max-width: 700px)").matches; // one part of the page at a time, with a bar at the bottom

  const state = {
    mode: "loading", // live | file | sample
    symbols: [], weights: {}, base: "USD", benchmark: "",
    period: "10Y", start: null, end: null,
    rebalance: "monthly", rf: 0.02, level: 0.95, window: 126, cap: 1, estimator: "ledoit_wolf",
    view: "growth", log: false, tab: "overview", roll: "vol", pair: null, compare: null,
    amount: 10000, monthly: 0, real: false, // the plan: at the start, every month, in today's money
    mc: { years: 10, block: 20, ret: null, seed: 11, goal: null }, fileName: "",
    before: null // the mix before the last change: { symbols, weights }
  };
  const AMOUNT = [1, 1e9];
  const cash = (v) => F.cash(v, dataset ? dataset.base : "");
  let inflation = null; // consumer prices by currency
  let dataset = null, last = null, version = 0, renderVersion = 0, lastCheck = 0, timeline, stage;
  const rendered = {}, periodHistory = [], frontierCache = { key: "" };

  // ---------------------------------------------------------- info points
  const info = (key) => Object.assign({}, window.PA_INFO[key], I.info()[key] || {});
  const popover = $("popover"); let openButton = null;
  function infoButton(key) {
    const b = el("button", { type: "button", class: "info", text: "i", "aria-label": T("About: {title}", { title: info(key).title || key }), "aria-expanded": "false" });
    b.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); if (openButton === b) closePopover(); else openPopover(b, key); });
    return b;
  }
  function openPopover(button, key) {
    const item = info(key); closePopover(); popover.textContent = "";
    const mine = last ? personal(key) : null;
    popover.append(el("h3", { text: item.title }), mine ? el("p", { class: "mine" }, mine) : "", el("p", { text: item.what }), el("p", { class: "formula", text: item.formula }), el("p", { text: item.read }));
    popover.setAttribute("aria-label", item.title); popover.hidden = false;
    const r = button.getBoundingClientRect(), w = popover.offsetWidth, h = popover.offsetHeight, vw = document.documentElement.clientWidth;
    popover.style.left = Math.min(Math.max(12, r.left - 12), vw - w - 12) + scrollX + "px";
    popover.style.top = (r.bottom + h + 16 > innerHeight && r.top - h - 8 > 0 ? r.top - h - 8 : r.bottom + 8) + scrollY + "px";
    button.setAttribute("aria-expanded", "true"); openButton = button;
  }
  /* What a number means for this portfolio, with the amount invested. */
  function personal(key) {
    const r = last.report, p = r.summary.Portfolio, a = state.amount, b = (text) => el("b", { text }), n = Math.round(1 / (1 - state.level)), bench = last.benchmarkName, d = r.drawdown;
    const total = { amount: b(cash(a)), value: b(cash(a * (1 + p.total_return))), start: date(r.period.start), end: date(r.period.end) };
    switch (key) {
      case "total_return": return I.rich("{amount} on {start} became {value} on {end}.", total);
      case "cagr": if (last.level) { const l = last.level, up = l[l.length - 1] / l[0] - 1; return [...I.rich("{amount} on {start} became {value} on {end}.", total), " ", ...I.rich("In the meantime prices rose by {p}, so in what money can buy the portfolio made {r} a year.", { p: b(pct(up, 0)), r: b(F.signed(moneyOf(r._series.returns, p).cagr, 1)) })]; }
        return [...I.rich("{amount} on {start} became {value} on {end}.", total), ...(p.cagr > 0.01 ? [" ", ...I.rich("At this pace the money doubles in about {n} years.", { n: b(num(Math.log(2) / Math.log(1 + p.cagr), 0)) })] : [])];
      case "volatility": return I.rich("If the future were like the past, two years out of three would end between {lo} and {hi}.", { lo: b(F.signed(p.cagr - p.volatility, 0)), hi: b(F.signed(p.cagr + p.volatility, 0)) });
      case "sharpe": return p.sharpe_low > 0 ? I.rich("The whole interval, from {lo} to {hi}, is above zero: the portfolio paid more than cash, and that is hard to explain with luck alone.", { lo: b(num(p.sharpe_low, 1)), hi: b(num(p.sharpe_high, 1)) }) : I.rich("The interval, from {lo} to {hi}, includes zero: this history is too short to tell the result from luck.", { lo: b(num(p.sharpe_low, 1)), hi: b(num(p.sharpe_high, 1)) });
      case "max_drawdown": { const w = E.wealth(r._series.returns), at = (x) => w[Math.max(0, last.data.dates.indexOf(x))] * a; return d.max_drawdown < -0.0005 ? I.rich("The portfolio went from {a} on {peak} to {b} on {trough}.", { a: b(cash(at(d.peak))), b: b(cash(at(d.trough))), peak: date(d.peak), trough: date(d.trough) }) : null; }
      case "var_historical": return I.rich("With {amount} invested, one day in {n} costs more than {loss}.", { amount: b(cash(a)), n, loss: b(cash(a * Math.max(0, p.var_historical))) });
      case "cvar_historical": return I.rich("With {amount} invested, the worst {p} of days cost {loss} on average.", { amount: b(cash(a)), p: pct(1 - state.level, 0), loss: b(cash(a * Math.max(0, p.cvar_historical))) });
      case "beta": return r.benchmark ? I.rich("When {bench} loses 10%, this portfolio tends to move by {v}.", { bench, v: b(F.signed(-0.1 * r.benchmark.beta, 1)) }) : null;
      case "alpha": return r.benchmark ? I.rich(r.benchmark.alpha >= 0 ? "Beyond what its ties with {bench} explain, the portfolio earned {v} a year: {money} on {amount}." : "Compared with what its ties with {bench} explain, the portfolio lost {v} a year: {money} on {amount}.", { bench, v: b(pct(Math.abs(r.benchmark.alpha), 1)), money: b(cash(Math.abs(r.benchmark.alpha) * a)), amount: cash(a) }) : null;
      case "diversification_ratio": return state.symbols.length > 1 ? I.rich("Taken one by one, your assets swing on average {v} times as much as the mix.", { v: b(num(r.risk.diversification_ratio, 1)) }) : null;
      default: return null;
    }
  }
  function closePopover() { popover.hidden = true; if (openButton) openButton.setAttribute("aria-expanded", "false"); openButton = null; }
  document.addEventListener("click", (e) => {
    if (openButton && !popover.contains(e.target)) closePopover();
    for (const menu of document.querySelectorAll("details.menu")) if (menu.open && (!menu.contains(e.target) || e.target.closest(".menu-item"))) menu.open = false;
  });
  /* The main chart takes the height that is left, so chart and timeline fit in the first screen. */
  function fitStage() {
    const host = $("chart-growth"), panel = $("display").getBoundingClientRect(), line = $("timeline").getBoundingClientRect();
    if (innerWidth <= 900 || !panel.width) { host.style.height = ""; return; }
    const others = line.bottom + scrollY - host.clientHeight + 14;
    host.style.height = Math.round(Math.max(208, Math.min(460, innerHeight - others))) + "px";
  }
  function buildExamples() {
    const box = $("examples-list"), ok = new Set(universe().map((a) => a.symbol)); box.textContent = "";
    for (const ex of CFG.examples) {
      if (!Object.keys(ex.weights).every((s) => ok.has(s))) continue;
      box.append(el("button", { type: "button", class: "menu-item", onclick: () => loadExample(ex) }, [el("strong", { text: T(ex.name) }), el("small", { text: Object.keys(ex.weights).map((s) => F.num(ex.weights[s], ex.weights[s] % 1 ? 1 : 0) + "% " + s).join(", ") })]));
    }
  }
  function loadExample(ex) {
    rememberMix(); state.weights = Object.assign({}, ex.weights); state.symbols = Object.keys(ex.weights); state.pair = null; markPreset(null);
    buildWeights(); loadDataset("morph"); toast(T("Loaded: {name}", { name: T(ex.name) }));
  }
  /* What the chart can do: a line that leaves after a few seconds, and for good once the chart has been used. */
  function gestureHint() {
    const hint = $("gesture-hint"), host = $("chart-growth"); if (F.store.get("pa-hint")) return;
    hint.textContent = matchMedia("(pointer: coarse)").matches ? T("Touch the chart to read it, pinch to zoom.") : T("Drag on the chart to measure between two dates. Ctrl and wheel to zoom."); hint.hidden = false;
    const hide = () => { hint.hidden = true; }; setTimeout(hide, 9000); document.addEventListener("pointerdown", hide, { once: true });
    const done = () => { F.store.set("pa-hint", "1"); hide(); host.removeEventListener("pointerdown", done); host.removeEventListener("wheel", wheel); }, wheel = (e) => { if (e.ctrlKey || e.metaKey) done(); };
    host.addEventListener("pointerdown", done); host.addEventListener("wheel", wheel, { passive: true });
  }
  function fillInfo(root) { for (const s of (root || document).querySelectorAll(".info-slot[data-info]")) { s.textContent = ""; s.append(infoButton(s.dataset.info)); } }

  function toast(text) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, Math.max(3200, text.length * 65)); }
  function showError(err) { $("data-error").textContent = err ? T(err.message || String(err)) : ""; $("data-error").hidden = !err; }

  // ----------------------------------------------------------------- link
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1)), out = {};
    const mix = (text) => { const w = {}; for (const part of text.split(",").slice(0, CFG.maxAssets)) { const i = part.lastIndexOf(":"), v = i > 0 ? Number(part.slice(i + 1)) : NaN, s = (i > 0 ? part.slice(0, i) : part).trim(); if (s) w[s] = Number.isFinite(v) && v >= 0 ? v : 10; } return w; };
    if (h.get("p")) out.weights = mix(h.get("p"));
    if (h.get("cmp")) out.compare = mix(h.get("cmp"));
    if (h.has("b")) out.benchmark = h.get("b");
    if (h.has("c")) out.base = h.get("c") === "local" ? null : h.get("c");
    if (h.get("r") in PERIODS) out.period = h.get("r");
    if (/^\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d$/.test(h.get("r") || "")) { out.period = "custom";[out.start, out.end] = h.get("r").split("_"); }
    if (["daily", "monthly", "quarterly", "none"].includes(h.get("rb"))) out.rebalance = h.get("rb");
    const n = (k, lo, hi, f) => { const v = Number(h.get(k)); if (h.has(k) && Number.isFinite(v)) out[f] = Math.min(hi, Math.max(lo, v)); };
    n("rf", -5, 20, "rf"); if (out.rf !== undefined) out.rf /= 100;
    n("cap", 1, 100, "cap"); if (out.cap !== undefined) out.cap /= 100;
    if (["90", "95", "99"].includes(h.get("v"))) out.level = Number(h.get("v")) / 100;
    if (["63", "126", "252"].includes(h.get("w"))) out.window = Number(h.get("w"));
    if (TABS.includes(h.get("t"))) out.tab = h.get("t");
    if (["growth", "drawdown", "relative"].includes(h.get("s"))) out.view = h.get("s");
    if (h.has("cov")) out.estimator = h.get("cov") === "sample" ? "sample" : "ledoit_wolf";
    n("a", AMOUNT[0], AMOUNT[1], "amount"); n("y", 1, 20, "years"); n("mo", 0, AMOUNT[1], "monthly"); if (h.get("i") === "1") out.real = true; n("g", 1, 1e12, "goal");
    if (h.get("l") in I.LANGS) out.lang = h.get("l");
    if (h.get("x") === "1" || h.get("cmp") || (out.tab && !SIMPLE_TABS.includes(out.tab)) || out.view === "relative") out.full = true; // a link to something that only the full view has
    return out;
  }
  function writeHash() {
    if (state.mode !== "live") return;
    const r1 = (v) => Math.round(v * 10) / 10, mix = (w) => Object.keys(w).map((s) => s + ":" + r1(w[s])).join(",");
    const w = {}; for (const s of state.symbols) w[s] = state.weights[s];
    let q = `p=${mix(w)}&b=${state.benchmark}&c=${state.base || "local"}&r=${state.period === "custom" ? state.start + "_" + state.end : state.period}&rb=${state.rebalance}&rf=${Math.round(state.rf * 1e4) / 100}` +
      `&v=${Math.round(state.level * 100)}&w=${state.window}&cap=${Math.round(state.cap * 100)}&cov=${state.estimator === "sample" ? "sample" : "lw"}&s=${state.view}&t=${state.tab}`;
    if (state.amount !== 10000) q += "&a=" + state.amount; if (state.mc.years !== 10) q += "&y=" + state.mc.years; if (state.monthly) q += "&mo=" + state.monthly; if (state.real) q += "&i=1"; if (state.mc.goal) q += "&g=" + state.mc.goal;
    if (state.compare) q += "&cmp=" + mix(state.compare); if (!simple()) q += "&x=1";
    if (location.hash.slice(1) !== q) history.replaceState(null, "", "#" + q);
  }

  // -------------------------------------------------------------- startup
  function start() {
    const hs = readHash(); document.documentElement.dataset.view = hs.full || F.store.get("pa-view") === "full" ? "full" : "simple";
    I.set(hs.lang || I.preferred(F.store.get("pa-lang"))).then(() => {
      stage = new Kit.Plot($("chart-growth"), { time: true, legend: $("legend-growth") });
      timeline = new Kit.Timeline($("timeline"), { onInput: (r) => setRange(r, true), onChange: () => settle(), onEvent: (ev) => showDates(ev.start, ev.end) });
      S.init(A); Guide.init(A); Gaps.init(A); buildTools(); translated(); bindControls();
      window.PAApp = { last: () => last, state, stage, charts }; // for tests and the curious
      stage.loading(true);
      L.loadManifest().then((m) => startLive(m, hs)).catch((err) => {
        console.warn("Live data unavailable:", err);
        startSample("Live prices are not available right now, so this page shows simulated ones.");
      });
    });
  }
  const universe = () => (L.manifest() ? L.manifest().assets.filter((a) => a.status !== "error" && a.points) : []);

  function startLive(m, hs) {
    state.mode = "live"; lastCheck = Date.now();
    const lost = []; // what the link asks for and is not on file
    for (const x of [...Object.keys(hs.weights || {}), ...Object.keys(hs.compare || {}), hs.benchmark || ""]) if (x && !universe().some((a) => a.symbol === x) && !lost.includes(x)) lost.push(x);
    const ok = new Set(universe().map((a) => a.symbol)), keep = (w) => Object.fromEntries(Object.entries(w || {}).filter(([s]) => ok.has(s)));
    let w = keep(hs.weights); if (!Object.keys(w).length) w = keep(m.default_portfolio);
    state.weights = w; state.symbols = Object.keys(w);
    state.benchmark = hs.benchmark !== undefined ? (ok.has(hs.benchmark) ? hs.benchmark : "") : ok.has(m.default_benchmark) ? m.default_benchmark : "";
    for (const k of ["base", "period", "start", "end", "rebalance", "rf", "level", "window", "cap", "tab", "estimator", "view", "amount", "monthly", "real"]) if (hs[k] !== undefined) state[k] = hs[k];
    if ([1, 3, 5, 10, 20].includes(hs.years)) state.mc.years = hs.years; if (hs.goal) state.mc.goal = hs.goal; if (!state.base) state.real = false;
    const cmp = keep(hs.compare); state.compare = Object.keys(cmp).length ? cmp : null;
    document.body.className = "mode-live"; $("dev-banner").hidden = !m.simulated;
    syncControls(); showTab(state.tab, true); renderStatus(); renderMarkets(); buildBenchmark(); buildWeights(); buildExamples();
    loadDataset("reveal").then(() => { if (lost.length) Gaps.fromLink(lost); });
    L.inflation().then((d) => { inflation = d; if (state.real) planChanged(); }).catch((err) => { console.warn("Inflation unavailable:", err); if (state.real) { setReal(false); Gaps.noInflation(); } });
    setInterval(checkUpdate, CFG.pollMinutes * 60000); setInterval(renderStatus, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - lastCheck > 60000) checkUpdate(); });
  }
  let noticeKey = "";
  function startSample(message) { noticeKey = message; $("notice").textContent = T(message); $("notice").hidden = false; useFileData(E.parseCSV(window.PA_SAMPLE_CSV), "", "sample"); Gaps.noPrices(); }
  function useFileData(parsed, name, mode) {
    state.mode = mode; state.fileName = name; state.symbols = parsed.assets.slice(); state.weights = {}; for (const a of parsed.assets) state.weights[a] = 100 / parsed.assets.length;
    state.benchmark = ""; state.compare = null; state.before = null; mixHistory.length = 0; state.pair = null; state.period = "MAX"; periodHistory.length = 0;
    state.real = false; dataset = { data: parsed, benchmarkPrices: null, benchmark: null, currencies: {}, base: null }; version++;
    document.body.className = "mode-" + mode; $("markets").hidden = true;
    syncControls(); showTab(state.tab, true); renderStatus(); buildBenchmark(); buildWeights(); compute("reveal");
  }

  function loadDataset(how) {
    const v = ++version; $("stage").classList.add("busy");
    const extra = [...new Set([...Object.keys(state.compare || {}), ...(state.before ? state.before.symbols : [])])].filter((s) => !state.symbols.includes(s));
    return L.buildDataset(state.symbols, { base: state.base, benchmark: state.benchmark || null, extra }).then((ds) => {
      if (v !== version) return;
      if (ds.data.dates.length < 3) throw new Error("These assets have no dates in common.");
      dataset = ds; showError(null); buildQuotes(); compute(how);
    }).catch((err) => { if (v !== version) return; if (err.symbol) { console.warn(err); showError(null); Gaps.failed(err.symbol, how); } else showError(err); }).then(() => { if (v === version) $("stage").classList.remove("busy"); });
  }
  function checkUpdate() {
    if (state.mode !== "live") return;
    lastCheck = Date.now(); const before = (L.manifest() || {}).updated_at;
    L.loadManifest().then((m) => { renderStatus(); if (m.updated_at !== before) { renderMarkets(); loadDataset("morph").then(() => toast(T("New prices loaded"))); } }).catch(() => { /* keep the last data */ });
  }
  /* The button at the top: the same check, now, and it always says how it went. */
  function refresh() {
    const b = $("refresh"); if (b.disabled) return; if (state.mode !== "live") { location.reload(); return; } // on simulated prices: start again
    b.disabled = true; b.classList.add("turning"); lastCheck = Date.now(); const before = L.manifest().updated_at, pause = new Promise((ok) => setTimeout(ok, 700)); // long enough to be seen
    Promise.all([L.loadManifest(true), pause]).then(([m]) => {
      renderStatus(); if (m.updated_at === before) { toast(T("You already have the latest prices, from {ago}. New ones arrive several times a day.", { ago: pricesAge().ago })); return null; }
      renderMarkets(); return loadDataset("morph").then(() => toast(T("New prices loaded")));
    }).catch((err) => { console.warn("Refresh:", err); Gaps.noRefresh(pricesAge().ago, refresh); }).then(() => { b.disabled = false; b.classList.remove("turning"); });
  }

  // --------------------------------------------------------------- period
  const lowerBound = (d, x) => { let a = 0, b = d.length; while (a < b) { const m = (a + b) >> 1; if (d[m] < x) a = m + 1; else b = m; } return a; };
  function rangeOf() {
    const d = dataset.data.dates, n = d.length; let a = 0, b = n - 1;
    if (state.period === "custom") { a = Math.min(lowerBound(d, state.start), n - 1); b = lowerBound(d, state.end); if (b >= n || d[b] > state.end) b--; }
    else if (PERIODS[state.period]) { const t = new Date(d[n - 1] + "T00:00:00Z"); t.setUTCFullYear(t.getUTCFullYear() - PERIODS[state.period]); a = lowerBound(d, t.toISOString().slice(0, 10)); }
    const min = Math.min(MIN_DAYS, n - 1);
    b = Math.max(0, Math.min(n - 1, b)); if (b - a < min) { b = Math.min(n - 1, a + min); a = Math.max(0, b - min); }
    return [a, b];
  }
  let settled = null; // the last period that was not part of a movement
  function remember() { if (settled) { periodHistory.push(settled); if (periodHistory.length > 30) periodHistory.shift(); } }
  function setRange([a, b], live) { const d = dataset.data.dates; state.period = "custom"; state.start = d[a]; state.end = d[b]; if (live) liveCompute(); else { remember(); compute("morph"); } }
  function settle() { remember(); compute("none"); }
  function showDates(from, to) { if (phone()) goTo("chart"); const d = dataset.data.dates; let a = Math.max(0, Math.min(d.length - 1, lowerBound(d, from))), b = lowerBound(d, to); if (b >= d.length || d[b] > to) b--; if (b - a < MIN_DAYS) b = Math.min(d.length - 1, a + MIN_DAYS); setRange([a, b]); $("stage-chart").scrollIntoView({ block: "nearest", behavior: F.reducedMotion ? "auto" : "smooth" }); }
  function setPeriod(p) { remember(); state.period = p; compute("morph"); const g = shortHistory(); if (g) toast(T("{asset} has prices only from {month}", { asset: g.asset, month: F.month(g.from) })); }
  /* The asset that keeps the analysis from going back as far as asked, if there is one. */
  function shortHistory(years) {
    const y = years === undefined ? PERIODS[state.period] : years, fd = dataset && dataset.firstDates; if (!fd || !y) return null;
    const d = dataset.data.dates, t = new Date(d[d.length - 1] + "T00:00:00Z"); t.setUTCFullYear(t.getUTCFullYear() - y); t.setUTCDate(t.getUTCDate() + 10); const from = d[0];
    if (from <= t.toISOString().slice(0, 10)) return null; const asset = state.symbols.reduce((x, s) => (!x || fd[s] > fd[x] ? s : x), null); return asset ? { asset, from: fd[asset] } : null;
  }
  function gesture(factor, at, shift, from, to) {
    const n = dataset.data.dates.length, d = dataset.data.dates, i0 = from === undefined ? last.range[0] : lowerBound(d, from), i1 = to === undefined ? last.range[1] : lowerBound(d, to), len = i1 - i0;
    const size = Math.round(Math.min(n - 1, Math.max(Math.min(MIN_DAYS, n - 1), len * factor))), anchor = i0 + at * len + shift * len;
    const a = Math.round(Math.max(0, Math.min(n - 1 - size, anchor - at * size))); setRange([a, a + size], true);
  }
  /* Navigation shared by every chart with dates on the x axis. */
  function nav(dates) {
    const lastDay = dates[dates.length - 1];
    return { onGesture: (f, at, sh) => gesture(f, at, sh, dates[0], lastDay), onGestureEnd: settle, onReset: () => setPeriod(state.mode === "live" ? "10Y" : "MAX"), onSelect: (a, b) => showDates(dates[a], dates[b]) };
  }
  let liveFrame = 0;
  function liveCompute() { if (!liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; compute("none", true); }); }

  // ------------------------------------------------------------- analysis
  const activeWeights = () => { const w = {}; let any = false; for (const s of state.symbols) { w[s] = state.weights[s]; if (w[s] > 0) any = true; } if (!any) for (const s of state.symbols) w[s] = 1; return w; };
  function compute(how, live) {
    if (!dataset) return;
    try {
      const full = dataset.data, [i0, i1] = rangeOf(), n = full.assets.length;
      if (i1 - i0 < 2) throw new Error("Not enough dates in this period.");
      const data = { assets: full.assets, dates: full.dates.slice(i0, i1 + 1), prices: full.prices.slice(i0, i1 + 1) };
      let bp = dataset.benchmarkPrices ? dataset.benchmarkPrices.slice(i0, i1 + 1) : null, bench = state.benchmark || null;
      if (bp && !(bp[0] > 0)) bp = bench = null; // the period starts before the benchmark does
      const weights = activeWeights(), cap = Math.max(state.cap, Math.ceil(100 / n) / 100);
      const report = E.analyze(data, { weights, rebalance: state.rebalance, rf: state.rf, level: state.level, benchmark: bench, benchmarkPrices: bp, maxWeight: cap, estimator: state.estimator, light: !!live });
      const s = report._series, target = E.normalizeWeights(weights, full.assets);
      const sim = E.simulate(full, target, state.rebalance); // the whole history, for the timeline and the rolling charts
      last = { report, data, range: [i0, i1], cap, full: { returns: sim.returns, dates: sim.dates, P: E.periodsPerYear(full.dates) }, opt: { mu: s.moments.mu, cov: s.optCov }, shrinkage: report.expected.shrinkage,
        benchmarkName: bench, benchmarkSummary: s.benchmarkReturns ? E.summary(s.benchmarkReturns, state.rf, state.level, s.P) : null, compare: null };
      if (state.compare) last.compare = otherMix(state.compare, data, i0, i1);
      last.level = levelOf(data.dates); last.plan = E.plan(E.wealth(s.returns), data.dates, state.amount, state.monthly, last.level);
      last.before = state.before ? otherMix(state.before.weights, data, i0, i1) : null;
      showError(null); render(how, live);
      if (!live) {
        settled = { period: state.period, start: state.start, end: state.end }; writeHash();
        if (!document.body.classList.contains("ready")) { document.body.classList.add("ready"); fitStage(); setTimeout(gestureHint, 1600); }
      }
    } catch (err) { console.error(err); showError(err); }
  }
  /* Frontier and random portfolios are only needed on the Optimize tab. */
  function frontier() {
    const r = last.report, s = r._series, key = [r.assets, r.period.start, r.period.end, last.cap, state.rf, state.estimator, dataset.base].join("|");
    if (frontierCache.key !== key) {
      frontierCache.key = key; frontierCache.line = E.frontier(last.opt.mu, last.opt.cov, last.cap, s.rfA, 160);
      frontierCache.cloud = E.randomPortfolios(r.assets.length, 1800, 42, last.cap).map((w) => Object.assign(E.portfolioStats(w, last.opt.mu, last.opt.cov, s.rfA), { weights: w }));
    }
    return frontierCache;
  }
  /* The same period with other weights: the pinned mix, or the mix before the last change. */
  const mixMemo = new Map();
  function otherMix(weights, data, i0, i1) {
    const full = dataset.data, syms = Object.keys(weights), key = [version, i0, i1, state.rebalance, state.rf, state.level, syms.map((s) => s + ":" + weights[s])].join("|");
    if (mixMemo.has(key)) return mixMemo.get(key); if (mixMemo.size > 6) mixMemo.clear();
    const cols = syms.map((s) => { const j = full.assets.indexOf(s); return j > -1 ? full.prices.slice(i0, i1 + 1).map((r) => r[j]) : dataset.extraPrices && dataset.extraPrices[s] ? dataset.extraPrices[s].slice(i0, i1 + 1) : null; });
    if (cols.some((c) => !c)) return null;
    const d = { assets: syms, dates: data.dates, prices: data.dates.map((_, t) => cols.map((c) => c[t])) }, target = E.normalizeWeights(weights, syms), sim = E.simulate(d, target, state.rebalance);
    const out = { returns: sim.returns, summary: E.summary(sim.returns, state.rf, state.level, last.report._series.P), weights: target, assets: syms }; mixMemo.set(key, out); return out;
  }

  // --------------------------------------------------------------- money
  /* Consumer prices on each day relative to today's, or null when the page shows the money of each day. */
  function levelOf(dates) { const s = state.real && inflation && dataset.base && inflation.series[dataset.base]; return s ? E.priceLevel(s, dates) : null; }
  /* The plan with other returns: its final value, and its rates net of inflation when that is on. */
  function moneyOf(returns, summary) {
    const p = E.plan(E.wealth(returns), last.data.dates, state.amount, state.monthly, last.level), n = p.value.length - 1, l = last.level, k = l ? l[0] / l[n] : 1, years = F.daysBetween(last.data.dates[0], last.data.dates[n]) / 365.25;
    return { value: p.value, final: p.value[n], paid: p.paid[n], total: (1 + summary.total_return) * k - 1, cagr: (1 + summary.cagr) * k ** (1 / years) - 1 };
  }
  function setMonthly(v) { v = Math.min(AMOUNT[1], Math.max(0, Number(v) || 0)); state.monthly = v; $("plan-monthly").value = $("mc-monthly").value = v; planChanged(); }
  function setBase(v) { state.base = v === "local" ? null : v; $("base-currency").value = v; if (state.real && !(inflation && inflation.series[v])) { state.real = false; $("real-money").checked = false; } return loadDataset("morph"); }
  /* Consumer prices: how much they rose a year, on average over the last ten, in the currency of the page. */
  function inflationPace() { const s = inflation && dataset.base && inflation.series[dataset.base]; if (!s) return null; const x = s.index, n = Math.min(120, x.length - 1); return (x[x.length - 1] / x[x.length - 1 - n]) ** (12 / n) - 1; }
  function setReal(on) {
    if (on && !dataset.base) { $("real-money").checked = false; Gaps.noCurrency(); return; }
    if (on && !inflation) { $("real-money").checked = false; L.inflation().then((d) => { inflation = d; setReal(true); }).catch(() => Gaps.noInflation()); return; } // a second try, on request
    if (on && !inflation.series[dataset.base]) { $("real-money").checked = false; Gaps.noInflation(); return; }
    state.real = on; $("real-money").checked = on; planChanged();
  }
  function planChanged() { if (!last) return; last.level = levelOf(last.data.dates); last.plan = E.plan(E.wealth(last.report._series.returns), last.data.dates, state.amount, state.monthly, last.level); render("morph"); fitStage(); writeHash(); }

  // -------------------------------------------------------------- render
  function render(how, live) {
    renderVersion++;
    renderSentence(); renderStage(how); renderChange(); renderTimeline(live, how); renderKpis(live); markPeriod();
    if (live) S.live(state.tab, last); else if (rendered[state.tab] === undefined) openTab(state.tab); else renderTab(state.tab, how);
  }
  const chartsIn = (tab) => Object.keys(charts).filter((id) => $("tab-" + tab).contains($(id))).map((id) => charts[id]);
  function renderTab(tab, how) {
    if (!last) return; rendered[tab] = renderVersion; const mine = renderVersion;
    Promise.resolve(S.render(tab, last, how || "morph")).then(() => { if (rendered[tab] === mine) for (const c of chartsIn(tab)) c.loading(false); });
  }
  /* The first time a tab is needed: show that its charts are coming, let the browser paint, then compute. */
  function openTab(tab) {
    for (const c of chartsIn(tab)) c.loading(true);
    requestAnimationFrame(() => setTimeout(() => { if (state.tab === tab && last && rendered[tab] !== renderVersion) renderTab(tab, "reveal"); }, 0));
  }
  /* From one view to the other: same mix, same dates, more or less of the page. */
  function setView(v) {
    F.store.set("pa-view", v); if (v === document.documentElement.dataset.view) return; Guide.close();
    smoothly(() => {
      document.documentElement.dataset.view = v; if (v === "simple") { state.log = $("log-scale").checked = false; if (state.view === "relative") state.view = "growth"; }
      viewTexts(); if (!last) return; if (!tabsNow().includes(state.tab)) state.tab = "overview"; showTab(state.tab, true); render("none"); fitStage(); writeHash();
    });
  }
  /* Titles that have a plainer version for the simple view. */
  function viewTexts() {
    for (const n of document.querySelectorAll("[data-simple]")) n.textContent = T(simple() ? n.dataset.simple : n._t);
    for (const b of document.querySelectorAll(".views [data-view-mode]")) b.setAttribute("aria-pressed", String(b.dataset.viewMode === document.documentElement.dataset.view));
  }
  /* On a phone the page has three parts, one at a time; each keeps its own scroll. */
  const places = {};
  function goTo(part) {
    const b = document.body, was = b.dataset.screen; if (was === part) { scrollTo({ top: 0, behavior: F.reducedMotion ? "auto" : "smooth" }); return; } Guide.close(); closePopover();
    places[was] = scrollY; b.dataset.screen = part; for (const n of $("dock").children) if (n.dataset.go === part) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current");
    scrollTo(0, part === "chart" ? 0 : places[part] || 0); if (last) { renderSentence(); buildQuotes(); } // small charts are drawn only where they can be seen
  }
  function showTab(tab, quiet) {
    if (tab !== state.tab) Guide.close();
    state.tab = tabsNow().includes(tab) ? tab : "overview";
    for (const t of TABS) { const on = t === state.tab, b = $("tabbtn-" + t); $("tab-" + t).hidden = !on; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; if (on) { const box = $("tabs"); box.scrollLeft = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2; } }
    if (!quiet) writeHash();
    if (rendered[state.tab] !== renderVersion) openTab(state.tab);
  }

  /* A click on a tab puts the tabs at the top of the window, so its first chart is on screen. */
  function tabsToTop() { scrollTo({ top: Math.round($("kpis").getBoundingClientRect().bottom + scrollY), behavior: F.reducedMotion ? "auto" : "smooth" }); }

  const isPriceIndex = (s) => { const a = L.asset(s); return !!a && a.type === "index"; };
  /* The amount in the headline is a control: a click turns it into a field. */
  function amountNode() {
    return el("button", { type: "button", class: "amount", text: cash(state.amount), title: T("Change the amount"), "aria-label": T("Change the amount") + ": " + cash(state.amount), onclick: (e) => {
      const input = el("input", { type: "text", class: "amount-input", inputmode: "decimal", value: String(state.amount), style: `width:${String(state.amount).length + 2.5}ch`, "aria-label": T("Amount invested") }); let done = false;
      const end = (keep) => { if (done) return; done = true; const v = keep ? parseAmount(input.value) : null; if (v) setAmount(v); renderSentence(true); };
      input.addEventListener("keydown", (k) => { if (k.key === "Enter") end(true); else if (k.key === "Escape") end(false); else return; k.preventDefault(); k.stopPropagation(); $("hero-sentence").querySelector(".amount").focus(); }); input.addEventListener("blur", () => end(true));
      e.currentTarget.replaceWith(input); input.focus(); input.select();
    } });
  }
  /* "10.000", "10,000", "10 000 €" and "10000,50" are all numbers. */
  function parseAmount(text) { let t = text.replace(/[^\d.,]/g, ""); const m = t.match(/[.,](\d{1,2})$/); t = m ? t.slice(0, -m[0].length).replace(/[.,]/g, "") + "." + m[1] : t.replace(/[.,]/g, ""); const v = Number(t); return v > 0 ? Math.min(AMOUNT[1], Math.max(AMOUNT[0], v)) : null; }
  function setAmount(v) {
    if (!(v > 0) || v === state.amount) { $("mc-amount").value = $("plan-amount").value = state.amount; return; }
    state.amount = Math.min(AMOUNT[1], Math.max(AMOUNT[0], v)); $("mc-amount").value = $("plan-amount").value = state.amount; planChanged();
  }
  /* In the simple view a well-known benchmark is called by what it is. */
  function benchLabel() { const n = last.benchmarkName, plain = simple() && CFG.plain[n]; return plain ? T(plain) + " (" + n.replace(/^\^/, "") + ")" : n; }
  const capital = (t) => t[0].toUpperCase() + t.slice(1);
  /* On a phone: the result in two lines and a small chart, always in sight while the mix changes. */
  function renderMini(m, p, short) {
    $("mini-value").textContent = cash(m.final); const q = last.before, d = q ? m.final - moneyOf(q.returns, q.summary).final : 0, c = $("mini-change");
    c.textContent = Math.abs(d) >= 1 ? (d > 0 ? "+" : "") + cash(d) : ""; c.className = "chg " + (d > 0 ? "up" : "down");
    $("mini-text").textContent = T(short ? "{ret} in total, worst fall {fall}" : "{ret} a year, worst fall {fall}", { ret: F.signed(short ? m.total : m.cagr, 1), fall: pct(p.max_drawdown, 1) });
    $("mini-undo").hidden = !mixHistory.length; if (!phone()) return; const v = m.value, n = 90, step = (v.length - 1) / (n - 1), cv = $("mini-spark"); requestAnimationFrame(() => { if (cv.clientWidth) Kit.spark(cv, Array.from({ length: n }, (_, i) => v[Math.round(i * step)]), F.cssVar(cv, "--ink")); });
  }
  function renderSentence(force) {
    const h = $("hero-sentence"); if (!force && h.querySelector("input")) return; // being edited
    const r = last.report, p = r.summary.Portfolio, days = F.daysBetween(r.period.start, r.period.end), short = days < 330, b = (text) => el("b", { text });
    const now = last.range[1] === dataset.data.dates.length - 1, d = r.drawdown;
    const m = moneyOf(r._series.returns, p), l = last.level, live = !!liveFrame || !!grab, plan = state.monthly > 0;
    const value = b(cash(m.final));
    const when = { amount: amountNode(), span: F.span(days), start: date(r.period.start), end: date(r.period.end), value, monthly: b(cash(state.monthly)), today: l ? cash(state.amount / l[0]) : "", ret: b(F.signed(short ? m.total : m.cagr, 1)) };
    const lead = plan ? (now ? "{amount} invested {span} ago, plus {monthly} every month, would be worth {value} today." : "{amount} invested on {start}, plus {monthly} every month until {end}, would have become {value}.")
      : l ? (now ? (short ? "{amount} invested {span} ago, or {today} of today's money, would be worth {value} today: {ret} beyond inflation." : "{amount} invested {span} ago, or {today} of today's money, would be worth {value} today: {ret} a year beyond inflation.")
        : (short ? "{amount} invested from {start} to {end}, or {today} of today's money, would have become {value}: {ret} beyond inflation." : "{amount} invested from {start} to {end}, or {today} of today's money, would have become {value}: {ret} a year beyond inflation."))
      : now ? (short ? "{amount} invested {span} ago would be worth {value} today: {ret} in total." : "{amount} invested {span} ago would be worth {value} today: {ret} a year.")
        : (short ? "{amount} invested from {start} to {end} would have become {value}: {ret} in total." : "{amount} invested from {start} to {end} would have become {value}: {ret} a year.");
    const parts = [...I.rich(lead, when), " "];
    if (plan) { // what was paid in, what the market added, and the rate at which those deposits grew
      const gain = m.final - m.paid, irr = E.yearlyReturn(last.plan.flows, last.data.dates, m.final), more = { paid: b(cash(m.paid)), gain: b(cash(Math.abs(gain))), ret: b(F.signed(irr, 1)) };
      parts.push(...I.rich(l ? (gain >= 0 ? "In today's money you paid in {paid} and gained {gain}: {ret} a year." : "In today's money you paid in {paid} and lost {gain}: {ret} a year.") : (gain >= 0 ? "You paid in {paid} and gained {gain}: {ret} a year." : "You paid in {paid} and lost {gain}: {ret} a year."), more), " ");
    }
    if (d.max_drawdown < -0.0005) parts.push(...I.rich(d.recovery ? "The worst fall was {fall}, recovered in {time}." : "The worst fall was {fall}, not recovered yet.", { fall: b(pct(-d.max_drawdown, 1)), time: d.recovery ? F.span(F.daysBetween(d.trough, d.recovery)) : "" }), " ");
    if (last.benchmarkSummary) parts.push(...I.rich(plan ? (now ? "The same plan in {bench} would be worth {value}." : "The same plan in {bench} would have become {value}.") : now ? "The same money in {bench} would be worth {value}." : "The same money in {bench} would have become {value}.", { bench: benchLabel(), value: b(cash(moneyOf(r._series.benchmarkReturns, last.benchmarkSummary).final)) }));
    h.textContent = ""; h.append(...parts);
    // the chart below must not jump while a slider moves: the headline can grow, and shrinks again only with a new period or width
    const place = [innerWidth, r.period.start, r.period.end, I.lang(), plan, !!l].join(); if (h._place !== place) { h._place = place; h.style.minHeight = ""; } h.style.minHeight = h.offsetHeight + "px";
    renderMini(m, p, short);
    value._v = h._value; h._value = m.final; roll(value, m.final, cash, live); // the value counts up to the new one, once the lines are measured
    // the small print next to the period
    const notes = simple() ? [] : [T("{n} daily returns", { n: F.count(r.period.observations) })], cut = shortHistory();
    if (l) notes.push(T("in today's money, with consumer prices of the OECD to {month}", { month: F.month(inflation.series[dataset.base].last + "-15") }));
    const fd = dataset.firstDates; if (fd && !cut && !simple()) { const late = state.symbols.reduce((x, s) => (!x || fd[s] > fd[x] ? s : x), null); if (late && fd[late] > "2000-12-31") notes.push(T("history starts with {asset} in {month}", { asset: late, month: F.month(fd[late]) })); }
    if (state.benchmark && !last.benchmarkName && fd) notes.push(T("no comparison: {bench} starts in {month}", { bench: state.benchmark, month: F.month(fd[state.benchmark]) }));
    if (last.benchmarkName && isPriceIndex(last.benchmarkName)) notes.push(T("{bench} leaves out dividends", { bench: last.benchmarkName }));
    const line = $("period-note"); line.textContent = notes.join(", ");
    if (cut) line.prepend(el("strong", { class: "gap" }, [icon("warn"), T("{years} years are not available: {asset} has prices only from {month}.", { years: PERIODS[state.period], asset: cut.asset, month: F.month(cut.from) })]), " ");
  }

  const assetColor = (i) => "--s" + (i % 8 + 1);
  const assetDash = (i) => (i >= 8 ? [7, 3] : undefined);
  function renderStage(how) {
    const r = last.report, s = r._series, data = last.data, w = E.wealth(s.returns), bench = s.benchmarkReturns, name = last.benchmarkName, dates = data.dates;
    if (state.view === "relative" && !bench) state.view = "growth";
    $("view-relative").disabled = !bench; $("log-toggle").hidden = state.view !== "growth";
    for (const b of $("stage-view").children) b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
    const marks = [], P = T("Portfolio"), pin = T("Pinned"), was = last.before, before = T("Before"), plan = last.plan, level = last.level, scaled = (arr) => E.plan(arr, dates, state.amount, state.monthly, level).value, highs = []; let peak = 0;
    for (const v of w) highs.push(peak = Math.max(peak, v));
    let tipNote = null, y, regions = [], hlines = [];
    if (state.view === "growth") {
      data.assets.forEach((a, j) => { const p0 = data.prices[0][j]; marks.push({ id: "a:" + a, type: "line", name: a, color: assetColor(j), dash: assetDash(j), width: 1.5, alpha: 0.92, delay: 0.1 + j * 0.035, y: scaled(data.prices.map((row) => row[j] / p0)), tag: data.assets.length <= 6 }); });
      if (bench && !data.assets.includes(name)) marks.push({ id: "bench", type: "line", name, color: "--ink-3", dash: [6, 4], width: 1.6, delay: 0.08, y: scaled(E.wealth(bench)), tag: true });
      if (state.monthly > 0) marks.push({ id: "paid", type: "line", name: T("Paid in"), color: "--accent", width: 1.75, step: true, delay: 0.04, y: plan.paid, tag: true });
      if (last.compare) marks.push({ id: "pin", type: "line", name: pin, color: "--accent", width: 2.2, y: scaled(E.wealth(last.compare.returns)), tag: true });
      if (was) marks.push({ id: "before", type: "line", name: before, color: "--ink-2", dash: [2, 4], width: 2, y: scaled(E.wealth(was.returns)), tag: true });
      marks.push({ id: "portfolio", type: "line", name: P, color: "--ink", width: 2.75, y: plan.value, fill: state.log ? undefined : "base", fillAlpha: 0.2, tag: true, lead: true });
      y = { format: (v, step) => F.cashTick(v, step, dataset.base), tip: cash, log: state.log };
      for (const m of marks) m.tagFormat = cash;
      tipNote = (i) => (state.monthly > 0 ? T(plan.value[i] >= plan.paid[i] ? "{v} more than paid in" : "{v} less than paid in", { v: cash(Math.abs(plan.value[i] - plan.paid[i])) }) : w[i] >= highs[i] ? T("Portfolio at a new high") : T("Portfolio {fall} from its peak", { fall: pct(w[i] / highs[i] - 1, 1) }));
      const d = r.drawdown; if (d.max_drawdown < -0.02) regions = [{ from: d.peak, to: d.trough, color: "--down", label: T("Worst fall {fall}", { fall: pct(d.max_drawdown, 1) }) }];
    } else if (state.view === "drawdown") {
      if (bench) marks.push({ id: "bench", type: "line", name, color: "--ink-3", dash: [6, 4], width: 1.6, y: E.drawdownSeries(bench), tag: true });
      if (last.compare) marks.push({ id: "pin", type: "line", name: pin, color: "--accent", width: 2.2, y: E.drawdownSeries(last.compare.returns), tag: true });
      if (was) marks.push({ id: "before", type: "line", name: before, color: "--ink-2", dash: [2, 4], width: 2, y: E.drawdownSeries(was.returns), tag: true });
      marks.push({ id: "portfolio", type: "line", name: P, color: "--ink", width: 2.25, y: E.drawdownSeries(s.returns), fill: 0, fillDown: true, fillAlpha: 0.3, tag: true, lead: true });
      y = { format: F.pctTick, tip: (v) => pct(v, 1), zero: true, max: 0 }; for (const m of marks) m.tagFormat = (v) => pct(v, 1);
    } else {
      const bw = E.wealth(bench);
      if (last.compare) { const c = E.wealth(last.compare.returns); marks.push({ id: "pin", type: "line", name: pin, color: "--accent", width: 2.2, y: c.map((v, i) => v / bw[i] - 1), tag: true }); }
      marks.push({ id: "portfolio", type: "line", name: P, color: "--ink", width: 2.5, y: w.map((v, i) => v / bw[i] - 1), fill: 0, fillAlpha: 0.2, tag: true, lead: true });
      y = { format: F.pctTick, tip: (v) => F.signed(v, 1), zero: true }; hlines = [{ value: 0, label: name, over: true }]; for (const m of marks) m.tagFormat = (v) => F.signed(v, 1);
    }
    stage.update(Object.assign({
      label: T("Value of the portfolio over time"), kind: [state.view, state.log, !!level, state.monthly > 0].join(), rebased: state.view === "growth", dates, marks, y, regions, hlines, tipNote, measure: measurer(dates, w, bench ? E.wealth(bench) : null, data, name), onPlay: playHud(w, dates, plan), title: $("stage-view").querySelector("[aria-pressed=true]").textContent
    }, nav(dates)), how);
  }
  /* What happened between two dates, for the measuring card. */
  function measurer(dates, w, bw, data, benchName) {
    return (a, b) => {
      let peak = w[a], fall = 0; for (let i = a; i <= b; i++) { peak = Math.max(peak, w[i]); fall = Math.min(fall, w[i] / peak - 1); }
      const l = last.level, k = l ? l[a] / l[b] : 1, v = last.plan.value; // net of inflation when the page is
      const days = F.daysBetween(dates[a], dates[b]), rows = [{ color: "--ink", name: T("Portfolio"), value: F.signed(w[b] / w[a] * k - 1, 1) }];
      if (days > 400) rows.push({ name: T("a year"), value: F.signed((w[b] / w[a] * k) ** (365.25 / days) - 1, 1) });
      rows.push({ name: T("in money"), value: cash(v[a]) + " → " + cash(v[b]) }, { name: T("worst fall inside"), value: pct(fall, 1) });
      if (bw) rows.push({ color: "--ink-3", name: benchName, value: F.signed(bw[b] / bw[a] * k - 1, 1) });
      data.assets.slice(0, 8).forEach((s, j) => rows.push({ color: assetColor(j), name: s, value: F.signed(data.prices[b][j] / data.prices[a][j] * k - 1, 1) }));
      return { title: T("{start} to {end}, {span}", { start: date(dates[a]), end: date(dates[b]), span: F.span(days) }), rows };
    };
  }
  function playHud(w, dates, plan) {
    const hud = $("play-hud"); let peak = 1, seen = -1;
    return (i) => { if (i < seen) { peak = 1; seen = -1; } for (let k = seen + 1; k <= i; k++) peak = Math.max(peak, w[k]); seen = i; hud.textContent = ""; hud.append(F.month(dates[i]), el("b", { text: cash(plan.value[i]) }), el("span", { text: w[i] >= peak ? T("a new high") : T("{fall} from the peak", { fall: pct(w[i] / peak - 1, 1) }) })); };
  }
  function togglePlay() {
    const b = $("play"), hud = $("play-hud"), idle = () => { hud.hidden = true; b.textContent = ""; b.append(icon("play"), T("Play")); };
    if (state.view !== "growth") { state.view = "growth"; renderStage("none"); }
    hud.hidden = false; const on = stage.play(Math.min(16000, 5000 + last.report.period.observations * 3), idle);
    if (on) { b.textContent = ""; b.append(icon("stop"), T("Stop")); }
  }

  // ------------------------------------------- what a change of the mix did
  const mixHistory = []; let lastTag = null, lastTime = 0, changeTimer = 0;
  /* Called before every change of the mix. Steps with the same tag close in time are one change. */
  function rememberMix(tag) {
    const t = Date.now(), again = tag && tag === lastTag && t - lastTime < 1200; lastTag = tag || null; lastTime = t; if (again || !state.symbols.length) return;
    const any = state.symbols.some((s) => state.weights[s] > 0); state.before = { symbols: state.symbols.slice(), weights: Object.fromEntries(state.symbols.map((s) => [s, any ? state.weights[s] : 1])) };
    mixHistory.push(state.before); if (mixHistory.length > 40) mixHistory.shift(); $("mix-undo").hidden = false;
  }
  function undoMix() {
    const m = mixHistory.pop(); if (!m) return; state.before = null; lastTag = null; $("mix-undo").hidden = !mixHistory.length; markPreset(null); toast(T("Back to the previous mix"));
    if (m.symbols.join() === state.symbols.join()) { glide(m.weights); return; }
    state.symbols = m.symbols.slice(); state.weights = Object.assign({}, m.weights); state.pair = null; buildWeights(); loadDataset("morph");
  }
  function endChange() { clearTimeout(changeTimer); if (!state.before) return; state.before = null; if (last) { last.before = null; renderStage("morph"); renderChange(); } }
  function renderChange() {
    const box = $("change"), q = last.before; if (!q) { box.hidden = true; return; }
    const pick = (returns, x) => { const m = moneyOf(returns, x); return Object.assign({}, x, { final: m.final, cagr: m.cagr }); };
    const p = pick(last.report._series.returns, last.report.summary.Portfolio), o = pick(q.returns, q.summary), short = F.daysBetween(last.report.period.start, last.report.period.end) < 330;
    if (["total_return", "volatility", "max_drawdown"].every((f) => Math.abs(p[f] - o[f]) < 5e-5)) { box.hidden = true; return; }
    const row = (name, f, show, good) => { const d = (p[f] - o[f]) * good / (f === "final" ? state.amount : 1); return el("div", { class: "change-row" }, [el("span", { text: name }), el("s", { text: show(o[f]) }), el("b", { class: show(o[f]) === show(p[f]) ? "" : d > 0 ? "up" : "down", text: show(p[f]) })]); };
    const list = $("change-rows"); list.textContent = "";
    list.append(row(T("Final value"), "final", cash, 1), short ? "" : row(T("Return a year"), "cagr", (v) => pct(v, 1), 1), row(T("Volatility"), "volatility", (v) => pct(v, 1), -1), row(T("Worst fall"), "max_drawdown", (v) => pct(v, 1), 1));
    box.style.setProperty("--left", (stage.geo ? Math.round(stage.geo.L) + 10 : 60) + "px"); box.classList.toggle("low", state.view === "drawdown"); box.hidden = false;
    clearTimeout(changeTimer); const later = () => { changeTimer = setTimeout(() => { if (box.matches(":hover, :focus-within")) later(); else endChange(); }, 14000); }; later();
  }

  let timelineKey = "";
  function renderTimeline(live, how) {
    const f = last.full, key = [dataset.data.dates.length, state.symbols.map((s) => s + state.weights[s]), state.rebalance, dataset.base, I.lang(), version].join("|");
    if (key !== timelineKey) { timelineKey = key; timeline.range = last.range; timeline.setData({ dates: dataset.data.dates, values: E.wealth(f.returns), events: M.SCENARIOS.map((sc) => ({ name: T(sc.name), short: T(sc.short), start: sc.start, end: sc.end })) }); }
    if (!live || timeline.range !== last.range) timeline.set(last.range, !live && how !== "none");
  }

  // The eight numbers under the display, each with the benchmark's own.
  function kpiSpecs() {
    const r = last.report, p = r.summary.Portfolio, b = last.benchmarkSummary, short = F.daysBetween(r.period.start, r.period.end) < 330, lv = Math.round(state.level * 100), bench = last.benchmarkName;
    const vs = (v) => (b ? bench + " " + v : null), real = !!last.level, own = moneyOf(r._series.returns, p), other = b && moneyOf(r._series.benchmarkReturns, b), d = r.drawdown;
    if (simple()) return [ // four numbers, in words anybody uses
      short ? ["total_return", T("Total return"), own.total, (v) => F.signed(v, 1), b ? capital(benchLabel()) + ": " + F.signed(other.total, 1) : null, T("Less than a year, so not annualized")] : ["cagr", T("Return a year"), own.cagr, (v) => F.signed(v, 1), b ? capital(benchLabel()) + ": " + F.signed(other.cagr, 1) : null, T("Total {ret}", { ret: pct(own.total, 1) })],
      ["max_drawdown", T("Worst fall"), p.max_drawdown, (v) => pct(v, 1), d.max_drawdown < -0.0005 ? (d.recovery ? T("{month}, recovered in {time}", { month: F.month(d.trough), time: F.span(F.daysBetween(d.trough, d.recovery)) }) : T("{month}, not recovered yet", { month: F.month(d.trough) })) : null, ""],
      ["var_historical", T("On a bad day"), -p.var_historical * state.amount, cash, T("or worse, one day in {n}, on {amount}", { n: Math.round(1 / (1 - state.level)), amount: cash(state.amount) }), ""],
      ["volatility", T("In a normal year"), p.volatility, (v) => F.signed(p.cagr - v, 0) + " / " + F.signed(p.cagr + v, 0), T("two years out of three, if the future is like the past"), ""]
    ];
    const list = [
      short ? ["total_return", real ? T("Real total return") : T("Total return"), own.total, (v) => pct(v), vs(b && pct(other.total)), T("Less than a year, so not annualized")] : ["cagr", real ? T("Real return") : T("Return a year"), own.cagr, (v) => pct(v), vs(b && pct(other.cagr)), T("Total {ret}", { ret: pct(own.total, 1) })],
      ["volatility", T("Volatility"), p.volatility, (v) => pct(v), vs(b && pct(b.volatility)), T("a year")],
      ["sharpe", T("Sharpe ratio"), p.sharpe, (v) => num(v), T("95%: {low} to {high}", { low: num(p.sharpe_low, 1), high: num(p.sharpe_high, 1) }), ""],
      ["max_drawdown", T("Worst fall"), p.max_drawdown, (v) => pct(v), vs(b && pct(b.max_drawdown)), F.month(r.drawdown.trough)],
      ["var_historical", T("VaR {lv}%, one day", { lv }), -p.var_historical, (v) => pct(v), vs(b && pct(-b.var_historical)), T("one day in {n} is worse", { n: Math.round(1 / (1 - state.level)) })],
      ["cvar_historical", T("CVaR {lv}%, one day", { lv }), -p.cvar_historical, (v) => pct(v), vs(b && pct(-b.cvar_historical)), T("average of the days beyond VaR")]
    ];
    if (r.benchmark) list.push(["beta", T("Beta"), r.benchmark.beta, (v) => num(v), T("moves with {bench}", { bench }), ""], ["alpha", T("Alpha"), r.benchmark.alpha, (v) => F.signed(v, 2), T("a year, beyond its beta"), ""]);
    else list.push(["sortino", T("Sortino ratio"), p.sortino, (v) => num(v), T("counts only losses as risk"), ""], ["diversification_ratio", T("Diversification ratio"), r.risk.diversification_ratio, (v) => num(v), T("1 means no benefit"), ""]);
    return list;
  }
  function renderKpis(live) {
    const box = $("kpis"), list = kpiSpecs(), key = list.map((k) => k[0] + k[1]).join() + I.lang();
    if (box._key !== key) { box._key = key; box.textContent = ""; for (const k of list) box.append(el("div", { class: "kpi" }, [el("div", { class: "kpi-label" }, [el("span", { text: k[1], title: k[1] }), infoButton(k[0])]), el("div", { class: "kpi-value" }), el("div", { class: "kpi-sub" })])); }
    list.forEach((k, i) => { const tile = box.children[i]; tile.onclick = (e) => { if (!e.target.closest(".info")) { e.stopPropagation(); tile.querySelector(".info").click(); } }; roll(tile.children[1], k[2], k[3], live); tile.children[2].textContent = k[4] || k[5]; });
  }
  /* Numbers run to their new value. */
  function roll(node, to, fmt, instant) {
    const from = node._v; node._v = to; node._run = (node._run || 0) + 1; const run = node._run;
    if (instant || F.reducedMotion || document.hidden || from === undefined || from === to || !Number.isFinite(from) || !Number.isFinite(to)) { node.textContent = fmt(to); return; }
    node.textContent = fmt(from);
    const t0 = performance.now(), step = (t) => { const u = Math.max(0, Math.min(1, (t - t0) / 640)), e = 1 - (1 - u) ** 3; if (node._run !== run) return; node.textContent = fmt(from + (to - from) * e); if (u < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
  }

  function markPeriod() {
    for (const b of $("period-presets").children) { b.setAttribute("aria-pressed", String(b.dataset.period === state.period)); const g = b.dataset.years ? shortHistory(+b.dataset.years) : null; b.classList.toggle("partial", !!g); b.title = g ? T("{asset} has prices only from {month}", { asset: g.asset, month: F.month(g.from) }) : ""; }
    const d = dataset.data.dates, [a, b] = last.range; $("start").value = d[a]; $("end").value = d[b]; for (const id of ["start", "end"]) { $(id).min = d[0]; $(id).max = d[d.length - 1]; }
    $("period-back").disabled = !periodHistory.length;
  }

  // ---------------------------------------------------------- portfolio
  const assetName = (s) => { const a = L.asset(s); return a ? a.name : ""; };
  function buildWeights() {
    const box = $("weights"); box.textContent = "";
    state.symbols.forEach((s, i) => {
      const n = el("input", { type: "number", id: "w-" + i, min: 0, max: 100, step: 0.1, inputmode: "decimal", "aria-label": T("Weight of {asset}, percent", { asset: s }) });
      const range = el("input", { type: "range", min: 0, max: 100, step: 0.5, "aria-label": T("Weight of {asset}", { asset: s }) });
      const remove = state.mode === "live" && state.symbols.length > 1 ? el("button", { type: "button", class: "iconbtn remove", "aria-label": T("Remove {asset}", { asset: s }), title: T("Remove {asset}", { asset: s }), onclick: () => removeAsset(s) }, [icon("close")]) : el("span");
      const row = el("div", { class: "asset", style: `--c:var(${assetColor(i)})`, "data-symbol": s }, [
        el("label", { class: "asset-id", for: "w-" + i }, [el("strong", { text: s })]), el("canvas", { class: "spark", "aria-hidden": "true" }), el("span", { class: "asset-weight" }, [n]), remove,
        el("span", { class: "asset-name", text: assetName(s), title: assetName(s) }), el("span", { class: "asset-price" }), range]);
      const show = (v, skip) => { if (skip !== n) n.value = v.toFixed(1); if (skip !== range) range.value = v; row.style.setProperty("--v", v + "%"); }; let typed = false;
      n.addEventListener("focus", () => { typed = false; }); n.addEventListener("change", () => show(state.weights[s]));
      n.addEventListener("input", () => { if (!typed) { typed = true; rememberMix(); } const v = Math.max(0, Math.min(100, Number(n.value) || 0)); state.weights[s] = v; show(v, n); mixChanged(); markPreset(null); liveCompute(); slow(); });
      range.addEventListener("input", () => slide(s, Number(range.value), range)); range.addEventListener("change", release);
      row.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !e.buttons) Kit.focus("a:" + s); }); range.addEventListener("pointerdown", () => Kit.focus(null)); row.addEventListener("pointerleave", () => Kit.focus(null));
      row._show = show; show(state.weights[s]); box.append(row);
    });
    mixChanged(); buildQuotes();
    const full = state.symbols.length >= CFG.maxAssets; $("asset-count").textContent = T("{n} of {max}", { n: state.symbols.length, max: CFG.maxAssets }); $("asset-search").disabled = full;
    $("asset-search").placeholder = full ? T("The mix is full: {max} assets", { max: CFG.maxAssets }) : T("Add an asset: name or ticker");
  }
  const slow = F.debounce(() => compute("none"), 180);
  /* A slider moves the others too, in proportion, so the mix always makes 100%. The proportions are
     those of when the slider was taken: going to 100% and back changes nothing. */
  let grab = null;
  function slide(s, v, from) {
    if (!grab || grab.symbol !== s) { rememberMix("w:" + s); grab = { symbol: s, weights: Object.assign({}, state.weights) }; }
    const others = state.symbols.filter((x) => x !== s), sum = others.reduce((a, x) => a + grab.weights[x], 0); if (!others.length) v = 100;
    for (const x of others) state.weights[x] = sum > 0 ? grab.weights[x] / sum * (100 - v) : (100 - v) / others.length;
    state.weights[s] = v; for (const row of $("weights").children) row._show(state.weights[row.dataset.symbol], row.dataset.symbol === s ? from : null);
    mixChanged(); markPreset(null); liveCompute(); // the slow part waits for the release
  }
  function release() { if (!grab) return; grab = null; lastTime = Date.now(); state.weights = round100(state.weights); for (const row of $("weights").children) row._show(state.weights[row.dataset.symbol]); mixChanged(); compute("none"); }
  function mixChanged() {
    const total = state.symbols.reduce((a, s) => a + state.weights[s], 0), bar = $("mixbar");
    while (bar.children.length < state.symbols.length) bar.append(el("i")); while (bar.children.length > state.symbols.length) bar.lastChild.remove();
    state.symbols.forEach((s, i) => { bar.children[i].style.setProperty("--c", `var(${assetColor(i)})`); bar.children[i].style.width = (total ? state.weights[s] / total * 100 : 0) + "%"; });
    const off = Math.abs(total - 100) >= 0.05; $("weights-total").hidden = !off; if (off) $("weights-total-text").textContent = T("The weights add up to {total}: they are scaled to 100% in the analysis.", { total: pct(total / 100, 1) });
  }
  /* Weights with one decimal that add up to exactly 100: the largest takes the rounding. */
  function round100(w) {
    const out = {}, keys = Object.keys(w), total = keys.reduce((a, k) => a + w[k], 0) || 1; let sum = 0, big = keys[0];
    for (const k of keys) { out[k] = Math.round(w[k] / total * 1000) / 10; sum += out[k]; if (out[k] > out[big]) big = k; }
    out[big] = Math.round((out[big] + 100 - sum) * 10) / 10; return out;
  }
  /* Load new weights: the sliders glide while the charts change shape. */
  function setWeights(fractions, message) { rememberMix(); glide(fractions); if (message) toast(message); }
  function glide(fractions) {
    const from = {}, to = round100(Object.fromEntries(state.symbols.map((s) => [s, fractions[s] || 0]))); for (const s of state.symbols) { from[s] = state.weights[s]; state.weights[s] = to[s]; }
    mixChanged(); compute("morph");
    const rows = [...$("weights").children], t0 = performance.now(), dur = F.reducedMotion ? 0 : 520;
    const step = (t) => { const u = dur ? Math.min(1, Math.max(0, (t - t0) / dur)) : 1, e = 1 - (1 - u) ** 3; rows.forEach((row) => { const s = row.dataset.symbol; if (state.weights[s] === to[s]) row._show(from[s] + (to[s] - from[s]) * e); }); if (u < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
  }
  const loadWeights = (arr, message, preset) => { const w = {}; last.report.assets.forEach((a, i) => { w[a] = arr[i]; }); markPreset(preset || null); setWeights(w, message); };
  function markPreset(key) { for (const b of document.querySelectorAll("[data-preset]")) b.setAttribute("aria-pressed", String(b.dataset.preset === key)); }
  function addAsset(s) {
    if (state.symbols.includes(s)) { toast(T("{asset} is already in the mix", { asset: s })); return; }
    if (state.symbols.length >= CFG.maxAssets) { toast(T("The mix is full: {max} assets", { max: CFG.maxAssets })); return; }
    rememberMix(); // the new asset gets an equal share, the others make room in proportion
    const share = 100 / (state.symbols.length + 1), total = state.symbols.reduce((a, x) => a + state.weights[x], 0) || 1;
    for (const x of state.symbols) state.weights[x] = state.weights[x] / total * (100 - share);
    state.symbols.push(s); state.weights[s] = share; state.weights = round100(state.weights); markPreset(null); buildWeights(); toast(T("Added {asset}, {name}", { asset: s, name: assetName(s) }));
    loadDataset("morph").then(() => { const g = shortHistory(); if (g && g.asset === s) toast(T("{asset} has prices only from {month}: the analysis starts there", { asset: s, month: F.month(g.from) })); });
  }
  /* The same analysis without an asset whose prices did not arrive, wherever it was used. */
  function goWithout(s) {
    if (state.symbols.includes(s)) { state.symbols = state.symbols.filter((x) => x !== s); delete state.weights[s]; if (state.pair && state.pair.includes(s)) state.pair = null; markPreset(null); buildWeights(); }
    if (state.benchmark === s) state.benchmark = $("benchmark").value = ""; if (state.compare && s in state.compare) state.compare = null; state.before = null;
    for (let i = mixHistory.length - 1; i >= 0; i--) if (mixHistory[i].symbols.includes(s)) mixHistory.splice(i, 1); $("mix-undo").hidden = !mixHistory.length;
    return /=X$/.test(s) && state.base ? setBase("local") : loadDataset("morph");
  }
  function unpin() { state.compare = null; loadDataset("morph"); }
  function removeAsset(s) { rememberMix(); state.symbols = state.symbols.filter((x) => x !== s); delete state.weights[s]; if (state.pair && state.pair.includes(s)) state.pair = null; markPreset(null); buildWeights(); loadDataset("morph"); }
  function changeNode(ch) { return ch === null || ch === undefined ? el("span", { text: "" }) : el("span", { class: "chg " + (ch >= 0 ? "up" : "down"), text: F.signed(ch, 2) }); }
  function buildQuotes() {
    for (const row of $("weights").children) {
      const a = L.asset(row.dataset.symbol), q = a && a.quote, stuck = row.querySelector(".stuck"), gap = state.mode === "live" && Gaps.old(a); if (stuck) stuck.remove();
      if (gap) row.querySelector(".asset-name").after(el("button", { type: "button", class: "stuck", "aria-label": T("Old prices"), title: T("Old prices"), onclick: () => Gaps.stale(a) }, [icon("warn")]));
      const cell = row.querySelector(".asset-price"), cv = row.querySelector("canvas"); cell.textContent = "";
      if (state.mode !== "live" || !q) continue;
      cell.append(money(q.price, a.currency) + " ", changeNode(q.change)); row.title = (a.quality || []).join("\n");
      requestAnimationFrame(() => Kit.spark(cv, q.spark, F.cssVar(row, q.change >= 0 ? "--up" : "--down"), q.prev_close));
    }
  }

  function buildSearch() {
    const input = $("asset-search"), list = $("search-results"); let active = -1, items = [], sure = true;
    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; };
    const mark = (i) => { active = i;[...list.querySelectorAll("[role=option]")].forEach((li, k) => { li.setAttribute("aria-selected", String(k === i)); if (k === i) li.scrollIntoView({ block: "nearest" }); }); if (i >= 0) input.setAttribute("aria-activedescendant", "opt-" + i); else input.removeAttribute("aria-activedescendant"); };
    const pick = (i) => { const a = items[i]; if (!a) return; input.value = ""; close(); addAsset(a.symbol); };
    const nothing = () => { const raw = input.value.trim(), like = items.slice(0, 3); if (!raw) return; input.value = ""; close(); Gaps.unknown(raw, like); };
    const fold = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), text = (a) => fold(a.name + " " + (CFG.also[a.symbol] || "")), kinds = (a) => [fold(a.category), fold(T(a.category))];
    /* Is what was typed the ticker of an asset on file, or the start of a word of its name? "AA" is Alcoa, not Apple. */
    const known = (q) => universe().some((a) => { const s = a.symbol.toLowerCase().replace(/^\^/, ""); return s === q || s.split(/[.=-]/)[0] === q || a.symbol.toLowerCase() === q || (q.length > 2 && [text(a), ...kinds(a)].some((w) => (" " + w.replace(/[(),./]+/g, " ")).includes(" " + q))); });
    const show = () => {
      const q = fold(input.value.trim()), all = universe().filter((a) => !state.symbols.includes(a.symbol)); list.textContent = "";
      const score = (a) => { const s = a.symbol.toLowerCase().replace(/^\^/, ""), n = text(a); return !q ? ((L.manifest().featured || []).includes(a.symbol) ? 1 : 9) : s === q ? 0 : s.startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.includes(q) ? 3 : kinds(a).some((k) => k.includes(q)) ? 4 : 9; };
      items = all.map((a) => [score(a), a]).filter((x) => x[0] < 9).sort((x, y) => x[0] - y[0]).slice(0, 12).map((x) => x[1]);
      items.forEach((a, i) => list.append(el("li", { role: "option", id: "opt-" + i, "aria-selected": "false", onmousedown: (e) => { e.preventDefault(); pick(i); } }, [el("span", { class: "opt-main" }, [el("strong", { text: a.symbol + " " }), el("span", { text: a.name })]), el("span", { class: "opt-side" }, [el("small", { text: T(a.category) })])])));
      sure = !q || known(q); // otherwise say that there is no such asset, before proposing the ones that look like it
      if (!sure && (q.length > 1 || !items.length)) list.prepend(el("li", { class: "empty", onmousedown: (e) => { e.preventDefault(); nothing(); } }, [icon("warn"), el("span", { text: T("No data for “{ticker}”", { ticker: input.value.trim() }) }), el("span", { class: "textlink", text: T("What can I do?") })]));
      list.hidden = !list.children.length; input.setAttribute("aria-expanded", String(!list.hidden)); if (q && sure && items.length) mark(0); else mark(-1);
    };
    input.addEventListener("input", show); input.addEventListener("focus", show); input.addEventListener("blur", () => setTimeout(close, 120));
    input.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") mark(Math.min(items.length - 1, active + 1)); else if (e.key === "ArrowUp") mark(Math.max(0, active - 1)); else if (e.key === "Enter") { if (active >= 0) pick(active); else if (sure && items.length && input.value.trim()) pick(0); else nothing(); } else if (e.key === "Escape") close(); else return; e.preventDefault(); });
  }
  function buildBenchmark() {
    const s = $("benchmark"); s.textContent = ""; s.append(el("option", { value: "", text: T("nothing") }));
    if (state.mode === "live") { const groups = {}; for (const a of universe()) (groups[a.category] = groups[a.category] || []).push(a); for (const g of Object.keys(groups)) s.append(el("optgroup", { label: T(g) }, groups[g].map((a) => el("option", { value: a.symbol, text: a.symbol + ", " + a.name })))); }
    else for (const a of dataset ? dataset.data.assets : []) s.append(el("option", { value: a, text: a }));
    s.value = state.benchmark;
  }

  // ------------------------------------------------------------ live strip
  function pricesAge() {
    const min = Math.round((Date.now() - Date.parse(L.manifest().updated_at)) / 60000);
    return { min, ago: min < 2 ? T("just now") : min < 60 ? T("{n} min ago", { n: min }) : min < 2880 ? T("{n} h ago", { n: Math.round(min / 60) }) : T("{n} days ago", { n: Math.round(min / 1440) }) };
  }
  function renderStatus() {
    const box = $("data-status"), m = L.manifest(); box.textContent = ""; box.className = "status"; let text, brief = "";
    if (state.mode === "live" && m) {
      const open = m.assets.some((a) => a.quote && a.quote.market_open && a.type !== "crypto" && a.type !== "fx"), { min, ago } = pricesAge();
      const late = open && min > 60; if (m.simulated) box.classList.add("sim"); else if (late) box.classList.add("late"); else if (open) box.classList.add("open"); // green only when the prices are recent too
      text = T(m.simulated ? "Simulated prices" : late ? "Prices from {ago}, markets open" : open ? "Markets open, prices from {ago}" : "Markets closed, prices from {ago}", { ago }); box.title = T("Source: {source}. Updated several times a day; this page looks for new prices every {n} minutes.", { source: m.source, n: CFG.pollMinutes });
      brief = T(m.simulated ? "Simulated prices" : "Prices from {ago}", { ago });
    } else text = state.mode === "file" ? T("Your file: {name}", { name: state.fileName }) : state.mode === "sample" ? T("Simulated prices") : T("Loading prices…");
    if (state.mode === "sample") box.classList.add("sim");
    box.append(el("i"), el("span", { class: "long", text }), el("span", { class: "short", text: brief || text })); // the short one is for phones
  }
  function renderMarkets() {
    const m = L.manifest(), box = $("markets"); box.textContent = ""; box.hidden = state.mode !== "live" || !m; if (box.hidden) return;
    for (const a of m.featured.map(L.asset).filter((x) => x && x.quote).slice(0, 5)) box.append(el("button", { type: "button", class: "market", title: T("Add {name} to the mix", { name: a.name }), onclick: () => addAsset(a.symbol) }, [el("span", { text: a.name }), el("b", { text: money(a.quote.price) }), changeNode(a.quote.change)]));
  }

  // -------------------------------------------------- tools of every chart
  const charts = {}; // id -> Plot | Rows, filled by sections.js too
  function buildTools() {
    charts["chart-growth"] = stage;
    for (const slot of document.querySelectorAll(".tools[data-chart]")) {
      const id = slot.dataset.chart, block = slot.closest("article"), name = () => { const c = charts[id]; return (c && c.spec && c.spec.title) || (block.querySelector("h3") || {}).textContent.trim(); };
      const b = (ic, label, fn) => { const n = el("button", { type: "button", class: "iconbtn", "data-t-title": label, "data-t-aria-label": label, onclick: fn }, [icon(ic)]); slot.append(n); return n; };
      b("table", "Show the numbers", () => openTable(charts[id], name()));
      b("image", "Download as an image", () => { const c = charts[id]; if (c && c.spec) c.png(name()).then((blob) => F.download(id.replace("chart-", "portfolio-") + ".png", blob)); });
      const x = b("expand", "Full screen", () => expand(block, x));
    }
  }
  let expanded = null;
  /* Where the browser can, the page moves from one state to the other instead of jumping. */
  function smoothly(change, node) {
    if (!document.startViewTransition || F.reducedMotion || document.hidden) { change(); return; }
    if (node) node.style.viewTransitionName = "chart"; document.startViewTransition(change).finished.finally(() => { if (node) node.style.viewTransitionName = ""; });
  }
  function expand(block, button) { smoothly(() => expandNow(block, button), block); }
  function expandNow(block, button) {
    if (expanded) { expanded.block.classList.remove("expanded"); document.body.classList.remove("has-expanded"); expanded.button.replaceChildren(icon("expand")); const b = expanded.button, was = expanded.block; expanded = null; b.focus({ preventScroll: true }); if (was === block) return; }
    block.classList.add("expanded"); document.body.classList.add("has-expanded"); button.replaceChildren(icon("close")); expanded = { block, button };
  }
  document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (openButton) { const b = openButton; closePopover(); b.focus(); } else if (expanded && !$("table-dialog").open) expand(expanded.block, expanded.button); });
  function openTable(chart, title) {
    if (!chart || !chart.spec) return;
    const s = chart.spec; let t;
    if (s.table) t = s.table();
    else if (s.dates) { const ms = s.marks.filter((m) => m.name && m.y); t = { head: [T("Date"), ...ms.map((m) => m.name)], raw: s.dates.map((d, i) => [d, ...ms.map((m) => m.y[i])]) }; t.rows = t.raw.map((r) => [date(r[0]), ...r.slice(1).map((v) => (s.y.tip || s.y.format)(v))]).reverse(); }
    else return;
    const body = $("table-body"), cut = 400; body.textContent = ""; body.append(el("thead", null, [el("tr", null, t.head.map((h) => el("th", { scope: "col", text: h })))]), el("tbody", null, t.rows.slice(0, cut).map((r) => el("tr", null, r.map((c, i) => el(i ? "td" : "th", { text: c === null ? "" : c }))))));
    if (t.rows.length > cut) body.append(el("caption", { text: T("The latest {n} rows of {total}. The CSV has them all.", { n: cut, total: F.count(t.rows.length) }) }));
    $("table-title").textContent = title; $("table-csv").onclick = () => F.download("portfolio-data.csv", [t.head, ...(t.raw || t.rows)].map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c === null || c === undefined ? "" : c)).join(",")).join("\n"), "text/csv"); $("table-dialog").showModal();
  }

  // ------------------------------------------------------------- controls
  /* The page is always black; "light" is only for the paper of the PDF. */
  function applyTheme(t) { document.documentElement.dataset.theme = t; }
  function translated() { // after a language change
    for (const b of $("langs").children) b.setAttribute("aria-pressed", String(b.dataset.lang === I.lang()));
    I.applyStatic(); for (const b of document.querySelectorAll("[data-years]")) { const n = +b.dataset.years; const text = n === 1 ? T("1 year") : T("{n} years", { n }); b.setAttribute("aria-label", text); b.replaceChildren(el("span", { class: "long", text }), el("span", { class: "short", text: T("{n}y", { n }) })); }
    viewTexts(); fillInfo(); renderMethodology(); closePopover(); if (noticeKey) $("notice").textContent = T(noticeKey); S.translated();
  }
  function setLang(code) {
    F.store.set("pa-lang", code);
    I.set(code).then(() => { translated(); renderStatus(); renderMarkets(); buildBenchmark(); buildExamples(); if (state.symbols.length) buildWeights(); if (last) { render("none"); fitStage(); } else applyLoading(); writeHash(); });
  }
  function applyLoading() { $("hero-sentence").textContent = T("Loading prices…"); }
  function syncControls() {
    $("rebalance").value = state.rebalance; $("rf").value = Math.round(state.rf * 1e4) / 100; $("var-level").value = String(state.level); $("window").value = String(state.window); $("max-weight").value = Math.round(state.cap * 100);
    $("base-currency").value = state.base || "local"; $("estimator").value = state.estimator; $("log-scale").checked = state.log; $("mc-amount").value = state.amount; $("mc-years").value = String(state.mc.years); $("mc-monthly").value = $("plan-monthly").value = state.monthly; $("plan-amount").value = state.amount; $("real-money").checked = state.real;
  }
  function renderMethodology() {
    const box = $("methodology-list"), groups = {}; box.textContent = "";
    for (const k of Object.keys(window.PA_INFO)) { const it = info(k); (groups[it.group] = groups[it.group] || []).push(it); }
    for (const g of Object.keys(groups)) box.append(el("section", { class: "method-group" }, [el("h4", { text: T(g) }), el("dl", null, groups[g].map((it) => el("div", { class: "method-item" }, [el("dt", { text: it.title }), el("dd", null, [it.what, el("span", { class: "formula", text: it.formula }), it.read])])))]));
  }
  function bindControls() {
    const on = (id, fn, evt = "change") => $(id).addEventListener(evt, () => fn($(id).value, $(id)));
    for (const b of $("langs").children) b.addEventListener("click", () => setLang(b.dataset.lang));
    $("repo-link").href = CFG.repoUrl;
    addEventListener("resize", F.debounce(() => { if (last) { renderSentence(); buildQuotes(); } fitStage(); }, 80));
    $("to-mix").addEventListener("click", () => scrollTo({ top: 0, behavior: F.reducedMotion ? "auto" : "smooth" }));
    new IntersectionObserver((list) => { $("to-mix").hidden = list[list.length - 1].isIntersecting; }).observe($("stage")); // the last entry is the current one
    new IntersectionObserver((list) => { $("change").classList.toggle("away", list[list.length - 1].intersectionRatio < 0.35); }, { threshold: [0, 0.35, 0.7] }).observe(stage.host); // then it follows the reader
    on("base-currency", setBase);
    for (const b of document.querySelectorAll("[data-view-mode]")) b.addEventListener("click", () => { const up = b.closest(".deeper"); setView(b.dataset.viewMode); if (up) $("tabs").scrollIntoView({ block: "start" }); });
    for (const b of $("dock").children) b.addEventListener("click", () => goTo(b.dataset.go));
    document.querySelector(".skip").addEventListener("click", () => { if (phone()) goTo("analysis"); });
    $("refresh").addEventListener("click", refresh);
    on("plan-amount", (v) => setAmount(Number(v) || 0)); on("plan-monthly", setMonthly); $("real-money").addEventListener("change", (e) => setReal(e.target.checked));
    on("benchmark", (v) => { state.benchmark = v; if (state.mode === "live") loadDataset("morph"); else compute("morph"); });
    on("rebalance", (v) => { state.rebalance = v; compute("morph"); });
    on("rf", (v) => { state.rf = Math.max(-0.05, Math.min(0.2, (Number(v) || 0) / 100)); compute("morph"); });
    on("var-level", (v) => { state.level = Number(v); compute("morph"); });
    on("window", (v) => { state.window = Number(v); compute("morph"); });
    on("estimator", (v) => { state.estimator = v; compute("morph"); });
    on("max-weight", (v, n) => { const min = Math.ceil(100 / state.symbols.length); state.cap = Math.max(min, Math.min(100, Number(v) || 100)) / 100; n.value = Math.round(state.cap * 100); compute("morph"); });
    for (const b of $("stage-view").children) b.addEventListener("click", () => { state.view = b.dataset.view; renderStage("morph"); writeHash(); });
    $("log-scale").addEventListener("change", (e) => { state.log = e.target.checked; renderStage("morph"); });
    $("play").addEventListener("click", togglePlay);
    for (const b of $("period-presets").children) b.addEventListener("click", () => setPeriod(b.dataset.period));
    for (const id of ["start", "end"]) $(id).addEventListener("change", () => { if (!$(id).value || !dataset) return; remember(); state.period = "custom"; state.start = $("start").value; state.end = $("end").value; if (state.start >= state.end) { if (id === "start") state.end = dataset.data.dates[dataset.data.dates.length - 1]; else state.start = dataset.data.dates[0]; } compute("morph"); });
    $("period-back").addEventListener("click", () => { const p = periodHistory.pop(); if (!p) return; Object.assign(state, p); settled = null; compute("morph"); });
    for (const b of document.querySelectorAll("[data-preset]")) b.addEventListener("click", () => { if (!last) return; const k = b.dataset.preset, n = state.symbols.length; const w = k === "equal_weight" ? Object.fromEntries(state.symbols.map((s) => [s, 1 / n])) : last.report.optimal[k].weights; markPreset(k); setWeights(w, T("Loaded: {name}", { name: b.textContent })); });
    $("mix-undo").addEventListener("click", undoMix); $("mini-undo").addEventListener("click", undoMix); $("change-undo").addEventListener("click", undoMix); $("change-close").addEventListener("click", endChange);
    $("weights-fix").addEventListener("click", () => { rememberMix(); glide(state.weights); });
    stage.host.append($("change")); for (const ev of ["pointerdown", "pointermove", "pointerup", "dblclick"]) $("change").addEventListener(ev, (e) => { e.stopPropagation(); if (ev === "pointermove") stage.setHover(null); });
    document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !(e.target.matches("input:not([type=range]), textarea, select")) && mixHistory.length) { e.preventDefault(); undoMix(); } });
    $("guide-growth").addEventListener("click", () => Guide.start("chart-growth", $("guide-growth")));
    $("pin-portfolio").addEventListener("click", () => { state.compare = Object.fromEntries(state.symbols.map((s) => [s, state.weights[s]])); toast(T("Pinned. Change the weights and both mixes stay on the chart.")); loadDataset("morph"); });
    $("unpin-portfolio").addEventListener("click", unpin);
    for (const b of document.querySelectorAll("#tabs [role=tab]")) { b.addEventListener("click", () => { showTab(b.dataset.tab); tabsToTop(); }); b.addEventListener("keydown", (e) => { const L_ = tabsNow(), i = L_.indexOf(b.dataset.tab), k = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: L_.length - 1 }[e.key]; if (k === undefined) return; e.preventDefault(); const t = L_[(k + L_.length) % L_.length]; showTab(t); $("tabbtn-" + t).focus(); }); }
    $("share").addEventListener("click", () => { writeHash(); const url = location.href + "&l=" + I.lang(); if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast(T("Link copied. It opens this mix, with these dates and settings.")), () => toast(url)); else toast(url); });
    $("table-close").addEventListener("click", () => $("table-dialog").close()); $("table-dialog").addEventListener("click", (e) => { if (e.target === $("table-dialog")) $("table-dialog").close(); });
    $("file-input").addEventListener("change", (e) => { const file = e.target.files[0]; if (!file) return; file.text().then((text) => { useFileData(E.parseCSV(text), file.name, "file"); $("notice").hidden = true; $("dev-banner").hidden = true; toast(T("Loaded: {name}", { name: file.name })); }).catch(showError); e.target.value = ""; });
    $("back-live").addEventListener("click", () => location.reload());
    $("download-sample").addEventListener("click", () => F.download("sample_prices.csv", window.PA_SAMPLE_CSV, "text/csv"));
    $("print-report").addEventListener("click", printReport);
    $("export-json").addEventListener("click", () => { if (!last) return; const r = Object.assign({}, last.report); delete r._series; r.data = { mode: state.mode, base_currency: dataset.base || "local", source: state.mode === "live" ? L.manifest().source : state.fileName, updated_at: state.mode === "live" ? L.manifest().updated_at : null }; F.download("portfolio-report.json", JSON.stringify(r, null, 2), "application/json"); });
    $("export-csv").addEventListener("click", () => { if (!last) return; const s = last.report._series, w = E.wealth(s.returns), dd = E.drawdownSeries(s.returns); F.download("portfolio-series.csv", ["date,portfolio_value,drawdown,daily_return", last.data.dates[0] + ",1,0,", ...s.dates.map((d, i) => [d, w[i + 1], dd[i + 1], s.returns[i]].join(","))].join("\n"), "text/csv"); });
    buildSearch();
  }
  /* The PDF report: white paper, three tabs, charts drawn at the width of the page. The browser
     needs a moment to show the new drawings, so the page is prepared before calling print(). */
  const PRINTED = ["overview", "risk", "stress"]; let screenTheme = null;
  function printReport() {
    if (!last || screenTheme) return; screenTheme = document.documentElement.dataset.theme;
    if (expanded) expandNow(expanded.block, expanded.button);
    Guide.close(); endChange(); applyTheme("light"); document.body.classList.add("printing");
    for (const t of PRINTED) { const n = $("tab-" + t); n.dataset.print = ""; n.hidden = false; S.render(t, last, "none"); }
    Kit.refreshAll(); setTimeout(() => window.print(), 400);
  }
  addEventListener("afterprint", () => {
    if (!screenTheme) return; applyTheme(screenTheme); screenTheme = null; document.body.classList.remove("printing");
    for (const t of PRINTED) delete $("tab-" + t).dataset.print; showTab(state.tab, true); Kit.refreshAll(); renderTab(state.tab, "none");
  });
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") { e.preventDefault(); printReport(); } });

  // a link to another mix pasted while the page is open
  addEventListener("hashchange", () => { if (/^#(p|b|c|r)=/.test(location.hash)) location.reload(); });

  /* What the tabs may use. */
  const A = {
    state, charts, infoButton, fillInfo, toast, nav, showDates, setWeights, loadWeights, markPreset, compute, renderStage, assetColor, assetDash, frontier, writeHash, isPriceIndex, addAsset, buildWeights,
    cash, setAmount, setMonthly, setReal, setBase, inflationPace, removeAsset, goWithout, slide, release, rememberMix,
    loadDataset, universe, activeWeights, get dataset() { return dataset; }, get last() { return last; }, rerender: (how) => renderTab(state.tab, how || "morph")
  };
  start();
})();

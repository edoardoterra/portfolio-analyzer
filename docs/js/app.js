/*
 * Portfolio Analyzer - application: state, controls, live data, rendering.
 *   engine.js  calculations (mirrors the Python package)
 *   live.js    market data from the `data` branch
 *   charts.js  Chart.js setup, plugins and chart builders
 *   info.js    text of the info points
 * Text from data (asset names, file headers) is always inserted with textContent.
 */
(function () {
  "use strict";

  var E = window.PAEngine, M = window.PAModels, S = window.PASections, INFO = window.PA_INFO, L = window.PALive, C = window.PACharts, CFG = window.PA_CONFIG;

  // ------------------------------------------------------------------ state
  var state = {
    mode: "loading",            // live | file | sample
    symbols: [], weights: {},   // portfolio (live mode)
    base: "USD",                // base currency, null = local currencies
    benchmark: "",
    period: "5Y", start: null, end: null,
    rebalance: "monthly", rf: 0.02, level: 0.95, window: 126, cap: 1, logScale: false,
    mc: { amount: 10000, years: 5, block: 20 },
    tab: "overview",
    estimator: "ledoit_wolf",   // covariance used by the optimizers
    compare: null,              // pinned portfolio {symbol: weight %}
    fileName: ""
  };
  var dataset = null;          // {data, benchmarkPrices, benchmark, currencies, base}
  var cache = { key: "", frontier: null, cloud: null };
  var last = null;
  var datasetVersion = 0;
  var lastCheck = 0;

  // ------------------------------------------------------------------ utils
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k === "style") n.setAttribute("style", v);
      else n.setAttribute(k, v);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  var pct = C.pct, num = C.num, fmtDate = C.fmtDate, css = C.css, seriesColor = C.seriesColor, rgba = C.rgba;
  var MINUS = "\u2212";
  function money(v, cur) {
    if (v === null || v === undefined || isNaN(v)) return "–";
    var digits = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 4;
    var s = v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/^-/, MINUS);
    return cur ? s + " " + cur : s;
  }
  function compact(v) {
    var a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/^-/, MINUS) + "M";
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/^-/, MINUS) + "k";
    return v.toFixed(0).replace(/^-/, MINUS);
  }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function hexToRgb(h) { h = h.replace("#", ""); return [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  function mix(a, b, t) {
    var x = hexToRgb(a), y = hexToRgb(b);
    return "rgb(" + x.map(function (v, i) { return Math.round(v + (y[i] - v) * t); }).join(",") + ")";
  }
  function textOn(rgb) {
    var c = rgb.match(/\d+/g).map(Number).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.33 ? "#191919" : "#ffffff";
  }
  function divergingColor(v, scale) {
    var t = Math.max(-1, Math.min(1, v / scale));
    return t < 0 ? mix(css("--div-mid"), css("--div-neg"), -t) : mix(css("--div-mid"), css("--div-pos"), t);
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.hidden = false; t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
    clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.hidden = true; }, 2800);
  }
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = el("a", { href: url, download: name });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 0);
  }
  function storage(key, value) {
    try { if (value === undefined) return localStorage.getItem(key); localStorage.setItem(key, value); } catch (e) { return null; }
    return null;
  }
  function timeHM(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "–" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  function ago(iso) {
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (!isFinite(m)) return "";
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    var h = Math.round(m / 60);
    return h < 48 ? h + " h ago" : Math.round(h / 24) + " days ago";
  }
  function animateValue(node, to, fmt) {
    var from = node._v; node._v = to;
    if (C.reduced || from === undefined || from === null || to === null || to === undefined || !isFinite(from) || !isFinite(to)) {
      node.textContent = fmt(to); return;
    }
    var t0 = performance.now(), d = 550;
    (function step(now) {
      var t = Math.min(1, (now - t0) / d), e = 1 - Math.pow(1 - t, 3);
      node.textContent = fmt(from + (to - from) * e);
      if (t < 1 && node._v === to) requestAnimationFrame(step);
    })(t0);
  }

  // ------------------------------------------------------------------ theme
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#0b0b0b" : "#f9f9f9");
  }
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  applyTheme(storage("pa-theme") || (media && media.matches ? "dark" : "light"));
  function redrawAll() { C.destroyAll(); if (last) render(last, { reveal: false }); renderQuotes(); renderTape(); }
  if (media && media.addEventListener) media.addEventListener("change", function (e) {
    if (!storage("pa-theme")) { applyTheme(e.matches ? "dark" : "light"); redrawAll(); }
  });
  $("theme-toggle").addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.classList.add("theme-fade");
    applyTheme(next); storage("pa-theme", next); redrawAll();
    setTimeout(function () { document.documentElement.classList.remove("theme-fade"); }, 400);
  });

  // ------------------------------------------------------------ info points
  var popover = $("popover"), openButton = null;
  function infoButton(key) {
    var item = INFO[key];
    var b = el("button", { type: "button", class: "info", text: "i", "aria-label": "About " + (item ? item.title : key), "aria-expanded": "false" });
    b.addEventListener("click", function (ev) { ev.stopPropagation(); if (openButton === b) closePopover(); else openPopover(b, key); });
    return b;
  }
  function openPopover(button, key) {
    var item = INFO[key];
    if (!item) return;
    if (openButton) openButton.setAttribute("aria-expanded", "false");
    popover.textContent = "";
    popover.appendChild(el("h3", { text: item.title }));
    popover.appendChild(el("p", { text: item.what }));
    popover.appendChild(el("span", { class: "label", text: "Formula" }));
    popover.appendChild(el("p", { class: "formula", text: item.formula }));
    popover.appendChild(el("span", { class: "label", text: "How to read it" }));
    popover.appendChild(el("p", { text: item.read }));
    popover.setAttribute("aria-label", item.title);
    popover.hidden = false;
    var r = button.getBoundingClientRect(), w = popover.offsetWidth, h = popover.offsetHeight;
    var left = Math.min(Math.max(12, r.left + window.scrollX - 12), window.scrollX + document.documentElement.clientWidth - w - 12);
    var top = r.bottom + window.scrollY + 8;
    if (r.bottom + h + 16 > window.innerHeight && r.top - h - 8 > 0) top = r.top + window.scrollY - h - 8;
    popover.style.left = left + "px"; popover.style.top = top + "px";
    button.setAttribute("aria-expanded", "true");
    openButton = button;
  }
  function closePopover() { popover.hidden = true; if (openButton) openButton.setAttribute("aria-expanded", "false"); openButton = null; }
  document.addEventListener("click", function (e) { if (openButton && !popover.contains(e.target)) closePopover(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && openButton) { var b = openButton; closePopover(); b.focus(); } });
  window.addEventListener("resize", closePopover);
  function fillInfoSlots(root) {
    (root || document).querySelectorAll(".info-slot[data-info]").forEach(function (slot) {
      if (!slot.firstChild) slot.appendChild(infoButton(slot.getAttribute("data-info")));
    });
  }

  // -------------------------------------------------------------- URL state
  function readHash() {
    var h = new URLSearchParams(location.hash.replace(/^#/, "")), out = {};
    if (h.get("p")) {
      out.symbols = []; out.weights = {};
      h.get("p").split(",").forEach(function (part) {
        var i = part.lastIndexOf(":"), s = (i > 0 ? part.slice(0, i) : part).trim(), v = i > 0 ? Number(part.slice(i + 1)) : NaN;
        if (s && out.symbols.indexOf(s) === -1 && out.symbols.length < CFG.maxAssets) { out.symbols.push(s); out.weights[s] = isFinite(v) && v >= 0 ? v : 10; }
      });
    }
    if (h.has("b")) out.benchmark = h.get("b");
    if (h.has("c")) out.base = h.get("c") === "local" ? null : h.get("c");
    if (h.has("r")) out.period = h.get("r");
    if (h.has("rb")) out.rebalance = h.get("rb");
    if (h.has("rf")) out.rf = Number(h.get("rf")) / 100;
    if (h.has("v")) out.level = Number(h.get("v")) / 100;
    if (h.has("w")) out.window = Number(h.get("w"));
    if (h.has("cap")) out.cap = Number(h.get("cap")) / 100;
    if (h.has("t") && TABS.indexOf(h.get("t")) > -1) out.tab = h.get("t");
    if (h.has("cov")) out.estimator = h.get("cov") === "sample" ? "sample" : "ledoit_wolf";
    if (h.get("cmp")) {
      out.compare = {};
      h.get("cmp").split(",").slice(0, CFG.maxAssets).forEach(function (part) {
        var i = part.lastIndexOf(":"), v = Number(part.slice(i + 1));
        if (i > 0 && isFinite(v) && v >= 0) out.compare[part.slice(0, i).trim()] = v;
      });
    }
    return out;
  }
  function writeHash() {
    if (state.mode !== "live") return;
    var p = state.symbols.map(function (s) { return s + ":" + (Math.round(state.weights[s] * 10) / 10); }).join(",");
    var q = "p=" + p + "&b=" + (state.benchmark || "") + "&c=" + (state.base || "local") + "&r=" + state.period +
      "&rb=" + state.rebalance + "&rf=" + Math.round(state.rf * 10000) / 100 + "&v=" + Math.round(state.level * 100) +
      "&w=" + state.window + "&cap=" + Math.round(state.cap * 100) + "&cov=" + (state.estimator === "sample" ? "sample" : "lw") +
      "&t=" + state.tab;
    if (state.compare) q += "&cmp=" + Object.keys(state.compare).map(function (k) { return k + ":" + Math.round(state.compare[k] * 10) / 10; }).join(",");
    if (location.hash.slice(1) !== q) history.replaceState(null, "", "#" + q);
  }

  // ---------------------------------------------------------------- startup
  function start() {
    C.setup();
    window.PAApp = { last: function () { return last; } };
    S.bind(api());
    C.onZoom(function (range) { $("reset-zoom").hidden = !range; });
    fillInfoSlots();
    renderMethodology();
    $("repo-link").href = CFG.repoUrl;
    renderStatus();
    var hs = readHash();
    L.loadManifest().then(function (m) { startLive(m, hs); }).catch(function (err) {
      if (window.console) console.warn("Live data unavailable:", err);
      startSample("Live data is not available right now, so this page shows simulated sample prices.");
    });
  }

  function universe() {
    var m = L.manifest();
    return m ? m.assets.filter(function (a) { return a.status !== "error" && a.points; }) : [];
  }

  function startLive(m, hs) {
    state.mode = "live";
    lastCheck = Date.now();
    var ok = {}; universe().forEach(function (a) { ok[a.symbol] = true; });
    var syms = (hs.symbols || []).filter(function (s) { return ok[s]; });
    if (!syms.length) {
      syms = Object.keys(m.default_portfolio).filter(function (s) { return ok[s]; });
      hs.weights = m.default_portfolio;
    }
    state.symbols = syms;
    state.weights = {}; syms.forEach(function (s) { state.weights[s] = hs.weights && hs.weights[s] !== undefined ? hs.weights[s] : 100 / syms.length; });
    state.benchmark = hs.benchmark !== undefined ? (ok[hs.benchmark] ? hs.benchmark : "") : (ok[m.default_benchmark] ? m.default_benchmark : "");
    if (hs.base !== undefined) state.base = hs.base;
    ["period", "rebalance", "rf", "level", "window", "cap", "tab", "estimator"].forEach(function (k) { if (hs[k] !== undefined && hs[k] === hs[k]) state[k] = hs[k]; });
    if (hs.compare) {
      var cmp = {}; Object.keys(hs.compare).forEach(function (s) { if (ok[s]) cmp[s] = hs.compare[s]; });
      state.compare = Object.keys(cmp).length ? cmp : null;
    }
    syncControls(); showTab(state.tab, true);
    document.body.classList.remove("mode-file", "mode-sample"); document.body.classList.add("mode-live");
    if (m.simulated) $("dev-banner").hidden = false;
    renderStatus(); renderTape(); buildSearch(); buildBenchmark(); buildWeights();
    loadDataset({ reveal: true });
    setInterval(checkUpdate, CFG.pollMinutes * 60000);
    setInterval(renderStatus, 60000);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && Date.now() - lastCheck > 60000) checkUpdate();
    });
  }

  function startSample(message) {
    state.mode = "sample";
    $("notice").textContent = message; $("notice").hidden = !message;
    useFileData(E.parseCSV(window.PA_SAMPLE_CSV), "Sample data (simulated prices)");
  }

  function useFileData(parsed, label) {
    state.fileName = label;
    state.symbols = parsed.assets.slice();
    state.weights = {}; parsed.assets.forEach(function (a) { state.weights[a] = 100 / parsed.assets.length; });
    state.benchmark = ""; state.compare = null;
    state.period = "MAX";
    dataset = { data: parsed, benchmarkPrices: null, benchmark: null, currencies: {}, base: null };
    document.body.classList.remove("mode-live"); document.body.classList.add(state.mode === "file" ? "mode-file" : "mode-sample");
    if (state.mode === "file") document.body.classList.remove("mode-sample");
    syncControls(); showTab(state.tab, true); renderStatus(); renderQuotes(); renderTape(); buildBenchmark(); buildWeights();
    cache.key = ""; datasetVersion++;
    compute({ reveal: true });
  }

  function syncControls() {
    $("rebalance").value = state.rebalance; $("rf").value = Math.round(state.rf * 10000) / 100;
    $("var-level").value = String(state.level); $("window").value = String(state.window);
    $("max-weight").value = Math.round(state.cap * 100); $("base-currency").value = state.base || "local";
    $("estimator").value = state.estimator;
    markPeriod();
  }

  // --------------------------------------------------------- live dataset
  function setBusy(on) { $("main").classList.toggle("busy", !!on); }

  function loadDataset(opts) {
    opts = opts || {};
    var v = ++datasetVersion;
    setBusy(true);
    var extra = state.compare ? Object.keys(state.compare).filter(function (s) { return state.symbols.indexOf(s) === -1; }) : [];
    return L.buildDataset(state.symbols, { base: state.base, benchmark: state.benchmark || null, extra: extra }).then(function (ds) {
      if (v !== datasetVersion) return;
      if (ds.data.dates.length < 3) throw new Error("These assets have no dates in common.");
      dataset = ds; cache.key = "";
      $("data-error").hidden = true;
      compute({ reveal: opts.reveal });
      renderQuotes();
    }).catch(function (err) {
      if (v !== datasetVersion) return;
      $("data-error").textContent = err.message; $("data-error").hidden = false;
    }).then(function () { if (v === datasetVersion) setBusy(false); });
  }

  function checkUpdate() {
    if (state.mode !== "live") return;
    lastCheck = Date.now();
    var prev = (L.manifest() || {}).updated_at;
    L.loadManifest().then(function (m) {
      renderStatus(); renderTape();
      if (m.updated_at !== prev) {
        renderQuotes(true);
        loadDataset({ reveal: false }).then(function () { toast("Prices updated at " + timeHM(m.updated_at)); });
      }
    }).catch(function () { /* keep showing the last data */ });
  }

  // ---------------------------------------------------------------- period
  var PERIOD_YEARS = { "1Y": 1, "3Y": 3, "5Y": 5, "10Y": 10, "20Y": 20, "MAX": 0 };
  function shiftYears(iso, years) {
    var d = new Date(iso + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - years);
    return d.toISOString().slice(0, 10);
  }
  function periodRange() {
    var d = dataset.data.dates, first = d[0], lastD = d[d.length - 1];
    if (state.period === "custom") {
      return { start: state.start && state.start > first ? state.start : first, end: state.end && state.end < lastD ? state.end : lastD };
    }
    var y = PERIOD_YEARS[state.period];
    var s = y ? shiftYears(lastD, y) : first;
    return { start: s < first ? first : s, end: lastD };
  }
  function markPeriod() {
    document.querySelectorAll("#period-presets button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-period") === state.period));
    });
  }
  document.querySelectorAll("#period-presets button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.period = b.getAttribute("data-period"); markPeriod(); C.resetZoom(); compute({ reveal: true });
    });
  });
  ["start", "end"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      if (!$(id).value || !dataset) return;
      var r = periodRange();
      state.start = id === "start" ? $(id).value : r.start;
      state.end = id === "end" ? $(id).value : r.end;
      state.period = "custom"; markPeriod(); C.resetZoom(); compute({ reveal: true });
    });
  });

  // ---------------------------------------------------------------- weights
  var PRESET_NAMES = { equal_weight: "equal", min_variance: "minimum variance", max_sharpe: "maximum Sharpe", risk_parity: "risk parity" };
  function assetName(s) { var a = L.asset(s); return a ? a.name : ""; }

  function buildWeights() {
    var box = $("weights"); box.textContent = "";
    state.symbols.forEach(function (s, i) {
      var id = "w-" + i;
      var numberInput = el("input", { type: "number", id: id, min: "0", max: "100", step: "0.1", "aria-label": "Weight of " + s + " in percent" });
      var range = el("input", { type: "range", min: "0", max: "100", step: "0.1", "aria-label": "Weight of " + s });
      var remove = state.mode === "live" && state.symbols.length > 1
        ? el("button", { type: "button", class: "remove", "aria-label": "Remove " + s, title: "Remove " + s, text: "×" }) : null;
      var row = el("div", { class: "weight-row" }, [
        el("span", { class: "weight-key", style: "background:" + seriesColor(i) }),
        el("label", { class: "weight-name", for: id }, [el("strong", { text: s }), state.mode === "live" ? el("small", { text: assetName(s) }) : null]),
        numberInput, remove, range
      ]);
      function set(v, from) {
        v = Math.max(0, Math.min(100, Number(v) || 0));
        state.weights[s] = v;
        if (from !== numberInput) numberInput.value = v.toFixed(1);
        if (from !== range) range.value = v;
        updateTotal(); markPreset(null); scheduleCompute();
      }
      numberInput.addEventListener("input", function () { set(numberInput.value, numberInput); });
      range.addEventListener("input", function () { set(range.value, range); });
      if (remove) remove.addEventListener("click", function () { removeAsset(s); });
      numberInput.value = state.weights[s].toFixed(1); range.value = state.weights[s];
      row._set = function (v) { numberInput.value = v.toFixed(1); range.value = v; };
      box.appendChild(row);
    });
    updateTotal();
    $("asset-count").textContent = state.symbols.length + " / " + CFG.maxAssets;
    $("asset-search").disabled = state.symbols.length >= CFG.maxAssets;
    $("asset-search").placeholder = state.symbols.length >= CFG.maxAssets ? "Maximum " + CFG.maxAssets + " assets" : "Add a ticker: name or symbol";
  }
  function setWeights(fractions) {
    var rows = $("weights").children;
    state.symbols.forEach(function (s, i) {
      var v = Math.round((fractions[s] || 0) * 1000) / 10;
      state.weights[s] = v; rows[i]._set(v);
    });
    updateTotal();
  }
  function updateTotal() {
    var total = state.symbols.reduce(function (sum, s) { return sum + state.weights[s]; }, 0);
    $("weights-total").textContent = Math.abs(total - 100) < 0.05 ? "Total 100%" : "Total " + total.toFixed(1) + "%, scaled to 100% in the analysis";
  }
  function markPreset(key) {
    document.querySelectorAll("[data-preset]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-preset") === key)); });
  }
  document.querySelectorAll("[data-preset]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (!last) return;
      var key = b.getAttribute("data-preset"), w = {};
      if (key === "equal_weight") state.symbols.forEach(function (s) { w[s] = 1 / state.symbols.length; });
      else w = last.report.optimal[key].weights;
      setWeights(w); markPreset(key); compute({ animate: true });
      toast("Loaded " + PRESET_NAMES[key] + " weights");
    });
  });
  function addAsset(s) {
    if (state.symbols.indexOf(s) > -1) { toast(s + " is already in the portfolio"); return; }
    if (state.symbols.length >= CFG.maxAssets) return;
    state.symbols.push(s);
    state.weights[s] = Math.round(100 / state.symbols.length);
    buildWeights(); markPreset(null); loadDataset({ reveal: true });
    toast("Added " + s + " (" + assetName(s) + ")");
  }
  function removeAsset(s) {
    state.symbols = state.symbols.filter(function (x) { return x !== s; });
    delete state.weights[s];
    buildWeights(); markPreset(null); loadDataset({ reveal: true });
  }

  // ----------------------------------------------------------------- search
  function buildSearch() {
    var input = $("asset-search"), list = $("search-results"), active = -1, items = [];
    function close() { list.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; }
    function show() {
      var q = input.value.trim().toLowerCase();
      list.textContent = ""; items = [];
      if (!q) { close(); return; }
      var all = universe(), starts = [], contains = [];
      all.forEach(function (a) {
        var sym = a.symbol.toLowerCase(), name = a.name.toLowerCase();
        if (sym.indexOf(q) === 0 || sym.replace(/^\^/, "").indexOf(q) === 0) starts.push(a);
        else if (name.indexOf(q) > -1 || a.category.toLowerCase().indexOf(q) > -1) contains.push(a);
      });
      items = starts.concat(contains).slice(0, 8);
      if (!items.length) {
        var raw = input.value.trim().toUpperCase().slice(0, 15);
        var href = CFG.repoUrl + "/issues/new?template=ticker-request.yml&title=" + encodeURIComponent("[Ticker] " + raw) + "&ticker=" + encodeURIComponent(raw);
        list.appendChild(el("li", { class: "empty" }, ["No match among " + all.length + " tracked assets. ",
          el("a", { href: href, target: "_blank", rel: "noopener", text: "Request " + (raw || "a ticker") + " on GitHub" })]));
      }
      items.forEach(function (a, i) {
        var q2 = a.quote || {}, ch = q2.change;
        var li = el("li", { role: "option", id: "opt-" + i, "aria-selected": "false" }, [
          el("span", { class: "opt-main" }, [el("strong", { text: a.symbol }), el("span", { text: a.name })]),
          el("span", { class: "opt-side" }, [el("small", { text: a.category }),
            ch !== null && ch !== undefined ? el("span", { class: "chg " + (ch >= 0 ? "up" : "down"), text: (ch >= 0 ? "▲ " : "▼ ") + pct(Math.abs(ch)) }) : null])
        ]);
        li.addEventListener("mousedown", function (e) { e.preventDefault(); pick(i); });
        list.appendChild(li);
      });
      list.hidden = false; input.setAttribute("aria-expanded", "true");
    }
    function highlight(i) {
      Array.prototype.forEach.call(list.children, function (li, k) { li.setAttribute("aria-selected", String(k === i)); });
      active = i;
      if (i >= 0) input.setAttribute("aria-activedescendant", "opt-" + i); else input.removeAttribute("aria-activedescendant");
    }
    function pick(i) { var a = items[i]; if (!a) return; input.value = ""; close(); addAsset(a.symbol); }
    input.addEventListener("input", show);
    input.addEventListener("focus", show);
    input.addEventListener("blur", function () { setTimeout(close, 120); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); highlight(Math.min(items.length - 1, active + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); highlight(Math.max(0, active - 1)); }
      else if (e.key === "Enter") { e.preventDefault(); pick(active >= 0 ? active : 0); }
      else if (e.key === "Escape") { close(); }
    });
  }

  function buildBenchmark() {
    var s = $("benchmark"); s.textContent = "";
    s.appendChild(el("option", { value: "", text: "None" }));
    if (state.mode === "live") {
      var groups = {};
      universe().forEach(function (a) { (groups[a.category] = groups[a.category] || []).push(a); });
      Object.keys(groups).forEach(function (g) {
        var og = el("optgroup", { label: g });
        groups[g].forEach(function (a) { og.appendChild(el("option", { value: a.symbol, text: a.symbol + ", " + a.name })); });
        s.appendChild(og);
      });
    } else {
      dataset.data.assets.forEach(function (a) { s.appendChild(el("option", { value: a, text: a })); });
    }
    s.value = state.benchmark;
  }

  // -------------------------------------------------------------- settings
  function bind(id, fn, evt, reload) {
    $(id).addEventListener(evt || "change", function () { fn($(id).value); if (reload) loadDataset({ reveal: true }); else scheduleCompute(); });
  }
  bind("rebalance", function (v) { state.rebalance = v; });
  bind("rf", function (v) { state.rf = (Number(v) || 0) / 100; }, "input");
  bind("var-level", function (v) { state.level = Number(v); });
  bind("window", function (v) { state.window = Number(v); });
  bind("max-weight", function (v) {
    var minCap = Math.ceil(100 / state.symbols.length);
    state.cap = Math.max(minCap, Math.min(100, Number(v) || 100)) / 100;
  });
  $("benchmark").addEventListener("change", function () {
    state.benchmark = $("benchmark").value;
    if (state.mode === "live") loadDataset({ reveal: true }); else compute({ reveal: true });
  });
  $("base-currency").addEventListener("change", function () {
    state.base = $("base-currency").value === "local" ? null : $("base-currency").value;
    loadDataset({ reveal: true });
  });
  $("log-scale").addEventListener("change", function () { state.logScale = $("log-scale").checked; if (last) renderGrowth(last, { animate: false }); });
  bind("mc-amount", function (v) { state.mc.amount = Math.max(1, Number(v) || 10000); }, "input");
  bind("mc-years", function (v) { state.mc.years = Number(v); });
  bind("mc-block", function (v) { state.mc.block = Number(v); });
  $("reset-zoom").addEventListener("click", function () { C.resetZoom(); });
  $("estimator").addEventListener("change", function () { state.estimator = $("estimator").value; cache.key = ""; compute({ animate: true }); });
  $("pin-portfolio").addEventListener("click", function () {
    var w = {}; state.symbols.forEach(function (s) { w[s] = state.weights[s]; });
    state.compare = w; toast("Pinned. Change the weights to compare with it");
    loadDataset({});
  });
  $("unpin-portfolio").addEventListener("click", function () { state.compare = null; loadDataset({}); });
  document.querySelectorAll("#tabs [role=tab]").forEach(function (b) {
    b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); });
    b.addEventListener("keydown", function (e) {
      var i = TABS.indexOf(b.getAttribute("data-tab"));
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        var next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
        showTab(next); $("tabbtn-" + next).focus();
      }
    });
  });
  $("print-report").addEventListener("click", printReport);

  $("file-input").addEventListener("change", function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = E.parseCSV(String(reader.result));
        state.mode = "file"; datasetVersion++;
        $("notice").hidden = true;
        useFileData(parsed, file.name); toast("Loaded " + file.name);
      } catch (err) { $("data-error").textContent = err.message; $("data-error").hidden = false; }
      e.target.value = "";
    };
    reader.readAsText(file);
  });
  $("back-live").addEventListener("click", function () { location.reload(); });
  $("download-sample").addEventListener("click", function () { download("sample_prices.csv", window.PA_SAMPLE_CSV, "text/csv"); });
  $("share").addEventListener("click", function () {
    writeHash();
    var url = location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { toast("Link copied: it opens this exact portfolio"); }, function () { toast(url); });
    else toast(url);
  });
  $("export-json").addEventListener("click", function () {
    if (!last) return;
    var r = Object.assign({}, last.report); delete r._series;
    r.data = { mode: state.mode, base_currency: dataset.base || "local", source: state.mode === "live" ? L.manifest().source : state.fileName,
      updated_at: state.mode === "live" ? L.manifest().updated_at : null };
    download("portfolio-report.json", JSON.stringify(r, null, 2), "application/json");
  });
  $("export-csv").addEventListener("click", function () {
    if (!last) return;
    var s = last.report._series, w = E.wealth(s.returns), dd = E.drawdownSeries(s.returns);
    var lines = ["date,portfolio_value,drawdown,daily_return", last.data.dates[0] + ",1,0,"];
    s.dates.forEach(function (d, i) { lines.push([d, w[i + 1], dd[i + 1], s.returns[i]].join(",")); });
    download("portfolio-series.csv", lines.join("\n"), "text/csv");
  });

  // --------------------------------------------------------------- compute
  var scheduleCompute = debounce(function () { compute({ animate: true }); }, 80);

  function compute(opts) {
    if (!dataset) return;
    opts = opts || {};
    try {
      var r = periodRange(), full = dataset.data;
      var i0 = full.dates.findIndex(function (d) { return d >= r.start; });
      var i1 = full.dates.length - 1;
      while (i1 > 0 && full.dates[i1] > r.end) i1--;
      if (i0 < 0 || i1 - i0 < 2) throw new Error("Not enough dates in this period.");
      var data = { assets: full.assets, dates: full.dates.slice(i0, i1 + 1), prices: full.prices.slice(i0, i1 + 1) };
      var bp = dataset.benchmarkPrices ? dataset.benchmarkPrices.slice(i0, i1 + 1) : null;
      var weights = {}, any = false;
      state.symbols.forEach(function (s) { weights[s] = state.weights[s]; if (state.weights[s] > 0) any = true; });
      if (!any) state.symbols.forEach(function (s) { weights[s] = 1; });
      var minCap = Math.ceil(100 / data.assets.length) / 100;
      var benchName = state.benchmark || null;
      var report = E.analyze(data, {
        weights: weights, rebalance: state.rebalance, rf: state.rf, level: state.level,
        benchmark: benchName, benchmarkPrices: bp, maxWeight: Math.max(state.cap, minCap)
      });
      var s = report._series, m = s.moments, cap = Math.max(state.cap, minCap);
      // The optimizers use the chosen covariance estimator; descriptive risk keeps the sample covariance.
      var lw = state.estimator === "ledoit_wolf" ? M.ledoitWolf(s.assetReturns) : null;
      var opt = lw ? { mu: m.mu, cov: lw.cov } : m;
      var key = [data.assets.join(","), data.dates[0], data.dates[data.dates.length - 1], state.cap, state.rf, dataset.base, state.estimator].join("|");
      if (cache.key !== key) {
        cache.key = key;
        cache.frontier = E.frontier(opt.mu, opt.cov, cap, s.rfA, 90);
        cache.cloud = E.randomPortfolios(data.assets.length, 2500, 42, cap).map(function (w) {
          var st = E.portfolioStats(w, opt.mu, opt.cov, s.rfA); st.weights = w; return st;
        });
        cache.optimal = null;
        if (lw) {
          cache.optimal = {};
          [["min_variance", E.minVariance(opt.cov, cap)], ["max_sharpe", E.maxSharpe(opt.mu, opt.cov, s.rfA, cap)], ["risk_parity", E.riskParity(opt.cov)]]
            .forEach(function (pair) {
              var st = E.portfolioStats(pair[1], opt.mu, opt.cov, s.rfA), w = {};
              data.assets.forEach(function (a, i) { w[a] = pair[1][i]; });
              cache.optimal[pair[0]] = { weights: w, "return": st["return"], volatility: st.volatility, sharpe: st.sharpe };
            });
        }
      }
      if (cache.optimal) report.optimal = cache.optimal;
      var cmp = null;
      if (state.compare && dataset.extraPrices !== undefined) cmp = compareSeries(data, i0, i1);
      last = { report: report, data: data, benchmarkPrices: bp, benchmarkName: benchName, opt: opt,
        shrinkage: lw ? lw.delta : null, compare: cmp, range: [i0, i1] };
      $("data-error").hidden = true;
      $("start").min = full.dates[0]; $("start").max = full.dates[full.dates.length - 1];
      $("end").min = full.dates[0]; $("end").max = full.dates[full.dates.length - 1];
      $("start").value = data.dates[0]; $("end").value = data.dates[data.dates.length - 1];
      render(last, opts);
      writeHash();
      document.body.classList.add("ready");
    } catch (err) {
      $("data-error").textContent = err.message; $("data-error").hidden = false;
    }
  }

  // ----------------------------------------------------------------- render
  var TABS = ["overview", "risk", "optimize", "backtest", "stress", "factors", "projection", "holdings", "details"];
  var renderVersion = 0, renderedTab = {};
  function render(res, opts) {
    opts = opts || {};
    renderVersion++;
    renderPeriodNote(res); renderHero(res); renderKpis(res);
    renderTab(state.tab, opts);
  }
  function renderTab(tab, opts) {
    if (!last) return;
    opts = opts || {};
    var res = last, o = { reveal: !!opts.reveal, animate: opts.animate !== false };
    renderedTab[tab] = renderVersion;
    if (tab === "overview") { renderGrowth(res, o); renderCompare(res); renderDrawdown(res, o); renderMonthly(res, o); }
    else if (tab === "risk") { S.riskModels(api(), res, o); renderRolling(res, o); renderRisk(res, o); renderDistribution(res, o); renderCorrelation(res, o); }
    else if (tab === "optimize") { renderFrontier(res, o); renderOptimalTable(res); S.blackLitterman(api(), res, o); }
    else if (tab === "backtest") S.backtest(api(), res, o);
    else if (tab === "stress") S.stress(api(), res, o);
    else if (tab === "factors") S.factors(api(), res, o);
    else if (tab === "projection") renderMonteCarlo(res, o);
    else if (tab === "holdings") S.holdings(api(), res, o);
    else if (tab === "details") renderMetrics(res);
  }
  function showTab(tab, quiet) {
    if (TABS.indexOf(tab) === -1) tab = "overview";
    state.tab = tab;
    TABS.forEach(function (t) {
      var on = t === tab;
      $("tab-" + t).hidden = !on;
      $("tabbtn-" + t).setAttribute("aria-selected", String(on));
      $("tabbtn-" + t).tabIndex = on ? 0 : -1;
    });
    if (!quiet) writeHash();
    if (last && renderedTab[tab] !== renderVersion) renderTab(tab, { reveal: true });
  }

  /* One sentence that says what happened to this portfolio, in plain words. */
  function renderHero(res) {
    var r = res.report, p = r.summary.Portfolio, years = r.period.observations / E.P;
    var mix = res.data.assets.map(function (a) { return pct(r.weights[a], 0) + " " + a; }).join(", ");
    var cur = dataset.base ? ({ USD: "US dollars", EUR: "euros", GBP: "pounds", CHF: "Swiss francs", JPY: "yen" }[dataset.base] || dataset.base) : "local currencies";
    $("hero-mix").textContent = mix + (state.mode === "live" ? ", measured in " + cur : "") + ", rebalanced " +
      ({ daily: "daily", monthly: "monthly", quarterly: "quarterly", none: "never" }[r.settings.rebalance]) + ".";
    var h = $("hero-sentence"); h.textContent = "";
    function b(text, cls) { return el("b", { class: cls || null, text: text }); }
    var span = years >= 1.5 ? "Over the last " + (years < 9.5 ? years.toFixed(1).replace(/\.0$/, "") : Math.round(years)) + " years" : "Over the last " + Math.round(years * 12) + " months";
    var verb = p.cagr >= 0 ? " this portfolio grew " : " this portfolio lost ";
    [span + verb, b(pct(Math.abs(p.cagr), 1) + " a year"), " with a volatility of ", b(pct(p.volatility, 1)), ". Its worst fall was ",
      b(pct(p.max_drawdown, 1), "neg"), d(r.drawdown)].forEach(function (x) { h.appendChild(typeof x === "string" ? document.createTextNode(x) : x); });
    function d(dd) { return dd.recovery ? ", and it took " + Math.round(dd.periods_to_recovery / 21) + " months to recover." : " and it has not recovered yet."; }
    if (r.benchmark && res.benchmarkName) {
      var bench = res.benchmarkPrices ? null : r.summary[res.benchmarkName];
      var bc = bench ? bench.cagr : E.summary(r._series.benchmarkReturns, r.settings.risk_free, r.settings.var_level).cagr;
      var diff = p.cagr - bc;
      [" It ", diff >= 0 ? "beat " : "trailed ", res.benchmarkName, " by ", b(Math.abs(diff * 100).toFixed(1) + " points a year", diff >= 0 ? "pos" : "neg"), "."]
        .forEach(function (x) { h.appendChild(typeof x === "string" ? document.createTextNode(x) : x); });
    }
  }

  /* Pinned portfolio: returns over the same dates, for the comparison. */
  function compareSeries(data, i0, i1) {
    var full = dataset.data, w = state.compare, syms = Object.keys(w);
    var cols = syms.map(function (s) {
      var j = full.assets.indexOf(s);
      if (j > -1) return full.prices.slice(i0, i1 + 1).map(function (row) { return row[j]; });
      return dataset.extraPrices[s] ? dataset.extraPrices[s].slice(i0, i1 + 1) : null;
    });
    if (cols.some(function (c) { return !c; })) return null;
    var d = { assets: syms, dates: data.dates, prices: data.dates.map(function (_, t) { return cols.map(function (c) { return c[t]; }); }) };
    var target = E.normalizeWeights(w, syms), sim = E.simulate(d, target, state.rebalance);
    return { name: "Pinned", returns: sim.returns, summary: E.summary(sim.returns, state.rf, state.level), weights: target, assets: syms };
  }
  function renderCompare(res) {
    var c = res.compare, t = $("compare-table");
    $("unpin-portfolio").hidden = !state.compare; $("pin-portfolio").textContent = state.compare ? "Pin current weights instead" : "Pin this portfolio";
    t.hidden = !c; t.textContent = "";
    if (!c) { $("compare-note").textContent = "Pin the current weights, then change them: both portfolios are drawn on the charts and compared here."; return; }
    $("compare-note").textContent = "Pinned: " + c.assets.map(function (a, i) { return pct(c.weights[i], 0) + " " + a; }).join(", ") + ".";
    var p = res.report.summary.Portfolio, rows = [["CAGR", "cagr", pct, 1], ["Volatility", "volatility", pct, -1], ["Sharpe ratio", "sharpe", num, 1],
      ["Max drawdown", "max_drawdown", pct, 1], ["VaR " + Math.round(state.level * 100) + "%, 1 day", "var_historical", pct, -1]];
    t.appendChild(el("thead", null, [el("tr", null, [el("th", { text: "" }), el("th", { text: "Current" }), el("th", { text: "Pinned" }), el("th", { text: "Difference" })])]));
    var tb = el("tbody");
    rows.forEach(function (row) {
      var a = p[row[1]], bb = c.summary[row[1]], diff = a - bb, better = diff * row[3] > 0;
      tb.appendChild(el("tr", null, [el("th", { scope: "row", text: row[0] }), el("td", { text: row[2](a) }), el("td", { text: row[2](bb) }),
        el("td", { class: Math.abs(diff) < 1e-12 ? "muted" : (better ? "num-pos" : "num-neg"), text: (diff > 0 ? "+" : diff < 0 ? MINUS : "") + row[2](Math.abs(diff)) })]));
    });
    t.appendChild(tb);
  }

  /* A printable report: the overview, risk and stress tabs one after the other. */
  function printReport() {
    if (!last) return;
    var keep = state.tab, panels = ["overview", "risk", "stress"];
    document.body.classList.add("printing");
    panels.forEach(function (t) { $("tab-" + t).setAttribute("data-print", ""); $("tab-" + t).hidden = false; if (renderedTab[t] !== renderVersion) renderTab(t, { animate: false }); });
    setTimeout(function () { window.print(); }, 400);
    window.addEventListener("afterprint", function done() {
      window.removeEventListener("afterprint", done);
      document.body.classList.remove("printing");
      panels.forEach(function (t) { $("tab-" + t).removeAttribute("data-print"); });
      showTab(keep, true);
    });
  }

  /* What sections.js needs from the app. */
  function api() {
    return { state: state, get dataset() { return dataset; }, el: el, $: $, pct: pct, num: num, fmtDate: fmtDate, money: money, css: css,
      seriesColor: seriesColor, infoButton: infoButton, fillInfoSlots: fillInfoSlots, toast: toast, storage: storage,
      setWeights: setWeights, markPreset: markPreset, compute: compute, writeHash: writeHash, MINUS: MINUS,
      showTab: showTab, version: renderVersion, debounce: debounce };
  }

  function renderPeriodNote(res) {
    var p = res.report.period, cur = dataset.base ? "in " + dataset.base : "in local currencies";
    $("period-note").textContent = "From " + fmtDate(p.start) + " to " + fmtDate(p.end) + ", " + p.observations.toLocaleString("en-US") +
      " daily returns" + (state.mode === "live" ? ", " + cur : "") + ". Past results do not predict future ones.";
  }

  // KPI tiles: built once, then values count up to their new level.
  var KPIS = [
    ["cagr", "CAGR", function (r) { return r.summary.Portfolio.cagr; }, pct, function (r) { return "Total " + pct(r.summary.Portfolio.total_return, 1) + " over " + (r.period.observations / E.P).toFixed(1) + " years"; }],
    ["volatility", "Volatility", function (r) { return r.summary.Portfolio.volatility; }, pct, function () { return "Annualized, from daily returns"; }],
    ["sharpe", "Sharpe ratio", function (r) { return r.summary.Portfolio.sharpe; }, num, function (r) { return "Risk-free rate " + pct(r.settings.risk_free); }],
    ["sortino", "Sortino ratio", function (r) { return r.summary.Portfolio.sortino; }, num, function () { return "Downside deviation below risk-free"; }],
    ["max_drawdown", "Max drawdown", function (r) { return r.summary.Portfolio.max_drawdown; }, pct, function (r) { return fmtDate(r.drawdown.peak) + " → " + fmtDate(r.drawdown.trough); }],
    ["var_historical", function (r) { return "VaR " + Math.round(r.settings.var_level * 100) + "%, 1 day"; }, function (r) { return r.summary.Portfolio.var_historical; }, pct, function (r) { return "Historical; Gaussian gives " + pct(r.summary.Portfolio.var_gaussian); }],
    ["cvar_historical", function (r) { return "CVaR " + Math.round(r.settings.var_level * 100) + "%, 1 day"; }, function (r) { return r.summary.Portfolio.cvar_historical; }, pct, function () { return "Average loss beyond VaR"; }],
    ["diversification_ratio", "Diversification ratio", function (r) { return r.risk.diversification_ratio; }, num, function () { return "1.00 = no diversification"; }]
  ];
  var BENCH_KPIS = [
    ["beta", "Beta", function (r) { return r.benchmark.beta; }, num, function (r) { return "vs " + r.settings.benchmark + ", correlation " + num(r.benchmark.correlation); }],
    ["alpha", "Alpha", function (r) { return r.benchmark.alpha; }, pct, function (r) { return "vs " + r.settings.benchmark + ", annualized"; }],
    ["tracking_error", "Tracking error", function (r) { return r.benchmark.tracking_error; }, pct, function (r) { return "vs " + r.settings.benchmark; }],
    ["information_ratio", "Information ratio", function (r) { return r.benchmark.information_ratio; }, num, function (r) { return "vs " + r.settings.benchmark; }]
  ];
  function buildKpis(box, specs) {
    if (box.childElementCount) return;
    specs.forEach(function (k) {
      var lab = el("span", { class: "kpi-label-text" });
      box.appendChild(el("div", { class: "kpi" }, [
        el("div", { class: "kpi-label" }, [lab, infoButton(k[0])]),
        el("div", { class: "kpi-value" }), el("div", { class: "kpi-sub" })
      ]));
    });
  }
  function fillKpis(box, specs, r) {
    specs.forEach(function (k, i) {
      var tile = box.children[i];
      tile.querySelector(".kpi-label-text").textContent = typeof k[1] === "function" ? k[1](r) : k[1];
      animateValue(tile.querySelector(".kpi-value"), k[2](r), k[3]);
      var sub = k[4](r); tile.querySelector(".kpi-sub").textContent = sub; tile.querySelector(".kpi-sub").title = sub;
    });
  }
  function renderKpis(res) {
    var r = res.report;
    buildKpis($("kpis"), KPIS); fillKpis($("kpis"), KPIS, r);
    $("kpis-bench").hidden = !r.benchmark;
    if (r.benchmark) { buildKpis($("kpis-bench"), BENCH_KPIS); fillKpis($("kpis-bench"), BENCH_KPIS, r); }
  }

  // -------------------------------------------------------------- live UI
  function renderStatus() {
    var pill = $("data-pill"), m = L.manifest();
    pill.textContent = "";
    var dot = el("span", { class: "dot" }), text;
    if (state.mode === "live" && m) {
      var open = m.assets.some(function (a) { return a.quote && a.quote.market_open && a.type !== "crypto"; });
      pill.className = "pill " + (m.simulated ? "sim" : open ? "live" : "idle");
      text = (m.simulated ? "Simulated data, " : open ? "Live, " : "Markets closed, ") + "updated " + timeHM(m.updated_at) + " (" + ago(m.updated_at) + ")";
      pill.title = "Source: " + m.source + ". Refreshed about every " + m.refresh_minutes + " minutes; this page checks for new data every " + CFG.pollMinutes + " minutes.";
    } else if (state.mode === "file") {
      pill.className = "pill idle"; text = "Your file: " + state.fileName;
    } else if (state.mode === "sample") {
      pill.className = "pill sim"; text = "Sample data (simulated)";
    } else {
      pill.className = "pill idle"; text = "Loading market data…";
    }
    pill.appendChild(dot); pill.appendChild(document.createTextNode(text));
    var ds = $("data-status");
    ds.textContent = state.mode === "live" && m
      ? universe().length + " assets tracked from " + (m.simulated ? "simulated prices" : "Yahoo Finance") + ", as of " + fmtDate(m.updated_at.slice(0, 10)) + " " + timeHM(m.updated_at)
      : state.mode === "file" ? state.fileName + ", " + state.symbols.length + " assets" : state.mode === "sample" ? "Simulated sample, 4 assets" : "";
  }

  function changeNode(ch, cls) {
    if (ch === null || ch === undefined) return el("span", { class: cls, text: "–" });
    return el("span", { class: cls + " " + (ch >= 0 ? "up" : "down"), text: (ch >= 0 ? "▲ " : "▼ ") + pct(Math.abs(ch)) });
  }

  function renderTape() {
    var m = L.manifest(), tape = $("tape-track");
    if (state.mode !== "live" || !m) { $("tape").hidden = true; return; }
    $("tape").hidden = false;
    tape.textContent = "";
    var items = m.featured.map(function (s) { return L.asset(s); }).filter(function (a) { return a && a.quote; });
    for (var copy = 0; copy < 2; copy++) {
      items.forEach(function (a) {
        var b = el("button", { type: "button", class: "tape-item", title: "Add " + a.name + " to the portfolio", tabindex: copy ? "-1" : null, "aria-hidden": copy ? "true" : null }, [
          el("strong", { text: a.name }), el("span", { class: "tape-price", text: money(a.quote.price) }), changeNode(a.quote.change, "chg")
        ]);
        b.addEventListener("click", function () { addAsset(a.symbol); });
        tape.appendChild(b);
      });
    }
    tape.style.animationDuration = Math.max(40, items.length * 5) + "s";
  }

  function renderQuotes(flash) {
    var box = $("quotes");
    if (state.mode !== "live") { box.hidden = true; return; }
    box.hidden = false; box.textContent = "";
    var list = state.symbols.slice();
    if (state.benchmark && list.indexOf(state.benchmark) === -1) list.push(state.benchmark);
    list.forEach(function (s, i) {
      var a = L.asset(s); if (!a) return;
      var q = a.quote || {}, isBench = i >= state.symbols.length;
      var status = q.market_open === true ? el("span", { class: "mkt open", text: "Open" })
        : q.market_open === false ? el("span", { class: "mkt", text: "Closed" }) : null;
      var canvas = el("canvas", { class: "spark", "aria-hidden": "true" });
      var card = el("article", { class: "quote" + (flash ? " flash" : ""), "aria-label": s + " quote" }, [
        el("div", { class: "quote-top" }, [
          el("span", { class: "weight-key", style: "background:" + (isBench ? css("--ink-2") : seriesColor(i)) }),
          el("strong", { text: s }),
          a.quality && a.quality.length ? el("span", { class: "tag warn", text: "check", title: a.quality.join("\n") }) : null, status
        ]),
        el("div", { class: "quote-name", title: a.name }, [isBench ? el("span", { class: "tag", text: "Benchmark" }) : null, a.name]),
        el("div", { class: "quote-row" }, [
          el("span", { class: "quote-price", text: money(q.price) }),
          el("span", { class: "quote-cur", text: a.currency }),
          changeNode(q.change, "chg")
        ]),
        canvas,
        el("div", { class: "quote-time", text: q.time ? (q.session && q.session !== new Date().toISOString().slice(0, 10) ? "Last session " + fmtDate(q.session) : "As of " + timeHM(q.time)) : "" })
      ]);
      box.appendChild(card);
      requestAnimationFrame(function () {
        C.sparkline(canvas, q.spark, q.change >= 0 ? css("--up") : css("--down"), q.prev_close);
      });
    });
  }

  // ---------------------------------------------------------------- charts
  function benchmarkReturns(res) { return res.report._series.benchmarkReturns; }

  function renderGrowth(res, o) {
    C.growth(res, { logScale: state.logScale, benchmarkPrices: res.benchmarkPrices, benchmarkName: res.benchmarkName,
      compare: res.compare, reveal: o && o.reveal, animate: false });
  }
  function renderDrawdown(res, o) {
    var d = res.report.drawdown;
    $("drawdown-note").textContent = "Worst: " + pct(d.max_drawdown) + " from " + fmtDate(d.peak) + " to " + fmtDate(d.trough) +
      (d.recovery ? ", recovered on " + fmtDate(d.recovery) + " (" + d.periods_to_recovery + " trading days later)" : ", not recovered yet");
    C.drawdown(res, { benchmarkReturns: benchmarkReturns(res), benchmarkName: res.benchmarkName, compare: res.compare, reveal: o.reveal });
  }
  function renderRolling(res, o) {
    var r = res.report, s = r._series, k = state.window, br = benchmarkReturns(res);
    var enough = s.returns.length >= k, empty = enough ? "" : "Not enough data for a " + k + "-day window";
    var labels = enough ? s.dates.slice(k - 1) : [];
    var vol = [], sh = [], dash = { borderWidth: 1.5, borderDash: [5, 3] };
    if (enough) {
      vol.push(C.lineDataset("Portfolio", E.rollingVolatility(s.returns, k), css("--ink")));
      sh.push(C.lineDataset("Portfolio", E.rollingSharpe(s.returns, k, r.settings.risk_free), css("--ink")));
      if (br) {
        vol.push(C.lineDataset(res.benchmarkName, E.rollingVolatility(br, k), css("--ink-2"), dash));
        sh.push(C.lineDataset(res.benchmarkName, E.rollingSharpe(br, k, r.settings.risk_free), css("--ink-2"), dash));
      }
    }
    var ro = { reveal: o.reveal };
    C.rolling("chart-rvol", labels, vol, function (v) { return pct(v, 0); }, empty, null, ro);
    C.rolling("chart-rsharpe", labels, sh, function (v) { return num(v, 1); }, empty, 0, ro);
    $("card-rbeta").hidden = !br;
    if (br) {
      C.rolling("chart-rbeta", labels, enough ? [C.lineDataset("Beta vs " + res.benchmarkName, E.rollingBeta(s.returns, br, k), css("--ink"))] : [],
        function (v) { return num(v, 2); }, empty, 1, ro);
    }
  }

  function weightsText(w, assets) { return assets.map(function (a, i) { return a + " " + pct(Array.isArray(w) ? w[i] : w[a], 1); }); }

  function renderFrontier(res, o) {
    var r = res.report, s = r._series, m = res.opt, assets = res.data.assets;
    $("frontier-note").textContent = (res.shrinkage !== null ? "Covariance shrunk " + pct(res.shrinkage, 0) + " of the way to the constant-correlation target (Ledoit-Wolf). " : "Sample covariance. ") +
      "Expected returns are historical means. Click any point to load its weights.";
    var toPoint = function (p) { return { x: p.volatility, y: p["return"], w: p.weights, sharpe: p.sharpe }; };
    var frontierPts = cache.frontier.map(toPoint), opt = r.optimal, tangent = opt.max_sharpe;
    var xs = frontierPts.map(function (p) { return p.x; }).concat(cache.cloud.map(function (p) { return p.volatility; }));
    var xMin = Math.min.apply(null, xs), xMax = Math.max.apply(null, xs), cmlFrom = Math.max(0, xMin * 0.85);
    var special = function (key, label, style, radius) {
      var oo = opt[key], w = assets.map(function (a) { return oo.weights[a]; }), stroked = style === "star";
      return { type: "scatter", label: label, data: [{ x: oo.volatility, y: oo["return"], w: w, sharpe: oo.sharpe }],
        pointStyle: style, pointRadius: radius || 8, pointHoverRadius: (radius || 8) + 2, backgroundColor: css("--ink"),
        borderColor: stroked ? css("--ink") : css("--surface"), borderWidth: stroked ? 2.5 : 2,
        pointLabels: [label], labelPriority: key === "max_sharpe" ? 4 : 3, order: 0 };
    };
    var current = E.portfolioStats(s.target, m.mu, m.cov, s.rfA);
    var datasets = [
      { type: "scatter", label: "Random portfolios", data: cache.cloud.map(toPoint), backgroundColor: rgba(css("--ink-3"), 0.3),
        borderWidth: 0, pointRadius: 2.4, pointHoverRadius: 5, pointStyle: "circle", order: 5 },
      { type: "line", label: "Efficient frontier", data: frontierPts, borderColor: css("--ink"), backgroundColor: css("--ink"),
        borderWidth: 2.25, pointRadius: 0, pointHitRadius: 6, pointHoverRadius: 4, pointStyle: "line", order: 2 },
      { type: "line", label: "Capital market line", data: [{ x: cmlFrom, y: s.rfA + tangent.sharpe * cmlFrom }, { x: xMax, y: s.rfA + tangent.sharpe * xMax }],
        borderColor: css("--ink-2"), backgroundColor: css("--ink-2"), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHitRadius: 0, pointStyle: "line", order: 3 }
    ];
    assets.forEach(function (a, j) {
      var w = assets.map(function (_, k) { return k === j ? 1 : 0; }), vol = Math.sqrt(m.cov[j][j]);
      datasets.push({ type: "scatter", label: a, data: [{ x: vol, y: m.mu[j], w: w, sharpe: (m.mu[j] - s.rfA) / vol }],
        backgroundColor: seriesColor(j), borderColor: css("--surface"), borderWidth: 2, pointRadius: 6.5, pointHoverRadius: 8,
        pointStyle: "circle", pointLabels: [a], labelPriority: 1, order: 1 });
    });
    datasets.push(special("min_variance", "Min variance", "triangle"));
    datasets.push(special("max_sharpe", "Max Sharpe", "star", 10));
    datasets.push(special("risk_parity", "Risk parity", "rectRot"));
    datasets.push({ type: "scatter", label: "Your portfolio", data: [{ x: current.volatility, y: current["return"], w: s.target, sharpe: current.sharpe }],
      pointStyle: "circle", pointRadius: 8, pointHoverRadius: 10, backgroundColor: css("--surface"), borderColor: css("--ink"),
      borderWidth: 3, pointLabels: ["Your portfolio"], labelPriority: 5, order: 0 });

    C.draw("chart-frontier", {
      type: "scatter",
      data: { datasets: datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: C.reduced ? 0 : 500, easing: "easeOutQuart" },
        interaction: { mode: "nearest", intersect: false },
        scales: {
          x: C.valueAxis(function (v) { return pct(v, 0); }, { type: "linear", title: { display: true, text: "Volatility (annualized)", color: css("--ink-2") } }),
          y: C.valueAxis(function (v) { return pct(v, 0); }, { title: { display: true, text: "Expected return (annualized mean)", color: css("--ink-2") } })
        },
        onClick: function (evt, _, chart) {
          var hit = chart.getElementsAtEventForMode(evt, "nearest", { intersect: false }, true)[0];
          if (!hit) return;
          var pt = chart.data.datasets[hit.datasetIndex].data[hit.index];
          if (!pt.w) return;
          var w = {}; assets.forEach(function (a, i) { w[a] = pt.w[i]; });
          setWeights(w); markPreset(null); compute({ animate: true });
          toast("Loaded: " + weightsText(pt.w, assets).join(", "));
        },
        onHover: function (evt, els) { evt.native.target.style.cursor = els.length ? "pointer" : "default"; },
        plugins: {
          legend: C.legend(),
          tooltip: C.tooltip({ callbacks: {
            labelPointStyle: function (c) { return { pointStyle: c.dataset.pointStyle, rotation: 0 }; },
            title: function (it) { return it[0].dataset.label; },
            label: function (c) { return "Return " + pct(c.raw.y, 1) + ", volatility " + pct(c.raw.x, 1) + ", Sharpe " + num(c.raw.sharpe); },
            afterBody: function (it) { var w = it[0].raw.w; return w ? weightsText(w, assets) : []; },
            footer: function (it) { return it[0].raw.w ? "Click to load these weights" : ""; }
          } })
        }
      }
    }, { animate: o.animate, reveal: false });
  }

  function renderOptimalTable(res) {
    var r = res.report, s = r._series, m = res.opt, assets = res.data.assets, t = $("optimal-table");
    t.textContent = "";
    var head = el("tr", null, [el("th", { scope: "col", text: "Portfolio" }), el("th", { scope: "col", text: "Return" }),
      el("th", { scope: "col", text: "Volatility" }), el("th", { scope: "col", text: "Sharpe" })]);
    assets.forEach(function (a, i) { head.appendChild(el("th", { scope: "col" }, [el("span", { class: "col-key", style: "background:" + seriesColor(i) }), a])); });
    head.appendChild(el("th", { scope: "col", text: "" }));
    t.appendChild(el("thead", null, [head]));
    var rows = [
      ["circle", "Your portfolio", s.target, null],
      ["", "Equal weight", assets.map(function () { return 1 / assets.length; }), "equal_weight"],
      ["triangle", "Min variance", assets.map(function (a) { return r.optimal.min_variance.weights[a]; }), "min_variance"],
      ["star", "Max Sharpe", assets.map(function (a) { return r.optimal.max_sharpe.weights[a]; }), "max_sharpe"],
      ["diamond", "Risk parity", assets.map(function (a) { return r.optimal.risk_parity.weights[a]; }), "risk_parity"]
    ];
    var body = el("tbody");
    rows.forEach(function (row) {
      var st = E.portfolioStats(row[2], m.mu, m.cov, s.rfA);
      var name = el("th", { scope: "row" }, [el("span", { class: "shape " + row[0], style: row[0] ? null : "opacity:0" }), row[1]]);
      if (row[3]) name.appendChild(infoButton(row[3]));
      var tr = el("tr", null, [name, el("td", { text: pct(st["return"], 1) }), el("td", { text: pct(st.volatility, 1) }), el("td", { text: num(st.sharpe) })]);
      row[2].forEach(function (w) { tr.appendChild(el("td", { text: pct(w, 1) })); });
      var cell = el("td");
      if (row[3]) {
        var btn = el("button", { type: "button", class: "ghost", text: "Load" });
        btn.addEventListener("click", function () {
          var w = {}; assets.forEach(function (a, i) { w[a] = row[2][i]; });
          setWeights(w); markPreset(row[3]); compute({ animate: true }); toast("Loaded " + PRESET_NAMES[row[3]] + " weights");
        });
        cell.appendChild(btn);
      }
      tr.appendChild(cell); body.appendChild(tr);
    });
    t.appendChild(body);
    t.appendChild(el("caption", { text: "Return and volatility are annualized from daily data (arithmetic mean). Sharpe as with daily rebalancing; it matches the historical Sharpe ratio of that portfolio." }));
  }

  function renderRisk(res, o) {
    var r = res.report, assets = res.data.assets;
    $("dr-note").textContent = "Portfolio volatility " + pct(r.risk.volatility, 1) + ", diversification ratio " + num(r.risk.diversification_ratio);
    var lg = C.legend(); lg.labels.pointStyle = "rect";
    C.draw("chart-risk", {
      type: "bar",
      data: { labels: assets, datasets: [
        { label: "Weight", data: assets.map(function (a) { return r.weights[a]; }), backgroundColor: css("--s1"), borderRadius: 4, borderSkipped: "start", barPercentage: 0.85, categoryPercentage: 0.7 },
        { label: "Share of risk", data: assets.map(function (a) { return r.risk.percent[a]; }), backgroundColor: css("--s2"), borderRadius: 4, borderSkipped: "start", barPercentage: 0.85, categoryPercentage: 0.7 }
      ] },
      options: {
        indexAxis: "y", responsive: true, maintainAspectRatio: false,
        animation: { duration: C.reduced ? 0 : 600, easing: "easeOutQuart" },
        interaction: { mode: "index", axis: "y", intersect: false },
        scales: { x: C.valueAxis(function (v) { return pct(v, 0); }), y: { grid: { display: false }, border: { color: css("--axis") }, ticks: { color: css("--ink") } } },
        plugins: { legend: lg, tooltip: C.tooltip({ callbacks: {
          labelPointStyle: function () { return { pointStyle: "rect", rotation: 0 }; },
          label: function (c) { return pct(c.raw, 1) + "  " + c.dataset.label; } } }) }
      }
    }, { animate: o.animate });
  }

  function renderDistribution(res, o) {
    var r = res.report, x = r._series.returns, sm = r.summary.Portfolio, lv = Math.round(r.settings.var_level * 100) + "%";
    var bins = Math.min(60, Math.max(15, Math.round(Math.sqrt(x.length) * 1.2)));
    var h = E.histogram(x, bins), mu = E.mean(x), sd = E.std(x);
    var normal = h.centers.map(function (c) { return x.length * h.width * E.normPdf((c - mu) / sd) / sd; });
    var pos = function (v) { return (v - h.lo) / h.width - 0.5; };
    C.draw("chart-dist", {
      type: "bar",
      data: { labels: h.centers, datasets: [
        { type: "line", label: "Normal, same mean and volatility", data: normal, borderColor: css("--ink-2"), borderDash: [4, 3], borderWidth: 1.5, pointRadius: 0, pointStyle: "line", order: 0 },
        { type: "bar", label: "Days", data: h.counts, backgroundColor: h.centers.map(function (c) { return c < -sm.var_historical ? rgba(css("--s8"), 0.85) : rgba(css("--s1"), 0.75); }),
          borderColor: css("--surface"), borderWidth: { left: 1, right: 1 }, barPercentage: 1, categoryPercentage: 1, pointStyle: "rect", order: 1 }
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: C.reduced ? 0 : 600, easing: "easeOutQuart" },
        interaction: { mode: "index", intersect: false },
        scales: {
          x: { grid: { display: false }, border: { color: css("--axis") }, ticks: { color: css("--ink-2"), maxTicksLimit: 7, maxRotation: 0, callback: function (v) { return pct(h.centers[v], 1); } } },
          y: C.valueAxis(function (v) { return v; })
        },
        plugins: {
          legend: C.legend(),
          vlines: { lines: [
            { value: pos(-sm.var_historical), label: "VaR " + lv + " " + pct(-sm.var_historical) },
            { value: pos(-sm.cvar_historical), label: "CVaR " + pct(-sm.cvar_historical), dash: [5, 3] }
          ] },
          tooltip: C.tooltip({ callbacks: {
            title: function (it) { var c = h.centers[it[0].dataIndex]; return "Daily return " + pct(c - h.width / 2, 2) + " to " + pct(c + h.width / 2, 2); },
            label: function (c) { return c.dataset.type === "line" ? num(c.raw, 1) + "  expected if normal" : c.raw + "  days"; }
          } })
        }
      }
    }, { animate: o.animate });
  }

  function renderMonteCarlo(res, o) {
    var r = res.report, amt = state.mc.amount;
    var mc = E.monteCarlo(r._series.returns, { years: state.mc.years, paths: 1000, block: state.mc.block, stride: 5, seed: 11 });
    var series = function (q) { return mc.bands[q].map(function (v, i) { return { x: mc.years[i], y: v * amt }; }); };
    var n = mc.years.length - 1;
    $("mc-note").textContent = "After " + state.mc.years + (state.mc.years === 1 ? " year" : " years") + ": median " + compact(mc.bands[50][n] * amt) +
      ". 90% of paths end between " + compact(mc.bands[5][n] * amt) + " and " + compact(mc.bands[95][n] * amt) +
      "; " + pct(mc.prob_loss, 1) + " end below the amount invested.";
    var hidden = { borderColor: "transparent", pointRadius: 0, fill: false, borderWidth: 0, pointStyle: "rect" };
    var lg = C.legend(); lg.labels.filter = function (item) { return item.text.indexOf("percentile") === -1 || item.text.indexOf("–") > -1; };
    C.draw("chart-mc", {
      type: "line",
      data: { datasets: [
        Object.assign({ label: "5th percentile", data: series(5) }, hidden),
        { label: "5th–95th percentile", data: series(95), borderColor: "transparent", backgroundColor: rgba(css("--ink"), 0.09), pointRadius: 0, pointStyle: "rect", fill: "-1", borderWidth: 0 },
        Object.assign({ label: "25th percentile", data: series(25) }, hidden),
        { label: "25th–75th percentile", data: series(75), borderColor: "transparent", backgroundColor: rgba(css("--ink"), 0.18), pointRadius: 0, pointStyle: "rect", fill: "-1", borderWidth: 0 },
        C.lineDataset("Median", series(50), css("--ink"), { borderWidth: 2.25 }),
        C.lineDataset("Amount invested", [{ x: 0, y: amt }, { x: state.mc.years, y: amt }], css("--ink-2"), { borderWidth: 1.25, borderDash: [4, 4], pointHitRadius: 0 })
      ] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          x: { type: "linear", min: 0, max: state.mc.years, grid: { display: false }, border: { color: css("--axis") },
            ticks: { color: css("--ink-2"), stepSize: state.mc.years > 5 ? 2 : 1, callback: function (v) { return v === 0 ? "Today" : "Year " + v; } } },
          y: C.valueAxis(function (v) { return compact(v); })
        },
        plugins: {
          legend: lg,
          tooltip: C.tooltip({
            filter: function (c) { return c.dataset.label !== "Amount invested"; },
            itemSort: function (a, b) { return b.raw.y - a.raw.y; },
            callbacks: {
              title: function (it) { var y = it[0].raw.x; return y < 0.01 ? "Today" : "After " + y.toFixed(1) + " years"; },
              label: function (c) {
                var lab = c.dataset.label, name = lab.indexOf("–") > -1 ? (lab.indexOf("95") > -1 ? "95th percentile" : "75th percentile") : lab;
                return money(c.raw.y) + "  " + name;
              }
            }
          })
        }
      }
    }, { reveal: o.reveal || o.animate, revealMs: 800 });
  }

  function staggerCells(table, on) {
    if (!on || C.reduced) return;
    table.classList.remove("cells-in"); void table.offsetWidth; table.classList.add("cells-in");
  }

  function renderMonthly(res, o) {
    var table = $("monthly-table"), monthly = res.report.monthly;
    table.textContent = "";
    var vals = [], yearVals = [];
    Object.keys(monthly).forEach(function (y) {
      for (var m = 1; m <= 12; m++) if (monthly[y][m] !== null) vals.push(Math.abs(monthly[y][m]));
      yearVals.push(Math.abs(monthly[y].Year));
    });
    var scale = Math.max(0.01, E.quantile(vals, 0.95)), yScale = Math.max(0.01, Math.max.apply(null, yearVals));
    var head = el("tr", null, [el("th", { scope: "col", text: "Year" })]);
    MONTHS.forEach(function (m) { head.appendChild(el("th", { scope: "col", text: m })); });
    head.appendChild(el("th", { scope: "col", text: "Year" }));
    table.appendChild(el("thead", null, [head]));
    var body = el("tbody"), k = 0;
    Object.keys(monthly).forEach(function (y) {
      var tr = el("tr", null, [el("th", { scope: "row", text: y })]);
      for (var m = 1; m <= 12; m++) {
        var v = monthly[y][m];
        if (v === null) { tr.appendChild(el("td", { class: "empty" })); continue; }
        var bg = divergingColor(v, scale);
        tr.appendChild(el("td", { text: pct(v, 1), title: MONTHS[m - 1] + " " + y + ": " + pct(v, 2), style: "background:" + bg + ";color:" + textOn(bg) + ";--i:" + (k++) }));
      }
      var yb = divergingColor(monthly[y].Year, yScale);
      tr.appendChild(el("td", { text: pct(monthly[y].Year, 1), title: y + ": " + pct(monthly[y].Year, 2), style: "background:" + yb + ";color:" + textOn(yb) + ";font-weight:650;--i:" + (k++) }));
      body.appendChild(tr);
    });
    table.appendChild(body);
    staggerCells(table, o.reveal);
  }

  var METRIC_ROWS = [
    ["Return", [["cagr", "CAGR", pct], ["total_return", "Total return", pct], ["best_period", "Best day", pct], ["hit_rate", "Positive days", function (v) { return pct(v, 1); }]]],
    ["Risk", [["volatility", "Volatility", pct], ["max_drawdown", "Max drawdown", pct], ["var_historical", "VaR, historical", pct],
      ["cvar_historical", "CVaR, historical", pct], ["var_gaussian", "VaR, Gaussian", pct], ["var_cornish_fisher", "VaR, Cornish-Fisher", pct],
      ["worst_period", "Worst day", pct], ["skewness", "Skewness", num], ["excess_kurtosis", "Excess kurtosis", num]]],
    ["Risk-adjusted", [["sharpe", "Sharpe ratio", num], ["sortino", "Sortino ratio", num], ["calmar", "Calmar ratio", num]]]
  ];
  function renderMetrics(res) {
    var t = $("metrics-table"), r = res.report, cols = ["Portfolio"].concat(res.data.assets);
    t.textContent = "";
    var head = el("tr", null, [el("th", { scope: "col", text: "Metric" })]);
    cols.forEach(function (c, i) {
      head.appendChild(el("th", { scope: "col", class: i === 0 ? "portfolio" : "" }, [
        el("span", { class: "col-key", style: "background:" + (i === 0 ? css("--ink") : seriesColor(i - 1)) }), c]));
    });
    t.appendChild(el("thead", null, [head]));
    var body = el("tbody"), lv = " (" + Math.round(r.settings.var_level * 100) + "%, 1 day)";
    METRIC_ROWS.forEach(function (group) {
      body.appendChild(el("tr", { class: "group" }, [el("th", { scope: "rowgroup", colspan: String(cols.length + 1), text: group[0] })]));
      group[1].forEach(function (row) {
        var label = row[1] + (row[0].indexOf("var") === 0 ? lv : "");
        var tr = el("tr", null, [el("th", { scope: "row" }, [el("span", { class: "row-label" }, [label, infoButton(row[0])])])]);
        cols.forEach(function (c, i) { tr.appendChild(el("td", { class: i === 0 ? "portfolio" : "", text: row[2](r.summary[c][row[0]]) })); });
        body.appendChild(tr);
      });
    });
    t.appendChild(body);
  }

  function renderCorrelation(res, o) {
    var t = $("corr-table"), corr = res.report.correlation, assets = res.data.assets;
    t.textContent = "";
    var head = el("tr", null, [el("th", { scope: "col", text: "" })]);
    assets.forEach(function (a) { head.appendChild(el("th", { scope: "col", text: a })); });
    t.appendChild(el("thead", null, [head]));
    var body = el("tbody"), k = 0;
    assets.forEach(function (a) {
      var tr = el("tr", null, [el("th", { scope: "row", text: a })]);
      assets.forEach(function (b) {
        var v = corr[a][b], bg = divergingColor(v, 1);
        tr.appendChild(el("td", { text: num(v), title: a + " / " + b + ": " + num(v, 3), style: "background:" + bg + ";color:" + textOn(bg) + ";--i:" + (k++) }));
      });
      body.appendChild(tr);
    });
    t.appendChild(body);
    staggerCells(t, o.reveal);
  }

  function renderMethodology() {
    var box = $("methodology-list"), groups = {};
    Object.keys(INFO).forEach(function (k) { (groups[INFO[k].group] = groups[INFO[k].group] || []).push(INFO[k]); });
    Object.keys(groups).forEach(function (g) {
      var dl = el("dl");
      groups[g].forEach(function (item) {
        dl.appendChild(el("div", { class: "method-item" }, [
          el("dt", { text: item.title }),
          el("dd", null, [item.what + " ", el("span", { class: "formula", text: item.formula }), item.read])
        ]));
      });
      box.appendChild(el("section", { class: "method-group" }, [el("h3", { text: g }), dl]));
    });
  }

  start();
})();

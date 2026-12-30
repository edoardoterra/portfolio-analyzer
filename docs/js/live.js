/*
 * Live data layer: loads the manifest and daily histories published by the
 * data workflow, merges the latest quote into each history, converts prices to
 * a base currency and aligns dates. No DOM code here.
 */
(function () {
  "use strict";
  var E = window.PAEngine, CFG = window.PA_CONFIG;

  function dataBase() {
    // ?data=dev-data/ lets a developer point the page at a local folder.
    // Only relative paths are accepted, so a link cannot load data from another site.
    var q = new URLSearchParams(location.search).get("data");
    if (q && !/^[a-z][a-z0-9+.-]*:/i.test(q) && q.indexOf("//") === -1) return q.replace(/\/?$/, "/");
    return CFG.dataUrl;
  }
  var BASE = dataBase();
  var manifest = null, bySymbol = {}, histories = {};

  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " for " + url);
      return r.json();
    });
  }

  /* The manifest changes several times a day; a one-minute cache key keeps it fresh, and "now" skips the cache. */
  function loadManifest(now) {
    return getJSON(BASE + "manifest.json?v=" + (now ? Date.now() : Math.floor(Date.now() / 60000))).then(function (m) {
      if (!m || !Array.isArray(m.assets)) throw new Error("Malformed manifest");
      manifest = m; bySymbol = {};
      m.assets.forEach(function (a) { bySymbol[a.symbol] = a; });
      return m;
    });
  }

  /* Daily history for one symbol. History files change once a day, so the
     cache key is the time they were fetched. The latest quote is
     merged in, so the last point is never older than the manifest. */
  function history(symbol) {
    var a = bySymbol[symbol];
    if (!a || !a.history_fetched_at) return Promise.reject(new Error("No history for " + symbol));
    var key = symbol + "@" + a.history_fetched_at;
    if (!histories[key]) {
      histories[key] = getJSON(BASE + a.file + "?v=" + encodeURIComponent(a.history_fetched_at))
        .catch(function (e) { delete histories[key]; throw e; });
    }
    return histories[key].then(function (h) { return withQuote(h, a.quote); });
  }

  function withQuote(h, q) {
    var dates = h.dates.slice(), close = h.close.slice(), adj = h.adjclose.slice();
    if (q && q.price > 0 && q.session) {
      var last = dates[dates.length - 1];
      if (q.session === last) { close[close.length - 1] = q.price; adj[adj.length - 1] = q.price; }
      else if (q.session > last) { dates.push(q.session); close.push(q.price); adj.push(q.price); }
    }
    return { symbol: h.symbol, currency: h.currency, dates: dates, close: close, adjclose: adj };
  }

  function currencyOf(symbol) { return (bySymbol[symbol] || {}).currency || "USD"; }

  /* Everything the analysis needs for a selection of symbols:
     prices in the base currency (null = keep local currencies), aligned on the
     dates where every asset has a price. The benchmark has to match those dates
     from its first price on; the days before it stay, with no benchmark, so a
     young benchmark does not hide the older crises of the portfolio. */
  function buildDataset(symbols, opts) {
    opts = opts || {};
    var base = opts.base || null, bench = opts.benchmark || null;
    var all = symbols.concat(bench && symbols.indexOf(bench) === -1 ? [bench] : []);
    (opts.extra || []).forEach(function (s) { if (all.indexOf(s) === -1 && bySymbol[s]) all.push(s); });
    var fxCfg = manifest.fx_usd_per, fxSymbols = [];
    if (base) {
      all.map(currencyOf).concat([base]).forEach(function (c) {
        var cur = c === "GBp" ? "GBP" : c;
        if (cur !== "USD" && fxCfg[cur] && fxSymbols.indexOf(fxCfg[cur].symbol) === -1) fxSymbols.push(fxCfg[cur].symbol);
      });
    }
    var wanted = all.concat(fxSymbols.filter(function (s) { return all.indexOf(s) === -1; }));
    // a failure says which asset it is about, so the page can offer to go on without it
    return Promise.all(wanted.map(function (s) { return history(s).catch(function (e) { e.symbol = s; throw e; }); })).then(function (list) {
      var hist = {};
      list.forEach(function (h) { hist[h.symbol] = h; });
      var fx = {};
      fxSymbols.forEach(function (s) { fx[s] = { dates: hist[s].dates, values: hist[s].close }; });
      var usdPer = E.usdPerUnit(fx, fxCfg);
      var converted = {};
      all.forEach(function (s) {
        converted[s] = E.convertToBase({ dates: hist[s].dates, values: hist[s].adjclose }, currencyOf(s), base, usdPer);
      });
      var own = all.filter(function (s) { return s !== bench || symbols.indexOf(s) !== -1; });
      var aligned = E.align(converted, own), benchOf = null;
      if (own.length < all.length) {
        var bs = converted[bench], lookup = {}, first = null;
        bs.dates.forEach(function (d, i) { if (bs.values[i] > 0) { lookup[d] = bs.values[i]; if (first === null) first = d; } });
        var keep = aligned.dates.map(function (d) { return first === null || d < first || lookup[d] > 0; });
        aligned.dates = aligned.dates.filter(function (_, i) { return keep[i]; });
        aligned.prices = aligned.prices.filter(function (_, i) { return keep[i]; });
        benchOf = aligned.dates.map(function (d) { return lookup[d] > 0 ? lookup[d] : null; });
      }
      var extraPrices = {};
      own.forEach(function (s, j) {
        if (j >= symbols.length) extraPrices[s] = aligned.prices.map(function (row) { return row[j]; });
      });
      var data = {
        assets: symbols,
        dates: aligned.dates,
        prices: aligned.prices.map(function (row) { return row.slice(0, symbols.length); })
      };
      return {
        data: data,
        benchmark: bench,
        benchmarkPrices: benchOf, // null before its first price; null as a whole if it is in the portfolio
        currencies: all.reduce(function (o, s) { o[s] = currencyOf(s); return o; }, {}),
        base: base,
        extraPrices: extraPrices,
        series: converted,      // each symbol in the base currency, on its own dates (stress tests)
        local: hist,            // raw histories in local currency (holdings)
        usdPer: usdPer,
        firstDates: all.reduce(function (o, s) { o[s] = hist[s].dates[0]; return o; }, {})
      };
    });
  }

  /* Fama-French factors (refreshed once a day by the data workflow). */
  var factorFiles = {};
  function factors(region) {
    if (!factorFiles[region]) {
      factorFiles[region] = getJSON(BASE + "factors/" + region + ".json?v=" + new Date().toISOString().slice(0, 10))
        .catch(function (e) { delete factorFiles[region]; throw e; });
    }
    return factorFiles[region];
  }

  /* Consumer prices by currency, from the OECD (refreshed once a day). */
  var prices = null;
  function inflation() {
    if (!prices) prices = getJSON(BASE + "inflation.json?v=" + new Date().toISOString().slice(0, 10)).then(function (d) { if (!d || !d.series) throw new Error("Malformed inflation file"); return d; }).catch(function (e) { prices = null; throw e; });
    return prices;
  }

  window.PALive = {
    factors: factors,
    inflation: inflation,
    base: BASE,
    loadManifest: loadManifest,
    buildDataset: buildDataset,
    history: history,
    manifest: function () { return manifest; },
    asset: function (s) { return bySymbol[s] || null; },
    currencyOf: currencyOf
  };
})();

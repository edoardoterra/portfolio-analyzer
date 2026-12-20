/*
 * Chart layer: Chart.js setup, custom plugins and one builder per chart.
 *
 * Plugins defined here:
 *   linkedCrosshair  a hairline that follows the pointer on every time chart at once
 *   bands            shaded date ranges (the maximum drawdown on the growth chart)
 *   endLabels        series names at the end of each line, pushed apart
 *   pointLabels      labels next to scatter points, placed without overlaps
 *   vlines           labeled vertical reference lines (VaR, CVaR)
 *   reveal           left-to-right reveal animation when new data arrives
 *   emptyMessage     text in the plot area when there is nothing to show
 * Zoom (chartjs-plugin-zoom) is synchronized across the time charts.
 */
(function () {
  "use strict";
  var FONT = '"Plex", "IBM Plex Sans", system-ui, sans-serif';
  var Chart = window.Chart;
  var charts = {};
  var TIME = ["chart-growth", "chart-drawdown", "chart-rvol", "chart-rsharpe", "chart-rbeta"];
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var hover = { date: null };
  var zoomRange = null, onZoomChange = function () {};

  // ------------------------------------------------------------- helpers
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function seriesColor(i) { return css("--s" + (i % 8 + 1)); }
  function hexToRgb(h) { h = h.replace("#", ""); return [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  function rgba(hex, a) { var c = hexToRgb(hex); return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }
  var MINUS = "\u2212";
  function sign(s) { return s.replace(/^-/, MINUS); }
  function pct(v, d) { return v === null || v === undefined || isNaN(v) ? "–" : sign((v * 100).toFixed(d === undefined ? 2 : d) + "%"); }
  function num(v, d) { return v === null || v === undefined || isNaN(v) ? "–" : sign(v.toFixed(d === undefined ? 2 : d)); }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtDate(iso) { return iso ? (+iso.slice(8, 10)) + " " + MONTHS[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4) : "–"; }
  function fmtMonth(iso) { return MONTHS[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4); }
  function labelIndex(labels, date) {
    var lo = 0, hi = labels.length - 1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (labels[mid] < date) lo = mid + 1; else if (labels[mid] > date) hi = mid - 1; else return mid; }
    return -1;
  }
  function firstAtOrAfter(labels, date) { for (var i = 0; i < labels.length; i++) if (labels[i] >= date) return i; return -1; }
  function lastAtOrBefore(labels, date) { for (var i = labels.length - 1; i >= 0; i--) if (labels[i] <= date) return i; return -1; }
  function vGradient(color, top, bottom) {
    return function (context) {
      var c = context.chart, a = c.chartArea;
      if (!a) return rgba(color, top);
      var g = c.ctx.createLinearGradient(0, a.top, 0, a.bottom);
      g.addColorStop(0, rgba(color, top)); g.addColorStop(1, rgba(color, bottom));
      return g;
    };
  }

  // ------------------------------------------------------------- plugins
  Chart.register({
    id: "reveal",
    beforeDatasetsDraw: function (chart) {
      var r = chart.$reveal;
      if (!r) return;
      var t = Math.min(1, (performance.now() - r.start) / r.duration), e = 1 - Math.pow(1 - t, 3), a = chart.chartArea;
      chart.ctx.save();
      chart.ctx.beginPath();
      chart.ctx.rect(a.left - 10, 0, (a.right - a.left + 20) * e + 1, chart.height);
      chart.ctx.clip();
      chart.$clipped = true;
      if (t < 1) requestAnimationFrame(function () { if (chart.$reveal === r) chart.draw(); });
      else chart.$reveal = null;
    },
    afterDatasetsDraw: function (chart) {
      // Registered first, so it runs before the other plugins' afterDatasetsDraw: labels are not clipped.
      if (chart.$clipped) { chart.ctx.restore(); chart.$clipped = false; }
    }
  });

  Chart.register({
    id: "linkedCrosshair",
    defaults: { enabled: false },
    afterEvent: function (chart, args, opts) {
      if (!opts.enabled) return;
      var e = args.event, a = chart.chartArea, labels = chart.data.labels;
      if (e.type === "mousemove" && labels && labels.length && e.x >= a.left && e.x <= a.right) {
        var i = Math.round(chart.scales.x.getValueForPixel(e.x));
        setHover(labels[Math.max(0, Math.min(labels.length - 1, i))]);
      } else if (e.type === "mouseout") {
        setHover(null);
      }
    },
    afterDatasetsDraw: function (chart, _, opts) {
      if (!opts.enabled || !hover.date || !chart.data.labels) return;
      var i = labelIndex(chart.data.labels, hover.date);
      if (i < 0) return;
      var x = chart.scales.x.getPixelForValue(i), a = chart.chartArea, ctx = chart.ctx;
      if (x < a.left || x > a.right) return;
      ctx.save(); ctx.strokeStyle = css("--axis"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke(); ctx.restore();
    }
  });
  var hoverFrame = 0;
  function setHover(date) {
    if (hover.date === date) return;
    hover.date = date;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(function () {
      hoverFrame = 0;
      TIME.forEach(function (id) { if (charts[id]) charts[id].draw(); });
    });
  }

  Chart.register({
    id: "bands",
    defaults: { items: [] },
    beforeDatasetsDraw: function (chart, _, opts) {
      var labels = chart.data.labels, a = chart.chartArea, ctx = chart.ctx;
      (opts.items || []).forEach(function (b) {
        var i0 = firstAtOrAfter(labels, b.from), i1 = lastAtOrBefore(labels, b.to);
        if (i0 < 0 || i1 < i0) return;
        var x0 = Math.max(a.left, chart.scales.x.getPixelForValue(i0)), x1 = Math.min(a.right, chart.scales.x.getPixelForValue(i1));
        if (x1 <= x0) return;
        ctx.save();
        ctx.fillStyle = rgba(css("--s8"), 0.08);
        ctx.fillRect(x0, a.top, x1 - x0, a.bottom - a.top);
        ctx.strokeStyle = rgba(css("--s8"), 0.35); ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x0, a.top); ctx.lineTo(x0, a.bottom); ctx.moveTo(x1, a.top); ctx.lineTo(x1, a.bottom); ctx.stroke();
        ctx.setLineDash([]); ctx.fillStyle = css("--ink-2"); ctx.font = "600 11px " + FONT;
        ctx.textBaseline = "top";
        // Keep the label inside the plot: start at the band, or end at its right edge if there is no room.
        var tw = ctx.measureText(b.label).width;
        var tx = x0 + 6 + tw <= a.right - 4 ? x0 + 6 : Math.max(a.left + 4, x1 - 6 - tw);
        ctx.fillText(b.label, tx, a.top + 6);
        ctx.restore();
      });
    }
  });

  Chart.register({
    id: "endLabels",
    defaults: { enabled: false },
    afterDatasetsDraw: function (chart, _, opts) {
      if (!opts.enabled) return;
      var ctx = chart.ctx, items = [], lastVisible = Math.floor(chart.scales.x.max);
      chart.data.datasets.forEach(function (ds, i) {
        var meta = chart.getDatasetMeta(i);
        if (meta.hidden || !meta.data.length || ds.endLabel === false) return;
        var pt = meta.data[Math.min(meta.data.length - 1, lastVisible)];
        if (!pt || isNaN(pt.y)) return;
        items.push({ y: pt.y, x: chart.chartArea.right, label: ds.label, color: ds.borderColor });
      });
      items.sort(function (a, b) { return a.y - b.y; });
      for (var i = 1; i < items.length; i++) if (items[i].y - items[i - 1].y < 14) items[i].y = items[i - 1].y + 14;
      ctx.save(); ctx.font = "600 11px " + FONT; ctx.textBaseline = "middle";
      items.forEach(function (it) {
        ctx.strokeStyle = it.color; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(it.x + 6, it.y); ctx.lineTo(it.x + 14, it.y); ctx.stroke();
        ctx.fillStyle = css("--ink-2"); ctx.fillText(it.label, it.x + 18, it.y);
      });
      ctx.restore();
    }
  });

  Chart.register({
    id: "pointLabels",
    afterDatasetsDraw: function (chart) {
      var ctx = chart.ctx, area = chart.chartArea, items = [];
      ctx.save(); ctx.font = "600 11px " + FONT; ctx.textBaseline = "middle"; ctx.fillStyle = css("--ink");
      chart.data.datasets.forEach(function (ds, i) {
        if (!ds.pointLabels || chart.getDatasetMeta(i).hidden) return;
        chart.getDatasetMeta(i).data.forEach(function (pt, j) {
          if (ds.pointLabels[j]) items.push({ x: pt.x, y: pt.y, text: ds.pointLabels[j], prio: ds.labelPriority || 0 });
        });
      });
      items.sort(function (p, q) { return q.prio - p.prio; });
      var markers = items.map(function (it) { return { x0: it.x - 9, y0: it.y - 9, x1: it.x + 9, y1: it.y + 9 }; });
      var placed = [];
      var overlaps = function (a, b) { return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1; };
      var cands = [[11, 0, 1], [-11, 0, -1], [9, -15, 1], [9, 15, 1], [-9, -15, -1], [-9, 15, -1], [11, -28, 1], [11, 28, 1], [-11, -28, -1], [-11, 28, -1]];
      items.forEach(function (it, k) {
        var w = ctx.measureText(it.text).width, h = 13, best = null;
        for (var c = 0; c < cands.length && !best; c++) {
          var x0 = cands[c][2] > 0 ? it.x + cands[c][0] : it.x + cands[c][0] - w;
          var box = { x0: x0 - 2, y0: it.y + cands[c][1] - h / 2, x1: x0 + w + 2, y1: it.y + cands[c][1] + h / 2, tx: x0, ty: it.y + cands[c][1] };
          if (box.x0 < area.left || box.x1 > area.right || box.y0 < area.top || box.y1 > area.bottom) continue;
          if (!placed.some(function (p) { return overlaps(p, box); }) && !markers.some(function (m, i) { return i !== k && overlaps(m, box); })) best = box;
        }
        best = best || { tx: it.x + 11, ty: it.y, x0: it.x + 9, y0: it.y - 6, x1: it.x + 11 + w, y1: it.y + 6 };
        ctx.textAlign = "left"; ctx.fillText(it.text, best.tx, best.ty); placed.push(best);
      });
      ctx.restore();
    }
  });

  Chart.register({
    id: "vlines",
    defaults: { lines: [] },
    afterDatasetsDraw: function (chart, _, opts) {
      var ctx = chart.ctx, a = chart.chartArea, xs = chart.scales.x;
      (opts.lines || []).forEach(function (l, i) {
        var x = xs.getPixelForValue(l.value);
        if (!(x >= a.left && x <= a.right)) return;
        ctx.save(); ctx.strokeStyle = css("--ink"); ctx.lineWidth = 1.5; ctx.setLineDash(l.dash || []);
        ctx.beginPath(); ctx.moveTo(x, a.top + 14 + 14 * i); ctx.lineTo(x, a.bottom); ctx.stroke();
        ctx.setLineDash([]); ctx.font = "600 11px " + FONT; ctx.fillStyle = css("--ink");
        ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillText(l.label, x - 4, a.top + 7 + 14 * i);
        ctx.restore();
      });
    }
  });

  Chart.register({
    id: "emptyMessage",
    defaults: { text: "" },
    afterDraw: function (chart, _, opts) {
      if (!opts.text) return;
      var a = chart.chartArea, ctx = chart.ctx;
      ctx.save(); ctx.fillStyle = css("--ink-2"); ctx.font = "13px " + FONT;
      ctx.textAlign = "center"; ctx.fillText(opts.text, (a.left + a.right) / 2, (a.top + a.bottom) / 2); ctx.restore();
    }
  });

  // ------------------------------------------------------- shared options
  function setup() {
    Chart.defaults.font.family = FONT;
    Chart.defaults.animation = reduced ? false : { duration: 450, easing: "easeOutQuart" };
    Chart.defaults.transitions.active.animation.duration = reduced ? 0 : 150;
  }

  function tooltip(extra) {
    var t = {
      backgroundColor: css("--surface"), borderColor: css("--axis"), borderWidth: 1,
      titleColor: css("--ink-2"), bodyColor: css("--ink"), footerColor: css("--ink-2"),
      titleFont: { weight: "500", size: 12 }, bodyFont: { size: 12 }, footerFont: { weight: "400", size: 11 },
      padding: 10, cornerRadius: 8, usePointStyle: true, boxWidth: 14, boxHeight: 3, boxPadding: 6, caretSize: 5,
      animation: { duration: reduced ? 0 : 120 },
      callbacks: { labelPointStyle: function () { return { pointStyle: "line", rotation: 0 }; } }
    };
    Object.keys(extra || {}).forEach(function (k) {
      if (k === "callbacks") Object.assign(t.callbacks, extra.callbacks); else t[k] = extra[k];
    });
    return t;
  }
  function dateAxis() {
    return {
      type: "category", grid: { display: false }, border: { color: css("--axis") },
      ticks: { color: css("--ink-2"), autoSkip: true, maxTicksLimit: window.innerWidth < 640 ? 4 : 7, maxRotation: 0,
        callback: function (v) {
          // Day and month when fewer than ~6 months are visible (after zooming), month and year otherwise.
          var iso = this.getLabelForValue(v), span = this.max - this.min;
          return span < 130 ? (+iso.slice(8, 10)) + " " + MONTHS[+iso.slice(5, 7) - 1] : fmtMonth(iso);
        } }
    };
  }
  function valueAxis(format, extra) {
    var ax = { grid: { color: css("--grid") }, border: { display: false }, ticks: { color: css("--ink-2"), maxTicksLimit: 6, callback: format } };
    Object.keys(extra || {}).forEach(function (k) { ax[k] = extra[k]; });
    return ax;
  }
  function legend(show, style) {
    return { display: show !== false, position: "top", align: "start",
      labels: { color: css("--ink-2"), usePointStyle: true, pointStyle: style || undefined, boxWidth: 18, boxHeight: 8, padding: 14, font: { size: 12 } } };
  }
  function lineDataset(label, data, color, extra) {
    var d = { label: label, data: data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0,
      pointHoverRadius: 3.5, pointHoverBorderWidth: 2, pointHoverBackgroundColor: css("--surface"), pointStyle: "line", tension: 0 };
    Object.keys(extra || {}).forEach(function (k) { d[k] = extra[k]; });
    return d;
  }
  function zoomOptions() {
    return {
      limits: { x: { minRange: 15 } },
      pan: { enabled: true, mode: "x", modifierKey: "shift", onPanComplete: syncZoom },
      zoom: {
        mode: "x", onZoomComplete: syncZoom,
        wheel: { enabled: true, modifierKey: "ctrl" }, pinch: { enabled: true },
        drag: { enabled: true, backgroundColor: rgba(css("--accent"), 0.1), borderColor: rgba(css("--accent"), 0.6), borderWidth: 1 }
      }
    };
  }
  function timeOptions(extra) {
    var o = {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      scales: { x: dateAxis() },
      plugins: { linkedCrosshair: { enabled: true }, zoom: zoomOptions() }
    };
    Object.keys(extra || {}).forEach(function (k) {
      if (k === "plugins") Object.assign(o.plugins, extra.plugins);
      else if (k === "scales") Object.assign(o.scales, extra.scales);
      else o[k] = extra[k];
    });
    return o;
  }

  // ---------------------------------------------------- zoom synchronization
  function applyRange(chart) {
    var x = chart.options.scales.x, labels = chart.data.labels || [];
    delete x.min; delete x.max;
    if (!zoomRange || !labels.length) return;
    var i0 = firstAtOrAfter(labels, zoomRange.from), i1 = lastAtOrBefore(labels, zoomRange.to);
    if (i0 >= 0 && i1 > i0) { x.min = i0; x.max = i1; }
  }
  var resetting = false;
  function syncZoom(ctx) {
    // chartjs-plugin-zoom calls onZoomComplete from resetZoom too: ignore those calls,
    // otherwise the full range of the old data would be stored as a zoom.
    if (resetting) return;
    var c = ctx.chart, sx = c.scales.x, labels = c.data.labels;
    zoomRange = { from: labels[Math.max(0, Math.ceil(sx.min))], to: labels[Math.min(labels.length - 1, Math.floor(sx.max))] };
    TIME.forEach(function (id) {
      var ch = charts[id];
      if (!ch || ch === c) return;
      applyRange(ch); ch.update("none");
    });
    onZoomChange(zoomRange);
  }
  function resetZoom() {
    zoomRange = null;
    resetting = true;
    try {
      TIME.forEach(function (id) {
        var ch = charts[id];
        if (!ch) return;
        if (ch.resetZoom) ch.resetZoom("none");
        applyRange(ch); ch.update("none");
      });
    } finally {
      resetting = false;
    }
    onZoomChange(null);
  }

  // ----------------------------------------------------------------- draw
  function draw(id, config, opts) {
    opts = opts || {};
    var canvas = document.getElementById(id), ch = charts[id];
    if (TIME.indexOf(id) > -1) {
      config.options.scales.x = config.options.scales.x || {};
      var tmp = { options: config.options, data: config.data };
      applyRange(tmp);
    }
    if (ch && ch.config.type === config.type) {
      ch.data = config.data; ch.options = config.options;
      ch.update(opts.animate && !reduced ? undefined : "none");
    } else {
      if (ch) ch.destroy();
      ch = charts[id] = new Chart(canvas, config);
      if (TIME.indexOf(id) > -1 && !canvas.$dbl) {
        canvas.$dbl = true;
        canvas.addEventListener("dblclick", resetZoom);
      }
    }
    if (opts.reveal && !reduced) { ch.$reveal = { start: performance.now(), duration: opts.revealMs || 900 }; ch.draw(); }
    return ch;
  }
  function destroyAll() { Object.keys(charts).forEach(function (k) { charts[k].destroy(); delete charts[k]; }); }

  // ------------------------------------------------------------- builders
  function growth(res, o) {
    var data = res.data, s = res.report._series, E = window.PAEngine, w = E.wealth(s.returns), dd = res.report.drawdown;
    var datasets = [lineDataset("Portfolio", w, css("--ink"), {
      borderWidth: 2.75, order: 0, fill: o.logScale ? false : "start", backgroundColor: vGradient(css("--ink"), 0.12, 0)
    })];
    data.assets.forEach(function (a, j) {
      var p0 = data.prices[0][j];
      datasets.push(lineDataset(a, data.prices.map(function (row) { return row[j] / p0; }), seriesColor(j), { borderWidth: 1.5, order: 1 }));
    });
    if (o.compare) {
      datasets.push(lineDataset("Pinned", E.wealth(o.compare.returns), css("--accent"), { borderWidth: 2.25, borderDash: [2, 3], order: 0 }));
    }
    if (o.benchmarkPrices) {
      var b0 = o.benchmarkPrices[0];
      datasets.push(lineDataset(o.benchmarkName, o.benchmarkPrices.map(function (v) { return v / b0; }), css("--ink-2"), { borderWidth: 1.5, borderDash: [5, 4], order: 2 }));
    }
    var wide = document.getElementById("chart-growth").parentNode.clientWidth > 620;
    return draw("chart-growth", {
      type: "line",
      data: { labels: data.dates, datasets: datasets },
      options: timeOptions({
        layout: { padding: { right: wide ? 100 : 0 } },
        scales: { y: valueAxis(function (v) { return num(v, 2); }, { type: o.logScale ? "logarithmic" : "linear" }) },
        plugins: {
          legend: legend(), endLabels: { enabled: wide },
          bands: { items: dd.max_drawdown < -0.02 ? [{ from: dd.peak, to: dd.trough, label: "Max drawdown " + pct(dd.max_drawdown, 1) }] : [] },
          tooltip: tooltip({
            itemSort: function (a, b) { return b.raw - a.raw; },
            callbacks: {
              title: function (it) { return fmtDate(it[0].label); },
              label: function (c) { return num(c.raw, 3) + "  " + c.dataset.label; }
            }
          })
        }
      })
    }, o);
  }

  function drawdown(res, o) {
    var r = res.report, E = window.PAEngine, dd = E.drawdownSeries(r._series.returns);
    var datasets = [lineDataset("Portfolio", dd, css("--ink"), { fill: "origin", backgroundColor: vGradient(css("--ink"), 0.03, 0.2), borderWidth: 1.75 })];
    if (o.benchmarkReturns) {
      datasets.push(lineDataset(o.benchmarkName, E.drawdownSeries(o.benchmarkReturns), css("--ink-2"), { borderWidth: 1.5, borderDash: [5, 3] }));
    }
    if (o.compare) datasets.push(lineDataset("Pinned", E.drawdownSeries(o.compare.returns), css("--accent"), { borderWidth: 1.75, borderDash: [2, 3] }));
    return draw("chart-drawdown", {
      type: "line",
      data: { labels: res.data.dates, datasets: datasets },
      options: timeOptions({
        scales: { y: valueAxis(function (v) { return pct(v, 0); }, { max: 0 }) },
        plugins: {
          legend: legend(datasets.length > 1),
          tooltip: tooltip({ callbacks: {
            title: function (it) { return fmtDate(it[0].label); },
            label: function (c) { return pct(c.raw, 1) + "  " + c.dataset.label; }
          } })
        }
      })
    }, o);
  }

  function rolling(id, labels, datasets, format, empty, refLine, o) {
    return draw(id, {
      type: "line",
      data: { labels: labels, datasets: datasets },
      options: timeOptions({
        scales: { y: valueAxis(format, { grid: { color: function (c) { return c.tick && c.tick.value === refLine ? css("--axis") : css("--grid"); } } }) },
        plugins: {
          legend: legend(datasets.length > 1), emptyMessage: { text: empty },
          tooltip: tooltip({ callbacks: {
            title: function (it) { return fmtDate(it[0].label); },
            label: function (c) { return format(c.raw) + "  " + c.dataset.label; }
          } })
        }
      })
    }, o);
  }

  function sparkline(canvas, values, color, baseline) {
    var dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || !values || values.length < 2) return;
    canvas.width = w * dpr; canvas.height = h * dpr;
    var ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr); ctx.clearRect(0, 0, w, h);
    var all = baseline ? values.concat([baseline]) : values;
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), span = hi - lo || 1;
    var x = function (i) { return 1 + i * (w - 2) / (values.length - 1); };
    var y = function (v) { return 2 + (h - 4) * (1 - (v - lo) / span); };
    if (baseline) {
      ctx.strokeStyle = css("--axis"); ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y(baseline)); ctx.lineTo(w, y(baseline)); ctx.stroke(); ctx.setLineDash([]);
    }
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgba(color, 0.22)); g.addColorStop(1, rgba(color, 0));
    ctx.beginPath();
    values.forEach(function (v, i) { if (i) ctx.lineTo(x(i), y(v)); else ctx.moveTo(x(i), y(v)); });
    ctx.lineTo(x(values.length - 1), h); ctx.lineTo(x(0), h); ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.beginPath();
    values.forEach(function (v, i) { if (i) ctx.lineTo(x(i), y(v)); else ctx.moveTo(x(i), y(v)); });
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.stroke();
    ctx.beginPath(); ctx.arc(x(values.length - 1), y(values[values.length - 1]), 2.4, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  }

  window.PACharts = {
    setup: setup, draw: draw, destroyAll: destroyAll, charts: charts, resetZoom: resetZoom,
    onZoom: function (fn) { onZoomChange = fn; },
    css: css, seriesColor: seriesColor, rgba: rgba, pct: pct, num: num, fmtDate: fmtDate, fmtMonth: fmtMonth,
    tooltip: tooltip, dateAxis: dateAxis, valueAxis: valueAxis, legend: legend, lineDataset: lineDataset,
    vGradient: vGradient, growth: growth, drawdown: drawdown, rolling: rolling, sparkline: sparkline,
    reduced: reduced
  };
})();

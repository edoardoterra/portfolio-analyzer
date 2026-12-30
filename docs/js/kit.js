/*
 * Chart kit: the interactive canvas charts of the dashboard, with no dependencies.
 *
 *   Plot      lines, areas, columns, dots on two axes: time series, scatter, fan, histogram
 *   Rows      horizontal bars, intervals and dumbbells, one row per item
 *   Timeline  the whole price history with a draggable window: it sets the analysis period
 *
 * How a chart moves
 *   Every mark has an id. When new data arrives, marks with the same id travel from
 *   their old pixels to the new ones, so a change of weights reads as a change of shape.
 *   New data is revealed from left to right, the way it happened; a chart below the
 *   window waits for the reader. A new period is a zoom: the dates travel, not the shapes.
 *   Nothing moves with "prefers-reduced-motion".
 *
 * How a chart is used
 *   Hover or touch: values, on every linked chart at the same date.
 *   Drag: measure what happened between two dates, then zoom there.
 *   Drag a handle: lines, bars and dots with a handle change the question or the portfolio.
 *   Ctrl or Cmd + wheel, pinch: zoom. Sideways wheel, Shift + drag: move in time.
 *   Keyboard: arrows move the cursor, + and - zoom, 0 resets.
 */
(function () {
  "use strict";
  const F = window.PAF, el = F.el, T = window.PAI18n.T, months = window.PAI18n.months;
  const FONT = '"Plex", system-ui, sans-serif';
  const MORPH = 560, REVEAL = 1500, ZOOM = 820, K = 220;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = (t) => 1 - (1 - t) ** 3;
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  /* Arrives a little too far and comes back: for things that land, never for lines. */
  const easeBack = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
  /* A window that zooms at a steady pace: its width changes by the same factor at every step. Returns 0…1. */
  const zoomStep = (w0, w1, e) => (Math.abs(w1 - w0) < 1e-6 ? e : (w0 * (w1 / w0) ** e - w0) / (w1 - w0));
  const now = () => performance.now();
  const plots = new Set();
  const isNum = (v) => v !== null && v !== undefined && !Number.isNaN(v);

  // ---------------------------------------------------------------- scales
  function niceStep(span, count) {
    const raw = span / Math.max(1, count), p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  }
  /* The distance between two bounds, 0 when it is only rounding noise. */
  const spread = (lo, hi) => (hi - lo > (Math.abs(hi) + Math.abs(lo)) * 1e-9 ? hi - lo : 0);
  function niceTicks(lo, hi, count) {
    if (!spread(lo, hi)) return [lo];
    const step = niceStep(hi - lo, count), out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return out;
  }
  function logTicks(lo, hi, count) {
    const out = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= lo && v <= hi) out.push(v); }
    return out.length >= 3 ? out : niceTicks(lo, hi, count);
  }
  /* Date ticks on an index axis: years, quarters, months or days, whichever fits. */
  function dateTicks(dates, width) {
    const n = dates.length, room = Math.max(2, Math.floor(width / 84));
    const days = F.daysBetween(dates[0], dates[n - 1]) || 1;
    const units = [["day", 1], ["day", 7], ["month", 1], ["month", 3], ["month", 6], ["year", 1], ["year", 2], ["year", 5]];
    const size = { day: 1, month: 30.4, year: 365 };
    const [unit, k] = units.find(([u, m]) => days / (size[u] * m) <= room) || ["year", 10];
    const out = [];
    let prev = null;
    for (let i = 0; i < n; i++) {
      const d = dates[i], y = +d.slice(0, 4), m = +d.slice(5, 7) - 1;
      const key = unit === "year" ? Math.floor(y / k) : unit === "month" ? Math.floor((y * 12 + m) / k) : Math.floor(Date.parse(d) / 864e5 / k);
      if (prev !== null && key !== prev) {
        const label = unit === "year" ? String(y) : unit === "month" ? (Math.floor(m / k) === 0 ? String(y) : months()[m]) : +d.slice(8, 10) + " " + months()[m];
        out.push({ i, label, key: unit + k + ":" + key, strong: unit === "month" && Math.floor(m / k) === 0 });
      }
      prev = key;
    }
    return out;
  }

  // -------------------------------------------------- shared by every chart
  const LOADER_LINE = "M0 78 L40 70 L80 74 L120 58 L160 63 L200 44 L240 52 L280 60 L320 38 L360 43 L400 26 L440 34 L480 22 L520 28 L560 12 L600 16";
  function loader() {
    const line = (cls) => { const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path"); s.setAttribute("viewBox", "0 0 600 90"); s.setAttribute("preserveAspectRatio", "none"); s.setAttribute("class", cls); p.setAttribute("d", LOADER_LINE); s.append(p); return s; };
    return el("div", { class: "loader", "aria-hidden": "true" }, [el("div", { class: "loader-chart" }, [line("ghost"), el("div", { class: "loader-light" }, [line("lit")])]), el("span")]);
  }
  class Base {
    constructor(host, opts = {}) {
      this.host = host; this.opts = opts; this.hidden = new Set(); this.focusId = null;
      host.classList.add("plot"); host.textContent = "";
      this.base = el("canvas", { "aria-hidden": "true" }); this.over = el("canvas", { class: "over", "aria-hidden": "true" });
      this.tip = el("div", { class: "tip", hidden: true }); this.live = el("div", { class: "visually-hidden", "aria-live": "polite" });
      this.empty = el("p", { class: "plot-empty", hidden: true });
      this.loader = loader();
      host.append(this.base, this.over, this.tip, this.live, this.empty, this.loader);
      host.tabIndex = 0; host.setAttribute("role", "group");
      this.frame = 0; this.t = 1; this.anim = null;
      new ResizeObserver(() => { this.settleZoom(); if (this.spec && host.clientWidth) { this.anim = null; this.prev = null; this.build(); this.paint(1); this.paintOver(); if (this.onMove) this.onMove(); } }).observe(host);
      // a chart that was drawn below the window plays its entrance when it comes into view
      new IntersectionObserver((list) => { if (list[list.length - 1].intersectionRatio > 0.12 && this.waiting) { this.waiting = false; if (this.geo && this.spec && !this.anim && !this.spot) { this.anim = { kind: "reveal", start: now(), dur: this.spec.revealMs || REVEAL }; this.loop(); } } }, { threshold: [0, 0.13, 0.3] }).observe(host);
      plots.add(this);
    }
    onScreen() { const r = this.host.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight * 0.88; }
    css(name) { return F.cssVar(this.host, name); }
    color(c) { return c && c.startsWith("--") ? this.css(c) : c; }
    sizeCanvas(c) {
      const dpr = Math.min(3, window.devicePixelRatio || 1), w = this.host.clientWidth, h = this.host.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const ctx = c.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      return ctx;
    }
    /* A line that lights up while the numbers are being computed. It fades in only if the wait is
       noticeable, and it moves with CSS transforms, so it keeps moving while the page is busy. */
    loading(on) {
      if (on) this.loader.lastChild.textContent = T("Calculating…");
      this.host.classList.toggle("loading", on); this.host.setAttribute("aria-busy", String(on));
    }
    message(text) { this.empty.textContent = text || ""; this.empty.hidden = !text; }
    clear(text) { this.loading(false); this.spec = null; this.prev = null; this.geo = null; this.anim = null; this.sizeCanvas(this.base); this.sizeCanvas(this.over); this.tip.hidden = true; this.message(text); if (this.onMove) this.onMove(); if (this.opts.legend) this.opts.legend.textContent = ""; }
    /* how: "reveal" (new data), "morph" (same data, new numbers) or "none" (while dragging). */
    update(spec, how = "morph") {
      this.message(""); this.loading(false);
      const had = !!this.geo && !!this.spec;
      if (had && this.anim) this.prev = this.anim.kind === "morph" ? this.geo : null; else this.prev = this.geo;
      const old = this.spec, was = this.geo; this.spec = spec; this.waiting = false; this.quick = how === "none"; // while a slider moves, only the lines
      if (spec.label) this.host.setAttribute("aria-label", spec.label + (this.hint ? ". " + T("Use the arrow keys to read values, plus and minus to zoom, zero to reset.") : ""));
      if (!this.host.clientWidth) { this.geo = null; return; }
      this.build(); this.buildLegend();
      const zoom = had && how !== "none" && !F.reducedMotion && this.zoomPlan ? this.zoomPlan(old, was, spec) : null;
      if (F.reducedMotion || how === "none") { this.anim = null; this.prev = null; }
      else if (zoom) { this.prev = null; this.hover = null; this.glide = null; this.showTip(null); this.anim = { kind: "zoom", start: now(), dur: ZOOM, zoom }; }
      else if ((how === "reveal" || !had || !this.prev) && !this.onScreen()) { this.anim = null; this.prev = null; this.waiting = true; }
      else if (how === "reveal" || !had || !this.prev) this.anim = { kind: "reveal", start: now(), dur: spec.revealMs || REVEAL };
      else this.anim = { kind: "morph", start: now(), dur: MORPH };
      this.host.classList.toggle("zooming", this.zooming()); this.loop();
      if (this.onMove && !this.zooming()) this.onMove(); // the guided reading follows its chart
    }
    loop() {
      cancelAnimationFrame(this.frame);
      const step = () => {
        const a = this.anim;
        if (!a) { this.paint(1); this.paintOver(); return; }
        const t = clamp((now() - a.start) / a.dur, 0, 1);
        if (a.kind === "zoom" && t < 1) this.zoomFrame(a.zoom, t);
        else { if (a.kind === "zoom") { this.spec = a.zoom.spec; this.anim = null; this.build(); this.anim = a; } this.paint(t); }
        this.paintOver();
        if (t < 1) this.frame = requestAnimationFrame(step);
        else { const done = a.done; this.anim = null; this.prev = null; this.paint(1); this.paintOver(); if (a.kind === "zoom") this.arrived(); if (done) done(); }
      };
      step();
    }
    zooming() { return !!this.anim && this.anim.kind === "zoom"; }
    arrived() { this.host.classList.remove("zooming"); if (this.onMove) this.onMove(); }
    settleZoom() { if (this.zooming()) { this.spec = this.anim.zoom.spec; this.anim = null; this.host.classList.remove("zooming"); } }
    /* Someone touched the chart: go to the end of the zoom, so that days and positions are the real ones. */
    finishZoom() { if (!this.zooming()) return; cancelAnimationFrame(this.frame); this.settleZoom(); this.build(); this.paint(1); this.paintOver(); this.arrived(); }
    refresh() { this.settleZoom(); this.quick = false; if (this.spec && this.host.clientWidth) { this.anim = null; this.prev = null; this.build(); this.buildLegend(); this.paint(1); this.paintOver(); } }
    markAlpha(m) { return this.spot ? (this.spot.ids && !this.spot.ids.includes(m.id) ? 0.13 : 1) : this.focusId && this.focusId !== m.id && m.name && !(this.linked && m.lead) ? 0.16 : 1; }
    /* Light up one mark, here and on every other chart that has it. */
    focus(id) { const has = id && this.spec && this.spec.marks.some((m) => m.id === id); if (!this.geo || this.anim || this.focusId === (has ? id : null)) return; this.focusId = has ? id : null; this.linked = has; this.paint(1); } // the portfolio stays lit
    buildLegend() {
      const box = this.opts.legend;
      if (!box) return;
      const items = this.spec.marks.filter((m) => m.name && m.legend !== false);
      box.textContent = "";
      if (items.length < 2 && !this.spec.legendAlways) return;
      for (const m of items) {
        const off = this.hidden.has(m.id);
        const sw = el("i", { class: "sw " + (m.swatch || (m.type === "line" ? (m.dash ? "dash" : "line") : m.type === "dots" || m.type === "point" ? "dot" : "box")), style: "--c:" + this.color(m.color) + (m.opacity && m.opacity < 0.5 ? ";opacity:" + Math.min(1, m.opacity * 2.6) : "") });
        box.append(el("button", { type: "button", class: "chip" + (m.lead ? " lead" : ""), "aria-pressed": String(!off), title: T(off ? "Show {name}" : "Hide {name}", { name: m.name }),
          onclick: () => { this.settleZoom(); if (off) this.hidden.delete(m.id); else this.hidden.add(m.id); this.focusId = null; this.update(this.spec, "morph"); },
          onpointerenter: (e) => { if (e.pointerType === "mouse" && !off) { this.focusId = m.id; this.linked = false; this.paint(1); } },
          onpointerleave: () => { if (this.focusId) { this.focusId = null; this.paint(1); } } }, [sw, m.name]));
      }
    }
    showTip(content, px, py) {
      if (!content) { this.tip.hidden = true; return; }
      this.tip.textContent = "";
      if (content.title) this.tip.append(el("p", { class: "tip-title", text: content.title }));
      for (const r of content.rows || []) {
        this.tip.append(el("p", { class: "tip-row" + (r.strong ? " strong" : "") }, [r.color ? el("i", { class: "sw " + (r.swatch || "line"), style: "--c:" + this.color(r.color) }) : el("i", { class: "sw none" }), el("b", { text: r.value }), el("span", { text: r.name })]));
      }
      if (content.note) this.tip.append(el("p", { class: "tip-note", text: content.note }));
      this.tip.hidden = false;
      const w = this.tip.offsetWidth, h = this.tip.offsetHeight, W = this.host.clientWidth, H = this.host.clientHeight;
      const left = px + 16 + w < W ? px + 16 : px - 16 - w > 0 ? px - 16 - w : clamp(px - w / 2, 0, Math.max(0, W - w));
      this.tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(clamp(py - h / 2, 0, Math.max(0, H - h)))}px)`;
    }
    png(title) {
      const pad = 24, s = 2, w = this.host.clientWidth, h = this.host.clientHeight, c = el("canvas");
      c.width = (w + pad * 2) * s; c.height = (h + pad * 2 + 34) * s;
      const ctx = c.getContext("2d"); ctx.scale(s, s);
      ctx.fillStyle = this.css("--surface"); ctx.fillRect(0, 0, w + pad * 2, h + pad * 2 + 34);
      ctx.fillStyle = this.css("--ink"); ctx.font = "600 16px " + FONT; ctx.fillText(title, pad, pad + 10);
      let x = pad; ctx.font = "12px " + FONT;
      for (const m of this.spec.marks.filter((k) => k.name && k.legend !== false && !this.hidden.has(k.id))) {
        ctx.fillStyle = this.color(m.color); ctx.fillRect(x, pad + 24, 12, 3); ctx.fillStyle = this.css("--ink-2"); ctx.fillText(m.name, x + 17, pad + 30); x += 30 + ctx.measureText(m.name).width;
      }
      ctx.drawImage(this.base, pad, pad + 38, w, h);
      return new Promise((res) => c.toBlob(res, "image/png"));
    }
    localXY(e) { const r = this.host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    destroy() { plots.delete(this); }
  }

  // -------------------------------------------------------------- XY charts
  class Plot extends Base {
    constructor(host, opts = {}) {
      super(host, opts);
      this.hover = null; this.sel = null; this.view = null; this.pointers = new Map(); this.pinch = null;
      this.card = el("div", { class: "measure", hidden: true, role: "group", "aria-label": T("Measured range") });
      host.append(this.card);
      if (opts.time) { this.hint = true; host.classList.add("plot-time"); }
      this.bind();
    }
    visible() { return this.spec.marks.filter((m) => !this.hidden.has(m.id)); }

    // ................................................................ layout
    build() {
      const s = this.spec, W = this.host.clientWidth, H = this.host.clientHeight, ctx = this.base.getContext("2d");
      const marks = this.visible(), g = { W, H, marks: new Map() }, time = !!s.dates;
      const wide = W > 560;
      let [lo, hi] = this.domainY(marks);
      const log = s.y.log && lo > 0;
      const ny = Math.max(2, Math.floor((H - 40) / 58));
      let ticks = log ? logTicks(lo, hi, ny) : niceTicks(lo, hi, ny);
      const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
      const fmt = (v) => s.y.format(v, step);
      ctx.font = "12px " + FONT;
      const fr = s.frame; g.L = fr ? fr.L : s.y.hide ? 8 : Math.ceil(Math.max(...ticks.map((v) => ctx.measureText(fmt(v)).width), 18)) + 12;
      g.T = s.top === undefined ? 12 : s.top; g.B = H - (s.x && s.x.title ? 42 : 26);
      const tagged = wide ? marks.filter((m) => m.tag) : [];
      ctx.font = "600 12px " + FONT;
      g.tagW = fr ? fr.tagW : tagged.length ? Math.min(184, Math.max(...tagged.map((m) => ctx.measureText(m.name + "  " + this.tagText(m)).width + (m.lead ? 8 : 0))) + 26) : 0;
      g.R = W - (tagged.length ? g.tagW : 10);
      // x
      let x0, x1;
      if (time) [x0, x1] = s.win || [0, Math.max(1, s.dates.length - 1)];
      else if (this.view) { x0 = this.view.x0; x1 = this.view.x1; }
      else [x0, x1] = s.x.domain || this.domainX(marks);
      g.x0 = x0; g.x1 = x1; g.y0 = lo; g.y1 = hi; g.log = log;
      g.x = (v) => g.L + (v - x0) / (x1 - x0) * (g.R - g.L);
      g.xInv = (p) => x0 + (p - g.L) / (g.R - g.L) * (x1 - x0);
      const a = log ? Math.log(lo) : lo, b = log ? Math.log(hi) : hi;
      g.y = (v) => g.B - ((log ? Math.log(Math.max(v, 1e-12)) : v) - a) / (b - a) * (g.B - g.T);
      g.yInv = (p) => { const u = a + (g.B - p) / (g.B - g.T) * (b - a); return log ? Math.exp(u) : u; };
      g.yticks = s.y.hide ? [] : ticks.map((v) => ({ key: v.toPrecision(8), v, py: g.y(v), label: fmt(v) }));
      const i0 = time ? Math.max(0, Math.floor(x0)) : 0;
      if (time) g.xticks = dateTicks(s.win ? s.dates.slice(i0, Math.ceil(x1) + 1) : s.dates, g.R - g.L).map((t) => ({ key: t.key, px: g.x(t.i + i0), label: t.label, strong: t.strong }));
      else {
        const tx = s.x.ticks || niceTicks(x0, x1, Math.floor((g.R - g.L) / 90)), sx = tx.length > 1 ? tx[1] - tx[0] : 1;
        g.xticks = tx.filter((v) => v >= x0 - 1e-9 && v <= x1 + 1e-9).map((v) => ({ key: v.toPrecision(8), px: g.x(v), label: s.x.format(v, sx) }));
      }
      for (const m of marks) g.marks.set(m.id, this.geometry(m, g));
      // labels at the right end of the lines, pushed apart
      g.tags = tagged.map((m) => { const p = g.marks.get(m.id), y = p.endY; return { id: m.id, m, y, py: y }; }).filter((t) => isNum(t.y));
      g.tags.sort((p, q) => p.y - q.y);
      const gap = (i) => (g.tags[i].m.lead || g.tags[i - 1].m.lead ? 19.5 : 17); // the filled one needs more air
      for (let i = 1; i < g.tags.length; i++) g.tags[i].py = Math.max(g.tags[i].py, g.tags[i - 1].py + gap(i));
      const overflow = g.tags.length ? g.tags[g.tags.length - 1].py - (g.B - 4) : 0;
      if (overflow > 0) { g.tags[g.tags.length - 1].py -= overflow; for (let i = g.tags.length - 2; i >= 0; i--) g.tags[i].py = Math.min(g.tags[i].py, g.tags[i + 1].py - gap(i + 1)); }
      this.geo = g;
    }
    endOf(m) { return this.spec.win && !m.x ? Math.min(m.y.length - 1, Math.round(this.spec.win[1])) : m.y.length - 1; }
    tagText(m) { return (m.tagFormat || this.spec.y.format)(m.y[this.endOf(m)]); }
    domainY(marks) {
      const y = this.spec.y;
      if (this.view) return [this.view.y0, this.view.y1];
      if (this.spec.frame) return this.spec.frame.y;
      if (y.domain) return y.domain;
      if (this.spec.fixedY && this.geo) return [this.geo.y0, this.geo.y1]; // the scale stands still under the pointer
      let lo = Infinity, hi = -Infinity;
      const see = (v) => { if (isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
      for (const m of marks) {
        if (m.scale === false) continue;
        if (m.type === "line" || m.type === "columns") m.y.forEach(see);
        else if (m.type === "area") { m.y0.forEach(see); m.y1.forEach(see); }
        else if (m.type === "dots") m.data.forEach((d) => see(d.y));
        else if (m.type === "bars") { see(0); m.values.forEach(see); }
      }
      for (const h of this.spec.hlines || []) if (h.scale !== false) see(h.value);
      if (!(hi > -Infinity)) return [0, 1];
      if (y.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      if (y.log && lo > 0) { const r = (hi / lo) ** 0.05; return [lo / r, hi * r]; }
      const pad = (spread(lo, hi) || Math.abs(hi) || 1) * 0.07;
      return [y.min !== undefined ? Math.max(y.min, lo - pad) : (lo === 0 && y.zero ? 0 : lo - pad), y.max !== undefined ? Math.min(y.max, hi + pad) : (hi === 0 && y.zero ? 0 : hi + pad)];
    }
    domainX(marks) {
      let lo = Infinity, hi = -Infinity;
      for (const m of marks) for (const v of m.type === "dots" ? m.data.map((d) => d.x) : m.x || m.edges || []) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const pad = marks.some((m) => m.type === "dots") ? (hi - lo || 1) * 0.06 : 0;
      return [lo - pad, hi + pad];
    }
    /* Pixels of a mark: K samples across the plot for lines and areas (used to morph), lists for the rest. */
    geometry(m, g) {
      const time = !!this.spec.dates;
      const at = (arr, k) => {
        const u = lerp(g.x0, g.x1, k / (K - 1));
        if (time && !m.x) { const i = Math.floor(u), f = u - i, a = arr[i], b = arr[Math.min(arr.length - 1, i + 1)]; return m.step || !isNum(b) ? (isNum(a) ? a : null) : isNum(a) ? lerp(a, b, f) : null; }
        const x = m.x; if (u < x[0] - 1e-9 || u > x[x.length - 1] + 1e-9) return null;
        let l = 0, h = x.length - 1; while (h - l > 1) { const q = (l + h) >> 1; if (x[q] <= u) l = q; else h = q; }
        return m.step ? arr[l] : lerp(arr[l], arr[h], (u - x[l]) / (x[h] - x[l] || 1));
      };
      const sample = (arr) => { const out = new Array(K); for (let k = 0; k < K; k++) { const v = at(arr, k); out[k] = isNum(v) ? g.y(v) : null; } return out; };
      if (m.type === "line") { let e = this.endOf(m); while (e >= 0 && !isNum(m.y[e])) e--; return { s: sample(m.y), endY: e >= 0 ? g.y(m.y[e]) : null }; }
      if (m.type === "area") return { s0: sample(m.y0), s1: sample(m.y1) };
      if (m.type === "dots") return { p: m.data.map((d) => [g.x(d.x), g.y(d.y)]) };
      if (m.type === "bars") return { h: m.values.map((v) => g.y(v)) };
      return {};
    }

    // ............................................................... zooming
    /* From one period to another that contains it, or the other way round: both sit on the longer
       series, and the window travels along it. Null when the two periods do not share a calendar. */
    zoomPlan(a, ga, b) {
      if (!a || !ga || !a.dates || !b.dates || a.kind !== b.kind || (a.dates.length === b.dates.length && !a.win)) return null;
      const grow = b.dates.length > a.dates.length, long = grow ? b.dates : a.dates, short = grow ? a.dates : b.dates, n = short.length;
      const i = long.indexOf(short[0]), j = i + n - 1; if (i < 0 || n < 3 || long[j] !== short[n - 1]) return null;
      const from = grow ? [ga.x0 + i, ga.x1 + i] : [ga.x0, ga.x1], to = grow ? [0, long.length - 1] : [i, j], olds = new Map(a.marks.map((m) => [m.id, m])), g = this.geo;
      return { spec: b, long, i, j, grow, from, to, olds, y: [[ga.y0, ga.y1], [g.y0, g.y1]], L: [ga.L, g.L], tagW: [ga.tagW, g.tagW] };
    }
    zoomFrame(z, t) {
      const b = z.spec, e = zoomStep(z.from[1] - z.from[0], z.to[1] - z.to[0], easeInOut(t)), mixed = (p) => lerp(p[0], p[1], e), n = z.long.length;
      const lg = b.y.log && z.y[0][0] > 0 && z.y[1][0] > 0, y = [0, 1].map((k) => (lg ? Math.exp(lerp(Math.log(z.y[0][k]), Math.log(z.y[1][k]), e)) : lerp(z.y[0][k], z.y[1][k], e)));
      /* Values on the long calendar. Where both periods have one, from the old to the new; elsewhere the only
         one there is, moved so that the line has no step: multiplied if the series starts again from the same amount. */
      const blend = (o, w) => {
        if (!w) return o; if (!o) return z.grow ? w : new Array(z.i).fill(null).concat(Array.from(w), new Array(n - 1 - z.j).fill(null));
        const base = z.grow ? w : o, part = z.grow ? o : w, k1 = z.grow ? 1 - e : e, out = new Array(n), last = part.length - 1;
        const edge = (p, q) => (!isNum(p) || !isNum(q) ? (v) => v : b.rebased && q > 0 ? (v) => (isNum(v) ? v * lerp(1, p / q, k1) : v) : (v) => (isNum(v) ? v + (p - q) * k1 : v)), left = edge(part[0], base[z.i]), right = edge(part[last], base[z.j]);
        for (let k = 0; k < n; k++) { if (k < z.i) out[k] = left(base[k]); else if (k > z.j) out[k] = right(base[k]); else { const p = part[k - z.i], q = base[k]; out[k] = isNum(p) && isNum(q) ? lerp(q, p, k1) : isNum(q) ? q : p; } }
        return out;
      };
      const marks = b.marks.map((m) => {
        const o = z.olds.get(m.id), c = Object.assign({}, m); if (m.x) return c;
        for (const k of ["y", "y0", "y1"]) if (m[k]) c[k] = blend(o && o[k], m[k]);
        if (m.type === "dots") { const src = z.grow || !o ? m.data : o.data, d = z.grow || o ? 0 : z.i; c.data = d ? src.map((p) => Object.assign({}, p, { x: p.x + d })) : src; }
        if (!o) c.alpha = (m.alpha === undefined ? 1 : m.alpha) * e; return c;
      });
      const move = (list) => (list || []).map((q) => Object.assign({}, q, { alpha: e }));
      this.spec = Object.assign({}, b, { dates: z.long, marks, win: [mixed([z.from[0], z.to[0]]), mixed([z.from[1], z.to[1]])], frame: { y, L: mixed(z.L), tagW: mixed(z.tagW) }, regions: move((b.regions || []).filter((r) => r.from)), vlines: [] });
      this.build(); this.paint(1);
    }

    // ............................................................... painting
    paint(t) {
      if (!this.geo) return;
      const ctx = this.sizeCanvas(this.base), g = this.geo, s = this.spec, a = this.anim;
      const morph = a && a.kind === "morph" && this.prev ? easeOut(t) : 1, p = morph < 1 ? this.prev : null;
      // the entrance: axes, then the lines with the portfolio in front, then names and values at their ends
      const enter = a && a.kind === "reveal", play = a && a.kind === "play", late = enter ? Math.max(0, ...s.marks.map((m) => m.delay || 0)) : 0;
      const front = (m) => (play ? t : enter ? easeInOut(clamp(t / 0.8 * (1 + late) - (m && m.delay || 0), 0, 1)) : 1), reveal = front(null);
      const axes = enter ? easeOut(clamp(t / 0.3, 0, 1)) : 1, ends = enter ? easeOut(clamp((t - 0.74) / 0.26, 0, 1)) : play ? 0 : 1; this.enter = enter ? t : null;
      const ink2 = this.css("--ink-2"), ink3 = this.css("--ink-3"), grid = this.css("--grid"), axis = this.css("--axis");
      // regions
      for (const r of s.regions || []) this.paintRegion(ctx, r, g, reveal);
      // grid and axes
      ctx.font = "12px " + FONT; ctx.lineWidth = 1; ctx.textBaseline = "middle";
      const yt = (list, geo, other, al) => {
        for (const k of list) {
          const y = p ? lerp(geo === g ? p.y(k.v) : k.py, geo === g ? k.py : g.y(k.v), morph) : k.py;
          if (y < g.T - 2 || y > g.B + 2) continue;
          ctx.globalAlpha = al * axes; ctx.strokeStyle = k.v === 0 && s.y.zeroLine !== false ? axis : grid;
          ctx.beginPath(); ctx.moveTo(g.L, Math.round(y) + 0.5); ctx.lineTo(lerp(g.L, g.R, axes), Math.round(y) + 0.5); ctx.stroke();
          ctx.fillStyle = ink2; ctx.textAlign = "right"; ctx.fillText(k.label, g.L - 8, y);
        }
        ctx.globalAlpha = 1;
      };
      if (p) { const now_ = new Set(g.yticks.map((k) => k.key)), was = new Set(p.yticks.map((k) => k.key)); yt(p.yticks.filter((k) => !now_.has(k.key)), p, g, 1 - morph); yt(g.yticks, g, p, 1); void was; }
      else yt(g.yticks, g, null, 1);
      ctx.textBaseline = "top"; let lastX = -1e9;
      for (const k of g.xticks) {
        const w = ctx.measureText(k.label).width / 2, tx = Math.min(k.px, g.W - w); // the last label stays inside the chart
        if (k.px - w < g.L - 14 || k.px > g.R + 1 || tx - w < lastX + 8) continue;
        ctx.strokeStyle = axis; ctx.beginPath(); ctx.moveTo(Math.round(k.px) + 0.5, g.B); ctx.lineTo(Math.round(k.px) + 0.5, g.B + 4); ctx.stroke();
        ctx.fillStyle = k.strong ? this.css("--ink") : ink2; ctx.textAlign = "center"; ctx.fillText(k.label, tx, g.B + 8); lastX = tx + w;
      }
      ctx.strokeStyle = axis; ctx.beginPath(); ctx.moveTo(g.L, g.B + 0.5); ctx.lineTo(g.R, g.B + 0.5); ctx.stroke();
      if (s.x && s.x.title) { ctx.fillStyle = ink3; ctx.textAlign = "center"; ctx.fillText(s.x.title, (g.L + g.R) / 2, g.B + 26); }
      for (const r of s.regions || []) this.paintRegion(ctx, r, g, reveal, true); // the words go above the grid
      // marks, clipped to the plot (and to the revealed part)
      ctx.save(); ctx.beginPath(); ctx.rect(g.L - 7, g.T - 7, g.R - g.L + 14, g.B - g.T + 13); ctx.clip();
      const over = (s.hlines || []).filter((h) => h.over);
      for (const h of s.hlines || []) if (!h.over) this.paintHline(ctx, h, g);
      if (p) for (const [id, gm] of p.marks) if (!g.marks.has(id)) { const m = (this.prevMarks || []).find((q) => q.id === id); if (m) this.paintMark(ctx, m, gm, null, 0, (1 - morph), p); }
      const order = this.visible();
      for (const m of order) {
        const f = front(m), cut = f < 1 && m.type !== "dots" && m.type !== "bars"; if (cut) { ctx.save(); ctx.beginPath(); ctx.rect(g.L - 7, g.T - 7, (g.R - g.L + 14) * f, g.B - g.T + 13); ctx.clip(); }
        this.paintMark(ctx, m, g.marks.get(m.id), p && p.marks.get(m.id), morph, (p && !p.marks.has(m.id) ? morph : 1) * this.markAlpha(m), g); if (cut) ctx.restore();
      }
      for (const h of over) this.paintHline(ctx, h, g);
      ctx.restore();
      for (const v of s.vlines || []) this.paintVline(ctx, v, g, reveal);
      this.paintTags(ctx, g, p, morph, ends);
      this.paintLabels(ctx, g, p, morph, ends);
      if (reveal < 1 || late && t < 0.8) this.paintLead(ctx, g, front);
      if (morph >= 1) this.prevMarks = order.slice();
    }
    paintRegion(ctx, r, g, reveal, words) {
      const i0 = r.i0 !== undefined ? r.i0 : this.indexOf(r.from, 1), i1 = r.i1 !== undefined ? r.i1 : this.indexOf(r.to, -1);
      if (i0 === null || i1 === null || i1 <= i0) return;
      const xa = Math.max(g.L, g.x(i0)), xb = Math.min(g.x(i1), lerp(g.L, g.R, reveal));
      if (xb <= xa) return;
      const c = this.color(r.color || "--down"); ctx.globalAlpha = r.alpha === undefined ? 1 : r.alpha;
      if (!words) { ctx.fillStyle = F.alpha(c, 0.1); ctx.fillRect(xa, g.T, xb - xa, g.B - g.T);
      ctx.fillStyle = F.alpha(c, 0.75); ctx.fillRect(xa, g.T, xb - xa, 2); ctx.globalAlpha = 1; return; }
      if (r.label) {
        ctx.font = "600 12px " + FONT; ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = this.css("--ink");
        const w = ctx.measureText(r.label).width, x = xa + 6 + w < g.R ? xa + 6 : Math.max(g.L, xb - 6 - w);
        ctx.lineWidth = 5; ctx.lineJoin = "round"; ctx.strokeStyle = this.css("--surface"); ctx.strokeText(r.label, x, g.T + 8); ctx.fillText(r.label, x, g.T + 8);
      }
      ctx.globalAlpha = 1;
    }
    paintHline(ctx, h, g) {
      const y = g.y(h.value); if (y < g.T || y > g.B) return;
      const c = this.color(h.color || "--ink-2");
      ctx.strokeStyle = c; ctx.lineWidth = h.grip ? 2 : 1.25; ctx.setLineDash(h.grip ? [] : [6, 4]); ctx.beginPath(); ctx.moveTo(g.L, y); ctx.lineTo(g.R, y); ctx.stroke(); ctx.setLineDash([]);
      if (h.grip) { // the handle, with the label next to it
        const x = (g.L + g.R) / 2; ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x - 15, y - 6, 30, 12, 6); ctx.fill(); ctx.strokeStyle = this.css("--surface"); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - 6, y - 1.75); ctx.lineTo(x + 6, y - 1.75); ctx.moveTo(x - 6, y + 1.75); ctx.lineTo(x + 6, y + 1.75); ctx.stroke();
        if (h.label) { ctx.font = "600 12px " + FONT; const w = ctx.measureText(h.label).width + 16, up = y - 30 > g.T ? y - 27 : y + 7; ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(g.L + 8, up, w, 20, 4); ctx.fill(); ctx.fillStyle = this.css("--surface"); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(h.label, g.L + 16, up + 10.5); }
        return;
      }
      if (h.label) { ctx.font = "12px " + FONT; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.strokeStyle = this.css("--surface"); ctx.strokeText(h.label, g.L + 6, y - 3); ctx.fillStyle = this.css("--ink-2"); ctx.fillText(h.label, g.L + 6, y - 3); }
    }
    paintVline(ctx, v, g, reveal) {
      const x = g.x(v.value); if (x < g.L || x > lerp(g.L, g.R, reveal)) return;
      const top = g.T + (v.row || 0) * 17;
      ctx.strokeStyle = this.css("--ink"); ctx.lineWidth = v.grip ? 2 : 1.25; ctx.setLineDash(v.grip ? [] : [5, 4]);
      ctx.beginPath(); ctx.moveTo(x, top + 16); ctx.lineTo(x, g.B); ctx.stroke(); ctx.setLineDash([]);
      if (v.grip) { ctx.fillStyle = this.css("--ink"); ctx.beginPath(); ctx.roundRect(x - 5, (g.T + g.B) / 2 - 14, 10, 28, 5); ctx.fill(); ctx.strokeStyle = this.css("--surface"); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, (g.T + g.B) / 2 - 6); ctx.lineTo(x, (g.T + g.B) / 2 + 6); ctx.stroke(); }
      ctx.font = "600 12px " + FONT; ctx.fillStyle = this.css("--ink"); ctx.textBaseline = "top"; ctx.textAlign = x > (g.L + g.R) / 2 ? "right" : "left";
      ctx.fillText(v.label, x + (ctx.textAlign === "left" ? 5 : -5), top);
    }
    paintMark(ctx, m, gm, pm, morph, al, g) {
      const c = this.color(m.color), mix_ = pm && morph < 1;
      ctx.globalAlpha = al * (m.alpha === undefined ? 1 : m.alpha);
      if (m.type === "line") {
        const W = g.R - g.L;
        const trace = (move) => {
          ctx.beginPath(); let pen = false;
          if (mix_ || morph === 0) { for (let k = 0; k < K; k++) { const b = gm.s[k], a = pm ? pm.s[k] : b; if (!isNum(a) && !isNum(b)) { pen = false; continue; } const y = isNum(a) && isNum(b) ? lerp(a, b, morph) : isNum(b) ? b : a, x = g.L + W * k / (K - 1); if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y); pen = true; } }
          else this.traceLine(ctx, m, g, move);
        };
        if (m.fill !== undefined) {
          trace(); const y0 = clamp(g.y(m.fill === "base" ? g.y0 : m.fill), g.T, g.B), up = m.fillDown;
          const xs = this.xRange(m, g); ctx.lineTo(xs[1], y0); ctx.lineTo(xs[0], y0); ctx.closePath();
          const gr = ctx.createLinearGradient(0, g.T, 0, g.B); const fa = m.fillAlpha || 0.24; gr.addColorStop(up ? 1 : 0, F.alpha(c, fa * 1.25)); gr.addColorStop(up ? 0.55 : 0.45, F.alpha(c, fa * 0.5)); gr.addColorStop(up ? 0 : 1, F.alpha(c, 0));
          ctx.fillStyle = gr; ctx.fill();
        }
        if (m.lead) { // the portfolio sits above the others: a soft light, then a gap in the colour of the background
          ctx.lineJoin = ctx.lineCap = "round"; if (!this.quick && !this.zooming()) for (const [w, k] of [[13, 0.05], [8, 0.08]]) { trace(); ctx.strokeStyle = F.alpha(c, k); ctx.lineWidth = w; ctx.stroke(); }
          trace(); ctx.strokeStyle = F.alpha(this.css("--surface"), 0.85); ctx.lineWidth = (m.width || 2) + 3; ctx.stroke();
        }
        trace(); ctx.strokeStyle = c; ctx.lineWidth = (m.width || 2) + (this.focusId === m.id ? 0.75 : 0); ctx.lineJoin = "round"; ctx.lineCap = m.dash ? "butt" : "round"; ctx.setLineDash(m.dash || []); ctx.stroke(); ctx.setLineDash([]);
      } else if (m.type === "area") {
        const W = g.R - g.L; ctx.beginPath(); let first = null, last = null;
        const v = (key, k) => { const b = gm[key][k], a = pm ? pm[key][k] : b; return isNum(a) && isNum(b) ? lerp(a, b, morph) : b; };
        for (let k = 0; k < K; k++) { const y = v("s1", k); if (!isNum(y)) continue; const x = g.L + W * k / (K - 1); if (first === null) { ctx.moveTo(x, y); first = k; } else ctx.lineTo(x, y); last = k; }
        for (let k = last; k !== null && k >= first; k--) { const y = v("s0", k); if (isNum(y)) ctx.lineTo(g.L + W * k / (K - 1), y); }
        ctx.closePath(); ctx.fillStyle = F.alpha(c, m.opacity === undefined ? 0.12 : m.opacity); ctx.fill();
        if (m.edge) { ctx.strokeStyle = this.css("--surface"); ctx.lineWidth = 1.5; ctx.stroke(); }
      } else if (m.type === "columns") {
        const n = m.y.length, z = g.y(0), W = g.R - g.L, bw = W / n; ctx.fillStyle = c;
        if (bw >= 2.5) for (let i = 0; i < n; i++) { const y = g.y(m.y[i]); ctx.fillRect(g.x(i) - bw * 0.35, Math.min(y, z), bw * 0.7, Math.abs(y - z)); }
        else { const px = Math.ceil(W); for (let q = 0; q < px; q++) { const a = Math.floor(q / px * n), b = Math.max(a + 1, Math.floor((q + 1) / px * n)); let lo = 0, hi = 0; for (let i = a; i < b; i++) { if (m.y[i] < lo) lo = m.y[i]; if (m.y[i] > hi) hi = m.y[i]; } ctx.fillRect(g.L + q, g.y(hi), 1, Math.max(1, g.y(lo) - g.y(hi))); } }
      } else if (m.type === "bars") {
        const z = g.y(0);
        m.values.forEach((_, i) => { const y = mix_ && pm.h.length === gm.h.length ? lerp(pm.h[i], gm.h[i], morph) : lerp(z, gm.h[i], this.enter === null ? 1 : easeBack(clamp((this.enter * 1.9 - i / m.values.length * 0.9), 0, 1)));
          const xa = g.x(m.edges[i]) + 1, xb = g.x(m.edges[i + 1]) - 1; const bc = m.colors ? this.color(m.colors(i)) : c, bg = ctx.createLinearGradient(0, g.T, 0, z); bg.addColorStop(0, bc); bg.addColorStop(1, F.alpha(bc, 0.62)); ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(xa, y, Math.max(1, xb - xa), Math.max(0, z - y), [Math.min(3, (xb - xa) / 2), Math.min(3, (xb - xa) / 2), 0, 0]); ctx.fill(); });
      } else if (m.type === "dots") {
        const same = mix_ && pm.p.length === gm.p.length, surf = this.css("--surface"), inn = this.enter; let r = m.r || 4;
        const mid = inn !== null && m.small ? gm.p.reduce((q, v) => [q[0] + v[0] / gm.p.length, q[1] + v[1] / gm.p.length], [0, 0]) : null, tint = m.shade ? this.tints(m.color, m.color2) : null;
        if (inn !== null && !m.small) { const k = easeBack(clamp((inn - 0.62 - (m.delay || 0)) / 0.3, 0, 1)); if (k <= 0) { ctx.globalAlpha = 1; return; } r *= k; }
        m.data.forEach((d, i) => {
          let [x, y] = gm.p[i];
          if (mid) { const k = easeOut(clamp(inn / 0.62 - Math.hypot(x - mid[0], y - mid[1]) / g.W * 0.7, 0, 1)); if (k <= 0) return; x = lerp(mid[0], x, k); y = lerp(mid[1], y, k); } // the cloud opens from its centre if (same) { x = lerp(pm.p[i][0], x, morph); y = lerp(pm.p[i][1], y, morph); }
          if (m.small) { ctx.fillStyle = tint ? tint[Math.round(clamp(m.shade[i], 0, 1) * (tint.length - 1))] : c; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); return; }
          if (m.grip) { ctx.fillStyle = F.alpha(c, 0.22); ctx.beginPath(); ctx.arc(x, y, r + 5, 0, 6.2832); ctx.fill(); ctx.fillStyle = surf; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 3.5; ctx.stroke(); return; }
          if (m.ring) { ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.stroke(); return; }
          this.shape(ctx, m.shape, x, y, r + 2); ctx.fillStyle = surf; ctx.fill();
          this.shape(ctx, m.shape, x, y, r); if (m.hollow) { ctx.fillStyle = surf; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.stroke(); } else { ctx.fillStyle = c; ctx.fill(); }
        });
      }
      ctx.globalAlpha = 1;
    }
    /* Steps between two colours, for dots whose tint says something. */
    tints(a, b) { const p = F.rgb(this.color(a)), q = F.rgb(this.color(b)); return Array.from({ length: 16 }, (_, k) => `rgb(${p.map((v, j) => Math.round(lerp(v, q[j], k / 15))).join(",")})`); }
    shape(ctx, kind, x, y, r) {
      ctx.beginPath();
      if (kind === "triangle") { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.1, y + r * 0.8); ctx.lineTo(x - r * 1.1, y + r * 0.8); ctx.closePath(); }
      else if (kind === "diamond") { ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.2, y); ctx.lineTo(x, y + r * 1.2); ctx.lineTo(x - r * 1.2, y); ctx.closePath(); }
      else if (kind === "star") { for (let i = 0; i < 10; i++) { const q = i % 2 ? r * 0.55 : r * 1.35, a = -Math.PI / 2 + i * Math.PI / 5; ctx[i ? "lineTo" : "moveTo"](x + q * Math.cos(a), y + q * Math.sin(a)); } ctx.closePath(); }
      else ctx.arc(x, y, r, 0, 6.2832);
    }
    xRange(m, g) { if (this.spec.dates && !m.x) return [g.x(0), g.x(m.y.length - 1)]; return [Math.max(g.L, g.x(m.x[0])), Math.min(g.R, g.x(m.x[m.x.length - 1]))]; }
    /* Full-resolution path; long series are reduced to the extremes of each pixel column. */
    traceLine(ctx, m, g) {
      const own = !!m.x, from = own ? 0 : Math.max(0, Math.floor(g.x0) - 1), n = own ? m.y.length : Math.min(m.y.length, Math.ceil(g.x1) + 2) - from, W = g.R - g.L, X = own ? (i) => g.x(m.x[i]) : (i) => g.x(i);
      let pen = false;
      const to = (x, y) => { if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y); pen = true; };
      if (n <= W * 2 || m.step) { let py = null; for (let i = from; i < from + n; i++) { if (!isNum(m.y[i])) { pen = false; continue; } const x = X(i), y = g.y(m.y[i]); if (m.step && pen) ctx.lineTo(x, py); to(x, y); py = y; } return; }
      const cols = Math.ceil(W);
      for (let q = 0; q < cols; q++) {
        const a = from + Math.floor(q / cols * n), b = Math.max(a + 1, from + Math.floor((q + 1) / cols * n)); let lo = null, hi = null;
        for (let i = a; i < b; i++) { if (!isNum(m.y[i])) continue; if (lo === null || m.y[i] < m.y[lo]) lo = i; if (hi === null || m.y[i] > m.y[hi]) hi = i; }
        if (lo === null) { pen = false; continue; }
        for (const i of lo < hi ? [lo, hi] : [hi, lo]) to(X(i), g.y(m.y[i]));
      }
    }
    paintTags(ctx, g, p, morph, show) {
      if (!g.tags.length || !show) return;
      const old = p ? new Map(p.tags.map((t) => [t.id, t])) : null; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      for (const t of g.tags) {
        const o = old && old.get(t.id), y = o ? lerp(o.y, t.y, morph) : t.y, py = o ? lerp(o.py, t.py, morph) : t.py, c = this.color(t.m.color);
        const al = this.markAlpha(t.m) * show; ctx.save(); ctx.translate((show - 1) * 14, 0); ctx.globalAlpha = al; ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(g.R + 2, y); ctx.lineTo(g.R + 9, py); ctx.lineTo(g.R + 15, py); ctx.stroke();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(g.R, y, t.m.width > 2 ? 4 : 3, 0, 6.2832); ctx.fill();
        ctx.font = "12px " + FONT; const w = ctx.measureText(t.m.name).width, txt = this.tagText(t.m);
        if (t.m.lead) { ctx.font = "600 12px " + FONT; const all = w + ctx.measureText(txt).width + 13; ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(g.R + 14, py - 9.5, all, 19, 5); ctx.fill(); ctx.font = "12px " + FONT; } // the portfolio's own is filled
        ctx.fillStyle = this.css(t.m.lead ? "--surface" : "--ink-2"); ctx.fillText(t.m.name, g.R + 19, py);
        ctx.font = "600 12px " + FONT; ctx.fillStyle = this.css(t.m.lead ? "--surface" : "--ink"); ctx.fillText(txt, g.R + 24 + w, py); ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    /* Names next to dots, placed without overlaps. */
    paintLabels(ctx, g, p, morph, show) {
      if (!show) return; const items = [];
      for (const m of this.visible()) if (m.type === "dots" && m.labels) m.data.forEach((d, i) => { if (!d.label) return; const q = g.marks.get(m.id).p[i], o = p && p.marks.get(m.id), a = o && o.p.length === m.data.length ? o.p[i] : q; items.push({ x: lerp(a[0], q[0], morph), y: lerp(a[1], q[1], morph), text: d.label, prio: m.prio || 0, al: this.markAlpha(m) * show }); });
      if (!items.length) return;
      ctx.font = "600 12px " + FONT; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      items.sort((a, b) => b.prio - a.prio);
      const dots = items.map((t) => [t.x - 9, t.y - 9, t.x + 9, t.y + 9]), placed = [], hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      const spots = [[12, 0, 1], [-12, 0, -1], [10, -15, 1], [10, 15, 1], [-10, -15, -1], [-10, 15, -1], [12, -29, 1], [12, 29, 1], [-12, -29, -1], [-12, 29, -1]];
      const path = []; for (const m of this.visible()) if (m.type === "line" && m.lead && m.x) for (let i = 1; i < m.x.length; i++) { const a = [g.x(m.x[i - 1]), g.y(m.y[i - 1])], b = [g.x(m.x[i]), g.y(m.y[i])], n = Math.ceil(Math.abs(b[0] - a[0]) / 6) || 1; for (let j = 0; j < n; j++) path.push([lerp(a[0], b[0], j / n), lerp(a[1], b[1], j / n)]); }
      const clear = (b) => !path.some(([x, y]) => x > b[0] && x < b[2] && y > b[1] - 2 && y < b[3] + 2);
      items.forEach((t, k) => {
        const w = ctx.measureText(t.text).width; let best = null;
        for (const free of path.length ? [true, false] : [false]) for (const [dx, dy, side] of spots) { // first the places that leave the main line in sight
          if (best) break;
          const x = side > 0 ? t.x + dx : t.x + dx - w, b = [x - 2, t.y + dy - 7, x + w + 2, t.y + dy + 7];
          if (b[0] < g.L || b[2] > g.W || b[1] < g.T || b[3] > g.B) continue;
          if (!placed.some((q) => hit(q, b)) && !dots.some((q, i) => i !== k && hit(q, b)) && (!free || clear(b))) best = b;
        }
        if (!best) return; // the tooltip still names it
        ctx.globalAlpha = t.al; ctx.lineWidth = 3; ctx.strokeStyle = this.css("--surface"); ctx.strokeText(t.text, best[0] + 2, best[1] + 7); ctx.fillStyle = this.css("--ink"); ctx.fillText(t.text, best[0] + 2, best[1] + 7); placed.push(best);
      });
      ctx.globalAlpha = 1;
    }
    /* The moving front of a reveal: a dot on every named line, and during "Play" the date and values. */
    paintLead(ctx, g, front) {
      if (!this.spec.dates) return;
      const at = (f) => Math.min(this.spec.dates.length - 1, Math.floor(lerp(g.x0, g.x1, f))), i = at(front(null));
      for (const m of this.visible()) { const f = front(m), i = at(f); if (m.type !== "line" || !m.name || f <= 0 || f >= 1 || !isNum(m.y[i])) continue; const c = this.color(m.color), x = g.x(i), y = g.y(m.y[i]); const k = m.lead ? 1.5 : 1; ctx.fillStyle = F.alpha(c, 0.12); ctx.beginPath(); ctx.arc(x, y, 12 * k, 0, 6.2832); ctx.fill(); ctx.fillStyle = F.alpha(c, 0.25); ctx.beginPath(); ctx.arc(x, y, 7 * k, 0, 6.2832); ctx.fill(); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 3.2 * k, 0, 6.2832); ctx.fill(); }
      if (this.anim && this.anim.kind === "play" && this.spec.onPlay) this.spec.onPlay(i);
    }
    /* Replays the period from its first day; calling it again stops. */
    play(ms = 12000, done) {
      if (this.anim && this.anim.kind === "play") { const d = this.anim.done; this.anim = null; this.refresh(); if (d) d(); return false; }
      this.settleZoom(); this.anim = { kind: "play", start: now(), dur: ms, done }; this.prev = null; this.setHover(null); this.loop(); return true;
    }

    // ............................................................... overlay
    paintOver() {
      const ctx = this.sizeCanvas(this.over), g = this.geo;
      if (!g) return;
      const s = this.spec;
      if (this.sel) {
        const xa = g.x(Math.min(...this.sel)), xb = g.x(Math.max(...this.sel)), c = this.css("--accent");
        ctx.fillStyle = F.alpha(c, 0.16); ctx.fillRect(xa, g.T, xb - xa, g.B - g.T); ctx.fillStyle = c; ctx.fillRect(xa - 0.75, g.T, 1.5, g.B - g.T); ctx.fillRect(xb - 0.75, g.T, 1.5, g.B - g.T);
      }
      const h = this.hover;
      if (!h) return;
      if (h.i !== undefined && s.dates) {
        const u = this.glide === null || this.glide === undefined ? h.i : this.glide, x = g.x(u); if (x < g.L - 1 || x > g.R + 1) return;
        ctx.fillStyle = F.alpha(this.css("--surface"), 0.5); ctx.fillRect(x, g.T - 7, g.R - x + 6, g.B - g.T + 6); // what comes after the day under the pointer steps back
        const vg = ctx.createLinearGradient(0, g.T, 0, g.B), vc = this.css("--ink"); vg.addColorStop(0, F.alpha(vc, 0)); vg.addColorStop(0.25, F.alpha(vc, 0.55)); vg.addColorStop(1, F.alpha(vc, 0.55)); ctx.strokeStyle = vg; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, g.T); ctx.lineTo(x, g.B); ctx.stroke();
        const j = Math.floor(u), f = u - j, val = (m) => { const p = m.y[j], q = m.y[Math.min(m.y.length - 1, j + 1)]; return isNum(p) && isNum(q) ? lerp(p, q, f) : isNum(m.y[h.i]) ? m.y[h.i] : null; }; // the rings slide along the lines
        for (const m of this.visible()) if (m.type === "line" && m.name) { const v = val(m); if (isNum(v)) this.ring(ctx, x, g.y(v), this.color(m.color), m.lead); }
        const lead = this.visible().find((m) => m.lead); if (lead && !s.y.hide && isNum(lead.y[h.i])) this.chip(ctx, s.y.chip ? s.y.chip(lead.y[h.i]) : (s.y.tip || s.y.format)(lead.y[h.i]), g.y(val(lead)), g);
        const txt = F.date(s.dates[h.i]); ctx.font = "600 12px " + FONT; const w = ctx.measureText(txt).width + 14, bx = clamp(x - w / 2, 0, g.W - w);
        ctx.fillStyle = this.css("--ink"); ctx.beginPath(); ctx.roundRect(bx, g.B + 3, w, 20, 4); ctx.fill(); ctx.fillStyle = this.css("--surface"); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(txt, bx + 7, g.B + 13.5);
      } else if (h.x !== undefined) {
        ctx.strokeStyle = this.css("--ink-3"); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(h.x) + 0.5, g.T); ctx.lineTo(Math.round(h.x) + 0.5, g.B); if (h.y !== undefined && h.cross) { ctx.moveTo(g.L, Math.round(h.y) + 0.5); ctx.lineTo(g.R, Math.round(h.y) + 0.5); } ctx.stroke();
        for (const q of h.rings || []) this.ring(ctx, q.x, q.y, this.color(q.color));
      } else if (h.dot) { ctx.strokeStyle = this.css("--ink"); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(h.dot[0], h.dot[1], (h.mark.r || 4) + 5, 0, 6.2832); ctx.stroke(); }
    }
    ring(ctx, x, y, c, lead) { const k = lead ? 1.3 : 1; if (lead) { ctx.fillStyle = F.alpha(c, 0.2); ctx.beginPath(); ctx.arc(x, y, 12, 0, 6.2832); ctx.fill(); } ctx.fillStyle = this.css("--surface"); ctx.beginPath(); ctx.arc(x, y, 5.5 * k, 0, 6.2832); ctx.fill(); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 3.75 * k, 0, 6.2832); ctx.fill(); }
    /* The value of the portfolio, written on the axis at its height. */
    chip(ctx, txt, y, g) { ctx.font = "600 12px " + FONT; const w = ctx.measureText(txt).width + 10, x = Math.max(0, g.L - 4 - w); ctx.fillStyle = this.css("--surface"); for (const k of g.yticks) if (Math.abs(k.py - y) < 19) ctx.fillRect(0, k.py - 9, g.L - 2, 18); ctx.fillStyle = this.css("--ink"); ctx.beginPath(); ctx.roundRect(x, y - 9.5, w, 19, 5); ctx.fill(); ctx.fillStyle = this.css("--surface"); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(txt, x + 5, y + 0.5); }
    /* The cursor runs after the pointer instead of jumping from day to day. */
    follow() {
      cancelAnimationFrame(this.chase); const h = this.hover;
      if (!h || h.i === undefined || F.reducedMotion || this.glide === null || this.glide === undefined) { this.glide = h && h.i !== undefined ? h.i : null; this.paintOver(); return; }
      const step = () => { const q = this.hover, g = this.geo; if (!q || q.i === undefined || !g) { this.glide = null; return; } const d = q.i - this.glide; if (Math.abs(g.x(q.i) - g.x(this.glide)) < 0.6) this.glide = q.i; else { this.glide += d * 0.42; this.chase = requestAnimationFrame(step); } this.paintOver(); }; step();
    }

    indexOf(date, side) {
      const d = this.spec.dates; let lo = 0, hi = d.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (d[m] < date) lo = m + 1; else hi = m; }
      if (side === undefined) return d[lo] === date ? lo : null;
      if (side > 0) return lo < d.length ? lo : null;
      return d[lo] === date ? lo : lo - 1 >= 0 ? lo - 1 : null;
    }
    setHover(h, quiet) {
      this.hover = h; this.follow();
      if (!h) { this.showTip(null); }
      else if (!quiet) {
        const [px, py] = h.at || [this.geo.x(h.i || 0), this.geo.T + 40];
        this.showTip(h.tip || this.timeTip(h.i), px, py);
      }
      if (this.opts.time && !quiet) for (const q of plots) if (q !== this && q.opts && q.opts.time && q.geo && q.spec && q.spec.dates && !q.zooming()) {
        const i = h && h.i !== undefined ? q.indexOf(this.spec.dates[h.i]) : null; q.hover = i === null ? null : { i }; q.follow();
      }
    }
    timeTip(i) {
      const s = this.spec, rows = this.visible().filter((m) => m.name && m.tip !== false && isNum(m.y && m.y[i])).map((m) => ({ color: m.color, swatch: m.dash ? "dash" : m.type === "line" ? "line" : "box", v: m.y[i], value: (m.tipFormat || s.y.tip || s.y.format)(m.y[i]), name: m.name, strong: m.lead }));
      if (s.tipSort !== false) rows.sort((a, b) => b.v - a.v);
      return { title: F.date(s.dates[i]), rows, note: s.tipNote ? s.tipNote(i) : null };
    }
    /* The layer of a stacked chart under the pointer; undefined on the other charts. */
    bandAt(px, py) {
      const g = this.geo, layers = this.visible().filter((m) => m.type === "area" && m.edge); if (!layers.length) return undefined;
      const k = Math.round((px - g.L) / (g.R - g.L) * (K - 1)); if (k < 0 || k >= K) return null;
      const m = layers.find((q) => { const p = g.marks.get(q.id); return isNum(p.s0[k]) && py <= p.s0[k] && py >= p.s1[k]; }); return m ? m.id : null;
    }
    probeAt(px, py) {
      const g = this.geo, s = this.spec;
      if (!g || px < g.L - 8 || px > g.R + 8 || py > g.B + 24) return null;
      if (s.dates) return { i: clamp(Math.round(g.xInv(px)), 0, s.dates.length - 1), at: [px, py] };
      if (s.probe) return s.probe(g.xInv(clamp(px, g.L, g.R)), g.yInv(clamp(py, g.T, g.B)), g, px, py);
      let best = null, bd = 28;
      for (const m of this.visible()) if (m.type === "dots" && m.tip !== false) g.marks.get(m.id).p.forEach((q, i) => { const d = Math.hypot(q[0] - px, q[1] - py) - (m.small ? 0 : 8); if (d < bd) { bd = d; best = { mark: m, datum: m.data[i], dot: q, at: q }; } });
      if (best) best.tip = s.dotTip(best.datum, best.mark);
      return best;
    }

    // .......................................................... interactions
    /* What can be taken with the pointer at x, y: a vertical line, a horizontal one or a dot. */
    gripAt(x, y) {
      const g = this.geo, s = this.spec, ink = (v) => ({ cursor: "ew-resize", drop: v.onDrop, drag: (px) => v.onDrag(clamp(g.xInv(px), g.x0, g.x1)) });
      const v = (s.vlines || []).find((q) => q.grip && Math.abs(g.x(q.value) - x) < 12); if (v) return ink(v);
      for (const m of this.visible()) if (m.grip) { const p = g.marks.get(m.id).p[0]; if (p && Math.hypot(p[0] - x, p[1] - y) < 20) return { cursor: "grab", drop: m.onDrop, drag: (px, py) => m.onDrag(this.geo.xInv(px), this.geo.yInv(py)) }; }
      const l = (s.hlines || []).find((q) => q.grip && x > g.L && x < g.R && Math.abs(g.y(q.value) - y) < 11); if (l) return { cursor: "ns-resize", drop: l.onDrop, drag: (_, py) => l.onDrag(this.geo.yInv(clamp(py, this.geo.T, this.geo.B))) };
      return null;
    }
    bind() {
      const h = this.host, on = (n, f, o) => h.addEventListener(n, f, o);
      for (const n of ["pointerdown", "keydown"]) on(n, () => this.finishZoom(), true);
      on("pointerdown", (e) => {
        if (!this.geo || e.button || this.card.contains(e.target)) return;
        const [x, y] = this.localXY(e); this.pointers.set(e.pointerId, [x, y]); this.closeCard();
        if (this.pointers.size === 2) { const p = [...this.pointers.values()]; this.pinch = { d: Math.abs(p[0][0] - p[1][0]) || 1, c: (p[0][0] + p[1][0]) / 2 }; this.drag = null; this.sel = null; return; }
        const grip = this.gripAt(x, y);
        if (this.spot) { if (e.pointerType === "touch" && !grip) { this.pointers.delete(e.pointerId); return; } this.onUse(); } // using the chart ends its explanation
        this.drag = { x, y, moved: false, touch: e.pointerType === "touch", pan: e.shiftKey, last: x, lastY: y, grip };
        if (!this.drag.touch || grip) h.setPointerCapture(e.pointerId);
      });
      on("pointermove", (e) => {
        if (!this.geo || this.zooming() || this.card.contains(e.target)) return;
        const [x, y] = this.localXY(e), g = this.geo, s = this.spec, d = this.drag;
        if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [x, y]);
        if (this.pinch && this.pointers.size === 2) {
          const p = [...this.pointers.values()], dist = Math.abs(p[0][0] - p[1][0]) || 1, c = (p[0][0] + p[1][0]) / 2;
          this.gesture(this.pinch.d / dist, (c - g.L) / (g.R - g.L), (this.pinch.c - c) / (g.R - g.L)); this.pinch = { d: dist, c }; return;
        }
        if (d && d.grip) { d.moved = true; this.setHover(null); d.grip.drag(x, y); return; }
        if (d && !d.touch) {
          if (Math.abs(x - d.x) > 5 || Math.abs(y - d.y) > 5) d.moved = true;
          if (d.moved && (d.pan || s.pan2d)) { if (s.pan2d) this.pan2d(d.lastX2 === undefined ? x - d.x : x - d.last, y - d.lastY); else this.gesture(1, 0.5, (d.last - x) / (g.R - g.L)); d.last = x; d.lastY = y; d.lastX2 = 1; this.setHover(null); return; }
          if (d.moved && s.dates && s.measure) { const a = clamp(Math.round(g.xInv(d.x)), 0, g.x1), b = clamp(Math.round(g.xInv(x)), 0, g.x1); this.sel = [a, b]; this.hover = null; this.paintOver(); if (a !== b) this.showTip(s.measure(Math.min(a, b), Math.max(a, b)), x, y); return; }
        }
        if (this.spot) return;
        const grip = this.gripAt(x, y), hit = this.probeAt(x, y);
        h.style.cursor = grip ? grip.cursor : hit && hit.datum && s.onClick ? "pointer" : s.dates && s.measure ? "crosshair" : "";
        if (hit || this.hover) this.setHover(hit);
        const band = this.bandAt(x, y); if (band !== undefined && !this.anim && this.focusId !== band) { this.focusId = band; this.linked = false; this.paint(1); }
      });
      const end = (e) => {
        this.pointers.delete(e.pointerId); if (this.pointers.size < 2 && this.pinch) { this.pinch = null; if (this.spec && this.spec.onGestureEnd) this.spec.onGestureEnd(); }
        const d = this.drag; this.drag = null;
        if (!d || !this.geo) return;
        if (d.grip) { if (d.grip.drop && d.moved) d.grip.drop(); return; }
        if (d.pan && d.moved && this.spec.onGestureEnd) this.spec.onGestureEnd();
        if (this.sel) { if (this.sel[0] !== this.sel[1]) this.openCard(); else { this.sel = null; this.paintOver(); } return; }
        if (!d.moved && e.type === "pointerup" && this.spec.onClick) { const [x, y] = this.localXY(e), hit = this.probeAt(x, y); if (hit && (hit.datum || hit.i !== undefined)) this.spec.onClick(hit); }
      };
      on("pointerup", end); on("pointercancel", end);
      on("pointerleave", (e) => { if (!this.drag && !this.spot && !this.card.contains(e.relatedTarget)) { this.setHover(null); if (this.focusId && !this.anim) { this.focusId = null; this.paint(1); } } });
      on("dblclick", (e) => { if (this.card.contains(e.target)) return; this.closeCard(); if (this.spec && this.spec.onReset) this.spec.onReset(); else if (this.view) { this.view = null; this.update(this.spec); } });
      on("wheel", (e) => {
        if (!this.geo || !this.spec) return;
        const s = this.spec, g = this.geo, zoom = e.ctrlKey || e.metaKey, side = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
        if (!(s.dates && s.onGesture) && !s.pan2d) return;
        if (!zoom && !(side && s.dates)) return;
        e.preventDefault(); const [x, y] = this.localXY(e), at = clamp((x - g.L) / (g.R - g.L), 0, 1);
        if (zoom) { const k = Math.exp(clamp(e.deltaY, -60, 60) * 0.01); if (s.pan2d) this.zoom2d(k, x, y); else this.gesture(k, at, 0); }
        else this.gesture(1, 0.5, (e.deltaX || e.deltaY) / (g.R - g.L));
        clearTimeout(this.wheelEnd); this.wheelEnd = setTimeout(() => { if (s.onGestureEnd) s.onGestureEnd(); }, 160);
      }, { passive: false });
      // the trackpad of a Mac in Safari speaks its own language for a pinch; fingers on a screen are already handled above
      let pinch = 1; on("gesturestart", (e) => { if (this.pointers.size) return; e.preventDefault(); pinch = 1; });
      on("gesturechange", (e) => {
        const s = this.spec, g = this.geo; if (this.pointers.size || !g || !s || !(s.dates && s.onGesture) && !s.pan2d) return;
        e.preventDefault(); const [x, y] = this.localXY(e), k = pinch / e.scale; pinch = e.scale; if (s.pan2d) this.zoom2d(k, x, y); else this.gesture(k, clamp((x - g.L) / (g.R - g.L), 0, 1), 0);
      });
      on("gestureend", (e) => { if (this.pointers.size) return; e.preventDefault(); if (this.spec && this.spec.onGestureEnd) this.spec.onGestureEnd(); });
      on("keydown", (e) => this.key(e));
      on("focus", () => { if (this.host.matches(":focus-visible") && this.spec && this.spec.dates && !this.hover) this.keyHover(this.spec.dates.length - 1); });
      on("blur", () => { if (this.hover) this.setHover(null); });
    }
    gesture(factor, at, shift) { if (this.spec.onGesture) { this.setHover(null); this.spec.onGesture(factor, at, shift); } }
    keyHover(i) { const g = this.geo; this.setHover({ i, at: [g.x(i), g.T + 60] }); const t = this.timeTip(i); this.live.textContent = t.title + ": " + t.rows.map((r) => r.name + " " + r.value).join(", "); }
    key(e) {
      if (e.target !== this.host || !this.geo || !this.spec || !this.spec.dates) return;
      const n = this.spec.dates.length, i = this.hover && this.hover.i !== undefined ? this.hover.i : n - 1, stepBy = e.shiftKey ? 21 : 1;
      if (e.key === "ArrowLeft") this.keyHover(Math.max(0, i - stepBy));
      else if (e.key === "ArrowRight") this.keyHover(Math.min(n - 1, i + stepBy));
      else if (e.key === "Home") this.keyHover(0);
      else if (e.key === "End") this.keyHover(n - 1);
      else if ((e.key === "+" || e.key === "=") && this.spec.onGesture) { this.spec.onGesture(0.8, i / (n - 1), 0); this.spec.onGestureEnd(); }
      else if (e.key === "-" && this.spec.onGesture) { this.spec.onGesture(1.25, i / (n - 1), 0); this.spec.onGestureEnd(); }
      else if (e.key === "0" && this.spec.onReset) this.spec.onReset();
      else if (e.key === "Escape") { this.closeCard(); this.setHover(null); return; }
      else return;
      e.preventDefault();
    }
    openCard() {
      const a = Math.min(...this.sel), b = Math.max(...this.sel), s = this.spec, g = this.geo, info = s.measure(a, b);
      this.tip.hidden = true; this.card.textContent = "";
      this.card.append(el("p", { class: "tip-title", text: info.title }));
      for (const r of info.rows) this.card.append(el("p", { class: "tip-row" }, [r.color ? el("i", { class: "sw line", style: "--c:" + this.color(r.color) }) : el("i", { class: "sw none" }), el("b", { text: r.value }), el("span", { text: r.name })]));
      this.card.append(el("div", { class: "measure-actions" }, [el("button", { type: "button", class: "btn solid", text: T("Zoom to these dates"), onclick: () => { this.closeCard(); s.onSelect(a, b); } }), el("button", { type: "button", class: "btn", text: T("Close"), onclick: () => this.closeCard() })]));
      this.card.hidden = false;
      const w = this.card.offsetWidth, h = this.card.offsetHeight, mid = (g.x(a) + g.x(b)) / 2;
      this.card.style.left = clamp(mid - w / 2, 0, Math.max(0, g.W - w)) + "px"; this.card.style.top = clamp(g.T + 28, 0, Math.max(0, g.H - h)) + "px";
    }
    closeCard() { if (!this.card.hidden || this.sel) { this.card.hidden = true; this.sel = null; this.paintOver(); } }
    /* Pixels of a point named by the guided reading: { i, mark }, { x, y }, { x } or { y }. */
    locate(t) {
      const g = this.geo; if (t.px) return t.px;
      if (t.i !== undefined) { const m = this.spec.marks.find((q) => q.id === t.mark), v = m && m.y ? m.y[t.i] : null; return [clamp(g.x(t.i), g.L, g.R), isNum(v) ? clamp(g.y(v), g.T, g.B) : g.T + 40]; }
      return [t.x === undefined ? (g.L + g.R) / 2 : clamp(g.x(t.x), g.L, g.R), t.y === undefined ? (g.T + g.B) / 2 : clamp(g.y(t.y), g.T, g.B)];
    }
    /* Shows the drag that measures two dates. */
    demoMeasure() {
      const s = this.spec, n = s.dates ? s.dates.length - 1 : 0; if (!n || !s.measure) return;
      const a = Math.round(n * 0.3), b = Math.round(n * 0.62), t0 = now(), step = () => {
        if (!this.spot || !this.spot.demo) { this.sel = null; this.paintOver(); return; }
        const t = F.reducedMotion ? 1 : clamp((now() - t0) / 1100, 0, 1); this.sel = [a, Math.round(lerp(a, b, easeInOut(t)))]; this.paintOver(); if (t < 1) requestAnimationFrame(step);
      }; step();
    }
    // free zoom and pan (scatter)
    box() { const g = this.geo; return this.view || { x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1 }; }
    zoom2d(k, px, py) { const g = this.geo, v = this.box(), x = g.xInv(px), y = g.yInv(py); this.setView({ x0: x - (x - v.x0) * k, x1: x + (v.x1 - x) * k, y0: y - (y - v.y0) * k, y1: y + (v.y1 - y) * k }); }
    pan2d(dx, dy) { const g = this.geo, v = this.box(), ux = dx / (g.R - g.L) * (v.x1 - v.x0), uy = dy / (g.B - g.T) * (v.y1 - v.y0); this.setView({ x0: v.x0 - ux, x1: v.x1 - ux, y0: v.y0 + uy, y1: v.y1 + uy }); }
    setView(v) { this.view = v; this.setHover(null); this.anim = null; this.prev = null; this.build(); this.paint(1); this.paintOver(); if (this.onMove) this.onMove(); if (this.spec.onView) this.spec.onView(true); }
    resetView() { this.view = null; if (this.spec) { this.update(this.spec, "morph"); if (this.spec.onView) this.spec.onView(false); } }
  }

  // ------------------------------------------------------- horizontal rows
  class Rows extends Base {
    constructor(host, opts) {
      super(host, opts); this.at = -1;
      // Bars with a handle: spec.drag = { mark, onDrag(row, value), onDrop(row) }.
      const near = (x, y) => { const d = this.spec && this.spec.drag, g = this.geo; if (!d || !g || this.hidden.has(d.mark)) return -1; const i = Math.floor((y - g.T) / g.rh), m = g.marks.get(d.mark); return i >= 0 && i < this.spec.rows.length && Math.abs(m.values[i] - x) < 13 ? i : -1; };
      host.addEventListener("pointerdown", (e) => { if (!this.geo || e.button) return; const [x, y] = this.localXY(e), i = near(x, y); if (i < 0) return; if (this.spot) this.onUse(); this.held = { i, lo: this.geo.lo, hi: this.geo.hi, moved: false }; this.at = i; this.showTip(null); host.setPointerCapture(e.pointerId); e.preventDefault(); });
      const drop = () => { const h = this.held; if (!h) return; this.held = null; if (h.moved) this.spec.drag.onDrop(h.i); };
      host.addEventListener("pointerup", drop); host.addEventListener("pointercancel", drop);
      const move = (e) => { if (!this.geo || this.spot) return; if (this.held) { const g = this.geo, h = this.held, px = this.localXY(e)[0]; h.moved = true; this.spec.drag.onDrag(h.i, clamp(h.lo + (px - g.L) / (g.R - g.L) * (h.hi - h.lo), 0, 1)); return; } const [x, y] = this.localXY(e), i = Math.floor((y - this.geo.T) / this.geo.rh), ok = i >= 0 && i < this.spec.rows.length; this.at = ok ? i : -1; host.style.cursor = near(x, y) >= 0 ? "ew-resize" : ok && this.spec.onClick ? "pointer" : ""; this.paintOver(); this.showTip(ok && this.spec.tip ? this.spec.tip(i) : null, x, y); };
      host.addEventListener("pointermove", move);
      host.addEventListener("pointerleave", () => { if (this.held || this.spot) return; this.at = -1; this.paintOver(); this.showTip(null); });
      host.addEventListener("click", () => { if (this.at >= 0 && this.spec.onClick) this.spec.onClick(this.at); });
      host.addEventListener("keydown", (e) => {
        if (!this.geo || e.target !== host) return; const n = this.spec.rows.length;
        if (e.key === "ArrowDown") this.at = Math.min(n - 1, this.at + 1); else if (e.key === "ArrowUp") this.at = Math.max(0, this.at - 1); else if (e.key === "Enter" && this.at >= 0 && this.spec.onClick) this.spec.onClick(this.at);
        else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && this.at >= 0 && this.spec.drag) { const d = this.spec.drag, m = this.spec.marks.find((q) => q.id === d.mark); d.onDrag(this.at, clamp(m.values[this.at] + (e.key === "ArrowRight" ? 0.01 : -0.01), 0, 1)); d.onDrop(this.at); }
        else return;
        e.preventDefault(); this.paintOver();
        if (this.spec.tip && this.at >= 0) { const t = this.spec.tip(this.at); this.showTip(t, this.geo.R / 2, this.geo.T + this.geo.rh * (this.at + 0.5)); this.live.textContent = t.title + ": " + t.rows.map((r) => r.name + " " + r.value).join(", "); }
      });
      host.addEventListener("blur", () => { this.at = -1; this.paintOver(); this.showTip(null); });
    }
    update(spec, how) { this.host.style.height = spec.rows.length * (spec.rowHeight || 34) + 34 + "px"; super.update(spec, how); }
    build() {
      const s = this.spec, W = this.host.clientWidth, H = this.host.clientHeight, ctx = this.base.getContext("2d"), g = { W, H, T: 4, marks: new Map() };
      ctx.font = "13px " + FONT;
      g.stack = W < 520 && s.rows.some((r) => ctx.measureText(r.label).width > 110);
      g.L = g.stack ? 4 : Math.min(W * 0.42, Math.max(...s.rows.map((r) => ctx.measureText(r.label).width)) + 28); g.R = W - (s.value ? 76 : 16); g.B = H - 28; g.rh = (g.B - g.T) / s.rows.length;
      let lo = Infinity, hi = -Infinity; const see = (v) => { if (isNum(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
      const marks = s.marks.filter((m) => !this.hidden.has(m.id));
      for (const m of marks) for (const k of ["values", "lo", "hi"]) (m[k] || []).forEach(see);
      if (s.x.zero !== false) { see(0); }
      if (!(hi > lo)) { hi = lo + 1; }
      const pad = (hi - lo) * 0.06; if (lo < 0 || s.x.zero === false) lo -= pad; if (hi > 0 || s.x.zero === false) hi += pad;
      if (s.x.max !== undefined) hi = Math.min(hi, s.x.max);
      if (this.held) { lo = this.held.lo; hi = this.held.hi; } // the scale stands still under the pointer
      g.x = (v) => g.L + (v - lo) / (hi - lo) * (g.R - g.L); g.lo = lo; g.hi = hi; g.zero = g.x(clamp(0, lo, hi));
      const tk = niceTicks(lo, hi, Math.max(2, Math.floor((g.R - g.L) / 110))), st = tk.length > 1 ? tk[1] - tk[0] : 1;
      g.ticks = tk.map((v) => ({ v, label: s.x.format(v, st) }));
      for (const m of marks) { const o = {}; for (const k of ["values", "lo", "hi"]) if (m[k]) o[k] = m[k].map((v) => (isNum(v) ? g.x(v) : null)); g.marks.set(m.id, o); }
      this.geo = g;
    }
    paint(t) {
      if (!this.geo) return;
      const ctx = this.sizeCanvas(this.base), g = this.geo, s = this.spec, a = this.anim, p = a && a.kind === "morph" && this.prev && this.prev.rows === s.rows.length ? this.prev : null, e = easeOut(t);
      g.rows = s.rows.length; const ink = this.css("--ink"), ink2 = this.css("--ink-2"), grid = this.css("--grid"), axis = this.css("--axis"), surf = this.css("--surface");
      ctx.font = "12px " + FONT; ctx.textBaseline = "top"; ctx.textAlign = "center";
      ctx.lineWidth = 1; for (const k of g.ticks) { const x = Math.round(g.x(k.v)) + 0.5; ctx.strokeStyle = k.v === 0 ? axis : grid; ctx.beginPath(); ctx.moveTo(x, g.T); ctx.lineTo(x, g.B); ctx.stroke(); ctx.fillStyle = ink2; ctx.fillText(k.label, x, g.B + 8); }
      const marks = s.marks.filter((m) => !this.hidden.has(m.id)), bars = marks.filter((m) => m.type === "bar");
      s.rows.forEach((r, i) => {
        const enter = a && a.kind === "reveal", stag = enter ? easeBack(clamp(t * 1.9 - i / s.rows.length * 0.9, 0, 1)) : 1, shown = enter ? clamp(t * 2.6 - i / s.rows.length * 0.9 - 0.6, 0, 1) : 1;
        const mid = g.T + g.rh * (i + (g.stack ? 0.66 : 0.5));
        ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.font = (r.strong ? "600 " : "") + "13px " + FONT; ctx.fillStyle = r.muted ? ink2 : ink;
        ctx.fillText(r.label, 8, g.stack ? g.T + g.rh * (i + 0.24) : mid);
        const X = (m, k) => { const v = g.marks.get(m.id)[k][i]; if (v === null) return null; const o = p && p.marks.get(m.id), w = o && o[k] ? o[k][i] : null; return isNum(w) ? lerp(w, v, e) : lerp(g.zero, v, stag); };
        const bh = Math.min(18, (g.stack ? g.rh * 0.5 : g.rh * 0.72) / Math.max(1, bars.length) - 2);
        let end = null;
        for (const m of marks) {
          ctx.globalAlpha = this.markAlpha(m) * (m.alpha || 1); const c = this.color(m.colors ? m.colors(i) : m.color);
          if (m.type === "bar") {
            const x = X(m, "values"); if (x === null) continue; const q = bars.indexOf(m), y = mid - (bars.length * (bh + 2) - 2) / 2 + q * (bh + 2), pos = x >= g.zero;
            const bg = ctx.createLinearGradient(g.zero, 0, x === g.zero ? x + 1 : x, 0); bg.addColorStop(0, F.alpha(c, 0.55)); bg.addColorStop(1, c); ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(Math.min(x, g.zero), y, Math.max(1.5, Math.abs(x - g.zero)), bh, pos ? [0, 4, 4, 0] : [4, 0, 0, 4]); ctx.fill(); if (q === 0) end = x;
            if (s.drag && s.drag.mark === m.id) { ctx.globalAlpha = this.markAlpha(m); ctx.fillStyle = surf; ctx.beginPath(); ctx.roundRect(x - 5, y - 3, 10, bh + 6, 5); ctx.fill(); ctx.fillStyle = ink; ctx.beginPath(); ctx.roundRect(x - 3, y - 1, 6, bh + 2, 3); ctx.fill(); }
          } else if (m.type === "interval") {
            const xa = X(m, "lo"), xb = X(m, "hi"); if (xa === null) continue; ctx.fillStyle = F.alpha(c, 0.42); ctx.beginPath(); ctx.roundRect(xa, mid - 5, Math.max(2, xb - xa), 10, 5); ctx.fill();
          } else if (m.type === "link") {
            const xa = X(m, "lo"), xb = X(m, "hi"); if (xa === null) continue; ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xa, mid); ctx.lineTo(xb, mid); ctx.stroke();
          } else if (m.type === "point") {
            const x = X(m, "values"); if (x === null) continue; ctx.fillStyle = surf; ctx.beginPath(); ctx.arc(x, mid, 7.5, 0, 6.2832); ctx.fill(); ctx.beginPath(); ctx.arc(x, mid, 5.5, 0, 6.2832); if (m.hollow) { ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke(); } else { ctx.fillStyle = c; ctx.fill(); }
          }
        }
        ctx.globalAlpha = 1;
        if (s.value) { const txt = s.value(i); ctx.globalAlpha = shown; ctx.font = "600 13px " + FONT; ctx.fillStyle = txt === T("n/a") ? ink2 : ink; ctx.textAlign = "right"; ctx.fillText(txt, g.W - 8, mid); ctx.globalAlpha = 1; }
        else if (end === null && bars.length) { ctx.font = "12px " + FONT; ctx.fillStyle = ink2; ctx.fillText(T("no prices"), g.zero + 6, mid); }
      });
      for (const v of s.vlines || []) { const x = g.x(v.value); ctx.strokeStyle = ink2; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(x, g.T); ctx.lineTo(x, g.B); ctx.stroke(); ctx.setLineDash([]); }
    }
    locate(t) { const g = this.geo, m = t.mark && g.marks.get(t.mark), v = m && (m.values || m.hi)[t.row]; return [isNum(v) ? v : (g.L + g.R) / 2, g.T + g.rh * (t.row + (g.stack ? 0.66 : 0.5))]; }
    focus(id) { const i = id && this.spec ? this.spec.rows.findIndex((r) => "a:" + r.key === id) : -1; if (this.geo && this.at !== i) { this.at = i; this.paintOver(); } }
    paintOver() {
      const ctx = this.sizeCanvas(this.over), g = this.geo; if (!g || !this.spec) return;
      if (this.spot) { if (this.spot.row !== undefined) { ctx.fillStyle = F.alpha(this.css("--accent"), 0.16); ctx.beginPath(); ctx.roundRect(0, g.T + g.rh * this.spot.row, g.W, g.rh, 4); ctx.fill(); } return; }
      const row = (i, a) => { ctx.fillStyle = F.alpha(this.css("--accent"), a); ctx.beginPath(); ctx.roundRect(0, g.T + g.rh * i, g.W, g.rh, 4); ctx.fill(); };
      if (this.spec.selected >= 0) row(this.spec.selected, 0.13);
      if (this.at >= 0 && this.at !== this.spec.selected) row(this.at, 0.07);
    }
  }

  // --------------------------------------------------------------- timeline
  /* The whole common history of the portfolio with a window on top. Dragging the
     window, or one of its edges, changes the period of every number on the page. */
  class Timeline {
    constructor(host, cb) {
      this.host = host; this.cb = cb; host.classList.add("timeline"); host.textContent = "";
      this.canvas = el("canvas", { "aria-hidden": "true" });
      this.win = el("div", { class: "tl-window" });
      this.h0 = el("button", { type: "button", class: "tl-handle", role: "slider", "aria-label": T("First day of the period") });
      this.h1 = el("button", { type: "button", class: "tl-handle", role: "slider", "aria-label": T("Last day of the period") });
      this.events = el("div", { class: "tl-events" });
      host.append(this.canvas, this.win, this.events, this.h0, this.h1);
      new ResizeObserver(() => { if (this.data) this.layout(); }).observe(host);
      this.drag(this.win, "move"); this.drag(this.h0, "start"); this.drag(this.h1, "end");
      this.canvas.addEventListener("pointerdown", (e) => { // a click outside the window centers it there
        const i = this.index(e.clientX), len = this.range[1] - this.range[0]; let a = Math.round(i - len / 2); a = clamp(a, 0, this.n - 1 - len); this.set([a, a + len], true); this.cb.onChange(this.range);
      });
      for (const [h, which] of [[this.h0, 0], [this.h1, 1]]) h.addEventListener("keydown", (e) => {
        const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -63, PageUp: 63, Home: -1e9, End: 1e9 }[e.key]; if (!step) return;
        e.preventDefault(); const r = this.range.slice(); r[which] += step; this.set(this.fix(r, which), true); this.cb.onChange(this.range);
      });
      plots.add(this);
    }
    get n() { return this.data.dates.length; }
    index(clientX) { const r = this.host.getBoundingClientRect(); return clamp((clientX - r.left) / r.width, 0, 1) * (this.n - 1); }
    fix(r, which) { const min = Math.min(20, this.n - 1); let [a, b] = r; if (which === 0) a = clamp(a, 0, b - min); else if (which === 1) b = clamp(b, a + min, this.n - 1); return [Math.round(a), Math.round(b)]; }
    drag(node, kind) {
      node.addEventListener("pointerdown", (e) => {
        if (e.button) return; e.preventDefault(); node.setPointerCapture(e.pointerId); node.focus && node.focus({ preventScroll: true });
        const i0 = this.index(e.clientX), r0 = this.range.slice(); this.host.classList.add("dragging"); let moved = false;
        const move = (ev) => {
          const d = this.index(ev.clientX) - i0; let r = r0.slice(); moved = moved || Math.abs(d) > 0;
          if (kind === "start") r = this.fix([r0[0] + d, r0[1]], 0); else if (kind === "end") r = this.fix([r0[0], r0[1] + d], 1);
          else { const len = r0[1] - r0[0], a = Math.round(clamp(r0[0] + d, 0, this.n - 1 - len)); r = [a, a + len]; }
          if (r[0] !== this.range[0] || r[1] !== this.range[1]) { this.set(r); this.cb.onInput(this.range); }
        };
        const up = () => { node.removeEventListener("pointermove", move); node.removeEventListener("pointerup", up); node.removeEventListener("pointercancel", up); this.host.classList.remove("dragging"); if (moved) this.cb.onChange(this.range); };
        node.addEventListener("pointermove", move); node.addEventListener("pointerup", up); node.addEventListener("pointercancel", up);
      });
    }
    setData(data) { // {dates, values, events: [{name, start, end}]}
      const old = this.pts; this.data = data; this.shown = null; cancelAnimationFrame(this.trip); this.layout(true);
      if (old && !F.reducedMotion) { const t0 = now(), step = () => { const t = clamp((now() - t0) / MORPH, 0, 1); this.paint(old, easeOut(t)); if (t < 1) this.raf = requestAnimationFrame(step); }; cancelAnimationFrame(this.raf); step(); }
      else this.paint();
    }
    layout(quiet) {
      const W = this.host.clientWidth, H = this.host.clientHeight, v = this.data.values; if (!W) return;
      const M = 160; this.top = 22; this.bottom = H - 20; const smp = []; let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < M; k++) { const y = Math.log(v[Math.round(k / (M - 1) * (this.n - 1))]); smp.push(y); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      this.pts = smp.map((y) => this.bottom - 3 - (y - lo) / (hi - lo || 1) * (this.bottom - this.top - 8));
      // events: bars on one line, a name where there is room
      this.events.textContent = ""; let edge = -1;
      const at = (d) => { let a = 0, b = this.n; while (a < b) { const m = (a + b) >> 1; if (this.data.dates[m] < d) a = m + 1; else b = m; } return a / (this.n - 1) * W; };
      const list = this.data.events.filter((ev) => ev.start >= this.data.dates[0] && ev.end <= this.data.dates[this.n - 1]);
      list.forEach((ev, i) => {
        const x = at(ev.start), w = Math.max(5, at(ev.end) - x), next = i + 1 < list.length ? at(list[i + 1].start) : W, label = ev.short || ev.name;
        const b = el("button", { type: "button", class: "tl-event", title: T("{name}: show this period", { name: ev.name }), "aria-label": T("{name}: show this period", { name: ev.name }), style: `left:${x}px;width:${w}px`, onclick: () => this.cb.onEvent(ev) });
        this.events.append(b);
        const room = next - x - 4, need = label.length * 6.1 + 4;
        if (need < room && x > edge) { this.events.append(el("span", { class: "tl-label", style: `left:${x}px`, text: label })); edge = x + need; }
      });
      if (!quiet) this.paint(); if (this.range) this.place();
    }
    /* glide: the window travels to its new dates together with the charts. */
    set(range, glide) {
      const from = this.shown || range; this.range = range; cancelAnimationFrame(this.trip);
      if (!glide || F.reducedMotion || (from[0] === range[0] && from[1] === range[1])) { this.shown = range; this.place(); this.paint(); return; }
      const t0 = now(), step = () => { const t = clamp((now() - t0) / ZOOM, 0, 1), e = zoomStep(Math.max(1, from[1] - from[0]), range[1] - range[0], easeInOut(t)); this.shown = t < 1 ? [lerp(from[0], range[0], e), lerp(from[1], range[1], e)] : range; this.place(); this.paint(); if (t < 1) this.trip = requestAnimationFrame(step); }; step();
    }
    place() {
      const W = this.host.clientWidth, x = (i) => i / (this.n - 1) * W, [a, b] = this.shown || this.range, d = this.data.dates;
      this.win.style.left = x(a) + "px"; this.win.style.width = Math.max(2, x(b) - x(a)) + "px"; this.h0.style.left = x(a) + "px"; this.h1.style.left = x(b) + "px";
      for (const [h, i] of [[this.h0, this.range[0]], [this.h1, this.range[1]]]) { h.setAttribute("aria-valuemin", 0); h.setAttribute("aria-valuemax", this.n - 1); h.setAttribute("aria-valuenow", i); h.setAttribute("aria-valuetext", F.date(d[i])); }
    }
    refresh() { if (this.data) this.paint(); }
    paint(old, t = 1) {
      if (!this.data || !this.pts || !this.range) return;
      const W = this.host.clientWidth, H = this.host.clientHeight, dpr = Math.min(3, devicePixelRatio || 1), c = this.canvas; if (!W) return;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      const ctx = c.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const css = (n) => F.cssVar(this.host, n), M = this.pts.length, y = (k) => (old ? lerp(old[k], this.pts[k], t) : this.pts[k]);
      const path = (close) => { ctx.beginPath(); for (let k = 0; k < M; k++) ctx[k ? "lineTo" : "moveTo"](k / (M - 1) * W, y(k)); if (close) { ctx.lineTo(W, this.bottom); ctx.lineTo(0, this.bottom); ctx.closePath(); } };
      const draw = (col, fa, la) => { path(true); ctx.fillStyle = F.alpha(col, fa); ctx.fill(); path(); ctx.strokeStyle = F.alpha(col, la); ctx.lineWidth = 1.5; ctx.lineJoin = "round"; ctx.stroke(); };
      draw(css("--ink-3"), 0.12, 0.6);
      const [a, b] = this.shown || this.range, xa = a / (this.n - 1) * W, xb = b / (this.n - 1) * W;
      ctx.save(); ctx.beginPath(); ctx.rect(xa, 0, xb - xa, H); ctx.clip(); draw(css("--ink"), 0.16, 1); ctx.restore();
      ctx.font = "11px " + FONT; ctx.fillStyle = css("--ink-2"); ctx.textBaseline = "bottom"; ctx.textAlign = "left"; let last = -99;
      for (const k of dateTicks(this.data.dates, W * 1.25)) { const x = k.i / (this.n - 1) * W, w = ctx.measureText(k.label).width; if (x < last + 10 || x + w > W) continue; ctx.fillText(k.label, x, H - 2); last = x + w; }
    }
    clear() { this.data = null; }
  }

  /* Tiny line for the asset list: today's prices against yesterday's close. */
  function spark(canvas, values, color, baseline) {
    const dpr = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !values || values.length < 2) return;
    canvas.width = w * dpr; canvas.height = h * dpr; const ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr);
    const all = baseline ? values.concat(baseline) : values, lo = Math.min(...all), hi = Math.max(...all), y = (v) => 2 + (h - 4) * (1 - (v - lo) / (hi - lo || 1));
    if (baseline) { ctx.strokeStyle = F.cssVar(canvas, "--axis"); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y(baseline)); ctx.lineTo(w, y(baseline)); ctx.stroke(); }
    ctx.beginPath(); values.forEach((v, i) => ctx[i ? "lineTo" : "moveTo"](1 + i * (w - 2) / (values.length - 1), y(v))); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.lineJoin = "round"; ctx.stroke();
  }

  window.PAKit = { Plot, Rows, Timeline, spark, niceTicks, dateTicks, refreshAll() { for (const p of plots) p.refresh(); },
    focus(id) { for (const p of plots) if (p.focus && p.host.clientWidth) p.focus(id); } };
})();

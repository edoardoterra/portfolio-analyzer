/*
 * Guided reading: explains a chart on the chart itself, one step at a time.
 *
 * Each chart has a function that returns its steps, written with the numbers on screen:
 *   { text, nodes }          the sentence, with {placeholders}
 *   at: { i, mark } ...      what the ring points at (see locate() in kit.js)
 *   ids: ["portfolio"]       the marks that stay lit while the others fade
 *   demo: true               shows the drag that measures two dates
 * Using the chart, Esc or the close button end the explanation.
 */
(function () {
  "use strict";
  const F = window.PAF, I = window.PAI18n, { el, pct, num, signed, date } = F, T = I.T;
  let A = null, open = null;
  const b = (text) => el("b", { text });
  const mark = (c, id) => c.spec.marks.find((m) => m.id === id);
  const best = (arr, f) => arr.reduce((k, v, i) => (k < 0 || f(v) > f(arr[k]) ? i : k), -1);
  const lastOf = (m) => { let i = m.y.length - 1; while (i > 0 && (m.y[i] === null || Number.isNaN(m.y[i]))) i--; return i; };

  // --------------------------------------------------------------- the steps
  const STEPS = {
    "chart-growth"(c, res) {
      const s = c.spec, p = mark(c, "portfolio"), n = p.y.length - 1, d = s.dates, bench = mark(c, "bench"), view = A.state.view, cash = A.cash;
      const measure = { text: T("Drag across the chart to measure any two dates; hover to read a day."), at: { x: n * 0.62 }, demo: true };
      if (view === "drawdown") {
        const k = best(p.y, (v) => -v);
        return [{ text: T("Zero means the portfolio is at a new high. Below zero is what it still has to win back."), at: { x: n * 0.5, y: 0 }, ids: ["portfolio"] },
          { text: "The deepest point: {fall} below the last high, on {date}.", nodes: { fall: b(pct(-p.y[k], 1)), date: date(d[k]) }, at: { i: k, mark: "portfolio" }, ids: ["portfolio"] },
          bench && { text: "The dashed line is {bench}. When it is deeper than yours, your mix fell less than the market you compare it with.", nodes: { bench: bench.name }, at: { i: best(bench.y, (v) => -v), mark: "bench" }, ids: ["portfolio", "bench"] }, measure];
      }
      if (view === "relative") return [{ text: "Above the dashed line the portfolio is ahead of {bench}, below it is behind.", nodes: { bench: res.benchmarkName }, at: { x: n * 0.5, y: 0 }, ids: ["portfolio"] },
        { text: "When the line climbs you are doing better than {bench}, when it drops you are doing worse. A flat line means the same result.", nodes: { bench: res.benchmarkName }, at: { i: n, mark: "portfolio" }, ids: ["portfolio"] }, measure];
      const dd = res.report.drawdown, k = d.indexOf(dd.trough), assets = s.marks.filter((m) => m.id.startsWith("a:")), hi = best(assets, (m) => m.y[n]), lo = best(assets, (m) => -m.y[n]);
      const paid = mark(c, "paid"), level = res.level;
      return [paid ? { text: "The thick line is your portfolio, monthly deposits included. On {end} it is worth {value}.", nodes: { value: b(cash(p.y[n])), end: date(d[n]) }, at: { i: n, mark: "portfolio" }, ids: ["portfolio"] }
        : { text: "The thick line is your portfolio: {amount} on {start} became {value} on {end}.", nodes: { amount: b(cash(p.y[0])), start: date(d[0]), value: b(cash(p.y[n])), end: date(d[n]) }, at: { i: n, mark: "portfolio" }, ids: ["portfolio"] },
        paid && { text: "The line that climbs steadily is the money you paid in, {paid} in all. The distance between the two lines is what the market added or took away.", nodes: { paid: b(cash(paid.y[n])) }, at: { i: Math.round(n * 0.8), mark: "paid" }, ids: ["paid", "portfolio"] },
        level && { text: "Every amount is in today's money: {a} on {start} bought as much as {b} buys now.", nodes: { a: b(cash(A.state.amount)), b: b(cash(A.state.amount / level[0])), start: date(d[0]) }, at: { i: 0, mark: "portfolio" }, ids: ["portfolio"] },
        dd.max_drawdown < -0.02 && k > 0 && { text: "The shaded part is the worst fall: from {peak} to {trough} the portfolio went from {a} to {b}.", nodes: { peak: date(dd.peak), trough: date(dd.trough), a: b(cash(p.y[Math.max(0, d.indexOf(dd.peak))])), b: b(cash(p.y[k])) }, at: { i: k, mark: "portfolio" }, ids: ["portfolio"] },
        assets.length > 1 && { text: "The thin lines are the single assets, as if all the money had gone into one of them. {best} did best, {worst} worst.", nodes: { best: b(assets[hi].name), worst: b(assets[lo].name) }, at: { i: n, mark: assets[hi].id }, ids: [assets[hi].id, assets[lo].id] },
        bench && { text: "The dashed line is {bench}, to compare: there the same money became {value}.", nodes: { bench: bench.name, value: b(cash(bench.y[n])) }, at: { i: n, mark: "bench" }, ids: ["bench", "portfolio"] }, measure];
    },
    "chart-risk"(c, res) {
      const a = res.report.assets, r = res.report.risk.percent, w = res.report.weights, k = best(a, (s) => r[s] - w[s]), q = best(a, (s) => w[s] - r[s]);
      return [{ text: T("Each asset has two bars: the pale one is how much of the money it holds, the full one how much of the risk it causes."), at: { row: 0, mark: "risk" }, row: 0 },
        a.length > 1 && { text: "{asset} holds {w} of the money and causes {r} of the risk: more than its share.", nodes: { asset: b(a[k]), w: b(pct(w[a[k]], 0)), r: b(pct(r[a[k]], 0)) }, at: { row: k, mark: "risk" }, row: k },
        a.length > 1 && q !== k && { text: "{asset} works the other way: {w} of the money, {r} of the risk. It calms the portfolio.", nodes: { asset: b(a[q]), w: b(pct(w[a[q]], 0)), r: b(pct(r[a[q]], 0)) }, at: { row: q, mark: "w" }, row: q },
        a.length > 1 && { text: T("Take the handle of a pale bar and drag it: the weight changes, and you see the risk move with it."), at: { row: 0, mark: "w" }, row: 0 }];
    },
    "chart-dist"(c) {
      const s = c.spec, h = mark(c, "days"), k = best(h.values, (v) => v), mid = (i) => (h.edges[i] + h.edges[i + 1]) / 2, cut = s.vlines[0].value;
      return [{ text: "Each bar counts the days that ended with that return. The tallest one says that the usual day is close to zero: {n} days between {a} and {b}.", nodes: { n: b(F.count(h.values[k])), a: pct(h.edges[k], 1), b: pct(h.edges[k + 1], 1) }, at: { x: mid(k), y: h.values[k] }, ids: ["days"] },
        { text: "On the left of this line, in red, are the bad days: a loss of more than {cut}. Drag the line to ask about another loss.", nodes: { cut: b(pct(Math.abs(cut), 1)) }, at: { x: cut }, ids: ["days"] },
        { text: T("The dashed curve is what a textbook “normal” market would do. Where the bars stand above it at the far ends, extreme days came more often than the textbook says."), at: { x: cut, y: Math.max(...mark(c, "normal").y) * 0.35 }, ids: ["normal"] }];
    },
    "chart-var"(c) {
      const line = mark(c, "var"), hits = mark(c, "hit").data, n = line.y.length, k = best(line.y, (v) => -v), worst = hits.length ? hits[best(hits, (h) => -h.y)] : null, share = 1 - A.state.level;
      return [{ text: T("Each grey column is the return of one day."), at: { x: n * 0.5, y: 0 }, ids: ["ret"] },
        { text: "The line is the loss that the model, the evening before, expected not to exceed. It goes down when the market gets nervous: the lowest point was {v}, on {date}.", nodes: { v: b(pct(line.y[k], 1)), date: date(c.spec.dates[k]) }, at: { i: k, mark: "var" }, ids: ["var"] },
        worst && { text: "The dots are the days that went beyond it: {n} out of {total}, {p}. A good model stays close to {q}.", nodes: { n: b(hits.length), total: F.count(n), p: b(pct(hits.length / n, 1)), q: b(pct(share, 0)) }, at: { x: worst.x, y: worst.y }, ids: ["hit", "var"] }];
    },
    "chart-rolling"(c) {
      const m = mark(c, "p"), d = c.spec.dates, ok = m.y.map((v) => (v === null || Number.isNaN(v) ? -Infinity : v)), k = best(ok, (v) => v), e = lastOf(m), tip = c.spec.y.tip, w = F.span(A.state.window * 365.25 / 252);
      return [{ text: "Every point looks back at the {w} before it. So the line says how things were going at that moment, not over the whole period.", nodes: { w }, at: { i: e, mark: "p" }, ids: ["p"] },
        { text: "The highest value was {v}, on {date}. Look at what the main chart did on the same day: the charts share the cursor.", nodes: { v: b(tip(m.y[k])), date: date(d[k]) }, at: { i: k, mark: "p" }, ids: ["p"] },
        mark(c, "b") && { text: "The dashed line is {bench} measured in the same way.", nodes: { bench: mark(c, "b").name }, at: { i: lastOf(mark(c, "b")), mark: "b" }, ids: ["b", "p"] }];
    },
    "chart-frontier"(c) {
      const me = mark(c, "me").data[0], ms = mark(c, "max_sharpe").data[0], line = mark(c, "line"), g = c.geo, on = mark(c, "dial").data[0], all = ["cloud", "me", "line"];
      return [{ text: T("Every small dot is a mix of your assets with random weights. Further right means more risk, higher up means more return: the best place is up and to the left."), at: { x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 }, ids: ["cloud"] },
        { text: "This is your mix: {r} a year with a volatility of {v}.", nodes: { r: b(pct(me.y, 1)), v: b(pct(me.x, 1)) }, at: { x: me.x, y: me.y }, ids: ["me"] },
        { text: T("The curve is the edge of what these assets could do: for each level of risk, the mix that returned the most. The closer you are to it, the better your mix used its risk."), at: { x: line.x[Math.floor(line.x.length / 2)], y: line.y[Math.floor(line.y.length / 2)] }, ids: ["line", "me"] },
        { text: "The star returned the most for each unit of risk: {sr} against your {me}. It is chosen knowing the past, so do not expect the same in the future.", nodes: { sr: b(num(ms.sharpe)), me: b(num(me.sharpe)) }, at: { x: ms.x, y: ms.y }, ids: ["max_sharpe", "me", "line"] },
        { text: T("Drag the blue ring along the curve to see the mix at each level of risk. A click on any point loads its weights."), at: { x: on.x, y: on.y }, ids: all.concat("dial") }];
    },
    "chart-map"(c) {
      const s = c.spec, g = c.geo; return [{ text: T("From left to right the efficient mix takes more risk. The height of each colour is how much of that asset it holds."), at: { x: g.x0, y: 0.5 } },
        { text: T("Where a colour ends, that asset is no longer useful at that level of risk. Drag the line to move along the curve above."), at: { x: s.vlines[0].value } }];
    },
    "chart-bl"(c) {
      const s = c.spec, bf = mark(c, "before").values, af = mark(c, "after").values, k = best(bf, (v) => v), q = best(bf.map((v, i) => Math.abs(af[i] - v)), (v) => v);
      const moved = Math.abs(af[q] - bf[q]) > 5e-4;
      return [{ text: moved ? "The hollow circle is the return each asset must promise to deserve its weight. {asset} has to earn {v} a year." : "The dot is the return each asset must promise to deserve its weight. {asset} has to earn {v} a year.", nodes: { asset: b(s.rows[k].label), v: b(pct(bf[k], 1)) }, at: { row: k, mark: "before" }, row: k },
        moved ? { text: "The full dot is the return after your views. They move {asset} the most, from {a} to {b}.", nodes: { asset: b(s.rows[q].label), a: b(pct(bf[q], 1)), b: b(pct(af[q], 1)) }, at: { row: q, mark: "after" }, row: q } : { text: T("Add a view above and the dot will move: the distance is how much your opinion changes the expected return."), at: { row: k, mark: "after" }, row: k }];
    },
    "chart-bt"(c) {
      const ms = c.spec.marks, n = ms[0].y.length - 1, k = best(ms, (m) => m.y[n]), you = mark(c, "your_weights");
      return [{ text: T("Here every rule decides month by month with what was known at that time, as a real investor would. Nobody sees the future."), at: { i: 0, mark: "your_weights" } },
        { text: "The thick line is your mix. It ends at {v}.", nodes: { v: b(A.cash(you.y[n])) }, at: { i: n, mark: "your_weights" }, ids: ["your_weights"] },
        { text: "{rule} ends first, at {v}. One finish in front is not yet proof of skill: the next chart says whether the gap could be luck.", nodes: { rule: b(ms[k].name), v: b(A.cash(ms[k].y[n])) }, at: { i: n, mark: ms[k].id }, ids: [ms[k].id, "your_weights"] }];
    },
    "chart-ci"(c) {
      const sr = mark(c, "sr").values, ci = mark(c, "ci"), k = best(sr, (v) => v);
      return [{ text: "The dot is the Sharpe ratio measured for that rule: return for each unit of risk. The highest is {v}, for {rule}.", nodes: { rule: b(c.spec.rows[k].label), v: b(num(sr[k])) }, at: { row: k, mark: "sr" }, row: k },
        { text: "The band says where the true value may be, given how short the history is: here from {lo} to {hi}. When the bands overlap this much, the order of the rules may just be luck.", nodes: { lo: b(num(ci.lo[k], 1)), hi: b(num(ci.hi[k], 1)) }, at: { row: k, mark: "ci" }, row: k }];
    },
    "chart-bt-weights"(c) {
      return [{ text: T("The height of each colour is the weight the rule gave to that asset at each date. Together they always make 100%."), at: { x: (c.spec.dates.length - 1) * 0.3, y: 0.5 } },
        { text: T("Sudden steps mean that the rule changed its mind and traded a lot: that is where costs come from. Compare it with Risk parity, which moves slowly."), at: { x: (c.spec.dates.length - 1) * 0.7, y: 0.5 } }];
    },
    "chart-stress"(c, res) {
      const p = mark(c, "p").values, k = c.spec.worst, q = c.spec.selected;
      return [{ text: "Each row is a crisis of the past: what your mix would have lost by holding it from the first day to the last. The worst was {name}, {v}.", nodes: { name: b(c.spec.rows[k].label), v: b(signed(p[k])) }, at: { row: k, mark: "p" }, row: k },
        mark(c, "b") && mark(c, "b").values[k] !== null && { text: "The grey bar is {bench} in the same days: {v}.", nodes: { bench: res.benchmarkName, v: b(signed(mark(c, "b").values[k])) }, at: { row: k, mark: "b" }, row: k },
        { text: T("Click a row to follow that crisis day by day in the chart below."), at: { row: q, mark: "p" }, row: q }];
    },
    "chart-path"(c) {
      const p = mark(c, "p"), d = c.spec.dates, k = best(p.y, (v) => -v), assets = c.spec.marks.filter((m) => m.id.startsWith("a:") && m.y[k] !== null), hi = best(assets, (m) => m.y[k]);
      return [{ text: "Everything starts from zero on {date}, just before the fall.", nodes: { date: date(d[0]) }, at: { i: 0, mark: "p" } },
        { text: "The worst day for your mix was {date}: {v} from the start.", nodes: { date: date(d[k]), v: b(signed(p.y[k])) }, at: { i: k, mark: "p" }, ids: ["p"] },
        assets.length > 1 && { text: "On that day {asset} was at {v}. An asset that holds while the others fall is what softens a crisis.", nodes: { asset: b(assets[hi].name), v: b(signed(assets[hi].y[k])) }, at: { i: k, mark: assets[hi].id }, ids: [assets[hi].id, "p"] }];
    },
    "chart-factors"(c) {
      const v = mark(c, "beta").values, ci = mark(c, "ci"), k = best(v, Math.abs), z = v.findIndex((_, i) => ci.lo[i] < 0 && ci.hi[i] > 0);
      return [{ text: T("Each row is a force that moves many shares at once. A dot on the right of zero: the portfolio moves with it. On the left: it moves against it."), at: { row: 0, mark: "beta" }, row: 0 },
        { text: "The strongest link is with {name}: when it gains 1%, the portfolio moves by about {v}%.", nodes: { name: b(c.spec.rows[k].label), v: b(F.signedNum(v[k])) }, at: { row: k, mark: "beta" }, row: k },
        z >= 0 && { text: "The band is the margin of error. For {name} it includes zero: that link could be chance.", nodes: { name: b(c.spec.rows[z].label) }, at: { row: z, mark: "beta" }, row: z }];
    },
    "chart-mc"(c) {
      const s = c.spec, mid = mark(c, "mid"), n = mid.x.length - 1, p90 = mark(c, "p90"), goal = s.hlines.find((h) => h.grip), ps = s.marks.filter((m) => m.id.startsWith("path")).map((m) => m.id);
      return [{ text: T("Each thin line is a possible future, built by drawing real days of the past in a new order."), at: { x: mid.x[Math.round(n * 0.6)], y: mark(c, ps[0]).y[Math.round(n * 0.6)] }, ids: ps },
        { text: "Nine futures out of ten end inside the pale band, from {lo} to {hi}. Half of them end inside the darker one.", nodes: { lo: b(A.cash(p90.y0[n])), hi: b(A.cash(p90.y1[n])) }, at: { x: mid.x[n], y: p90.y1[n] }, ids: ["p90", "p50"] },
        { text: "The dark line is the middle one: half of the futures do better than {v}, half do worse.", nodes: { v: b(A.cash(mid.y[n])) }, at: { x: mid.x[n], y: mid.y[n] }, ids: ["mid"] },
        goal && { text: T("Drag the goal up or down to see how likely it is to get there."), at: { y: goal.value }, ids: ["p90", "p50", "mid"] }];
    }
  };

  // ----------------------------------------------------------- the mechanics
  const stepsOf = (id, chart) => { try { return (STEPS[id](chart, A.last) || []).filter(Boolean); } catch (err) { console.warn("Guide:", id, err); return []; } };
  function start(id, button) {
    const again = open && open.id === id; close(); if (again) return;
    const chart = A.charts[id]; if (!chart || !chart.geo || !chart.spec) return;
    const steps = stepsOf(id, chart); if (!steps.length) return;
    if (chart.anim) { chart.anim = null; chart.refresh(); }
    const ring = el("i", { class: "guide-ring", "aria-hidden": "true" }), text = el("p", { "aria-live": "polite" }), count = el("span", { class: "guide-count" });
    const back = el("button", { type: "button", class: "btn small", text: T("Back"), onclick: () => go(open.k - 1) }), next = el("button", { type: "button", class: "btn small solid", onclick: () => go(open.k + 1) });
    const card = el("div", { class: "guide-card", role: "dialog", "aria-label": T("How to read it") }, [el("button", { type: "button", class: "iconbtn guide-close", "aria-label": T("Close"), onclick: () => close(true) }, [F.icon("close")]), text, el("div", { class: "guide-actions" }, [count, back, next])]);
    for (const n of [card, ring]) for (const ev of ["pointerdown", "pointermove", "pointerup", "click", "dblclick"]) n.addEventListener(ev, (e) => e.stopPropagation());
    open = { id, chart, steps, k: 0, button, ring, card, text, count, back, next };
    chart.showTip(null); if (chart.setHover) { chart.closeCard(); chart.setHover(null); }
    chart.host.append(ring, card); chart.host.classList.add("guided"); document.body.classList.add("guiding"); if (button) button.setAttribute("aria-expanded", "true");
    chart.onUse = () => close(); chart.onMove = follow;
    // on a phone the card sits at the bottom of the screen, so the chart goes to the top
    const r = chart.host.getBoundingClientRect(), phone = innerWidth <= 560, top = 64; if (phone && (r.top < top || r.bottom > innerHeight - 200)) scrollTo({ top: scrollY + r.top - 72, behavior: F.reducedMotion ? "auto" : "smooth" });
    else if (!phone && (r.top < top || r.bottom > innerHeight)) scrollTo({ top: scrollY + r.top - Math.max(top, (innerHeight - r.height) / 2), behavior: F.reducedMotion ? "auto" : "smooth" });
    go(0); next.focus({ preventScroll: true });
  }
  function go(k) {
    if (!open) return; if (k >= open.steps.length) { close(true); return; } open.k = Math.max(0, k);
    const s = open.steps[open.k], c = open.chart, total = open.steps.length;
    c.spot = { ids: s.ids || null, row: s.row, demo: !!s.demo };
    if (!c.anim) c.paint(1); if (c.sel) c.sel = null; c.paintOver(); if (s.demo && c.demoMeasure) c.demoMeasure();
    open.text.textContent = ""; open.text.append(...(s.nodes ? I.rich(s.text, s.nodes) : [s.text]));
    open.count.textContent = T("{n} of {max}", { n: open.k + 1, max: total }); open.back.disabled = open.k === 0; open.next.textContent = open.k === total - 1 ? T("Done") : T("Next");
    place();
  }
  /* The ring on the point, the card beside it: below, above, right or left, wherever it fits. */
  function place() {
    const c = open.chart, s = open.steps[open.k], [x, y] = c.locate(s.at), W = c.host.clientWidth, H = c.host.clientHeight, card = open.card, w = card.offsetWidth, h = card.offsetHeight, gap = 26, clamp = (v, a, z) => Math.max(a, Math.min(z, v));
    open.ring.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const cx = clamp(x - w / 2, 0, Math.max(0, W - w)), cy = clamp(y - h / 2, 0, Math.max(0, H - h)), spots = [[cx, y + gap], [cx, y - gap - h], [x + gap, cy], [x - gap - w, cy]];
    const [left, top] = spots.find(([a, z]) => a >= 0 && a + w <= W && z >= 0 && z + h <= H) || [cx, y + gap];
    card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  /* The chart changed under the explanation: same step, new numbers. */
  function follow() {
    if (!open) return; const c = open.chart;
    if (!c.geo || !c.spec || !c.host.clientWidth) { close(); return; }
    const steps = stepsOf(open.id, c); if (steps.length !== open.steps.length) { close(); return; }
    open.steps = steps; requestAnimationFrame(() => { if (open) go(open.k); });
  }
  function close(back) {
    if (!open) return; const o = open, c = o.chart; open = null;
    c.spot = null; c.onUse = c.onMove = null; c.sel = null; o.ring.remove(); o.card.remove(); c.host.classList.remove("guided"); document.body.classList.remove("guiding");
    if (c.geo && !c.anim) c.paint(1); if (c.geo) c.paintOver();
    if (o.button) { o.button.setAttribute("aria-expanded", "false"); if (back) o.button.focus({ preventScroll: true }); }
  }
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.key === "Escape") { e.stopImmediatePropagation(); close(true); }
    else if (e.key === "ArrowRight" && open.card.contains(document.activeElement)) { e.preventDefault(); go(open.k + 1); }
    else if (e.key === "ArrowLeft" && open.card.contains(document.activeElement)) { e.preventDefault(); go(open.k - 1); }
  }, true);

  window.PAGuide = { init(app) { A = app; }, start, close, has: (id) => id in STEPS, steps: (id) => stepsOf(id, A.charts[id]).length };
})();

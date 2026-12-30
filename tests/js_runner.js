// Runs the browser engine in Node for the parity tests.
// Usage: node tests/js_runner.js <command> <csv> '<options as JSON>'
"use strict";
const fs = require("fs");
const path = require("path");
const E = require(path.join(__dirname, "..", "docs", "js", "engine.js"));
const M = require(path.join(__dirname, "..", "docs", "js", "models.js"));

const [command, csvPath, optsJson] = process.argv.slice(2);
const opts = JSON.parse(optsJson || "{}");
let out;

if (command === "convert" || command === "align") {
  // csvPath is a JSON payload here
  const p = JSON.parse(fs.readFileSync(csvPath, "utf8"));
  if (command === "convert") {
    const usdPer = E.usdPerUnit(p.fx, p.fxConfig);
    out = E.convertToBase(p.series, p.currency, p.base, usdPer);
  } else {
    out = E.align(p.series);
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

if (["stress", "factors", "bl", "riskstats"].includes(command)) {
  // csvPath is a JSON payload here
  const p = JSON.parse(fs.readFileSync(csvPath, "utf8"));
  if (command === "stress") out = M.stressTable(p.series, p.weights);
  else if (command === "factors") out = M.regressPortfolio(p.returns, p.dates, p.payload, p.names);
  else if (command === "bl") {
    const v = M.viewMatrices(p.views, p.assets, p.rfA);
    out = M.blPosterior(p.cov, p.wRef, v.P, v.Q, v.confidence, p.delta, p.tau);
  } else {
    out = { kupiec: M.kupiec(p.x, p.n, p.p), cdf: M.binomialCdf(p.x, p.n, p.p), zone: M.trafficLight(p.x, p.n, p.p),
            christoffersen: M.christoffersen(p.hits) };
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

if (command === "error") {
  try { E.parseCSV(fs.readFileSync(csvPath, "utf8")); out = { error: null }; }
  catch (e) { out = { error: e.message }; }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

const data = E.parseCSV(fs.readFileSync(csvPath, "utf8"));
const sliced = E.slice(data, opts.start, opts.end);

if (command === "analyze") {
  out = E.analyze(sliced, opts);
  delete out._series;
} else if (command === "series") {
  const target = E.normalizeWeights(opts.weights, sliced.assets);
  const sim = E.simulate(sliced, target, opts.rebalance);
  out = {
    returns: sim.returns,
    drawdown: E.drawdownSeries(sim.returns),
    rolling_vol: E.rollingVolatility(sim.returns, opts.window, opts.P),
    rolling_sharpe: E.rollingSharpe(sim.returns, opts.window, opts.rf, opts.P),
  };
} else if (command === "rescale") {
  const rp = E.simulate(sliced, E.normalizeWeights(opts.weights, sliced.assets), "monthly").returns;
  const P = E.periodsPerYear(sliced.dates);
  const mc = E.monteCarlo(rp, { years: 2, paths: 400, block: 20, P, expectedReturn: opts.expected });
  out = { P, scaled: E.rescaleGrowth(rp, opts.expected, P), median: mc.median_terminal, bands: mc.bands, years: mc.years,
          sorted_ok: mc.sorted.every((c) => c.every((v, i) => i === 0 || c[i - 1] <= v)) };
} else if (command === "plan") {
  const level = E.priceLevel(opts.series, opts.dates), p = E.plan(opts.wealth, opts.dates, opts.amount, opts.monthly, opts.real ? level : null);
  out = Object.assign({ level, irr: E.yearlyReturn(p.flows, opts.dates, p.value[p.value.length - 1]) }, p);
} else if (command === "deposits") {
  // One block as long as the history replays it in order, from a start chosen by the seed.
  const mc = E.monteCarlo(opts.returns, { years: 1, paths: 1, block: opts.returns.length, P: opts.returns.length, stride: 1, monthly: opts.monthly, seed: 3 });
  out = { path: mc.bands[50], invested: mc.invested, prob_loss: mc.prob_loss };
} else if (command === "qp") {
  const w = E.solveQP(opts.A, opts.b, opts.cap);
  out = { w, gradient: E.solveQPGradient(opts.A, opts.b, opts.cap) };
} else if (command === "lw") {
  out = M.ledoitWolf(E.assetReturns(sliced), opts.P);
} else if (command === "backtest") {
  const ar = E.assetReturns(sliced);
  const target = E.normalizeWeights(opts.weights, sliced.assets);
  const res = M.walkForward(ar, sliced.dates.slice(1), target, opts);
  out = { start: res.start, end: res.end, observations: res.observations, strategies: {} };
  for (const [k, v] of Object.entries(res.strategies)) {
    out.strategies[k] = { cagr: v.cagr, volatility: v.volatility, sharpe: v.sharpe, max_drawdown: v.max_drawdown,
                          turnover: v.turnover, sharpe_low: v.sharpe_low, sharpe_high: v.sharpe_high,
                          sharpe_diff_low: v.sharpe_diff_low, sharpe_diff_high: v.sharpe_diff_high, returns: v.returns, last_weights: v.weights[v.weights.length - 1][1] };
  }
} else if (command === "varbt") {
  const target = E.normalizeWeights(opts.weights, sliced.assets);
  const rp = E.simulate(sliced, target, "monthly").returns;
  const res = M.varBacktest(rp, opts.level, opts.start || 0, opts.window, opts.garchMin, opts.refit);
  out = { first_index: res.first_index, days: res.days, models: res.models, garch: res.garch, next: res.next,
          forecasts: Object.fromEntries(Object.entries(res.forecasts).map(([k, v]) => [k, v.map((x) => (x === x ? x : null))])) };
} else if (command === "frontier") {
  const ar = E.assetReturns(sliced);
  const m = E.annualizedMoments(ar, E.periodsPerYear(sliced.dates));
  out = E.frontier(m.mu, m.cov, opts.maxWeight, opts.rfA, 40).map((p) => ({ return: p.return, volatility: p.volatility }));
}
process.stdout.write(JSON.stringify(out));

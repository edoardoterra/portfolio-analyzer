// Runs the browser engine in Node for the parity tests.
// Usage: node tests/js_runner.js <command> <csv> '<options as JSON>'
"use strict";
const fs = require("fs");
const path = require("path");
const E = require(path.join(__dirname, "..", "docs", "js", "engine.js"));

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
    rolling_vol: E.rollingVolatility(sim.returns, opts.window),
    rolling_sharpe: E.rollingSharpe(sim.returns, opts.window, opts.rf),
  };
} else if (command === "frontier") {
  const ar = E.assetReturns(sliced);
  const m = E.annualizedMoments(ar);
  out = E.frontier(m.mu, m.cov, opts.maxWeight, opts.rfA, 40).map((p) => ({ return: p.return, volatility: p.volatility }));
}
process.stdout.write(JSON.stringify(out));

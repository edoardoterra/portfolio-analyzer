"""Parity of the advanced models: docs/js/models.js against the Python package."""

import json
import math
import shutil

import numpy as np
import pandas as pd
import pytest
from test_js_parity import SAMPLE, assert_close, run_js

from portfolio_analyzer import backtest, blacklitterman, covariance, data, factors, riskmodels, stress
from portfolio_analyzer.portfolio import normalize_weights, simulate

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
WEIGHTS = {"EQUITY": 0.4, "BONDS": 0.3, "COMMODITY": 0.2, "GROWTH": 0.1}


def returns():
    prices = data.load_prices(SAMPLE)
    return prices, prices.pct_change().iloc[1:]


def run_json(command, payload, tmp_path):
    path = tmp_path / "payload.json"
    path.write_text(json.dumps(payload))
    return run_js(command, csv=path)


def test_ledoit_wolf():
    _, r = returns()
    cov, delta = covariance.ledoit_wolf(r.to_numpy())
    js = run_js("lw")
    assert_close({"cov": cov.tolist(), "delta": delta}, js, rel=1e-9, abs_=1e-14)


@pytest.mark.parametrize("opts", [
    dict(lookback=252, rebalance="monthly", estimator="ledoit_wolf", costBps=10, rf=0.02, maxWeight=1.0),
    dict(lookback=126, rebalance="quarterly", estimator="sample", costBps=25, rf=0.0, maxWeight=0.5),
])
def test_walk_forward(opts):
    prices, r = returns()
    target = normalize_weights(WEIGHTS, list(prices.columns))
    py = backtest.walk_forward(r, target, lookback=opts["lookback"], rebalance=opts["rebalance"],
                               estimator=opts["estimator"], cost_bps=opts["costBps"], rf=opts["rf"],
                               max_weight=opts["maxWeight"])
    js = run_js("backtest", weights=WEIGHTS, **opts)
    assert (py["start"], py["end"], py["observations"]) == (js["start"], js["end"], js["observations"])
    for key, s in py["strategies"].items():
        j = js["strategies"][key]
        # Fixed rules are identical; optimizers use different solvers (SLSQP vs projected gradient).
        # Max Sharpe sits on a flat objective, so small solver differences move it more.
        rel = 1e-9 if key in ("your_weights", "equal_weight", "risk_parity") else (2e-3 if key == "min_variance" else 1e-2)
        for stat in ("cagr", "volatility", "sharpe", "max_drawdown", "turnover"):
            tol = 5e-2 if (key == "max_sharpe" and stat == "turnover") else rel  # turnover adds up every small difference
            assert math.isclose(s[stat], j[stat], rel_tol=tol, abs_tol=1e-6 if rel > 1e-6 else 1e-12), (key, stat)
        assert np.allclose(s["weights"][-1][1], j["last_weights"], atol=1e-9 if rel < 1e-6 else 2e-2), key


@pytest.mark.parametrize("level", [0.95, 0.99])
def test_var_backtest(level):
    prices, _ = returns()
    rp, _ = simulate(prices, WEIGHTS, "monthly")
    py = riskmodels.var_backtest(rp.to_numpy(), level, window=250, garch_min=500, refit=250)
    js = run_js("varbt", weights=WEIGHTS, level=level, window=250, garchMin=500, refit=250)
    assert py["first_index"] == js["first_index"] and py["days"] == js["days"]
    assert_close(py["models"], js["models"], rel=1e-6, abs_=1e-9)
    assert_close(py["garch"], js["garch"], rel=1e-9, abs_=1e-12)
    assert_close(py["next"], js["next"], rel=1e-8, abs_=1e-12)
    for m in riskmodels.MODELS:
        a = py["forecasts"][m]
        b = np.array([np.nan if v is None else v for v in js["forecasts"][m]])
        assert np.allclose(a, b, rtol=1e-8, atol=1e-12, equal_nan=True), m


def test_backtest_statistics(tmp_path):
    hits = [0] * 40 + [1, 1, 0, 1] + [0] * 200 + [1] + [0] * 50
    js = run_json("riskstats", {"x": 7, "n": 500, "p": 0.01, "hits": hits}, tmp_path)
    assert math.isclose(riskmodels.kupiec(7, 500, 0.01)["p_value"], js["kupiec"]["p_value"], rel_tol=1e-6)
    assert math.isclose(riskmodels.binomial_cdf(7, 500, 0.01), js["cdf"], rel_tol=1e-12)
    assert riskmodels.traffic_light(7, 500, 0.01) == js["zone"]
    assert_close(riskmodels.christoffersen(np.array(hits)), js["christoffersen"], rel=1e-6, abs_=1e-9)


def test_stress(tmp_path):
    rng = np.random.default_rng(3)
    dates = pd.bdate_range("1999-06-01", "2026-06-30")
    series = {}
    for sym, start in (("A", "1999-06-01"), ("B", "2008-01-02"), ("C", "2019-05-01")):
        idx = dates[dates >= start]
        series[sym] = pd.Series(100 * np.exp(np.cumsum(rng.normal(0, 0.01, len(idx)))), index=idx)
    weights = {"A": 0.5, "B": 0.3, "C": 0.2}
    py = stress.stress_table(series, weights)
    payload = {"weights": weights, "series": {k: {"dates": [d.strftime("%Y-%m-%d") for d in v.index],
                                                  "values": v.tolist()} for k, v in series.items()}}
    js = run_json("stress", payload, tmp_path)
    assert_close(py, js, rel=1e-12, abs_=1e-15)


def test_factor_regression(tmp_path):
    rng = np.random.default_rng(5)
    dates = pd.bdate_range("2020-01-01", periods=700)
    f = pd.DataFrame(rng.normal(0, 0.008, (700, 6)), index=dates, columns=list(factors.FACTORS))
    f["RF"] = 0.0001
    port = 0.0002 + f["RF"] + f[list(factors.FACTORS)].to_numpy() @ np.array([1.0, 0.3, -0.2, 0.1, 0.0, 0.25]) \
        + rng.normal(0, 0.004, 700)
    port = pd.Series(port, index=dates)
    py = factors.regress_portfolio(port.iloc[5:], f)
    payload = {"returns": port.tolist(), "dates": [d.strftime("%Y-%m-%d") for d in dates],
               "payload": {"dates": [d.strftime("%Y-%m-%d") for d in dates[5:]],
                           "factors": {c: f[c].iloc[5:].tolist() for c in f.columns}},
               "names": list(factors.FACTORS)}
    js = run_json("factors", payload, tmp_path)
    assert_close(py, js, rel=1e-8, abs_=1e-12)


def test_black_litterman(tmp_path):
    _, r = returns()
    cov = covariance.ledoit_wolf(r.to_numpy())[0]
    assets = list(r.columns)
    views = [{"type": "absolute", "asset": "EQUITY", "value": 0.09, "confidence": 0.6},
             {"type": "relative", "asset": "GROWTH", "versus": "BONDS", "value": 0.03, "confidence": 1.0}]
    w_ref = np.full(4, 0.25)
    p, q, conf = blacklitterman.view_matrices(views, assets, 0.02)
    py = blacklitterman.posterior(cov, w_ref, p, q, conf, 2.5, 0.05)
    js = run_json("bl", {"cov": cov.tolist(), "wRef": w_ref.tolist(), "views": views, "assets": assets,
                         "rfA": 0.02, "delta": 2.5, "tau": 0.05}, tmp_path)
    assert_close({k: v.tolist() for k, v in py.items()}, js, rel=1e-9, abs_=1e-14)

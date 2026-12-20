"""The browser engine (docs/js/engine.js) must give the same numbers as Python.

Each test runs the JavaScript engine in Node on the same CSV and settings and
compares the result with the Python package. Skipped if Node is not installed.
"""

import json

import pandas as pd
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from portfolio_analyzer import analysis, data, metrics, optimize, portfolio

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "examples" / "sample_prices.csv"
RUNNER = ROOT / "tests" / "js_runner.js"

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")


def run_js(command, csv=SAMPLE, **opts):
    out = subprocess.run(["node", str(RUNNER), command, str(csv), json.dumps(opts)],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def assert_close(py, js, path="", rel=1e-9, abs_=1e-12):
    """Recursively compare two JSON-like structures."""
    if isinstance(py, dict):
        assert set(py) == set(js), f"{path}: keys differ {set(py) ^ set(js)}"
        for k in py:
            assert_close(py[k], js[k], f"{path}.{k}", rel, abs_)
    elif isinstance(py, list):
        assert len(py) == len(js), f"{path}: length {len(py)} vs {len(js)}"
        for i, (a, b) in enumerate(zip(py, js)):
            assert_close(a, b, f"{path}[{i}]", rel, abs_)
    elif isinstance(py, float) and js is not None:
        assert math.isclose(py, js, rel_tol=rel, abs_tol=abs_), f"{path}: {py} vs {js}"
    else:
        assert py == js, f"{path}: {py!r} vs {js!r}"


SCENARIOS = [
    dict(weights={"EQUITY": 0.4, "BONDS": 0.3, "COMMODITY": 0.2, "GROWTH": 0.1}, rebalance="monthly", rf=0.02),
    dict(weights={"EQUITY": 1, "BONDS": 1, "COMMODITY": 0, "GROWTH": 2}, rebalance="none", rf=0.0, benchmark="EQUITY"),
    dict(weights={"EQUITY": 0.25, "BONDS": 0.25, "COMMODITY": 0.25, "GROWTH": 0.25}, rebalance="quarterly",
         rf=0.035, level=0.99, start="2022-03-01", end="2024-06-28", maxWeight=0.5),
    dict(weights={"BONDS": 0.7, "GROWTH": 0.3}, rebalance="daily", rf=0.01, benchmark="GROWTH", maxWeight=0.6),
]


@pytest.mark.parametrize("opts", SCENARIOS)
def test_full_report_matches(opts):
    prices = data.load_prices(SAMPLE, opts.get("start"), opts.get("end"))
    py = analysis.analyze(prices, opts["weights"], opts["rebalance"], opts["rf"], opts.get("level", 0.95),
                          opts.get("benchmark"), opts.get("maxWeight", 1.0))
    js = run_js("analyze", **opts)

    py_opt, js_opt = py.pop("optimal"), js.pop("optimal")
    # Inverse normal: Acklam's approximation in JS vs SciPy in Python.
    for col in py["summary"]:
        for key in ("var_gaussian", "var_cornish_fisher"):
            assert math.isclose(py["summary"][col].pop(key), js["summary"][col].pop(key), rel_tol=1e-7)
    assert_close(py, js)

    # Closed-form or convex problems: tight tolerance on weights.
    for name in ("min_variance", "risk_parity"):
        assert_close(py_opt[name], js_opt[name], f"optimal.{name}", rel=1e-5, abs_=1e-6)
    # Max Sharpe: SLSQP vs golden-section search along the frontier.
    assert math.isclose(py_opt["max_sharpe"]["sharpe"], js_opt["max_sharpe"]["sharpe"], rel_tol=1e-6, abs_tol=1e-9)
    for a, w in py_opt["max_sharpe"]["weights"].items():
        assert abs(w - js_opt["max_sharpe"]["weights"][a]) < 2e-3


def test_series_match():
    opts = dict(weights={"EQUITY": 0.5, "BONDS": 0.2, "COMMODITY": 0.1, "GROWTH": 0.2},
                rebalance="monthly", window=63, rf=0.02)
    prices = data.load_prices(SAMPLE)
    rp, _ = portfolio.simulate(prices, opts["weights"], "monthly")
    js = run_js("series", **opts)
    np.testing.assert_allclose(js["returns"], rp.to_numpy(), rtol=1e-12, atol=1e-15)
    np.testing.assert_allclose(js["drawdown"], metrics.drawdown_series(rp), rtol=1e-12, atol=1e-15)
    np.testing.assert_allclose(js["rolling_vol"], portfolio.rolling_volatility(rp, 63), rtol=1e-8)
    np.testing.assert_allclose(js["rolling_sharpe"], portfolio.rolling_sharpe(rp, 63, 0.02), rtol=1e-7)


def test_frontier_points_are_efficient():
    """Every JS frontier point must match SciPy's minimum variance for its return."""
    prices = data.load_prices(SAMPLE)
    mu, cov = portfolio.annualized_moments(data.simple_returns(prices))
    cap = 0.6
    js = run_js("frontier", maxWeight=cap, rfA=0.02)
    assert len(js) >= 10
    for p in js[1:-1]:
        cons = ({"type": "eq", "fun": lambda w, t=p["return"]: w @ mu - t},)
        w = optimize._solve(lambda w: w @ cov @ w, len(mu), cap, cons)
        assert p["volatility"] == pytest.approx(math.sqrt(w @ cov @ w), rel=1e-5)


@pytest.mark.parametrize("text, message", [
    ("Date,A\n2024-01-01,1\n2024-01-02,-1\n2024-01-03,2\n", "greater than zero"),
    ("Date,A\nnot-a-date,1\n2024-01-02,1\n2024-01-03,2\n", "Unreadable date"),
    ("Date,A\n2024-01-01,1\n", "At least 3"),
])
def test_same_validation_errors(tmp_path, text, message):
    f = tmp_path / "bad.csv"
    f.write_text(text)
    assert message in run_js("error", csv=f)["error"]
    with pytest.raises(data.DataError, match=message):
        data.load_prices(f)


# ------------------------------------------------------- live-data helpers
from portfolio_analyzer import market  # noqa: E402


def _series_json(s):
    return {"dates": [d.strftime("%Y-%m-%d") for d in s.index], "values": list(map(float, s.to_numpy()))}


@pytest.mark.parametrize("currency, base", [("GBp", "EUR"), ("EUR", "USD"), ("USD", "JPY"), ("CHF", "GBP")])
def test_currency_conversion_matches(tmp_path, currency, base):
    rng = np.random.default_rng(3)
    days = pd.bdate_range("2023-01-02", periods=300)
    prices = pd.Series(100 * np.exp(np.cumsum(rng.normal(0, 0.01, 300))), index=days)
    # FX series with gaps and a later start, to exercise the forward fill
    def fx(level, drop):
        s = pd.Series(level * np.exp(np.cumsum(rng.normal(0, 0.004, 300))), index=days)
        return s.drop(s.index[drop])
    hist = {"EURUSD=X": fx(1.1, slice(0, 5)), "GBPUSD=X": fx(1.27, slice(100, 110)),
            "USDJPY=X": fx(150, slice(3, 4)), "USDCHF=X": fx(0.9, slice(200, 230))}
    cfg = market.load_universe()["fx_usd_per"]
    py = market.convert_to_base(prices, currency, base, market.usd_per_unit(hist, cfg))
    payload = {"series": _series_json(prices), "currency": currency, "base": base,
               "fx": {k: _series_json(v) for k, v in hist.items()}, "fxConfig": cfg}
    f = tmp_path / "p.json"
    f.write_text(json.dumps(payload))
    js = run_js("convert", csv=f)
    assert js["dates"] == [d.strftime("%Y-%m-%d") for d in py.index]
    np.testing.assert_allclose(js["values"], py.to_numpy(), rtol=1e-12)


def test_alignment_matches(tmp_path):
    a = pd.Series([1.0, 2, 3, 4], index=pd.DatetimeIndex(["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-05"]))
    b = pd.Series([5.0, 6, 7], index=pd.DatetimeIndex(["2024-01-02", "2024-01-03", "2024-01-05"]))
    py = market.align({"A": a, "B": b})
    f = tmp_path / "a.json"
    f.write_text(json.dumps({"series": {"A": _series_json(a), "B": _series_json(b)}}))
    js = run_js("align", csv=f)
    assert js["dates"] == [d.strftime("%Y-%m-%d") for d in py.index]
    assert js["prices"] == py.to_numpy().tolist()


def test_external_benchmark_matches():
    prices = data.load_prices(SAMPLE)
    bench = (prices["EQUITY"] * 0.5 + prices["BONDS"] * 0.5).rename("MIX")
    w = {"EQUITY": 0.2, "BONDS": 0.3, "COMMODITY": 0.3, "GROWTH": 0.2}
    py = analysis.analyze(prices[["EQUITY", "BONDS", "COMMODITY", "GROWTH"]], w, "monthly", 0.02, benchmark=bench)
    js = run_js("analyze", weights=w, rebalance="monthly", rf=0.02, benchmark="MIX",
                benchmarkPrices=list(map(float, bench.to_numpy())))
    assert js["settings"]["benchmark"] == "MIX"
    assert_close(py["benchmark"], js["benchmark"])

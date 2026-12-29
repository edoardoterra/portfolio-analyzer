"""Unit tests for the advanced models and the data pipeline additions."""

import json
import math

import numpy as np
import pandas as pd
import pytest
from test_js_parity import SAMPLE
from test_market import NOW, UNIVERSE, FakeProvider, daily_frame, meta

from portfolio_analyzer import backtest, blacklitterman, covariance, data, factors, market, riskmodels, stress
from portfolio_analyzer.portfolio import normalize_weights, simulate

RNG = np.random.default_rng(42)


# ------------------------------------------------------------------ covariance


def test_ledoit_wolf_is_a_valid_shrunk_covariance():
    x = RNG.multivariate_normal([0, 0, 0], [[1, .8, .2], [.8, 1, .3], [.2, .3, 2]], size=60) * 0.01
    cov, delta = covariance.ledoit_wolf(x)
    sample = covariance.sample_covariance(x)
    assert 0 <= delta <= 1
    assert np.allclose(cov, cov.T) and np.all(np.linalg.eigvalsh(cov) > 0)
    # variances are kept (only the correlations are shrunk), up to the T vs T-1 divisor
    assert np.allclose(np.diag(cov), np.diag(sample) * 59 / 60)


def test_ledoit_wolf_shrinks_less_with_more_data():
    cov = [[1, .7, .1, .3], [.7, 1, .2, .4], [.1, .2, 1, .6], [.3, .4, .6, 1]]
    small = covariance.ledoit_wolf(RNG.multivariate_normal([0] * 4, cov, size=40))[1]
    large = covariance.ledoit_wolf(RNG.multivariate_normal([0] * 4, cov, size=20000))[1]
    assert large < small


def test_estimator_names():
    x = RNG.normal(size=(100, 2))
    assert covariance.estimate(x, "sample").shape == (2, 2)
    with pytest.raises(ValueError):
        covariance.estimate(x, "magic")


# -------------------------------------------------------------------- backtest


def test_fixed_weights_without_costs_match_the_simulation():
    prices = data.load_prices(SAMPLE)
    r = prices.pct_change().iloc[1:]
    w = {"EQUITY": 0.4, "BONDS": 0.3, "COMMODITY": 0.2, "GROWTH": 0.1}
    res = backtest.walk_forward(r, normalize_weights(w, list(prices.columns)), lookback=252, cost_bps=0,
                                strategies=("your_weights",))
    first = 252
    sim, _ = simulate(prices.iloc[first:], w, "monthly")  # same start, same rebalancing dates
    assert np.allclose(res["strategies"]["your_weights"]["returns"].to_numpy(), sim.to_numpy(), atol=1e-14)


def test_costs_reduce_returns_and_lookback_is_checked():
    prices = data.load_prices(SAMPLE)
    r = prices.pct_change().iloc[1:]
    target = np.full(4, 0.25)
    cheap = backtest.walk_forward(r, target, lookback=252, cost_bps=0, strategies=("min_variance",))
    dear = backtest.walk_forward(r, target, lookback=252, cost_bps=50, strategies=("min_variance",))
    assert dear["strategies"]["min_variance"]["cagr"] < cheap["strategies"]["min_variance"]["cagr"]
    with pytest.raises(ValueError):
        backtest.walk_forward(r, target, lookback=len(r))


# ------------------------------------------------------------------ risk models


def garch_path(n=4000, alpha=0.07, beta=0.9, v=1e-4, seed=1):
    rng = np.random.default_rng(seed)
    omega, s2, out = v * (1 - alpha - beta), v, []
    for _ in range(n):
        x = rng.standard_normal() * math.sqrt(s2)
        out.append(x)
        s2 = omega + alpha * x * x + beta * s2
    return np.array(out)


def test_garch_recovers_parameters():
    fit = riskmodels.garch_fit(garch_path())
    assert abs(fit["alpha"] - 0.07) < 0.03 and abs(fit["beta"] - 0.9) < 0.05


def test_ewma_recursion():
    r = np.array([0.01, -0.02, 0.005])
    s2 = riskmodels.ewma_variance(r, lam=0.9, init=2)
    assert s2[0] == pytest.approx((0.01 ** 2 + 0.02 ** 2) / 2)
    assert s2[1] == pytest.approx(0.9 * s2[0] + 0.1 * 0.01 ** 2)
    assert len(s2) == 4


def test_kupiec_and_traffic_light():
    assert riskmodels.kupiec(5, 500, 0.01)["p_value"] == pytest.approx(1.0)
    assert riskmodels.kupiec(25, 500, 0.01)["p_value"] < 1e-6
    # Basel table for 250 days at 99%: 0-4 green, 5-9 yellow, 10+ red
    zones = [riskmodels.traffic_light(x, 250, 0.01) for x in range(12)]
    assert zones == ["green"] * 5 + ["yellow"] * 5 + ["red"] * 2


def test_christoffersen_detects_clusters():
    spread = np.zeros(1000, dtype=int)
    spread[::50] = 1
    clustered = np.zeros(1000, dtype=int)
    clustered[500:520] = 1
    assert riskmodels.christoffersen(spread)["p_value"] > 0.05
    assert riskmodels.christoffersen(clustered)["p_value"] < 1e-6


def test_dynamic_models_beat_static_ones_on_garch_data():
    res = riskmodels.var_backtest(garch_path(seed=3), level=0.99)
    m = res["models"]
    assert set(m) == set(riskmodels.MODELS)
    assert m["garch"]["kupiec_p"] > 0.01
    assert m["historical"]["breaches"] >= m["garch"]["breaches"]
    assert res["next"]["garch"] > 0 and res["next"]["ewma"] > 0


# ----------------------------------------------------------------------- stress


def test_stress_scenario_partial_coverage():
    idx = pd.bdate_range("2019-01-01", "2021-01-01")
    a = pd.Series(np.linspace(100, 50, len(idx)), index=idx)
    b = pd.Series(np.linspace(100, 120, len(idx)), index=idx).loc["2020-03-01":]
    res = stress.scenario({"A": a, "B": b}, {"A": 0.5, "B": 0.5}, "2020-02-19", "2020-03-23")
    assert res["assets"]["B"] is None and res["coverage"] == 0.5
    assert res["portfolio"] == pytest.approx(res["assets"]["A"])
    assert len(stress.stress_table({"A": a}, {"A": 1})) == len(stress.SCENARIOS)


# ---------------------------------------------------------------------- factors


FRENCH = """This file was created using the 202511 CRSP database.

,Mkt-RF,SMB,HML,RMW,CMA,RF
19630701,   -0.67,    0.02,   -0.35,    0.03,    0.13,    0.012
19630702,    0.79,   -0.28,    0.28,   -0.08,   -0.21,    0.012

 Annual Factors: January-December
,Mkt-RF
1964,  12.0
"""


def test_parse_french_csv():
    df = factors.parse_french_csv(FRENCH)
    assert list(df.columns) == ["Mkt-RF", "SMB", "HML", "RMW", "CMA", "RF"]
    assert len(df) == 2 and df.index[0] == pd.Timestamp("1963-07-01")
    assert df.loc["1963-07-02", "Mkt-RF"] == pytest.approx(0.0079)
    mom = factors.parse_french_csv("Momentum\n\n,WML\n20200102, 1.5\n")
    assert list(mom.columns) == ["MOM"]


def test_update_factors_keeps_old_file_on_failure(tmp_path):
    def broken(name):
        raise OSError("offline")
    status = factors.update_factors(tmp_path, "2026-12-20T10:00:00Z", download=broken)
    assert all(v.startswith("error") for v in status.values())

    files = {"five": FRENCH, "momentum": "x\n\n,Mom\n19630701, 0.1\n19630702, 0.2\n"}

    def fake(name):
        return files["momentum" if "Mom" in name else "five"]
    status = factors.update_factors(tmp_path, "2026-12-20T10:00:00Z", download=fake)
    assert status == {"us": "ok", "developed": "ok"}
    payload = json.loads((tmp_path / "factors" / "us.json").read_text())
    assert payload["dates"] == ["1963-07-01", "1963-07-02"] and "MOM" in payload["factors"]
    assert factors.update_factors(tmp_path, "2026-12-20T11:00:00Z", download=broken) == {"us": "kept", "developed": "kept"}


def test_regression_recovers_betas():
    dates = pd.bdate_range("2020-01-01", periods=2000)
    f = pd.DataFrame(RNG.normal(0, 0.01, (2000, 6)), index=dates, columns=list(factors.FACTORS))
    f["RF"] = 0.0
    true = np.array([0.9, 0.4, -0.3, 0.0, 0.2, 0.1])
    port = pd.Series(f[list(factors.FACTORS)].to_numpy() @ true + RNG.normal(0, 0.002, 2000), index=dates)
    res = factors.regress_portfolio(port, f)
    got = np.array([res["betas"][k] for k in factors.FACTORS])
    assert np.allclose(got, true, atol=0.02) and res["r2"] > 0.9
    assert abs(res["alpha_t"]) < 4


# --------------------------------------------------------------- Black-Litterman


def test_black_litterman_without_and_with_views():
    cov = np.array([[0.04, 0.01], [0.01, 0.02]])
    w = np.array([0.6, 0.4])
    none = blacklitterman.posterior(cov, w, np.zeros((0, 2)), np.zeros(0), np.zeros(0))
    assert np.allclose(none["posterior"], 2.5 * cov @ w)
    p, q, c = blacklitterman.view_matrices([{"type": "absolute", "asset": "A", "value": 0.12, "confidence": 1.0}],
                                           ["A", "B"], rf_annual=0.02)
    sure = blacklitterman.posterior(cov, w, p, q, c)
    assert sure["posterior"][0] == pytest.approx(0.10, abs=1e-3)  # a near-certain view wins

# ------------------------------------------------------------------ data pipeline


def test_quality_flags():
    payload = {"dates": ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"], "adjclose": [100.0, 100.0, 160.0, 100.0]}
    flags = market.quality_flags(payload, "stock", NOW)
    assert any("spike" in f for f in flags)
    crash = {"dates": ["2026-12-10", "2026-12-11", "2026-12-14"], "adjclose": [100.0, 50.0, 49.0]}
    assert market.quality_flags(crash, "stock", NOW) == []  # a real crash does not come back
    assert "removed" in market.quality_flags({**crash, "dropped": 3}, "stock", NOW)[0]
    old = {"dates": ["2026-11-02", "2026-11-03"], "adjclose": [1.0, 1.01]}
    assert any("No new daily price" in f for f in market.quality_flags(old, "stock", NOW))


def test_update_fetches_history_since_2000_and_flags(tmp_path):
    fake = FakeProvider()
    m = market.update(tmp_path, fake, UNIVERSE, NOW, sleep=lambda s: None)
    assert ("AAA", "max", "1d") in fake.calls
    assert m["assets"][0]["history_start"] == market.HISTORY_START and "quality" in m["assets"][0]
    assert m["assets"][0]["history_version"] == market.HISTORY_VERSION


def test_negative_adjusted_prices_are_dropped():
    frame = daily_frame(n=10)
    frame.loc[frame.index[:3], "Adj Close"] = -1.0
    payload = market.history_payload("X", frame, meta(), "2026-12-18T16:00:00Z")
    assert payload["dropped"] == 3 and len(payload["dates"]) == 7 and min(payload["adjclose"]) > 0


class RequestProvider:
    def __init__(self, rows=300, currency="EUR", kind="EQUITY"):
        self.rows, self.currency, self.kind = rows, currency, kind

    def history(self, symbol, period, interval):
        return daily_frame(n=self.rows), {**meta(self.currency), "longName": "Test Co", "instrumentType": self.kind}


def test_add_custom_validates_and_saves(tmp_path):
    ok, msg = market.add_custom(tmp_path, "asml.as", RequestProvider(), UNIVERSE, NOW, issue=7)
    assert ok and "ASML.AS" in msg
    saved = market.load_custom(tmp_path)
    assert saved[0]["symbol"] == "ASML.AS" and saved[0]["category"] == "Requested" and saved[0]["issue"] == 7
    assert not market.add_custom(tmp_path, "ASML.AS", RequestProvider(), UNIVERSE, NOW)[0]  # duplicate
    assert not market.add_custom(tmp_path, "rm -rf /", RequestProvider(), UNIVERSE, NOW)[0]  # not a ticker
    assert not market.add_custom(tmp_path, "NEW", RequestProvider(rows=50), UNIVERSE, NOW)[0]  # too short
    assert not market.add_custom(tmp_path, "BRL", RequestProvider(currency="BRL"), UNIVERSE, NOW)[0]
    merged = market.merge_universe(UNIVERSE, saved)
    assert merged["assets"][-1]["symbol"] == "ASML.AS"


def test_ticker_from_issue_form():
    import importlib.util
    from pathlib import Path
    spec = importlib.util.spec_from_file_location(
        "request_ticker", Path(__file__).resolve().parent.parent / "scripts" / "request_ticker.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.ticker_from_issue("### Ticker\n\nNESN.SW\n") == "NESN.SW"
    assert mod.ticker_from_issue("no form here") == ""


def test_cli_extras(capsys):
    from portfolio_analyzer import cli
    assert cli.main([str(SAMPLE), "--backtest", "--lookback", "252", "--var-test", "--stress"]) == 0
    out = capsys.readouterr().out
    assert "Out-of-sample backtest" in out and "Kupiec" in out and "Covid-19 crash" in out


def test_bootstrap_cannot_rank_equal_rules_and_finds_a_real_gap():
    rng = np.random.default_rng(12)
    base = rng.normal(0.0004, 0.01, 2500)
    boot = backtest.sharpe_bootstrap({"your_weights": base, "same_skill": base[::-1] * 1.0,
                                      "better": base + 0.0015}, 0.0, 252.0)
    assert boot["your_weights"]["sharpe_diff_low"] == boot["your_weights"]["sharpe_diff_high"] == 0
    assert boot["same_skill"]["sharpe_diff_low"] < 0 < boot["same_skill"]["sharpe_diff_high"]
    assert boot["better"]["sharpe_diff_low"] > 1
    point = base.mean() / base.std(ddof=1) * math.sqrt(252)
    assert boot["your_weights"]["sharpe_low"] < point < boot["your_weights"]["sharpe_high"]

import io
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from portfolio_analyzer import analysis, cli, data, inflation, metrics, optimize, plan, portfolio, simulation

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "examples" / "sample_prices.csv"


@pytest.fixture(scope="module")
def prices():
    return data.load_prices(SAMPLE)


@pytest.fixture(scope="module")
def moments(prices):
    return portfolio.annualized_moments(data.simple_returns(prices))


def series(values, start="2024-01-01"):
    return pd.Series(values, index=pd.bdate_range(start, periods=len(values)))


# --------------------------------------------------------------------- data


def test_load_sample(prices):
    assert list(prices.columns) == ["EQUITY", "BONDS", "COMMODITY", "GROWTH"]
    assert prices.index.is_monotonic_increasing


def test_semicolon_and_missing_rows():
    text = "Date;A;B\n2024-01-03;10;20\n2024-01-01;10;20\n2024-01-02;11;\n2024-01-04;12;21\n"
    p = data.load_prices(io.StringIO(text))
    assert list(p.index.strftime("%Y-%m-%d")) == ["2024-01-01", "2024-01-03", "2024-01-04"]


@pytest.mark.parametrize("text, message", [
    ("Date,A\n2024-01-01,1\n2024-01-02,-1\n2024-01-03,2\n", "greater than zero"),
    ("Date,A\nnot-a-date,1\n2024-01-02,1\n2024-01-03,2\n", "Unreadable date"),
    ("Date,A\n2024-01-01,1\n", "At least 3"),
    ("Date," + ",".join(f"X{i}" for i in range(13)) + "\n" + "\n".join(
        f"2024-01-0{d}," + ",".join("1" for _ in range(13)) for d in range(1, 4)), "At most 12"),
])
def test_load_errors(text, message):
    with pytest.raises(data.DataError, match=message):
        data.load_prices(io.StringIO(text))


# ------------------------------------------------------------------ metrics


def test_the_dashboard_files_are_stamped():
    """A changed style or script must have a new address, or browsers may mix two versions of the page."""
    script = ROOT / "scripts" / "stamp_assets.py"
    result = subprocess.run([sys.executable, str(script), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout


def test_drawdown_episodes_known_path():
    # 1 → 1.2 → 0.9 → 1.25 (recovered) → 1.5 → 1.35 → 1.4 (still open)
    wealth = np.array([1, 1.2, 0.9, 1.25, 1.5, 1.35, 1.4])
    r = series(wealth[1:] / wealth[:-1] - 1)
    falls = metrics.drawdown_episodes(r, pd.Timestamp("2023-12-29"))
    day = [d.strftime("%Y-%m-%d") for d in r.index]
    assert [round(f["depth"], 10) for f in falls] == [-0.25, -0.1]
    assert (falls[0]["peak"], falls[0]["trough"], falls[0]["recovery"]) == (day[0], day[1], day[2])
    assert (falls[1]["peak"], falls[1]["trough"], falls[1]["recovery"]) == (day[3], day[4], None)
    assert falls[0]["depth"] == pytest.approx(metrics.max_drawdown(r)["max_drawdown"])
    assert metrics.drawdown_episodes(series([0.01] * 5)) == []


def test_drawdown_known_path():
    r = series([0.1, -0.5, 0.2, 1.0])
    dd = metrics.max_drawdown(r, pd.Timestamp("2023-12-29"))
    assert dd["max_drawdown"] == pytest.approx(-0.5)
    assert dd["peak"] == "2024-01-01" and dd["trough"] == "2024-01-02" and dd["recovery"] == "2024-01-04"
    assert dd["periods_to_trough"] == 1 and dd["periods_to_recovery"] == 2


def test_cagr_and_total_return():
    r = series([0.01] * 252)
    assert metrics.cagr(r) == pytest.approx(1.01**252 - 1)
    assert metrics.total_return(r) == pytest.approx(1.01**252 - 1)


def test_sharpe_and_sortino_by_hand():
    r = series([0.01, -0.02, 0.015, 0.003, -0.004, 0.02])
    rf_p = metrics.per_period_rate(0.03)
    ex = r.to_numpy() - rf_p
    assert metrics.sharpe_ratio(r, 0.03) == pytest.approx(ex.mean() / ex.std(ddof=1) * math.sqrt(252))
    down = math.sqrt(np.mean(np.minimum(ex, 0) ** 2))
    assert metrics.sortino_ratio(r, 0.03) == pytest.approx(ex.mean() / down * math.sqrt(252))


def test_var_family(prices):
    r = data.simple_returns(prices)["EQUITY"]
    assert metrics.var_historical(r, 0.95) == pytest.approx(-np.quantile(r, 0.05))
    assert metrics.cvar_historical(r, 0.95) >= metrics.var_historical(r, 0.95)
    assert metrics.var_historical(r, 0.99) > metrics.var_historical(r, 0.95)
    # Cornish-Fisher reduces to the Gaussian VaR when skewness and kurtosis are zero.
    z = -1.6448536269514722
    s, k = metrics.skewness(r), metrics.excess_kurtosis(r)
    z_cf = z + (z**2 - 1) * s / 6 + (z**3 - 3 * z) * k / 24 - (2 * z**3 - 5 * z) * s**2 / 36
    assert metrics.var_cornish_fisher(r) == pytest.approx(-(r.mean() + z_cf * r.std(ddof=1)))


def test_benchmark_against_itself(prices):
    r = data.simple_returns(prices)["EQUITY"]
    b = metrics.benchmark_stats(r, r, 0.02)
    assert b["beta"] == pytest.approx(1.0)
    assert b["alpha"] == pytest.approx(0.0, abs=1e-12)
    assert b["tracking_error"] == pytest.approx(0.0, abs=1e-12)


# ---------------------------------------------------------------- portfolio


def test_daily_rebalance_is_weighted_sum(prices):
    w = {"EQUITY": 0.4, "BONDS": 0.3, "COMMODITY": 0.2, "GROWTH": 0.1}
    rp, _ = portfolio.simulate(prices, w, "daily")
    expected = data.simple_returns(prices).to_numpy() @ np.array(list(w.values()))
    np.testing.assert_allclose(rp.to_numpy(), expected, rtol=1e-12)


def test_buy_and_hold_final_value(prices):
    w = np.array([0.4, 0.3, 0.2, 0.1])
    rp, held = portfolio.simulate(prices, dict(zip(prices.columns, w)), "none")
    expected = float(w @ (prices.iloc[-1] / prices.iloc[0]))
    assert np.prod(1 + rp) == pytest.approx(expected, rel=1e-10)
    np.testing.assert_allclose(held.sum(axis=1), 1.0)


def test_monthly_rebalance_dates(prices):
    w = dict.fromkeys(prices.columns, 0.25)
    _, held = portfolio.simulate(prices, w, "monthly")
    first_days = held.index.to_series().groupby([held.index.year, held.index.month]).idxmin()
    for d in first_days.iloc[1:]:
        np.testing.assert_allclose(held.loc[d].to_numpy(), 0.25)


def test_weights_validation(prices):
    with pytest.raises(ValueError, match="Unknown"):
        portfolio.simulate(prices, {"NOPE": 1.0})
    with pytest.raises(ValueError, match="long-only"):
        portfolio.simulate(prices, {"EQUITY": 1.5, "BONDS": -0.5})


def test_risk_contributions_sum_to_volatility(moments):
    _, cov = moments
    w = np.array([0.4, 0.3, 0.2, 0.1])
    rc = portfolio.risk_contributions(w, cov)
    assert rc["contribution"].sum() == pytest.approx(rc["volatility"])
    assert rc["percent"].sum() == pytest.approx(1.0)
    assert portfolio.diversification_ratio(w, cov) >= 1.0


def test_monthly_table_compounds_to_total(prices):
    rp, _ = portfolio.simulate(prices, dict.fromkeys(prices.columns, 0.25))
    table = portfolio.monthly_returns(rp)
    assert np.prod(1 + table["Year"]) - 1 == pytest.approx(metrics.total_return(rp))


def test_rolling_lengths(prices):
    rp, _ = portfolio.simulate(prices, dict.fromkeys(prices.columns, 0.25))
    assert len(portfolio.rolling_volatility(rp, 63)) == len(rp) - 62
    assert portfolio.rolling_sharpe(rp, 63).notna().all()


# ---------------------------------------------------------------- optimizer


def test_optimizer_sharpe_equals_historical_sharpe(prices, moments):
    """With daily rebalancing, optimizer Sharpe and ex-post Sharpe are the same number."""
    mu, cov = moments
    w = np.array([0.4, 0.3, 0.2, 0.1])
    rf = 0.02
    stats = optimize.portfolio_stats(w, mu, cov, optimize.annual_rf_for_optimizer(rf))
    rp, _ = portfolio.simulate(prices, dict(zip(prices.columns, w)), "daily")
    assert stats["sharpe"] == pytest.approx(metrics.sharpe_ratio(rp, rf), rel=1e-10)


def test_min_variance_beats_random(moments):
    mu, cov = moments
    w = optimize.min_variance(cov)
    rand = optimize.random_portfolios(len(mu), 3000, seed=1)
    assert w @ cov @ w <= np.min(np.einsum("ij,jk,ik->i", rand, cov, rand)) + 1e-12


def test_max_sharpe_beats_random_and_respects_cap(moments):
    mu, cov = moments
    rf = 0.02
    w = optimize.max_sharpe(mu, cov, rf, max_weight=0.5)
    assert w.max() <= 0.5 + 1e-9 and w.sum() == pytest.approx(1.0)
    best = optimize.portfolio_stats(w, mu, cov, rf)["sharpe"]
    rand = optimize.random_portfolios(len(mu), 3000, seed=2, max_weight=0.5)
    sharpes = (rand @ mu - rf) / np.sqrt(np.einsum("ij,jk,ik->i", rand, cov, rand))
    assert best >= sharpes.max() - 1e-9


def test_risk_parity_equalizes_contributions(moments):
    _, cov = moments
    w = optimize.risk_parity(cov)
    pct = portfolio.risk_contributions(w, cov)["percent"]
    np.testing.assert_allclose(pct, 0.25, atol=1e-8)


def test_frontier_is_increasing(moments):
    mu, cov = moments
    pts = optimize.efficient_frontier(mu, cov, n_points=15, max_weight=0.6)
    vols = [p["volatility"] for p in pts]
    rets = [p["return"] for p in pts]
    assert all(np.diff(rets) > 0) and all(np.diff(vols) > -1e-9)


def test_cap_too_low(moments):
    _, cov = moments
    with pytest.raises(ValueError, match="too low"):
        optimize.min_variance(cov, max_weight=0.2)


# --------------------------------------------------------------- simulation


def test_bootstrap_shape_and_seed(prices):
    rp, _ = portfolio.simulate(prices, dict.fromkeys(prices.columns, 0.25))
    a = simulation.bootstrap_paths(rp, years=1, n_paths=100, seed=7)
    b = simulation.bootstrap_paths(rp, years=1, n_paths=100, seed=7, block=20)
    assert a.shape == (100, 253) and b.shape == (100, 253)
    assert np.all(a[:, 0] == 1.0)
    np.testing.assert_array_equal(a, simulation.bootstrap_paths(rp, years=1, n_paths=100, seed=7))
    f = simulation.fan(a)
    assert np.all(f["bands"][5] <= f["bands"][95])


# ---------------------------------------------------------------- analysis


def test_analyze_is_strict_json(prices):
    report = analysis.analyze(prices, benchmark="EQUITY", max_weight=0.6)
    json.dumps(report, allow_nan=False)
    assert set(report["optimal"]) == {"min_variance", "max_sharpe", "risk_parity"}


def test_cli_writes_json(tmp_path, capsys):
    out = tmp_path / "r.json"
    code = cli.main([str(SAMPLE), "--optimize", "risk-parity", "--json", str(out)])
    assert code == 0
    assert "Risk contribution" in capsys.readouterr().out
    report = json.loads(out.read_text())
    assert np.allclose(list(report["risk"]["percent"].values()), 0.25, atol=0.02)


def test_cli_reports_errors(capsys):
    assert cli.main([str(SAMPLE), "--benchmark", "NOPE"]) == 2
    assert "Benchmark" in capsys.readouterr().err


# ----------------------------------------------------------- annualization
def _flat_growth(dates, annual=0.08):
    """Prices that compound at exactly ``annual`` per calendar year on these dates."""
    years = (dates - dates[0]).days.to_numpy() / 365.25
    return pd.DataFrame({"A": 100 * (1 + annual) ** years, "B": 50 * (1 + annual) ** years}, index=dates)


@pytest.mark.parametrize("dates", [
    pd.date_range("2021-01-01", "2025-12-31"),                      # crypto: every day
    pd.bdate_range("2021-01-01", "2025-12-31"),                     # weekdays
    pd.bdate_range("2021-01-01", "2025-12-31")[::2],                # half of the days missing
    pd.date_range("2010-01-31", "2025-12-31", freq="ME"),           # monthly prices
])
def test_cagr_follows_the_calendar(dates):
    """8% a year must read 8% whatever the number of observations (252 fixed days gave 5.4% on crypto)."""
    report = analysis.analyze(_flat_growth(dates), {"A": 1, "B": 1})
    assert report["summary"]["Portfolio"]["cagr"] == pytest.approx(0.08, abs=1e-9)
    years = (dates[-1] - dates[0]).days / 365.25
    assert report["period"]["periods_per_year"] == pytest.approx((len(dates) - 1) / years)


def test_periods_per_year_falls_back_on_short_windows():
    assert metrics.observed_periods_per_year(pd.bdate_range("2025-01-01", periods=5)) == 252
    assert metrics.observed_periods_per_year(pd.bdate_range("2025-01-01", periods=1)) == 252


def test_sharpe_interval_covers_the_truth():
    """About 95 of 100 simulated samples must contain the true Sharpe ratio."""
    rng = np.random.default_rng(8)
    true = 0.7
    hits = 0
    for _ in range(400):
        x = pd.Series(0.01 * (true / math.sqrt(252) + rng.standard_t(6, 1000) / math.sqrt(1.5)))
        low, high = metrics.sharpe_interval(x)
        hits += low <= true <= high
    assert 0.92 <= hits / 400 <= 0.98


def test_estimator_reaches_the_optimizers(prices):
    lw, sample = (analysis.analyze(prices, estimator=e) for e in ("ledoit_wolf", "sample"))
    assert lw["expected"]["shrinkage"] > 0 and sample["expected"]["shrinkage"] is None
    assert lw["optimal"]["min_variance"]["weights"] != sample["optimal"]["min_variance"]["weights"]
    assert lw["risk"] == sample["risk"]  # descriptive risk does not depend on it
    with pytest.raises(ValueError, match="estimator"):
        analysis.analyze(prices, estimator="magic")


@pytest.mark.parametrize("seed", range(8))
def test_exact_optimizers_match_scipy(seed):
    """The active-set solver and the tangency iteration against SciPy's SLSQP on random problems."""
    rng = np.random.default_rng(100 + seed)
    n = int(rng.integers(3, 12))
    x = rng.normal(0, 0.01, (n + 60, n)) + rng.normal(0, 0.008, (n + 60, 1))
    cov = np.cov(x, rowvar=False) * 252
    mu = rng.normal(0.06, 0.05, n)
    cap = 1.0 if seed % 2 else 1 / n + 0.2

    w = optimize.min_variance(cov, cap)
    slsqp = optimize._solve(lambda v: v @ cov @ v, n, cap)
    assert w @ cov @ w <= slsqp @ cov @ slsqp + 1e-10
    assert w.sum() == pytest.approx(1) and w.min() >= 0 and w.max() <= cap + 1e-12

    def ratio(v):
        return (v @ mu - 0.02) / math.sqrt(v @ cov @ v)
    t = optimize.max_sharpe(mu, cov, 0.02, cap)
    starts = [np.full(n, 1 / n), optimize._max_return_corner(mu, cap), w]
    best = max(ratio(optimize._solve(lambda v: -ratio(v), n, cap, x0=s0)) for s0 in starts)
    assert ratio(t) >= best - 1e-9
    assert t.sum() == pytest.approx(1) and t.min() >= 0 and t.max() <= cap + 1e-12


# ------------------------------------------------------- savings plan and inflation


def test_savings_plan_by_hand():
    dates = ["2020-01-10", "2020-01-31", "2020-02-03", "2020-02-28", "2020-03-02"]
    out = plan.plan([1.0, 1.1, 1.1, 1.21, 1.331], dates, 1000, 100)
    # 1,000 grows 33.1%; the February deposit buys at 1.1, the March one on the last day
    assert out["value"][-1] == pytest.approx(1331 + 100 * 1.331 / 1.1 + 100)
    assert out["paid"].tolist() == [1000, 1000, 1100, 1100, 1200]


def test_yearly_return_of_a_single_payment_is_the_growth_rate():
    dates = ["2020-01-01", "2022-01-01", "2024-01-01"]
    assert plan.yearly_return([1000, 0, 0], dates, 1210) == pytest.approx(1.21 ** (365.25 / 1461) - 1, rel=1e-9)
    # money added just before the end earns nothing and does not dilute the rate
    assert plan.yearly_return([1000, 0, 500], dates, 1710) == pytest.approx(1.21 ** (365.25 / 1461) - 1, rel=1e-9)


def test_inflation_changes_the_unit_and_not_the_plan():
    series = {"start": "2020-01", "index": [100.0] * 12 + [110.0]}
    dates = ["2020-01-15", "2021-01-15", "2026-01-15"]
    level = inflation.price_level(series, dates)
    assert level.tolist() == pytest.approx([100 / 110, 1, 1])
    out = plan.plan([1, 1.2, 1.3], dates, 1000, 0, level)
    assert out["value"].tolist() == pytest.approx([1100, 1200, 1300])  # today's value is what is in the account
    assert out["paid"][-1] == pytest.approx(1100)


def oecd_csv(area, last, base=100.0):
    months = pd.period_range("2000-01", last, freq="M")
    head = "DATAFLOW,REF_AREA,FREQ,METHODOLOGY,TIME_PERIOD,OBS_VALUE\n"
    return head + "".join(f"x,{area},M,N,{m},{base * 1.002 ** i:.4f}\n" for i, m in enumerate(months))


def test_inflation_merges_the_two_datasets_and_survives_a_failure(tmp_path):
    def download(url):
        if "C2018" in url:
            return oecd_csv("EA", "2026-11") + oecd_csv("USA", "2024-12").split("\n", 1)[1]
        return oecd_csv("USA", "2026-11") + oecd_csv("GBR", "2026-10").split("\n", 1)[1]

    status = inflation.update_inflation(tmp_path, "2026-12-30T08:00:00Z", download=download)
    assert status["USD"] == status["EUR"] == status["GBP"] == "ok"
    assert status["JPY"].startswith("error")
    file = json.loads((tmp_path / "inflation.json").read_text())
    assert file["series"]["USD"]["last"] == "2026-11"  # the dataset with the latest month wins
    assert "JPY" not in file["series"]

    def broken(url):
        raise OSError("down")

    again = inflation.update_inflation(tmp_path, "2027-01-02T08:00:00Z", download=broken)
    assert all(v.startswith("error") for v in again.values())
    assert json.loads((tmp_path / "inflation.json").read_text()) == file


def test_a_series_with_impossible_values_is_refused():
    points = {str(m): 100.0 for m in pd.period_range("2000-01", "2026-11", freq="M")}
    points["2010-05"] = 10.0
    with pytest.raises(ValueError):
        inflation.monthly_series(points)
    del points["2010-05"]
    assert inflation.monthly_series(points)["index"][124] == 100.0  # a missing month is filled in

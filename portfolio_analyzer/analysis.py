"""One call that runs the whole analysis and returns JSON-friendly results."""

from __future__ import annotations

import math
from collections.abc import Mapping

import numpy as np
import pandas as pd

from . import covariance, metrics, optimize, portfolio
from .data import simple_returns


def _clean(value):
    """Turn NumPy scalars and NaN into plain JSON values."""
    if isinstance(value, dict):
        return {str(k): _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [_clean(v) for v in value]
    if isinstance(value, (np.floating, float)):
        return None if math.isnan(value) else float(value)
    if isinstance(value, np.integer):
        return int(value)
    return value


def analyze(
    prices: pd.DataFrame,
    weights: Mapping[str, float] | None = None,
    rebalance: str = "monthly",
    rf: float = 0.02,
    level: float = 0.95,
    benchmark: str | pd.Series | None = None,
    max_weight: float = 1.0,
    estimator: str = "ledoit_wolf",
) -> dict:
    """Full report. ``benchmark`` is the name of one of the assets, or a price
    series from outside the portfolio with a price on every date of ``prices``.

    ``estimator`` is the covariance used by the optimizers: "ledoit_wolf"
    (shrunk, the default here and in the dashboard) or "sample". Descriptive risk
    always uses the sample covariance. Annualization uses the number of returns
    per calendar year found in ``prices``."""
    assets = list(prices.columns)
    if weights is None:
        weights = {a: 1.0 / len(assets) for a in assets}
    target = portfolio.normalize_weights(weights, assets)
    start = prices.index[0]
    ppy = metrics.observed_periods_per_year(prices.index)

    asset_returns = simple_returns(prices)
    port_returns, _ = portfolio.simulate(prices, dict(zip(assets, target)), rebalance)

    summary = {"Portfolio": metrics.summary(port_returns, rf, level, ppy)}
    for a in assets:
        summary[a] = metrics.summary(asset_returns[a], rf, level, ppy)

    bench, bench_name = None, None
    if isinstance(benchmark, pd.Series):
        aligned = benchmark.reindex(prices.index)
        if aligned.isna().any():
            raise ValueError("The benchmark needs a price on every date of the portfolio.")
        bench_name = str(benchmark.name or "Benchmark")
        bench = metrics.benchmark_stats(port_returns, simple_returns(aligned), rf, ppy)
    elif benchmark is not None:
        if benchmark not in assets:
            raise ValueError(f"Benchmark {benchmark!r} is not one of the assets.")
        bench_name = benchmark
        bench = metrics.benchmark_stats(port_returns, asset_returns[benchmark], rf, ppy)

    mu, cov = portfolio.annualized_moments(asset_returns, ppy)
    rc = portfolio.risk_contributions(target, cov)
    rf_annual = optimize.annual_rf_for_optimizer(rf, ppy)

    if estimator == "ledoit_wolf":
        cov_opt, shrinkage = covariance.ledoit_wolf(asset_returns.to_numpy(), ppy)
    elif estimator == "sample":
        cov_opt, shrinkage = cov, None
    else:
        raise ValueError("estimator must be 'ledoit_wolf' or 'sample'")
    optimal = {}
    for name, w in (
        ("min_variance", optimize.min_variance(cov_opt, max_weight)),
        ("max_sharpe", optimize.max_sharpe(mu, cov_opt, rf_annual, max_weight)),
        ("risk_parity", optimize.risk_parity(cov_opt)),
    ):
        optimal[name] = {"weights": dict(zip(assets, w)), **optimize.portfolio_stats(w, mu, cov_opt, rf_annual)}

    monthly = portfolio.monthly_returns(port_returns)

    return _clean({
        "period": {
            "start": start.strftime("%Y-%m-%d"),
            "end": prices.index[-1].strftime("%Y-%m-%d"),
            "observations": len(port_returns),
            "periods_per_year": ppy,
        },
        "settings": {"rebalance": rebalance, "risk_free": rf, "var_level": level,
                     "benchmark": bench_name, "max_weight": max_weight, "covariance": estimator},
        "assets": assets,
        "weights": dict(zip(assets, target)),
        "summary": summary,
        "drawdown": metrics.max_drawdown(port_returns, start),
        "worst_falls": metrics.drawdown_episodes(port_returns, start),
        "benchmark": bench,
        "risk": {
            "volatility": rc["volatility"],
            "marginal": dict(zip(assets, rc["marginal"])),
            "contribution": dict(zip(assets, rc["contribution"])),
            "percent": dict(zip(assets, rc["percent"])),
            "diversification_ratio": portfolio.diversification_ratio(target, cov),
        },
        "expected": {"mu": dict(zip(assets, mu)), "rf_annual": rf_annual, "shrinkage": shrinkage},
        "correlation": asset_returns.corr().to_dict(),
        "optimal": optimal,
        "monthly": {int(y): {str(c): row[c] for c in monthly.columns} for y, row in monthly.iterrows()},
    })

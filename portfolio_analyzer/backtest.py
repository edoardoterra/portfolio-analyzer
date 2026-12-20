"""Walk-forward (out-of-sample) backtest of allocation rules (mirrored in docs/js/models.js).

The optimizers in ``optimize.py`` choose weights with hindsight: they see the
whole sample, including the returns they are then judged on. A walk-forward
backtest removes that advantage. On each rebalancing date it estimates the
inputs from the previous ``lookback`` days only, sets the weights, and then
holds them (letting them drift with prices) until the next rebalancing date.
Trading costs are charged on the turnover of each rebalancing.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from . import covariance, metrics, optimize
from .metrics import PERIODS_PER_YEAR
from .portfolio import _rebalance_flags

STRATEGIES = ("your_weights", "equal_weight", "min_variance", "max_sharpe", "risk_parity")
STRATEGY_NAMES = {
    "your_weights": "Your weights", "equal_weight": "Equal weight", "min_variance": "Min variance",
    "max_sharpe": "Max Sharpe", "risk_parity": "Risk parity",
}


def _weights(strategy: str, window: np.ndarray, target: np.ndarray, estimator: str, rf_annual: float,
             max_weight: float) -> np.ndarray:
    n = window.shape[1]
    if strategy == "your_weights":
        return target.copy()
    if strategy == "equal_weight":
        return np.full(n, 1.0 / n)
    cov = covariance.estimate(window, estimator)
    if strategy == "min_variance":
        return optimize.min_variance(cov, max_weight)
    if strategy == "risk_parity":
        return optimize.risk_parity(cov)
    if strategy == "max_sharpe":
        mu = window.mean(axis=0) * PERIODS_PER_YEAR
        if mu.max() <= rf_annual:
            # No asset beat the risk-free rate in the window: the maximum Sharpe
            # ratio is not defined in a useful way, so hold the minimum-variance mix.
            return optimize.min_variance(cov, max_weight)
        return optimize.max_sharpe(mu, cov, rf_annual, max_weight)
    raise ValueError(f"Unknown strategy {strategy!r}")


def walk_forward(
    asset_returns: pd.DataFrame,
    target: np.ndarray,
    lookback: int = 504,
    rebalance: str = "monthly",
    estimator: str = "ledoit_wolf",
    cost_bps: float = 10.0,
    rf: float = 0.02,
    max_weight: float = 1.0,
    start: int | None = None,
    strategies: tuple[str, ...] = STRATEGIES,
) -> dict:
    """Out-of-sample returns of each strategy.

    ``asset_returns`` holds daily simple returns (dates x assets). The first
    out-of-sample day is ``max(lookback, start)``: the weights for it are
    estimated on the ``lookback`` returns before it. Rebalancing happens at the
    close of the days flagged by the ``rebalance`` rule.
    """
    if rebalance not in ("monthly", "quarterly"):
        raise ValueError("rebalance must be 'monthly' or 'quarterly'")
    r = asset_returns.to_numpy(dtype=float)
    dates = asset_returns.index
    t_total, n = r.shape
    first = max(lookback, start or 0)
    if t_total - first < 21:
        raise ValueError("Not enough history for this lookback: pick a shorter lookback or a longer period.")
    flags = _rebalance_flags(dates, rebalance)
    rf_annual = optimize.annual_rf_for_optimizer(rf)
    cost = cost_bps / 10_000
    out = {}
    for strategy in strategies:
        w = _weights(strategy, r[first - lookback:first], target, estimator, rf_annual, max_weight)
        rets = np.empty(t_total - first)
        turnover_total = 0.0
        history = [(dates[first - 1].strftime("%Y-%m-%d"), w.copy())]
        for k, t in enumerate(range(first, t_total)):
            rp = float(w @ r[t])
            drifted = w * (1.0 + r[t]) / (1.0 + rp)
            if flags[t] and t < t_total - 1:
                new = _weights(strategy, r[t - lookback + 1:t + 1], target, estimator, rf_annual, max_weight)
                turnover = float(np.abs(new - drifted).sum())
                turnover_total += turnover
                rp = (1.0 + rp) * (1.0 - cost * turnover) - 1.0
                w = new
                history.append((dates[t].strftime("%Y-%m-%d"), w.copy()))
            else:
                w = drifted
            rets[k] = rp
        series = pd.Series(rets, index=dates[first:], name=STRATEGY_NAMES[strategy])
        years = len(rets) / PERIODS_PER_YEAR
        out[strategy] = {
            "name": STRATEGY_NAMES[strategy],
            "returns": series,
            "cagr": metrics.cagr(series),
            "volatility": metrics.annualized_volatility(series),
            "sharpe": metrics.sharpe_ratio(series, rf),
            "max_drawdown": metrics.max_drawdown(series)["max_drawdown"],
            "turnover": turnover_total / years if years > 0 else math.nan,
            "weights": history,
        }
    return {
        "start": dates[first].strftime("%Y-%m-%d"),
        "end": dates[-1].strftime("%Y-%m-%d"),
        "observations": t_total - first,
        "settings": {"lookback": lookback, "rebalance": rebalance, "estimator": estimator,
                     "cost_bps": cost_bps, "rf": rf, "max_weight": max_weight},
        "strategies": out,
    }

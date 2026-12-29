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
from .metrics import observed_periods_per_year
from .portfolio import _rebalance_flags

STRATEGIES = ("your_weights", "equal_weight", "min_variance", "max_sharpe", "risk_parity")
STRATEGY_NAMES = {
    "your_weights": "Your weights", "equal_weight": "Equal weight", "min_variance": "Min variance",
    "max_sharpe": "Max Sharpe", "risk_parity": "Risk parity",
}


def _weights(strategy: str, window: np.ndarray, target: np.ndarray, estimator: str, rf_annual: float,
             max_weight: float, periods_per_year: float) -> np.ndarray:
    n = window.shape[1]
    if strategy == "your_weights":
        return target.copy()
    if strategy == "equal_weight":
        return np.full(n, 1.0 / n)
    cov = covariance.estimate(window, estimator, periods_per_year)
    if strategy == "min_variance":
        return optimize.min_variance(cov, max_weight)
    if strategy == "risk_parity":
        return optimize.risk_parity(cov)
    if strategy == "max_sharpe":
        mu = window.mean(axis=0) * periods_per_year
        if mu.max() <= rf_annual:
            # No asset beat the risk-free rate in the window: the maximum Sharpe
            # ratio is not defined in a useful way, so hold the minimum-variance mix.
            return optimize.min_variance(cov, max_weight)
        return optimize.max_sharpe(mu, cov, rf_annual, max_weight)
    raise ValueError(f"Unknown strategy {strategy!r}")


def _mulberry32(seed: int):
    """The small generator used by the dashboard, so both draw the same samples."""
    state = seed & 0xFFFFFFFF

    def draw() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((state ^ (state >> 15)) * (1 | state)) & 0xFFFFFFFF
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
        return (t ^ (t >> 14)) / 4294967296

    return draw


def sharpe_bootstrap(returns: dict[str, np.ndarray], rf: float, periods_per_year: float, reference: str = "your_weights",
                     n_boot: int = 1000, block: int = 21, seed: int = 17) -> dict[str, dict]:
    """95% intervals for each rule's Sharpe ratio, and for its difference from ``reference``.

    A few years of daily returns say little about a Sharpe ratio, so two rules
    can look different by luck alone. The paired circular block bootstrap draws
    the same months for every rule (which keeps their correlation), recomputes
    the ratios 1,000 times and reads the 2.5th and 97.5th percentiles. When the
    interval of the difference contains zero, the data cannot rank the two rules.
    """
    names = list(returns)
    n = len(returns[names[0]])
    size = min(block, n)
    n_blocks = n // size
    m = n_blocks * size
    draw = _mulberry32(seed)
    starts = np.array([[int(draw() * n) for _ in range(n_blocks)] for _ in range(n_boot)])
    rf_p = metrics.per_period_rate(rf, periods_per_year)
    sharpes = {}
    for name in names:
        x = np.asarray(returns[name], dtype=float) - rf_p
        wrapped = np.concatenate([x, x[:size]])  # circular: blocks may run past the end
        c1 = np.concatenate([[0.0], np.cumsum(wrapped)])
        c2 = np.concatenate([[0.0], np.cumsum(wrapped * wrapped)])
        s1 = (c1[starts + size] - c1[starts]).sum(axis=1)
        s2 = (c2[starts + size] - c2[starts]).sum(axis=1)
        sd = np.sqrt(np.maximum(s2 - s1 * s1 / m, 0.0) / (m - 1))
        with np.errstate(divide="ignore", invalid="ignore"):
            sharpes[name] = np.where(sd > 0, s1 / m / sd, 0.0) * math.sqrt(periods_per_year)
    out = {}
    for name in names:
        low, high = np.quantile(sharpes[name], [0.025, 0.975])
        d_low, d_high = np.quantile(sharpes[name] - sharpes[reference], [0.025, 0.975]) if reference in names else (math.nan,) * 2
        out[name] = {"sharpe_low": float(low), "sharpe_high": float(high),
                     "sharpe_diff_low": float(d_low), "sharpe_diff_high": float(d_high)}
    return out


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
    ppy = observed_periods_per_year(dates)
    rf_annual = optimize.annual_rf_for_optimizer(rf, ppy)
    cost = cost_bps / 10_000
    out = {}
    for strategy in strategies:
        w = _weights(strategy, r[first - lookback:first], target, estimator, rf_annual, max_weight, ppy)
        rets = np.empty(t_total - first)
        turnover_total = 0.0
        history = [(dates[first - 1].strftime("%Y-%m-%d"), w.copy())]
        for k, t in enumerate(range(first, t_total)):
            rp = float(w @ r[t])
            drifted = w * (1.0 + r[t]) / (1.0 + rp)
            if flags[t] and t < t_total - 1:
                new = _weights(strategy, r[t - lookback + 1:t + 1], target, estimator, rf_annual, max_weight,
                               ppy)
                turnover = float(np.abs(new - drifted).sum())
                turnover_total += turnover
                rp = (1.0 + rp) * (1.0 - cost * turnover) - 1.0
                w = new
                history.append((dates[t].strftime("%Y-%m-%d"), w.copy()))
            else:
                w = drifted
            rets[k] = rp
        series = pd.Series(rets, index=dates[first:], name=STRATEGY_NAMES[strategy])
        years = len(rets) / ppy
        out[strategy] = {
            "name": STRATEGY_NAMES[strategy],
            "returns": series,
            "cagr": metrics.cagr(series, ppy),
            "volatility": metrics.annualized_volatility(series, ppy),
            "sharpe": metrics.sharpe_ratio(series, rf, ppy),
            "max_drawdown": metrics.max_drawdown(series)["max_drawdown"],
            "turnover": turnover_total / years if years > 0 else math.nan,
            "weights": history,
        }
    boot = sharpe_bootstrap({k: v["returns"].to_numpy() for k, v in out.items()}, rf, ppy)
    for key, stats in boot.items():
        out[key].update(stats)
    return {
        "start": dates[first].strftime("%Y-%m-%d"),
        "end": dates[-1].strftime("%Y-%m-%d"),
        "observations": t_total - first,
        "periods_per_year": ppy,
        "settings": {"lookback": lookback, "rebalance": rebalance, "estimator": estimator,
                     "cost_bps": cost_bps, "rf": rf, "max_weight": max_weight},
        "strategies": out,
    }

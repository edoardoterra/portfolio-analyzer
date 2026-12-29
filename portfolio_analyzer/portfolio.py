"""Portfolio construction: rebalancing, risk decomposition, rolling and calendar views."""

from __future__ import annotations

import math
from collections.abc import Mapping

import numpy as np
import pandas as pd

from .metrics import PERIODS_PER_YEAR, per_period_rate

REBALANCE_RULES = ("daily", "monthly", "quarterly", "none")


def normalize_weights(weights: Mapping[str, float], assets: list[str]) -> np.ndarray:
    """Check names and signs, then return weights in asset order, summing to 1."""
    unknown = set(weights) - set(assets)
    if unknown:
        raise ValueError(f"Unknown assets in weights: {sorted(unknown)}")
    w = np.array([float(weights.get(a, 0.0)) for a in assets])
    if np.any(w < 0):
        raise ValueError("Weights must be zero or positive (long-only).")
    total = w.sum()
    if total <= 0:
        raise ValueError("At least one weight must be positive.")
    return w / total


def _rebalance_flags(dates: pd.DatetimeIndex, rule: str) -> np.ndarray:
    """True at the close of each period where the portfolio is reset to target weights.

    'monthly' and 'quarterly' rebalance at the close of the last trading day of
    each month or quarter; 'daily' every day; 'none' never (buy and hold).
    """
    if rule not in REBALANCE_RULES:
        raise ValueError(f"rebalance must be one of {REBALANCE_RULES}")
    n = len(dates)
    if rule == "daily":
        return np.ones(n, dtype=bool)
    if rule == "none":
        return np.zeros(n, dtype=bool)
    key = dates.month if rule == "monthly" else (dates.month - 1) // 3
    key = np.asarray(key) + 100 * np.asarray(dates.year)
    flags = np.zeros(n, dtype=bool)
    flags[:-1] = key[1:] != key[:-1]
    return flags


def simulate(
    prices: pd.DataFrame, weights: Mapping[str, float], rebalance: str = "monthly"
) -> tuple[pd.Series, pd.DataFrame]:
    """Portfolio returns and the weights held at the start of each period.

    Between rebalancing dates the weights drift with prices:
    w_i <- w_i * (1 + r_i) / (1 + r_p).
    """
    assets = list(prices.columns)
    target = normalize_weights(weights, assets)
    asset_returns = prices.pct_change().iloc[1:].to_numpy()
    dates = prices.index[1:]
    flags = _rebalance_flags(dates, rebalance)

    w = target.copy()
    port = np.empty(len(asset_returns))
    held = np.empty_like(asset_returns)
    for t, r in enumerate(asset_returns):
        held[t] = w
        rp = float(w @ r)
        port[t] = rp
        w = target.copy() if flags[t] else w * (1.0 + r) / (1.0 + rp)

    returns = pd.Series(port, index=dates, name="Portfolio")
    return returns, pd.DataFrame(held, index=dates, columns=assets)


def annualized_moments(asset_returns: pd.DataFrame, periods_per_year: float = PERIODS_PER_YEAR):
    """Arithmetic mean returns and covariance matrix, both annualized."""
    mu = asset_returns.mean().to_numpy() * periods_per_year
    cov = asset_returns.cov(ddof=1).to_numpy() * periods_per_year
    return mu, cov


def risk_contributions(weights: np.ndarray, cov: np.ndarray) -> dict:
    """Split portfolio volatility into the part each asset is responsible for.

    marginal_i = (Σw)_i / σ_p ; contribution_i = w_i * marginal_i ; they sum to σ_p.
    """
    sigma = math.sqrt(float(weights @ cov @ weights))
    marginal = cov @ weights / sigma
    contrib = weights * marginal
    return {
        "volatility": sigma,
        "marginal": marginal,
        "contribution": contrib,
        "percent": contrib / sigma,
    }


def diversification_ratio(weights: np.ndarray, cov: np.ndarray) -> float:
    """Weighted average of asset volatilities divided by portfolio volatility (≥ 1)."""
    return float(weights @ np.sqrt(np.diag(cov)) / math.sqrt(weights @ cov @ weights))


def rolling_volatility(returns: pd.Series, window: int, periods_per_year: float = PERIODS_PER_YEAR) -> pd.Series:
    return returns.rolling(window).std(ddof=1).iloc[window - 1:] * math.sqrt(periods_per_year)


def rolling_sharpe(
    returns: pd.Series, window: int, rf: float = 0.0, periods_per_year: float = PERIODS_PER_YEAR
) -> pd.Series:
    excess = returns - per_period_rate(rf, periods_per_year)
    roll = excess.rolling(window)
    return (roll.mean() / roll.std(ddof=1) * math.sqrt(periods_per_year)).iloc[window - 1:]


def rolling_beta(returns: pd.Series, benchmark: pd.Series, window: int) -> pd.Series:
    cov = returns.rolling(window).cov(benchmark)
    var = benchmark.rolling(window).var(ddof=1)
    return (cov / var).iloc[window - 1:]


def monthly_returns(returns: pd.Series) -> pd.DataFrame:
    """Compounded return of each calendar month (rows: years, columns: 1..12) plus the year."""
    grouped = (1.0 + returns).groupby([returns.index.year, returns.index.month]).prod() - 1.0
    table = grouped.unstack()
    table = table.reindex(columns=range(1, 13))
    yearly = (1.0 + returns).groupby(returns.index.year).prod() - 1.0
    table["Year"] = yearly
    table.index.name = "Year"
    return table

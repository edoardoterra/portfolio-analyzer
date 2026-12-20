"""Performance and risk metrics for a series of periodic simple returns.

Conventions used everywhere in this package (and mirrored in docs/js/engine.js):

* ``periods_per_year`` (P) is 252 for daily data.
* The annual risk-free rate ``rf`` is turned into a per-period rate
  ``rf_p = (1 + rf) ** (1 / P) - 1``.
* Standard deviations use the sample estimator (ddof = 1).
* Skewness and kurtosis use population moments (no small-sample correction).
* Quantiles use linear interpolation (NumPy's default, "type 7").
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
from scipy.stats import norm

PERIODS_PER_YEAR = 252


def per_period_rate(rf: float, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    return (1.0 + rf) ** (1.0 / periods_per_year) - 1.0


def wealth_index(returns: pd.Series) -> np.ndarray:
    """Value of 1 unit invested: W_0 = 1, W_t = W_{t-1} * (1 + r_t)."""
    return np.concatenate([[1.0], np.cumprod(1.0 + returns.to_numpy())])


def cagr(returns: pd.Series, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    """Compound annual growth rate: (prod(1 + r)) ** (P / n) - 1."""
    growth = float(np.prod(1.0 + returns.to_numpy()))
    return growth ** (periods_per_year / len(returns)) - 1.0


def total_return(returns: pd.Series) -> float:
    return float(np.prod(1.0 + returns.to_numpy())) - 1.0


def annualized_volatility(returns: pd.Series, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    return float(np.std(returns.to_numpy(), ddof=1)) * math.sqrt(periods_per_year)


def sharpe_ratio(returns: pd.Series, rf: float = 0.0, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    """Annualized mean excess return divided by annualized volatility."""
    excess = returns.to_numpy() - per_period_rate(rf, periods_per_year)
    sd = np.std(excess, ddof=1)
    return float(np.mean(excess) / sd * math.sqrt(periods_per_year)) if sd > 0 else float("nan")


def sortino_ratio(returns: pd.Series, rf: float = 0.0, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    """Like Sharpe, but the denominator only counts returns below the risk-free rate."""
    excess = returns.to_numpy() - per_period_rate(rf, periods_per_year)
    downside = math.sqrt(float(np.mean(np.minimum(excess, 0.0) ** 2)))
    return float(np.mean(excess) / downside * math.sqrt(periods_per_year)) if downside > 0 else float("nan")


def drawdown_series(returns: pd.Series) -> np.ndarray:
    """Drawdown after each period: W_t / max(W_0..W_t) - 1, with W_0 = 1."""
    wealth = wealth_index(returns)
    return wealth / np.maximum.accumulate(wealth) - 1.0


def max_drawdown(returns: pd.Series, start_date=None) -> dict:
    """Largest peak-to-trough fall, with the dates of peak, trough and recovery.

    Position 0 of the wealth path is the start, before the first return: its
    date is ``start_date`` (the date of the first price), if given.
    """
    wealth = wealth_index(returns)
    peaks = np.maximum.accumulate(wealth)
    dd = wealth / peaks - 1.0
    trough = int(np.argmin(dd))
    peak = int(np.argmax(wealth[: trough + 1]))
    recovery = None
    after = np.nonzero(wealth[trough:] >= wealth[peak])[0]
    if trough > 0 and len(after):
        recovery = trough + int(after[0])

    dates = _wealth_dates(returns, start_date)
    return {
        "max_drawdown": float(dd[trough]),
        "peak": dates[peak],
        "trough": dates[trough],
        "recovery": dates[recovery] if recovery is not None else None,
        "periods_to_trough": trough - peak,
        "periods_to_recovery": (recovery - trough) if recovery is not None else None,
    }


def _wealth_dates(returns: pd.Series, start_date) -> list:
    labels = [start_date] + list(returns.index)
    return [d.strftime("%Y-%m-%d") if hasattr(d, "strftime") else d for d in labels]


def calmar_ratio(returns: pd.Series, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    mdd = max_drawdown(returns)["max_drawdown"]
    return cagr(returns, periods_per_year) / abs(mdd) if mdd < 0 else float("nan")


def skewness(returns: pd.Series) -> float:
    x = returns.to_numpy()
    d = x - x.mean()
    m2 = np.mean(d**2)
    return float(np.mean(d**3) / m2**1.5) if m2 > 0 else float("nan")


def excess_kurtosis(returns: pd.Series) -> float:
    x = returns.to_numpy()
    d = x - x.mean()
    m2 = np.mean(d**2)
    return float(np.mean(d**4) / m2**2 - 3.0) if m2 > 0 else float("nan")


def var_historical(returns: pd.Series, level: float = 0.95) -> float:
    """Loss not exceeded with probability ``level``, from the empirical distribution."""
    return float(-np.quantile(returns.to_numpy(), 1.0 - level))


def cvar_historical(returns: pd.Series, level: float = 0.95) -> float:
    """Average loss on the periods at or beyond the historical VaR (Expected Shortfall)."""
    x = returns.to_numpy()
    q = np.quantile(x, 1.0 - level)
    return float(-x[x <= q].mean())


def var_gaussian(returns: pd.Series, level: float = 0.95) -> float:
    x = returns.to_numpy()
    z = norm.ppf(1.0 - level)
    return float(-(x.mean() + z * x.std(ddof=1)))


def var_cornish_fisher(returns: pd.Series, level: float = 0.95) -> float:
    """Gaussian VaR with the quantile adjusted for skewness and excess kurtosis."""
    x = returns.to_numpy()
    z = norm.ppf(1.0 - level)
    s, k = skewness(returns), excess_kurtosis(returns)
    z_cf = z + (z**2 - 1) * s / 6 + (z**3 - 3 * z) * k / 24 - (2 * z**3 - 5 * z) * s**2 / 36
    return float(-(x.mean() + z_cf * x.std(ddof=1)))


def benchmark_stats(
    returns: pd.Series, benchmark: pd.Series, rf: float = 0.0, periods_per_year: int = PERIODS_PER_YEAR
) -> dict:
    """Beta, Jensen's alpha, correlation, tracking error and information ratio."""
    rp, rb = returns.to_numpy(), benchmark.to_numpy()
    rf_p = per_period_rate(rf, periods_per_year)
    cov = np.cov(rp, rb, ddof=1)
    beta = cov[0, 1] / cov[1, 1]
    alpha = (np.mean(rp - rf_p) - beta * np.mean(rb - rf_p)) * periods_per_year
    active = rp - rb
    te = np.std(active, ddof=1) * math.sqrt(periods_per_year)
    return {
        "beta": float(beta),
        "alpha": float(alpha),
        "correlation": float(np.corrcoef(rp, rb)[0, 1]),
        "tracking_error": float(te),
        "information_ratio": float(np.mean(active) * periods_per_year / te) if te > 0 else float("nan"),
    }


def summary(
    returns: pd.Series,
    rf: float = 0.0,
    level: float = 0.95,
    periods_per_year: int = PERIODS_PER_YEAR,
) -> dict:
    """Every single-series metric in one dictionary."""
    x = returns.to_numpy()
    mdd = max_drawdown(returns)["max_drawdown"]
    growth = cagr(returns, periods_per_year)
    return {
        "total_return": total_return(returns),
        "cagr": growth,
        "volatility": annualized_volatility(returns, periods_per_year),
        "sharpe": sharpe_ratio(returns, rf, periods_per_year),
        "sortino": sortino_ratio(returns, rf, periods_per_year),
        "max_drawdown": mdd,
        "calmar": growth / abs(mdd) if mdd < 0 else float("nan"),
        "var_historical": var_historical(returns, level),
        "cvar_historical": cvar_historical(returns, level),
        "var_gaussian": var_gaussian(returns, level),
        "var_cornish_fisher": var_cornish_fisher(returns, level),
        "skewness": skewness(returns),
        "excess_kurtosis": excess_kurtosis(returns),
        "best_period": float(x.max()),
        "worst_period": float(x.min()),
        "hit_rate": float(np.mean(x > 0)),
    }

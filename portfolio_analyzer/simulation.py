"""Monte Carlo projection of future portfolio value."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .metrics import PERIODS_PER_YEAR

PERCENTILES = (5, 25, 50, 75, 95)


def bootstrap_paths(
    returns: pd.Series,
    years: float = 5,
    n_paths: int = 2000,
    seed: int = 0,
    block: int = 1,
    periods_per_year: float = PERIODS_PER_YEAR,
    expected_return: float | None = None,
    monthly_contribution: float = 0.0,
) -> np.ndarray:
    """Resample historical returns to build ``n_paths`` future wealth paths.

    With ``block > 1`` consecutive blocks of returns are drawn (block bootstrap),
    which keeps part of the short-term dependence such as volatility clusters.
    ``expected_return`` replaces the sample's own growth rate: every daily
    growth factor is multiplied by the same constant, so the resampled history
    compounds at that rate while its ups, downs and tails stay the same.
    Without it the projection silently assumes the past average repeats.
    ``monthly_contribution`` is money added at the end of every month, as a
    fraction of the starting amount (0.02 = 200 a month on 10,000).

    Returns an array of shape (n_paths, steps + 1) starting at 1.
    """
    x = returns.to_numpy()
    if expected_return is not None:
        growth = float(np.exp(np.mean(np.log1p(x))))
        x = (1.0 + x) * ((1.0 + expected_return) ** (1.0 / periods_per_year) / growth) - 1.0
    steps = int(round(years * periods_per_year))
    rng = np.random.default_rng(seed)
    if block <= 1:
        draws = x[rng.integers(0, len(x), size=(n_paths, steps))]
    else:
        n_blocks = -(-steps // block)
        starts = rng.integers(0, len(x) - block + 1, size=(n_paths, n_blocks))
        idx = (starts[:, :, None] + np.arange(block)).reshape(n_paths, -1)[:, :steps]
        draws = x[idx]
    wealth = np.cumprod(1.0 + draws, axis=1)
    if monthly_contribution:
        # Each deposit grows from its own day on: wealth = growth x (1 + sum of deposit / growth so far).
        wealth = wealth * (1.0 + np.cumsum(monthly_contribution * month_ends(steps, periods_per_year) / wealth, axis=1))
    return np.hstack([np.ones((n_paths, 1)), wealth])


def month_ends(steps: int, periods_per_year: float = PERIODS_PER_YEAR) -> np.ndarray:
    """1.0 on the steps that end a month (12 a year), 0.0 on the others."""
    months = int(round(steps * 12 / periods_per_year))
    ends = np.floor(np.arange(1, months + 1) * periods_per_year / 12 + 0.5).astype(int)
    out = np.zeros(steps)
    np.add.at(out, np.clip(ends, 1, steps) - 1, 1.0)
    return out


def fan(paths: np.ndarray, percentiles=PERCENTILES, invested: float = 1.0) -> dict:
    """Percentile bands across paths at every step, plus terminal-value statistics.

    ``invested`` is everything paid in, deposits included, in units of the starting amount.
    """
    bands = {p: np.percentile(paths, p, axis=0) for p in percentiles}
    terminal = paths[:, -1]
    return {
        "bands": bands,
        "prob_loss": float(np.mean(terminal < invested)),
        "median_terminal": float(np.median(terminal)),
    }

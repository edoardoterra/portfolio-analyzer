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
) -> np.ndarray:
    """Resample historical returns to build ``n_paths`` future wealth paths.

    With ``block > 1`` consecutive blocks of returns are drawn (block bootstrap),
    which keeps part of the short-term dependence such as volatility clusters.
    ``expected_return`` replaces the sample's own growth rate: every daily
    growth factor is multiplied by the same constant, so the resampled history
    compounds at that rate while its ups, downs and tails stay the same.
    Without it the projection silently assumes the past average repeats.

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
    return np.hstack([np.ones((n_paths, 1)), wealth])


def fan(paths: np.ndarray, percentiles=PERCENTILES) -> dict:
    """Percentile bands across paths at every step, plus terminal-value statistics."""
    bands = {p: np.percentile(paths, p, axis=0) for p in percentiles}
    terminal = paths[:, -1]
    return {
        "bands": bands,
        "prob_loss": float(np.mean(terminal < 1.0)),
        "median_terminal": float(np.median(terminal)),
    }

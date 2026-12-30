"""A savings plan on real history: an amount at the start and, if wanted, a deposit every month.

Mirrored in docs/js/engine.js (`plan`, `yearlyReturn`).
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def deposit_days(dates) -> np.ndarray:
    """True on the first trading day of every month after the first one."""
    month = pd.DatetimeIndex(pd.to_datetime(list(dates))).to_period("M")
    return np.concatenate([[False], np.asarray(month[1:] != month[:-1])])


def plan(wealth, dates, amount: float, monthly: float = 0.0, level=None) -> dict:
    """Value of the plan and money paid in, day by day.

    ``wealth`` is the growth of 1 from the first date. A deposit buys at the close
    of its day, so it earns from the next one. With ``level`` (see
    ``inflation.price_level``) everything is in the money of the latest month: the
    plan is the same, only the unit of measure changes.
    """
    w = np.asarray(wealth, dtype=float)
    flows = np.where(deposit_days(dates), float(monthly), 0.0)
    flows[0] = amount
    value = w * np.cumsum(flows / w)
    if level is not None:
        value, flows = value / np.asarray(level), flows / np.asarray(level)
    return {"value": value, "paid": np.cumsum(flows), "flows": flows}


def yearly_return(flows, dates, final: float) -> float:
    """The constant yearly rate at which the deposits would have become ``final`` (money-weighted)."""
    flows = np.asarray(flows, dtype=float)
    days = np.array([pd.Timestamp(d).toordinal() for d in dates], dtype=float)
    years = (days[-1] - days) / 365.25
    if final <= 0 or years[0] <= 0:
        return float("nan")
    lo, hi = -0.9999, 100.0
    for _ in range(200):
        mid = (lo + hi) / 2
        if float(np.sum(flows * (1 + mid) ** years)) < final:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2

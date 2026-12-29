"""Loading and validating price data."""

from __future__ import annotations

from os import PathLike
from typing import IO

import numpy as np
import pandas as pd

MAX_ASSETS = 12


class DataError(ValueError):
    """Raised when a price file cannot be used for analysis."""


def load_prices(
    source: str | PathLike | IO[str],
    start: str | None = None,
    end: str | None = None,
) -> pd.DataFrame:
    """Read a wide CSV of prices: a date column first, then one column per asset.

    Rows with a missing price in any column are dropped, so every asset is
    compared over the same dates. Prices must be strictly positive.
    """
    try:
        frame = pd.read_csv(source, sep=None, engine="python")
    except Exception as exc:  # pandas raises several exception types here
        raise DataError(f"Could not read the CSV file: {exc}") from exc

    if frame.shape[1] < 2:
        raise DataError("The file needs a date column followed by at least one price column.")

    date_col = frame.columns[0]
    raw = frame[date_col].astype(str).str.strip()
    iso = raw.str.fullmatch(r"\d{4}-\d{2}-\d{2}")
    dates = pd.to_datetime(raw.where(iso), format="%Y-%m-%d", errors="coerce")
    if dates.isna().any():
        bad = frame.loc[dates.isna(), date_col].iloc[0]
        raise DataError(f"Unreadable date: {bad!r}. Use the YYYY-MM-DD format.")

    prices = frame.drop(columns=date_col).apply(pd.to_numeric, errors="coerce")
    prices.index = pd.DatetimeIndex(dates, name="Date")
    prices.columns = [str(c).strip() for c in prices.columns]

    if prices.columns.duplicated().any():
        raise DataError("Asset names must be unique.")
    if len(prices.columns) > MAX_ASSETS:
        raise DataError(f"At most {MAX_ASSETS} assets are supported, found {len(prices.columns)}.")

    prices = prices.sort_index()
    if prices.index.duplicated().any():
        raise DataError("Each date must appear only once.")
    prices = prices.dropna(how="any")

    if start is not None:
        prices = prices.loc[pd.Timestamp(start):]
    if end is not None:
        prices = prices.loc[: pd.Timestamp(end)]

    if len(prices) < 3:
        raise DataError("At least 3 dates with a price for every asset are needed.")
    if not np.all(prices.to_numpy() > 0):
        raise DataError("All prices must be greater than zero.")
    return prices.astype(float)


def simple_returns(prices: pd.DataFrame | pd.Series) -> pd.DataFrame | pd.Series:
    """Period-over-period simple returns, P_t / P_{t-1} - 1 (first row dropped)."""
    return prices.pct_change().iloc[1:]

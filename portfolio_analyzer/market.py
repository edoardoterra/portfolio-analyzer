"""Market data: the tracked universe, downloads from Yahoo Finance, currency conversion.

The GitHub workflow (.github/workflows/update-data.yml) runs ``update()`` several
times a day and publishes the result on the ``data`` branch:

    manifest.json            every asset with its latest quote, intraday sparkline and data checks
    history/<SYMBOL>.json    daily close and adjusted close since 2000 (or the first trading day)
    custom.json              tickers added through the "Request a ticker" issue form
    factors/<region>.json    Fama-French daily factors (see factors.py)

The web dashboard reads those files every time it is opened. Downloads go
through a small ``provider`` object so the logic can be tested without network.
"""

from __future__ import annotations

import json
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

UNIVERSE_PATH = Path(__file__).resolve().parent / "data" / "universe.json"
META_KEYS = (
    "currency", "exchangeName", "fullExchangeName", "instrumentType", "longName", "shortName",
    "exchangeTimezoneName", "regularMarketPrice", "regularMarketTime", "previousClose", "currentTradingPeriod",
)
SPARK_POINTS = 96
HISTORY_START = "2000-01-01"  # long enough for the dot-com and 2008 stress scenarios
HISTORY_VERSION = 2  # bump to force every history to be downloaded again
HISTORY_KEYS = ("history_fetched_at", "history_start", "history_version", "first_date", "last_date", "points", "quality")
MAX_CUSTOM = 100  # cap on tickers added through issue requests
SYMBOL_RE = re.compile(r"^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$")
MOVE_LIMIT = {"crypto": 0.5, "fx": 0.1, "^VIX": 1.5}  # by type or symbol; 0.35 for everything else

# --------------------------------------------------------------------------- #
# Universe and file names
# --------------------------------------------------------------------------- #


def load_universe(path: Path = UNIVERSE_PATH) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def file_name(symbol: str) -> str:
    """Safe file name for a ticker: ^GSPC -> _GSPC.json, EURUSD=X -> EURUSD_X.json."""
    return re.sub(r"[^A-Za-z0-9.\-]", "_", symbol) + ".json"


def _sig(x: float, digits: int = 7) -> float:
    """Round to significant digits: keeps files small without losing return precision."""
    return float(f"{x:.{digits}g}")


def _iso(value) -> str | None:
    """Unix seconds or a pandas Timestamp to an ISO 8601 UTC string."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        ts = pd.Timestamp(value, unit="s", tz="UTC")
    else:
        ts = pd.Timestamp(value)
        ts = ts.tz_localize("UTC") if ts.tzinfo is None else ts.tz_convert("UTC")
    return ts.strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------------------------------- #
# Provider
# --------------------------------------------------------------------------- #


class YahooProvider:
    """Thin wrapper around yfinance (imported only when used)."""

    def __init__(self):
        import yfinance as yf  # optional dependency: pip install "portfolio-analyzer[live]"
        self.yf = yf

    def history(self, symbol: str, period: str, interval: str) -> tuple[pd.DataFrame, dict]:
        ticker = self.yf.Ticker(symbol)
        frame = ticker.history(period=period, interval=interval, auto_adjust=False, actions=False, raise_errors=True)
        meta = ticker.history_metadata
        # Read only the keys we need: some keys are lazy and would trigger extra requests.
        return frame, {k: meta.get(k) for k in META_KEYS}


def _with_retries(fn, sleep=time.sleep, attempts: int = 3, waits=(2, 6)):
    last: Exception = RuntimeError("no attempt made")
    for i in range(attempts):
        try:
            return fn()
        except Exception as exc:  # network errors, rate limits, empty responses
            last = exc
            if i < attempts - 1:
                sleep(waits[min(i, len(waits) - 1)])
    raise last


# --------------------------------------------------------------------------- #
# Payloads
# --------------------------------------------------------------------------- #


def history_payload(symbol: str, frame: pd.DataFrame, meta: dict, fetched_at: str | None, start: str | None = None) -> dict:
    """Daily close and adjusted close by local exchange date (one row per date), from ``start`` on."""
    if frame is None or frame.empty or "Close" not in frame:
        raise ValueError(f"No daily prices for {symbol}")
    df = frame.dropna(subset=["Close"])
    df = df[df["Close"] > 0]
    if start:
        df = df[[d.strftime("%Y-%m-%d") >= start for d in df.index]]
    adj = df["Adj Close"] if "Adj Close" in df else df["Close"]
    adj = adj.fillna(df["Close"])
    # Yahoo's dividend adjustment can turn very old prices negative: those rows are unusable.
    bad = (adj <= 0).to_numpy()
    df, adj = df[~bad], adj[~bad]
    dates = pd.Index([d.strftime("%Y-%m-%d") for d in df.index])
    keep = ~dates.duplicated(keep="last")
    if keep.sum() < 2:
        raise ValueError(f"Not enough daily prices for {symbol}")
    return {
        "symbol": symbol,
        "currency": meta.get("currency"),
        "dropped": int(bad.sum()),
        "fetched_at": fetched_at,
        "dates": list(dates[keep]),
        "close": [_sig(v) for v in df["Close"].to_numpy()[keep]],
        "adjclose": [_sig(v) for v in adj.to_numpy()[keep]],
    }


def quality_flags(payload: dict, kind: str, now: datetime) -> list[str]:
    """Plain-language warnings about a price history: suspicious jumps, frozen prices, stale data."""
    adj = np.asarray(payload["adjclose"], dtype=float)
    dates = payload["dates"]
    flags = []
    if payload.get("dropped"):
        flags.append(f"{payload['dropped']} early days with a negative adjusted price were removed")
    if len(adj) > 2:
        r = adj[1:] / adj[:-1] - 1.0
        limit = MOVE_LIMIT.get(payload.get("symbol", ""), MOVE_LIMIT.get(kind, 0.35))
        # A bad tick jumps and comes back the next day; a real crash or rally does not.
        spikes = [i for i in range(len(r) - 1)
                  if abs(r[i]) > limit and abs(r[i + 1]) > limit / 2 and np.sign(r[i]) != np.sign(r[i + 1])]
        for i in spikes[-3:]:
            flags.append(f"Price spike of {r[i]:+.0%} on {dates[i + 1]} that reverses the next day: possibly a bad price")
        recent = adj[-250:]
        run = longest = 0
        for i in range(1, len(recent)):
            run = run + 1 if recent[i] == recent[i - 1] else 0
            longest = max(longest, run)
        if longest >= 10:
            flags.append(f"Price unchanged for {longest} days in a row in the last year")
    age = (now.date() - datetime.fromisoformat(dates[-1]).date()).days
    if age > (3 if kind == "crypto" else 7):
        flags.append(f"No new daily price since {dates[-1]}")
    return flags


def load_custom(out_dir: Path) -> list[dict]:
    """Tickers added through issue requests (stored on the data branch)."""
    return (_read_json(Path(out_dir) / "custom.json") or {}).get("assets", [])


def merge_universe(universe: dict, custom: list[dict]) -> dict:
    known = {a["symbol"] for a in universe["assets"]}
    extra = [a for a in custom if a["symbol"] not in known]
    return {**universe, "assets": universe["assets"] + extra}


def _market_open(meta: dict, now: datetime) -> bool | None:
    period = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    start, end = period.get("start"), period.get("end")
    if start is None or end is None:
        return None

    def to_ts(v):
        return pd.Timestamp(v, unit="s", tz="UTC") if isinstance(v, (int, float)) else pd.Timestamp(v).tz_convert("UTC")

    return bool(to_ts(start) <= pd.Timestamp(now) <= to_ts(end))


def quote_payload(frame: pd.DataFrame, meta: dict, now: datetime) -> dict:
    """Latest price, change against the previous session's close, and an intraday sparkline."""
    if frame is None or frame.empty or "Close" not in frame:
        raise ValueError("No intraday prices")
    df = frame.dropna(subset=["Close"])
    days = np.array([d.date() for d in df.index])
    session = days[-1]
    today, before = df[days == session], df[days < session]
    closes = today["Close"].to_numpy()
    step = max(1, math.ceil(len(closes) / SPARK_POINTS))
    spark = list(closes[::step])
    if spark[-1] != closes[-1]:
        spark.append(closes[-1])

    price = meta.get("regularMarketPrice") or float(closes[-1])
    prev = float(before["Close"].iloc[-1]) if len(before) else meta.get("previousClose")
    return {
        "price": _sig(float(price)),
        "time": _iso(meta.get("regularMarketTime")) or _iso(today.index[-1]),
        "session": session.isoformat(),
        "prev_close": _sig(float(prev)) if prev else None,
        "change": (float(price) / float(prev) - 1.0) if prev else None,
        "market_open": _market_open(meta, now),
        "spark": [_sig(float(v), 6) for v in spark],
    }


# --------------------------------------------------------------------------- #
# Update
# --------------------------------------------------------------------------- #


def _read_json(path: Path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    tmp.replace(path)


def update(
    out_dir: Path,
    provider=None,
    universe: dict | None = None,
    now: datetime | None = None,
    history_max_age_hours: float = 18,
    workers: int = 4,
    sleep=time.sleep,
) -> dict:
    """Refresh quotes for every asset and daily history when it is older than the limit.

    Assets that fail keep their previous data and are marked "stale". The
    manifest is written only if at least one asset succeeded, so a full outage
    at the source never replaces good data with empty data.
    """
    out_dir = Path(out_dir)
    provider = provider or YahooProvider()
    universe = universe or load_universe()
    now = now or datetime.now(timezone.utc)
    stamp = _iso(now)
    previous = {a["symbol"]: a for a in (_read_json(out_dir / "manifest.json") or {}).get("assets", [])}

    def refresh(asset: dict) -> dict:
        sym = asset["symbol"]
        entry = {k: asset[k] for k in ("symbol", "name", "category", "currency", "type")}
        entry["file"] = "history/" + file_name(sym)
        old = previous.get(sym, {})
        errors = []

        # Daily history, at most once every `history_max_age_hours`.
        hist_path = out_dir / entry["file"]
        fetched = old.get("history_fetched_at")
        fresh = fetched and hist_path.exists() and old.get("history_start") == HISTORY_START and \
            old.get("history_version") == HISTORY_VERSION and (
            now - datetime.fromisoformat(fetched.replace("Z", "+00:00")) < timedelta(hours=history_max_age_hours))
        if fresh:
            for k in HISTORY_KEYS:
                if k in old:
                    entry[k] = old[k]
        else:
            try:
                frame, meta = _with_retries(lambda: provider.history(sym, "max", "1d"), sleep)
                payload = history_payload(sym, frame, meta, stamp, start=HISTORY_START)
                if payload["currency"] and payload["currency"] != asset["currency"]:
                    entry["currency"] = payload["currency"]  # trust the exchange over the universe file
                payload["currency"] = entry["currency"]
                _write_json(hist_path, payload)
                entry.update(history_fetched_at=stamp, history_start=HISTORY_START, history_version=HISTORY_VERSION,
                             first_date=payload["dates"][0],
                             last_date=payload["dates"][-1], points=len(payload["dates"]),
                             quality=quality_flags(payload, asset["type"], now))
            except Exception as exc:
                errors.append(f"history: {exc}")
                for k in HISTORY_KEYS:
                    if k in old:
                        entry[k] = old[k]

        # Latest quote and intraday sparkline, every run.
        try:
            frame, meta = _with_retries(lambda: provider.history(sym, "5d", "5m"), sleep)
            entry["quote"] = quote_payload(frame, meta, now)
        except Exception as exc:
            errors.append(f"quote: {exc}")
            if "quote" in old:
                entry["quote"] = old["quote"]

        has_history = hist_path.exists() and "points" in entry
        entry["status"] = "ok" if not errors else ("stale" if has_history else "error")
        if errors:
            entry["errors"] = errors
        return entry

    with ThreadPoolExecutor(max_workers=workers) as pool:
        assets = list(pool.map(refresh, universe["assets"]))

    counts = {s: sum(a["status"] == s for a in assets) for s in ("ok", "stale", "error")}
    manifest = {
        "updated_at": stamp,
        "source": "Yahoo Finance via yfinance",
        "simulated": False,
        "counts": counts,
        "fx_usd_per": universe["fx_usd_per"],
        "featured": universe["featured"],
        "default_portfolio": universe["default_portfolio"],
        "default_benchmark": universe["default_benchmark"],
        "assets": assets,
    }
    if counts["ok"] > 0:
        _write_json(out_dir / "manifest.json", manifest)
    return manifest


# --------------------------------------------------------------------------- #
# Simulated dataset (offline development and tests)
# --------------------------------------------------------------------------- #


_PROFILE = {  # annual drift, volatility, loading on a common market factor
    "Indices": (0.07, 0.17, 0.9), "US ETFs": (0.08, 0.17, 0.9), "Sector ETFs": (0.08, 0.22, 0.8),
    "Factor ETFs": (0.08, 0.16, 0.9), "Bond ETFs": (0.03, 0.07, -0.1), "Real assets": (0.04, 0.18, 0.2),
    "European ETFs": (0.07, 0.17, 0.85), "US stocks": (0.10, 0.30, 0.7), "European stocks": (0.07, 0.25, 0.7),
    "Italian stocks": (0.07, 0.27, 0.7), "Asian stocks": (0.06, 0.28, 0.6), "Currencies": (0.0, 0.08, 0.1),
    "Crypto": (0.25, 0.65, 0.4),
}
# Market falls placed on the dates of the stress scenarios, so that simulated charts look like history.
_SIMULATED_FALLS = [
    ("2000-03-24", "2002-10-09", -0.45), ("2007-10-09", "2009-03-09", -0.52), ("2011-04-29", "2011-10-03", -0.18),
    ("2013-05-21", "2013-06-24", -0.05), ("2015-08-17", "2016-02-11", -0.13), ("2018-01-26", "2018-02-08", -0.09),
    ("2018-09-20", "2018-12-24", -0.18), ("2020-02-19", "2020-03-23", -0.33), ("2022-01-03", "2022-10-12", -0.24),
    ("2024-07-16", "2024-08-05", -0.08), ("2025-04-02", "2025-04-08", -0.11),
]
_LEVEL = {"Currencies": 1.1, "Indices": 5000, "Crypto": 30000}


def simulate_dataset(out_dir: Path, universe: dict | None = None, now: datetime | None = None, seed: int = 7) -> dict:
    """Write a manifest and history files in the live format, filled with SIMULATED prices."""
    out_dir = Path(out_dir)
    universe = universe or load_universe()
    now = now or datetime.now(timezone.utc)
    rng = np.random.default_rng(seed)
    end = pd.Timestamp(now.date())
    business = pd.bdate_range(HISTORY_START, end)
    calendar = pd.date_range(HISTORY_START, end)
    market = rng.standard_normal(len(calendar))
    calm = np.ones(len(calendar), dtype=bool)
    daily = 0.17 / math.sqrt(252)
    for a, b, fall in _SIMULATED_FALLS:
        inside = np.asarray((calendar > a) & (calendar <= b))
        calm &= ~inside
        shocks = market[inside] * 1.7  # more volatile, and losing ``fall`` for a fund that tracks the market
        market[inside] = shocks - shocks.mean() + math.log1p(fall) / (inside.sum() * 5 / 7) / daily
    market[calm] -= market.sum() / calm.sum()  # the rallies in between make up for it
    stamp = _iso(now)
    assets = []
    for asset in universe["assets"]:
        mu, sigma, beta = _PROFILE[asset["category"]]
        dates = calendar if asset["type"] == "crypto" else business
        idx = calendar.get_indexer(dates)
        z = beta * market[idx] + math.sqrt(max(1e-6, 1 - beta**2)) * rng.standard_normal(len(dates))
        dt = 1 / 252
        log_r = (mu - 0.5 * sigma**2) * dt + sigma * math.sqrt(dt) * z
        level = _LEVEL.get(asset["category"], 100) * rng.uniform(0.5, 1.5)
        prices = level * np.exp(np.concatenate([[0], np.cumsum(log_r[1:])]))
        hist = {"symbol": asset["symbol"], "currency": asset["currency"], "fetched_at": stamp,
                "dates": [d.strftime("%Y-%m-%d") for d in dates],
                "close": [_sig(p) for p in prices], "adjclose": [_sig(p) for p in prices]}
        entry = {k: asset[k] for k in ("symbol", "name", "category", "currency", "type")}
        entry["file"] = "history/" + file_name(asset["symbol"])
        _write_json(out_dir / entry["file"], hist)
        spark = prices[-1] * np.exp(np.cumsum(rng.standard_normal(78) * sigma / math.sqrt(252 * 78)))
        entry.update(history_fetched_at=stamp, history_start=HISTORY_START, first_date=hist["dates"][0],
                     last_date=hist["dates"][-1], points=len(dates), status="ok", quality=[],
                     quote={"price": _sig(spark[-1]), "time": stamp, "session": hist["dates"][-1],
                            "prev_close": _sig(prices[-2]), "change": float(spark[-1] / prices[-2] - 1),
                            "market_open": asset["type"] == "crypto", "spark": [_sig(v, 6) for v in spark]})
        assets.append(entry)
    manifest = {"updated_at": stamp, "source": "SIMULATED prices for development (not market data)",
                "simulated": True, "counts": {"ok": len(assets), "stale": 0, "error": 0},
                "fx_usd_per": universe["fx_usd_per"], "featured": universe["featured"],
                "default_portfolio": universe["default_portfolio"],
                "default_benchmark": universe["default_benchmark"], "assets": assets}
    _write_json(out_dir / "manifest.json", manifest)
    return manifest


# --------------------------------------------------------------------------- #
# Currency conversion and alignment (mirrored in docs/js/engine.js)
# --------------------------------------------------------------------------- #


def usd_per_unit(fx_histories: dict[str, pd.Series], fx_config: dict) -> dict[str, pd.Series]:
    """USD value of one unit of each currency, from the FX price series."""
    out = {}
    for cur, cfg in fx_config.items():
        s = fx_histories.get(cfg["symbol"])
        if s is not None:
            out[cur] = 1.0 / s if cfg["invert"] else s
    return out


def _usd_factor(currency: str, usd_per: dict[str, pd.Series]):
    if currency == "USD":
        return 1.0
    if currency == "GBp":
        return _usd_factor("GBP", usd_per) / 100.0
    if currency not in usd_per:
        raise ValueError(f"No exchange rate available for {currency}")
    return usd_per[currency]


def convert_to_base(prices: pd.Series, currency: str, base: str | None, usd_per: dict[str, pd.Series]) -> pd.Series:
    """Express a price series in the base currency.

    factor_t = USD per unit of the price currency / USD per unit of the base
    currency, using the latest exchange rate on or before each date (forward
    fill). Dates before the first available rate are dropped. ``base=None``
    keeps the local currency.
    """
    if base is None or base == currency:
        return prices

    def on_price_dates(x):
        # Each rate is forward-filled onto the price dates *before* the two are
        # combined: dividing two series with different dates would leave gaps.
        if not isinstance(x, pd.Series):
            return x
        x = x.sort_index()
        return x.reindex(x.index.union(prices.index)).ffill().reindex(prices.index)

    factor = on_price_dates(_usd_factor(currency, usd_per)) / on_price_dates(_usd_factor(base, usd_per))
    out = prices * factor
    return out.dropna() if isinstance(out, pd.Series) else out


def align(series: dict[str, pd.Series]) -> pd.DataFrame:
    """Inner join on dates: keep only dates where every series has a price."""
    return pd.concat(series, axis=1, join="inner").dropna().sort_index()


def history_series(payload: dict, adjusted: bool = True) -> pd.Series:
    values = payload["adjclose" if adjusted else "close"]
    return pd.Series(values, index=pd.DatetimeIndex(payload["dates"]), name=payload["symbol"], dtype=float)


def prices_from_yahoo(
    symbols: list[str], period: str = "5y", base: str | None = None, provider=None, universe: dict | None = None
) -> pd.DataFrame:
    """Download daily adjusted prices for any Yahoo tickers and return an aligned price table."""
    provider = provider or YahooProvider()
    universe = universe or load_universe()
    stamp = _iso(datetime.now(timezone.utc))
    series, currencies = {}, {}
    for sym in symbols:
        frame, meta = provider.history(sym, period, "1d")
        payload = history_payload(sym, frame, meta, stamp)
        series[sym] = history_series(payload)
        currencies[sym] = payload["currency"] or "USD"
    if base:
        needed = {c if c != "GBp" else "GBP" for c in [*currencies.values(), base]} - {"USD"}
        fx = {}
        for cur in needed:
            cfg = universe["fx_usd_per"].get(cur)
            if cfg is None:
                raise ValueError(f"Currency {cur} is not supported for conversion")
            frame, meta = provider.history(cfg["symbol"], period, "1d")
            fx[cfg["symbol"]] = history_series(history_payload(cfg["symbol"], frame, meta, stamp), adjusted=False)
        usd_per = usd_per_unit(fx, universe["fx_usd_per"])
        series = {s: convert_to_base(v, currencies[s], base, usd_per) for s, v in series.items()}
    return align(series)


# --------------------------------------------------------------------------- #
# Ticker requests (.github/workflows/request-ticker.yml)
# --------------------------------------------------------------------------- #


_TYPES = {"EQUITY": "stock", "ETF": "etf", "MUTUALFUND": "etf", "INDEX": "index",
          "CURRENCY": "fx", "CRYPTOCURRENCY": "crypto"}


def add_custom(out_dir: Path, symbol: str, provider=None, universe: dict | None = None,
               now: datetime | None = None, issue: int | None = None) -> tuple[bool, str]:
    """Validate a requested Yahoo ticker and add it to custom.json. Returns (added, message)."""
    out_dir = Path(out_dir)
    universe = universe or load_universe()
    now = now or datetime.now(timezone.utc)
    sym = (symbol or "").strip().upper()
    if not SYMBOL_RE.match(sym):
        return False, f"`{symbol[:30]}` does not look like a Yahoo Finance ticker (letters, digits and . - = ^ only)."
    custom = load_custom(out_dir)
    if sym in {a["symbol"] for a in universe["assets"] + custom}:
        return False, f"`{sym}` is already available in the dashboard."
    if len(custom) >= MAX_CUSTOM:
        return False, f"The list of requested tickers is full ({MAX_CUSTOM})."
    provider = provider or YahooProvider()
    try:
        frame, meta = _with_retries(lambda: provider.history(sym, "2y", "1d"))
        payload = history_payload(sym, frame, meta, _iso(now))
    except Exception as exc:
        return False, f"Yahoo Finance has no daily prices for `{sym}` ({str(exc)[:120]})."
    if len(payload["dates"]) < 120:
        return False, f"`{sym}` has only {len(payload['dates'])} days of prices; at least 120 are needed."
    currency = meta.get("currency") or "USD"
    if currency not in ("USD", "GBp") and currency not in universe["fx_usd_per"]:
        return False, f"`{sym}` is quoted in {currency}, which the dashboard cannot convert yet."
    name = (meta.get("longName") or meta.get("shortName") or sym).strip()[:60]
    entry = {"symbol": sym, "name": name, "category": "Requested", "currency": currency,
             "type": _TYPES.get(str(meta.get("instrumentType") or "").upper(), "other"),
             "added_at": _iso(now)}
    if issue:
        entry["issue"] = int(issue)
    _write_json(out_dir / "custom.json", {"assets": custom + [entry]})
    return True, f"Added `{sym}` ({name}, {currency}). It will appear in the search under \"Requested\" within a few minutes."

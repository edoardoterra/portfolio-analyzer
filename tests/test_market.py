"""Market data logic, tested with a fake provider (no network)."""

import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest

from portfolio_analyzer import analysis, cli, market

NOW = datetime(2026, 12, 18, 16, 0, tzinfo=timezone.utc)  # a Friday, US market open


def daily_frame(n=300, start=100.0, tz="America/New_York", seed=0, end="2026-12-18"):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(end=end, periods=n).tz_localize(tz)
    close = start * np.exp(np.cumsum(rng.normal(0, 0.01, n)))
    adj = close * np.linspace(0.9, 1.0, n)  # dividends make adjusted prices lower in the past
    return pd.DataFrame({"Open": close, "High": close, "Low": close, "Close": close, "Adj Close": adj, "Volume": 1}, index=idx)


def intraday_frame(tz="America/New_York"):
    prev = pd.date_range("2026-12-17 09:30", "2026-12-17 15:55", freq="5min", tz=tz)
    today = pd.date_range("2026-12-18 09:30", "2026-12-18 10:55", freq="5min", tz=tz)
    idx = prev.append(today)
    close = np.concatenate([np.full(len(prev), 100.0), np.linspace(101, 102, len(today))])
    return pd.DataFrame({"Close": close}, index=idx)


def meta(currency="USD", price=102.0, open_=True):
    start = pd.Timestamp("2026-12-18 14:30", tz="UTC")
    end = pd.Timestamp("2026-12-18 21:00", tz="UTC")
    if not open_:
        start, end = start - pd.Timedelta(days=1), end - pd.Timedelta(days=1)
    return {"currency": currency, "regularMarketPrice": price, "regularMarketTime": int(NOW.timestamp()),
            "currentTradingPeriod": {"regular": {"start": start, "end": end}}}


class FakeProvider:
    def __init__(self, fail=(), currency=None):
        self.fail, self.calls, self.currency = set(fail), [], currency or {}

    def history(self, symbol, period, interval):
        self.calls.append((symbol, period, interval))
        if symbol in self.fail:
            raise RuntimeError("rate limited")
        cur = self.currency.get(symbol, "USD")
        if interval == "1d":
            return daily_frame(seed=len(symbol)), meta(cur)
        return intraday_frame(), meta(cur)


UNIVERSE = {
    "fx_usd_per": {"EUR": {"symbol": "EURUSD=X", "invert": False}, "GBP": {"symbol": "GBPUSD=X", "invert": False}},
    "featured": ["AAA"], "default_portfolio": {"AAA": 100}, "default_benchmark": "AAA",
    "assets": [
        {"symbol": "AAA", "name": "A", "category": "US stocks", "currency": "USD", "type": "stock"},
        {"symbol": "^IDX", "name": "Index", "category": "Indices", "currency": "USD", "type": "index"},
        {"symbol": "EURUSD=X", "name": "EUR/USD", "category": "Currencies", "currency": "USD", "type": "fx"},
    ],
}


def test_file_names_are_safe_and_unique():
    u = market.load_universe()
    names = [market.file_name(a["symbol"]) for a in u["assets"]]
    assert len(names) == len(set(names))
    assert market.file_name("^GSPC") == "_GSPC.json" and market.file_name("EURUSD=X") == "EURUSD_X.json"
    for cfg in u["fx_usd_per"].values():
        assert any(a["symbol"] == cfg["symbol"] for a in u["assets"])


def test_history_payload_dedupes_and_rounds():
    frame = daily_frame(10)
    frame = pd.concat([frame, frame.iloc[[-1]]])  # Yahoo sometimes repeats today's bar
    p = market.history_payload("AAA", frame, {"currency": "USD"}, "x")
    assert len(p["dates"]) == 10 and p["dates"] == sorted(p["dates"])
    assert p["adjclose"][-1] == pytest.approx(frame["Adj Close"].iloc[-1], rel=1e-6)
    assert p["dates"][-1] == "2026-12-18"


def test_quote_payload():
    q = market.quote_payload(intraday_frame(), meta(price=102.0), NOW)
    assert q["prev_close"] == 100.0 and q["change"] == pytest.approx(0.02)
    assert q["session"] == "2026-12-18" and q["market_open"] is True
    assert len(q["spark"]) <= market.SPARK_POINTS + 1 and q["spark"][-1] == 102.0
    closed = market.quote_payload(intraday_frame(), meta(open_=False), NOW)
    assert closed["market_open"] is False


def test_update_writes_files_and_reuses_fresh_history(tmp_path):
    fake = FakeProvider()
    m = market.update(tmp_path, fake, UNIVERSE, NOW, sleep=lambda s: None)
    assert m["counts"] == {"ok": 3, "stale": 0, "error": 0}
    assert (tmp_path / "history" / "_IDX.json").exists()
    saved = json.loads((tmp_path / "manifest.json").read_text())
    assert saved["assets"][0]["quote"]["price"] == 102.0
    daily_calls = sum(c[2] == "1d" for c in fake.calls)

    later = NOW.replace(hour=17)
    market.update(tmp_path, fake, UNIVERSE, later, sleep=lambda s: None)
    assert sum(c[2] == "1d" for c in fake.calls) == daily_calls  # history still fresh: not downloaded again


def test_failures_keep_previous_data(tmp_path):
    market.update(tmp_path, FakeProvider(), UNIVERSE, NOW, sleep=lambda s: None)
    m = market.update(tmp_path, FakeProvider(fail={"AAA"}), UNIVERSE, NOW.replace(day=19), sleep=lambda s: None)
    a = next(x for x in m["assets"] if x["symbol"] == "AAA")
    assert a["status"] == "stale" and a["quote"]["price"] == 102.0 and "points" in a


def test_total_outage_does_not_overwrite(tmp_path):
    market.update(tmp_path, FakeProvider(), UNIVERSE, NOW, sleep=lambda s: None)
    before = (tmp_path / "manifest.json").read_text()
    everything = {a["symbol"] for a in UNIVERSE["assets"]}
    m = market.update(tmp_path, FakeProvider(fail=everything), UNIVERSE, NOW.replace(day=20), sleep=lambda s: None)
    assert m["counts"]["ok"] == 0
    assert (tmp_path / "manifest.json").read_text() == before


def test_exchange_currency_wins(tmp_path):
    m = market.update(tmp_path, FakeProvider(currency={"AAA": "EUR"}), UNIVERSE, NOW, sleep=lambda s: None)
    assert next(x for x in m["assets"] if x["symbol"] == "AAA")["currency"] == "EUR"


def test_convert_to_base_with_forward_fill():
    idx = pd.DatetimeIndex(["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"])
    pence = pd.Series([1000.0, 1010.0, 1020.0, 1030.0], index=idx)       # GBp
    gbpusd = pd.Series([1.25, 1.30], index=pd.DatetimeIndex(["2024-01-02", "2024-01-04"]))
    eurusd = pd.Series([1.10, 1.10], index=pd.DatetimeIndex(["2024-01-01", "2024-01-04"]))
    usd_per = market.usd_per_unit({"GBPUSD=X": gbpusd, "EURUSD=X": eurusd}, UNIVERSE["fx_usd_per"])
    eur = market.convert_to_base(pence, "GBp", "EUR", usd_per)
    expected = np.array([10.0 * 1.25, 10.10 * 1.25, 10.20 * 1.30, 10.30 * 1.30]) / 1.10
    np.testing.assert_allclose(eur.to_numpy(), expected)
    # No rate before the first FX date: those dates are dropped.
    late = market.usd_per_unit({"GBPUSD=X": gbpusd.iloc[1:], "EURUSD=X": eurusd}, UNIVERSE["fx_usd_per"])
    assert len(market.convert_to_base(pence, "GBp", "USD", late)) == 2
    assert market.convert_to_base(pence, "GBp", None, usd_per) is pence


def test_prices_from_yahoo_aligns_and_converts():
    fake = FakeProvider(currency={"AAA": "EUR"})
    p = market.prices_from_yahoo(["AAA", "^IDX"], "1y", base="USD", provider=fake, universe=UNIVERSE)
    assert list(p.columns) == ["AAA", "^IDX"] and not p.isna().any().any()
    assert ("EURUSD=X", "1y", "1d") in fake.calls


def test_simulated_dataset_matches_live_format(tmp_path):
    m = market.simulate_dataset(tmp_path, now=NOW)
    assert m["simulated"] is True and m["counts"]["ok"] == len(market.load_universe()["assets"])
    btc = json.loads((tmp_path / "history" / "BTC-USD.json").read_text())
    spy = json.loads((tmp_path / "history" / "SPY.json").read_text())
    assert len(btc["dates"]) > len(spy["dates"])  # crypto trades every day


def test_external_benchmark(tmp_path):
    prices = pd.DataFrame({"A": daily_frame(seed=1)["Adj Close"].to_numpy(), "B": daily_frame(seed=2)["Adj Close"].to_numpy()},
                          index=pd.bdate_range(end="2026-12-18", periods=300))
    bench = pd.Series(daily_frame(seed=3)["Adj Close"].to_numpy(), index=prices.index, name="BENCH")
    r = analysis.analyze(prices, benchmark=bench)
    assert r["settings"]["benchmark"] == "BENCH" and r["benchmark"]["beta"] is not None
    with pytest.raises(ValueError, match="every date"):
        analysis.analyze(prices, benchmark=bench.iloc[5:])


def test_cli_with_tickers(monkeypatch, capsys):
    monkeypatch.setattr(market, "YahooProvider", lambda: FakeProvider())
    assert cli.main(["--tickers", "AAA,BBB", "--period", "1y"]) == 0
    assert "AAA" in capsys.readouterr().out

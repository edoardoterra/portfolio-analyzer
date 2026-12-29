"""Historical stress scenarios (mirrored in docs/js/models.js).

Each scenario is a past market episode, dated from the S&P 500's peak to its
trough (or the start and end of the shock). The portfolio is held without
rebalancing through the episode, and the result uses each asset's own prices
in the chosen currency, so an asset only needs prices at the two ends.
"""

from __future__ import annotations

import pandas as pd

SCENARIOS = [
    {"id": "dotcom", "name": "Dot-com bust", "short": "Dot-com",
     "start": "2000-03-24", "end": "2002-10-09",
     "about": "Technology shares collapse after the late-1990s bubble."},
    {"id": "gfc", "name": "Global financial crisis", "short": "2008",
     "start": "2007-10-09", "end": "2009-03-09",
     "about": "US housing and bank losses turn into a global credit crisis; Lehman fails in September 2008."},
    {"id": "euro2011", "name": "Euro debt crisis and US downgrade", "short": "Euro crisis",
     "start": "2011-04-29", "end": "2011-10-03",
     "about": "Doubts about Greece, Italy and Spain; S&P cuts the US credit rating in August 2011."},
    {"id": "taper", "name": "Taper tantrum", "short": "Taper",
     "start": "2013-05-21", "end": "2013-06-24",
     "about": "Bond yields jump when the Fed signals it will slow its bond purchases."},
    {"id": "china2015", "name": "China devaluation and oil slump", "short": "China",
     "start": "2015-08-17", "end": "2016-02-11",
     "about": "The yuan devaluation and a falling oil price hit global growth expectations."},
    {"id": "volmageddon", "name": "Volatility spike", "short": "Volatility",
     "start": "2018-01-26", "end": "2018-02-08",
     "about": "A sudden jump in volatility wipes out short-volatility funds."},
    {"id": "q4_2018", "name": "Q4 2018 sell-off", "short": "Q4 2018",
     "start": "2018-09-20", "end": "2018-12-24",
     "about": "Fed rate hikes and US-China trade tensions."},
    {"id": "covid", "name": "Covid-19 crash", "short": "Covid-19",
     "start": "2020-02-19", "end": "2020-03-23",
     "about": "The fastest 30% fall in S&P 500 history as the pandemic spreads."},
    {"id": "rates2022", "name": "2022 inflation and rate hikes", "short": "2022 rates",
     "start": "2022-01-03", "end": "2022-10-12",
     "about": "Shares and bonds fall together as central banks raise rates quickly."},
    {"id": "carry2024", "name": "Yen carry-trade unwind", "short": "Yen",
     "start": "2024-07-16", "end": "2024-08-05",
     "about": "A stronger yen forces investors to close positions funded in yen."},
    {"id": "tariffs2025", "name": "US tariff shock", "short": "Tariffs",
     "start": "2025-04-02", "end": "2025-04-08",
     "about": "Markets fall after the US announces broad import tariffs on 2 April 2025."},
]


def _price_on_or_before(s: pd.Series, date: str):
    s = s.loc[:date]
    return (s.index[-1], float(s.iloc[-1])) if len(s) else (None, None)


def scenario(series: dict[str, pd.Series], weights: dict[str, float], start: str, end: str) -> dict:
    """Buy-and-hold result of the portfolio over one scenario.

    The start price is the last close on or before ``start``; the end price the
    last close on or before ``end``. Assets without a price on both ends are
    reported as missing, and the portfolio result is computed on the remaining
    assets with their weights scaled up to 100% ("partial").
    """
    assets: dict[str, float | None] = {}
    for sym, s in series.items():
        d0, p0 = _price_on_or_before(s, start)
        d1, p1 = _price_on_or_before(s, end)
        ok = p0 is not None and d1 is not None and d1 > d0 and (pd.Timestamp(start) - d0).days <= 7
        assets[sym] = (p1 / p0 - 1.0) if ok else None
    returns = {a: r for a, r in assets.items() if r is not None}
    have = [a for a in weights if a in returns and weights[a] > 0]
    total = sum(weights[a] for a in have)
    port = sum(weights[a] * returns[a] for a in have) / total if total > 0 else None
    return {"assets": assets, "portfolio": port, "coverage": total / sum(weights.values()) if total else 0.0}


def stress_table(series: dict[str, pd.Series], weights: dict[str, float]) -> list[dict]:
    out = []
    for sc in SCENARIOS:
        res = scenario(series, weights, sc["start"], sc["end"])
        out.append({**sc, **res})
    return out

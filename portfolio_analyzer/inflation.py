"""Consumer prices, to express money of the past in today's money.

The OECD publishes monthly consumer price indices of every member country, free
of charge and under the Creative Commons Attribution 4.0 licence. One request
per dataset covers the five currencies of the dashboard.

`price_level` is mirrored in docs/js/engine.js.
"""

from __future__ import annotations

import csv
import io
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

SOURCE = "OECD, consumer price indices (CC BY 4.0)"
AREAS = {"USD": "USA", "EUR": "EA", "GBP": "GBR", "CHF": "CHE", "JPY": "JPN"}
# Countries are moving from the 1999 to the 2018 classification of goods: each one is in the first dataset or in the second.
FLOWS = ("OECD.SDD.TPS,DSD_PRICES_COICOP2018@DF_PRICES_C2018_ALL,1.0", "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0")
URL = "https://sdmx.oecd.org/public/rest/data/{flow}/{areas}.M.N.CPI.IX._T.N._Z?startPeriod=2000-01&format=csvfile"
MIN_MONTHS = 240


def _download(url: str, timeout: float = 60) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "portfolio-analyzer", "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 (fixed https URL)
        return resp.read().decode("utf-8-sig")


def parse_oecd_csv(text: str) -> dict[str, dict[str, float]]:
    """{area: {"YYYY-MM": index}} from the CSV of the OECD service."""
    out: dict[str, dict[str, float]] = {}
    for row in csv.DictReader(io.StringIO(text)):
        month, value = row.get("TIME_PERIOD") or "", row.get("OBS_VALUE") or ""
        if re.fullmatch(r"\d{4}-\d\d", month) and value:
            out.setdefault(row["REF_AREA"], {})[month] = float(value)
    return out


def monthly_series(points: dict[str, float]) -> dict:
    """{"start", "last", "index"} without gaps: a missing month takes the value in between its neighbours."""
    s = pd.Series(points).sort_index()
    s.index = pd.PeriodIndex(s.index, freq="M")
    s = s.reindex(pd.period_range(s.index[0], s.index[-1], freq="M")).interpolate()
    if len(s) < MIN_MONTHS or not (s > 0).all() or s.pct_change().abs().max() > 0.1:
        raise ValueError("the series is too short or has impossible values")
    return {"start": str(s.index[0]), "last": str(s.index[-1]), "index": [round(float(v), 4) for v in s]}


def update_inflation(out_dir, now_iso: str, max_age_hours: float = 24, download=_download) -> dict:
    """Refresh inflation.json once a day. Returns {currency: "ok" | "kept" | "error: …"}; old series survive a failure."""
    path = Path(out_dir) / "inflation.json"
    now = datetime.fromisoformat(now_iso.replace("Z", "+00:00")).astimezone(timezone.utc)
    try:
        old = json.loads(path.read_text(encoding="utf-8"))
        age = now - datetime.fromisoformat(old["fetched_at"].replace("Z", "+00:00"))
        if age.total_seconds() < max_age_hours * 3600 and set(old["series"]) == set(AREAS):
            return dict.fromkeys(AREAS, "kept")
    except (FileNotFoundError, KeyError, ValueError):
        old = {"series": {}}
    found: dict[str, dict[str, float]] = {}
    problems = []
    for flow in FLOWS:
        try:
            for area, points in parse_oecd_csv(download(URL.format(flow=flow, areas="+".join(AREAS.values())))).items():
                if not found.get(area) or max(points) > max(found[area]):
                    found[area] = points
        except Exception as exc:
            problems.append(str(exc)[:120])
    series, status = dict(old["series"]), {}
    for currency, area in AREAS.items():
        try:
            if area not in found:
                raise ValueError("; ".join(problems) or "not in the answer")
            series[currency] = monthly_series(found[area])
            status[currency] = "ok"
        except Exception as exc:
            status[currency] = f"error: {str(exc)[:160]}"
    if "ok" in status.values():
        payload = {"source": SOURCE, "fetched_at": now_iso, "series": series}
        path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    return status


def simulate_inflation(out_dir, now_iso: str, yearly: float = 0.025) -> None:
    """SIMULATED price indices for offline development (same format as the real file)."""
    months = pd.period_range("2000-01", now_iso[:7], freq="M")[:-1]
    index = [round(100 * (1 + yearly) ** (i / 12), 4) for i in range(len(months))]
    series = {c: {"start": str(months[0]), "last": str(months[-1]), "index": index} for c in AREAS}
    payload = {"source": "SIMULATED consumer prices for development", "fetched_at": now_iso, "series": series}
    (Path(out_dir) / "inflation.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")


def price_level(series: dict, dates) -> np.ndarray:
    """Consumer prices on each date, relative to the latest published month (= 1).

    The index of a month sits on its 15th day, with a straight line in between.
    Before the first month and after the last one the level stands still.
    """
    months = pd.period_range(series["start"], periods=len(series["index"]), freq="M")
    x = np.array([p.start_time.toordinal() + 14 for p in months], dtype=float)
    y = np.asarray(series["index"], dtype=float)
    return np.interp([pd.Timestamp(d).toordinal() for d in dates], x, y) / y[-1]

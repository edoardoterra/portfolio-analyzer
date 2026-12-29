"""Fama-French factor data and factor regressions (regression mirrored in docs/js/models.js).

Kenneth French publishes daily returns of long-short factor portfolios:

* Mkt-RF  the stock market minus the risk-free rate
* SMB     small minus big companies (size)
* HML     high minus low book-to-market (value)
* RMW     robust minus weak profitability
* CMA     conservative minus aggressive investment
* MOM     past winners minus past losers (momentum)

A regression of the portfolio's excess returns on these factors tells which
of them drive the portfolio, and what is left (alpha) after paying for them.
"""

from __future__ import annotations

import io
import math
import re
import urllib.request
import zipfile

import numpy as np
import pandas as pd

from .metrics import observed_periods_per_year

FRENCH_URL = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
REGIONS = {
    "us": {"name": "United States", "five": "F-F_Research_Data_5_Factors_2x3_daily_CSV.zip",
           "momentum": "F-F_Momentum_Factor_daily_CSV.zip"},
    "developed": {"name": "Developed markets", "five": "Developed_5_Factors_Daily_CSV.zip",
                  "momentum": "Developed_Mom_Factor_Daily_CSV.zip"},
}
FACTORS = ("Mkt-RF", "SMB", "HML", "RMW", "CMA", "MOM")
_ROW = re.compile(r"^\s*(\d{8})\s*,")


def parse_french_csv(text: str) -> pd.DataFrame:
    """Daily table from a Kenneth French CSV: values in percent -> decimals.

    The files start with a few lines of description, then a header line that
    begins with a comma, then rows 'YYYYMMDD, v1, v2, ...'. Only the first
    block of daily rows is read (some files append other tables below it).
    """
    lines = text.splitlines()
    header, rows = None, []
    for line in lines:
        if header is None:
            if line.strip().startswith(",") and any(c.isalpha() for c in line):
                header = [h.strip() for h in line.split(",")[1:]]
            continue
        if _ROW.match(line):
            parts = [p.strip() for p in line.split(",")]
            rows.append([parts[0], *[float(p) for p in parts[1:1 + len(header)]]])
        elif rows:
            break
    if header is None or not rows:
        raise ValueError("No daily factor table found in the file.")
    df = pd.DataFrame(rows, columns=["date", *header])
    df.index = pd.to_datetime(df.pop("date"), format="%Y%m%d")
    df = df / 100.0
    # Momentum is called "Mom" in the US file and "WML" in the international ones.
    return df.rename(columns={c: "MOM" for c in df.columns if c.upper() in ("MOM", "WML")})


def _download(name: str, timeout: float = 60) -> str:
    req = urllib.request.Request(FRENCH_URL + name, headers={"User-Agent": "portfolio-analyzer"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 (fixed https URL)
        raw = resp.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        member = zf.namelist()[0]
        return zf.read(member).decode("latin-1")


def load_region(region: str, download=_download) -> pd.DataFrame:
    """Five factors plus momentum for one region, on the dates both files share."""
    cfg = REGIONS[region]
    five = parse_french_csv(download(cfg["five"]))
    mom = parse_french_csv(download(cfg["momentum"]))
    df = five.join(mom[["MOM"]], how="inner")
    return df[[*FACTORS, "RF"]]


def factor_payload(region: str, df: pd.DataFrame, fetched_at: str) -> dict:
    return {
        "region": region, "name": REGIONS[region]["name"], "source": "Kenneth R. French Data Library",
        "fetched_at": fetched_at, "dates": [d.strftime("%Y-%m-%d") for d in df.index],
        "factors": {c: [round(float(v), 6) for v in df[c].to_numpy()] for c in df.columns},
    }


def _inverse(a: np.ndarray) -> np.ndarray:
    """Gauss-Jordan inverse with partial pivoting (the same steps as the JavaScript engine)."""
    n = len(a)
    m = np.hstack([a.astype(float), np.eye(n)])
    for col in range(n):
        piv = col + int(np.argmax(np.abs(m[col:, col])))
        if abs(m[piv, col]) < 1e-15:
            raise ValueError("The factors are collinear on these dates.")
        m[[col, piv]] = m[[piv, col]]
        m[col] /= m[col, col]
        for row in range(n):
            if row != col:
                m[row] -= m[row, col] * m[col]
    return m[:, n:]


def regression(excess: np.ndarray, factors: np.ndarray, names: list[str], periods_per_year: float = 252,
               lags: int | None = None) -> dict:
    """OLS of excess returns on factors with Newey-West (HAC) standard errors.

    ``excess`` is the portfolio return minus the risk-free rate; ``factors`` is
    a T x K array. Alpha and the factor contributions are annualized
    (x periods_per_year). ``lags`` defaults to floor(4 (T/100)^(2/9)).
    """
    y = np.asarray(excess, dtype=float)
    f = np.asarray(factors, dtype=float)
    t, k = f.shape
    if t < 60:
        raise ValueError("The factor regression needs at least 60 days in common with the factor data.")
    x = np.hstack([np.ones((t, 1)), f])
    xtx_inv = _inverse(x.T @ x)
    beta = xtx_inv @ (x.T @ y)
    resid = y - x @ beta
    lags = int(math.floor(4 * (t / 100) ** (2 / 9))) if lags is None else lags
    xe = x * resid[:, None]
    s = xe.T @ xe
    for lag in range(1, lags + 1):
        w = 1 - lag / (lags + 1)
        g = xe[lag:].T @ xe[:-lag]
        s += w * (g + g.T)
    cov = xtx_inv @ s @ xtx_inv
    se = np.sqrt(np.diag(cov))
    tss = float(((y - y.mean()) ** 2).sum())
    rss = float((resid ** 2).sum())
    r2 = 1 - rss / tss
    mean_f = f.mean(axis=0)
    return {
        "observations": t, "lags": lags,
        "alpha": float(beta[0] * periods_per_year), "alpha_t": float(beta[0] / se[0]),
        "betas": {nm: float(beta[i + 1]) for i, nm in enumerate(names)},
        "t_stats": {nm: float(beta[i + 1] / se[i + 1]) for i, nm in enumerate(names)},
        "contribution": {nm: float(beta[i + 1] * mean_f[i] * periods_per_year) for i, nm in enumerate(names)},
        "r2": r2, "adj_r2": 1 - (1 - r2) * (t - 1) / (t - k - 1),
        "residual_vol": float(np.std(resid, ddof=k + 1) * math.sqrt(periods_per_year)),
    }


def regress_portfolio(returns: pd.Series, factors: pd.DataFrame, names=FACTORS) -> dict:
    """Align a portfolio's daily returns with the factor table and run the regression."""
    df = pd.concat([returns.rename("port"), factors], axis=1, join="inner").dropna()
    res = regression((df["port"] - df["RF"]).to_numpy(), df[list(names)].to_numpy(), list(names),
                     observed_periods_per_year(df.index))
    res.update(start=df.index[0].strftime("%Y-%m-%d"), end=df.index[-1].strftime("%Y-%m-%d"))
    return res


def update_factors(out_dir, now_iso: str, max_age_hours: float = 24, download=_download) -> dict:
    """Refresh factors/<region>.json once a day. Returns {region: "ok" | "kept" | error message}."""
    import json
    from datetime import datetime, timezone
    from pathlib import Path

    out = {}
    folder = Path(out_dir) / "factors"
    folder.mkdir(parents=True, exist_ok=True)
    now = datetime.fromisoformat(now_iso.replace("Z", "+00:00")).astimezone(timezone.utc)
    for region in REGIONS:
        path = folder / f"{region}.json"
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
            age = now - datetime.fromisoformat(old["fetched_at"].replace("Z", "+00:00"))
            if age.total_seconds() < max_age_hours * 3600:
                out[region] = "kept"
                continue
        except (FileNotFoundError, KeyError, ValueError):
            pass
        try:
            payload = factor_payload(region, load_region(region, download), now_iso)
            path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            out[region] = "ok"
        except Exception as exc:  # keep the previous file if the download fails
            out[region] = f"error: {str(exc)[:160]}"
    return out


def simulate_factors(out_dir, dates: list[str], now_iso: str, seed: int = 11) -> None:
    """SIMULATED factor files for offline development (same format as the real ones)."""
    import json
    from pathlib import Path

    rng = np.random.default_rng(seed)
    vols = {"Mkt-RF": 0.011, "SMB": 0.005, "HML": 0.006, "RMW": 0.004, "CMA": 0.004, "MOM": 0.008}
    folder = Path(out_dir) / "factors"
    folder.mkdir(parents=True, exist_ok=True)
    for region in REGIONS:
        cols = {k: [round(float(v), 6) for v in rng.standard_normal(len(dates)) * s] for k, s in vols.items()}
        spy = folder.parent / "history" / "SPY.json"  # the market factor follows the simulated S&P 500 fund
        if spy.exists():
            prices = np.asarray(json.loads(spy.read_text(encoding="utf-8"))["adjclose"], dtype=float)
            if len(prices) == len(dates):
                moves = np.concatenate([[0.0], prices[1:] / prices[:-1] - 1.0])
                cols["Mkt-RF"] = [round(float(v), 6) for v in 0.9 * moves + 0.002 * rng.standard_normal(len(dates))]
        cols["RF"] = [0.00008] * len(dates)
        payload = {"region": region, "name": REGIONS[region]["name"] + " (SIMULATED)",
                   "source": "SIMULATED factors for development", "fetched_at": now_iso,
                   "dates": dates, "factors": cols}
        (folder / f"{region}.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

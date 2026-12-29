"""Time-varying volatility and Value at Risk backtesting (mirrored in docs/js/models.js).

Each model forecasts tomorrow's VaR using only returns up to today:

* historical  empirical quantile of the last ``window`` returns
* gaussian    mean and standard deviation of the last ``window`` returns
* ewma        RiskMetrics exponentially weighted volatility (lambda = 0.94)
* garch       GARCH(1,1), re-estimated every ``refit`` days on all data so far

The backtest counts the days when the loss was larger than the forecast VaR
("breaches") and tests whether there are too many or too few (Kupiec) and
whether they come in clusters (Christoffersen).
"""

from __future__ import annotations

import math

import numpy as np
from scipy.stats import norm

from .metrics import PERIODS_PER_YEAR

MODELS = ("historical", "gaussian", "ewma", "garch")
MODEL_NAMES = {"historical": "Historical", "gaussian": "Gaussian", "ewma": "EWMA", "garch": "GARCH(1,1)"}


# --------------------------------------------------------------------------- #
# Volatility models
# --------------------------------------------------------------------------- #


def ewma_variance(returns: np.ndarray, lam: float = 0.94, init: int = 30) -> np.ndarray:
    """One-step-ahead variance forecasts: s2[t] uses returns up to t - 1.

    s2[0] is the mean squared return of the first ``init`` days, and
    s2[t + 1] = lam * s2[t] + (1 - lam) * r[t]^2 (zero mean, as in RiskMetrics).
    The array has len(returns) + 1 entries: the last one is the forecast for tomorrow.
    """
    r = np.asarray(returns, dtype=float)
    s2 = np.empty(len(r) + 1)
    s2[0] = float(np.mean(r[:min(init, len(r))] ** 2))
    for t in range(len(r)):
        s2[t + 1] = lam * s2[t] + (1 - lam) * r[t] * r[t]
    return s2


def _garch_loglik(e: np.ndarray, v: float, alpha: float, persistence: float) -> float:
    beta = persistence - alpha
    omega = v * (1 - persistence)
    s2 = v
    ll = 0.0
    for x in e:
        ll -= 0.5 * (math.log(s2) + x * x / s2)
        s2 = omega + alpha * x * x + beta * s2
    return ll


def garch_fit(returns: np.ndarray, periods_per_year: float = PERIODS_PER_YEAR) -> dict:
    """GARCH(1,1) by Gaussian maximum likelihood with variance targeting.

    e[t] = r[t] - mean(r);  s2[t+1] = omega + alpha e[t]^2 + beta s2[t];
    omega = v (1 - alpha - beta), where v is the sample variance, so the model's
    long-run variance equals the sample variance. The two free parameters are
    found with a deterministic pattern search over (alpha, alpha + beta), the
    same steps as the JavaScript engine, so both give the same estimates.
    """
    r = np.asarray(returns, dtype=float)
    mu = float(np.mean(r))
    e = r - mu
    v = float(np.mean(e * e))
    a, p, da, dp = 0.08, 0.97, 0.04, 0.02
    best = _garch_loglik(e, v, a, p)

    def feasible(a_, p_):
        return 0.001 <= a_ <= 0.5 and 0.5 <= p_ <= 0.9995 and a_ <= p_

    for _ in range(500):
        moved = False
        cand = None
        for na, np_ in ((a + da, p), (a - da, p), (a, p + dp), (a, p - dp)):
            if feasible(na, np_):
                ll = _garch_loglik(e, v, na, np_)
                if ll > best and (cand is None or ll > cand[0]):
                    cand = (ll, na, np_)
        if cand is not None:
            best, a, p = cand
            moved = True
        if not moved:
            da /= 2
            dp /= 2
            if da < 1e-5 and dp < 1e-6:
                break
    return {"mu": mu, "omega": v * (1 - p), "alpha": a, "beta": p - a, "persistence": p,
            "long_run_vol": math.sqrt(v * periods_per_year), "loglik": float(best)}


def garch_variance(returns: np.ndarray, params: dict, s2_start: float | None = None) -> np.ndarray:
    """One-step-ahead variance forecasts with fixed parameters (len(returns) + 1 values)."""
    e = np.asarray(returns, dtype=float) - params["mu"]
    s2 = np.empty(len(e) + 1)
    s2[0] = s2_start if s2_start is not None else params["omega"] / (1 - params["persistence"])
    for t in range(len(e)):
        s2[t + 1] = params["omega"] + params["alpha"] * e[t] * e[t] + params["beta"] * s2[t]
    return s2


# --------------------------------------------------------------------------- #
# VaR forecasts
# --------------------------------------------------------------------------- #


def var_forecasts(returns: np.ndarray, level: float = 0.95, window: int = 250, garch_min: int = 500,
                  refit: int = 250, lam: float = 0.94, periods_per_year: float = PERIODS_PER_YEAR) -> dict:
    """VaR forecast for each day t (as a positive loss), from data up to t - 1. NaN where unavailable."""
    r = np.asarray(returns, dtype=float)
    n = len(r)
    z = float(norm.ppf(1 - level))
    out = {m: np.full(n, np.nan) for m in MODELS}

    for t in range(window, n):
        w = r[t - window:t]
        out["historical"][t] = -float(np.quantile(w, 1 - level))
        out["gaussian"][t] = -(float(np.mean(w)) + z * float(np.std(w, ddof=1)))

    s2 = ewma_variance(r, lam)
    out["ewma"][1:] = -z * np.sqrt(s2[1:n])
    out["ewma"][:window] = np.nan  # same start as the window models

    # GARCH: fitted on r[:garch_min], then re-fitted every `refit` days on all data so far.
    # The variance recursion runs without a break; new parameters apply from the refit day on.
    fits = []
    nxt = {"historical": -float(np.quantile(r[n - window:], 1 - level)) if n >= window else math.nan,
           "gaussian": -(float(np.mean(r[n - window:])) + z * float(np.std(r[n - window:], ddof=1))) if n >= window else math.nan,
           "ewma": -z * math.sqrt(s2[n]), "garch": math.nan}
    if n > garch_min:
        params = garch_fit(r[:garch_min], periods_per_year)
        fits.append({"date_index": garch_min, **params})
        g = params["omega"] / (1 - params["persistence"])
        for t in range(n):
            if t >= garch_min:
                if t > garch_min and (t - garch_min) % refit == 0:
                    params = garch_fit(r[:t], periods_per_year)
                    fits.append({"date_index": t, **params})
                out["garch"][t] = -(params["mu"] + z * math.sqrt(g))
            e = r[t] - params["mu"]
            g = params["omega"] + params["alpha"] * e * e + params["beta"] * g
        nxt["garch"] = -(params["mu"] + z * math.sqrt(g))
    return {"var": out, "garch_fits": fits, "z": z, "next": nxt}


# --------------------------------------------------------------------------- #
# Backtests
# --------------------------------------------------------------------------- #


def _xlogy(x: float, y: float) -> float:
    return 0.0 if x == 0 else x * math.log(y)


def chi2_sf(x: float, dof: int) -> float:
    """Survival function of the chi-squared distribution for 1 or 2 degrees of freedom."""
    if x <= 0:
        return 1.0
    if dof == 1:
        return math.erfc(math.sqrt(x / 2))
    if dof == 2:
        return math.exp(-x / 2)
    raise ValueError("dof must be 1 or 2")


def kupiec(breaches: int, n: int, p: float) -> dict:
    """Kupiec (1995) proportion-of-failures test: is the breach rate equal to p?"""
    x, pi_hat = breaches, breaches / n
    lr = -2 * (_xlogy(n - x, 1 - p) + _xlogy(x, p)) + 2 * (_xlogy(n - x, 1 - pi_hat) + _xlogy(x, pi_hat))
    lr = max(lr, 0.0)
    return {"lr": lr, "p_value": chi2_sf(lr, 1)}


def christoffersen(hits: np.ndarray) -> dict:
    """Christoffersen (1998) independence test: does a breach make another breach more likely tomorrow?"""
    h = np.asarray(hits, dtype=int)
    prev, cur = h[:-1], h[1:]
    n00 = int(np.sum((prev == 0) & (cur == 0)))
    n01 = int(np.sum((prev == 0) & (cur == 1)))
    n10 = int(np.sum((prev == 1) & (cur == 0)))
    n11 = int(np.sum((prev == 1) & (cur == 1)))
    pi0 = n01 / (n00 + n01) if n00 + n01 else 0.0
    pi1 = n11 / (n10 + n11) if n10 + n11 else 0.0
    pi = (n01 + n11) / (n00 + n01 + n10 + n11)
    l0 = _xlogy(n00 + n10, 1 - pi) + _xlogy(n01 + n11, pi)
    l1 = _xlogy(n00, 1 - pi0) + _xlogy(n01, pi0) + _xlogy(n10, 1 - pi1) + _xlogy(n11, pi1)
    lr = max(-2 * (l0 - l1), 0.0)
    return {"lr": lr, "p_value": chi2_sf(lr, 1), "n11": n11}


def binomial_cdf(x: int, n: int, p: float) -> float:
    """P(X <= x) for X ~ Binomial(n, p), summed term by term."""
    pmf = (1 - p) ** n
    total = pmf
    for k in range(x):
        pmf *= (n - k) / (k + 1) * p / (1 - p)
        total += pmf
    return min(total, 1.0)


def traffic_light(breaches: int, n: int, p: float) -> str:
    """Basel zones: green below the 95% binomial quantile, red at or beyond 99.99%."""
    c = binomial_cdf(breaches, n, p)
    return "green" if c < 0.95 else ("yellow" if c < 0.9999 else "red")


def var_backtest(returns: np.ndarray, level: float = 0.95, start: int = 0, window: int = 250,
                 garch_min: int = 500, refit: int = 250, periods_per_year: float = PERIODS_PER_YEAR) -> dict:
    """Forecasts of every model and their backtests on the days from ``start`` on.

    All models are evaluated on the same days: the first day where every model
    has a forecast, and not before ``start``.
    """
    r = np.asarray(returns, dtype=float)
    fc = var_forecasts(r, level, window, garch_min, refit, periods_per_year=periods_per_year)
    first = max(start, window, garch_min)
    if len(r) - first < 100:
        raise ValueError("The VaR backtest needs at least 100 days after the first two years of data.")
    p = 1 - level
    days = len(r) - first
    results = {}
    for m in MODELS:
        v = fc["var"][m][first:]
        hits = (r[first:] < -v).astype(int)
        x = int(hits.sum())
        k = kupiec(x, days, p)
        c = christoffersen(hits)
        results[m] = {
            "name": MODEL_NAMES[m], "breaches": x, "expected": days * p, "rate": x / days,
            "kupiec_lr": k["lr"], "kupiec_p": k["p_value"],
            "christoffersen_lr": c["lr"], "christoffersen_p": c["p_value"],
            "cc_p": chi2_sf(k["lr"] + c["lr"], 2), "zone": traffic_light(x, days, p),
            "average_var": float(np.mean(v)),
        }
    last = fc["garch_fits"][-1] if fc["garch_fits"] else None
    return {"first_index": first, "days": days, "level": level, "models": results,
            "garch": last, "next": fc["next"], "forecasts": {m: fc["var"][m] for m in MODELS}}

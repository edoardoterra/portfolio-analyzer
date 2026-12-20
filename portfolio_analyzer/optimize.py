"""Long-only portfolio optimization on annualized moments.

All optimizers work on mu (annualized arithmetic mean returns) and cov
(annualized covariance). Weights are long-only, fully invested and can be capped
with ``max_weight``.

The risk-free rate used in the Sharpe objective is ``rf_p * P``: with daily
rebalancing, the optimizer's Sharpe ratio is then exactly the historical Sharpe
ratio computed by metrics.sharpe_ratio on the portfolio returns.
"""

from __future__ import annotations

import math

import numpy as np
from scipy.optimize import minimize

from .metrics import PERIODS_PER_YEAR, per_period_rate


def _check_cap(n: int, max_weight: float) -> None:
    if max_weight * n < 1 - 1e-12:
        raise ValueError(f"max_weight={max_weight} is too low for {n} assets: weights cannot sum to 1.")


def _solve(objective, n: int, max_weight: float, extra_constraints=(), x0=None) -> np.ndarray:
    _check_cap(n, max_weight)
    x0 = np.full(n, 1.0 / n) if x0 is None else x0
    constraints = [{"type": "eq", "fun": lambda w: np.sum(w) - 1.0}, *extra_constraints]
    res = minimize(
        objective, x0, method="SLSQP", bounds=[(0.0, max_weight)] * n,
        constraints=constraints, options={"ftol": 1e-12, "maxiter": 1000},
    )
    if not res.success:
        raise RuntimeError(f"Optimization failed: {res.message}")
    w = np.clip(res.x, 0.0, max_weight)
    return w / w.sum()


def annual_rf_for_optimizer(rf: float, periods_per_year: int = PERIODS_PER_YEAR) -> float:
    return per_period_rate(rf, periods_per_year) * periods_per_year


def portfolio_stats(w: np.ndarray, mu: np.ndarray, cov: np.ndarray, rf_annual: float) -> dict:
    ret = float(w @ mu)
    vol = math.sqrt(float(w @ cov @ w))
    return {"return": ret, "volatility": vol, "sharpe": (ret - rf_annual) / vol}


def min_variance(cov: np.ndarray, max_weight: float = 1.0) -> np.ndarray:
    return _solve(lambda w: w @ cov @ w, len(cov), max_weight)


def max_sharpe(mu: np.ndarray, cov: np.ndarray, rf_annual: float = 0.0, max_weight: float = 1.0) -> np.ndarray:
    def neg_sharpe(w):
        return -(w @ mu - rf_annual) / math.sqrt(w @ cov @ w)
    # Several starting points: the Sharpe ratio is not convex in w.
    n = len(mu)
    starts = [np.full(n, 1.0 / n)] + [np.eye(n)[i] * 0.5 + 0.5 / n for i in range(n)]
    best = None
    for x0 in starts:
        try:
            w = _solve(neg_sharpe, n, max_weight, x0=np.minimum(x0, max_weight) / np.minimum(x0, max_weight).sum())
        except RuntimeError:
            continue
        if best is None or neg_sharpe(w) < neg_sharpe(best):
            best = w
    if best is None:
        raise RuntimeError("Max Sharpe optimization failed from every starting point.")
    return best


def risk_parity(cov: np.ndarray, budget: np.ndarray | None = None, tol: float = 1e-12, max_iter: int = 10_000) -> np.ndarray:
    """Equal (or budgeted) risk contribution weights by cyclical coordinate descent.

    Solves min 0.5 x'Σx - Σ b_i log x_i with x > 0, then normalizes x to sum to 1.
    Each coordinate update has a closed form (positive root of a quadratic).
    """
    n = len(cov)
    b = np.full(n, 1.0 / n) if budget is None else np.asarray(budget, dtype=float) / np.sum(budget)
    x = 1.0 / np.sqrt(np.diag(cov))
    x /= x.sum()
    for _ in range(max_iter):
        x_old = x.copy()
        for i in range(n):
            c = cov[i] @ x - cov[i, i] * x[i]
            x[i] = (-c + math.sqrt(c * c + 4.0 * cov[i, i] * b[i])) / (2.0 * cov[i, i])
        if np.max(np.abs(x - x_old)) < tol:
            break
    return x / x.sum()


def efficient_frontier(
    mu: np.ndarray, cov: np.ndarray, n_points: int = 40, max_weight: float = 1.0, rf_annual: float = 0.0
) -> list[dict]:
    """Minimum-variance portfolios for evenly spaced target returns."""
    n = len(mu)
    w_min = min_variance(cov, max_weight)
    lo = float(w_min @ mu)
    # Highest reachable return under the cap: fill the best assets first.
    order = np.argsort(mu)[::-1]
    w_hi, left = np.zeros(n), 1.0
    for i in order:
        w_hi[i] = min(max_weight, left)
        left -= w_hi[i]
    hi = float(w_hi @ mu)

    points = []
    x0 = w_min
    for target in np.linspace(lo, hi, n_points):
        cons = ({"type": "eq", "fun": lambda w, t=target: w @ mu - t},)
        w = _solve(lambda w: w @ cov @ w, n, max_weight, cons, x0=x0)
        x0 = w
        points.append({"weights": w, **portfolio_stats(w, mu, cov, rf_annual)})
    return points


def random_portfolios(n_assets: int, n: int = 5000, seed: int = 0, max_weight: float = 1.0) -> np.ndarray:
    """Uniform random long-only weights (Dirichlet(1,...,1)), rejecting those above the cap."""
    _check_cap(n_assets, max_weight)
    rng = np.random.default_rng(seed)
    out: list[np.ndarray] = []
    while len(out) < n:
        w = rng.dirichlet(np.ones(n_assets), size=n)
        out.extend(w[np.all(w <= max_weight + 1e-12, axis=1)])
    return np.array(out[:n])

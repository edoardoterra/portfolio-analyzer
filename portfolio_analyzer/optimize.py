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


def annual_rf_for_optimizer(rf: float, periods_per_year: float = PERIODS_PER_YEAR) -> float:
    return per_period_rate(rf, periods_per_year) * periods_per_year


def portfolio_stats(w: np.ndarray, mu: np.ndarray, cov: np.ndarray, rf_annual: float) -> dict:
    ret = float(w @ mu)
    vol = math.sqrt(float(w @ cov @ w))
    return {"return": ret, "volatility": vol, "sharpe": (ret - rf_annual) / vol}


def _project_capped_simplex(v: np.ndarray, cap: float) -> np.ndarray:
    """Closest point to ``v`` with sum 1 and 0 <= w <= cap, by bisection on the shift."""
    lo, hi = float(v.min()) - 1.0, float(v.max())
    for _ in range(100):
        tau = (lo + hi) / 2
        if np.clip(v - tau, 0.0, cap).sum() > 1:
            lo = tau
        else:
            hi = tau
    return np.clip(v - (lo + hi) / 2, 0.0, cap)


def solve_qp(a: np.ndarray, b: np.ndarray, max_weight: float = 1.0, x0: np.ndarray | None = None) -> np.ndarray:
    """Minimize 0.5 w'Aw - b'w with sum(w) = 1 and 0 <= w <= max_weight, exactly.

    Primal active-set method: solve the problem on the weights that are not at a
    bound, stop at the first bound met on the way, and once inside the bounds
    release the one with the most wrong multiplier. It ends after a handful of
    small linear systems. ``docs/js/engine.js`` follows the same steps.
    """
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    n = len(b)
    _check_cap(n, max_weight)
    # A trace of ridge keeps the systems solvable when two assets are copies of each other.
    a = a + np.eye(n) * (1e-12 * float(np.trace(a)) / n + 1e-18)
    hi = math.inf if max_weight >= 1 else max_weight
    x = _project_capped_simplex(np.full(n, 1.0 / n) if x0 is None else np.asarray(x0, dtype=float), max_weight)
    tol_x = 1e-13
    tol_g = 1e-13 * (max(float(np.abs(np.diag(a)).max()), float(np.abs(b).max())) or 1.0)
    state = np.where(x <= tol_x, -1, np.where(x >= hi - tol_x, 1, 0))  # 0 free, -1 at zero, 1 at the cap
    x[state == -1] = 0.0
    if hi < math.inf:
        x[state == 1] = hi
    for _ in range(60 * n):
        free = np.flatnonzero(state == 0)
        top = np.flatnonzero(state == 1)
        nu = None
        if len(free):
            m = len(free)
            system = np.ones((m + 1, m + 1))
            system[:m, :m] = a[np.ix_(free, free)]
            system[m, m] = 0.0
            capped = a[np.ix_(free, top)].sum(axis=1) * hi if len(top) else 0.0
            rhs = np.append(b[free] - capped, 1.0 - (len(top) * hi if len(top) else 0.0))
            sol = np.linalg.solve(system, rhs)
            step, block, side = 1.0, -1, 0
            for k, i in enumerate(free):
                if sol[k] < 0:
                    room, where = x[i] / (x[i] - sol[k]), -1
                elif sol[k] > hi:
                    room, where = (hi - x[i]) / (sol[k] - x[i]), 1
                else:
                    continue
                if room < step:
                    step, block, side = max(0.0, room), int(i), where
            x[free] += step * (sol[:m] - x[free])
            if block >= 0:
                state[block] = side
                x[block] = 0.0 if side < 0 else hi
                continue
            nu = sol[m]
        grad = a @ x - b
        if nu is None:  # every weight sits on a bound: compare the best and the worst pair
            low = np.flatnonzero(state == -1)
            if not len(top) or not len(low):
                return x
            up, down = top[np.argmax(grad[top])], low[np.argmin(grad[low])]
            if grad[up] - grad[down] <= tol_g:
                return x
            state[up] = state[down] = 0
            continue
        wrong = np.where(state == -1, -(grad + nu), np.where(state == 1, grad + nu, 0.0))
        pick = int(np.argmax(wrong))
        if wrong[pick] <= tol_g:
            return x
        state[pick] = 0
    raise RuntimeError("The quadratic program did not converge.")


def min_variance(cov: np.ndarray, max_weight: float = 1.0) -> np.ndarray:
    return solve_qp(cov, np.zeros(len(cov)), max_weight)


def _max_return_corner(mu: np.ndarray, max_weight: float) -> np.ndarray:
    """Highest reachable return under the cap: fill the best assets first."""
    w, left = np.zeros(len(mu)), 1.0
    for i in np.argsort(-mu, kind="stable"):
        w[i] = min(max_weight, left)
        left -= w[i]
    return w


def max_sharpe(mu: np.ndarray, cov: np.ndarray, rf_annual: float = 0.0, max_weight: float = 1.0) -> np.ndarray:
    """Tangency portfolio, by repeated mean-variance problems.

    From weights with excess return m and variance v, the next weights maximize
    w'mu - (lambda / 2) w'Cov w with lambda = m / v. The new pair (m1, v1)
    satisfies m1 >= m (1 + v1 / v) / 2 >= m sqrt(v1 / v), so the Sharpe ratio
    m / sqrt(v) never falls, and the fixed point is the tangency portfolio. If no
    mix beats the risk-free rate the ratio has no useful maximum, and the
    highest-return mix is returned.
    """
    mu, cov = np.asarray(mu, dtype=float), np.asarray(cov, dtype=float)
    _check_cap(len(mu), max_weight)
    w = _max_return_corner(mu, max_weight)
    if w @ mu - rf_annual <= 0:
        return w
    for _ in range(500):
        risk_aversion = (w @ mu - rf_annual) / (w @ cov @ w)
        new = solve_qp(risk_aversion * cov, mu, max_weight, w)
        move = float(np.abs(new - w).max())
        w = new
        if move < 1e-12:
            break
    return w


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
    w_hi = _max_return_corner(mu, max_weight)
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

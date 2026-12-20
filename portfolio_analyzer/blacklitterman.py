"""Black-Litterman expected returns (mirrored in docs/js/models.js).

Historical mean returns are a poor forecast, and optimizers fed with them give
extreme weights. Black-Litterman starts instead from the returns that would
make a reference portfolio optimal ("implied" or equilibrium returns) and moves
them towards the investor's views, as far as the confidence in each view allows.

* implied excess returns   pi = delta * Sigma * w_ref
* views                    P mu = Q + error, error ~ N(0, Omega)
* posterior mean           mu = pi + tau Sigma P' (P tau Sigma P' + Omega)^-1 (Q - P pi)
* posterior covariance     Sigma + tau Sigma - tau Sigma P' (P tau Sigma P' + Omega)^-1 P tau Sigma

Omega is diagonal; a view held with confidence c (0-1) gets
omega_k = (1 - c) / c * p_k tau Sigma p_k' (c = 100% is capped at 99.9%).
"""

from __future__ import annotations

import numpy as np

from .factors import _inverse


def view_matrices(views: list[dict], assets: list[str], rf_annual: float = 0.0):
    """P, Q and confidences from views like
    {"type": "absolute", "asset": "SPY", "value": 0.08, "confidence": 0.5} or
    {"type": "relative", "asset": "EFA", "versus": "SPY", "value": 0.02, "confidence": 0.6}.

    Absolute views are total returns; they are turned into excess returns by
    subtracting ``rf_annual``. Relative views are differences, so the rate cancels.
    """
    p = np.zeros((len(views), len(assets)))
    q = np.zeros(len(views))
    conf = np.zeros(len(views))
    for k, v in enumerate(views):
        p[k, assets.index(v["asset"])] = 1.0
        if v["type"] == "relative":
            p[k, assets.index(v["versus"])] = -1.0
            q[k] = v["value"]
        else:
            q[k] = v["value"] - rf_annual
        conf[k] = min(max(v["confidence"], 0.001), 0.999)
    return p, q, conf


def posterior(cov: np.ndarray, w_ref: np.ndarray, p: np.ndarray, q: np.ndarray, confidence: np.ndarray,
              delta: float = 2.5, tau: float = 0.05) -> dict:
    """Implied and posterior excess returns and the posterior covariance (all annualized)."""
    cov = np.asarray(cov, dtype=float)
    pi = delta * cov @ np.asarray(w_ref, dtype=float)
    if len(q) == 0:
        return {"implied": pi, "posterior": pi.copy(), "cov": cov + tau * cov, "omega": np.zeros(0)}
    ts = tau * cov
    omega = np.array([(1 - c) / c * float(p[k] @ ts @ p[k]) for k, c in enumerate(confidence)])
    middle = _inverse(p @ ts @ p.T + np.diag(omega))
    gain = ts @ p.T @ middle
    mu = pi + gain @ (q - p @ pi)
    post_cov = cov + ts - gain @ p @ ts
    return {"implied": pi, "posterior": mu, "cov": post_cov, "omega": omega}

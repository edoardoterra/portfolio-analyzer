"""Covariance estimators (mirrored in docs/js/models.js).

The sample covariance is noisy when there are few observations per asset, and
optimizers amplify that noise: they put large weights on assets whose risk or
correlations happen to look low in the sample. Shrinkage pulls the estimate
towards a simple, stable target and gives the optimizers better inputs.
"""

from __future__ import annotations

import math

import numpy as np

from .metrics import PERIODS_PER_YEAR


def sample_covariance(returns: np.ndarray, periods_per_year: int = PERIODS_PER_YEAR) -> np.ndarray:
    """Annualized sample covariance (ddof = 1) of a T x N array of returns."""
    return np.cov(np.asarray(returns, dtype=float), rowvar=False, ddof=1).reshape(returns.shape[1], -1) * periods_per_year


def ledoit_wolf(returns: np.ndarray, periods_per_year: int = PERIODS_PER_YEAR) -> tuple[np.ndarray, float]:
    """Ledoit-Wolf shrinkage towards the constant-correlation matrix.

    Ledoit and Wolf (2004), "Honey, I shrunk the sample covariance matrix".
    The target keeps each asset's own variance and replaces every correlation
    with the average correlation. The shrinkage intensity ``delta`` (0 = sample,
    1 = target) minimizes the expected squared error of the estimate.

    Returns the annualized covariance and ``delta``.
    """
    x = np.asarray(returns, dtype=float)
    t, n = x.shape
    if t < 2:
        raise ValueError("Ledoit-Wolf needs at least two observations.")
    x = x - x.mean(axis=0)
    s = x.T @ x / t                                  # sample covariance, divided by T
    var = np.diag(s).copy()
    sd = np.sqrt(var)
    if n == 1:
        return s * periods_per_year, 0.0

    corr = s / np.outer(sd, sd)
    rbar = (corr.sum() - n) / (n * (n - 1))
    target = rbar * np.outer(sd, sd)
    np.fill_diagonal(target, var)

    # pi: sum of the asymptotic variances of the entries of s.
    y = x ** 2
    pi_mat = y.T @ y / t - s ** 2
    pi_hat = pi_mat.sum()

    # rho: asymptotic covariances between the entries of the target and of s.
    theta = (x ** 3).T @ x / t - var[:, None] * s     # theta[i, j] = E[(x_i^2 - s_ii)(x_i x_j - s_ij)]
    rho_off = 0.0
    for i in range(n):
        for j in range(n):
            if i != j:
                rho_off += rbar / 2 * (math.sqrt(var[j] / var[i]) * theta[i, j] + math.sqrt(var[i] / var[j]) * theta[j, i])
    rho_hat = np.trace(pi_mat) + rho_off

    gamma_hat = float(((target - s) ** 2).sum())
    if gamma_hat <= 0:
        return s * periods_per_year, 0.0
    delta = max(0.0, min(1.0, (pi_hat - rho_hat) / gamma_hat / t))
    return (delta * target + (1 - delta) * s) * periods_per_year, float(delta)


def estimate(returns: np.ndarray, method: str = "sample", periods_per_year: int = PERIODS_PER_YEAR) -> np.ndarray:
    """Annualized covariance with the chosen estimator: 'sample' or 'ledoit_wolf'."""
    if method == "sample":
        return sample_covariance(returns, periods_per_year)
    if method == "ledoit_wolf":
        return ledoit_wolf(returns, periods_per_year)[0]
    raise ValueError("method must be 'sample' or 'ledoit_wolf'")

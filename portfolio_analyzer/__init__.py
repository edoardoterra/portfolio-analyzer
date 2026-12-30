"""Portfolio Analyzer: risk, return and optimization for a portfolio of assets."""

from .analysis import analyze
from .data import DataError, load_prices, simple_returns
from .metrics import summary
from .optimize import efficient_frontier, max_sharpe, min_variance, random_portfolios, risk_parity
from .portfolio import monthly_returns, risk_contributions, simulate
from .simulation import bootstrap_paths, fan

__all__ = [
    "analyze", "load_prices", "simple_returns", "DataError", "summary",
    "simulate", "risk_contributions", "monthly_returns",
    "min_variance", "max_sharpe", "risk_parity", "efficient_frontier", "random_portfolios",
    "bootstrap_paths", "fan",
]
__version__ = "2.4.0"

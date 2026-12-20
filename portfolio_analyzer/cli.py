"""Command-line interface.

Examples:
    portfolio-analyzer --tickers SPY,TLT,GLD --period 5y --currency EUR   # live data (needs the [live] extra)
    portfolio-analyzer examples/sample_prices.csv
    portfolio-analyzer prices.csv --weights EQUITY=0.6,BONDS=0.4 --rebalance quarterly
    portfolio-analyzer prices.csv --optimize max-sharpe --max-weight 0.5 --json report.json
"""

from __future__ import annotations

import argparse
import json
import sys

from . import analysis, data, market

PCT = {"total_return", "cagr", "volatility", "max_drawdown", "var_historical", "cvar_historical",
       "var_gaussian", "var_cornish_fisher", "best_period", "worst_period", "hit_rate"}
ROWS = [
    ("cagr", "CAGR"), ("volatility", "Volatility"), ("sharpe", "Sharpe"), ("sortino", "Sortino"),
    ("max_drawdown", "Max drawdown"), ("calmar", "Calmar"), ("var_historical", "VaR (hist.)"),
    ("cvar_historical", "CVaR (hist.)"), ("skewness", "Skewness"), ("excess_kurtosis", "Excess kurtosis"),
]


def _fmt(key: str, value) -> str:
    if value is None:
        return "n/a"
    return f"{value:.2%}" if key in PCT else f"{value:.2f}"


def _parse_weights(text: str) -> dict:
    out = {}
    for part in text.split(","):
        name, _, value = part.partition("=")
        if not value:
            raise argparse.ArgumentTypeError(f"Expected NAME=WEIGHT, got {part!r}")
        out[name.strip()] = float(value)
    return out


def _table(report: dict) -> str:
    columns = ["Portfolio"] + report["assets"]
    width = max(12, *(len(c) + 2 for c in columns))
    lines = ["".ljust(18) + "".join(c.rjust(width) for c in columns)]
    for key, label in ROWS:
        cells = "".join(_fmt(key, report["summary"][c][key]).rjust(width) for c in columns)
        lines.append(label.ljust(18) + cells)
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="portfolio-analyzer", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv", nargs="?", help="wide CSV: Date column, then one price column per asset")
    parser.add_argument("--tickers", help="download from Yahoo Finance instead, e.g. SPY,TLT,GLD")
    parser.add_argument("--period", default="5y", help="history to download with --tickers: 1y, 5y, 10y, max")
    parser.add_argument("--currency", help="with --tickers: convert all prices to this currency (USD, EUR, GBP, CHF, JPY)")
    parser.add_argument("--weights", type=_parse_weights, help="e.g. EQUITY=0.5,BONDS=0.5 (default: equal)")
    parser.add_argument("--optimize", choices=["min-variance", "max-sharpe", "risk-parity"],
                        help="use optimized weights instead of --weights")
    parser.add_argument("--rebalance", default="monthly", choices=["daily", "monthly", "quarterly", "none"])
    parser.add_argument("--risk-free", type=float, default=0.02, help="annual rate, e.g. 0.02 for 2%%")
    parser.add_argument("--var-level", type=float, default=0.95)
    parser.add_argument("--benchmark", help="asset to use as benchmark")
    parser.add_argument("--max-weight", type=float, default=1.0, help="cap per asset for the optimizers")
    parser.add_argument("--start", help="first date YYYY-MM-DD")
    parser.add_argument("--end", help="last date YYYY-MM-DD")
    parser.add_argument("--json", metavar="PATH", help="also write the full report as JSON")
    args = parser.parse_args(argv)

    if not args.csv and not args.tickers:
        parser.error("give a CSV file or --tickers")
    try:
        if args.tickers:
            symbols = [t.strip() for t in args.tickers.split(",") if t.strip()]
            prices = market.prices_from_yahoo(symbols, args.period, args.currency)
            if args.start or args.end:
                prices = prices.loc[args.start:args.end]
        else:
            prices = data.load_prices(args.csv, args.start, args.end)
        common = dict(rebalance=args.rebalance, rf=args.risk_free, level=args.var_level,
                      benchmark=args.benchmark, max_weight=args.max_weight)
        report = analysis.analyze(prices, args.weights, **common)
        if args.optimize:
            key = args.optimize.replace("-", "_")
            report = analysis.analyze(prices, report["optimal"][key]["weights"], **common)
    except (data.DataError, ValueError, RuntimeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    p = report["period"]
    print(f"Period {p['start']} to {p['end']} ({p['observations']} returns), "
          f"rebalance: {args.rebalance}, risk-free: {args.risk_free:.2%}")
    print("Weights: " + ", ".join(f"{a} {w:.1%}" for a, w in report["weights"].items()))
    print()
    print(_table(report))
    dd = report["drawdown"]
    print(f"\nMax drawdown {dd['max_drawdown']:.2%}: peak {dd['peak']}, trough {dd['trough']}, "
          f"recovered {dd['recovery'] or 'not yet'}")
    print("Risk contribution: " + ", ".join(f"{a} {v:.1%}" for a, v in report["risk"]["percent"].items()))
    if report["benchmark"]:
        b = report["benchmark"]
        print(f"Vs {args.benchmark}: beta {b['beta']:.2f}, alpha {b['alpha']:.2%}, "
              f"tracking error {b['tracking_error']:.2%}, information ratio {b['information_ratio']:.2f}")
    print("\nOptimized portfolios (annualized, historical moments):")
    for name, o in report["optimal"].items():
        ws = ", ".join(f"{a} {w:.1%}" for a, w in o["weights"].items())
        print(f"  {name:13s} return {o['return']:.2%}  vol {o['volatility']:.2%}  Sharpe {o['sharpe']:.2f}  [{ws}]")

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
        print(f"\nFull report written to {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

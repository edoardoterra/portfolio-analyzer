"""Refresh the market data published on the `data` branch.

    python scripts/update_market_data.py --out market-data            # live, from Yahoo Finance
    python scripts/update_market_data.py --out docs/dev-data --simulate  # offline, simulated prices

Runs several times a day in .github/workflows/update-data.yml. Exits with code 1
if no asset could be refreshed (the previous data is then left untouched).
Writes `ok`, `total` and `health` (percent of assets refreshed) to $GITHUB_OUTPUT
so the workflow can open an issue when the source is failing.
"""

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from portfolio_analyzer import factors, inflation, market  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True, help="output folder (contents of the data branch)")
    parser.add_argument("--simulate", action="store_true", help="write simulated prices instead of downloading")
    parser.add_argument("--max-age-hours", type=float, default=18, help="refresh daily history when older than this")
    parser.add_argument("--workers", type=int, default=4, help="parallel downloads")
    parser.add_argument("--no-factors", action="store_true", help="skip the factor and inflation files")
    args = parser.parse_args()

    if args.simulate:
        manifest = market.simulate_dataset(args.out)
        spy = next(a for a in manifest["assets"] if a["symbol"] == "SPY")
        dates = market._read_json(args.out / spy["file"])["dates"]
        factors.simulate_factors(args.out, dates, manifest["updated_at"])
        inflation.simulate_inflation(args.out, manifest["updated_at"])
    else:
        universe = market.merge_universe(market.load_universe(), market.load_custom(args.out))
        manifest = market.update(args.out, universe=universe, history_max_age_hours=args.max_age_hours,
                                 workers=args.workers)
        if not args.no_factors:
            for region, status in factors.update_factors(args.out, manifest["updated_at"]).items():
                print(f"factors {region}: {status}")
            for currency, status in inflation.update_inflation(args.out, manifest["updated_at"]).items():
                print(f"inflation {currency}: {status}")

    counts = manifest["counts"]
    total = len(manifest["assets"])
    print(f"{manifest['updated_at']}: {counts['ok']} ok, {counts['stale']} stale, {counts['error']} errors")
    for a in manifest["assets"]:
        if a["status"] != "ok":
            print(f"  {a['status']:5s} {a['symbol']}: {'; '.join(a.get('errors', []))[:200]}")
        for flag in a.get("quality") or []:
            print(f"  check {a['symbol']}: {flag}")
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a", encoding="utf-8") as fh:
        fh.write(f"ok={counts['ok']}\ntotal={total}\nhealth={round(100 * counts['ok'] / max(total, 1))}\n")
    return 0 if counts["ok"] > 0 else 1


if __name__ == "__main__":
    sys.exit(main())

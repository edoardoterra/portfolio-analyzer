"""Refresh the market data published on the `data` branch.

    python scripts/update_market_data.py --out market-data            # live, from Yahoo Finance
    python scripts/update_market_data.py --out docs/dev-data --simulate  # offline, simulated prices

Runs every 30 minutes in .github/workflows/update-data.yml. Exits with code 1
if no asset could be refreshed (the previous data is then left untouched).
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from portfolio_analyzer import market  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True, help="output folder (contents of the data branch)")
    parser.add_argument("--simulate", action="store_true", help="write simulated prices instead of downloading")
    parser.add_argument("--max-age-hours", type=float, default=18, help="refresh daily history when older than this")
    parser.add_argument("--workers", type=int, default=4, help="parallel downloads")
    args = parser.parse_args()

    if args.simulate:
        manifest = market.simulate_dataset(args.out)
    else:
        manifest = market.update(args.out, history_max_age_hours=args.max_age_hours, workers=args.workers)

    counts = manifest["counts"]
    print(f"{manifest['updated_at']}: {counts['ok']} ok, {counts['stale']} stale, {counts['error']} errors")
    for a in manifest["assets"]:
        if a["status"] != "ok":
            print(f"  {a['status']:5s} {a['symbol']}: {'; '.join(a.get('errors', []))[:200]}")
    return 0 if counts["ok"] > 0 else 1


if __name__ == "__main__":
    sys.exit(main())

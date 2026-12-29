"""Handle a "Request a ticker" issue: validate the ticker and add it to the data branch.

Run by .github/workflows/request-ticker.yml. The issue text is read from the
event file written by GitHub (never interpolated into a shell command), and the
reply for the issue is written to the file given with --reply.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from portfolio_analyzer import market  # noqa: E402


def ticker_from_issue(body: str) -> str:
    """The answer under the '### Ticker' heading of the issue form."""
    m = re.search(r"###\s*Ticker\s*\n+\s*([^\n]+)", body or "")
    return m.group(1).strip() if m else ""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--reply", type=Path, required=True)
    args = parser.parse_args()
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    issue = event["issue"]
    symbol = ticker_from_issue(issue.get("body") or "")
    if not symbol:
        ok, msg = False, "I could not find a ticker in this issue. Please use the \"Request a ticker\" form."
    else:
        ok, msg = market.add_custom(args.out, symbol, issue=issue["number"])
    args.reply.write_text(msg + "\n", encoding="utf-8")
    print(("ADDED " if ok else "REJECTED ") + msg)
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a", encoding="utf-8") as fh:
        fh.write(f"added={'true' if ok else 'false'}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

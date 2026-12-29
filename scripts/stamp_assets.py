"""Stamp the dashboard's files with a version taken from their content.

GitHub Pages lets browsers keep files for ten minutes. Without a stamp, right after
an update a visitor could get the new page with the old styles or scripts. With
``style.css?v=1a2b3c4d`` a changed file has a new address, so page and files always match.

    python scripts/stamp_assets.py           # after changing anything in docs/css or docs/js
    python scripts/stamp_assets.py --check   # what the tests do
"""

import hashlib
import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"
LINK = re.compile(r'((?:src|href)="(?:js|css)/[\w./-]+?\.(?:js|css))(?:\?v=\w+)?"')


def version() -> str:
    digest = hashlib.sha256()
    for path in sorted([*DOCS.glob("css/*.css"), *DOCS.glob("js/**/*.js")]):
        digest.update(path.relative_to(DOCS).as_posix().encode())
        digest.update(path.read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:8]


def stamped(html: str) -> str:
    return LINK.sub(rf'\1?v={version()}"', html)


def main() -> int:
    page = DOCS / "index.html"
    html = page.read_text(encoding="utf-8")
    new = stamped(html)
    if "--check" in sys.argv:
        if new != html:
            print("docs/index.html has an old stamp: run python scripts/stamp_assets.py")
        return int(new != html)
    page.write_text(new, encoding="utf-8", newline="\n")
    print(version())
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Every text of the dashboard must exist in every language, with the same placeholders.

English is the source: the English text is the key (see docs/js/i18n.js). The test
collects every text passed to T() or rich(), every data-t in index.html, and the
names that come from data, then looks them up in docs/js/lang/*.js.
"""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
JS = ROOT / "docs" / "js"
LANGS = ("it", "fr")
STRING = re.compile(r'"((?:[^"\\]|\\.)*)"')
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")


def first_argument(text: str, start: int) -> str:
    """Source of the first argument of the call whose bracket opens just before ``start``."""
    depth, quote, i = 0, "", start
    while i < len(text):
        c = text[i]
        if quote:
            if c == "\\":
                i += 1
            elif c == quote:
                quote = ""
        elif c in "\"'`":
            quote = c
        elif c in "([{":
            depth += 1
        elif c in ")]}":
            if depth == 0:
                break
            depth -= 1
        elif c == "," and depth == 0:
            break
        i += 1
    return text[start:i]


def source_texts() -> set[str]:
    keys = set()
    for name in ("kit", "app", "sections", "format", "guide", "gaps"):
        code = (JS / f"{name}.js").read_text(encoding="utf-8")
        for m in re.finditer(r"(?<!\w)(?:T|I\.rich)\(", code):
            arg = first_argument(code, m.end())
            # In "cond ? a : b" only the results are texts; in T(map[key]) the values are.
            arg = re.sub(r'(?:===|!==)\s*"[^"]*"', "", arg)
            keys |= {json.loads(f'"{s}"') for s in STRING.findall(arg)}
        # names handed to T() through a variable
        for block in re.findall(r"const (?:groups|FACTOR|lead) = .*?;\n", code, re.S):
            keys |= {json.loads(f'"{s}"') for s in STRING.findall(block) if " " in s}
            if "FACTOR" in block:
                keys |= {name for name, _ in re.findall(r'\["([A-Z]\w+)", "([^"]+)"\]', block)}
        keys |= {s for _, s in re.findall(r' b\("(\w+)", "([^"]+)"', code)}
        # sentences with bold numbers: say("id", "text", …) and the steps of the guided readings
        for m in re.finditer(r'(?<!\w)say\("[\w-]+", ', code):
            arg = re.sub(r'(?:===|!==)\s*"[^"]*"', "", first_argument(code, m.end()))
            keys |= {json.loads(f'"{s}"') for s in STRING.findall(arg)}
        if name == "guide":
            for m in re.finditer(r"\btext: ", code):
                arg = first_argument(code, m.end())
                keys |= {json.loads(f'"{s}"') for s in STRING.findall(arg) if " " in s}
    for name in ("engine", "live", "app", "sections"):  # errors shown to the reader
        code = (JS / f"{name}.js").read_text(encoding="utf-8")
        keys |= set(re.findall(r'(?:new (?:Data)?Error|startSample)\("([^"]+[.!])"\)', code))
    html = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
    for m in re.finditer(r"<(\w+)[^>]*\sdata-t(?=[\s>])[^>]*>([^<]*)<", html):
        keys.add(re.sub(r"\s+", " ", m.group(2)).strip().replace("&amp;", "&"))
    keys |= set(re.findall(r'(?:data-t-[a-z-]+|data-simple)="([^"]+)"', html))
    return {k for k in keys if re.search(r"[A-Za-z]", k) and k not in {"it", "fr"}}


def node(script: str):
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True, cwd=JS)
    return json.loads(out.stdout)


def data_texts() -> set[str]:
    """Texts that live in the models and in the list of assets."""
    data = node("""
      const M = require('./models.js'); global.window = {}; require('./info.js'); require('./config.js');
      console.log(JSON.stringify([...M.SCENARIOS.flatMap((s) => [s.name, s.short, s.about]), ...Object.values(M.STRATEGY_NAMES),
        ...Object.values(M.MODEL_NAMES), ...Object.values(window.PA_INFO).map((i) => i.group),
        ...window.PA_CONFIG.examples.map((e) => e.name), ...Object.values(window.PA_CONFIG.plain)]));""")
    universe = json.loads((ROOT / "portfolio_analyzer" / "data" / "universe.json").read_text(encoding="utf-8"))
    return set(data) | {a["category"] for a in universe["assets"]} | {"Requested"}


@pytest.fixture(scope="module")
def packs():
    return node("global.window = {}; for (const l of ['it', 'fr']) require('./lang/' + l + '.js');"
                "console.log(JSON.stringify(window.PA_LANG))")


# The same in every language: names, symbols and technical terms.
SAME = {"Alpha", "Beta", "Taper", "EWMA", "GARCH(1,1)", "Q4 2018", "2008", "Covid-19", "Dot-com", "beta", "t"}


@pytest.mark.parametrize("lang", LANGS)
def test_every_text_is_translated(packs, lang):
    ui = packs[lang]["ui"]
    missing = sorted(k for k in source_texts() | data_texts() if k not in ui and k not in SAME)
    assert not missing, f"{len(missing)} texts missing in {lang}: {missing[:20]}"


@pytest.mark.parametrize("lang", LANGS)
def test_placeholders_match(packs, lang):
    for key, value in packs[lang]["ui"].items():
        assert set(re.findall(r"\{\w+\}", key)) == set(re.findall(r"\{\w+\}", value)), key
        assert value.strip(), key


@pytest.mark.parametrize("lang", LANGS)
def test_explanations_are_complete(packs, lang):
    source = node("global.window = {}; require('./info.js'); console.log(JSON.stringify(window.PA_INFO))")
    info = packs[lang]["info"]
    assert set(info) == set(source)
    for key, item in info.items():
        assert {"title", "what", "read"} <= set(item), key
        assert set(item) <= {"title", "what", "read", "formula"}, key


def test_no_unused_translations(packs):
    known = source_texts() | data_texts()
    unused = sorted(k for k in packs["it"]["ui"] if k not in known)
    assert not unused, unused[:20]

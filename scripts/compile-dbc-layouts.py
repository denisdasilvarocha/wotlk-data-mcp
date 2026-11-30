"""Freeze WoWDBDefs schema metadata for 3.3.5.12340.

Run with the pinned WoWDBDefs checkout as the argument. This reads schema
definitions only. The generated JSON is CC BY-SA 4.0 (see NOTICE).
"""

import json
import re
import sys
from pathlib import Path

BUILD = (3, 3, 5, 12340)
REVISION = "8308f39154b540e71e7e6e896be1ae28261f4e8c"
UNSIGNED_COLORS = {
    "PowerDisplay": {"Red", "Green", "Blue"},
    "SpellChainEffects": {"Alpha", "Red", "Green", "Blue"},
}


def includes_build(line):
    for versions in line.removeprefix("BUILD ").split(", "):
        bounds = [tuple(map(int, version.split("."))) for version in versions.split("-")]
        if bounds[0] <= BUILD <= bounds[-1]:
            return True
    return False


def layout(path):
    column_text, *versions = re.split(r"\n\s*\n", path.read_text(encoding="utf-8").strip())
    matches = [
        definition.splitlines()
        for definition in versions
        if any(includes_build(line) for line in definition.splitlines() if line.startswith("BUILD "))
    ]
    if not matches:
        return []
    if len(matches) != 1:
        raise ValueError(f"{path.name}: ambiguous 12340 layouts")

    columns = {}
    for line in column_text.splitlines()[1:]:
        declaration = re.fullmatch(
            r"([a-z]+)(?:<([^<>]+)>)?\s+(\w+)(\?)?", line.split("//", 1)[0].strip()
        )
        kind, foreign, name, unverified = declaration.groups()
        columns[name] = kind, foreign, bool(unverified)

    result = []
    for line in matches[0]:
        if line.startswith(("BUILD ", "LAYOUT ", "COMMENT ")):
            continue
        entry = re.fullmatch(
            r"(?:\$([a-z,]+)\$)?(\w+)(?:<(u?)(\d+)>)?(?:\[(\d+)\])?",
            line.split("//", 1)[0].strip(),
        )
        annotation, name, unsigned, width, count = entry.groups()
        kind, foreign, unverified = columns[name]
        if annotation not in (None, "id") or width not in (None, "8", "32"):
            raise ValueError(f"{path.name}: unsupported WDBC field {line}")
        # WoWDBDefs shares these annotations across builds; use Wrath's types.
        if foreign == "SoundKit::ID":
            foreign = "SoundEntries::ID"
        if width == "8" and name in UNSIGNED_COLORS.get(path.stem, ()):
            unsigned = "u"
        if width:
            code = ("u" if unsigned else "i") + width
        else:
            code = {"float": "f32", "string": "s", "locstring": "l"}[kind]
        result.append(
            " ".join(filter(None, [
                name + ("?" if unverified else ""),
                code + (f"[{count}]" if count else ""),
                "key" if annotation == "id" else None,
                foreign if not unverified else None,
            ]))
        )
    return result


def main():
    definitions = Path(sys.argv[1]) / "definitions"
    tables = {}
    for path in sorted(definitions.glob("*.dbd"), key=lambda p: p.name.lower()):
        fields = layout(path)
        if fields:
            tables[path.stem] = fields
    if "Spell" not in tables:
        raise ValueError("Expected WoWDBDefs checkout with build-12340 definitions")
    destination = Path(__file__).resolve().parents[1] / "src" / "dbc-layouts.json"
    package = {
        "source": f"https://github.com/wowdev/WoWDBDefs/tree/{REVISION}/definitions",
        "revision": REVISION,
        "license": "CC-BY-SA-4.0",
        "tables": tables,
    }
    destination.write_text(json.dumps(package, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

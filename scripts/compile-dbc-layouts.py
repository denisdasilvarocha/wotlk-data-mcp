"""Freeze WoWDBDefs schema metadata for 3.3.5.12340.

Run with a clean copy of the pinned WoWDBDefs definitions in a Git checkout.
This reads schema definitions only. The generated JSON is CC BY-SA 4.0
(see NOTICE).
"""

import hashlib
import json
import re
import subprocess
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


def layout(path, data):
    column_text, *versions = re.split(r"\n\s*\n", data.decode("utf-8").strip())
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


def pinned_definitions(checkout):
    git = ["git", "--no-replace-objects", "-C", str(checkout)]
    head = subprocess.check_output([*git, "rev-parse", "--verify", "HEAD"]).decode().strip()
    if head != REVISION:
        raise ValueError(f"Expected WoWDBDefs revision {REVISION}; found {head}")
    root = subprocess.check_output([*git, "rev-parse", "--show-toplevel"]).decode().strip()
    if checkout.resolve() != Path(root).resolve():
        raise ValueError("Expected the root of the WoWDBDefs checkout")

    staged = subprocess.run(
        [*git, "diff", "--cached", "--quiet", "--no-ext-diff", REVISION, "--", "definitions"],
        check=False,
    )
    if staged.returncode == 1:
        raise ValueError("Staged changes to the pinned WoWDBDefs definitions")
    staged.check_returncode()

    tree = subprocess.check_output([*git, "ls-tree", "-r", "-z", f"{REVISION}:definitions"])
    expected = {}
    for entry in tree.decode("utf-8").split("\0")[:-1]:
        metadata, name = entry.split("\t", 1)
        path = Path(name)
        if path.suffix == ".dbd":
            _, kind, oid = metadata.split()
            if kind != "blob":
                raise ValueError(f"Unexpected object type for pinned definition {path}")
            expected[path] = oid

    definitions = checkout / "definitions"
    actual = {path.relative_to(definitions) for path in definitions.rglob("*.dbd")}
    if definitions.is_symlink() or actual != expected.keys():
        missing = ", ".join(sorted(path.as_posix() for path in expected.keys() - actual))
        extra = ", ".join(sorted(path.as_posix() for path in actual - expected.keys()))
        raise ValueError(f"Expected pinned DBD files (missing: {missing}; additional: {extra})")

    for relative in sorted(expected, key=lambda path: path.as_posix().lower()):
        path = definitions / relative
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Expected a regular DBD file: {relative}")
        data = path.read_bytes()
        # A Git blob ID hashes its type and size header followed by its exact bytes.
        blob = hashlib.sha1(f"blob {len(data)}\0".encode("ascii"))
        blob.update(data)
        if blob.hexdigest() != expected[relative]:
            raise ValueError(f"Modified DBD file: {relative}")
        yield path, data


def main():
    checkout = Path(sys.argv[1])
    tables = {}
    for path, data in pinned_definitions(checkout):
        fields = layout(path, data)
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

"""Check current workflow, release and replay evidence against the original registers."""

import argparse
import csv
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
ROOT = HERE.parents[1]
DESKTOP = {
    "Desktop": {"In source", "Verify runtime", "Partial"},
    "Desktop + Workspace": {"Partial"},
    "Workspace": {"Workspace only"},
    "Apple": {"Apple-specific"},
    "Other client": {"Other platform"},
    "Release check": {"Release check"},
}
RELEASE = {
    "Local verification", "Runtime required", "Device required", "External dependency",
    "Separate client", "Signed candidate",
}
ROUTES = ("Direct", "Via gateway", "With resume")
REPLAY = ("Probe", "Expected outcome", *ROUTES, "Related checks", "Surface")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def rows(file, key):
    with file.open(encoding="utf-8-sig", newline="") as stream:
        result = {}
        for row in csv.DictReader(stream):
            check(None not in row and None not in row.values(), f"Malformed record in {file.name}")
            code = row[key]
            check(code and code not in result, f"Empty or duplicate {key} in {file.name}: {code}")
            result[code] = row
        return result


def match(actual, baseline, fields):
    check(list(actual) == list(baseline), f"IDs or order differ, starting with {list(baseline)[:1]}")
    for key, row in actual.items():
        for name, source in fields.items():
            check(row[name] == baseline[key][source], f"{key}: {name} differs from original {source}")


def replay(reports):
    base = rows(HERE / "hq-v2-observations.csv", "Probe")
    check(len(base) == 72, "Expected 72 original probes")
    path = HERE / "current-replay.csv"
    if reports:
        # Validate every probe name and all three inputs before replacing the derived table.
        table = {key: {f: row[f] for f in ("Probe", "Expected outcome", "Related checks", "Surface")}
                 for key, row in base.items()}
        for route, report in zip(ROUTES, reports):
            run = rows(report, "Probe")
            match(run, base, {"Expected outcome": "Expected outcome"})
            for key, row in run.items():
                check(row.get(route) in {"Matches", "Differs"}, f"{key}: invalid {route} result")
                table[key][route] = row[route]
        with path.open("w", encoding="utf-8", newline="") as out:
            writer = csv.DictWriter(out, REPLAY, lineterminator="\n")
            writer.writeheader()
            writer.writerows(table.values())
    current = rows(path, "Probe")
    match(current, base, {key: key for key in REPLAY if key not in ROUTES})
    for route in ROUTES:
        for key, row in current.items():
            check(row[route] in {"Matches", "Differs"}, f"{key}: unknown {route} result")
        different = [key for key, row in current.items() if row[route] != "Matches"]
        print(route, str(len(current) - len(different)) + "/" + str(len(current)), *different)
        # Do not conceal missing data in a bare gateway projection. A change
        # to this list needs a new investigation, even if it is an improvement.
        expected = ["B16", "B35", "B41", "B42"] if route == "Via gateway" else []
        check(different == expected, f"Review changed outcomes for {route}")


def validate(apple):
    paths, upstream = set(), set()
    for group, key, count in [("workflows", "ID", 258), ("release", "Ref", 42)]:
        base = rows(HERE / f"hq-v2-{group}.csv", key)
        current = rows(HERE / f"current-{group}.csv", key)
        check(len(base) == count, f"Expected {count} original {group} rows")
        fields = ({"Workflow": "Workflow", "Area": "Area", "Original Mac status": "Mac status"}
                  if group == "workflows" else
                  {"Release finding": "Release finding", "Applies to": "Applies to", "Original evidence": "Evidence"})
        match(current, base, {**fields, "Priority": "Priority"})
        for code, row in current.items():
            if group == "workflows":
                check(row["Primary Mac assessment"] in DESKTOP.get(row["Current path"], set()),
                      f"{code}: invalid assessment for the named path")
            else:
                check(row["Review state"] in RELEASE, f"{code}: unknown release state")
            check(row["Current behavior and limits"].strip(), f"{code}: missing review")
            for field in ("Implementation", "Checks or review evidence"):
                for text in row[field].split(" | "):
                    path = Path(text)
                    check(text and not path.is_absolute() and ".." not in path.parts, f"{code}: invalid path {text}")
                    if text.startswith("HQ/"):
                        upstream.add(path.relative_to("HQ"))
                    else:
                        paths.add(path)
        if group == "workflows":
            gaps = [row for row in current.values() if row["Original Mac status"] in {"Missing", "Partial"}]
            high = [row for row in gaps if row["Priority"] == "P0"]
            check((len(gaps), len(high)) == (205, 49), "Original gap or P0 count changed")
            for label, subset in [("All", current.values()), ("Original gaps", gaps), ("Original P0 gaps", high)]:
                print(label, len(subset), dict(Counter(row["Primary Mac assessment"] for row in subset)))
        else:
            print("Release findings", count, dict(Counter(row["Review state"] for row in current.values())))
    for path in sorted(paths):
        check((ROOT / path).is_file(), f"Missing local evidence {path}")
    print("Verified local paths", len(paths))
    if apple:
        for path in sorted(upstream):
            check((apple / path).is_file(), f"Missing native evidence {path}")
        print("Verified Apple paths", len(upstream))
    else:
        print(f"Skipped {len(upstream)} Apple paths. Use --apple-tree with the assembled simulator source.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--apple-tree", type=Path, help="Assembled, patched public HQ source directory")
    cli.add_argument("--record", nargs=3, type=Path, metavar=("DIRECT", "GATEWAY", "RESUME"),
                     help="Regenerate current-replay.csv from three complete replay.py reports")
    options = cli.parse_args()
    validate(options.apple_tree)
    replay(options.record)

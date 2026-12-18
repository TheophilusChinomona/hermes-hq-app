"""Cross-check the Mac work register and export a per-feature verification index.

A link to a passing suite is coverage evidence for a group, not a claim that
every inventory row has an independent end-to-end test.
"""
import argparse
import csv
from collections import Counter
from pathlib import Path
import re

from mac_cases import case_evidence, clean_log, requested_checks

HERE = Path(__file__).resolve().parent.parent
ROOT = HERE.parents[1]
COUNTS = {"G": 28, "QA": 23, "OS": 9, "INT": 22, "DEC": 4, "REL": 5}


def require(condition, explanation):
    if not condition:
        raise ValueError(explanation)


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    require(rows and all(None not in row and None not in row.values() for row in rows), f"Malformed {path.name}")
    return rows


def unique(rows, field):
    result = {row[field]: row for row in rows}
    require(len(rows) == len(result) and "" not in result, f"Duplicate or empty {field}")
    return result


def check_run(path):
    text = clean_log(path)
    passed = re.findall(r"^ℹ pass (\d+)$", text, re.M)
    require(len(passed) == 1 and int(passed[0]) > 0, "Use the complete npm run check output")
    for field in ("fail", "cancelled", "skipped", "todo"):
        require(re.findall(rf"^ℹ {field} (\d+)$", text, re.M) == ["0"], f"Nonzero or missing unit {field}")
    started = re.findall(r"^Running (\d+) tests? using ", text, re.M)
    finished = re.findall(r"^ +(\d+) passed \(", text, re.M)
    require(len(started) == 1 and started == finished, "The full Electron run must pass without exclusions")
    suites = Counter(re.findall(r"^ +✓ +\d+ (tests/[\w./-]+\.spec\.ts):\d+:\d+ ", text, re.M))
    require(sum(suites.values()) == int(finished[0]), "Missing per-test Electron output")
    print(f"{passed[0]} unit and {finished[0]} Electron tests passed in the supplied log.")
    return suites


def check_replays(folder):
    columns = {"direct": "Direct", "gateway": "Via gateway", "resume": "With resume"}
    expected = {f"B{i:02}" for i in range(1, 73)}
    results = {}
    for name, field in columns.items():
        probes = unique(read_csv(folder / (name + ".csv")), "Probe")
        require(probes.keys() == expected, f"Incomplete {name} replay")
        for key, row in probes.items():
            value = row[field]
            require(value in ("Matches", "Differs"), f"Unknown {name} result for {key}")
            results.setdefault(key, []).append(f"{field} {value.lower()}")
    return results


def spreadsheet_text(value):
    if value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-log", type=Path, help="Unfiltered npm run check log from the same revision")
    parser.add_argument("--replays", type=Path, help="Directory with direct.csv, gateway.csv and resume.csv")
    parser.add_argument("--export", type=Path, help="Write the per-feature CSV outside the source inventory")
    parser.add_argument("--integration-log", type=Path, action="append", default=[],
                        help="Receipt from a successful isolated run. Repeat to supply each run.")
    parser.add_argument("--require-cases", action="store_true", help="Require named evidence for every Mac item")
    args = parser.parse_args()
    suites = check_run(args.check_log) if args.check_log else None
    replay = check_replays(args.replays) if args.replays else {}
    work = unique(read_csv(HERE / "mac-verification.csv"), "Work item")
    expected = {f"{group}{i:02}" for group, count in COUNTS.items() for i in range(1, count + 1)}
    original = re.findall(r"^- \[[ x]\] \*\*([A-Z]+\d{2}) · ", (HERE / "mac-remaining.md").read_text(), re.M)
    require(len(original) == len(expected) and set(original) == expected, "Work register changed")
    require(work.keys() == expected, f"Incorrect verification IDs {work.keys() ^ expected}")
    for item, row in work.items():
        paths = row["Checks and references"].split()
        require(paths and row["Verification"] and row["Observed behavior"], f"Missing evidence for {item}")
        for path in paths:
            target = (ROOT / path).resolve()
            require(ROOT in target.parents and target.is_file(), f"{item} missing {path}")
            if suites is not None and path.endswith(".spec.ts"):
                require(suites[path], f"{item} was not run in {path}")
    inventory = unique(read_csv(HERE / "mac-remaining-index.csv"), "ID")
    require(len(inventory) == 1024, "Source inventory size changed")
    criteria = requested_checks(HERE, inventory, read_csv, unique)
    cases = case_evidence(HERE, ROOT, inventory, replay, args, read_csv, require)
    linked = set()
    excluded = 0
    evidence = []
    for ident, row in inventory.items():
        links = row["Related work"].split(", ")
        if links == ["Excluded"]:
            require(row["Review basis"] == "Outside Mac", f"Unexplained exclusion {ident}")
            excluded += 1
            evidence.append([ident, row["Inventory"], row["Subject"], criteria[ident], "Outside Mac", "", "", "", "", "",
                             row["Evidence or next check"], row["Source inventory"]])
            continue
        require(len(links) == len(set(links)) and set(links) <= expected, f"Unknown link for {ident}")
        linked.update(links)
        methods = list(dict.fromkeys(work[item]["Verification"] for item in links))
        remaining = [work[item]["Remaining verification"] for item in links if work[item]["Remaining verification"]]
        checks = dict.fromkeys(path for item in links for path in work[item]["Checks and references"].split())
        refs = [f"{path} ({suites[path]} passed)" if suites and path in suites else path for path in checks]
        details = " ".join(work[item]["Observed behavior"] for item in links)
        if ident in replay:
            details = ". ".join(replay[ident]) + "."
        named = cases[ident]
        evidence.append([ident, row["Inventory"], row["Subject"], criteria[ident],
                         "\n".join(f"{result} · {exercise}" for result, exercise, _ in named) or "Group check only",
                         "\n".join(key for _, _, key in named), ", ".join(methods),
                         row["Related work"], details, "\n".join(refs),
                         " ".join(dict.fromkeys(remaining)), row["Source inventory"]])
    require(excluded == 64 and linked == expected, f"Check exclusions or missing work {expected - linked}")
    print(f"{len(work)} work items, {len(inventory) - excluded} linked Mac rows, {excluded} outside Mac.")
    if args.export:
        require(args.export.suffix == ".csv" and HERE not in args.export.resolve().parents,
                "Write the generated checklist separately from the source inventory")
        args.export.parent.mkdir(parents=True, exist_ok=True)
        with args.export.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["ID", "Area", "Feature or scenario", "Original acceptance or review note",
                             "Specific exercise and result", "Named checks", "Group evidence type", "Work items",
                             "Group evidence or exact replay", "Checks and references", "Remaining checks for group",
                             "Source inventory"])
            writer.writerows([spreadsheet_text(value) for value in row] for row in evidence)


if __name__ == "__main__":
    main()

"""Join the v1 acceptance criteria to named test results without treating a suite as a feature pass."""
from collections import defaultdict
from pathlib import Path
import re


# The older assessments are intentionally preserved in their original inventories.
# Only the requested behavior is copied here. Status comes from the supplied runs.
ACCEPTANCE = {
    "mac-carryover.csv": ("ID", "Remaining work or review note"),
    "mac-preferences.csv": ("Ref", "Review note"),
    "hq-v2-actions.csv": ("Ref", "Test or handoff"),
    "hq-v2-details.csv": ("Ref", "What to verify"),
    "current-release.csv": ("Ref", "Current behavior and limits"),
    "hq-v2-shortcuts.csv": ("Ref", "Acceptance test"),
    "hq-v2-routes.csv": ("Ref", "What to verify"),
    "hq-v2-settings.csv": ("Ref", "What still needs a test"),
    "hq-v2-chat.csv": ("Check", "HQ behavior and acceptance test"),
    "current-replay.csv": ("Probe", "Expected outcome"),
}


def requested_checks(folder, inventory, read_csv, unique):
    sources = {name: unique(read_csv(folder / name), key) for name, (key, _) in ACCEPTANCE.items()}
    result = {}
    for ident, row in inventory.items():
        source = row["Source inventory"]
        item = sources[source][ident]
        text = item[ACCEPTANCE[source][1]].strip()
        if source == "hq-v2-shortcuts.csv":
            text = item["HQ shortcut"] + " · " + text
        elif source == "mac-preferences.csv":
            text = item["HQ key or prefix"] + " · " + text
        result[ident] = text or row["Evidence or next check"]
    return result


def clean_log(path):
    return re.sub(r"\x1b\[[\d;]*m", "", path.read_text(encoding="utf-8"))


def results(path):
    """Capture only successful test names from Node and Playwright, excluding application log output."""
    tests = defaultdict(list)
    if path:
        text = clean_log(path)
        for title in re.findall(r"^\s*✔ (.+?) \([\d.]+ms\)$", text, re.M):
            tests["Unit"].append(title)
        for file, title in re.findall(r"^ +✓ +\d+ (tests/[\w./-]+\.spec\.ts):\d+:\d+ › (.+?) \([^)]+\)$", text, re.M):
            tests[file].append(title)
    return tests


def case_evidence(folder, root, inventory, replay, args, read_csv, require):
    """Each mapping names a particular exercise and the part of the original requirement it checks."""
    tests = results(args.check_log)
    integrations = [clean_log(path) for path in args.integration_log]
    here = folder / "mac-cases.csv"
    by_feature = defaultdict(list)
    known = {key for key, row in inventory.items() if row["Review basis"] != "Outside Mac"}
    sources = {}
    for i, row in enumerate(read_csv(here), 2):
        name = f"{here.name}:{i}"
        ids = row["IDs"].split()
        file, key, detail = row["Check"], row["Case"], row["Exercise"]
        kind = row["Method"]
        require(ids and len(set(ids)) == len(ids) and set(ids) <= known, f"{name} unknown or repeated ID")
        require(file and key.strip() and detail.strip(), f"{name} missing case or scope")
        if file not in sources:
            p = (root / file).resolve()
            require(root in p.parents and p.is_file(), f"{name} missing {file}")
            sources[file] = p.read_text(encoding="utf-8")
        require(key in sources[file], f"{name} changed case in {file}: {key}")
        outcome = "No log supplied"
        if kind in ("Electron", "Unit"):
            suffix = ".spec.ts" if kind == "Electron" else ".test.ts"
            require(file.endswith(suffix), f"{name} expected {suffix}")
            if args.check_log:
                names = tests[file if kind == "Electron" else "Unit"]
                matches = [title for title in names if key in title]
                require(matches, f"{name} expected a passing {kind} test for {key}")
                outcome = "Case passed" if len(matches) == 1 else f"{len(matches)} matching cases passed"
        elif kind == "Integration":
            if integrations:
                require(any(key in log for log in integrations), f"{name} missing receipt for {key}")
                outcome = "Observation recorded"
        elif kind == "Source":
            outcome = "Source review only"
        else:
            raise ValueError(f"{name} unknown method {kind}")
        for ident in ids:
            case = (outcome, detail, f"{kind} · {file} · {key}")
            require(case not in by_feature[ident], f"{name} duplicate case for {ident}")
            by_feature[ident].append(case)

    for ident in known:
        if inventory[ident]["Source inventory"] == "current-replay.csv":
            detail = ". ".join(replay.get(ident, [])) or "No replay supplied"
            by_feature[ident].append(("Replay", detail, f"docs/parity-v2/checks/replay.py · {ident}"))
    for row in read_csv(folder / "hq-v2-chat.csv"):
        for probe in row["Probes"].split():
            if probe in replay:
                detail = ". ".join(replay[probe])
                by_feature[row["Check"]].append(("Related replay", detail, f"docs/parity-v2/checks/replay.py · {probe}"))
    missing = sorted(known - by_feature.keys())
    print(f"{len(known) - len(missing)} Mac entries with named evidence, {len(missing)} without.")
    if args.require_cases:
        require(not missing, "Missing named evidence for " + ", ".join(missing))
    return by_feature

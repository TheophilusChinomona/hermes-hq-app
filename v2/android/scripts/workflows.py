"""Validate the HQ 2 workflow map. With area numbers, emit AndroidJUnitRunner's class selector."""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "com.hqbot.android"
TESTS = ROOT / "app/src/androidTest/java" / PACKAGE.replace(".", "/")
MANIFEST = ROOT / "scripts/workflows.txt"
# These require changing permissions or replacing the installed application.
SEPARATE = {
    "WidgetLauncherDeviceTest#pinOpenAndWithdrawTheReviewedHomeScreenContent",
    "LauncherDeviceTest#onTheDisposablePhoneOnlySwitchLauncherAndRestoreSharingAndShortcutTargets",
    "VoiceProgressDeviceTest#notificationPermissionMuteAndEndAreBoundToTheVisibleCall",
    "UpgradeDeviceTest#isolatedAccountsSurviveUpgradeRestartAndRollback",
}


def workflow_ids(spec):
    """Expand the ranges used in the iOS acceptance list without crossing categories."""
    result = []
    for item in spec.split():
        match = re.fullmatch(r"([A-Z])([0-9]{2})(?:-\1([0-9]{2}))?", item)
        if not match or (match[3] and match[3] < match[2]):
            raise ValueError(f"Invalid workflow range {item}")
        result.extend(f"{match[1]}{i:02d}" for i in range(int(match[2]), int(match[3] or match[2]) + 1))
    if not result:
        raise ValueError("An area has no original workflow IDs")
    return result


def mobile_areas(matrix, delivery):
    """Require one home per original ID, including explicit Windows exclusions."""
    inventory = Counter((row["ID"], row["Scope"] == "Windows") for row in delivery)
    index = Counter()
    names = []
    for row in matrix:
        area, spec = row["Area"], row["Original workflow IDs"]
        ids = workflow_ids(spec)
        if len(ids) != int(row["Workflow count"]):
            raise ValueError(f"Check the workflow count in {area}")
        windows = area == "Windows only"
        index.update((key, windows) for key in ids)
        if not windows:
            names.append((area, spec))
    if index != inventory or sum(index.values()) != len({key for key, _ in index}):
        raise ValueError("Check missing, repeated or misplaced workflow IDs against docs/hq-delivery.csv")
    return names


def scenarios():
    docs = ROOT.parent / "docs"
    with (docs / "ios-rebuild.csv").open(encoding="utf-8-sig", newline="") as matrix, \
            (docs / "hq-delivery.csv").open(encoding="utf-8-sig", newline="") as delivery:
        names = mobile_areas(csv.DictReader(matrix), csv.DictReader(delivery))
    lines = [row for row in (ROOT / "WORKFLOWS.md").read_text().splitlines() if re.match(r"^\| \d+ \|", row)]
    if len(names) != len(lines):
        raise ValueError("Check the workflow count against docs/ios-rebuild.csv")
    for index, ((area, ids), line) in enumerate(zip(names, lines), 1):
        if not line.startswith(f"| {index} | {area}<br>{ids} | "):
            raise ValueError(f"Check area {index} ({area}) in WORKFLOWS.md")
        source = re.search(r"\]\((app/src/main/[^)]+\.kt)\)", line)
        if source is None or not (ROOT / source[1]).is_file():
            raise ValueError(f"Missing source in area {index}")
    return [area for area, _ in names]


def method_index():
    methods = set()
    for file in TESTS.glob("*.kt"):
        source = file.read_text()
        for name in re.findall(r"@Test(?:\([^)]*\))?\s+fun\s+(\w+)", source):
            methods.add(file.stem + "#" + name)
    return methods


def selections(names, methods):
    groups = {}
    entries = None
    for number, line in enumerate(MANIFEST.read_text().splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            key = line[1:-1]
            if key not in names or key in groups:
                raise ValueError(f"Check area heading at {MANIFEST.name} line {number}")
            entries = groups[key] = []
        elif entries is None or line not in methods or line in entries:
            raise ValueError(f"Check method at {MANIFEST.name} line {number} ({line})")
        else:
            entries.append(line)
    for name in names:
        if not groups.get(name):
            raise ValueError(f"No device checks selected for {name}")
    mapped = {test for checks in groups.values() for test in checks}
    if mapped != methods - SEPARATE or not SEPARATE.issubset(methods):
        raise ValueError("Account for every device method in workflows.txt or its separate harness: " +
                         ", ".join(sorted((mapped ^ (methods - SEPARATE)) | (SEPARATE - methods))))
    return groups


def audit(groups, reports):
    """Combine disjoint shards from one run. A retry cannot hide a failure."""
    expected = {test for checks in groups.values() for test in checks}
    identity = None
    results = {}
    for report in reports:
        hashes = report["sha256"]
        api = report["api"]
        if (not isinstance(api, int) or api < 26 or set(hashes) != {"app-debug.apk", "app-debug-androidTest.apk"}
                or not all(re.fullmatch("[0-9a-f]{64}", value) for value in hashes.values())):
            raise ValueError("Unknown device or APK identity")
        motion = report.get("reducedMotion", False)
        if not isinstance(motion, bool) or (identity is not None and identity != (api, hashes, motion)):
            raise ValueError("Check the Android API, APK identity and motion settings across all shards")
        identity = (api, hashes, motion)
        batch = report["results"]
        if report["issues"] or len(batch) != report["selected"] or dict(Counter(batch.values())) != report["counts"]:
            raise ValueError("Runner issues, incomplete results or inconsistent counts")
        if not batch or set(batch) & results.keys() or not set(batch).issubset(expected):
            raise ValueError("Empty, duplicate or unknown workflow results")
        results.update(batch)
    missing = expected - results.keys()
    if missing:
        raise ValueError(f"Missing {len(missing)} workflow results")
    failures = [name for name, status in results.items() if status != "passed"]
    if failures:
        raise ValueError(f"{len(failures)} methods did not pass: " + ", ".join(sorted(failures)))
    return {"api": identity[0], "sha256": identity[1], "reducedMotion": identity[2], "passed": len(results),
            "areas": {name: len(tests) for name, tests in groups.items()}}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("area", nargs="*", type=int, help="One or more area numbers from WORKFLOWS.md")
    cli.add_argument("--results", nargs="+", type=Path, help="Audit a full set of results.json files for one build and API")
    args = cli.parse_args()
    try:
        names = scenarios()
        methods = method_index()
        groups = selections(names, methods)
        if args.results:
            if args.area:
                cli.error("Run the results audit without area filters.")
            print(json.dumps(audit(groups, [json.loads(path.read_text()) for path in args.results]), indent=2))
            return
    except (ValueError, OSError, KeyError, TypeError, AttributeError) as error:
        cli.error(str(error))
    if not args.area:
        distinct = {test for checks in groups.values() for test in checks}
        print(f"{len(groups)} mapped areas with {len(distinct)} distinct device tests. No device runs requested.")
    else:
        if any(n < 1 or n > len(names) for n in args.area):
            cli.error(f"Select an area from 1 through {len(names)}")
        tests = dict.fromkeys(test for n in args.area for test in groups[names[n - 1]])
        print(",".join(f"{PACKAGE}.{test}" for test in tests))


if __name__ == "__main__":
    main()

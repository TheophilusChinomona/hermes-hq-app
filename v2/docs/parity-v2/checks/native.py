"""Reconcile the opt-in checks by test name, independently on each Apple simulator."""

import argparse
import csv
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent.parent
FIELDS = ("Ref", "Suite", "Test name", "Earlier V2", "Earlier HQ", "iPhone", "iPad", "Evidence")
NOTES = {
    "L01": "Isolated icon export. The disposable source catalog was restored and checked by hash.",
    "L20": "Check most-recent activity before a custom order exists, then save an explicit order and reopen.",
    "L31": "Compare the roster against the performance fixture identities, then stream and reconnect.",
    "L70": "Two senders share one session across 100 expirations and 201 sends. Verify exactly one saved renewal per round in the same process.",
    "L80": "Reject a dropped stream in diagnostics. In conversation mode verify local fallback without repeating spoken text.",
}


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def read(name):
    with (HERE / name).open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def collect(paths, expected):
    full, *reruns = paths
    text = full.read_text(encoding="utf-8", errors="replace")
    require("** TEST EXECUTE SUCCEEDED **" in text, f"Failed default test run in {full.name}")
    omitted = re.findall(r"➜ Test (.*?) skipped\.", text)
    require(len(omitted) == len(expected) and set(omitted) == expected, "Default skips changed. Reconcile them first.")
    passed = set()
    for path in reruns:
        text = path.read_text(encoding="utf-8", errors="replace")
        require("** TEST EXECUTE SUCCEEDED **" in text and "✘ Test " not in text, f"Failed rerun in {path.name}")
        names = set(re.findall(r"✔ Test (.*?) passed after ", text))
        require(names & expected, f"No matching opt-in checks in {path.name}")
        passed.update(names & expected)
    require(passed == expected, "Missing opt-in results for " + ", ".join(sorted(expected - passed)))
    return passed


def main(phone, ipad):
    source = read("hq-v2-retests.csv")
    expected = {row["Test name"] for row in source}
    require(len(source) == len(expected) == 95 and "" not in expected, "Original 95 opt-in names changed")
    require(bool(phone) == bool(ipad), "Record both devices together")
    if phone:
        for logs in (phone, ipad):
            require(len(logs) >= 2, "Use one full log followed by successful opt-in logs")
        require(not set(map(Path.resolve, phone)) & set(map(Path.resolve, ipad)), "Supply independent runs")
        for device, logs in (("iPhone", phone), ("iPad", ipad)):
            collect(logs, expected)
            print(f"{device} matched all {len(expected)} skipped names to successful reruns")
    rows = []
    for old in source:
        ref = old["Ref"]
        note = NOTES.get(ref, "Synthetic loopback service on a disposable simulator.")
        if old["Suite"] == "NousSheetTests":
            note = "Simulator sign-in sheet and cancellation against a synthetic loopback service."
        rows.append(dict(zip(FIELDS, [ref, old["Suite"], old["Test name"], old["V2 retest"], old["HQ retest"],
                                     "Passed", "Passed", note])))
    if phone:
        with (HERE / "current-native-retests.csv").open("w", newline="", encoding="utf-8") as out:
            writer = csv.DictWriter(out, FIELDS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
    require(read("current-native-retests.csv") == rows, "Check recorded results against the original test names")
    print(f"Recorded {len(rows)} opt-in results per simulator across {len({r['Suite'] for r in rows})} suites")


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    for device in ("phone", "ipad"):
        args.add_argument("--" + device, type=Path, nargs="+", help="Full log followed by opt-in logs")
    opts = args.parse_args()
    main(opts.phone, opts.ipad)

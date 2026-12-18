"""Check audit coverage and cross-references. Optional flags validate private reference trees."""

import argparse
from collections import Counter
import csv
import hashlib
import io
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent.parent
ROOT = HERE.parents[1]
MAC = "15a7b38ec653efa29aabc26fd7f398affd81b33b"
HQ = "6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f"
APP_DIRS = (
    "App", "HermesKit", "HomeWidgetsKit", "LiveKit", "NotificationService", "Packages",
    "ShareExtension", "ShareKit", "Shared", "TalkActivityKit", "TalkActivityWidget", "Vendor",
)


def read(folder, name):
    with (folder / ("hq-" + name + ".csv")).open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def check(condition, message):
    if not condition:
        raise ValueError(message)


def refs(value):
    if not value or value in {"Source review", "All registers"}:
        return set()
    values = set()
    for item in value.split():
        start, sep, end = item.partition("–")
        if not sep:
            values.add(item)
            continue
        check(start[0] == end[0] and int(start[1:]) <= int(end[1:]), item)
        for number in range(int(start[1:]), int(end[1:]) + 1):
            values.add(start[0] + str(number).zfill(len(start) - 1))
    return values


def compare_mobile(hq, ios, mobile):
    """Compare committed native source to the staged archive input without touching either checkout."""
    records = subprocess.check_output(["git", "-C", hq, "ls-tree", "-rz", HQ, "--", *APP_DIRS])
    base = {}
    for record in records.split(b"\0"):
        if record:
            attributes, name = record.split(b"\t", 1)
            base[name.decode()] = attributes.split()[-1].decode()
    candidate = {}
    for folder in APP_DIRS:
        for file in (ios / folder).rglob("*"):
            if file.is_file() and file.name != ".DS_Store":
                contents = file.read_bytes()
                header = f"blob {len(contents)}\0".encode()
                candidate[file.relative_to(ios).as_posix()] = hashlib.sha1(header + contents).hexdigest()
    totals = Counter()
    changed = set()
    for name in base.keys() | candidate.keys():
        kind = "Swift" if name.endswith(".swift") else "resource"
        if name not in candidate:
            status = "missing"
        elif name not in base:
            status = "added"
        elif base[name] == candidate[name]:
            status = "same"
        else:
            status = "changed"
        totals[kind, status] += 1
        if status != "same":
            changed.add(name)
    declared = {row["Build 1708 source"].rsplit(":", 1)[0] for row in mobile.values()}
    check(changed == declared, f"Unexpected mobile file set: {sorted(changed ^ declared)[:10]}")
    check(totals == {("Swift", "same"): 1682, ("Swift", "changed"): 48, ("Swift", "added"): 3,
                     ("resource", "same"): 487}, f"Mobile counts changed: {totals}")
    print("Confirmed all 51 native file differences, 1,682 identical Swift files and 487 matching resources.")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--hq", type=Path, help="Native repository containing the reference revision")
    args.add_argument("--ios", type=Path, help="Unmodified iOS 1708 source directory")
    args.add_argument("--mac", type=Path, help="Mac repository with the audited commit", default=ROOT)
    options = args.parse_args()
    groups = {}
    all_ids = set()
    targets = {"Mac": set(), "HQ": set(), "iOS": set()}
    for file in sorted(HERE.glob("hq-v2-*.csv")):
        key = file.stem[len("hq-v2-"):]
        with file.open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        check(rows, f"No data in {file.name}")
        groups[key] = {}
        for row in rows:
            check(None not in row and None not in row.values(), f"Ragged row in {key}")
            code = next(iter(row.values()))
            check(re.fullmatch(r"[A-Z]\d{2,3}", code) and code not in all_ids, f"Bad or duplicate ID {code}")
            groups[key][code] = row
            all_ids.add(code)
            for column, value in row.items():
                check(not re.match(r"^\s*[=+@-]", value), f"Unsafe cell in {key} {code} {column}")
                if not column.lower().endswith("source") or value == "New file":
                    continue
                side = "HQ" if column.startswith("HQ") else "iOS" if column.startswith("Build") else "Mac"
                for ref in value.split(" | "):
                    name, line = ref.rsplit(":", 1)
                    check(not Path(name).is_absolute() and ".." not in Path(name).parts, ref)
                    targets[side].add((name, int(line)))
    old = ROOT / "docs"
    workflows = groups["workflows"]
    check(set(workflows) == {r["ID"] for r in read(old, "parity")}, "Workflow coverage changed")
    check([r["Hermes key"] for r in groups["settings"].values()] ==
          [r["Hermes key"] for r in read(old, "settings")], "Key coverage changed")
    check([r["HQ ID"] for r in groups["routes"].values()] ==
          [r["Source identifier"] for r in read(old, "routes")], "Route coverage changed")
    counts = {"chat": 182, "observations": 72, "retests": 95, "apple-tests": 40, "mobile": 51,
              "actions": 81, "shortcuts": 36, "sync": 62, "details": 40, "release": 42,
              "workflows": 258, "routes": 125, "settings": 100}
    check(groups.keys() == counts.keys(), "Unexpected or missing register")
    for group, count in counts.items():
        check(len(groups[group]) == count, group + " row count")
    for group, rows in groups.items():
        for code, row in rows.items():
            for field in ("Workflow", "Workflows", "Workflow IDs"):
                if field in row and group != "workflows":
                    check(refs(row[field]) <= workflows.keys(), f"Bad parent {code}")
            if "See also" in row:
                check(refs(row["See also"]) <= all_ids, f"Bad reference {code}")
    for one, field, many, parent in [
        ("workflows", "Chat checks", "chat", "Workflow"),
        ("workflows", "iOS changes", "mobile", "Workflows"),
        ("chat", "Probes", "observations", "Related checks"),
    ]:
        left = {(i, j) for i, row in groups[one].items() for j in refs(row[field])}
        right = {(i, j) for j, row in groups[many].items() for i in refs(row[parent])}
        check(left == right, f"Unpaired links for {field} {sorted(left ^ right)[:6]}")
    print(f"Checked {len(all_ids)} distinct IDs across {len(groups)} tables, including parent and probe links.")
    if options.hq and options.ios:
        compare_mobile(options.hq, options.ios, groups["mobile"])

    for which, path, rev in [("Mac", options.mac, MAC), ("HQ", options.hq, HQ), ("iOS", options.ios, None)]:
        if path is None:
            print(f"Skipped {which} source lines. Supply its optional directory to check these.")
            continue
        citations = sorted(targets[which])
        files = sorted({item[0] for item in citations})
        size = {}
        if rev:
            inputs = "".join(rev + ":" + f + "\n" for f in files).encode()
            data = io.BytesIO(subprocess.check_output(["git", "-C", str(path), "cat-file", "--batch"], input=inputs))
            for file in files:
                header = data.readline().split()
                check(len(header) == 3 and header[1] == b"blob", f"Missing {which} file {file}")
                size[file] = len(data.read(int(header[2])).splitlines())
                check(data.read(1) == b"\n", "Unexpected Git response")
        else:
            for file in files:
                size[file] = len((path / file).read_bytes().splitlines())
        for file, line in citations:
            check(0 < line <= size[file], f"Invalid {which} source line {file} {line}")
        print(f"Verified {len(citations)} distinct {which} references in {len(files)} files.")


if __name__ == "__main__":
    main()

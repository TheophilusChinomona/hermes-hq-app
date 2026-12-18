"""Compare native source cited by the migration checklist with each assembled review tree."""

import argparse
from collections import Counter, defaultdict
import csv
from difflib import unified_diff
from hashlib import sha1
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent.parent
AUDIT = "6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f"
PUBLIC = "96104dafcd1227c34a49a52be01d16fe55af7d4c"
FIELDS = ("Native file", "Workflows", "Public archive compared to audit", "Workspace source", "Simulator source")


def tree(repo, revision):
    listing = subprocess.check_output(["git", "-C", repo, "ls-tree", "-rz", revision])
    return {entry.split(b"\t", 1)[1].decode(): entry.split(b"\t", 1)[0].split()[-1].decode()
            for entry in listing.split(b"\0") if entry}


def cited():
    with (HERE / "hq-v2-workflows.csv").open(encoding="utf-8-sig", newline="") as stream:
        expected = {r["ID"]: r["Workflow"] for r in csv.DictReader(stream)}
    links = defaultdict(list)
    with (HERE.parent / "hq-parity.csv").open(newline="", encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            key = row["ID"]
            if expected.pop(key) != row["Workflow"]:
                raise ValueError(f"Different workflow for {key}")
            for ref in row["HQ source at 6f381b137"].split(" | "):
                name = ref.rsplit(":", 1)[0]
                if Path(name).is_absolute() or ".." in Path(name).parts:
                    raise ValueError(f"Invalid source path for {key}")
                if key not in links[name]:
                    links[name].append(key)
    if expected or len(links) != 352:
        raise ValueError("The original 258-workflow source references changed")
    return links


def difference(name, old, new, args):
    if old == new:
        return "Identical"

    def lines(repo, oid):
        return subprocess.check_output(["git", "-C", repo, "cat-file", "blob", oid]).decode().splitlines()

    changes = list(unified_diff(lines(args.hq, old), lines(args.public, new), n=0))[2:]
    edits = [line[1:].strip() for line in changes if line.startswith(("+", "-"))]
    if edits and all(line.startswith("//") for line in edits):
        return "Comments"
    if name.endswith(("ReplyPeek.swift", "ComposioAccountsTests.swift")):
        return "Example or test identities"
    if any("samplehost" in line.lower() for line in edits):
        return "Provider placeholder"
    raise ValueError(f"Review the upstream change in {name}")


def compare(args):
    refs = cited()
    audit, public = tree(args.hq, AUDIT), tree(args.public, PUBLIC)
    rows = []
    for name, keys in sorted(refs.items()):
        original, archived = audit[name], public[name]
        row = [name, " ".join(keys), difference(name, original, archived, args)]
        for root in (args.workspace_tree, args.apple_tree):
            if name.startswith("windows/"):
                row.append("Outside build")
                continue
            content = (root / name).read_bytes()
            digest = sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
            row.append("Matches audit" if digest == original else
                       "Matches public edit" if digest == archived else "Local edits")
        rows.append(row)
    return rows


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--hq", type=Path, required=True, help="Checkout containing the audited HQ revision")
    cli.add_argument("--public", type=Path, required=True, help="Checkout containing the pinned public archive")
    cli.add_argument("--workspace-tree", type=Path, required=True, help="Assembled Mac Catalyst sources")
    cli.add_argument("--apple-tree", type=Path, required=True, help="Assembled iOS sources")
    cli.add_argument("--record", action="store_true", help="Regenerate the current comparison")
    options = cli.parse_args()
    results = compare(options)
    target = HERE / "current-native-sources.csv"
    if options.record:
        with target.open("w", newline="", encoding="utf-8") as output:
            writer = csv.writer(output, lineterminator="\n")
            writer.writerow(FIELDS)
            writer.writerows(results)
    with target.open(newline="", encoding="utf-8") as saved:
        if list(csv.reader(saved)) != [list(FIELDS), *results]:
            raise ValueError("Native source comparison has changed")
    for index in range(2, len(FIELDS)):
        print(FIELDS[index], dict(Counter(row[index] for row in results)))

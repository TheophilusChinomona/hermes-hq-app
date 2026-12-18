"""Check the audit citations against the clean upstream source used by HQ Workspace."""
import csv
import os
import subprocess
from collections import Counter
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parent.parent
PROJECTS = Path.home() / "Projects"
AUDIT = "6f381b1376ddd0a65ffe9dd1d1863c5460d29f2f"
PUBLIC = "96104dafcd1227c34a49a52be01d16fe55af7d4c"


def tree(path, revision):
    listing = subprocess.check_output(["git", "-C", path, "ls-tree", "-rz", revision])
    return {
        row.split(b"\t", 1)[1].decode(): row.split(b"\t", 1)[0].split()[-1]
        for row in listing.split(b"\0") if row
    }


def main():
    old = tree(os.getenv("HQ_AUDIT_SOURCE", PROJECTS / "hermes-hq-native"), AUDIT)
    new = tree(os.getenv("HQ_WORKSPACE_SOURCE", PROJECTS / "hermes-hq-app"), PUBLIC)
    with (ROOT / "docs/hq-parity.csv").open() as handle:
        entries = list(csv.DictReader(handle))
    with (ROOT / "docs/hq-delivery.csv").open() as handle:
        current = list(csv.DictReader(handle))
    assert len(entries) == len(current) == len({r["ID"] for r in current}) == 258
    files = set()
    groups = Counter()
    for before, row in zip(entries, current):
        assert before["ID"] == row["ID"]
        assert before["Acceptance check"] == row["Acceptance still required for replacement"]
        paths = sorted({ref.rsplit(":", 1)[0] for ref in before["HQ source at 6f381b137"].split(" | ")})
        assert all(p in old for p in paths)
        files.update(paths)
        matches = [p for p in paths if new.get(p) == old[p]]
        row["Matching reference files"] = str(len(matches)) + " of " + str(len(paths))
        row["Changed or missing reference files"] = " | ".join(p for p in paths if p not in matches)
        groups["all references match" if len(matches) == len(paths) else "review changes"] += 1
    output = ROOT / "docs/hq-delivery.csv"
    with NamedTemporaryFile("w", newline="", dir=output.parent, delete=False) as handle:
        writer = csv.DictWriter(handle, fieldnames=current[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(current)
    result = Path(handle.name)
    result.chmod(0o644)
    result.replace(output)
    print(len(files), "referenced files,", sum(new.get(p) == old[p] for p in files), "identical upstream")
    print(dict(groups))


if __name__ == "__main__":
    main()

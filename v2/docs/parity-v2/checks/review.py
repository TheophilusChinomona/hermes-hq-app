"""Build an offline, filterable review from the current and original audit registers."""

import argparse
import csv
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent.parent


def read(stem):
    with (HERE / (stem + ".csv")).open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def prepare():
    workflows = {r["ID"]: r for r in read("hq-v2-workflows")}
    findings = {r["Ref"]: r for r in read("hq-v2-release")}
    groups = {}
    for is_work in (True, False):
        result = []
        for row in read("current-workflows" if is_work else "current-release"):
            code = row["ID" if is_work else "Ref"]
            old = (workflows if is_work else findings)[code]
            result.append(dict(
                id=code,
                title=row["Workflow" if is_work else "Release finding"],
                area=row["Area" if is_work else "Applies to"],
                p=row["Priority"],
                state=row["Primary Mac assessment" if is_work else "Review state"],
                note=row["Current behavior and limits"],
                gap=is_work and row["Original Mac status"] in ("Missing", "Partial"),
                detail=[
                    ["Review steps", old["Acceptance test" if is_work else "What must pass"]],
                    ["Current path" if is_work else "Original finding",
                     row["Current path"] if is_work else old["Finding"]],
                    ["Original Mac status" if is_work else "Original evidence",
                     row["Original Mac status" if is_work else "Original evidence"]],
                    ["Implementation", row["Implementation"].split(" | ")],
                    ["Checks", row["Checks or review evidence"].split(" | ")],
                ],
            ))
        groups["Workflows" if is_work else "Release"] = sorted(result, key=lambda r: r["p"])
    groups["Chat replay"] = [
        dict(id=r["Probe"], title=r["Expected outcome"], area=r["Surface"],
             state="Needs resume" if r["Via gateway"] == "Differs" else "All paths match",
             note="Direct · " + r["Direct"] + "    /    Gateway · " + r["Via gateway"] + "    /    With resume · " + r["With resume"],
             detail=[["Related checks", r["Related checks"]]])
        for r in read("current-replay")]
    if (HERE / "current-native-retests.csv").is_file():
        groups["Apple fixtures"] = [
            dict(id=r["Ref"], title=r["Test name"], area=r["Suite"],
                 state="Earlier failure" if r["Earlier V2"] == "Failed" else "Previously passed",
                 note="iPhone · " + r["iPhone"] + "    /    iPad · " + r["iPad"],
                 detail=[["Current check", r["Evidence"]], ["Earlier V2", r["Earlier V2"]], ["Earlier HQ", r["Earlier HQ"]]])
            for r in read("current-native-retests")]
    if (HERE / "current-build.csv").is_file():
        checks = read("current-build")
        ids = {row["id"] for rows in groups.values() for row in rows}
        if len(ids) != sum(map(len, groups.values())):
            raise ValueError("Review IDs must be unique across sections")
        groups["Build checks"] = []
        for row in checks:
            code = row["Ref"]
            if code in ids or not re.fullmatch(r"V[0-9]{2}", code):
                raise ValueError(f"Invalid or duplicate check {code}")
            ids.add(code)
            if row["Result"] not in {"Passed locally", "Limited", "Outside review"}:
                raise ValueError(f"Unrecognized result for {code}")
            groups["Build checks"].append(dict(
                id=code, title=row["Check"], area=row["Area"], state=row["Result"],
                note=row["Evidence"], detail=[["Scope", row["Scope"]],
                                               ["Files", row["Files"].split(" | ")]],
            ))
    return groups


def link_files(groups, folder):
    for rows in groups.values():
        for row in rows:
            for _, value in row["detail"]:
                if not isinstance(value, list):
                    continue
                for name in value:
                    path = Path(name)
                    if path.is_absolute() or ".." in path.parts or not (folder / "Source" / path).is_file():
                        raise ValueError(f"Cannot link evidence for {row['id']} at {name}")
    catalog = folder / "Screens" / "index.csv"
    if not catalog.exists():
        return
    items = {row["id"]: row for row in groups["Workflows"]}
    with catalog.open(encoding="utf-8-sig", newline="") as stream:
        for record in csv.DictReader(stream):
            code, file = record["ID"], record["File"]
            if (not re.fullmatch(r"[A-Za-z0-9_-]+\.(png|jpe?g)", file) or not file.startswith(code + "-")
                    or not (catalog.parent / file).is_file()):
                raise ValueError(f"Invalid screenshot for {code}")
            items[code].setdefault("screens", []).append(
                [file, record["Platform"] + " · " + record["Look for"]])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--source", action="store_true", help="Link to the matching Source directory beside the report")
    args = cli.parse_args()
    template = Path(__file__).with_name("review.html").read_text()
    if args.source:
        template = template.replace("<body>", "<body data-source>")
        if (args.output.parent / "Changes.html").is_file():
            template = template.replace("<!--LOCAL_LINKS-->", (
                '<header class="context"><h1>HQ Bot · Local review</h1>'
                '<a href="Changes.html">Compare working files</a></header>'
                '<div class="shortcuts" role="group" aria-label="Jump to a review item">'
                '<a href="#M42">Voice memo</a><a href="#C38">Interrupted sends</a>'
                '<a href="#C55">Saved proposals</a><a href="#W26">Dashboard</a>'
                '<a href="#M22">iPhone tabs</a><a href="#F14">Distribution</a>'
                '<a href="#release-open">Open release checks</a></div>'
            ))
        results = (("Desktop.csv", "Desktop tests"), ("Apple.csv", "Apple tests"),
                   ("Apple-UI.csv", "Simulator scenarios"), ("Workspace.csv", "Workspace menu"),
                   ("Settings.csv", "Hermes settings"))
        links = [
            f'<a href="Checks/{name}" target="_blank" rel="noopener">{label}</a>'
            for name, label in results if (args.output.parent / "Checks" / name).is_file()
        ]
        if links:
            template = template.replace("<!--RUN_REPORTS-->", (
                '<div class="context" id="run-reports" hidden><strong>Test results</strong>'
                + "".join(links) + '</div>'
            ))
        template = template.replace("<!--STANDALONE-->", """<style>
html { background: #fff }
@media (prefers-color-scheme:dark) { html { background: #14171d } }
</style>""")
    data = prepare()
    if args.source:
        link_files(data, args.output.parent)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    assert template.count("<!--AUDIT-->") == 1
    args.output.write_text(template.replace("<!--AUDIT-->", text), encoding="utf-8")
    print("Prepared", {name: len(rows) for name, rows in data.items()})

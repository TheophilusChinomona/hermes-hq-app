"""Run the opt-in HQ chat comparisons in a fresh copy of the local Mac sources."""

import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PREVIEW = "b9369a561ef38f440f0f1a90e60eacf9164faabf772540e8a29b2170e099d704"


def unpack_preview(path, work):
    """Run the recorded preview payload under the same development Electron as the source tests."""
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(part)
        if digest.hexdigest() != PREVIEW:
            raise ValueError("Expected the recorded arm64 Mac Preview 2.0.4 ZIP. No application code was run.")
        bundle = work / "preview.asar"
        with ZipFile(stream) as archive:
            bundle.write_bytes(archive.read("HQ 2 Preview.app/Contents/Resources/app.asar"))
    subprocess.run([str(ROOT / "node_modules/.bin/asar"), "extract", bundle, work], cwd=work, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strict", action="store_true", help="Fail for any unmet expectation")
    parser.add_argument("--gateway", type=Path, help="Trusted Hermes source checkout with its venv")
    parser.add_argument("--resume", action="store_true", help="Also serve the corresponding session.resume history for --gateway")
    builds = parser.add_mutually_exclusive_group()
    builds.add_argument("--preview-zip", type=Path, help="Check the recorded 2.0.4 application payload")
    builds.add_argument("--built", action="store_true", help="Reuse this checkout's trusted dist after npm run build")
    parser.add_argument("--report", type=Path, help="Write all 72 outcomes to a new CSV, including differences")
    diagnostics = parser.add_mutually_exclusive_group()
    diagnostics.add_argument("--helpers", action="store_true", help="Check keyboard focus after leaving a helper")
    diagnostics.add_argument("--resize", action="store_true", help="Run just the Mac side-chat layout diagnostic")
    diagnostics.add_argument("--decisions", action="store_true", help="Review card actions against a fictional local gateway")
    diagnostics.add_argument("--accounts", action="store_true", help="Check isolation across fictional gateways")
    diagnostics.add_argument("--mac", action="store_true", help="Observe the current Mac workflows in mac-remaining.md with fictional data")
    args = parser.parse_args()
    diagnostic = args.resize or args.helpers or args.decisions or args.accounts or args.mac
    if args.report and (diagnostic or args.report.exists()):
        parser.error("--report needs the conversation checks and a new output path.")
    if args.gateway and diagnostic:
        parser.error("Interface checks do not use gateway projections.")
    if (args.decisions or args.accounts or args.mac) and args.preview_zip:
        parser.error("The decision, account and Mac checks require the current test fixture and application.")
    if args.mac and args.strict:
        parser.error("The Mac diagnostic records observations. Compare them with the acceptance checks in mac-remaining.md.")
    if args.helpers and args.preview_zip:
        parser.error("The 2.0.4 preview predates the current helper panel.")
    env = os.environ.copy()
    if args.resume and (not args.gateway or args.preview_zip):
        parser.error("--resume requires --gateway and a source build.")
    for key in ("HQ_AUDIT_RESUME", "HQ_AUDIT_HERMES", "HQ_REQUIRE_PARITY", "HQ_AUDIT_DEBUG", "ELECTRON_RUN_AS_NODE"):
        env.pop(key, None)
    if args.gateway:
        root = args.gateway.expanduser().resolve()
        if not (root / "venv/bin/python").is_file():
            parser.error("The supplied Hermes checkout needs venv/bin/python.")
        env["HQ_AUDIT_HERMES"] = str(root)
    if args.resume:
        env["HQ_AUDIT_RESUME"] = "1"
    if args.strict:
        env["HQ_REQUIRE_PARITY"] = "1"
    if not (ROOT / "node_modules/.bin/playwright").is_file():
        parser.error("Install the HQ Bot development dependencies in the repository root first.")
    with (HERE.parent / "hq-v2-observations.csv").open(encoding="utf-8", newline="") as f:
        audit = list(csv.DictReader(f))
    with TemporaryDirectory(prefix="hq-parity-") as tmp:
        work = Path(tmp)
        # Keep real profiles, .env and local build products outside the fixture.
        for name in ("assets", "electron", "src", "vendor", "tests/support"):
            shutil.copytree(ROOT / name, work / name, ignore=shutil.ignore_patterns("*.log", "__pycache__"))
        shutil.copytree(ROOT / "scripts/plugin-host", work / "scripts/plugin-host")
        (work / "native").mkdir()
        for name in ("index.html", "tiles.html", "package.json", "tsconfig.json", "vite.config.ts", "playwright.config.ts",
                     "scripts/build-electron.mjs", "scripts/build-dock-icons.mjs", "scripts/icon-art.mjs",
                     "native/places.json"):
            shutil.copy2(ROOT / name, work / name)
        (work / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
        shutil.copy2(HERE / "project.py", work / "project.py")
        spec = "tests/hq-v2-probe.spec.ts"
        source = ("helpers.ts" if args.helpers else "resize.ts" if args.resize
                  else "decisions.ts" if args.decisions else "accounts.ts" if args.accounts
                  else "mac.ts" if args.mac else "probe.ts")
        shutil.copy2(HERE / source, work / spec)
        if args.preview_zip:
            try:
                unpack_preview(args.preview_zip.expanduser().resolve(), work)
            except (ValueError, OSError) as exc:
                parser.error(str(exc))
        elif args.built:
            if not (ROOT / "dist/electron/main.cjs").is_file() or not (ROOT / "dist/renderer/index.html").is_file():
                parser.error("Run npm run build before reusing the local dist.")
            shutil.copytree(ROOT / "dist", work / "dist")
        else:
            build = subprocess.run(["npm", "run", "build"], cwd=work, env=env)
            if build.returncode:
                return build.returncode
        completed = subprocess.run([str(work / "node_modules/.bin/playwright"), "test", spec, "--workers=1",
                                    "--reporter=list", "--output", "comparisons"], cwd=work, env=env)
        if diagnostic:
            return completed.returncode
        observed = {}
        for file in (work / "comparisons").glob("*/comparison.json"):
            snapshot = json.loads(file.read_text(encoding="utf-8"))
            if set(snapshot) & set(observed):
                raise ValueError("Duplicate comparison name. Review the test cases.")
            observed.update(snapshot)
        if len(observed) != len(audit) or set(observed) != {row["Expected outcome"] for row in audit}:
            print("Incomplete or changed comparison set. Review the test log and expected names.")
            return 2
        key = "Via gateway" if args.gateway else "Direct"
        if args.resume:
            print("Gateway projection plus the matching authority snapshot")
        differences = []
        for row in audit:
            name = row["Expected outcome"]
            status = "Matches" if observed[name] else "Differs"
            if status == "Differs":
                differences.append(row["Probe"])
            if status != row[key]:
                print(f"{row['Probe']}  {row[key]} → {status}  {name}")
        if args.report:
            route = "With resume" if args.resume else key
            with args.report.open("x", encoding="utf-8", newline="") as result:
                writer = csv.writer(result, lineterminator="\n")
                writer.writerow(["Probe", "Expected outcome", route])
                for row in audit:
                    name = row["Expected outcome"]
                    writer.writerow([row["Probe"], name, "Matches" if observed[name] else "Differs"])
        target = "Preview 2.0.4" if args.preview_zip else "Local build" if args.built else "Local source"
        print(f"{target}   {key}   {len(audit)} checks   {len(differences)} differences")
        print(" ".join(differences))
        return completed.returncode or int(args.strict and bool(differences))


if __name__ == "__main__":
    raise SystemExit(main())

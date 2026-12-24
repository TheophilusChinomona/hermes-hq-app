"""Run the mapped Compose workflows on one disposable emulator and account for every selected method."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import workflows

PACKAGE = workflows.PACKAGE + ".debug"
RUNNER = PACKAGE + ".test/androidx.test.runner.AndroidJUnitRunner"
FINISHED = {0: "passed", -1: "error", -2: "failed", -3: "ignored", -4: "skipped"}


def statuses(output):
    """A successful am exit alone doesn't establish success. Include assumption failures and ignores."""
    fields = {}
    for line in output.splitlines():
        if line.startswith("INSTRUMENTATION_STATUS: "):
            name, _, value = line[len("INSTRUMENTATION_STATUS: "):].partition("=")
            fields[name] = value
        elif line.startswith("INSTRUMENTATION_STATUS_CODE: "):
            code = int(line.split()[-1])
            case = fields.get("class", "").split(".")[-1] + "#" + fields.get("test", "")
            if case != "#" and code in FINISHED:
                yield case, FINISHED[code]
            fields = {}


def selected(args):
    names = workflows.scenarios()
    groups = workflows.selections(names, workflows.method_index())
    if any(index < 1 or index > len(names) for index in args.area):
        raise ValueError("Choose a numbered group in WORKFLOWS.md.")
    areas = [names[idx - 1] for idx in args.area] or names
    cases = list(dict.fromkeys(case for area in areas for case in groups[area]))
    if args.case:
        if set(args.case) - set(cases):
            raise ValueError("Unknown or unselected case. Use a complete Class#method from workflows.txt.")
        cases = list(dict.fromkeys(args.case))
    if args.match:
        pattern = re.compile(args.match)
        cases = [case for case in cases if pattern.search(case)]
    if not cases or not all(re.fullmatch(r"\w+#\w+", case) for case in cases):
        raise ValueError("No matching workflow methods.")
    if not 1 <= args.shard <= args.shards <= len(cases) or not 1 <= args.batch <= 50:
        raise ValueError("Check shard and batch sizes.")
    return cases[args.shard-1::args.shards]


def emulator():
    device = os.getenv("ANDROID_SERIAL", "")
    name = os.getenv("HQ_TEST_AVD", "")
    port = os.getenv("ANDROID_ADB_SERVER_PORT", "")
    if (not re.fullmatch("emulator-[0-9]+", device) or not re.fullmatch("HQTest_[0-9a-f]{16}", name)
            or not port.isdigit() or not 15110 <= int(port) < 15122
            or os.getenv("ADB_SERVER_SOCKET") != "tcp:localhost:" + port):
        raise RuntimeError("Launch via scripts/emulator_test.py on a fresh, isolated AVD.")
    command = [str(Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb"), "-P", port, "-s", device]

    def adb(*args, timeout=120):
        return subprocess.check_output(command + list(args), text=True, timeout=timeout).strip()
    if (adb("emu", "avd", "name").splitlines() != [name, "OK"] or
            not any(adb("shell", "getprop", key) == "1" for key in ("ro.kernel.qemu", "ro.boot.qemu"))):
        raise RuntimeError("Expected the isolated test AVD.")
    if adb("shell", "pm", "list", "packages", "-u", PACKAGE):
        raise RuntimeError("Test app already installed. Leaving it untouched.")
    return adb, command


def artifacts(apks):
    out = workflows.ROOT / "app/build/outputs/apk"
    files = [out / "debug/app-debug.apk", out / "androidTest/debug/app-debug-androidTest.apk"]
    if apks:
        files = [apks / file.name for file in files]
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0"
    certs = []
    for package, apk in zip([PACKAGE, PACKAGE + ".test"], files):
        info = subprocess.check_output([tools / "aapt", "dump", "badging", apk], text=True)
        if not info.startswith(f"package: name='{package}' ") or (
                package == PACKAGE and "application-debuggable" not in info):
            raise RuntimeError("Expected the debug and instrumentation APKs.")
        cert = subprocess.check_output([tools / "apksigner", "verify", "--print-certs", apk], text=True)
        certs.append(re.findall(r"certificate SHA-256 digest: (\w+)", cert))
    if not certs[0] or certs[0] != certs[1]:
        raise RuntimeError("The test and debug packages must have matching certificates.")
    return files


def capture(adb, command, folder):
    for name in adb("shell", "run-as", PACKAGE, "ls", "cache").splitlines():
        if not re.fullmatch(r"fixture-[a-z0-9_.-]+\.png", name):
            continue
        data = subprocess.check_output(command + ["exec-out", "run-as", PACKAGE, "cat", "cache/" + name], timeout=30)
        if not data.startswith(b"\x89PNG"):
            raise RuntimeError("Invalid sample screenshot.")
        (folder / name).write_bytes(data)


def exercise(args, cases):
    apks = artifacts(args.apks)
    adb, command = emulator()
    folder = args.output
    folder.mkdir(parents=True, exist_ok=False, mode=0o700)
    api = int(adb("shell", "getprop", "ro.build.version.sdk"))
    if args.reduce_motion:
        # emulator() first verifies a fresh disposable AVD and an isolated ADB server.
        for option in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
            adb("shell", "settings", "put", "global", option, "0")
            if float(adb("shell", "settings", "get", "global", option)) != 0:
                raise RuntimeError("The emulator did not disable " + option)
    record = dict(api=api, sha256={apk.name: hashlib.sha256(apk.read_bytes()).hexdigest() for apk in apks},
                  reducedMotion=args.reduce_motion, selected=len(cases), results={}, issues=[])
    for apk in apks:
        if "Success" not in adb("install", "-t", str(apk)):
            raise RuntimeError("Unable to install " + apk.name)
    if api >= 33:
        adb("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    options = ["-e", "fixtureClipboard", "true", "-e", "fixtureLauncher", "true"]
    if args.capture:
        options += ["-e", "screens", "true"]
    start = time.monotonic()
    for offset in range(0, len(cases), args.batch):
        batch = cases[offset:offset + args.batch]
        slug = f"batch-{offset+1:04d}"
        selector = ",".join(f"{workflows.PACKAGE}.{case}" for case in batch)
        lens = []
        if any(case.startswith("EmulatorCameraDeviceTest#") for case in batch):
            # emulator() has verified this exact disposable AVD, package and private
            # ADB server. The launcher supplies a synthetic camera and no host webcam.
            adb("shell", "pm", "grant", PACKAGE, "android.permission.CAMERA")
            lens = ["-e", "emulatedLens", "true"]
        print(f"Running {offset + 1}–{offset + len(batch)} of {len(cases)} on API {api}", flush=True)
        try:
            result = subprocess.run(command + ["shell", "am", "instrument", "-w", "-r", *options, *lens,
                                    "-e", "class", selector, RUNNER], capture_output=True, text=True,
                                    timeout=120 + 150 * len(batch))
            output = result.stdout + result.stderr
            if result.returncode or "INSTRUMENTATION_CODE: -1" not in output or "shortMsg=" in output:
                record["issues"].append(slug + " runner exited unexpectedly")
        except subprocess.TimeoutExpired as failure:
            output = (failure.stdout or b"").decode(errors="replace")
            record["issues"].append(slug + " timed out")
            adb("shell", "am", "force-stop", PACKAGE)
        for case, status in statuses(output):
            if case not in batch or case in record["results"]:
                record["issues"].append(slug + " unexpected test " + case)
                continue
            record["results"][case] = status
        for case in batch:
            status = record["results"].setdefault(case, "unreported")
            if status != "passed":
                print(status, case, flush=True)
        if args.keep_logs or record["issues"] or any(record["results"][case] != "passed" for case in batch):
            (folder / (slug + ".log")).write_text(output)
        record["counts"] = dict(Counter(record["results"].values()))
        record["seconds"] = round(time.monotonic() - start, 1)
        pending = folder / "results.tmp"
        pending.write_text(json.dumps(record, indent=2) + "\n")
        pending.replace(folder / "results.json")
        print(record["counts"], record["seconds"], "seconds", flush=True)
    if args.capture:
        capture(adb, command, folder)
    print("Results in", folder, flush=True)
    return 0 if not record["issues"] and record["counts"] == {"passed": len(cases)} else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("area", nargs="*", type=int)
    parser.add_argument("--case", action="append")
    parser.add_argument("--match", help="Regex applied to Class#method before sharding.")
    parser.add_argument("--batch", type=int, default=10)
    parser.add_argument("--shards", type=int, default=1)
    parser.add_argument("--shard", type=int, default=1)
    parser.add_argument("--apks", type=Path, help="Directory with an already assembled pair.")
    parser.add_argument("--output", type=Path, default=workflows.ROOT / "build/workflow-check")
    parser.add_argument("--capture", action="store_true", help="Save only explicit sample fixtures.")
    parser.add_argument("--reduce-motion", action="store_true", help="Turn off system animations in the disposable AVD.")
    parser.add_argument("--keep-logs", action="store_true")
    parser.add_argument("--list", action="store_true")
    options = parser.parse_args()
    selection = selected(options)
    if options.list:
        print("\n".join(selection))
    else:
        sys.exit(exercise(options, selection))

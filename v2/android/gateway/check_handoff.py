"""One account, one gateway, two independent clients, then an Android process restart.

Run inside scripts/emulator_test.py on macOS. Set HQ_SIM_APP to an already built
HQ 2 simulator preview. The existing Apple suite verifies its signature and bundle
identifier, creates a temporary iOS simulator and deletes only that simulator.
"""
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from check_native import ANDROID, IOS, V2, check_method, run, serve
from fixture_phone import TEST_AVD

FIRST = "Android picked the oak samples"
SECOND = "iPhone scheduled the sample review"
COMPARE = os.environ.get("HQ_COMPARE_UI") == "1"


def apple_images(harness):
    """Keep only the two named, fictional states from a successful Apple test."""
    manifest, = harness.glob("run.*/screenshots/manifest.json")
    names = {"Android turn received": "apple-chat", "Shared task received": "apple-task"}
    images = {}
    for case in json.loads(manifest.read_text()):
        for item in case["attachments"]:
            label = item["suggestedHumanReadableName"].split("_", 1)[0]
            if label not in names or item["isAssociatedWithFailure"]:
                continue
            path = (manifest.parent / item["exportedFileName"]).resolve()
            if path.parent != manifest.parent.resolve() or path.suffix != ".png" or names[label] in images:
                raise ValueError("Unexpected Apple fixture attachment")
            image = path.read_bytes()
            if not image.startswith(b"\x89PNG\r\n\x1a\n"):
                raise ValueError("Unexpected simulator capture format")
            images[names[label]] = image
    if set(images) != set(names.values()):
        raise ValueError("Missing Apple handoff screenshots")
    return images


def replace_once(text, source, replacement):
    if text.count(source) != 1:
        raise RuntimeError("The simulator runner has changed. Recheck its handoff hooks.")
    return text.replace(source, replacement)


def check_gateway(port, *messages):
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        client.request("GET", "/__settings/state")
        response = client.getresponse()
        if response.status != 200:
            raise RuntimeError("Cannot inspect isolated fixture state")
        state = json.load(response)
    finally:
        client.close()
    sent = [(row["profile"], row["session"], row["text"]) for row in state["prompts"]]
    if sent != [("default", "weekly", message) for message in messages]:
        raise AssertionError("A client sent the wrong text, recipient or number of messages")
    print(f"Shared fixture confirmed exactly {len(sent)} expected submissions.", flush=True)


def apple(root, port, harness):
    scripts = harness / "scripts"
    tests = harness / "tests/ios"
    tests.mkdir(parents=True)
    scripts.mkdir()
    shutil.copyfile(V2 / "scripts/workspace.py", scripts / "workspace.py")
    for source in IOS.glob("*.swift"):
        shutil.copyfile(source, tests / source.name)
    shutil.copyfile(ANDROID / "gateway/AppleHandoff.swift", tests / "AppleHandoff.swift")
    driver = tests / "PhoneDock.swift"
    driver.write_text(replace_once(driver.read_text(), "checkNameChat(app,", "checkAndroidHandoff(app,"))

    # Keep the original sign-in UI, Xcode project, launch flags and simulator cleanup.
    # Only the temp directory, fixture startup and scenario-specific assertions differ.
    runner = (V2 / "scripts/ios-native-qa.sh").read_text()
    runner = replace_once(runner, "set -euo pipefail\n",
                          "set -euo pipefail\ntrap 'echo \"HQ_STAGE $LINENO $?\"' ERR\n")
    runner = replace_once(runner, "test_build=(xcodebuild)", "test_build=(xcodebuild -jobs 3)")
    runner = replace_once(runner, 'work="$(mktemp -d /tmp/hqb-native-qa.XXXXXXXX)"',
                          'work="$(mktemp -d "$PWD/run.XXXXXXXX")"')
    start = runner.index('  python3 "$root/tests/ios/gateway.py"')
    end = runner.index("if [[ ", runner.index('kill -0 "$gateway"', start))
    runner = runner[:start] + (
        '  cp "$root/fixture.json" UITests/fixture.json\n'
        'fi\nxcrun simctl bootstatus "$device" > boot.log\n'
    ) + runner[end:]
    runner = runner[:runner.index('if [[ -d native.xcresult ]]')]
    if COMPARE:
        runner += 'if [[ "$result" == 0 ]]; then xcrun xcresulttool export attachments --path native.xcresult --output-path screenshots; fi\n'
    runner += 'exit "$result"\n'
    (scripts / "run.sh").write_text(runner)
    login = json.loads((root / "login.json").read_text())
    assert login["username"] == "settings-fixture"
    login["url"] = f"http://127.0.0.1:{port}"
    with (harness / "fixture.json").open("x") as f:
        os.fchmod(f.fileno(), 0o600)
        json.dump(login, f)
    # Isolated Android builds override HOME. simctl must run in the console user's
    # normal context to see installed runtimes. No existing simulator is selected.
    env = {key: os.environ[key] for key in ("USER", "LANG", "LOGNAME", "PATH", "DEVELOPER_DIR",
           "HQ_WORKSPACE_SOURCE", "HQ_SIM_APP", "HQ_SIM_DEVICE", "HQ_SIM_RUNTIME") if key in os.environ}
    owner = pwd.getpwuid(os.getuid())
    env.update(HOME=owner.pw_dir, USER=owner.pw_name, LOGNAME=owner.pw_name, HQ_SIM_NAME_CHAT="1")
    print("Opening the same account on a new iOS simulator.", flush=True)
    result = subprocess.run(["/bin/bash", "scripts/run.sh"], cwd=harness, env=env, text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    # Never expose typed login details, XCUITest trees, or raw results.
    for line in result.stdout.splitlines():
        if re.match(r"^\*\* TEST |^\s*Executed \d+ tests?", line):
            print(line.strip()[:140], flush=True)
        elif match := re.search(r"(\w+[.]swift):(\d+)(?::\d+)?: error:", line):
            print("iOS assertion or build error", match.group(1), "line", match.group(2))
        elif match := re.fullmatch(r"HQ_STAGE (\d+) (\d+)", line):
            number = int(match[1])
            step = runner.splitlines()[number - 1] if 0 < number <= len(runner.splitlines()) else ""
            phase = next((item for item in ("mktemp", "codesign", "simctl list", "simctl create",
                          "simctl bootstatus", "simctl boot", "simctl install", "simctl status_bar",
                          "simctl spawn", "get_app_container", "xcodegen", "python3", "PlistBuddy")
                          if item in step), "fixture setup")
            print(f"Simulator runner stopped during {phase} on line {number} with status {match[2]}.")
    if result.returncode or "** TEST SUCCEEDED **" not in result.stdout:
        for reason in ("command not found", "No such file or directory", "Unable to find a destination",
                       "Could not resolve package dependencies", "connection invalidated",
                       "not booted", "timed out", "xcodebuild: error:", "Failed to install"):
            if reason.lower() in result.stdout.lower():
                print("Simulator diagnostic:", reason)
        raise AssertionError(f"Simulator workflow did not complete (status {result.returncode})")


def handoff(root):
    port = int((root / "apple-port").read_text())
    chat = check_method("beginHandoff")
    check_gateway(port, FIRST)
    # Keep Xcode's derived data paths short even when Android overrides TMPDIR.
    with TemporaryDirectory(prefix="hq-handoff.", dir="/tmp") as directory:
        apple(root, port, Path(directory))
        if COMPARE:
            images = apple_images(Path(directory))
    check_gateway(port, FIRST, SECOND)
    task = check_method("finishHandoff")
    check_gateway(port, FIRST, SECOND)
    if COMPARE:
        images.update({"android-chat": chat, "android-task": task})
        dest = ANDROID / "build" / "shared-handoff"
        dest.mkdir(parents=True, exist_ok=True)
        for name, content in images.items():
            (dest / (name + ".png")).write_bytes(content)
    print("Android → iOS → restarted Android passed. Both tasks synced once and unsent text stayed local.")


if __name__ == "__main__":
    if not TEST_AVD or not Path(os.environ.get("HQ_SIM_APP", "")).is_absolute():
        raise SystemExit("Use a new Android test AVD and an absolute HQ_SIM_APP preview path.")
    if sys.argv[1:] == ["serve"]:
        serve(Path.cwd(), apple=True)
    else:
        with TemporaryDirectory() as temporary:
            run(Path(temporary), handoff=handoff)

"""Run xcodebuild with fresh, private, loopback-only gateways in an assembled native workspace."""
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent
BUNDLED = Path("windows/ci/fixtures").resolve()
SCRIPTS = Path("scripts/fixtures").resolve()


def listening(port):
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def cancel_sign_in(driver, device):
    # This is the only automated system interaction. Restrict it to the newly
    # created simulator and the sign-in prompt for our own loopback server.
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        time.sleep(1)
        try:
            tree = subprocess.run([driver, "describe-ui", "--udid", device],
                                  capture_output=True, text=True, timeout=8)
        except subprocess.TimeoutExpired:
            continue
        if tree.returncode or not all(word in tree.stdout for word in ("127.0.0.1", "Cancel", "Continue")):
            continue
        print("Cancelling the loopback sign-in prompt", flush=True)
        subprocess.run([driver, "tap", "--udid", device, "--label", "Cancel"], check=True, timeout=10)
        return
    print("No matching loopback prompt appeared. Leaving the simulator untouched.", flush=True)


def test(command, settings):
    driver = os.environ.get("HQ_SIM_AXE")
    device = os.environ.get("HQ_FIXTURE_DEVICE")
    if driver and device:
        settings["HQN_SHEET"] = "1"
    runner = {f"TEST_RUNNER_{name}": value for name, value in settings.items()}
    with subprocess.Popen(command, env={**os.environ, **runner}, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, errors="replace") as process:
        for line in process.stdout:
            print(line, end="", flush=True)
            if driver and device and "Test cancellingTheRealSheetReportsOnce() started." in line:
                cancel_sign_in(driver, device)
        return process.wait()


def run(folder, command, children):
    # Several native suites look up a hardcoded filename using #filePath.
    reference = folder / "ref"
    reference.mkdir()
    (reference / "scripts").symlink_to(BUNDLED, target_is_directory=True)
    environment = dict(os.environ, HQN_REF=str(reference), HQN_ANY_PORT="1", PYTHONDONTWRITEBYTECODE="1")
    settings = {"HQN_ONBOARDING_UNIT_PORT": "9994", "HQ_WRITE_APP_ICONS": "1", "HQ_TEMP_ICONS": "1"}

    def start(name, script, port, *extra, other=None, key=None, python=sys.executable):
        ports = [port, other] if other else [port]
        if any(listening(p) for p in ports):
            sys.exit(f"Test fixture port already in use: {ports}. Leave existing listeners alone.")
        url = f"http://127.0.0.1:{port}"
        credentials = folder / f"{name}.json"
        env = environment.copy()
        args = [python, "-B", script]
        if name == "nous":
            password = secrets.token_urlsafe(24)
            env["NOUS_FIXTURE_PASSWORD"] = password
            credentials.write_text(json.dumps(dict(url=url, username="fleet-fixture", password=password)))
            args += ["--port", str(port), "--portal-port", str(other), "--public-url", url]
        elif name != "peer":
            args += ["--port", str(port), "--credentials", credentials, *extra]
        if key:
            settings[key] = f"{url}|{credentials}"
        log = folder / f"{name}.log"
        with log.open("wb") as output:
            child = subprocess.Popen(args, stdout=output, stderr=subprocess.STDOUT, env=env)
        children.append((name, child))
        for _ in range(300):
            if child.poll() is not None:
                break
            if all(listening(p) for p in ports) and (name == "peer" or credentials.is_file()):
                print(f"Ready: {name} on {port}", flush=True)
                return
            time.sleep(0.1)
        # Exclude request logs and generated account data.
        errors = [s for s in log.read_text(errors="replace").splitlines() if "Error:" in s or "usage: " in s]
        sys.exit(f"{name} failed to start: {errors[-2:]}")

    frames = folder / "frames"
    subprocess.run(["swift", SCRIPTS / "make-screen-frames.swift", frames], check=True)
    start("perf", BUNDLED / "performance-fixture-gateway.py", 9711, key="HQ_PERF_FIXTURE")
    start("nous", BUNDLED / "nous-fixture-gateway.py", 9713, other=9714)
    start("questions", SCRIPTS / "questions-gateway.py", 9720)
    start("screen", SCRIPTS / "screen-gateway.py", 9941, "--frames", frames, key="HQN_SCREEN_FIXTURE")
    for name, port in (("talk", 9900), ("voice", 9728)):
        start(name, SCRIPTS / "voice-gateway.py", port, "--media-dir", folder / name,
              "--ref", reference, key=f"HQ_{name.upper()}_FIXTURE")
    start("share-it", SCRIPTS / "share-gateway.py", 9911, "--redirect-port", "9913",
          "--files", folder / "share-files", "--log", folder / "share.jsonl", other=9913)
    start("onboarding", SCRIPTS / "onboarding-gateway.py", 9994)
    start("demo", HERE / "demo_gateway.py", 9736, "--bots", "9", "--sessions", "7", other=9737)
    settings["HQN_DEMO_CREDENTIALS"] = str(folder / "demo.json")
    start("peer", HERE / "live_peer.py", 9917, python=os.environ.get("HQ_RTC_PYTHON", sys.executable))
    settings["HQN_FAKE_LIVE_URL"] = "http://127.0.0.1:9917"
    start("plaid", HERE / "plaid_gateway.py", 9716, other=9717, key="HQ_PLAID_FIXTURE")
    result = test(command, settings)
    for line in (folder / "peer.log").read_text(errors="replace").splitlines():
        if line.startswith("WebRTC peer "):
            print(line, flush=True)
    for name, child in children:
        if child.poll() is not None:
            sys.exit(f"{name} exited during tests")
    return result


def interrupted(*_):
    raise KeyboardInterrupt


def main():
    os.umask(0o077)
    signal.signal(signal.SIGTERM, interrupted)
    if not (BUNDLED / "performance-fixture-gateway.py").is_file():
        sys.exit("Run in the assembled native workspace")
    build = Path("build").resolve()
    build.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=build) as tmp:
        # Never share a previous run's state or replace an existing fixture directory.
        folder = build / "fixtures"
        folder.symlink_to(tmp, target_is_directory=True)
        children = []
        try:
            return run(folder, sys.argv[1:], children)
        finally:
            for _, child in children:
                child.terminate()
            for _, child in children:
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
            folder.unlink()


if __name__ == "__main__":
    sys.exit(main())

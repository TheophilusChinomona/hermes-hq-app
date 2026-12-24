"""Install the optimized preview on a disposable emulator and exercise its public UI."""
import json
import os
import statistics
from pathlib import Path
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
INTERNAL = os.environ.get("HQ_CHECK_INTERNAL") == "1"
PREVIEW = "com.hqbot.android.internal" if INTERNAL else "com.hqbot.android.preview"
APK = ROOT / ("build/distributions/internal/HQ-Bot-internal.apk" if INTERNAL else
              "app/build/outputs/apk/preview/app-preview.apk")
SDK = Path(os.environ["ANDROID_HOME"])
SERIAL = os.environ["ANDROID_SERIAL"]


def run(*command, timeout=90):
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{Path(command[0]).name} failed with status {result.returncode}")
    return result.stdout.strip()


def adb(*args):
    return run(SDK / "platform-tools/adb", "-P", os.environ.get("ANDROID_ADB_SERVER_PORT", "5037"),
               "-s", SERIAL, *args)


def artifact(apk):
    tools = SDK / "build-tools/35.0.0"
    signed = run(tools / "apksigner", "verify", "--print-certs", apk)
    run(tools / "zipalign", "-c", "-P", "16", "4", apk)
    info = run(tools / "aapt", "dump", "badging", apk)
    if not info.startswith(f"package: name='{PREVIEW}' ") or "application-debuggable" in info:
        raise RuntimeError("Expected the non-debuggable preview APK.")
    version = re.search(r"\bversionCode='(\d+)'", info.splitlines()[0])
    certificates = re.findall(r"certificate SHA-256 digest: ([a-fA-F0-9]{64})", signed)
    if not version or len(certificates) != 1:
        raise RuntimeError("Expected a version code and one verified app signer.")
    return int(version[1]), certificates[0]


def validate():
    if len(sys.argv) != 1 or not re.fullmatch("emulator-[0-9]+", SERIAL):
        raise RuntimeError("Select a disposable emulator with ANDROID_SERIAL.")
    if not any(adb("shell", "getprop", key) == "1" for key in ("ro.kernel.qemu", "ro.boot.qemu")):
        raise RuntimeError("A disposable emulator is required.")
    if "package:" + PREVIEW in adb("shell", "pm", "list", "packages", "-u", PREVIEW).splitlines():
        raise RuntimeError("Preview package already exists. Leaving it untouched.")
    current, signer = artifact(APK)
    previous = os.environ.get("HQ_PREVIOUS_INTERNAL")
    if previous:
        if not INTERNAL or not Path(previous).is_absolute():
            raise RuntimeError("Set HQ_CHECK_INTERNAL=1 and provide an absolute earlier internal APK path.")
        prior, previous_signer = artifact(previous)
        if prior >= current or signer != previous_signer:
            raise RuntimeError("Use an earlier internal build signed with the same test certificate.")
        return Path(previous), prior, current
    return None


def installed(code):
    data = adb("shell", "dumpsys", "package", PREVIEW)
    uid = re.search(r"\b(?:userId|appId)=(\d+)\b", data)
    if not uid or not re.search(rf"\bversionCode={code}\b", data):
        raise RuntimeError("Unexpected installed version or missing application ID.")
    return uid[1]


def owned():
    return any(PREVIEW + "/" in line and ("mResumedActivity" in line or "topResumedActivity" in line)
               for line in adb("shell", "dumpsys", "activity", "activities").splitlines())


def launch():
    component = PREVIEW + "/com.hqbot.android.icons.AppIconSystem"
    started = adb("shell", "am", "start", "-W", "-n", component)
    if not re.search(r"^Status: ok$", started, re.MULTILINE):
        raise RuntimeError("Android could not launch the optimized app.")
    timing = re.search(r"^TotalTime: (\d+)$", started, re.MULTILINE)
    return int(timing[1]) if timing else None


def cold_starts():
    # Measure Android's time to first display separately from the UI assertions.
    runs = []
    for attempt in range(5):
        if attempt:
            adb("shell", "am", "force-stop", PREVIEW)
        runs.append(launch())
        find("Try a sample workspace", scroll=True)
    if any(not timing for timing in runs):
        raise RuntimeError("Android did not report launch timing.")
    return dict(api=int(adb("shell", "getprop", "ro.build.version.sdk")), package=PREVIEW,
                firstInstallMs=runs[0], coldMs=runs[1:], medianColdMs=statistics.median(runs[1:]))


def inspect_sample(results):
    # Only diagnostics for this fresh, isolated package. No system or application logs.
    memory = adb("shell", "dumpsys", "meminfo", PREVIEW)
    total = re.search(r"^\s*TOTAL(?: PSS:)?\s+(\d+)\b", memory, re.MULTILINE)
    if not total:
        raise RuntimeError("Android did not report sample memory use.")
    results["samplePssKib"] = int(total[1])
    frames = adb("shell", "dumpsys", "gfxinfo", PREVIEW)
    for key, label in (("frames", "Total frames rendered"), ("janky", "Janky frames")):
        match = re.search(r"^" + label + r": (\d+)", frames, re.MULTILINE)
        if match:
            results[key] = int(match[1])
    interact("keyevent", "HOME")
    time.sleep(3)
    if owned():
        raise RuntimeError("The sample did not move to the background.")
    services = adb("shell", "dumpsys", "activity", "services", PREVIEW)
    results["sampleForegroundService"] = "isForeground=true" in services
    if results["sampleForegroundService"]:
        raise RuntimeError("A fresh offline sample kept a foreground service running.")
    print("Emulator measurements", json.dumps(results), flush=True)
    folder = ROOT / "build" / "preview-check"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "measurements.json").write_text(json.dumps(results, indent=2) + "\n")


def nodes():
    if not owned():
        return []
    xml = adb("exec-out", "uiautomator", "dump", "/dev/tty")
    start, end = xml.find("<hierarchy"), xml.rfind("</hierarchy>")
    if start < 0 or end < start:
        return []
    return [n for n in ET.fromstring(xml[start:end + len("</hierarchy>")]).iter("node")
            if n.get("package") == PREVIEW and n.get("enabled") == "true"]


def point(node):
    x, y, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    return (x + right) // 2, (y + bottom) // 2


def interact(*args):
    if not owned():
        raise RuntimeError("Preview lost focus. Stopping the test.")
    adb("shell", "input", *map(str, args))


def find(label, click=False, scroll=False, partial=False):
    deadline = time.monotonic() + 32
    swipes = 0
    while time.monotonic() < deadline:
        tree = nodes()
        for node in tree:
            names = [node.get("text"), node.get("content-desc"), node.get("class")]
            if label not in names and not (partial and any(label in (value or '') for value in names)):
                continue
            if click:
                interact("tap", *point(node))
            print("Opened" if click else "Verified", label, flush=True)
            return node
        if scroll and tree and swipes < 3:
            def height(node):
                _, top, _, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
                return bottom - top
            # Horizontal rows (tabs, color choices) can appear above the main list.
            region = max((n for n in tree if n.get("scrollable") == "true" and height(n) > 100),
                         key=height, default=None)
            if region is not None:
                x, y, right, bottom = map(int, re.findall(r"\d+", region.get("bounds")))
                interact("swipe", (x + right) // 2, bottom - 40, (x + right) // 2, y + 40, 340)
                swipes += 1
        time.sleep(0.25)
    raise RuntimeError(f"Preview did not expose {label}")


def capture(name):
    if os.environ.get("HQ_PREVIEW_CAPTURE") != "1":
        return
    if not owned():
        raise RuntimeError("Sample preview lost focus before capture.")
    path = ROOT / "build" / "preview-check" / (name + ".png")
    path.parent.mkdir(parents=True, exist_ok=True)
    image = subprocess.check_output([
        SDK / "platform-tools/adb", "-P", os.environ.get("ANDROID_ADB_SERVER_PORT", "5037"),
        "-s", SERIAL, "exec-out", "screencap", "-p",
    ], timeout=15)
    if not owned() or not image.startswith(b"\x89PNG"):
        raise RuntimeError("Sample preview frame unavailable.")
    if name in ("bot-brain", "bot-colors"):
        prior = "bot-info" if name == "bot-brain" else "bot-brain"
        if image == path.with_name(prior + ".png").read_bytes():
            raise RuntimeError(f"The displayed frame did not change between {prior} and {name}")
    path.write_bytes(image)


def sample_reviews():
    """Exercise the shipped, minified chat binding without the instrumentation APK."""
    # Use Android's touch dispatcher so the launcher, keyboard and chat all see
    # a real press and release. Accessibility long-click opens the manual recorder.
    mic = point(find("Dictate"))
    interact("swipe", *mic, *mic, 1500)
    find("Silent sample", partial=True)
    find("Ready to play")
    find("Add to draft", scroll=True)
    capture("held-memo")
    find("Close voice memo", click=True)
    find("Chat Actions")
    find("This is a sample reply from Otto", partial=True)
    find("Voice call", click=True)
    find("Otto · Demo")
    find("GPT-Live", click=True, scroll=True)
    find("Review Bot requests during the call", click=True, scroll=True)
    find("Start sample", click=True, scroll=True)
    find("Sample call")
    for _ in range(2):
        find("Next phrase", click=True, scroll=True)
    find("Microphone off", partial=True)
    find("Can you ask the Bot to draft a garden sign?", partial=True)
    capture("live-request")
    find("Send to sample chat", click=True, scroll=True)
    find("Bot reply", partial=True, scroll=True)
    find("This is a sample reply from Otto", partial=True, scroll=True)
    capture("live-reply")
    find("End call", click=True)
    find("Sample ended")
    find("Done", click=True)
    find("Close voice call", click=True)
    find("Chat Actions")
    find("android.widget.EditText", click=True)
    interact("text", "/orders")
    find("/orders")
    find("Send message", click=True)
    find("Review approval steps", click=True, scroll=True)
    find("Try a sample decision", click=True, scroll=True)
    find("Simulate opening Link", click=True, scroll=True)
    capture("payment-review")
    find("Try it", click=True)
    find("Sample approval with Link.", partial=True)
    find("Sample decision only. Nothing was sent or opened.", partial=True)
    capture("payment-sample")


def smoke():
    upgrade = validate()
    if "Success" not in adb("install", str(upgrade[0] if upgrade else APK)):
        raise RuntimeError("The preview did not install.")
    try:
        if upgrade:
            _, prior, current = upgrade
            original_id = installed(prior)
            launch()
            find("Try a sample workspace", scroll=True)
            if "Success" not in adb("install", "-r", str(APK)) or installed(current) != original_id:
                raise RuntimeError("Failed to update the internal package in place.")
            print(f"Verified signed upgrade {prior} to {current} with the same Android app ID.", flush=True)
        measurements = None
        if os.environ.get("HQ_PREVIEW_MEASURE") == "1":
            measurements = cold_starts()
            if upgrade:
                measurements["upgradedFromCode"], measurements["versionCode"] = upgrade[1:]
                measurements["firstAfterUpdateMs"] = measurements.pop("firstInstallMs")
        else:
            launch()
        capture("welcome")
        find("Try a sample workspace", click=True, scroll=True)
        find("Otto")
        find("More", click=True)
        find("Tasks", click=True, scroll=True)
        find("New task")
        find("Bots", click=True)
        find("Otto", click=True)
        find("Chat Actions")
        find("Bot Info", click=True)
        capture("bot-info")
        find("Brain", click=True)
        find("Default model", partial=True)
        capture("bot-brain")
        find("Settings", click=True)
        find("Customize", partial=True)
        find("Custom message color", scroll=True)
        capture("bot-colors")
        find("Duplicate Bot", click=True, scroll=True)
        find("New Bot handle", partial=True)
        capture("bot-duplicate")
        interact("keyevent", "BACK")
        find("Duplicate Bot", scroll=True)
        interact("keyevent", "BACK")
        find("Chat Actions")
        find("android.widget.EditText", click=True)
        interact("text", "Lighthouse")
        find("Lighthouse")
        find("Send message", click=True)
        find("This is a sample reply from Otto", partial=True)
        if not owned():
            raise RuntimeError("Preview exited after the sample send.")
        capture("chat")
        if measurements is not None:
            inspect_sample(measurements)
        if os.environ.get("HQ_PREVIEW_REVIEWS") == "1":
            if measurements is not None:
                # The service check leaves the app on Home. Resume the same
                # sample chat and verify its reply before opening voice controls.
                launch()
                find("This is a sample reply from Otto", partial=True)
            try:
                sample_reviews()
            except RuntimeError:
                if owned() and os.environ.get("HQ_TEST_AVD"):
                    capture("review-failure")
                raise
    finally:
        if "Success" not in adb("uninstall", PREVIEW):
            raise RuntimeError("The temporary preview could not be removed.")


if __name__ == "__main__":
    smoke()

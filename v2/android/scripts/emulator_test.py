"""Run one suite in its own disposable AOSP emulator with no USB or Wi-Fi discovery."""
import argparse
from contextlib import ExitStack
import fcntl
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import uuid

def slot(leases):
    # Keep a lease from allocation through process teardown. Otherwise two suites can
    # pick the same slot before avdmanager has created either of their test devices.
    directory = Path.home() / ".cache/hq-bot/emulator-slots"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    for i in range(12):
        console, server = 5680 + 2 * i, 15110 + i
        sockets = []
        handle = (directory / str(console)).open("a")
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            for port in (console, console + 1, server):
                sock = socket.socket()
                sockets.append(sock)
                sock.bind(("127.0.0.1", port))
            leases.enter_context(handle)
            return console, server
        except OSError:
            handle.close()
            continue
        finally:
            for sock in sockets:
                sock.close()
    raise RuntimeError("No free test slot")


def launch(base, api, command, leases, display="phone"):
    sdk = Path(os.environ["ANDROID_HOME"])
    emulator = sdk / "emulator/emulator"
    adb = sdk / "platform-tools/adb"
    manager = sdk / "cmdline-tools/latest/bin/avdmanager"
    arch = "arm64-v8a" if os.uname().machine == "arm64" else "x86_64"
    image = f"system-images;android-{api};default;{arch}"
    if not (sdk / image.replace(";", "/") / "system.img").is_file():
        raise RuntimeError(f"Install {image} before running this check.")
    port, server = slot(leases)
    name = "HQTest_" + uuid.uuid4().hex[:16]
    serial = f"emulator-{port}"
    cache = base / ".android"
    avds = cache / "avd"
    avds.mkdir(parents=True)
    run = base / "run"
    run.mkdir()
    env = dict(os.environ, ANDROID_SDK_HOME=str(base), ANDROID_USER_HOME=str(cache), ANDROID_AVD_HOME=str(avds),
               ANDROID_EMULATOR_HOME=str(cache), ANDROID_EMULATOR_DISCOVERY_DIR=str(run),
               ANDROID_SERIAL=serial, ANDROID_ADB_SERVER_PORT=str(server), ADB_SERVER_SOCKET=f"tcp:localhost:{server}",
               HQ_TEST_AVD=name, HQ_TEST_DISPLAY=display, XDG_RUNTIME_DIR=str(run), ADB_USB="0", ADB_MDNS="0", ADB_EMU="0",
               ADB_MDNS_AUTO_CONNECT="0", ADB_LOCAL_TRANSPORT_MAX_PORT="5553")
    env.pop("ADB_VENDOR_KEYS", None)
    env.pop("ADBHOST", None)

    def invoke(*args, check=True, **opts):
        result = subprocess.run(args, env=env, capture_output=True, text=True, timeout=60, **opts)
        if check and result.returncode:
            raise RuntimeError(f"{args[0]} failed: {result.stderr[-360:]}")
        return result.stdout.strip()

    def target(*args, **opts):
        return invoke(adb, "-P", str(server), "-s", serial, *args, **opts)

    invoke(manager, "create", "avd", "-n", name, "-k", image, "-d", "pixel_8", input="no\n")
    proc = None
    log = base / "emulator.log"
    invoke(adb, "-L", env["ADB_SERVER_SOCKET"], "start-server")
    try:
        status = invoke(adb, "-P", str(server), "server-status")
        if not all(tag in status for tag in ("usb_backend: USB_DISABLED", "mdns_backend: MDNS_DISABLED",
                                            f'executable_absolute_path: "{adb}"')):
            raise RuntimeError("Unexpected private ADB configuration")
        if len(invoke(adb, "-P", str(server), "devices").splitlines()) != 1:
            raise RuntimeError("Test ADB is not empty")
        with log.open("wb") as output:
            proc = subprocess.Popen([emulator, "-avd", name, "-ports", f"{port},{port + 1}", "-no-window",
                "-no-snapshot", "-no-audio", "-no-boot-anim", "-no-metrics", "-crash-report-mode", "disabled",
                "-no-passive-gps", "-camera-back", "emulated", "-camera-front", "none", "-gpu", "swiftshader",
                "-accel", "on", "-memory", "4096", "-no-direct-adb", "-adb-path", adb, "-feature",
                "-NetsimWebUi,-NetsimCliUi,-WiFiPacketStream,-Uwb"], env=env, stdin=subprocess.DEVNULL,
                stdout=output, stderr=subprocess.STDOUT)
        end = time.monotonic() + 180
        while time.monotonic() < end:
            if proc.poll() is not None:
                raise RuntimeError(log.read_text(errors="replace")[-850:])
            if target("shell", "getprop", "sys.boot_completed", check=False) == "1":
                break
            time.sleep(.8)
        else:
            raise RuntimeError("Test AVD did not finish booting")
        if (target("emu", "avd", "name").splitlines() != [name, "OK"]
                or target("shell", "getprop", "ro.build.version.sdk") != str(api)
                or target("shell", "getprop", "ro.product.cpu.abi") != arch):
            raise RuntimeError("Unexpected test device")
        target("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        target("shell", "wm", "dismiss-keyguard", check=False)
        if display != "phone":
            # Match the iPad mini reading area, or a narrow handset with large type.
            size = {"tablet": "2266x1488", "portrait": "1488x2266", "compact": "640x1388"}[display]
            target("shell", "wm", "density", "320")
            target("shell", "wm", "size", size)
            if display == "compact":
                target("shell", "settings", "put", "system", "font_scale", "1.3")
            if size not in target("shell", "wm", "size") or "320" not in target("shell", "wm", "density"):
                raise RuntimeError("The system did not apply the requested display")
        print(f"Dedicated AOSP test device API {api}, {arch}, {serial}, {display}", flush=True)
        return subprocess.run(command, env=env).returncode
    finally:
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        invoke(adb, "-P", str(server), "kill-server", check=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", type=int, choices=[26, 35, 36], default=36)
    parser.add_argument("--display", choices=["phone", "tablet", "portrait", "compact"], default="phone")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    options = parser.parse_args()
    command = options.command[1:] if options.command[:1] == ["--"] else options.command
    if not command:
        parser.error("Provide a test command.")
    with ExitStack() as leases, tempfile.TemporaryDirectory(prefix="hq-emulator-") as folder:
        sys.exit(launch(Path(folder), options.api, command, leases, options.display))

"""Run the cold notification test on HQ's isolated AOSP phone. No live gateways or Firebase."""
import asyncio
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
from urllib.parse import urlsplit
from xml.etree import ElementTree

from fixture_phone import ANDROID, TEST_AVD, adb, until, fixture_project, loopback_tls, verify_device
import test_inbox as fixture

PACKAGE = "com.hqbot.android.inboxfixture"
PERIODIC = str(0x485142)


def tap_alert():
    """Use the real shade only on a fresh, disposable AOSP emulator."""
    assert TEST_AVD
    verify_device()

    def buttons(*packages):
        tree = adb("exec-out", "uiautomator", "dump", "/dev/tty", check=False)
        if "<hierarchy" not in tree or "</hierarchy>" not in tree:
            return {}
        root = ElementTree.fromstring(tree[tree.index("<hierarchy"):tree.index("</hierarchy>") + 12])
        return {node.get("text"): node.get("bounds", "") for node in root.iter("node")
                if node.get("package") in packages and node.get("enabled") == "true"}

    def tap(bounds):
        x, y, right, bottom = map(int, re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", bounds).groups())
        assert right > x and bottom > y
        adb("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))

    def notification():
        visible = buttons("com.android.systemui", PACKAGE)
        return visible.get("Open HQ to review an approval.") or visible.get("Review approval")

    def switch_review():
        visible = buttons(PACKAGE)
        if "Switch to Fiction?" in visible and "Switch and review" in visible:
            return visible.get("Cancel")

    adb("shell", "cmd", "statusbar", "expand-notifications")
    tap(until(notification))
    tap(until(switch_review))
    until(lambda: "Switch to Fiction?" not in buttons(PACKAGE) and adb("shell", "pidof", PACKAGE))


def test_server(root, inbox, polled, watching):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def send_json(self, data):
            body = json.dumps(data).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
            print("Fixture replied", self.command, len(body), flush=True)

        def handle_request(self):
            print("Fixture received", self.command, flush=True)
            if self.headers.get("Authorization") != "Bearer fictional-notification-client":
                self.send_error(401)
                return
            parts = urlsplit(self.path)
            base = "/api/plugins/hermes-hq-push/android/"
            if not parts.path.startswith(base) or parts.query != "profile=default":
                self.send_error(404)
                return
            method = parts.path[len(base):]
            if self.command == "GET" and method == "status":
                self.send_json({"version": 1, "project": "", "watch": True})
            elif self.command == "POST" and method in ("register", "revoke", "poll", "watch"):
                body = json.loads(self.rfile.read(min(int(self.headers["Content-Length"]), 16384)))
                if method == "watch":
                    watching.set()
                    try:
                        self.send_json(asyncio.run(inbox.watch(body)))
                    except OSError:
                        pass  # The user may stop following during a wait.
                    return
                self.send_json(getattr(inbox, method)(body))
                if method == "poll":
                    polled.set()
            else:
                self.send_error(404)
        do_GET = do_POST = handle_request

    context = loopback_tls(root)
    class FixtureServer(ThreadingHTTPServer):
        def get_request(self):
            connection, address = super().get_request()
            try:
                connection.settimeout(12)
                secure = context.wrap_socket(connection, server_side=True)
                print("Fixture accepted", secure.version(), flush=True)
                return secure, address
            except OSError as error:
                connection.close()
                print("Fixture handshake failed", repr(error), flush=True)
                raise

    return FixtureServer(("127.0.0.1", 0), Handler)


def build(root, firebase):
    copy = fixture_project(root, "inboxfixture")
    app = copy / "app/src/main"
    wake = "InboxFirebaseWake.kt" if firebase else "InboxStandaloneWake.kt"
    for name in ("InboxFixture.kt", wake):
        shutil.copyfile(ANDROID / "gateway" / name, app / "java/com/hqbot/android" / name)
    manifest = app / "AndroidManifest.xml"
    manifest.write_text(manifest.read_text().replace("</application>",
        '<activity android:name=".InboxFixture" android:exported="true" /></application>'))
    subprocess.run(["gradle", "--offline", "--max-workers=6", "--console=plain",
                    "-PhqFirebase=" + str(firebase).lower(), ":app:assembleDebug"],
                   cwd=copy, check=True)
    return copy / "app/build/outputs/apk/debug/app-debug.apk"


def run(root):
    fixture.SOURCE = Path(sys.argv[1]).resolve()
    push = fixture.load(root, fixture.ANDROID)
    inbox = push.android_inbox.Inbox(root, push)
    dispatcher = push.Dispatcher(push.Store(root / "devices.db"), sender_factory=lambda: None)
    push.quiet_predecessor = lambda: None
    polled = threading.Event()
    watching = threading.Event()
    with ExitStack() as stack:
        server = test_server(root, inbox, polled, watching)
        stack.callback(server.server_close)
        apk = build(root, "--fcm" in sys.argv[2:])
        verify_device()
        assert not adb("shell", "pm", "path", PACKAGE, check=False)
        assert json.loads((apk.parent / "output-metadata.json").read_text())["applicationId"] == PACKAGE
        assert "Success" in adb("install", "-t", str(apk))
        stack.callback(adb, "uninstall", PACKAGE)
        adb("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
        threading.Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)
        # The isolated emulator exposes this worker's loopback via 10.0.2.2.
        # Using its private network avoids installing ADB listeners or opening a LAN port.
        route = str(server.server_port)
        local = ssl.create_default_context(cafile=str(root / "fixture-root.pem"))
        with socket.create_connection(server.server_address, timeout=8) as raw:
            with local.wrap_socket(raw, server_hostname="10.0.2.2") as connection:
                print("Fixture HTTPS ready", connection.version(), ssl.OPENSSL_VERSION, flush=True)

        def stage(name):
            adb("shell", "am", "start", "-n", PACKAGE + "/com.hqbot.android.InboxFixture",
                "--es", "stage", name, "--ei", "port", route)

            def finished():
                record = adb("shell", "run-as", PACKAGE, "cat", "files/test-progress", check=False)
                if record.startswith(name + " "):
                    assert record.startswith(name + " ok "), record
                    return record.split()[-1]
                return None
            return until(finished)

        second = fixture.identity(2)
        inbox.register(second)
        original_pid = stage("register")

        def stopped():
            adb("shell", "am", "kill", PACKAGE)
            return not adb("shell", "pidof", PACKAGE, check=False)
        until(stopped)
        print("Fixture activity ended, original process stopped", flush=True)
        polled.clear()
        note = push.Push("approval", session="studio-room", profile="ivy", request="approval-one", text="fixture")
        assert dispatcher.deliver(note) == 2
        assert len(inbox.poll(second)["events"]) == 1
        print(adb("shell", "cmd", "jobscheduler", "run", "-f", PACKAGE, PERIODIC))
        assert polled.wait(25), "No authenticated poll from cold job"
        def presented():
            # Only inspect this fixture's package entry on the isolated emulator.
            return any(PACKAGE in line and "fiction" in line for line in
                       adb("shell", "cmd", "notification", "list").splitlines())
        until(presented)
        assert stage("verify") != original_pid
        print("Verified private notification before relaunch and validated the one-time route", flush=True)
        stage("watch")
        assert watching.wait(10), "No watch from the foreground service"
        note.settled = True
        polled.clear()
        assert dispatcher.deliver(note) == 2
        assert polled.wait(10), "No immediate delivery of the remote settlement"
        until(lambda: not presented())
        stage("stop")
        note.settled = False
        note.request = "approval-wake"
        assert dispatcher.deliver(note) == 2
        polled.clear()
        stage("wake")
        assert polled.wait(20), "Missing queued background wake"
        until(presented)
        if TEST_AVD:
            until(stopped)
            tap_alert()
            stage("canceled")
            print("Verified cold shade tap, one-time routing and canceled gateway switch", flush=True)
        stage("revoke")
        note.request = "approval-two"
        assert dispatcher.deliver(note) == 1
        assert len(inbox.poll(second)["events"]) == 3
        stage("after")
        print("OK (cold job, two devices, notification privacy, watch, settlement, stop, queued wakes, revocation)")


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[2:] not in ([], ["--fcm"]):
        raise SystemExit("Use check_phone.py /path/to/hermes-hq-push [--fcm]")
    with TemporaryDirectory() as temporary:
        run(Path(temporary))

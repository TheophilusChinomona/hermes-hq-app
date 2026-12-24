"""Exercise a separate debug APK against the actual iPhone QA gateway and its pinned data.

Run on the Android worker with cryptography installed. Only 127.0.0.1 is bound. All state,
including the one-use fixture login, the custom certificate and both APKs, is temporary.
"""
from contextlib import ExitStack
import http.server
import importlib.util
import secrets
import socket
import threading
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import ssl
import subprocess
import sys
from tempfile import TemporaryDirectory

from fixture_phone import ADB, ANDROID, adb, fixture_project, loopback_tls, until, verify_device

PACKAGE = "com.hqbot.android.nativefixture"
V2 = ANDROID.parent
IOS = V2 / "tests/ios"


def openclaw(root, context):
    """Use the Swift suite's five-Bot registry, request handler and offline page data."""
    scripts = root / "scripts/fixtures"
    gateway = runpy.run_path(str(scripts / "openclaw-gateway.py"))
    token = secrets.token_urlsafe(32)
    state = gateway["FixtureState"](token=token)
    spec = importlib.util.spec_from_file_location("openclaw_pages_data", scripts / "openclaw_pages_data.py")
    state.pages = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(state.pages)
    state.pages.install(state)
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(16)
    settings = {"url": "wss://10.0.2.2:" + str(listener.getsockname()[1]), "token": token}
    (root / "openclaw.json").write_text(json.dumps(settings))

    def connect(raw):
        try:
            raw.settimeout(15)
            with context.wrap_socket(raw, server_side=True) as conn:
                conn.settimeout(None)
                gateway["handle_client"](conn, state)
        except OSError:
            raw.close()

    def serve_forever():
        with listener:
            while True:
                conn, _ = listener.accept()
                threading.Thread(target=connect, args=(conn,), daemon=True).start()

    threading.Thread(target=serve_forever, daemon=True).start()


def serve(root, *, apple=False):
    """Add a TLS listener around the same server with no edits to the fixture or its routes."""
    context = loopback_tls(root)
    if not apple:
        openclaw(root, context)
    plain = http.server.ThreadingHTTPServer

    class Loopback(http.server.ThreadingHTTPServer):
        def server_activate(self):
            if self.server_address[0] != "127.0.0.1":
                raise RuntimeError("Only the loopback adapter may serve fixture data")
            super().server_activate()
            if apple:
                # Two listeners share the same fixture, auth store, conversations and lock.
                # XCUITest uses the iOS suite's loopback origin. Only Android uses TLS.
                peer = plain(("127.0.0.1", 0), self.RequestHandlerClass)
                threading.Thread(target=peer.serve_forever, daemon=True).start()
                (root / "apple-port").write_text(str(peer.server_port))
            (root / "port").write_text(str(self.server_port))

        def get_request(self):
            raw, peer = super().get_request()
            try:
                raw.settimeout(15)
                conn = context.wrap_socket(raw, server_side=True)
                conn.settimeout(None)
                return conn, peer
            except OSError:
                raw.close()
                raise

    http.server.ThreadingHTTPServer = Loopback
    for key in list(os.environ):
        if key.startswith("HQ_SIM_"):
            del os.environ[key]
    os.environ["HQ_SIM_SESSIONS"] = "1"
    sys.path.insert(0, str(IOS))
    sys.argv = [str(IOS / "gateway.py"), "--hermes-cookies", "--port", "0",
                "--credentials", str(root / "login.json")]
    runpy.run_path(sys.argv[0], run_name="__main__")


def extract_fixture(root):
    pin = runpy.run_path(str(V2 / "scripts/workspace.py"))
    rev = pin["REV"]
    assert re.fullmatch("[0-9a-f]{40}", rev)
    archive = root / "ios.tar"
    subprocess.run(["git", "-C", pin["SOURCE"], "archive", "-o", archive, rev, "windows/ci/fixtures",
                    "scripts/fixtures/openclaw-gateway.py", "scripts/fixtures/openclaw_pages_data.py"], check=True)
    subprocess.run(["tar", "-xf", archive, "-C", root], check=True)
    print("Using iOS simulator fixture", rev, flush=True)


def build(root, port, *, apple=False):
    copy = fixture_project(root, "nativefixture")
    tests = copy / "app/src/androidTest"
    code = tests / "java/com/hqbot/android/NativeFixtureDeviceTest.kt"
    code.parent.mkdir(parents=True)
    shutil.copyfile(ANDROID / "gateway" / code.name, code)
    login = json.loads((root / "login.json").read_text())
    assert login["username"] == "settings-fixture"
    login["url"] = "https://10.0.2.2:" + str(port)
    (tests / "assets").mkdir()
    (tests / "assets/fixture.json").write_text(json.dumps(login))
    if not apple:
        shutil.copyfile(root / "openclaw.json", tests / "assets/openclaw.json")
    subprocess.run(["gradle", "--offline", "--max-workers=6", "--console=plain", "--stacktrace", ":app:assembleDebug",
                    ":app:assembleDebugAndroidTest"], cwd=copy, check=True)
    output = copy / "app/build/outputs/apk"
    return {PACKAGE: output / "debug/app-debug.apk",
            PACKAGE + ".test": output / "androidTest/debug/app-debug-androidTest.apk"}


def run(root, *, handoff=None):
    extract_fixture(root)
    with ExitStack() as stack:
        script = Path(__file__).resolve() if handoff is None else ANDROID / "gateway/check_handoff.py"
        server = stack.enter_context(subprocess.Popen([sys.executable, "-B", str(script), "serve"],
                                                     cwd=root, stdout=subprocess.DEVNULL))
        stack.callback(server.terminate)

        def ready():
            if server.poll() is not None:
                raise RuntimeError("iPhone fixture exited before binding loopback")
            if (root / "port").exists():
                return int((root / "port").read_text() or "0")
            return None

        apks = build(root, until(ready), apple=handoff is not None)
        verify_device()
        for package in apks:
            assert not adb("shell", "pm", "path", package, check=False), "Test package already present"
        for package, apk in apks.items():
            packaged = json.loads((apk.parent / "output-metadata.json").read_text())["applicationId"]
            if packaged != package:
                raise RuntimeError("Unexpected temporary package name " + packaged)
        for package, apk in apks.items():
            assert "Success" in adb("install", "-t", str(apk))
            stack.callback(adb, "uninstall", package)
        if handoff is not None:
            handoff(root)
            return
        display = os.environ.get("HQ_TEST_DISPLAY", "phone")
        methods = ["sharedGatewayAdaptiveLayout" if display in {"compact", "portrait", "tablet"} else
                   "sharedGatewayLoginSessionsAndWork", "sharedOpenClawLoginSessionsAndWork"]
        if sys.argv[1:] == ["--openclaw-only"]:
            methods = methods[1:]
        for index, method in enumerate(methods):
            if index:
                # The distinct, metadata-checked fixture package was installed by this invocation.
                assert "Success" in adb("shell", "pm", "clear", PACKAGE)
            check_method(method)


def reference_image(screen):
    png = subprocess.check_output(ADB + ["exec-out", "run-as", PACKAGE, "cat",
                                          "cache/reference-" + screen + ".png"], timeout=20)
    if not png.startswith(b"\x89PNG\r\n\x1a\n"):
        raise RuntimeError("Missing sample screen " + screen)
    return png


def check_method(method):
    print("Testing", method, flush=True)
    handoff = {"beginHandoff": "handoff-chat", "finishHandoff": "handoff-task"}.get(method)
    compare = os.getenv("HQ_COMPARE_UI") == "1" and (method.startswith("sharedGateway") or handoff is not None)
    display = os.environ.get("HQ_TEST_DISPLAY", "phone")
    result = adb("shell", "am", "instrument", "-w", "-e", "compare", str(compare).lower(),
                 "-e", "display", display, "-e", "class",
                 "com.hqbot.android.NativeFixtureDeviceTest#" + method,
                 PACKAGE + ".test/androidx.test.runner.AndroidJUnitRunner")
    # Never print the contents of sign-in form fields, even on an assertion failure.
    for line in result.splitlines():
        if line.startswith(("OK (", "Time: ", "Tests run:", "java.lang.AssertionError: Native fixture",
                            "Error in ", "INSTRUMENTATION_FAILED:", "androidx.compose.ui.test.ComposeTimeoutException")) \
                or "NativeFixtureDeviceTest.kt:" in line:
            print(line[:230])
    if not re.search(r"(?m)^OK \([1-9]\d* tests?\)", result):
        raise AssertionError("iOS fixture workflow did not complete")
    if compare and handoff:
        return reference_image(handoff)
    if compare:
        dest = ANDROID / "build" / "shared-reference"
        dest.mkdir(parents=True, exist_ok=True)
        screens = ("bots", "chat", "chat-actions", "library", "bot-info", "brain", "bot-settings", "more", "sessions", "tasks", "kanban", "jobs",
                   "dark-bots", "swipe-short", "swipe-full", "dark-sessions", "welcome", "login", "new-session",
                   "bot-chats", "settings", "projects", "project-page")
        screens += tuple("dark-" + name for name in (
            "chat", "bot-info", "brain", "bot-chats", "bot-settings", "more", "settings",
            "projects", "project-page", "tasks", "kanban", "jobs",
        ))
        screens += tuple(prefix + name for prefix in ("", "dark-")
                         for name in ("default-model", "model-search", "default-effort", "session-chat"))
        if method == "sharedGatewayAdaptiveLayout":
            dest = dest / display
            dest.mkdir(exist_ok=True)
            views = [
                "bots", "chat", "bot-info", "brain", "default-model", "model-search",
                "default-effort", "bot-chats", "bot-settings", "more", "settings",
                "tasks", "session-chat", "sessions", "projects", "project-page",
            ]
            screens = ("welcome", "login", *views, *("dark-" + name for name in views))
        for screen in screens:
            (dest / (screen + ".png")).write_bytes(reference_image(screen))
        print(f"Captured {len(screens)} Android reference screens from the iOS test gateway", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve(Path.cwd())
    else:
        with TemporaryDirectory() as temporary:
            run(Path(temporary))

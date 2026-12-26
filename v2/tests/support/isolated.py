"""Run the source install's Python dependencies with a disposable Hermes data root."""
import os
import sys
from pathlib import Path

root, home = Path(sys.argv[1]), Path(sys.argv[2])
if not (home / ".hq-test").is_file() or home == Path.home():
    raise RuntimeError("Test home required")
sys.path.insert(0, str(root))
# The source install owns the dependencies. Only activate them before switching
# HOME. No profile configuration or gateway code loads until after this point.
# It can start this script again with another interpreter, so the arguments stay
# in place until it returns.
import hermes_bootstrap  # noqa: F401

del sys.argv[1:3]

os.environ.update(
    HOME=str(home), HERMES_HOME=str(home / ".hermes"), HERMES_INSTALL_STATE_DIR=str(home / ".install-state")
)
from hermes_constants import get_hermes_home

if get_hermes_home().resolve() != (home / ".hermes").resolve():
    raise RuntimeError("Unexpected Hermes home")
if sys.argv[1:] == ["fixture-history"]:
    # Real storage and projection, with synthetic records only. No provider or task service.
    import json

    from persistence_assembly import open_persistence, profile_scope
    from persistence.conversation.messages import NewMessage
    from persistence.conversation.sessions import NewSession

    db = open_persistence(profile_scope(home=get_hermes_home()))
    try:
        sid = "hq-history-sample"
        db.sessions.create(NewSession(session_id=sid, source="gui", model="hq-test-chat"))

        def add(role, content, **fields):
            db.messages.append(sid, NewMessage.from_live(dict(role=role, content=content, **fields)))

        def tool(name, result):
            call_id = "fixture-" + name
            action = {"name": name, "arguments": "{}"}
            add("assistant", "", tool_calls=[{"id": call_id, "type": "function", "function": action}])
            add("tool", json.dumps(result), tool_call_id=call_id, tool_name=name)

        add("user", "List the sample changes.")
        add("user", "[System: The active model for this chat has changed to mock-model via provider fixture. "
            "From this point on use the new model.]", display_kind="model_switch")
        tool("tasks_add", {"id": "t_1", "rev": 1, "title": "File a sample", "who": "together", "bot": "default",
                           "internal": "HIDDEN_RECEIPT_FIELD"})
        tool("tasks_offer", {"offer": {"id": "o1", "bot": "default", "session_id": sid, "list": "Test list",
                                       "new": True, "why": "From a test", "tasks": [{"title": "Send a sample"}],
                                       "move": [], "state": "new", "added": []}})
        tool("todo", {"ok": False})
        add("assistant", "The example is ready.")
        db.sessions.set_title(sid, "Example history")

        sid = "hq-voice-sample"
        db.sessions.create(NewSession(session_id=sid, source="gui", model="hq-test-chat"))
        add("user", "Proof the index.")
        add("assistant", "Two changes.")
        add("user", "[Voice chat transcript · 4:12]\n"
            "(From the app, not typed by the user: this is what was said in the voice chat that just ended, "
            'kept here so you have it. "Voice assistant" is the voice that spoke with the user for you. '
            "Everything they asked for in it was already passed to you as it was said. "
            "[folded: u:22744bde+a:54e51af4] Do not act on this message and do not answer it: "
            "reply with exactly NO_REPLY.)\n\nUser: Proof the index.\nVoice assistant: Two changes.")
        add("assistant", "NO_REPLY")
        db.sessions.set_title(sid, "Sample voice history")

        # The Mac displays 90 rows at a time. Put a change and an outcome
        # on either side of that boundary, with no user account or handler.
        sid = "hq-paged-receipts"
        db.sessions.create(NewSession(session_id=sid, source="gui", model="hq-test-chat"))
        add("user", "Start the earlier review.")
        add("user", "[System: The active model for this chat has changed to previous-model via provider fixture. "
            "From this point on use the new model.]", display_kind="model_switch")
        tool("tasks_add", {"id": "t_2", "rev": 1, "title": "Earlier receipt", "who": "together",
                           "bot": "default", "internal": "HIDDEN_RECEIPT_FIELD"})
        tool("todo", {"ok": False})
        add("assistant", "The earlier review is ready.")
        for i in range(55):
            # The lookup word appears only in message text, beyond the newest 90 rows.
            add("user", "Use persimmon paper." if i == 5 else f"Review page {i + 1}.")
            # A 40-word FTS fragment contains neither boundary of this hidden thought.
            withheld = "<think>" + "interim " * 50 + "cattleya " + "draft " * 50 + "</think>" if i == 6 else ""
            add("assistant", withheld + f"Page {i + 1} is ready.")
        add("user", "[System: The active model for this chat has changed to newer-model via provider fixture. "
            "From this point on use the new model.]", display_kind="model_switch")
        tool("tasks_offer", {"offer": {"id": "o2", "bot": "default", "session_id": sid, "list": "Later review",
                                       "new": True, "why": "From another test", "tasks": [{"title": "Review the change"}],
                                       "move": [], "state": "new", "added": []}, "internal": "HIDDEN_RECEIPT_FIELD"})
        add("assistant", "The later review is ready.")
        db.sessions.set_title(sid, "Two pages of outcomes")

        # Longer than the three-page resume ceiling. Leave a whole section
        # free of tools so a plain middle page can be skipped without drift.
        sid = "hq-long-outcomes"
        db.sessions.create(NewSession(session_id=sid, source="gui", model="hq-test-chat"))
        for i in range(190):
            add("user", f"Review section {i}.")
            if i in (0, 41, 160, 189):
                add("user", f"[System: The active model for this chat has changed to section-{i} via provider fixture. "
                    "From this point on use the new model.]", display_kind="model_switch")
            if i == 0:
                tool("tasks_add", {"id": "t_3", "rev": 1, "title": "First chapter", "who": "together",
                                   "bot": "default", "internal": "HIDDEN_RECEIPT_FIELD"})
            if i == 41:
                tool("todo", {"ok": False})
            if i == 189:
                tool("tasks_offer", {"offer": {"id": "o3", "bot": "default", "session_id": sid,
                                              "list": "Last chapter", "new": True, "why": "From the end",
                                              "tasks": [{"title": "Proof the book"}], "move": [],
                                              "state": "new", "added": []}, "internal": "HIDDEN_RECEIPT_FIELD"})
            add("assistant", f"Section {i} is ready.")
        db.sessions.set_title(sid, "Long review")

        # The file library reads 100 rows at a time. Recovery reads 90.
        # Neither should have to attach to the chat for a stored page.
        sid = "hq-index-sample"
        db.sessions.create(NewSession(session_id=sid, source="gui", model="hq-test-chat"))
        add("user", "Check the earlier example.")
        add("assistant", "[Plan](/examples/early-plan.md)")
        for i in range(55):
            add("user", f"Check example {i + 1}.")
            add("assistant", f"Example {i + 1} is ready.")
        add("user", "Check the latest example.")
        add("assistant", "[Report](/examples/latest-report.md)")
        db.sessions.set_title(sid, "Paging examples")
    finally:
        db.close()
elif sys.argv[1:] == ["fixture-rescan"]:
    # The default gateway may start serving a new profile before the fixture
    # gives it a separate configuration. Wait for it to release that profile.
    import time
    from gateway.control_socket import rescan_gateway_profiles

    until = time.monotonic() + 45
    while time.monotonic() < until:
        status = rescan_gateway_profiles(get_hermes_home()) or {}
        serving = status.get("served_profiles")
        if not status.get("pending") and (
            status.get("multiplex") is False or isinstance(serving, list) and "page-turner" not in serving
        ):
            break
        time.sleep(0.3)
    else:
        raise RuntimeError("The fixture host did not release the standalone profile")
else:
    # Suppress release checks and other external lookups in the disposable test gateway.
    import ipaddress
    import socket

    def local_only(event, args):
        if event not in ("socket.getaddrinfo", "socket.connect", "socket.sendto"):
            return
        address = args[0] if event == "socket.getaddrinfo" else args[1]
        if event != "socket.getaddrinfo":
            if not isinstance(address, tuple):
                return
            address = address[0]
        if address in (None, "", "localhost", b"localhost", "127.1", b"127.1"):
            return
        try:
            if ipaddress.ip_address(address.decode() if isinstance(address, bytes) else address).is_loopback:
                return
        except ValueError:
            pass
        raise OSError("Only loopback is available in this fixture")

    sys.addaudithook(local_only)
    if os.environ.pop("HQ_HERMES_PLUGIN_FIXTURE", "") == "1":
        # Only the Git transport is substituted. Run the installed Hermes
        # inspector, manifest parser, safety check, consent and installer.
        # The source is a repository created inside this test's private home.
        # Dependency publication is only allowed for a throwaway source
        # tree. A normal isolated run deliberately leaves that feature off.
        if not (root / ".hq-throwaway-source").is_file() or not root.parent.parent.name.startswith("hq-source-"):
            raise RuntimeError("Use an isolated Hermes source copy for the plugin check")
        import shutil

        os.environ.pop("HERMES_INSTALL_STATE_DIR", None)
        os.environ["HERMES_RUNTIME_DIR"] = str(root.parent / "tools")
        incoming = root.parent / "cache"
        cache = get_hermes_home() / "cache"
        if incoming.is_dir() and not cache.exists():
            shutil.copytree(incoming, cache, symlinks=True)
        os.environ["GIT_ALLOW_PROTOCOL"] = "file"
        os.environ["UV_OFFLINE"] = "1"
        from hermes_cli import plugins_cmd_git

        git_env = plugins_cmd_git.noninteractive_git_env

        def fixture_git_env(*args, **kwargs):
            env = git_env(*args, **kwargs)
            env["GIT_ALLOW_PROTOCOL"] = "file"
            repo = (home / "shelf.git").as_uri()
            count = int(env.get("GIT_CONFIG_COUNT", "0"))
            for target in ("https://github.com/library-fixture/shelf.git", "https://github.com/library-fixture/shelf"):
                env[f"GIT_CONFIG_KEY_{count}"] = f"url.{repo}.insteadOf"
                env[f"GIT_CONFIG_VALUE_{count}"] = target
                count += 1
            env["GIT_CONFIG_COUNT"] = str(count)
            return env

        plugins_cmd_git.noninteractive_git_env = fixture_git_env
    if len(sys.argv) == 3 and sys.argv[1] == "fixture-dashboard":
        # A configured public name enables the normal authentication gate.
        # The socket remains loopback-only and its HTTPS terminator is private to this test.
        os.environ["HERMES_DASHBOARD_PUBLIC_URL"] = "https://library.invalid"
        from hermes_cli.dashboard_password import store_basic_auth

        password = sys.stdin.readline().strip()
        if len(password) < 20:
            raise RuntimeError("Missing test passphrase")
        store_basic_auth("fixture", password)
        del password
        from hermes_cli.plugins import discover_plugins

        discover_plugins(force=True)
        from hermes_cli.web_server import start_server

        # Register a waiting process only in this disposable server. Exercise
        # Hermes's real status parser, action binding and atomic cancellation
        # route without launching an updater or restarting any gateway.
        from hermes_cli import web_server_gateway as actions
        from hermes_cli.update_cancel_gate import gate_path, is_cancel_requested

        update_id = "fixture-update-0001"
        log_dir = actions._ACTION_LOG_DIR
        if not log_dir.resolve().is_relative_to(home.resolve()) or not gate_path(update_id).resolve().is_relative_to(home.resolve()):
            raise RuntimeError("Expected private action logs")
        log_dir.mkdir(exist_ok=True, parents=True)
        (log_dir / actions._ACTION_LOG_FILES["hermes-update"]).write_text(
            f"=== hermes-update started 2026-01-01 12:00:00 {update_id} ===\n"
            "⏳ Waiting up to 120s for in-flight turns on the fixture\n",
            encoding="utf-8",
        )
        (log_dir / "hermes-update.action_id").write_text(update_id, encoding="ascii")

        class WaitingUpdate:
            pid = 2147483646
            returncode = None

            def poll(self):
                return self.returncode

            def wait(self, timeout=None):
                if not is_cancel_requested(update_id):
                    raise RuntimeError("Cancellation was not recorded for this update")
                self.returncode = 1
                return self.returncode

        actions._ACTION_IDS["hermes-update"] = update_id
        actions._ACTION_PROCS["hermes-update"] = WaitingUpdate()
        start_server(host="127.0.0.1", port=int(sys.argv[2]), open_browser=False, headless=True)
        sys.exit(0)
    from hermes_cli.main import main

    main()

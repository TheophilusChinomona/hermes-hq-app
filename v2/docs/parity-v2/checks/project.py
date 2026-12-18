"""Project only synthetic rows through a trusted local Hermes checkout without a running gateway."""
import contextlib
import json
import os
from pathlib import Path
import socket
import sys
from types import SimpleNamespace


def offline(*args, **kwargs):
    raise OSError("Offline fixture")


socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = offline
root = Path(sys.argv[1]).resolve()
if Path.home().resolve() != Path.cwd().resolve() or not Path.cwd().name.startswith("hq-display-check-"):
    raise SystemExit("Use replay.py --gateway to supply a temporary home.")
home = Path.home().resolve() / ".hermes"
home.mkdir()
os.environ["HERMES_DISABLE_LAZY_INSTALLS"] = "1"
sys.path.insert(0, str(root))
with contextlib.redirect_stdout(sys.stderr):
    import hermes_bootstrap
    os.environ["HERMES_HOME"] = str(home)
    from gateway.session_controls import display_projection
    from gateway.session_transcript_rows import project_entries, ROW_KIND_MESSAGE
    from tui_gateway.prompt_turn import _bot_mode_delivery_text, _is_bot_mode_session

    raw = json.load(sys.stdin)
    history = []
    for row in raw:
        if row.get("role") == "tool":
            name = row["name"]
            call = {"id": row["tool_call_id"], "type": "function", "function": {
                "name": name, "arguments": json.dumps(row.get("args", {}))}}
            history.append({"role": "assistant", "content": "", "tool_calls": [call]})
            row["tool_name"] = name
        if row.get("display_kind") == "skill_invocation":
            row["content"] = ('[IMPORTANT: The user has invoked the "fixture" skill. The full skill content is loaded below.]\n'
                              'HIDDEN_SKILL_BODY\nThe user has provided the following instruction alongside the skill invocation: explain')
        history.append(row)
    projected = project_entries(
        [(ROW_KIND_MESSAGE, row) for row in history],
        lambda rows: display_projection(rows, home, image_urls=False))
    silent = {}
    for title in ["Bot Chat", "Example ordinary chat"]:
        match = _is_bot_mode_session({"agent": SimpleNamespace(_session_title_hint=title)})
        silent[title] = _bot_mode_delivery_text("[SILENT]", successful=True) if match else "[SILENT]"
print(json.dumps({"rows": projected, "silent": silent, "authority": history}))

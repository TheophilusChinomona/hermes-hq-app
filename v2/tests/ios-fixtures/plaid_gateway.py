#!/usr/bin/env python3
"""Loopback-only Plaid replay fixture. Run from the assembled native source with
HQN_REF/scripts pointing at windows/ci/fixtures, --port 9716 --credentials <temp>/plaid.json.
"""
import argparse
import importlib.util
import json
import math
import os
from pathlib import Path
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit

sys.dont_write_bytecode = True
if not os.environ.get("HQN_REF"):
    sys.exit("Set HQN_REF to the fixture root with scripts pointing at windows/ci/fixtures.")

spec = importlib.util.spec_from_file_location("offline", "scripts/fixtures/offline-gateway.py")
offline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(offline)
base_handler, base_rpc, base_seed = offline.handler, offline.rpc_inner, offline.seed

SID = "20260101_090000_aa0001aa"
frames = json.loads(Path("Tests/Fixtures/chat/plaid-turn-frames.json").read_text())
events = [f["params"] for f in frames if "seq" in f.get("params", {})]
replays = []
duration = 6.0


def seed(*_):
    base_seed(1, 0)
    offline.add_session(SID, "default", "Bot Chat", offline.rich_messages(40), offline.now() - 60)
    replays.clear()


def schedule(seconds):
    # Keep long runs busy by sending the same answer in smaller chunks.
    for event in events:
        kind, payload = event["type"], event["payload"]
        if kind == "message.delta" and seconds > 6:
            text = payload["text"]
            size = math.ceil(len(text) * 6 / seconds)
            for i in range(0, len(text), size):
                yield kind, {"text": text[i:i + size]}
        else:
            yield kind, payload


def stream(flight, seconds):
    steps = list(schedule(seconds))
    for kind, payload in steps:
        time.sleep(seconds / len(steps))
        with offline.lock:
            if offline.INFLIGHT.get(SID) is not flight:
                return
            if kind == "message.delta":
                flight["assistant"] += payload["text"]
            elif kind == "message.complete":
                row = append("assistant", flight["assistant"])
                payload = dict(payload, text=flight["assistant"], row_id=row)
                del offline.INFLIGHT[SID]
            offline.emit(SID, kind, payload)


def append(role, content):
    session = offline.SESSIONS[SID]
    row = len(session["messages"]) + 1
    session["last_active"] = offline.now()
    session["messages"].append(dict(id=row, role=role, content=content, timestamp=session["last_active"]))
    return row


def start(text, controlled=False):
    with offline.lock:
        if SID in offline.INFLIGHT:
            raise offline.RpcError(4009, "session busy")
        row = append("user", text)
        flight = dict(user=text, assistant="", running=True, controlled=controlled)
        offline.INFLIGHT[SID] = flight
        threading.Thread(target=stream, args=(flight, duration), daemon=True).start()
        return {"status": "streaming", "user_row_id": row}


def rpc(method, params):
    if method == "prompt.submit" and offline.find_session(params.get("session_id")) == SID:
        return start(params["text"])
    result = base_rpc(method, params)
    if method == "session.events.since":
        rid, last = params["session_id"], int(params.get("last_seen") or 0)
        with offline.lock:
            replays.append(f'replay rid={rid} last={last} -> {len(result["events"])} events')
    return result


def restore():
    with offline.changed:
        offline.MODE["mode"] = "up"
        offline.changed.notify_all()


def handler(gateway, control_only=False):
    class Handler(base_handler(gateway, control_only)):
        def do_GET(self):
            global duration
            url = urlsplit(self.path)
            if not url.path.startswith("/__plaid/"):
                return super().do_GET()
            action = url.path[len("/__plaid/"):]
            query = parse_qs(url.query)
            with offline.lock:
                if action in ("opts", "start"):
                    # Each suite configures a fresh scenario before it streams.
                    duration = 60 * float(query.get("minutes", ["0.1"])[0])
                    seed()
                    if action == "start":
                        start(frames[0]["_sent"]["params"]["text"], controlled=True)
                elif action == "stop":
                    # A deferred stop from the network test must never cancel a chat prompt.
                    if offline.INFLIGHT.get(SID, {}).get("controlled"):
                        del offline.INFLIGHT[SID]
                elif action == "blackhole":
                    seconds = float(query.get("s", ["3"])[0])
                    offline.MODE["mode"] = "blackhole"
                    offline.drop_sockets()
                    threading.Timer(seconds, restore).start()
                elif action == "stats":
                    return self.reply(200, {"replay_calls": len(replays)})
                elif action == "log":
                    count = int(query.get("n", ["100"])[0])
                    return self.reply(200, {"log": replays[-count:] if count > 0 else []})
                else:
                    return self.reply(404, {"detail": "unknown Plaid control"})
            self.reply(200, {"ok": True})

    return Handler


if __name__ == "__main__":
    # Restrict the offline fixture to this loopback port and its adjacent control port.
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--port", type=int, required=True, choices=[9716])
    parser.add_argument("--credentials", required=True)
    parser.parse_args()
    os.environ["HQN_ANY_PORT"] = "1"
    offline.handler, offline.rpc_inner, offline.seed = handler, rpc, seed
    offline.main()

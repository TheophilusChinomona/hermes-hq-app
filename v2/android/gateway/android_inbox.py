"""Optional companion for hermes-hq-push. No content or routing data goes to Google.

Mount under the existing authenticated dashboard router. A device must also present its
own proof to poll or revoke its subscription. Callers cannot list other subscriptions.
"""
import asyncio
import hashlib
import hmac
import json
import os
import queue
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing, contextmanager
from pathlib import Path

KINDS = ("turnDone", "approval", "input")
MAX_EVENTS = 64
LEASE = 30 * 86400
MAX_DEVICES = 64
_PROOF = re.compile("[0-9a-f]{64}")
_ID = re.compile("[0-9a-f]{32}")
_PROFILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
_PROJECT = re.compile(r"[a-z][a-z0-9-]{4,28}[a-z0-9]")


class Refused(Exception):
    """No details about a registration are returned."""


def identity(body):
    device, proof = body.get("device"), body.get("proof")
    if (type(device) is not str or type(proof) is not str
            or not _ID.fullmatch(device) or not _PROOF.fullmatch(proof)):
        raise Refused()
    return device, hashlib.sha256(proof.encode()).hexdigest()


def _text(value, length):
    return (type(value) is str and 0 < len(value) <= length and value == value.strip()
            and all(ch.isprintable() for ch in value))


class Inbox:
    def __init__(self, root, push, wake=None, now=time.time):
        self.path = Path(root) / "android-inbox.db"
        self.push, self.wake, self.now = push, wake or _queue_wake, now

    @contextmanager
    def _open(self):
        with closing(sqlite3.connect(self.path, timeout=1)) as db, db:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS registrations (
                device TEXT PRIMARY KEY, proof TEXT NOT NULL, seal TEXT NOT NULL,
                profiles TEXT NOT NULL, channel TEXT NOT NULL, expires INTEGER NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS events (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL REFERENCES registrations(device)
                ON DELETE CASCADE, topic TEXT NOT NULL, stamp TEXT NOT NULL, expires INTEGER NOT NULL,
                payload TEXT NOT NULL, UNIQUE(device,stamp))""")
            db.execute("CREATE INDEX IF NOT EXISTS android_items ON events(device,seq)")
            now = int(self.now())
            db.execute("DELETE FROM registrations WHERE expires<=?", (now,))
            db.execute("DELETE FROM events WHERE expires<=?", (now,))
            yield db, now

    @staticmethod
    def _match(db, device, proof):
        found = db.execute("SELECT proof,seal,profiles FROM registrations WHERE device=?", (device,)).fetchone()
        if found and not hmac.compare_digest(found[0], proof):
            raise Refused()
        return found

    def register(self, body):
        device, proof = identity(body)
        seal, profiles, channel = body.get("seal"), body.get("profiles"), body.get("channel", "")
        if (type(seal) is not str or len(seal) != 44 or type(profiles) is not list
                or not 0 < len(profiles) <= 256 or any(type(p) is not str or not _PROFILE.fullmatch(p) for p in profiles)
                or type(channel) is not str or (channel and not re.fullmatch(r"[a-zA-Z0-9_:.\-]{20,4096}", channel))):
            raise Refused()
        try:
            key = self.push.seal_key(seal)
        except (ValueError, UnicodeError):
            raise Refused() from None
        # Verify encryption is installed before advertising that a device was registered.
        self.push.seal_box({}, key)
        roster = json.dumps(sorted(set(profiles)))
        with self._open() as (db, now):
            previous = self._match(db, device, proof)
            if previous:
                if not hmac.compare_digest(previous[1], seal):
                    raise Refused()
                if previous[2] != roster:
                    db.execute("DELETE FROM events WHERE device=?", (device,))
            elif db.execute("SELECT COUNT(*) FROM registrations").fetchone()[0] >= MAX_DEVICES:
                raise Refused()
            db.execute("""INSERT INTO registrations VALUES(?,?,?,?,?,?)
                ON CONFLICT(device) DO UPDATE SET profiles=excluded.profiles,
                channel=excluded.channel, expires=excluded.expires""",
                       (device, proof, seal, roster, channel, now + LEASE))
            return {"ok": True, "kid": self.push.seal_kid(key), "expires": (now + LEASE) * 1000}

    def revoke(self, body):
        device, proof = identity(body)
        with self._open() as (db, _):
            self._match(db, device, proof)
            db.execute("DELETE FROM registrations WHERE device=?", (device,))
            return {"ok": True}

    def poll(self, body):
        device, proof = identity(body)
        after = body.get("after")
        if type(after) is not int or not 0 <= after < 2**63:
            raise Refused()
        with self._open() as (db, now):
            if not self._match(db, device, proof):
                return {"registered": False}
            db.execute("UPDATE registrations SET expires=? WHERE device=?", (now + LEASE, device))
            if "channel" in body:
                token = body["channel"]
                if type(token) is not str or not re.fullmatch(r"[a-zA-Z0-9_:.\-]{20,4096}", token):
                    raise Refused()
                if not db.execute("UPDATE registrations SET channel=? WHERE device=? AND channel!=''",
                                  (token, device)).rowcount:
                    raise Refused()
            rows = db.execute("SELECT seq,payload FROM events WHERE device=? AND seq>? ORDER BY seq LIMIT ?",
                              (device, after, MAX_EVENTS))
            return {"registered": True, "updated": "channel" in body, "events": [{"seq": seq, "seal": json.loads(payload)} for seq, payload in rows]}

    def _ready(self, device, proof, after):
        # Watchers can run in a different process from the dispatcher. Never hold
        # a database transaction or a dashboard worker across a wait.
        if not self.path.exists():
            return {"registered": False}
        now = int(self.now())
        with closing(sqlite3.connect(self.path, timeout=1)) as db:
            row = db.execute("""SELECT proof, EXISTS(
                SELECT 1 FROM events WHERE device=? AND seq>? AND expires>?)
                FROM registrations WHERE device=? AND expires>?""",
                             (device, after, now, device, now)).fetchone()
        if row is None:
            return {"registered": False}
        if not hmac.compare_digest(row[0], proof):
            raise Refused()
        return {"registered": True, "ready": bool(row[1])}

    async def watch(self, body, disconnected=None):
        """Bounded foreground wake hint. Only the usual authenticated poll returns events."""
        device, proof = identity(body)
        after = body.get("after")
        if type(after) is not int or not 0 <= after < 2**63:
            raise Refused()
        for tick in range(21):
            result = await asyncio.to_thread(self._ready, device, proof, after)
            if not result["registered"] or result["ready"] or tick == 20:
                return result
            if disconnected is not None and await disconnected():
                return result
            await asyncio.sleep(1)

    def deliver(self, note):
        if not self.path.exists() or note.to or note.outside:
            return 0
        kind = "turnDone" if note.kind == "read" and note.settled else note.kind
        profile = note.profile or "default"
        request = note.request if kind in ("input", "approval") else ""
        if (kind not in KINDS or not _PROFILE.fullmatch(profile) or not _text(note.session, 256)
                or (kind != "turnDone" and not _text(request, 256))):
            return 0
        # Settled messages supersede the original and also reach phones that already polled it.
        topic = json.dumps([profile, note.session, kind, request]).encode()
        event_id = secrets.token_hex(16) if kind == "turnDone" else request
        deliveries = []
        with self._open() as (db, now):
            expires = now + (3600 if kind == "turnDone" or note.settled else 600)
            for device, encoded, roster, channel in db.execute("SELECT device,seal,profiles,channel FROM registrations"):
                if note.skip == device or profile not in json.loads(roster):
                    continue
                key = self.push.seal_key(encoded)
                tag = hmac.digest(key, topic, "sha256").hex()
                stamp = tag + ("-closed" if note.settled else "-open")
                if kind != "turnDone" and db.execute(
                        "SELECT 1 FROM events WHERE device=? AND stamp=?", (device, tag + "-closed")).fetchone():
                    continue
                if note.settled or kind == "turnDone":
                    db.execute("DELETE FROM events WHERE device=? AND topic=?", (device, tag))
                box = self.push.seal_box({
                    "device": device, "kind": kind, "profile": profile, "sid": note.session,
                    "request": request, "settled": bool(note.settled), "event": event_id,
                    "created": now * 1000, "expires": expires * 1000,
                }, key)
                if not db.execute("INSERT OR IGNORE INTO events(device,topic,stamp,expires,payload) VALUES(?,?,?,?,?)",
                                  (device, tag, stamp, expires, json.dumps(box))).rowcount:
                    continue
                db.execute("""DELETE FROM events WHERE device=? AND seq NOT IN
                    (SELECT seq FROM events WHERE device=? ORDER BY seq DESC LIMIT ?)""", (device, device, MAX_EVENTS))
                deliveries.append((device, channel))
        for device, channel in deliveries:
            if channel:
                self.wake(channel, device, not note.settled)
        return len(deliveries)


def _firebase_project():
    project = os.environ.get("HQ_ANDROID_FCM_PROJECT", "")
    if _PROJECT.fullmatch(project):
        try:
            import firebase_admin.messaging  # noqa: F401
            return project
        except ImportError:
            pass
    return ""


_pending = queue.Queue(maxsize=128)
_worker = None
_lock = threading.Lock()


def _send_wake(channel, device, visible):
    project = _firebase_project()
    if not project:
        return
    import firebase_admin
    from firebase_admin import messaging
    from datetime import timedelta

    try:
        app = firebase_admin.get_app("hq-android")
    except ValueError:
        app = firebase_admin.initialize_app(options={"projectId": project, "httpTimeout": 8}, name="hq-android")
    # Even an already queued wake cannot reveal an event after the registration is revoked.
    config = messaging.AndroidConfig(priority="high" if visible else "normal",
                                     ttl=timedelta(minutes=5), collapse_key="hq-inbox-" + device)
    messaging.send(messaging.Message(token=channel, data={"hqInbox": device}, android=config), app=app)


def _drain():
    while True:
        args = _pending.get()
        try:
            _send_wake(*args)
        except Exception:
            pass  # Polling is independent and no provider exception (possibly containing a token) is logged.
        finally:
            _pending.task_done()


def _queue_wake(channel, device, visible):
    global _worker
    if not os.environ.get("HQ_ANDROID_FCM_PROJECT"):
        return
    with _lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_drain, daemon=True, name="hq-android-wake")
            _worker.start()
    try:
        _pending.put_nowait((channel, device, visible))
    except queue.Full:
        pass


def dispatch(push_module, root, note):
    try:
        return Inbox(root, push_module).deliver(note)
    except Exception as error:
        push_module.log.info("Android inbox unavailable (%s)", type(error).__name__)
        return 0


def mount(router, push):
    from fastapi import HTTPException, Request
    from fastapi.responses import JSONResponse

    @router.get("/android/status")
    def android_status():
        try:
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # noqa: F401
        except ImportError:
            return {"version": 0}
        return {"version": 1, "project": _firebase_project(), "watch": True}

    def call(operation, body):
        try:
            value = operation(Inbox(push.data_dir(), push), body)
            return JSONResponse(value, headers={"Cache-Control": "no-store"})
        except Refused:
            raise HTTPException(403, "Android notification request declined.") from None
        except Exception:
            raise HTTPException(503, "Android notifications unavailable.") from None

    @router.post("/android/register")
    def android_register(body: dict):
        return call(Inbox.register, body)

    @router.post("/android/poll")
    def android_poll(body: dict):
        return call(Inbox.poll, body)

    @router.post("/android/revoke")
    def android_revoke(body: dict):
        return call(Inbox.revoke, body)

    @router.post("/android/watch")
    async def android_watch(body: dict, request: Request):
        try:
            result = await Inbox(push.data_dir(), push).watch(body, request.is_disconnected)
            return JSONResponse(result, headers={"Cache-Control": "no-store"})
        except Refused:
            raise HTTPException(403, "Android notification request declined.") from None
        except Exception:
            raise HTTPException(503, "Android notifications unavailable.") from None

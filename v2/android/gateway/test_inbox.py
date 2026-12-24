"""Exercise both patch orders and the authenticated route functions in a disposable fixture."""
import asyncio
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import ModuleType
import unittest
from unittest.mock import patch

from fastapi import APIRouter, HTTPException

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1] / "native/hermes-hq-mac-push.patch"
ANDROID = HERE / "android-inbox.patch"
SOURCE = Path(sys.argv[1]).resolve() if __name__ == "__main__" else None
FILES = ("push.py", "alert_copy.py", "live_steps.py", "dashboard/plugin_api.py")


def load(root, *patches):
    addon = root / "hermes-hq-push"
    (addon / "dashboard").mkdir(parents=True)
    for name in FILES:
        shutil.copyfile(SOURCE / name, addon / name)
    manifest = hashlib.sha256((addon / "push.py").read_bytes()).hexdigest()
    assert manifest == "c494821578c5616b67d8a1af548a2714372f3ac47f51537068022b273b63efce"
    shutil.copyfile(HERE / "android_inbox.py", addon / "android_inbox.py")
    for change in patches:
        subprocess.run(["git", "apply", str(change)], cwd=root, check=True)
    assert "push.android_inbox.mount(router, push)" in (addon / FILES[-1]).read_text()
    spec = importlib.util.spec_from_file_location("fixture_android_push", addon / "push.py")
    push = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = push
    spec.loader.exec_module(push)
    return push


def identity(index, profiles=None):
    return {"device": str(index) * 32, "proof": str(index) * 64,
            "seal": base64.b64encode(bytes(range(index, index + 32))).decode(),
            "profiles": profiles or ["ivy", "default"], "after": 0}


def request(row, after=0):
    return {"device": row["device"], "proof": row["proof"], "after": after}


class GatewayChecks(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, dict(HOME=tmp.name, HERMES_HOME=tmp.name, HERMES_HQ_PUSH_DATA_DIR=tmp.name),
                         clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.push = load(self.root, ANDROID)
        self.push.data_dir = lambda: self.root
        self.store = self.push.Store(self.root / "devices.db")
        self.dispatcher = self.push.Dispatcher(self.store, sender_factory=lambda: None)
        self.inbox = self.push.android_inbox
        self.router = APIRouter()
        self.inbox.mount(self.router, self.push)
        self.api = {r.path.rsplit("/", 1)[1]: r.endpoint for r in self.router.routes}
        self.a, self.b = identity(1), identity(2, ["ivy"])
        self.note = self.push.Push("approval", session="studio-room", request="approval-one", profile="ivy",
                                  token="sensitive", text="do not serialize", session_key="private", about="private")

    def call(self, name, body):
        response = self.api[name](body)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return json.loads(response.body)

    def test_two_devices_only_one_after_revocation(self):
        self.assertEqual(self.api["status"](), {"project": "", "version": 1, "watch": True})
        for row in [self.a, self.b]:
            self.assertTrue(self.call("register", row)["ok"])
        self.assertEqual(self.dispatcher.deliver(self.note), 2)
        self.assertEqual(self.store.devices(), [])
        consumed = []
        for row in [self.a, self.b]:
            packet, = self.call("poll", request(row))["events"]
            consumed.append(packet)
            for hidden in ["ivy", "approval", "studio-room", "private", "sensitive"]:
                self.assertNotIn(hidden, json.dumps(packet))
            plain = self.push.unseal(packet, self.push.seal_key(row["seal"]))
            self.assertEqual(plain["request"], "approval-one")
            self.assertEqual(plain["device"], row["device"])
            self.assertTrue({"token", "text", "session_key", "about"}.isdisjoint(plain))
            self.assertEqual(self.call("poll", request(row, packet["seq"]))["events"], [])
        self.assertNotEqual(consumed[0]["seal"]["box"], consumed[1]["seal"]["box"])
        self.assertTrue(self.call("revoke", request(self.a))["ok"])
        self.assertTrue(self.call("revoke", request(self.a))["ok"])
        self.note.request = "second"
        self.assertEqual(self.dispatcher.deliver(self.note), 1)
        self.assertEqual(self.call("poll", request(self.a)), {"registered": False})
        self.assertEqual(len(self.call("poll", request(self.b))["events"]), 2)

    def test_replays_and_settlement(self):
        self.call("register", self.a)
        self.assertEqual(self.dispatcher.deliver(self.note), 1)
        self.assertEqual(self.dispatcher.deliver(self.note), 0)
        self.assertEqual(self.dispatcher.deliver(self.note, attempt=1), 0)
        self.note.settled = True
        self.assertEqual(self.dispatcher.deliver(self.note), 1)
        self.note.settled = False
        self.assertEqual(self.dispatcher.deliver(self.note), 0)
        packet, = self.call("poll", request(self.a))["events"]
        self.assertTrue(self.push.unseal(packet, self.push.seal_key(self.a["seal"]))["settled"])

    def test_watch_proves_owner_and_only_signals_matching_unread_events(self):
        async def scenario():
            source = self.inbox.Inbox(self.root, self.push)
            source.register(self.a)
            source.register(dict(self.b, profiles=["default"]))
            with self.assertRaises(self.inbox.Refused):
                await source.watch(dict(request(self.a), proof=self.b["proof"]))
            for bad in [None, True, -1, 2**63, "0"]:
                with self.assertRaises(self.inbox.Refused):
                    await source.watch(request(self.a, bad))
            async def closed():
                return True
            self.assertEqual(source.deliver(self.note), 1)
            self.assertEqual(await source.watch(request(self.a)), {"registered": True, "ready": True})
            self.assertEqual(await source.watch(request(self.b), closed), {"registered": True, "ready": False})
            packet, = source.poll(request(self.a))["events"]
            self.assertEqual(await source.watch(request(self.a, packet["seq"]), closed),
                             {"registered": True, "ready": False})
            source.revoke(self.a)
            self.assertEqual(await source.watch(request(self.a)), {"registered": False})
        asyncio.run(scenario())

    def test_watch_rechecks_across_process_connections_and_on_revocation(self):
        async def scenario():
            reader = self.inbox.Inbox(self.root, self.push)
            writer = self.inbox.Inbox(self.root, self.push)
            writer.register(self.a)
            async def post():
                self.assertEqual(writer.deliver(self.note), 1)
                return False
            self.assertEqual(await reader.watch(request(self.a), post), {"registered": True, "ready": True})
            cursor = reader.poll(request(self.a))["events"][0]["seq"]
            async def revoke():
                writer.revoke(self.a)
                return False
            self.assertEqual(await reader.watch(request(self.a, cursor), revoke), {"registered": False})
        asyncio.run(scenario())

    def test_declined_bodies_no_information_disclosure(self):
        self.call("register", self.a)
        for method in ["poll", "register", "revoke"]:
            with self.assertRaises(HTTPException) as failure:
                self.call(method, dict(self.a, proof=self.b["proof"]))
            self.assertEqual(failure.exception.status_code, 403)
        for altered in [dict(profiles=["*"]), dict(seal=self.b["seal"]), dict(seal="!"),
                        dict(channel="invalid\nvalue"), dict(device=10), dict(profiles=[""]), dict(profiles=[None])]:
            with self.assertRaises(HTTPException):
                self.call("register", dict(self.a, **altered))
        self.assertTrue(self.call("poll", request(self.a))["registered"])

    def test_roster_quiet_screen_and_read(self):
        self.call("register", self.b)
        note = self.push.Push("turnDone", session="chat", profile="juniper")
        self.assertFalse(self.dispatcher.deliver(note))
        note.profile = "ivy"
        with patch.object(self.dispatcher, "being_read", return_value=True):
            self.assertFalse(self.dispatcher.deliver(note))
        for flag in [dict(to="one"), dict(skip=self.b["device"]), dict(outside="other")]:
            self.assertFalse(self.dispatcher.deliver(self.push.Push("turnDone", profile="ivy", session="chat", **flag)))
        self.assertEqual(self.dispatcher.deliver(note), 1)
        self.assertEqual(self.dispatcher.deliver(self.push.Push("read", profile="ivy", session="chat", settled=True)), 1)
        packet, = self.call("poll", request(self.b))["events"]
        self.assertTrue(self.push.unseal(packet, self.push.seal_key(self.b["seal"]))["settled"])
        self.call("register", dict(self.b, profiles=["default"]))
        self.assertEqual(self.call("poll", request(self.b))["events"], [])

    def test_bounded_inbox_expiry_and_opaque_wake(self):
        now = [1800000000]
        sent = []
        source = self.inbox.Inbox(self.root, self.push, lambda *args: sent.append(args), lambda: now[0])
        row = dict(self.a, channel="fake-channel-for-test-only")
        source.register(row)
        for i in range(70):
            self.note.request = "choice-" + str(i)
            self.assertEqual(source.deliver(self.note), 1)
        self.assertEqual(len(source.poll(request(row))["events"]), 64)
        self.assertEqual(set(sent), {(row["channel"], row["device"], True)})
        now[0] += 601
        self.assertEqual(source.poll(request(row))["events"], [])
        now[0] += self.inbox.LEASE
        self.assertEqual(source.poll(request(row)), {"registered": False})

    def test_firebase_envelope_has_only_an_opaque_registration(self):
        # Exercise the provider adapter without application credentials or a network.
        admin = ModuleType("firebase_admin")
        messaging = admin.messaging = ModuleType("firebase_admin.messaging")
        client = object()
        sends = []
        admin.get_app = lambda name: client if name == "hq-android" else None
        messaging.AndroidConfig = messaging.Message = lambda **fields: fields
        messaging.send = lambda message, app: sends.append((message, app))
        with patch.dict(sys.modules, {"firebase_admin": admin, "firebase_admin.messaging": messaging}), \
                patch.dict(os.environ, {"HQ_ANDROID_FCM_PROJECT": "fictional-hq-studio"}):
            for visible in (False, True):
                self.inbox._send_wake("fixture-route", self.a["device"], visible)
        self.assertEqual(len(sends), 2)
        for (message, app), priority in zip(sends, ("normal", "high")):
            self.assertIs(app, client)
            self.assertEqual(set(message), {"data", "token", "android"})
            self.assertEqual(message["token"], "fixture-route")
            self.assertEqual(message["data"], {"hqInbox": self.a["device"]})
            self.assertEqual(message["android"]["priority"], priority)
            self.assertEqual(message["android"]["ttl"].total_seconds(), 300)
            self.assertEqual(message["android"]["collapse_key"], "hq-inbox-" + self.a["device"])

    def test_macos_compatibility_and_no_extra_apns(self):
        for i, order in enumerate([(MAC, ANDROID), (ANDROID, MAC)]):
            root = self.root / str(i)
            p = load(root, *order)
            store = p.Store(root / "devices.db")
            store.upsert(p.registration("legacy-device", "f"*64, "sandbox", p.TOPIC))
            self.assertEqual(p.Dispatcher(store, sender_factory=lambda: None).deliver(self.note), 0)
            p.android_inbox.Inbox(root, p).register(self.a)
            self.assertEqual(p.Dispatcher(store, sender_factory=lambda: None).deliver(self.note), 1)
            self.note.request += "-2"
            dispatcher = p.Dispatcher(store, sender_factory=lambda: p.DirectAPNs("sample", "sample", "sample"))
            with patch.object(dispatcher, "_send", return_value=1) as apple:
                self.assertEqual(dispatcher.deliver(self.note), 2)
                self.assertEqual(apple.call_count, 1)

    def test_stable_interop_vector(self):
        value = dict(device=self.a["device"], profile="ivy", sid="sample", kind="input", request="question",
                     event="question", settled=False, created=1800000000000, expires=1800000600000)
        box = self.push.seal_box(value, self.push.seal_key(self.a["seal"]), bytes(range(12)))
        fixture = HERE.parent / "app/src/test/resources/inbox-vector.json"
        if fixture.exists():
            self.assertEqual(json.loads(fixture.read_text()), box)
        else:
            print("Fixture", json.dumps(box))


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])

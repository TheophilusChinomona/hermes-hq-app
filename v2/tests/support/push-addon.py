"""Optional real add-on contract fixture; never talks to Apple or a live gateway.

Set HQ_PUSH_FIXTURE_SOURCE to a hermes-hq-push source directory, then run
Playwright's chat-viewing spec. All device state stays in the test's temp folder.
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["HQ_PUSH_FIXTURE_SOURCE"])
import push  # noqa: E402

root = Path(sys.argv[1])
request = json.loads(sys.argv[2])
sent = []


class FakeAPNs:
    def send(self, device, item):
        sent.append({"device": device.device_id, "payload": item.payload()})


class NoLineage:
    def info(self, profile, session):
        return ("", frozenset())


store = push.Store(root / "devices.db")
dispatcher = push.Dispatcher(store, sender_factory=FakeAPNs)
dispatcher.lineage = NoLineage()
if request["method"] == "seed":
    store.upsert(push.Device("fixture-phone", "a" * 64, "production", push.TOPIC, "*", {}, True, ""))
    dispatcher.deliver(push.Push("turnDone", session="jasper-main", profile="jasper", text="A fictional reply."))
    dispatcher.deliver(push.Push("turnDone", session="other-chat", profile="scout", text="Another fictional reply."))
    result = {"ok": True}
elif request["method"] == "PUT":
    body = request["body"]
    result = push.set_viewing(root, request["device"], body["session"], body["profile"], body["ttl"], submit=dispatcher.deliver)
elif request["method"] == "DELETE":
    result = push.clear_viewing(root, request["device"])
else:
    raise ValueError("Unsupported fixture operation")
print(json.dumps({"result": result, "sent": sent}))

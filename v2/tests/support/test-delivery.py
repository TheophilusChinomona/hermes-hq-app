"""Exercise installed dispatch paths. All network and CLI destinations are stand-ins."""
import asyncio
import contextlib
import json
import os
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
from unittest.mock import Mock, AsyncMock, patch

root, script, temp = sys.argv[1:]
sys.path.insert(0, root)
import hermes_bootstrap  # noqa: F401

home = Path(temp).resolve()
os.environ.update(HERMES_HOME=str(home), HOME=str(home))
(home / "config.yaml").write_text("platforms:\n  webhook:\n    enabled: true\n")
from hermes_cli import webhook
from gateway.outbound import send
from gateway.platforms.webhook import WebhookAdapter

hq = runpy.run_path(script)
send_test = hq["test_delivery"]
base = dict(profile="fixture", platform="telegram", recipient="-12345", revision=hq["environment_version"]())
catalog = {"items": [dict(id="telegram", configured=True, enabled=True, shared=False, managed=False)],
           "revision": base["revision"]}

def fails(fn, request):
    try:
        fn(request)
    except hq["Refusal"] as exc:
        assert "private" not in str(exc)
        return
    raise AssertionError("invalid request accepted")

with patch.dict(send_test.__globals__, channels=lambda request: catalog), \
        patch.object(send, "send_message_tool", return_value=json.dumps({"success":True})) as deliver, \
        patch.object(send, "prepare_send_message_platforms"):
    preview = send_test(base)
    deliver.assert_not_called()
    assert send_test(dict(base, ticket="reviewed"))["message"].startswith("Channel accepted")
    deliver.assert_called_once_with(dict(action="send", target="telegram:-12345", message=preview["message"]))
    fails(send_test, dict(base, revision="stale", ticket="reviewed"))
    fails(send_test, dict(base, recipient="", ticket="reviewed"))
    with patch.object(send, "_resolve_tool_target", return_value=("telegram","234",None,None)):
        fails(send_test,dict(base, ticket="reviewed"))
    assert deliver.call_count == 1
    deliver.return_value = json.dumps(dict(success=True, skipped=True, error="private"))
    fails(send_test,dict(base, ticket="reviewed"))

hooks = hq["webhooks"]
def create(name, target, dest):
    request = dict(action="create", name=name, confirm=name, direct=True, skills=[], deliver=target,
                   destination=dest, signature="generic", description="Fixture", events=["success"],
                   prompt="Build {status}", secret="private", revision=hooks({})["revision"])
    return {"edit":request}

for target, dest in [("email","a\nb@fixture.invalid"), ("github_comment","a/b#-8"), ("log",""),
                     ("telegram","{recipient}"), ("unknown","100")]:
    fails(hooks, create("bad",target,dest))
for name, target, dest in [("email","email","inbox@fixture.invalid"),("review","github_comment","demo/studio#42"),
                          ("chat","slack","C1234")]:
    reply = hooks(create(name,target,dest))
    assert "private" not in json.dumps(reply)
    row = next(i for i in reply["items"] if i["name"]==name)
    assert not row["enabled"] and row["direct"] and row["destination"] == dest
    hooks({"edit":dict(action="enable", name=name, confirm=name, revision=reply["revision"])})
routes = webhook._load_subscriptions()
assert all(row["enabled"] for row in routes.values())
adapter = object.__new__(WebhookAdapter)
receiver = AsyncMock()
receiver.send.return_value = SimpleNamespace(success=True)
adapter.gateway_runner = Mock()
adapter.gateway_runner._authorization_adapter.return_value = receiver
adapter._profile_scope = lambda _: contextlib.nullcontext()
adapter._mirror_delivery = Mock()
adapter._github_env = lambda profile: {}
for name, dest in [("chat","C1234"),("email","inbox@fixture.invalid")]:
    assert asyncio.run(adapter._direct_deliver("Build complete", routes[name])).success
    receiver.send.assert_awaited_with(dest, "Build complete", metadata=None)
with patch("subprocess.run", return_value=SimpleNamespace(returncode=0)) as proc:
    assert asyncio.run(adapter._direct_deliver("Build complete", routes["review"])).success
    assert proc.call_args.args[0]==["gh","pr","comment","42","--repo","demo/studio","--body","Build complete"]
print("deliveries verified")

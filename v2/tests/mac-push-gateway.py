"""Exercise the companion add-on in a clean copy. Never register with Apple or start a gateway."""
import ast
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
from unittest.mock import patch

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field


def load(root, source):
    addon = root / 'hermes-hq-push'
    addon.mkdir()
    (addon / 'dashboard').mkdir()
    for name in ('push.py', 'alert_copy.py', 'live_steps.py', 'dashboard/plugin_api.py'):
        shutil.copyfile(source / name, addon / name)
    manifest = hashlib.sha256((addon / 'push.py').read_bytes()).hexdigest()
    assert manifest == 'c494821578c5616b67d8a1af548a2714372f3ac47f51537068022b273b63efce'
    diff = Path(__file__).resolve().parents[1] / 'native/hermes-hq-mac-push.patch'
    subprocess.run(['git', 'apply', str(diff)], cwd=root, check=True)
    spec = importlib.util.spec_from_file_location('fixture_push', addon / 'push.py')
    push = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = push
    spec.loader.exec_module(push)
    # Only the three device routes. Other routes load the user's Hermes environment at import.
    path = addon / 'dashboard/plugin_api.py'
    module = ast.parse(path.read_text())
    module.body = [item for item in module.body if getattr(item, 'name', '') in
                   ('DeviceIn', 'register_device', 'remove_device')]
    ns = dict(push=push, BaseModel=BaseModel, Field=Field, router=APIRouter(), HTTPException=HTTPException)
    exec(compile(module, str(path), 'exec'), ns)
    return push, ns


def check(directory, source):
    root = Path(directory)
    os.environ.update(HOME=directory, HERMES_HOME=directory, HERMES_HQ_PUSH_DATA_DIR=directory)
    push, api = load(root, source)
    sender = push.DirectAPNs('fixture', 'fixture', 'fixture')
    push.sender_from_env = lambda: sender
    topic = 'com.hqbot.preview2.mac'
    public = push.Relay(push.DEFAULT_RELAY_URL)
    assert not push.mac_topics(sender)
    os.environ['HERMES_HQ_MAC_PUSH_TOPICS'] = topic + ',other.app'
    assert not push.mac_topics(public)
    assert not push.mac_topics(None)
    assert push.mac_topics(push.Relay('https://relay.example.invalid')) == [topic]
    assert push.status_body(root, sender)['macPushTopics'] == [topic]
    key = bytes(range(32))
    token = 'b' * 64
    device = 'fictional-mac'
    row = dict(token=token, topic=topic, environment='production', account='a' * 64, previews=False,
               projectNotify=[dict(profile='jasper', session='quiet-chat')],
               kinds=dict(turnDone=True, approval=True, input=False, outside=True, task=True),
               seal=base64.b64encode(key).decode(), macProfiles={'jasper': 0, 'atlas': 2**53 - 1})
    for change in [dict(topic='other.app'), dict(topic='com.hqbot.desktop'), dict(environment='sandbox'),
                   dict(seal=''), dict(account=''), dict(previews=True), dict(macProfiles={'bad/name': 1}),
                   dict(macProfiles=None), dict(macProfiles={'jasper': -1})]:
        try:
            api['register_device'](device, api['DeviceIn'](**{**row, **change}))
        except HTTPException as exc:
            assert exc.status_code == 400
        else:
            raise AssertionError('Invalid device registration was accepted')
    store = push.Store(root / 'devices.db')
    assert not store.devices()
    assert api['register_device'](device, api['DeviceIn'](**row)) == {'ok': True}
    packets = []

    def capture(environment, target, headers, payload):
        assert environment == 'production' and target == token
        assert 'apns-topic: ' + topic in headers
        assert 'apns-push-type: alert' in headers
        assert 'chat-1' not in str(headers)
        packets.append(payload)
        return '200', '', ''

    sender._post = capture
    dispatcher = push.Dispatcher(store, sender_factory=lambda: sender)
    assert not dispatcher.deliver(push.Push('turnDone', profile='jasper', session='quiet-chat'))
    assert push.mac_delivery(store.devices()[0], push.Push('approval', profile='jasper', session='quiet-chat'), sender)
    assert dispatcher.deliver(push.Push('turnDone', profile='jasper', session='chat-1', text='fictional words')) == 1
    assert dispatcher.deliver(push.Push('approval', profile='jasper', session='chat-1', request='fictional')) == 1
    for kind, profile in [('turnDone', 'atlas'), ('turnDone', 'new'), ('task', 'jasper'), ('input', 'jasper')]:
        assert not dispatcher.deliver(push.Push(kind, profile=profile, session='chat-1'))
    assert not dispatcher.deliver(push.Push('approval', profile='jasper', outside='telegram'))
    assert len(packets) == 2
    assert set(packets[0]) == {'aps', 'seal'} and 'category' not in packets[1]['aps']
    for word in ('jasper', 'fictional', 'chat-1', row['account'], row['seal'], token):
        assert word not in json.dumps(packets)
    assert push.unseal(packets[0], key)['dispatch'] == {
        'profile': 'jasper', 'kind': 'turnDone', 'session': 'chat-1', 'account': row['account']}
    os.environ.pop('HERMES_HQ_MAC_PUSH_TOPICS')
    assert not dispatcher.deliver(push.Push('approval', profile='jasper'))
    assert api['remove_device'](device) == {'ok': True, 'removed': True}
    assert not store.devices()
    old = push.registration('legacy-device', 'f'*64, 'sandbox', push.TOPIC)
    assert push.mac_delivery(old, push.Push('task'), public)
    return packets[0]


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, patch.dict(os.environ, {}, clear=True):
        print(json.dumps(check(tmp, Path(sys.argv[1]).resolve())))

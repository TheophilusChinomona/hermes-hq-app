"""Exercise the Mac push signing policy without a key, profile, Keychain or network."""
from datetime import datetime, timezone, timedelta
import hashlib
import importlib
from pathlib import Path
import plistlib
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
preview = importlib.import_module('mac-preview')
now = datetime.now(timezone.utc).replace(tzinfo=None)
identity = hashlib.sha1(b'fixture').hexdigest()
app_id = 'EXAMPLE123.' + preview.APP_ID
grants = {'com.apple.application-identifier': app_id,
          'com.apple.developer.team-identifier': 'EXAMPLE123', preview.APS: 'production'}
profile = dict(TeamIdentifier=['EXAMPLE123'], ApplicationIdentifierPrefix=['EXAMPLE123'],
               DeveloperCertificates=[b'fixture'], Platform=['OSX'], ProvisionsAllDevices=True,
               ExpirationDate=now + timedelta(days=1), CreationDate=now - timedelta(days=1),
               Entitlements={**grants, 'keychain-access-groups': ['EXAMPLE123.*']})
assert preview.push_permissions(profile, identity) == grants
for change in [dict(Platform=['iOS']), dict(ProvisionsAllDevices=False),
               dict(DeveloperCertificates=[b'other']), dict(ProvisionedDevices=['device']),
               dict(CreationDate=now + timedelta(minutes=1)), dict(ExpirationDate=now),
               *[dict(Entitlements={**grants, **entry}) for entry in [
                   {preview.APS: 'development'}, {preview.APS: None}, {'get-task-allow': True},
                   {'com.apple.security.get-task-allow': True}, {'com.apple.developer.team-identifier': 'OTHER'},
                   *[{'com.apple.application-identifier': value} for value in [
                       app_id + '.workspace', 'EXAMPLE123.*', 'EXAMPLE123.com.charlesmcdowell.dispatch']]]]]:
    try:
        preview.push_permissions({**profile, **change}, identity)
    except ValueError:
        continue
    raise AssertionError('Unsuitable push grant accepted')


class Signed(Exception):
    pass


with TemporaryDirectory() as tmp:
    stage = Path(tmp)
    source = stage / 'fixture.provisionprofile'
    source.write_bytes(plistlib.dumps(profile))
    existing = {'com.apple.security.cs.allow-jit': True}
    for opt_in in (False, True):
        app = stage / ('Enabled.app' if opt_in else 'Local.app')
        (app / 'Contents').mkdir(parents=True)
        env = {'HQ_MAC_PUSH_PROFILE': str(source)} if opt_in else {}
        with patch.dict(preview.os.environ, env, clear=True), \
                patch.object(preview, 'run', side_effect=Signed) as run, \
                patch.object(preview, 'entitlements', return_value=existing.copy()), \
                patch.object(preview.subprocess, 'check_output', return_value=source.read_bytes()):
            try:
                preview.package(stage, app, identity)
            except Signed:
                pass
            args = run.call_args.args
            assert args[0] == 'codesign' and args[-1] == app
            embedded = app / 'Contents/embedded.provisionprofile'
            if opt_in:
                assert embedded.read_bytes() == source.read_bytes()
                plist = args[args.index('--entitlements') + 1]
                assert plistlib.loads(plist.read_bytes()) == {**existing, **grants}
            else:
                assert '--preserve-metadata=entitlements' in args and not embedded.exists()
print('Mac push signing policy and both packaging modes passed.')

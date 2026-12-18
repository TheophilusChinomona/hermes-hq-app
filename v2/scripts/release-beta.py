"""Notarize the signed HQ 2 beta or publish the verified ZIP to the beta channel."""
import argparse
import hashlib
from importlib import import_module
import json
import os
from pathlib import Path
import shlex
import subprocess
import tempfile

os.environ['HQ_RELEASE_CHANNEL'] = 'beta'
mac = import_module('mac-preview')
out = mac.OUT
bundle = out / (mac.NAME + '.app')
archive = out / f'HQ-2-Preview-{mac.VERSION}-arm64.zip'
origin = 'https://gethqapp.com/beta'
bucket = 'hermes-hq-downloads/beta/'
wrangler = ['npx', '--yes', 'wrangler@4.173.1', 'r2', 'object']
run = mac.run


def credentials():
    profile = os.getenv('HQ_NOTARY_PROFILE')
    if profile:
        return ['--keychain-profile', profile]
    # Support this signing machine's existing App Store Connect setup without
    # sourcing shell code or copying secrets into the build.
    fields = ['ASC_KEY_PATH', 'ASC_KEY_ID', 'ASC_ISSUER_ID']
    config = {}
    file = Path.home() / '.appstoreconnect/dispatch.env'
    if file.exists():
        for line in file.read_text().splitlines():
            name, _, value = line.strip().removeprefix('export ').partition('=')
            if name.strip() in fields:
                config[name.strip()] = shlex.split(value, comments=True)[0]
    config.update(os.environ)
    if any(not config.get(key) for key in fields):
        raise SystemExit('Set HQ_NOTARY_PROFILE to a notarytool Keychain profile.')
    return ['--key', str(Path(config[fields[0]]).expanduser()), '--key-id', config[fields[1]],
            '--issuer', config[fields[2]]]


def verify_zip(path):
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        run('ditto', '-x', '-k', path, tmp)
        app = Path(tmp) / bundle.name
        mac.verify(app)
        run('xcrun', 'stapler', 'validate', app)
        run('spctl', '--assess', '--type', 'execute', '-vv', app)
        run('spctl', '--assess', '--type', 'execute', '-vv',
            app / 'Contents/Helpers' / (mac.HELPER + '.app'))
        for item in app.rglob('*'):
            if (item.is_symlink() and not item.resolve().is_relative_to(app.resolve())
                    or item.suffix in {'.p8', '.pem', '.p12', '.env', '.keychain-db', '.sqlite', '.log'}
                    or item.name in {'.git', '.hermes', 'dispatch.env'}):
                raise SystemExit('Unexpected file in release: ' + item.name)


def notarize():
    mac.verify(bundle)
    # Submit the exact app to be stapled, independent of any earlier archive.
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        candidate = Path(tmp) / archive.name
        run('ditto', '-c', '-k', '--keepParent', bundle, candidate)
        result = subprocess.run(['xcrun', 'notarytool', 'submit', candidate, '--wait',
                                 '--output-format', 'json', *credentials()], capture_output=True, text=True)
        if result.returncode:
            raise SystemExit('Notary submission failed: ' + result.stderr[-500:])
        receipt = json.loads(result.stdout)
        (out / f'notary-{mac.VERSION}.json').write_text(json.dumps(receipt))
        if receipt.get('status') != 'Accepted':
            raise SystemExit('Notarization failed. Inspect the notary receipt.')
        print('Notarization accepted.', flush=True)
        run('xcrun', 'stapler', 'staple', bundle)
        candidate.unlink()
        run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', bundle, candidate)
        verify_zip(candidate)
        candidate.replace(archive)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read_release(path, initial):
    fetch = subprocess.run([*wrangler, 'get', bucket + 'latest.json', '--file', path, '--remote'],
                           capture_output=True, text=True)
    if fetch.returncode == 0:
        if initial:
            raise SystemExit('There is already a published beta. Omit --initial.')
        return json.loads(path.read_text())
    if initial and 'The specified key does not exist' in fetch.stdout + fetch.stderr:
        return None
    raise SystemExit('Could not read the live beta release. Verify the Cloudflare account and bucket.')


def publish(initial=False):
    verify_zip(archive)
    release = dict(version=mac.VERSION, sha256=digest(archive), size=archive.stat().st_size)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        latest = Path(tmp) / 'latest.json'
        current = read_release(latest, initial)
        previous = current['version'] if current else '2.0.0'
        if tuple(map(int, previous.split('.'))) >= tuple(map(int, mac.VERSION.split('.'))):
            raise SystemExit('Increment scripts/beta.json before publishing another build.')
        url = origin + '/' + archive.name
        status = subprocess.check_output(['curl', '-sS', '-I', '-o', '/dev/null', '-w', '%{http_code}', url])
        if status == b'404':
            run(*wrangler, 'put', bucket + archive.name, '--file', archive,
                '--content-type', 'application/zip', '--remote')
        elif status != b'200':
            raise SystemExit('Unexpected archive status. Check the beta Worker.')
        # Also makes retry after an interrupted publication safe. Never reuse a
        # released version for a different binary.
        downloaded = Path(tmp) / archive.name
        run('curl', '--fail', '--silent', '--show-error', '--retry', '2', url, '-o', downloaded)
        if digest(downloaded) != release['sha256']:
            raise SystemExit('Remote ZIP mismatch. The beta channel has not been changed.')
        if current != read_release(Path(tmp) / 'recheck.json', initial):
            raise SystemExit('The live beta changed. Review it before publishing.')
        latest.write_text(json.dumps(release))
        run(*wrangler, 'put', bucket + latest.name, '--file', latest, '--content-type', 'application/json', '--remote')
        feed = origin + '/mac/arm64/'
        offered = json.loads(subprocess.check_output(['curl', '-fsS', feed + previous]))
        if offered != dict(name=mac.VERSION, url=url, sha256=release['sha256'], size=release['size']):
            raise SystemExit('Check the live feed. Expected the new beta.')
        if subprocess.check_output(['curl', '-fsS', '-o', '/dev/null', '-w', '%{http_code}', feed + mac.VERSION]) != b'204':
            raise SystemExit('The current beta must receive HTTP 204.')
        print('Published and verified', release)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['notarize', 'publish', 'verify'])
    parser.add_argument('--initial', action='store_true', help='Only for the first release in an empty channel')
    args = parser.parse_args()
    action = args.action
    if action == 'notarize':
        notarize()
    elif action == 'publish':
        publish(args.initial)
    else:
        verify_zip(archive)

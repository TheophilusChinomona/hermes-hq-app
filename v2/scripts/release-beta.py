"""Build and notarize Mac betas, then promote one verified desktop release."""
import argparse
from datetime import datetime, timezone
import hashlib
import hmac
import http.client
from importlib import import_module
import json
import os
from pathlib import Path
import re
import shlex
import ssl
import subprocess
import sys
import tempfile
from urllib.parse import quote, urlsplit

from desktop_source import source_digest

os.environ['HQ_RELEASE_CHANNEL'] = 'beta'
mac = import_module('mac-preview')
out = mac.OUT
bundle = out / (mac.NAME + '.app')
archive = out / mac.ARCHIVE_NAME
manifest_name = 'desktop.json'
origin = 'https://gethqapp.com/beta'
BUCKET_NAME = 'hermes-hq-downloads'
BUCKET_PREFIX = 'beta/'
EMPTY_SHA256 = hashlib.sha256(b'').hexdigest()
ACCOUNT_ID_RE = re.compile(r'^[0-9a-f]{32}$', re.I)
run = mac.run


def _hmac_sha256(key, msg):
    return hmac.new(key, msg.encode('utf-8'), hashlib.sha256).digest()


def sigv4_headers(method, endpoint, bucket_name, object_key, payload_sha256, *,
                  access_key_id, secret_access_key, content_type=None,
                  region='auto', service='s3', now=None):
    """Build AWS Signature Version 4 headers for Cloudflare R2 S3-compatible HTTPS requests."""
    parsed = urlsplit(endpoint)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError('R2 endpoint must be an HTTPS URL without embedded credentials.')
    if now is None:
        now = datetime.now(timezone.utc)
    amz_date = now.strftime('%Y%m%dT%H%M%SZ')
    date_stamp = now.strftime('%Y%m%d')
    canonical_uri = '/' + quote(f'{bucket_name}/{object_key.lstrip("/")}', safe='/~-_.')
    headers_to_sign = {
        'host': parsed.netloc.lower(),
        'x-amz-content-sha256': payload_sha256,
        'x-amz-date': amz_date,
    }
    if content_type:
        headers_to_sign['content-type'] = content_type
    sorted_items = sorted(headers_to_sign.items())
    canonical_headers = ''.join(f'{k}:{v.strip()}\n' for k, v in sorted_items)
    signed_headers = ';'.join(k for k, _ in sorted_items)
    canonical_request = '\n'.join([
        method.upper(),
        canonical_uri,
        '',
        canonical_headers,
        signed_headers,
        payload_sha256,
    ])
    credential_scope = f'{date_stamp}/{region}/{service}/aws4_request'
    string_to_sign = '\n'.join([
        'AWS4-HMAC-SHA256',
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode('utf-8')).hexdigest(),
    ])
    k_date = _hmac_sha256(b'AWS4' + secret_access_key.encode('utf-8'), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    k_signing = _hmac_sha256(k_service, 'aws4_request')
    signature = hmac.new(k_signing, string_to_sign.encode('utf-8'), hashlib.sha256).hexdigest()
    headers = {
        'Host': parsed.netloc,
        'x-amz-content-sha256': payload_sha256,
        'x-amz-date': amz_date,
        'Authorization': (
            f'AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, '
            f'SignedHeaders={signed_headers}, Signature={signature}'
        ),
    }
    if content_type:
        headers['Content-Type'] = content_type
    return canonical_uri, headers


def r2_config(env=None):
    """Resolve Cloudflare R2 credentials from environment for direct stdlib HTTPS requests."""
    src = os.environ if env is None else env
    account_id = (src.get('HQ_R2_ACCOUNT_ID') or src.get('R2_ACCOUNT_ID')
                  or src.get('CLOUDFLARE_ACCOUNT_ID') or '').strip()
    endpoint = (src.get('HQ_R2_ENDPOINT') or src.get('R2_ENDPOINT') or '').strip()
    access_key = (src.get('HQ_R2_ACCESS_KEY_ID') or src.get('R2_ACCESS_KEY_ID')
                  or src.get('AWS_ACCESS_KEY_ID') or '').strip()
    secret_key = (src.get('HQ_R2_SECRET_ACCESS_KEY') or src.get('R2_SECRET_ACCESS_KEY')
                  or src.get('AWS_SECRET_ACCESS_KEY') or '').strip()
    if access_key and secret_key:
        if not endpoint:
            if not ACCOUNT_ID_RE.fullmatch(account_id):
                raise SystemExit('Set CLOUDFLARE_ACCOUNT_ID (32 hex chars) or HQ_R2_ENDPOINT for R2 publishing.')
            endpoint = f'https://{account_id}.r2.cloudflarestorage.com'
        parsed = urlsplit(endpoint)
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
            raise SystemExit('R2 endpoint must be an HTTPS URL without credentials.')
        return {
            'mode': 'sigv4',
            'endpoint': endpoint.rstrip('/'),
            'access_key_id': access_key,
            'secret_access_key': secret_key,
        }
    api_token = (src.get('CLOUDFLARE_API_TOKEN') or '').strip()
    if api_token and ACCOUNT_ID_RE.fullmatch(account_id):
        return {
            'mode': 'api',
            'account_id': account_id,
            'api_token': api_token,
        }
    raise SystemExit(
        'Set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and CLOUDFLARE_ACCOUNT_ID '
        '(or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID) to publish to R2.'
    )


def _r2_request(method, object_key, *, file_path=None, content_type=None, config=None, timeout=120):
    cfg = r2_config() if config is None else config
    if cfg['mode'] == 'sigv4':
        payload_sha256 = digest(file_path) if file_path is not None else EMPTY_SHA256
        path, headers = sigv4_headers(
            method, cfg['endpoint'], BUCKET_NAME, object_key, payload_sha256,
            access_key_id=cfg['access_key_id'],
            secret_access_key=cfg['secret_access_key'],
            content_type=content_type,
        )
        parsed = urlsplit(cfg['endpoint'])
        host, port = parsed.hostname, parsed.port or 443
    else:
        quoted = quote(object_key.lstrip('/'), safe='/~-_.')
        path = f'/client/v4/accounts/{cfg["account_id"]}/r2/buckets/{BUCKET_NAME}/objects/{quoted}'
        headers = {'Authorization': 'Bearer ' + cfg['api_token']}
        if content_type:
            headers['Content-Type'] = content_type
        host, port = 'api.cloudflare.com', 443

    conn = http.client.HTTPSConnection(host, port, context=ssl.create_default_context(), timeout=timeout)
    try:
        if file_path is not None:
            size = file_path.stat().st_size
            headers['Content-Length'] = str(size)
            conn.putrequest(method, path, skip_host=any(k.lower() == 'host' for k in headers))
            for k, v in headers.items():
                conn.putheader(k, v)
            conn.endheaders()
            with file_path.open('rb') as stream:
                while chunk := stream.read(1024 * 1024):
                    conn.send(chunk)
        else:
            conn.request(method, path, headers=headers)
        resp = conn.getresponse()
        body = resp.read()
        return resp.status, body
    finally:
        conn.close()


def r2_get(object_key, dest_path, *, config=None):
    status, body = _r2_request('GET', object_key, config=config)
    if status == 200:
        dest_path.write_bytes(body)
        return True
    if status == 404:
        return False
    raise SystemExit(f'R2 GET failed with HTTP {status}. Verify the Cloudflare account, bucket, and credentials.')


def r2_put(object_key, file_path, content_type, *, config=None):
    status, _ = _r2_request('PUT', object_key, file_path=file_path, content_type=content_type, config=config)
    if status not in (200, 201, 204):
        raise SystemExit(f'R2 PUT failed with HTTP {status}. Verify the Cloudflare account, bucket, and credentials.')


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
                parts = shlex.split(value, comments=True)
                if parts:
                    config[name.strip()] = parts[0]
    config.update(os.environ)
    if any(not config.get(key) for key in fields):
        raise SystemExit('Set HQ_NOTARY_PROFILE to a notarytool Keychain profile.')
    return ['--key', str(Path(config[fields[0]]).expanduser()), '--key-id', config[fields[1]],
            '--issuer', config[fields[2]]]


def verify_zip(path, *, check_source=False):
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        run('ditto', '-x', '-k', path, tmp)
        app = Path(tmp) / bundle.name
        mac.verify(app)
        if check_source and (app / 'Contents/Resources/hq-source.sha256').read_text().strip() != source_digest():
            raise SystemExit('The signed Mac app was built from different desktop sources.')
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
        result = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
        return result.hexdigest()


def read_release(path, initial, *, config=None):
    found = r2_get(BUCKET_PREFIX + manifest_name, path, config=config)
    if found:
        if initial:
            raise SystemExit('There is already a published beta. Omit --initial.')
        return json.loads(path.read_text())
    if initial:
        return None
    raise SystemExit('Could not read the live beta release. Verify the Cloudflare account and bucket.')


def metadata(path):
    size = path.stat().st_size
    if not 0 < size <= 512 * 1024 * 1024:
        raise SystemExit(f'{path.name} is outside the updater size limit.')
    return dict(size=size, sha256=digest(path))


def candidates(pending_windows=False):
    """Only accept the outputs of a single reviewed build on both signing hosts."""
    root = mac.BASE / 'release'
    receipt = root / 'windows-release.json'
    if pending_windows:
        if receipt.exists():
            raise SystemExit('A Windows release exists. Verify and publish all targets together.')
        receipt = root / 'windows-check.json'
    if not receipt.is_file():
        command = 'check:beta:windows' if pending_windows else 'package:beta:windows'
        raise SystemExit(f'Missing Windows release inputs. Run npm run {command} on the builder.')
    contents = receipt.read_bytes()
    if not pending_windows:
        expected = os.environ.get('HQ_WINDOWS_RECEIPT_SHA256', '').lower()
        if hashlib.sha256(contents).hexdigest() != expected:
            raise SystemExit('Set HQ_WINDOWS_RECEIPT_SHA256 from the authenticated Windows signing log.')
    signed = json.loads(contents)
    if pending_windows and signed.get('checked') != ['x64', 'arm64']:
        raise SystemExit('Both Windows architectures must build before a Mac release.')
    source = source_digest()
    if signed.get('version') != mac.VERSION or signed.get('source') != source:
        raise SystemExit('Windows must use the current desktop version and sources.')
    files = {}
    for arch in mac.APPLE_ARCH:
        name = f'HQ-2-Preview-{mac.VERSION}-{arch}'
        if not pending_windows:
            setup = root / (name + '-setup.exe')
            info = metadata(setup)
            if signed.get('windows', {}).get(arch) != info:
                raise SystemExit(f'Windows {arch} installer differs from the verified signing output.')
            files['windows', arch] = (setup, info)
        path = root / 'beta' / ('x64' if arch == 'x64' else '') / (name + '.zip')
        files['mac', arch] = (path, metadata(path))
    for arch in mac.APPLE_ARCH:
        run(sys.executable, '-B', Path(__file__), 'verify', '--arch', arch)
    if source != source_digest() or any(metadata(path) != info for path, info in files.values()):
        raise SystemExit('Desktop sources or release artifacts changed during verification.')
    return files


def upload_verified(path, info, tmp, cfg):
    url = origin + '/' + path.name
    status = subprocess.check_output(
        ['curl', '--proto', '=https', '--tlsv1.2', '-sS', '-I', '-o', '/dev/null', '-w', '%{http_code}', url])
    if status == b'404':
        if metadata(path) != info:
            raise SystemExit(f'{path.name} changed after verification.')
        mime = 'application/zip' if path.suffix == '.zip' else 'application/vnd.microsoft.portable-executable'
        r2_put(BUCKET_PREFIX + path.name, path, mime, config=cfg)
    elif status != b'200':
        raise SystemExit('Unexpected download status. Check the beta Worker.')
    # Retrying after an interrupted upload must never replace a published binary.
    downloaded = tmp / path.name
    run('curl', '--proto', '=https', '--tlsv1.2', '--fail', '--silent', '--show-error',
        '--retry', '2', url, '-o', downloaded)
    if metadata(downloaded) != info:
        raise SystemExit(f'Remote {path.name} mismatch. The desktop release has not been changed.')


def verify_live(release, previous):
    version = release['version']
    html = subprocess.check_output(['curl', '--proto', '=https', '-fsS', origin], text=True)
    for platform, suffix in [('mac', '.zip'), ('windows', '-setup.exe')]:
        for arch, info in release.get(platform, {}).items():
            feed = f'{origin}/{platform}/{arch}/'
            filename = f'HQ-2-Preview-{version}-{arch}{suffix}'
            offered = json.loads(subprocess.check_output(['curl', '--proto', '=https', '-fsS', feed + previous]))
            if offered != dict(name=version, url=origin + '/' + filename, **info) or f'href="/beta/{filename}"' not in html:
                raise SystemExit(f'Check the live download and {platform}/{arch} feed.')
            if subprocess.check_output(
                    ['curl', '--proto', '=https', '-fsS', '-o', '/dev/null', '-w', '%{http_code}',
                     feed + version]) != b'204':
                raise SystemExit(f'{platform}/{arch} should return HTTP 204 for the new release.')


def publish(initial=False, *, pending_windows=False):
    cfg = r2_config()
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        tmp = Path(tmp)
        latest = tmp / manifest_name
        current = read_release(latest, initial, config=cfg)
        previous = current['version'] if current else '2.0.0'
        if tuple(map(int, previous.split('.'))) >= tuple(map(int, mac.VERSION.split('.'))):
            raise SystemExit('Increment scripts/beta.json before publishing another build.')
        if pending_windows and (not current or 'windows' in current):
            raise SystemExit('Cannot omit Windows from an active desktop release.')
        files = candidates(pending_windows)
        release = {'version': mac.VERSION}
        for platform in (('mac',) if pending_windows else ('mac', 'windows')):
            release[platform] = {}
            for arch in mac.APPLE_ARCH:
                release[platform][arch] = files[platform, arch][1]
        for path, info in files.values():
            upload_verified(path, info, tmp, cfg)
        if current != read_release(tmp / 'recheck.json', initial, config=cfg):
            raise SystemExit('The live beta changed. Review it before publishing.')
        latest.write_text(json.dumps(release))
        r2_put(BUCKET_PREFIX + manifest_name, latest, 'application/json', config=cfg)
        verify_live(release, previous)
        print('Published and verified', release)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('--arch', choices=mac.APPLE_ARCH)
    parser.add_argument('action', choices=['package', 'notarize', 'publish', 'verify'])
    parser.add_argument('--initial', action='store_true', help='Only for the first release in an empty channel')
    parser.add_argument('--pending-windows-signing', action='store_true',
                        help='Before the first Windows release only. Requires both Windows builds.')
    args = parser.parse_args()
    if args.action == 'publish':
        if args.arch:
            parser.error('Publishing a single architecture would split the desktop release.')
        publish(args.initial, pending_windows=args.pending_windows_signing)
    elif args.action == 'package':
        for arch in ([args.arch] if args.arch else mac.APPLE_ARCH):
            run(sys.executable, '-B', mac.BASE / 'scripts/mac-preview.py', '--beta', '--arch', arch)
    elif not args.arch:
        for arch in mac.APPLE_ARCH:
            run(sys.executable, '-B', Path(__file__), args.action, '--arch', arch)
    elif args.action == 'notarize':
        notarize()
    else:
        verify_zip(archive, check_source=True)

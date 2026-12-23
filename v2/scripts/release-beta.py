"""Notarize the signed HQ 2 beta or publish the verified ZIP to the beta channel."""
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
import tempfile
from urllib.parse import quote, urlsplit

os.environ['HQ_RELEASE_CHANNEL'] = 'beta'
mac = import_module('mac-preview')
out = mac.OUT
bundle = out / (mac.NAME + '.app')
archive = out / f'HQ-2-Preview-{mac.VERSION}-arm64.zip'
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


def read_release(path, initial, *, config=None):
    found = r2_get(BUCKET_PREFIX + 'latest.json', path, config=config)
    if found:
        if initial:
            raise SystemExit('There is already a published beta. Omit --initial.')
        return json.loads(path.read_text())
    if initial:
        return None
    raise SystemExit('Could not read the live beta release. Verify the Cloudflare account and bucket.')


def publish(initial=False):
    verify_zip(archive)
    cfg = r2_config()
    release = dict(version=mac.VERSION, sha256=digest(archive), size=archive.stat().st_size)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        latest = Path(tmp) / 'latest.json'
        current = read_release(latest, initial, config=cfg)
        previous = current['version'] if current else '2.0.0'
        if tuple(map(int, previous.split('.'))) >= tuple(map(int, mac.VERSION.split('.'))):
            raise SystemExit('Increment scripts/beta.json before publishing another build.')
        url = origin + '/' + archive.name
        status = subprocess.check_output(
            ['curl', '--proto', '=https', '--tlsv1.2', '-sS', '-I', '-o', '/dev/null', '-w', '%{http_code}', url])
        if status == b'404':
            r2_put(BUCKET_PREFIX + archive.name, archive, 'application/zip', config=cfg)
        elif status != b'200':
            raise SystemExit('Unexpected archive status. Check the beta Worker.')
        # Also makes retry after an interrupted publication safe. Never reuse a
        # released version for a different binary.
        downloaded = Path(tmp) / archive.name
        run('curl', '--proto', '=https', '--tlsv1.2', '--fail', '--silent', '--show-error',
            '--retry', '2', url, '-o', downloaded)
        if digest(downloaded) != release['sha256']:
            raise SystemExit('Remote ZIP mismatch. The beta channel has not been changed.')
        if current != read_release(Path(tmp) / 'recheck.json', initial, config=cfg):
            raise SystemExit('The live beta changed. Review it before publishing.')
        latest.write_text(json.dumps(release))
        r2_put(BUCKET_PREFIX + latest.name, latest, 'application/json', config=cfg)
        feed = origin + '/mac/arm64/'
        offered = json.loads(subprocess.check_output(
            ['curl', '--proto', '=https', '--tlsv1.2', '-fsS', feed + previous]))
        if offered != dict(name=mac.VERSION, url=url, sha256=release['sha256'], size=release['size']):
            raise SystemExit('Check the live feed. Expected the new beta.')
        if subprocess.check_output(
                ['curl', '--proto', '=https', '--tlsv1.2', '-fsS', '-o', '/dev/null', '-w', '%{http_code}',
                 feed + mac.VERSION]) != b'204':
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

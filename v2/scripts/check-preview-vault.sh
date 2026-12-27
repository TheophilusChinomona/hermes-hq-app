#!/bin/bash
# Test the shipped companion's signing configuration without launching it or contacting Hermes.
set -euo pipefail
umask 077
app=${1:?Pass the path to HQ 2 Preview.app}
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
helper="$app/Contents/Helpers/HQ 2 Preview Workspace $version.app"
if [[ "$version" == 2.0.0 || "$version" == 2.0.1 ]]; then
  helper="$app/Contents/Helpers/HQ 2 Preview Workspace.app"
fi
source_file="$(dirname "$0")/../tests/mac/PreviewVault.swift"
work=$(mktemp -d "${TMPDIR:-/tmp}/hq-preview-vault.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
probe="$work/VaultProbe.app"
mkdir -p "$probe/Contents/MacOS" "$work/home"

codesign --verify --deep --strict "$app"
codesign --verify --strict -R='anchor apple generic and identifier "com.hqbot.preview2.mac.workspace" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$helper"
codesign -d --extract-certificates="$work/cert-" --entitlements - --xml "$helper" > "$work/entitlements.plist"
if [[ ! -f "$helper/Contents/embedded.provisionprofile" ]]; then
  echo "Preview workspace has no embedded provisioning profile for saving gateway sign-ins." >&2
  exit 1
fi
cp "$helper/Contents/embedded.provisionprofile" "$probe/Contents/"
security cms -D -i "$probe/Contents/embedded.provisionprofile" > "$work/profile.plist"
identity=$(python3 - "$work" "$helper" <<'PY'
import hashlib, plistlib, sys
from pathlib import Path
work, helper = map(Path, sys.argv[1:])
info = plistlib.loads((helper / 'Contents/Info.plist').read_bytes())
rights = plistlib.loads((work / 'entitlements.plist').read_bytes())
profile = plistlib.loads((work / 'profile.plist').read_bytes())
cert = (work / 'cert-0').read_bytes()
bundle = 'com.hqbot.preview2.mac.workspace'
team = rights['com.apple.developer.team-identifier']
app_id = profile['ApplicationIdentifierPrefix'][0] + '.' + bundle
if info['CFBundleIdentifier'] != bundle or info['HQKeychainService'] != bundle or not rights.get('com.apple.security.app-sandbox'):
    raise SystemExit('Expected the private sandboxed preview workspace.')
if cert not in profile['DeveloperCertificates'] or profile['Entitlements']['com.apple.developer.team-identifier'] != team:
    raise SystemExit('Workspace profile does not match its signing certificate.')
for key in ('application-identifier', 'com.apple.application-identifier'):
    if rights.get(key) != app_id or profile['Entitlements'].get(key) != app_id:
        raise SystemExit('Workspace app identifier does not match its profile.')
if set(rights['keychain-access-groups']) != {app_id + s for s in ('', '.share', '.push', '.widgets')}:
    raise SystemExit('Expected only preview Keychain groups.')
probe = dict(CFBundleIdentifier=bundle, CFBundleExecutable='Probe', CFBundlePackageType='APPL',
             CFBundleVersion='1', LSBackgroundOnly=True, VaultGroup=app_id)
(work / 'VaultProbe.app/Contents/Info.plist').write_bytes(plistlib.dumps(probe))
print(hashlib.sha1(cert).hexdigest().upper())
PY
)
executable=$(plutil -extract CFBundleExecutable raw "$helper/Contents/Info.plist")
arch=$(lipo -archs "$helper/Contents/MacOS/$executable")
[[ "$arch" == arm64 || "$arch" == x86_64 ]] || exit 1
if [[ -n "${2:-}" ]]; then
  # The signing host can use the probe compiled alongside this app on its trusted builder.
  [[ $(lipo -archs "$2") == "$arch" ]] || exit 1
  cp "$2" "$probe/Contents/MacOS/Probe"
else
  xcrun swiftc -sdk "$(xcrun --sdk macosx --show-sdk-path)" -target "$arch-apple-ios26.0-macabi" \
    -module-cache-path "$work/modules" "$source_file" -o "$probe/Contents/MacOS/Probe"
fi
codesign --force --sign "$identity" --timestamp=none --options runtime --entitlements "$work/entitlements.plist" "$probe"
codesign --verify --strict "$probe"

# Launch via the executable, never Launch Services. Each read starts a new process.
for scope in default share; do
  item=$(uuidgen)
  for step in save restore; do
    env -i HOME="$work/home" CFFIXED_USER_HOME="$work/home" TMPDIR="$work/home" \
      "$probe/Contents/MacOS/Probe" "$step" "$scope" "$item"
  done
done
echo "Verified preview gateway Keychain persistence and cleanup across launches."

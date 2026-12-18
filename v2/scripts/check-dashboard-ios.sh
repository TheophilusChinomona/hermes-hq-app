#!/bin/bash
# Run the actual iOS validator and protection code in JavaScriptCore, then open its output with Web Crypto.
set -euo pipefail
dir=$(mktemp -d /tmp/hq-dashboard.XXXXXXXX)
trap 'rm -rf "$dir"' EXIT
node scripts/dashboard-ios.mjs "$dir/DashboardBridge.txt"
python3 -B - "$dir" <<'PY'
from pathlib import Path
import sys,subprocess
sys.path.insert(0,'scripts')
from workspace import SOURCE, REV
out=Path(sys.argv[1])
contracts=subprocess.check_output(['git','-C',SOURCE,'show',REV+':HermesKit/Contracts.swift'],text=True)
(out/'JSONValue.swift').write_text(contracts.split('// MARK: - Accounts and connection')[0])
engine=Path('native/DashboardEngine.swift').read_text()
(out/'Engine.swift').write_text(engine.split('extension ArtifactPin {')[0])
PY
swiftc -parse-as-library -swift-version 6 "$dir/JSONValue.swift" "$dir/Engine.swift" tests/ios-contract/DashboardContract.swift -o "$dir/contract"
"$dir/contract" "$dir/protected.html"
node --input-type=module - "$dir/protected.html" <<'JS'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const html=readFileSync(process.argv[2],'utf8')
assert(!html.includes('Orders'))
const bytes=name=>Buffer.from(html.match(new RegExp('data-'+name+'="([^"]+)"'))[1],'base64')
const material=await crypto.subtle.importKey('raw',new TextEncoder().encode('Fixture 🔒 passphrase'),'PBKDF2',false,['deriveKey'])
const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes('salt'),iterations:600000},material,{name:'AES-GCM',length:256},false,['decrypt'])
const read=data=>crypto.subtle.decrypt({name:'AES-GCM',iv:bytes('iv')},key,data)
const data=bytes('report')
const report=new TextDecoder().decode(await read(data))
assert.match(report,/Orders/)
assert.match(report,/72%/)
assert(!report.includes('<script'))
data[0]^=1
await assert.rejects(read(data))
console.log('iOS report decrypted with desktop Web Crypto and rejected modified bytes')
JS

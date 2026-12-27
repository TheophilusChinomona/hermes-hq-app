// The real update feed code, serving one installer on this PC: node feed.mjs <setup.exe> <cert.pfx>
// check-installer.ps1 points gethqapp.com here on the test machine only.
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:https'
import { basename } from 'node:path'
import { pipeline } from 'node:stream'
import { beta } from '../../website/beta.mjs'

const [setup, pfx] = process.argv.slice(2)
const [, version, arch] = /-(2\.\d+\.\d+)-(x64|arm64)-setup\.exe$/.exec(setup)
// The disposable server only serves the installer under test.
const file = { sha256: createHash('sha256').update(readFileSync(setup)).digest('hex'), size: statSync(setup).size }
const other = { size: 1, sha256: '0'.repeat(64) }
const release = { version, mac: { x64: other, arm64: other }, windows: { x64: other, arm64: other, [arch]: file } }
createServer({ pfx: readFileSync(pfx), passphrase: 'test' }, async (request, response) => {
  let file = false
  const answer = await beta(new Request('https://gethqapp.com' + request.url),
    { get: async () => ({ json: async () => release }) },
    ({ key }) => {
      file = basename(key) === basename(setup)
      return new Response(null, { status: file ? 200 : 404 })
    })
  console.log(request.url, answer.status)
  response.writeHead(answer.status, Object.fromEntries(answer.headers))
  if (file) pipeline(createReadStream(setup), response, () => {})
  else response.end(await answer.text())
}).listen(443, '127.0.0.1', () => console.log('Serving', version, arch))

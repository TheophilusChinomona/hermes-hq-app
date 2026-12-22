import { execFile, spawnSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => done(port))
  })
})

/**
 * A macOS sandbox for a whole command and everything it starts. It can connect
 * to the listed local ports and nothing else, and cannot read the real Hermes.
 * Ports are allowed one by one: denying single ports does not work reliably.
 */
export async function contain(file: string, ports: number[], allowed: string[]) {
  const hermes = join(homedir(), '.hermes'), quote = (value: string) => JSON.stringify(value)
  await writeFile(file, `(version 1)
(allow default)
(deny network-outbound)
${ports.map((port) => `(allow network-outbound (remote ip "localhost:${port}"))`).join('\n')}
(deny file-read* file-write* (subpath ${quote(hermes)}))
(allow file-read-metadata (subpath ${quote(hermes)}))
${allowed.map((dir) => `(allow file-read* file-write* (subpath ${quote(dir)}))`).join('\n')}
(deny file-write* (subpath ${quote(join(homedir(), 'Library/Application Support/HQ Desktop'))}))
(deny process-exec (literal "/usr/bin/open"))
(allow process-exec (literal "/bin/ps") (with no-sandbox))
`)
}

/** Tries every port listening on this Mac, the internet and Hermes files from inside. Nothing is sent. */
export async function proveContained(file: string, ports: number[]) {
  const { stdout } = await run('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fn'], { maxBuffer: 64_000_000 })
  const taken = [...new Set([...stdout.matchAll(/^n.*:(\d+)$/gm)].map((m) => Number(m[1])))].filter((port) => !ports.includes(port))
  const probe = `
    const net = require('net'), fs = require('fs'), { homedir } = require('os')
    const go = (host, port) => new Promise((r) => { const c = net.connect({ host, port, timeout: 3000 }, () => { c.destroy(); r('OPEN') })
      c.on('error', (e) => r(e.code)); c.on('timeout', () => { c.destroy(); r('timeout') }) })
    ;(async () => {
      const out = { fake: await go('127.0.0.1', ${ports[0]}), blocked: 0, leaks: [] }
      for (const [h, p] of [...${JSON.stringify(taken)}.flatMap((p) => [['127.0.0.1', p], ['::1', p]]), ['1.1.1.1', 443]])
        (await go(h, p)) === 'EPERM' ? out.blocked++ : out.leaks.push(h + ' ' + p)
      for (const f of ['state.db', 'config.yaml', '.env']) try { fs.closeSync(fs.openSync(homedir() + '/.hermes/' + f)); out.leaks.push(f) } catch (e) { if (e.code !== 'EPERM') out.leaks.push(f + ' ' + e.code) }
      console.log(JSON.stringify(out))
    })()`
  const result = spawnSync('/usr/bin/sandbox-exec', ['-f', file, process.execPath, '-e', probe], { encoding: 'utf8', timeout: 120000 })
  return JSON.parse(result.stdout) as { fake: string; blocked: number; leaks: string[] }
}

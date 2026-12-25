import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

export async function nativeShareFile(root: string) {
  const dir = await mkdtemp(join(root, 'share-provider-'))
  const executable = join(dir, 'ShareDocumentTest')
  const run = promisify(execFile)
  await run('/usr/bin/xcrun', [
    'swiftc',
    '-target',
    (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
    '-application-extension',
    '-parse-as-library',
    'electron/mac/SharePayload.swift',
    'electron/share/Items.swift',
    'electron/share/ShareList.swift',
    'electron/share/ShareViewController.swift',
    'tests/mac-share-native.swift',
    '-o',
    executable,
  ])
  const { stdout } = await run(executable, [], {
    cwd: dir,
    env: { ...process.env, TMPDIR: dir, HOME: dir, CFFIXED_USER_HOME: dir },
    timeout: 20000,
  })
  return join(dir, stdout.trim())
}

export async function shareFile(
  dir: string,
  message = 'Press check\nhttps://studio.example.test',
  files = [
    { name: 'Proof.txt', data: 'A4 paper' },
    { name: 'Notes.txt', data: 'Keep local' },
  ],
  override?: unknown,
) {
  const header = Buffer.from(
    JSON.stringify(
      override ?? {
        format: 'HQBotShare1',
        message,
        files: files.map((f) => ({ name: f.name, bytes: Buffer.byteLength(f.data) })),
      },
    ),
  )
  const length = Buffer.alloc(4)
  length.writeUInt32BE(header.length)
  const path = join(dir, 'HQBot-' + randomUUID() + '.hqshare')
  await writeFile(path, Buffer.concat([length, header, ...files.map((f) => Buffer.from(f.data))]), {
    mode: 0o600,
  })
  return path
}

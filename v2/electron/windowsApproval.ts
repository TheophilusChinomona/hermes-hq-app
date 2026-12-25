import { execFile } from 'node:child_process'
import { join } from 'node:path'

export const helloMissing = 'Set up Windows Hello in Settings → Accounts → Sign-in options, then try again.'

// The handle is 4 bytes on a 32-bit system and 8 on every other one.
export function windowHandle(bytes: Buffer) {
  if (bytes.length === 8) return bytes.readBigUInt64LE().toString()
  if (bytes.length === 4) return bytes.readUInt32LE().toString()
  throw Error('Return to this window and try again.')
}

type Run = (file: string, args: string[], done: (error: { code?: unknown } | null) => void) => void
const launch: Run = (file, args, done) => {
  execFile(file, args, { timeout: 90_000, windowsHide: true }, (error) => done(error))
}

// Windows Hello runs in a small helper, packaging/windows/unlock. It exits with 0 when approved and 1 when declined.
// Every other result, including a missing helper or a timeout, leaves the item locked.
export function approveWithHello(scope: string, handle: Buffer, refused: string, resources: string, run: Run = launch) {
  return new Promise<void>((resolve, reject) => {
    run(join(resources, 'HQUnlock.exe'), [scope, windowHandle(handle)], (error) => {
      if (!error) resolve()
      else reject(Error(error.code === 1 ? refused : helloMissing))
    })
  })
}

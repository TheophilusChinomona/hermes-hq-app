import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export type SecureCipher = Pick<
  typeof import('electron').safeStorage,
  'isEncryptionAvailable' | 'encryptString' | 'decryptString'
> & { getSelectedStorageBackend?(): string }
export class PrivateRecord<T> {
  constructor(
    private path: string,
    private cipher: SecureCipher,
    private valid: (value: unknown) => value is T,
  ) {}
  check() {
    try {
      if (!this.cipher.isEncryptionAvailable() || this.cipher.getSelectedStorageBackend?.() === 'basic_text')
        throw Error()
      const value = randomUUID()
      if (this.cipher.decryptString(this.cipher.encryptString(value)) !== value) throw Error()
    } catch {
      throw Error('Unlock secure storage on this Mac and try again.')
    }
  }
  read() {
    if (!existsSync(this.path)) return
    try {
      this.check()
      const data: unknown = JSON.parse(this.cipher.decryptString(readFileSync(this.path)))
      if (!this.valid(data)) throw Error()
      return data
    } catch {
      throw Error('Could not read this account. Unlock secure storage on this Mac and try again.')
    }
  }
  write(data: T) {
    this.check()
    const temp = this.path + '.' + randomUUID()
    try {
      if (!this.valid(data)) throw Error()
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
      writeFileSync(temp, this.cipher.encryptString(JSON.stringify(data)), { flag: 'wx', mode: 0o600 })
      renameSync(temp, this.path)
    } catch {
      rmSync(temp, { force: true })
      throw Error('Could not save this account securely. Check Keychain access.')
    }
  }
  clear() {
    rmSync(this.path, { force: true })
  }
}

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { safeName } from '../src/shared/identity'
import { drawnDocument } from '../src/shared/pictures'

type Deps = {
  temp: () => string
  opened: { name(token: string): string; bytes(token: string): Promise<Uint8Array> }
  /** The first page as macOS or, on a PC, HQ draws it, or nothing for a type it does not know. */
  firstPage: (path: string) => Promise<string | undefined>
  quickLook: (path: string, name: string) => void
}

// Quick Look reads a private copy of the file this window opened. The
// renderer names its viewer token only, never a path.
export class DocumentPreviews {
  private copies = new Map<string, Promise<{ dir: string; path: string; name: string }>>()
  private dirs = new Set<string>()
  constructor(private deps: Deps) {}

  private copy(token: string) {
    let copy = this.copies.get(token)
    if (!copy) {
      copy = (async () => {
        const name = safeName(this.deps.opened.name(token)).replace(/^\.+/, '') || 'Document'
        const data = await this.deps.opened.bytes(token)
        const dir = await mkdtemp(join(this.deps.temp(), 'hq-look-'))
        this.dirs.add(dir)
        const path = join(dir, name)
        await writeFile(path, data, { mode: 0o600, flag: 'wx' })
        return { dir, path, name }
      })()
      this.copies.set(token, copy)
      // A failed download can be tried again.
      copy.catch(() => this.copies.delete(token))
    }
    return copy
  }

  async request({ token, open }: { token: string; open?: boolean }) {
    // Checks the grant again even when the copy already exists.
    const name = this.deps.opened.name(token)
    if (!open && !drawnDocument(name)) return
    const { path } = await this.copy(token)
    this.deps.opened.name(token)
    if (open) this.deps.quickLook(path, name)
    else return this.deps.firstPage(path).catch(() => undefined)
  }

  close(token: string) {
    const copy = this.copies.get(token)
    this.copies.delete(token)
    // The Quick Look panel can stay open after its viewer closes.
    void copy
      ?.then(({ dir }) => {
        setTimeout(
          () => {
            this.dirs.delete(dir)
            void rm(dir, { recursive: true, force: true }).catch(() => {})
          },
          30 * 60 * 1000,
        ).unref()
      })
      .catch(() => {})
  }

  clear() {
    for (const dir of this.dirs) rmSync(dir, { recursive: true, force: true })
    this.dirs.clear()
    this.copies.clear()
  }
}

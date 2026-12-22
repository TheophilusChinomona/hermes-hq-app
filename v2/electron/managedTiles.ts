import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, realpath, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dashboardFile, parseDashboard, type Dashboard } from '../src/shared/dashboard'

export function managedTileRoot(root: string, identity: string) {
  return join(root, 'tiles', createHash('sha256').update(identity).digest('hex'))
}
const known = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const digest = (v: string) => createHash('sha256').update(v).digest('hex')

export class ManagedTiles {
  constructor(private root: string) {}
  private async path(id: string) {
    if (!known.test(id)) throw Error('Use a managed tile ID.')
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    if ((await realpath(this.root)) !== this.root) throw Error('Choose a regular tile directory.')
    return join(this.root, id + '.html')
  }
  async create(data: Dashboard, title: string) {
    const id = randomUUID()
    const path = await this.path(id)
    const html = dashboardFile(data, title)
    await writeFile(path, html, { flag: 'wx', mode: 0o600 })
    return { id, path, revision: digest(html), title }
  }
  async get(id: string) {
    const path = await this.path(id)
    const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await fd.stat()
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512000) throw Error('Invalid managed tile.')
      const html = await fd.readFile('utf8')
      const json = /<script type="application\/json" id="hq-tile">([^<]+)<\/script>/.exec(html)
      if (!json) throw Error('This file is no longer a managed tile.')
      const data = parseDashboard(json[1])
      return { id, path, revision: digest(html), title: data.cards[0]?.title || data.live, data }
    } finally {
      await fd.close()
    }
  }
  async list() {
    await this.path(randomUUID())
    const tiles = []
    for (const file of (await readdir(this.root))
      .filter((n) => n.endsWith('.html') && known.test(n.slice(0, -5)))
      .slice(0, 120)) {
      try {
        const { id, path, title, revision } = await this.get(file.slice(0, -5))
        tiles.push({ id, path, title, revision })
      } catch {
        /* Ignore unrelated or externally replaced documents. */
      }
    }
    return tiles
  }
  async update(id: string, expected: string, data: Dashboard, refresh = false) {
    const path = await this.path(id)
    // All instances writing this revision must contend for the same staging file.
    // Renaming releases it atomically. A stale revision is checked again below.
    const tmp = path + '.' + digest(expected) + '.pending'
    const title = data.cards[0]?.title
    if (!title || data.live) throw Error('Supply a dashboard with at least one card.')
    const html = dashboardFile(data, title)
    const pending = await open(tmp, 'wx', 0o600).catch((error) => {
      if (error.code === 'EEXIST') throw Error('This tile is being updated. Read it again before editing.')
      throw error
    })
    try {
      try {
        await pending.writeFile(html)
      } finally {
        await pending.close()
      }
      const current = await this.get(id)
      if (current.revision !== expected || current.data.live)
        throw Error('Read this tile again before editing.')
      if (
        refresh &&
        (current.data.cards.length !== data.cards.length ||
          current.data.cards.some((c, i) => {
            const next = data.cards[i]
            return (
              c.kind !== next.kind ||
              c.title !== next.title ||
              ('mailbox' in c ? c.mailbox : undefined) !== ('mailbox' in next ? next.mailbox : undefined)
            )
          }))
      )
        throw Error('Refresh keeps the same sections. Use update for a design change.')
      await rename(tmp, path)
      return { id, path, title, revision: digest(html) }
    } catch (error) {
      await unlink(tmp).catch(() => {})
      throw error
    }
  }
}

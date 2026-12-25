import {dashboardFile, parseDashboard} from '../src/shared/dashboard'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TileVersion, VersionRequest, VersionResult } from '../src/shared/tiles'

const conflict = 'The tile or its history changed. Refresh versions before continuing.'
const invalid = 'This version history cannot be verified. The original files have been left in place.'
const digest = (data: string) => createHash('sha256').update(data).digest('hex')

// The HQ tile skill only refreshes the JSON block. These updates do not
// represent a new design, but do invalidate a pending restore.
function generatedDesign(html: string) {
  // Only strip generated fallback text when the entire document matches.
  // The full file still participates in the revision check before a restore.
  const native=/<script type="application\/json" id="hq-tile">([^<]+)<\/script>/.exec(html)
  if(native){
    try{
      const data=parseDashboard(native[1])
      if(data.cards.length&&dashboardFile(data,data.cards[0].title)===html){
        const structure=data.cards.map(card=>[card.kind,card.title,'shape' in card&&card.shape,'style' in card&&card.style,
          ...('mailbox' in card ? [card.selection, card.mailbox] : [])])
        return digest(JSON.stringify(structure)).slice(0,20)
      }
    }catch{/* Keep externally authored pages on the original markup hash. */}
  }
}

// Native TileVersionFiles hashes the fallback markup even for a generated
// report. Older desktop copies instead hash that report's card structure.
function markupDesign(html: string) {
  const markup = html.replace(
    /<script\b[^>]*type\s*=\s*["']?application\/json["']?[^>]*>.*?<\/script\s*>/gis,
    '<script type="application/json"></script>',
  )
  return digest(markup.trim().replace(/\s+/g, ' ')).slice(0, 20)
}
export function tileDesign(html: string) {
  return generatedDesign(html) ?? markupDesign(html)
}

async function checkedText(file: string, limit = 2 * 1024 * 1024) {
  if ((await realpath(file)) !== file || !(await lstat(file)).isFile()) throw new Error(invalid)
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await fd.stat()
    if (!info.isFile() || info.size >= limit || info.nlink !== 1) throw new Error(invalid)
    const data = await fd.readFile()
    const text = data.toString('utf8')
    if (!Buffer.from(text).equals(data) || !text.trim()) throw new Error(invalid)
    return text
  } finally {
    await fd.close()
  }
}
async function replace(file: string, text: string, expected: string, mode: number) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  await writeFile(tmp, text, { flag: 'wx', mode })
  try {
    if ((await checkedText(file)) !== expected) throw new Error(conflict)
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}
async function optional(file: string) {
  try {
    return await lstat(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}
// A store sees only the original page and the sibling index and numbered
// copies chosen by this module. Missing and inaccessible are distinct.
export interface VersionStore {
  join(folder:string,name:string): string
  read(path:string, limit:number):Promise<string|undefined>
  folder(path:string, create:boolean):Promise<boolean>
  exists(path:string):Promise<boolean>
  write(path:string, text:string, previous?:string, original?:boolean):Promise<void>
}
const local:VersionStore={
  join,
  async read(path,limit){
    if(await optional(path))return checkedText(path,limit)
  },
  async folder(path,create){
    const info=await optional(path)
    if(!info){
      if(!create)return false
      await mkdir(path,{mode:0o700})
    }else if(!info.isDirectory())throw Error(invalid)
    if(await realpath(path)!==path)throw Error(invalid)
    return true
  },
  async exists(path){return !!await optional(path)},
  async write(path,text,previous,original){
    if(previous===undefined)return writeFile(path,text,{flag:'wx',mode:0o600})
    await replace(path,text,previous,original?(await lstat(path)).mode&0o777:0o600)
  }
}
const size=2*1024*1024
const maxIndex=256*1024

function decode(data: string) {
  let parsed
  try{ parsed = data ? JSON.parse(data) : { current: 0, versions: [] } }catch{throw Error(invalid)}
  if(!parsed || typeof parsed!=='object')throw Error(invalid)
  const { versions, current } = parsed
  if (
    !Array.isArray(versions) ||
    versions.length > 60 ||
    versions.some(
      (v) =>
        !v ||
        !Number.isSafeInteger(v.number) ||
        v.number <= 0 ||
        v.number >= 1e8 ||
        v.file !== 'v' + v.number + '.html' ||
        !Number.isFinite(v.at) ||
        typeof v.kind !== 'string' ||
        !/^[a-f0-9]{20}$/.test(v.design) ||
        (v.what != null && typeof v.what !== 'string'),
    ) ||
    new Set(versions.map((v) => v.number)).size !== versions.length ||
    (versions.length ? !versions.some((v) => v.number === current) : current !== 0)
  )
    throw new Error(invalid)
  return parsed as { current: number; versions: TileVersion[] }
}

export async function versionFiles(
  path: string,
  req: VersionRequest,
  confirm: (path: string, number?: number) => Promise<boolean>,
  storage:VersionStore=local,
): Promise<VersionResult> {
  if (!/\.html?$/i.test(path)) throw new Error('Select an HTML tile.')
  const folder = path.replace(/\.html?$/i, '.versions')
  const index = storage.join(folder, 'versions.json')
  const read=async (path:string)=>{
    const content=await storage.read(path,size)
    if(!content?.trim())throw Error(invalid)
    return content
  }
  const load = async () => {
    const html = await read(path)
    const raw = await storage.folder(folder,false) ? await storage.read(index,maxIndex) ?? '' : ''
    const list = decode(raw)
    const generated = generatedDesign(html)
    const markup = markupDesign(html)
    const design = generated ?? markup
    const current = list.versions.find((v) => v.number === list.current)
    let changed = current?.design !== design && current?.design !== markup
    if (changed && current && generated) {
      // A refresh changes the generated fallback text too. Compare layouts
      // only after verifying the native copy against its own recorded hash.
      const copy = await storage.read(storage.join(folder, current.file), size)
      changed = !copy || markupDesign(copy) !== current.design || generatedDesign(copy) !== generated
    }
    const revision = digest(JSON.stringify([req.profile, path, html, raw]))
    return {
      raw,
      list,
      html,
      design,
      result: {
        ...list,
        revision,
        changed,
      },
    }
  }
  const { raw, list, html, design, result } = await load()
  if (req.action === 'list') return result
  const keeping = req.action === 'keep'
  if (keeping && (!['made', 'changed', 'outside'].includes(req.kind) || (req.what != null && typeof req.what !== 'string')))
    throw new Error(invalid)
  const expected = req.action === 'keep' ? result.revision : req.expected
  if (expected !== result.revision) throw new Error(conflict)
  let selected: string | undefined
  if (req.action === 'preview' || req.action === 'restore') {
    const version = list.versions.find((v) => v.number === req.number)
    if (!version) throw new Error(invalid)
    selected = await read(storage.join(folder, version.file))
    if (tileDesign(selected) !== version.design && markupDesign(selected) !== version.design)
      throw new Error(invalid)
    if (req.action === 'preview') return { ...result, html: selected, digest: digest(selected) }
    if (req.digest !== digest(selected)) throw new Error(conflict)
  }
  if (req.action !== 'save' && req.action !== 'restore' && !keeping) throw new Error(invalid)
  if (req.action !== 'restore' && !result.changed) return result
  // Keeping only adds a copy beside the tile, so it does not ask. Everything else does.
  if (!keeping && !(await confirm(path, req.action === 'restore' ? req.number : undefined)))
    return { ...result, cancelled: true }
  if ((await load()).result.revision !== expected) throw new Error(conflict)
  if(req.action==='restore'&&await read(storage.join(folder,'v'+req.number+'.html'))!==selected)throw Error(conflict)
  await storage.folder(folder,true)
  // A synced pin never authorizes an edit. Keep the current design before
  // switching back, and never overwrite a previous copy (including orphans).
  if (result.changed) {
    let number = Math.max(0, ...list.versions.map((v) => v.number)) + 1
    const bound = number + 100
    while (await storage.exists(storage.join(folder, 'v' + number + '.html'))) {
      if (number > bound || number >= 1e8) throw new Error(invalid)
      number++
    }
    if(number>=1e8)throw Error(invalid)
    const file = 'v' + number + '.html'
    await storage.write(storage.join(folder,file),html)
    const kind = req.action === 'keep' ? req.kind : 'outside'
    const what = req.action === 'keep' ? req.what?.trim().slice(0, 600) : undefined
    list.versions.push({
      number,
      at: Date.now() / 1000,
      // The first copy of a tile HQ did not just make is the tile as found.
      kind: kind === 'outside' && !list.versions.length ? 'first' : kind,
      ...(what && { what }),
      file,
      design,
    })
    if (list.versions.length > 60) {
      const victim = list.versions.findIndex(
        (v, i) => i > 0 && !(req.action === 'restore' && v.number === req.number),
      )
      list.versions.splice(victim, 1)
    }
    list.current = number
  }
  const previous = list.current
  if (req.action === 'restore') list.current = req.number
  const encoded = JSON.stringify(list)
  if (Buffer.byteLength(encoded) >= maxIndex) throw new Error(invalid)
  if(await read(path)!==html)throw Error(conflict)
  await storage.write(index,encoded,raw||undefined)
  if (selected !== undefined) {
    try {
      await storage.write(path,selected,html,true)
    } catch (e) {
      // Preserve the newly-backed-up design, even on a conflicting edit.
      if (previous) await storage.write(index,JSON.stringify({ ...list, current: previous }),encoded)
      throw e
    }
  }
  return (await load()).result
}

// Extend only the disposable native test fixtures, using the shipped Electron renderer.
// Preserve upstream samples and hashes for all styles whose artwork hasn't changed.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultHead, nameHash, seededRandom, storedHead } from '../../../src/hq/heads/head.ts'
import { ideasFor } from '../../../src/hq/heads/labels.ts'
import { headMarkup } from '../../../src/hq/heads/render.ts'

const folder = join(process.argv[2], 'Tests')
const samples = join(folder, 'Fixtures/theme-heads-web.json')
const records = JSON.parse(readFileSync(samples, 'utf8'))
for (const sample of records) {
  if (sample.head.theme !== 'dots') continue
  // Match the iOS SVG wrapper and native filter bounds. Lamp geometry, masks,
  // colors, opacity, gradients and the tile come from the desktop implementation.
  const artwork = headMarkup(sample.head, '1', { size: sample.compact ? 36 : 96 })
    .replaceAll('dh1-', 'dh1')
    .replaceAll(' class="dh-lamps"', '')
    .replace('opacity="0.', 'opacity=".')
    .replace(' x="-20%" y="-20%" width="140%" height="140%"', '')
  const state = sample.state && sample.state !== 'idle' ? ` data-state="${sample.state}"` : ''
  const svg = `<svg class="dh dh-icon" data-theme="dots"${state} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true">${artwork}</svg>`
  sample.sha = createHash('sha256').update(svg.replace(/(dh|rb)[0-9a-z]+/g, 'ID')).digest('hex')
}
writeFileSync(samples, JSON.stringify(records))

const path = join(folder, 'Settings/Fixtures/settings-web-heads.json')
const settings = JSON.parse(readFileSync(path, 'utf8'))
const ideas = (profile, about, round) =>
  ideasFor('hq', about, seededRandom(nameHash(`${profile}|hq|${round}`))).map(storedHead)
settings.hqFinance = storedHead(defaultHead('finance'))
settings.hqIvy = ideas('ivy', 'Ivy Plans trips', 0)
settings.hqInbox = ideas('inbox', 'Inbox Sorts my email', 1)
writeFileSync(path, JSON.stringify(settings))

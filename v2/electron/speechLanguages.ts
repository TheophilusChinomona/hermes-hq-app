import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { record } from '../src/shared/identity'
import { nativeCommand } from './liveWords'

const languageTag = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/
export function languageTags(output: string): string[] {
  const { type, languages } = record(JSON.parse(output))
  if (type !== 'languages' || typeof languages !== 'string') return []
  const seen = new Set<string>()
  return languages
    .split(' ')
    .filter((id) => languageTag.test(id) && !seen.has(id.toLowerCase()) && !!seen.add(id.toLowerCase()))
    .slice(0, 400)
}

let kept: Promise<string[]> | undefined
/** Every language Apple's two speech models on this Mac offer. Empty before macOS 26. */
export function speechLanguages(packaged: boolean) {
  if (process.platform !== 'darwin') return Promise.resolve([])
  kept ??= (async () => {
    const { bin, args } = nativeCommand(packaged, 'languages', 'system')
    const { stdout } = await promisify(execFile)(bin, args, { timeout: 30000, maxBuffer: 64000 })
    return languageTags(stdout)
  })().catch(() => {
    kept = undefined
    return []
  })
  return kept
}

import { record, string } from '../shared/identity'
import { useHQ } from '../store'
import { projectIcons } from '../icons/projects'
import { ProjectGlyph } from './ProjectGlyph'

export const colors = [
  'Red',
  'Orange',
  'Yellow',
  'Lime',
  'Green',
  'Mint',
  'Teal',
  'Sky',
  'Blue',
  'Purple',
  'Magenta',
  'Pink',
]
export function sessionColor(value: unknown) {
  return typeof value === 'number' && colors[value] ? 'hsl(' + value * 30 + ' 68% 58%)' : undefined
}
export function ColorDot({ value }: { value: unknown }) {
  if (typeof value !== 'number' || !colors[value]) return null
  return (
    <span aria-label={colors[value]} style={{ color: sessionColor(value) }}>
      ●{' '}
    </span>
  )
}

export function ChatColor({ id }: { id: string }) {
  const color = useHQ((s) => record(s.prefs.sessionPrefs.colors)[id])
  return <ColorDot value={color} />
}

// Match PhoneProjectHeader's UTF-8 hash so sorting or filtering never changes the folder.
const folderTones = ['blue', 'indigo', 'orange', 'teal', 'purple']
const utf8 = new TextEncoder()
// `look` is one that is still being chosen.
export function ProjectLook({ id, look: draft }: { id: string; look?: Record<string, unknown> }) {
  const saved = useHQ((s) => record(s.prefs.sessionPrefs.projectLooks)[id])
  const look = draft ?? saved
  const { emoji, symbol, color } = record(look)
  if (string(emoji)) return <span className="project-mark">{string(emoji)}<ColorDot value={color} /></span>
  const ink = sessionColor(color)
  const icon = projectIcons.get(string(symbol))
  if (icon && icon.style !== 'Emoji') {
    const label = [icon.label, icon.style, ink && colors[Number(color)]].filter(Boolean).join(' · ')
    return (
      <span className="project-mark project-symbol" role="img" aria-label={label} style={{ color: ink }}>
        <ProjectGlyph name={icon.name} />
      </span>
    )
  }
  const tone = utf8.encode(id).reduce((n, byte) => (n * 31 + byte) % folderTones.length, 0)
  return (
    <svg className="project-mark" width="22" height="22" viewBox="0 0 24 24"
      data-hq-tone={folderTones[tone]} style={{ color: ink }} fill="currentColor"
      role={ink ? 'img' : undefined} aria-label={ink ? colors[Number(color)] : undefined} aria-hidden={!ink}>
      <path d="M2 7V6a2.5 2.5 0 0 1 2.5-2.5H9c1.5 0 2 2.5 3.5 2.5h7A2.5 2.5 0 0 1 22 8.5H2Z" />
      <path d="M2 9.75h20V18a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18Z" />
    </svg>
  )
}

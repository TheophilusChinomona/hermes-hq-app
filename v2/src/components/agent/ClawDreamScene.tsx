import { useMemo } from 'react'
import { uiText } from '../../shared/localization'
import { wordText, wordsText } from '../../shared/clawWords'
import type { ClawScene } from '../../shared/clawTools'
import { TONES } from '../../hq/heads/robot'
import { useHQ } from '../../store'
import './clawDreamScene.css'

const thoughts = ['connecting distant dots…', 'sorting the day’s notes…', 'keeping what matters…']
// Twenty fixed stars, as parts of the card’s width and height.
const stars = Array.from({ length: 20 }, (_, i) => ({
  left: ((i * 37 + 37) % 100) + '%',
  top: ((i * 82 + 53) % 72) + 6 + '%',
}))
// “Light” alone is already an appearance in other languages.
function phaseName(title: string) {
  const key = title + ' phase'
  const name = uiText(key)
  return name === key ? title : name
}
/** The bot asleep under a night sky, with what the last sweep kept and when the next one runs. */
export function ClawDreamScene({
  scene,
  profile,
  hidden,
}: {
  scene: ClawScene
  profile: string
  hidden: boolean
}) {
  const bot = useHQ((s) => s.bots.find((b) => b.id === profile))
  const thought = useMemo(() => thoughts[new Date().getDate() % thoughts.length], [])
  const fill = bot?.head ? TONES[bot.head.color].accent : bot?.color
  const pale = bot?.head ? bot.head.color === 'paper' : bot?.color.toLowerCase() === '#fcfcfc'
  return (
    <section
      className="claw-dream"
      hidden={hidden}
      data-active={scene.active || undefined}
      aria-label={uiText('Dreaming status')}
    >
      <div className="claw-dream-sky" aria-hidden="true">
        {stars.map((place, i) => (
          <i key={i} style={place} />
        ))}
        <b />
      </div>
      {scene.active && (
        <em className="claw-dream-thought" aria-hidden="true">
          {uiText(thought)}
        </em>
      )}
      <div className="claw-dream-sleeper" aria-hidden="true">
        <svg viewBox="0 0 78 78" width="78" height="78" data-pale={pale || undefined}>
          <circle cx="39" cy="39" r="39" style={fill ? { fill } : undefined} />
          <path d="M21.5 35Q28 48 34.7 35M43.3 35Q50 48 56.5 35" />
        </svg>
        {scene.active && <strong>z&nbsp; Z</strong>}
      </div>
      <h3>{uiText(scene.active ? 'Dreaming active' : 'Dreaming idle')}</h3>
      <p>
        <i className="claw-dot" data-tone={scene.active ? 'good' : 'idle'} aria-hidden="true" />
        <span>{wordsText(scene.line)}</span>
      </p>
      {scene.phases.length > 0 && (
        <ul>
          {scene.phases.map((phase) => (
            <li key={phase.id}>
              <i
                className="claw-dot"
                data-tone={phase.on ? (phase.scheduled ? 'good' : 'warn') : 'idle'}
                aria-hidden="true"
              />
              <strong>{phaseName(phase.title)}</strong>
              <span>{wordText(phase.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

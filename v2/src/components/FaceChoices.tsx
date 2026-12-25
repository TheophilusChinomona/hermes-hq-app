import { uiText } from '../shared/localization'
import { useEffect, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  ANTENNAS,
  EARS,
  FORMS,
  HQ_COLORS,
  HQ_FORMS,
  OFFERED_SHAPES,
  OFFERED_THEMES,
  OUTLINES,
  PATTERNS,
  SHAPE_COLORS,
  SHELLS,
  THEME_COLORS,
  VISORS,
  cleanGlyph,
  nameHash,
  offeredColor,
  parseHead,
  seededRandom,
  storedHead,
  themed,
  type Head,
} from '../hq/heads/head'
import {
  ANTENNA_LABELS,
  COLOR_LABELS,
  EARS_LABELS,
  FORM_LABELS,
  PATTERN_LABELS,
  SHAPE_LABELS,
  SHELL_LABELS,
  THEME_LABELS,
  TILE_LABELS,
  VISOR_LABELS,
  ideasFor,
} from '../hq/heads/labels'
import { describeHead } from '../hq/heads/describe'
import { headInk } from '../hq/heads/render'
import { hqSwatch, inkFill } from '../hq/heads/hq'
import { get, pref, toast, useHQ } from '../store'
import { Face } from './Face'
import { Row, Select, Toggle } from './ui'

function Sample({ head, size = 34 }: { head: Head; size?: number }) {
  return <Face bot={{ head, color: headInk(head), shape: 'blob' }} still size={size} />
}

type PickHead = (next: Head) => void

export function FaceThemes({
  head,
  basic,
  photo,
  disabled = false,
  choose,
  useBasic,
}: {
  head: Head
  basic: { shape: string; color: string; selected: boolean }
  photo: boolean
  disabled?: boolean
  choose: PickHead
  /** Left out where only drawn faces can be saved. */
  useBasic?: () => void
}) {
  return (
    <>
      <div className="field-label">{uiText("Themes")}</div>
      <div className="face-themes" role="group" aria-label={uiText("Face theme")}>
        {OFFERED_THEMES.map((theme) => {
          const next = themed(head, theme)
          const selected = !basic.selected && !photo && head.theme === theme
          return (
            <button
              type="button"
              key={theme}
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => {
                if (!selected) choose(next)
              }}
            >
              <Sample head={next} size={36} />
              {THEME_LABELS[theme]}
            </button>
          )
        })}
        {useBasic && <button type="button" disabled={disabled} aria-pressed={basic.selected && !photo} onClick={useBasic}>
          <Face bot={basic} still size={36} />
          Basic
        </button>}
      </div>
    </>
  )
}

type Part = 'form' | 'shape' | 'visor' | 'shell' | 'pattern'
function Variants<K extends Part>({
  head,
  choose,
  title,
  field,
  options,
  labels,
}: {
  head: Head
  choose: PickHead
  title: string
  field: K
  options: readonly Head[K][]
  labels: Record<Head[K], string>
}) {
  return (
    <>
      <div className="field-label">
        {title} <span>{labels[head[field]]}</span>
      </div>
      <div className="face-variants" role="group" aria-label={title}>
        {options.map((option) => {
          const next = { ...head, [field]: option }
          const name = labels[option]
          return (
            <button
              type="button"
              key={option}
              onClick={() => choose(next)}
              title={name}
              aria-label={name}
              aria-pressed={head[field] === option}
            >
              <Sample head={head.accentDot && head[field] !== option ? { ...next, accentDot: false } : next} />
            </button>
          )
        })}
      </div>
    </>
  )
}

function Glyph({ head, choose }: { head: Head; choose: PickHead }) {
  // Keep intermediate input intact while composing a multi-code-point emoji.
  const [text, edit] = useState(head.glyph)
  useEffect(() => {
    edit((current) => (cleanGlyph(current) === head.glyph ? current : head.glyph))
  }, [head.glyph])
  return (
    <>
      <label className="field-label" htmlFor="face-glyph">
        Emoji or letters
      </label>
      <input
        id="face-glyph"
        className="field"
        maxLength={64}
        value={text}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => edit(head.glyph)}
        onChange={(event) => {
          const value = event.target.value
          edit(value)
          if (value.trim()) choose({ ...head, glyph: cleanGlyph(value) })
        }}
      />
      <small>{uiText("Use one emoji or up to two letters.")}</small>
    </>
  )
}

function FaceIdeas({
  head,
  choose,
  profile,
  about,
  round,
}: {
  head: Head
  choose: PickHead
  profile: string
  about: string
  round: number
}) {
  const { theme } = head
  const ideas = useMemo(
    () => ideasFor(theme, about, seededRandom(nameHash(profile + '|' + theme + '|' + round))),
    [profile, theme, about, round],
  )
  const [words, edit] = useState('')
  const { parts, understood } = describeHead(words, theme)
  const styleKey = 'hqn.head.style'
  const style = parseHead(useHQ((s) => s.prefs.appearance[styleKey]))
  function apply() {
    if (!understood.length) return
    const next = themed(head, parts.theme ?? theme)
    const tile = next.theme === 'hq' || next.theme === 'matrix' ? 'none' : (parts.tile ?? next.tile)
    const face = parseHead({ ...next, ...parts, tile })
    if (face) choose(face)
  }
  return (
    <details className="face-ideas">
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        Ideas &amp; My Style
      </summary>
      <div className="face-variants" role="group" aria-label={uiText("Face ideas")}>
        {ideas.map((idea, i) => (
          <button key={i} type="button" aria-label={'Idea ' + (i + 1)} onClick={() => choose(idea)}>
            <Sample head={idea} />
          </button>
        ))}
      </div>
      <label className="field-label" htmlFor="describe-face">
        Describe a face
      </label>
      <div className="face-idea-actions">
        <input
          className="field"
          id="describe-face"
          value={words}
          maxLength={160}
          placeholder={uiText("Teal robot with fins")}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) apply()
          }}
        />
        <button type="button" className="secondary" disabled={!understood.length} onClick={apply}>
          Try it
        </button>
      </div>
      {!!words.trim() && <small>{understood.join(', ') || 'Try a theme, color or shape.'}</small>}
      <div className="face-idea-actions">
        <button
          type="button"
          className="secondary"
          onClick={() => {
            pref({ appearance: { ...get().prefs.appearance, [styleKey]: storedHead(head) } })
            toast('Saved My Style')
          }}
        >
          Set as My Style
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!style}
          onClick={() => {
            if (style) choose({ ...style, color: head.color, seed: head.seed, glyph: head.glyph })
          }}
        >
          Use My Style
        </button>
      </div>
      <small>{uiText("Reuse this look while keeping each Bot’s color.")}</small>
    </details>
  )
}

/** Under the swatches: with a photo in the preview, the color shows only in the chat. */
export function PhotoColorNote() {
  return (
    <p className="face-color-note">
      {uiText("Your photo stays. Color changes the chat accent; other face changes replace the photo.")}
    </p>
  )
}

export function FaceParts(props: {
  head: Head
  changeColor?: PickHead
  colorOnly?: boolean
  photo?: boolean
  choose: PickHead
  profile: string
  about: string
  round: number
}) {
  const { head, choose, colorOnly } = props
  const { theme } = head
  const wide = theme === 'hq' || theme === 'shape' || theme === 'matrix'
  const current = offeredColor(head.color)
  const palette = theme === 'hq' ? HQ_COLORS : wide ? SHAPE_COLORS : THEME_COLORS
  const colors = palette.filter((c) => c === offeredColor(c))
  if (!colors.includes(current)) colors.push(current)
  const shapes = OFFERED_SHAPES.includes(head.shape) ? OFFERED_SHAPES : [...OFFERED_SHAPES, head.shape]
  const remix =
    theme === 'pixel'
      ? 'New creature'
      : theme === 'orb'
        ? 'New light'
        : theme === 'shape' && head.form === 'blob'
          ? 'New blob'
          : ''
  const select = <K extends 'tile' | 'antenna' | 'ears'>(
    label: string,
    field: K,
    values: readonly Head[K][],
    names: Record<Head[K], string>,
  ) => (
    <Row
      right={
        <Select
          label={label}
          value={head[field]}
          options={values.map((value) => [value, names[value]])}
          change={(value) => choose({ ...head, [field]: value })}
        />
      }
    >
      {label}
    </Row>
  )
  return (
    <>
      {!colorOnly && theme === 'glyph' && <Glyph head={head} choose={choose} />}
      {!colorOnly && wide && (
        <Variants
          head={head}
          choose={choose}
          title={uiText("Shape")}
          field="form"
          options={theme === 'hq' ? HQ_FORMS : theme === 'matrix' ? OUTLINES : FORMS}
          labels={FORM_LABELS}
        />
      )}
      {!colorOnly && theme === 'robot' && (
        <Variants
          head={head}
          choose={choose}
          title={uiText("Head")}
          field="shape"
          options={shapes}
          labels={SHAPE_LABELS}
        />
      )}
      {!colorOnly && theme === 'dots' && (
        <Variants
          head={head}
          choose={choose}
          title={uiText("Expression")}
          field="pattern"
          options={PATTERNS}
          labels={PATTERN_LABELS}
        />
      )}
      <div className="field-label">
        {uiText("Color")} <span>{COLOR_LABELS[current]}</span>
      </div>
      <div className="swatch-grid face-palette" role="group" aria-label={uiText("Face color")}>
        {colors.map((color) => (
          <button
            key={color}
            type="button"
            title={COLOR_LABELS[color]}
            aria-label={COLOR_LABELS[color]}
            data-face-color={color}
            aria-pressed={current === color}
            style={{ background: theme === 'hq' ? hqSwatch(color) : color === 'ink' ? inkFill : headInk({ ...head, color }) }}
            onClick={() => (props.changeColor ?? choose)({ ...head, color })}
          />
        ))}
      </div>
      {props.photo && <PhotoColorNote />}
      {!colorOnly && theme === 'robot' && (
        <>
          <Variants
            head={head}
            choose={choose}
            title={uiText("Visor")}
            field="visor"
            options={VISORS}
            labels={VISOR_LABELS}
          />
          <Variants
            head={head}
            choose={choose}
            title={uiText("Shell")}
            field="shell"
            options={SHELLS}
            labels={SHELL_LABELS}
          />
        </>
      )}
      {!colorOnly && theme !== 'matrix' && (
        <div className="box face-extras">
          {theme === 'hq' ? (
            <Row
              right={
                <Toggle
                  label={uiText("Accent dot")}
                  on={head.accentDot === true}
                  change={(accentDot) => choose({ ...head, accentDot })}
                />
              }
            >
              {uiText("Accent dot")}
            </Row>
          ) : theme === 'robot' ? (
            <>
              {select('Antenna', 'antenna', ANTENNAS, ANTENNA_LABELS)}
              {select('Ears', 'ears', EARS, EARS_LABELS)}
            </>
          ) : theme === 'shape' ? (
            select('Backdrop', 'tile', ['none', 'dark', 'light', 'color'], TILE_LABELS)
          ) : (
            select('Tile', 'tile', ['dark', 'light', 'color'], TILE_LABELS)
          )}
          {theme === 'orb' && (
            <Row right={<Toggle label={uiText("Eyes")} on={head.eyes} change={(eyes) => choose({ ...head, eyes })} />}>
              {uiText("Eyes")}
            </Row>
          )}
          {remix && (
            <Row action={() => choose({ ...head, seed: 1 + Math.floor(Math.random() * 1e6) })}>{remix}</Row>
          )}
        </div>
      )}
      {!colorOnly && <FaceIdeas {...props} />}
    </>
  )
}

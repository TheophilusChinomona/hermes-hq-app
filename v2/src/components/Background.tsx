import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useRef, useState, type CSSProperties } from 'react'
import { Plus } from 'lucide-react'
import { get, pref, useHQ } from '../store'
import { patterns, wallpaper, type Place, type Wallpapers } from '../shared/wallpaper'
import { backdropGroup, backdropGroups, backdropLabel, canBlur, type Backdrop, type BackdropGroup } from '../shared/backdrops'
import { backdropLayers, choosePicture, forgetPicture, useContourLines } from '../wallpaper'
import { Row, Section, Select, Toggle, useMedia } from './ui'

function Tile({ preset, color, chosen }: { preset?: Backdrop; color?: string; chosen?: boolean }) {
  const layers = (dark: boolean) => (preset || color ? backdropLayers({ preset, color }, dark, 'tile') : undefined)
  return (
    <span aria-hidden="true" data-pattern={preset ?? 'custom'} data-chosen={chosen || undefined}
      style={{ '--tile-light': layers(false), '--tile-dark': layers(true) } as CSSProperties}>
      {!preset && !color && <Plus size={16} />}
    </span>
  )
}

export function Background({ place }: { place: Place }) {
  const prefs = useHQ((s) => s.prefs)
  const settings = prefs.wallpapers
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const reduce = useMedia('(prefers-reduced-transparency: reduce)')
  const app = place === 'app'
  const title = app ? 'App background' : 'Chat background'
  const lines = useContourLines() && !app
  const { kind, dim, blur, follow, preset, color } = wallpaper(prefs, place, lines)
  const own = follow ? undefined : preset
  const [group, browse] = useState<BackdropGroup>()
  const shown = group ?? (color && !follow ? 'solids' : backdropGroup(own) ?? 'classic')
  const cards = settings?.cards ?? 'tinted'
  const active = kind !== 'plain'
  const change = (patch: Wallpapers) => pref({ wallpapers: { ...get().prefs.wallpapers, ...patch } })
  const adjust = (patch: { dim?: number; blur?: boolean }) =>
    change({ [place]: { ...get().prefs.wallpapers?.[place], ...patch } })
  function select(pattern: string, picture: { preset?: Backdrop; color?: string } = {}) {
    // The lines are a look of their own. The saved background waits for the other look.
    if (pattern === 'lines') return change({ lookLines: true })
    forgetPicture(place)
    fail('')
    const { wallpapers, chatStyle } = get().prefs
    const none = { photo: undefined, preset: undefined, color: undefined }
    if (app) change({ app: { ...wallpapers?.app, ...none, ...picture, pattern } })
    else
      pref({
        wallpapers: { ...wallpapers, follow: false, lookLines: false, chat: { ...wallpapers?.chat, ...none, ...picture } },
        chatStyle: { ...chatStyle, background: pattern },
      })
  }
  async function pick(file: File) {
    fail('')
    setBusy(true)
    try {
      await choosePicture(place, file)
    } catch (e) {
      fail(
        e instanceof Error && e.name === 'Error'
          ? e.message
          : 'Couldn’t save this photo. Try a smaller image.',
      )
    } finally {
      setBusy(false)
    }
  }
  const preview = <span aria-hidden="true" className={'wall-preview wall-' + place} />
  return (
    <Section title={<span id={place + '-background-title'}>{uiText(title)}</span>}>
      <div className="chat-backgrounds" role="radiogroup" aria-labelledby={place + '-background-title'}>
        {[...patterns, ...(lines ? [['lines', 'Contour Lines'] as const] : [])].map(([id, label]) => (
          <label key={id}>
            <input
              type="radio"
              name={place + '-background'}
              value={id}
              checked={id === kind}
              data-setting-focus={id === kind ? title : undefined}
              onClick={() => {
                if (follow && id === kind) select(id)
              }}
              onChange={() => select(id)}
            />
            <span aria-hidden="true" data-pattern={id} />
            {uiText(label)}
          </label>
        ))}
      </div>
      <Row
        right={
          <Select
            label={uiText(app ? 'App wallpapers' : 'Chat wallpapers')}
            value={shown}
            options={backdropGroups.map(([id, label]) => [id, uiText(label)])}
            change={(id) => browse(id as BackdropGroup)}
          />
        }
      >
        {uiText('Wallpapers')}
      </Row>
      <div className="chat-backgrounds wall-gallery" role="radiogroup" aria-label={uiText(app ? 'App wallpapers' : 'Chat wallpapers')}>
        {backdropGroups.find(([id]) => id === shown)![2].map(([id, label]) => (
          <label key={id}>
            <input type="radio" name={place + '-wallpaper'} value={id} checked={id === own}
              data-setting-focus={id === own ? title : undefined}
              onClick={() => { if (follow && id === preset) select('plain', { preset: id }) }}
              onChange={() => select('plain', { preset: id })} />
            <Tile preset={id} />
            {uiText(label)}
          </label>
        ))}
        {shown === 'solids' && (
          <label>
            <input type="color" aria-label={uiText(app ? 'Custom app background color' : 'Custom chat background color')}
              value={(follow ? undefined : color) ?? '#7a8f6a'}
              onChange={(event) => select('plain', { color: event.currentTarget.value.toUpperCase() })} />
            <Tile color={follow ? undefined : color} chosen={!!color && !follow} />
            {uiText('Custom')}
          </label>
        )}
      </div>
      {!app && kind !== 'lines' && (
        <Row
          right={
            <Toggle
              label={uiText("Use App Background")}
              on={follow}
              disabled={busy}
              change={(follow) => change({ follow, ...(lines && { lookLines: false }) })}
            />
          }
        >
          {uiText("Use App Background")}
        </Row>
      )}
      <Row
        leading={preview}
        detail={kind === 'lines' ? uiText('Faint contour lines behind every OpenClaw chat') : follow ? uiText("Using the app background") : uiText("Only on this device")}
        right={
          <button
            className="secondary"
            disabled={busy}
            data-setting-focus={kind === 'photo' ? title : undefined}
            aria-label={uiText(app ? 'Choose photo for app background' : 'Choose photo for chat background')}
            onClick={() => input.current?.click()}
          >
            {busy ? uiText("Saving…") : uiText("Choose Photo")}
          </button>
        }
      >
        {kind === 'photo' ? uiText("Photo") : kind === 'lines' ? uiText('Contour Lines') : preset ? uiText(backdropLabel(preset))
          : color ? uiText('Custom Color') : uiText(patterns.find(([id]) => id === kind)?.[1] ?? '')}
      </Row>
      <input
        hidden
        type="file"
        ref={input}
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void pick(file)
        }}
      />
      {error && (
        <p role="alert" className="error">
          {errorWords(error)}
        </p>
      )}
      {active && (
        <>
          {kind !== 'lines' && <Row
            right={
              <input
                type="range"
                min="0"
                max="80"
                value={dim}
                aria-label={'Dim ' + title.toLowerCase()}
                aria-valuetext={dim + '%'}
                onChange={(e) => adjust({ dim: e.currentTarget.valueAsNumber })}
              />
            }
          >
            Dim · {dim}%
          </Row>}
          {(kind === 'photo' || canBlur(preset)) && (
            <Row
              right={
                <Toggle label={'Blur ' + title.toLowerCase()} on={blur} change={(blur) => adjust({ blur })} />
              }
            >
              {uiText("Blur")}
            </Row>
          )}
          {app && (
            <Row
              detail={
                reduce && cards !== 'off' && cards !== 'solid'
                  ? 'Shown as Solid with Reduce Transparency.'
                  : undefined
              }
              right={
                <Select
                  label={uiText("Soft Cards")}
                  value={cards}
                  change={(cards) => change({ cards })}
                  options={[
                    ['off', uiText("Off")],
                    ['tinted', uiText("Tinted")],
                    ['glass', uiText("Glass")],
                    ['solid', uiText("Solid")],
                  ]}
                />
              }
            >
              {uiText("Soft Cards")}
            </Row>
          )}
          <Row label={'Remove ' + title.toLowerCase()} action={() => select('plain')}>
            Remove Background
          </Row>
        </>
      )}
    </Section>
  )
}

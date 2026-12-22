import { uiText } from '../shared/localization'
import { useRef, useState } from 'react'
import { get, pref, useHQ } from '../store'
import { patterns, wallpaper, type Place, type Wallpapers } from '../shared/wallpaper'
import { choosePicture, forgetPicture } from '../wallpaper'
import { Row, Section, Select, Toggle, useMedia } from './ui'

export function Background({ place }: { place: Place }) {
  const prefs = useHQ((s) => s.prefs)
  const settings = prefs.wallpapers
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const reduce = useMedia('(prefers-reduced-transparency: reduce)')
  const app = place === 'app'
  const title = app ? 'App background' : 'Chat background'
  const { kind, dim, blur, follow } = wallpaper(prefs, place)
  const cards = settings?.cards ?? 'tinted'
  const active = kind !== 'plain'
  const change = (patch: Wallpapers) => pref({ wallpapers: { ...get().prefs.wallpapers, ...patch } })
  const adjust = (patch: { dim?: number; blur?: boolean }) =>
    change({ [place]: { ...get().prefs.wallpapers?.[place], ...patch } })
  function select(pattern: string) {
    forgetPicture(place)
    fail('')
    const { wallpapers, chatStyle } = get().prefs
    if (app) change({ app: { ...wallpapers?.app, pattern, photo: undefined } })
    else
      pref({
        wallpapers: { ...wallpapers, follow: false, chat: { ...wallpapers?.chat, photo: undefined } },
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
        {patterns.map(([id, label]) => (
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
      {!app && (
        <Row
          right={
            <Toggle
              label={uiText("Use App Background")}
              on={follow}
              disabled={busy}
              change={(follow) => change({ follow })}
            />
          }
        >
          {uiText("Use App Background")}
        </Row>
      )}
      <Row
        leading={preview}
        detail={follow ? uiText("Using the app background") : uiText("Only on this device")}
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
        {kind === 'photo' ? uiText("Photo") : uiText(patterns.find(([id]) => id === kind)?.[1] ?? '')}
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
          {error}
        </p>
      )}
      {active && (
        <>
          <Row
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
          </Row>
          {kind === 'photo' && (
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

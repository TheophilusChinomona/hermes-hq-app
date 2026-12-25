import { uiText } from '../shared/localization'
import { useState, type CSSProperties } from 'react'
import { CircleCheck, Moon } from 'lucide-react'
import { get, useHQ, pref } from '../store'
import {
  bubbleFinish,
  chooseTheme,
  colorKey,
  desktopKey,
  messagePresets,
  presentation,
  radius,
  selectedTheme,
  themeKey,
  themesFor,
  toggleDesktop,
  validColor,
} from '../shared/macTheme'
import { themeGroups, themeNote } from '../shared/themeCards'
import { Dialog, Row, Select, Toggle } from './ui'

function RadiusChoice({
  field,
  label,
  max,
  standard,
  detail,
}: {
  field: string
  label: string
  max: number
  standard: number
  detail?: string
}) {
  const p = useHQ((s) => s.prefs)
  const value = radius(p.appearance[field], max)
  return (
    <Row
      detail={detail}
      right={
        <Select
          label={label}
          value={String(value ?? '')}
          options={[
            ['', 'Default (' + standard + ' pt)'],
            ...Array.from({ length: max + 1 }, (_, i): [string, string] => [
              String(i),
              i ? i + ' pt' : 'Square',
            ]),
          ]}
          change={(raw) => {
            const appearance = { ...p.appearance }
            if (raw === '') delete appearance[field]
            else appearance[field] = Number(raw)
            const chatStyle = { ...p.chatStyle }
            if (field !== 'hqn.theme.desktopRadius' && raw !== '') {
              if (chatStyle.bubble === 'soft' || chatStyle.bubble === 'square') delete chatStyle.bubble
              delete chatStyle.composer
            }
            pref({ appearance, chatStyle })
          }}
        />
      }
    >
      {label}
    </Row>
  )
}

type Theme = ReturnType<typeof themesFor>[number]
/** A small chat in a theme's own colors: light on the left, dark on the right. */
function ThemePreview({ theme, desktop }: { theme: Theme; desktop: boolean }) {
  const looks = theme[desktop ? 'desktop' : 'native']
  const colors = looks.light.page === looks.dark.page ? [looks.dark] : [looks.light, looks.dark]
  return (
    <span className="theme-preview" aria-hidden="true">
      {colors.map((c, i) => (
        <span key={i} style={{ '--page': c.page, '--face': c.accent, '--reply': c.bubble, '--ink': c.text, '--soft-ink': c.muted,
          '--mine': c.outgoing, '--mine-ink': c.outgoingText } as CSSProperties}>
          <i /><b><s /><s /></b><em><s /></em>
        </span>
      ))}
    </span>
  )
}
/** Every theme as a card. Picking one shows it at once, so they can be compared. */
export function ThemeGallery({ claw, close }: { claw: boolean; close: () => void }) {
  const values = useHQ((s) => s.prefs.appearance)
  const active = selectedTheme(values, claw)?.id
  return (
    <Dialog label={uiText('Themes')} header className="theme-dialog" onClose={close}
      footer={<button className="primary" onClick={close}>{uiText('Done')}</button>}>
      <div className="dialog-body">
        {themeGroups(claw).map(({ title, themes }) => (
          <fieldset key={title} className="theme-grid">
            <legend>{uiText(title)}</legend>
            {themes.map((theme) => (
              <label key={theme.id}>
                <input type="radio" name="theme-card" className="sr-only" value={theme.id} checked={theme.id === active}
                  data-focus={theme.id === active || undefined}
                  onChange={() => pref({ appearance: chooseTheme(get().prefs.appearance, claw, theme.id) })} />
                <ThemePreview theme={theme} desktop={values[desktopKey] === true} />
                <span className="theme-name">
                  <strong>{theme.id === 'nous' ? 'HQ' : theme.label}</strong>
                  {title === 'Dark Only' && <small><Moon size={11} aria-hidden="true" /> {uiText('Dark Only')}</small>}
                  {theme.id === active && <CircleCheck size={16} aria-hidden="true" />}
                </span>
                <small>{uiText(themeNote(theme.id))}</small>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </Dialog>
  )
}

export function ThemePicker({ claw }: { claw: boolean }) {
  const p = useHQ((s) => s.prefs)
  const active = selectedTheme(p.appearance, claw)
  const desktop = p.appearance[desktopKey] === true
  const engine = claw ? 'OpenClaw' : 'Hermes'
  const [browsing, browse] = useState(false)
  return (
    <>
      <Row
        right={
          <Select
            label={uiText("App look")}
            value={active ? 'skin:' + active.id : (p.interfaceStyle?.look ?? 'standard')}
            group={(id) => !id.startsWith('skin:') ? 'HQ Bot' : id.startsWith('skin:oc-') ? 'OpenClaw themes' : 'HQ themes'}
            options={[
              ['standard', uiText("Standard")],
              ['paper', uiText("Paper")],
              ['cool', uiText("Cool gray")],
              ...themesFor(claw).map((row): [string, string] => ['skin:' + row.id, row.id === 'nous' ? 'HQ' : row.label]),
            ]}
            change={(choice) => {
              if (choice.startsWith('skin:')) {
                pref({ appearance: chooseTheme(p.appearance, claw, choice.slice(5)) })
              } else {
                const appearance = toggleDesktop(p.appearance, false, claw)
                delete appearance[themeKey(claw)]
                if (!claw) delete appearance['hqn.theme.chosen']
                pref({ appearance, interfaceStyle: { ...p.interfaceStyle, look: choice } })
              }
            }}
          />
        }
      >
        {uiText("App look")}
      </Row>
      <Row settingFocus="Browse themes" action={() => browse(true)} detail={uiText('See each theme’s colors before you pick one.')}>{uiText('Browse themes')}</Row>
      {browsing && <ThemeGallery claw={claw} close={() => browse(false)} />}
      <Row
        detail={uiText('Use the %@ desktop palette, tighter corners and solid bubbles.').replace('%@', () => engine)}
        right={
          <Toggle
            label={uiText("Desktop look")}
            on={desktop}
            change={(on) => pref({ appearance: toggleDesktop(p.appearance, on, claw) })}
          />
        }
      >
        {uiText("Desktop look")}
      </Row>
      {desktop && (
        <>
          <RadiusChoice
            field="hqn.theme.desktopRadius"
            max={20}
            label={uiText("Desktop radius")}
            standard={active?.id === 'portal' ? 6 : 4}
          />
          <Row
            right={
              <Select
                label={uiText("Desktop composer")}
                value={p.appearance['hqn.theme.desktopComposer'] === 'glass' ? 'glass' : 'box'}
                options={[
                  ['box', uiText("Box")],
                  ['glass', uiText("Glass")],
                ]}
                change={(value) =>
                  pref({ appearance: { ...p.appearance, 'hqn.theme.desktopComposer': value } })
                }
              />
            }
          >
            {uiText("Desktop composer")}
          </Row>
        </>
      )}
    </>
  )
}

export function MessageColor({ profile, name }: { profile?: string; name?: string }) {
  const p = useHQ((s) => s.prefs)
  const field = colorKey(profile)
  const value = p.appearance[field]
  const face = profile ? 'face' : 'botFace'
  const label = uiText(profile ? 'Bot message color' : 'Message color')
  const custom = validColor(value)
  const choice = custom
    ? 'custom'
    : typeof value === 'string' && (value === face || Object.hasOwn(messagePresets, value))
      ? value
      : ''
  function save(choice: string) {
    const appearance = { ...p.appearance }
    if (!choice) delete appearance[field]
    else appearance[field] = choice === 'custom' ? messagePresets.blue[0].toUpperCase() : choice
    pref({ appearance })
  }
  return (
    <>
      <Row
        detail={profile ? uiText('Your messages to %@ only.').replace('%@', () => name || profile) : undefined}
        right={
          <Select
            label={label}
            value={choice}
            options={[
              ['', uiText(profile ? 'Use app setting' : 'Use theme')],
              [face, uiText("Bot face")],
              ...Object.keys(messagePresets).map((key): [string, string] => [
                key,
                key[0].toUpperCase() + key.slice(1),
              ]),
              ['custom', uiText("Custom")],
            ]}
            change={save}
          />
        }
      >
        {label}
      </Row>
      {custom && (
        <Row
          detail={uiText("The fill adjusts for readable text.")}
          right={
            <input
              type="color"
              className="custom-message-color"
              aria-label={profile ? uiText("Custom Bot message color") : uiText("Custom message color")}
              value={value}
              onChange={(e) => save(e.target.value.toUpperCase())}
            />
          }
        >
          {value}
        </Row>
      )}
    </>
  )
}

export function MessageStyle({
  claw,
  contrast,
  profile,
  name,
}: {
  claw: boolean
  contrast: boolean
  profile: string
  name: string
}) {
  const p = useHQ((s) => s.prefs)
  const values = p.appearance
  const { desktop, surface, plain } = presentation(values, claw, false, contrast)
  return (
    <>
      <RadiusChoice
        field={desktop ? 'hqn.theme.desktopCorners' : 'hqn.theme.bubbleCorners'}
        label={uiText("Bubble corners")}
        max={24}
        standard={surface ?? 18}
        detail={desktop ? uiText("Follows the desktop radius until you choose a size.") : undefined}
      />
      {!desktop && (
        <>
          <Row
            right={
              <Select
                label={uiText("Bubble finish")}
                value={bubbleFinish(values)}
                options={[
                  ['solid', uiText("Solid")],
                  ['glass', uiText("Glass")],
                  ['tinted', uiText("Tinted")],
                  ['card', uiText("Card")],
                ]}
                change={(style) => {
                  const appearance = {
                    ...values,
                    'hqn.theme.bubbleStyle': style,
                    'hqn.theme.glassBubbles': style === 'glass',
                  }
                  pref({ appearance })
                }}
              />
            }
          >
            {uiText("Bubble finish")}
          </Row>
          <MessageColor />
        </>
      )}
      <MessageColor profile={profile} name={name} />
      <Row
        detail={
          desktop && !contrast ? uiText("Desktop look uses plain replies unless Increase contrast is on.") : undefined
        }
        right={
          <Toggle
            label={uiText("Plain replies")}
            on={plain}
            disabled={desktop && !contrast}
            change={(on) => pref({ appearance: { ...values, 'hqn.theme.plainReplies': on } })}
          />
        }
      >
        {uiText("Plain replies")}
      </Row>
    </>
  )
}

import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { get, pref, useHQ } from '../store'
import { errorText } from '../shared/identity'
import { chooseTheme, themeKey } from '../shared/macTheme'
import { gatewaySkin, type GatewayTheme } from '../shared/clawTheme'
import { Row, Toggle } from './ui'

// A gateway theme is shared across Bots. Subscribe once in the main window,
// stop on disconnect, and never apply an older reply over a newer local choice.
export function useGatewayTheme() {
  const gateway = useHQ(s => s.prefs.followGatewayTheme && s.status === 'online' &&
    s.host?.engine === 'openclaw' && s.host.clawCatalogs?.themes ? s.host.gatewayId ?? 'local' : undefined)
  const profile = useHQ(s => gateway ? s.bots.find(b => !b.hidden && !b.members)?.id : undefined)
  useEffect(() => {
    if (!gateway || !profile || window.hq.utility) return
    let sequence = 0
    const key = themeKey(true)
    const refresh = async () => {
      const id = ++sequence
      const { theme, appearance } = get().prefs
      try {
        const result = await window.hq.call('clawTheme', {profile})
        const {prefs,host,status} = get()
        if (id !== sequence || !result.skin || status !== 'online' || !prefs.followGatewayTheme ||
            (host?.gatewayId ?? 'local') !== gateway || host?.engine !== 'openclaw' ||
            prefs.appearance[key] !== appearance[key] || prefs.theme !== theme) return
        if (result.skin !== appearance[key] || (result.mode && result.mode !== theme))
          pref({appearance: chooseTheme(prefs.appearance,true,result.skin), theme: result.mode ?? theme})
      } catch { /* The current local look remains usable while a gateway is offline. */ }
    }
    const off = window.hq.listen(event => {
      if (event.kind === 'clawChange' && event.page === 'theme') void refresh()
    })
    void refresh()
    return () => { sequence++; off() }
  }, [gateway,profile])
}

export function GatewayThemeRows({ profile }: { profile: string }) {
  const prefs = useHQ(s => s.prefs)
  const mac = useHQ(s => s.host?.platform === 'darwin')
  const readOnly = useHQ(s => s.host?.readOnly)
  const follow = prefs.followGatewayTheme
  const skin = String(prefs.appearance[themeKey(true)] || '')
  const [catalog, show] = useState<GatewayTheme>()
  const [busy, mark] = useState(false)
  const [error, fail] = useState('')
  const [notice, report] = useState('')
  const request = useRef<(action: 'save' | 'refresh' | 'pull') => void>(() => {})
  useEffect(() => {
    let stopped = false, running = false
    let pending: 'save' | 'refresh' | 'pull' | undefined
    async function run(action: 'save' | 'refresh' | 'pull') {
      if (running) {
        if (!pending || action === 'save' || (action === 'pull' && pending === 'refresh')) pending = action
        return
      }
      running = true
      mark(true)
      fail('')
      const { appearance, theme } = get().prefs
      const key = themeKey(true)
      try {
        if (action === 'save' && (get().host?.readOnly || gatewaySkin(String(appearance[key])) !== String(appearance[key]))) return
        const result = await window.hq.call('clawTheme', {
          profile, ...(action === 'save' ? {save:{skin:String(appearance[key]), mode:theme}} : {}),
        })
        if (stopped) return
        show(result)
        const now = get().prefs
        if (action === 'save') report('Saved to the OpenClaw Control UI.')
        else if (action === 'pull') {
          if (!result.skin)
            report(
              mac
                ? 'This theme has no matching built-in look on this Mac.'
                : 'This theme has no matching built-in look on this computer.',
            )
          else if (now.appearance[key] === appearance[key] && theme === now.theme) {
            pref({ appearance: chooseTheme(now.appearance, true, result.skin), theme: result.mode ?? theme })
            report('')
          }
        }
      } catch (e) { if (!stopped) fail(errorText(e)) }
      finally {
        running = false
        if (!stopped) {
          if (pending) {
            const next = pending
            pending = undefined
            void run(next)
          } else mark(false)
        }
      }
    }
    request.current = run
    const off = window.hq.listen(event => {
      if (follow && event.kind === 'clawChange' && event.page === 'theme') void run('refresh')
    })
    void run('refresh')
    return () => { stopped = true; off() }
  }, [profile, follow, mac])
  return <>
    <Row detail={uiText("Apply OpenClaw theme changes while connected to this gateway.")}
      right={<Toggle label={uiText("Follow gateway theme")} on={follow} change={on => pref({followGatewayTheme:on})}/>}>
      {uiText("Follow gateway theme")}
    </Row>
    <Row detail={[catalog?.id, catalog?.mode].filter(Boolean).join(' · ')}
      right={<button className="secondary" disabled={busy} onClick={()=>request.current('pull')}>{uiText("Load from gateway")}</button>}>
      Gateway theme
    </Row>
    {catalog?.writable && !readOnly && <Row detail={uiText("Choose an OpenClaw look to update your Control UI on other devices.")}
      right={<button className="secondary" disabled={busy || gatewaySkin(skin) !== skin} onClick={()=>request.current('save')}>{uiText("Save to Gateway")}</button>}>
      Share this look
    </Row>}
    {error ? <p role="alert" className="error">{errorWords(error)}</p> : notice && <p role="status">{notice}</p>}
  </>
}

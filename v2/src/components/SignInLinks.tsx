import { useState } from 'react'
import type { Message } from '../shared/types'
import { uiText } from '../shared/localization'
import { send, toast, useHQ } from '../store'
import { appName, signInLinks, via } from './appDirectory'
import { Brand } from './Brand'
import './connection-card.css'

/* A Bot that uses Composio itself writes its sign-in link in a reply and stops. The card opens
   the link and, once the person says so, tells the Bot to carry on. */
const opened = new Set<string>()
export function SignInLinks({ m, chatKey }: { m: Message; chatKey: string }) {
  const [, refresh] = useState(0)
  const [sending, wait] = useState(false)
  const current = useHQ((s) => {
    const t = s.threads[chatKey]
    return !!t && !t.running && !t.submitting && !t.readonly && !t.prompts.length &&
      t.rows.findLast((row) => row.role !== 'note' && row.role !== 'tool')?.id === m.id
  })
  const locked = useHQ((s) => s.status !== 'online' || !!s.host?.readOnly)
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const bot = useHQ((s) => s.bots.find((b) => b.id === profile)?.name) || profile || ''
  const links = signInLinks(m.text)
  if (!current || !links.length) return null
  const open = async (url: string) => {
    try {
      await window.hq.call('external', { url })
      opened.add(url)
      refresh((n) => n + 1)
    } catch (error) {
      toast(error)
    }
  }
  const started = links.some(({ url }) => opened.has(url))
  return (
    <div className="connection-card connection-links" role="group" aria-label={uiText('Connection request')}
      data-single={links.length === 1 || undefined}>
      {links.map(({ url, slug }) => {
        const name = slug ? appName(slug) : ''
        const waiting = opened.has(url)
        return (
          <div className="connection-target" key={url}>
            <Brand slug={slug ?? 'composio'} />
            <span className="connection-copy">
              <strong>
                {waiting
                  ? name ? uiText('Finish signing in to %@').replace('%@', () => name) : uiText('Finish signing in in your browser')
                  : name ? uiText('Connect %@').replace('%@', () => name) : uiText('Connect your app')}
              </strong>
              <small>{uiText(via.composio)}</small>
              <small>{waiting ? uiText('Come back here when you’re done.') : uiText('%@ needs this to continue.').replace('%@', () => bot)}</small>
            </span>
            <span className="connection-actions">
              <button className={waiting ? 'secondary' : 'primary'} type="button" onClick={() => void open(url)}>
                {waiting ? uiText('Open again') : uiText('Connect')}
              </button>
              {waiting && links.length === 1 && done()}
            </span>
          </div>
        )
      })}
      {started && links.length > 1 && <div className="connection-footer">{done()}</div>}
    </div>
  )
  function done() {
    return (
      <button className="primary" type="button" disabled={locked || sending} onClick={() => {
        wait(true)
        void send(uiText('I finished signing in. Please continue.'), false, undefined, chatKey, false, { id: crypto.randomUUID() })
          .catch(toast).finally(() => wait(false))
      }}>{uiText('I’m done')}</button>
    )
  }
}

import { setTimeout as delay } from 'node:timers/promises'
import { record } from '../../src/shared/identity'
import { rows, text, type Data } from './fields'
import { row, screen, type Page, type CodeWindow } from './page'

export function linkWhatsApp(p: Page, accountId: string, linked: boolean, wasRunning: boolean) {
  const target = { channel: 'whatsapp', ...(accountId ? { accountId } : {}) }
  const method = 'web.login.start'
  const force = linked
  if (!p.host.qr || !p.can('web.login.wait', 'admin')) return
  return p.edit(
    linked ? 'Relink WhatsApp' : 'Show WhatsApp QR',
    method,
    [],
    'Pair WhatsApp for ' +
      (accountId || 'the default account') +
      '. Scan the code in Linked Devices. ' +
      (linked ? 'This replaces the existing link. ' : '') +
      (wasRunning ? 'Closing the QR before pairing restores the previous channel if possible.' : ''),
    async () => {
      let result = await p.call(method, { ...target, force }, 'admin', 35000)
      if (result.connected === true) return 'WhatsApp is connected.'
      const sessionKey = text(result.sessionKey)
      let qr = '',
        win: CodeWindow | undefined
      const stop = Date.now() + 180000
      let connected = false
      let notice = 'WhatsApp sign-in expired. Start again for a new code.'
      const closed = () => win?.dismiss()
      p.signal.addEventListener('abort', closed, { once: true })
      try {
        while (!p.signal.aborted && Date.now() < stop) {
          const next = text(result.qrDataUrl)
          if (next && next !== qr) {
            win?.dismiss()
            qr = next
            win = await p.host.qr!('Scan with WhatsApp · Linked Devices', qr)
            if (p.signal.aborted) break
          }
          if (!win) throw Error('WhatsApp did not provide a code. Check the channel status.')
          const wait = {
            ...target,
            timeoutMs: 10000,
            ...(sessionKey ? { sessionKey } : {}),
            ...(qr.startsWith('data:image/png;base64,') && qr.length <= 16384
              ? { currentQrDataUrl: qr }
              : {}),
          }
          const response = await Promise.race([
            p.call('web.login.wait', wait, 'admin', 20000).catch((e) => {
              if (record(e).code === 'TIMEOUT') return result
              throw e
            }),
            win.closed.then(() => null),
          ])
          if (!response) {
            notice = 'WhatsApp sign-in closed.'
            break
          }
          if (response.connected === true) {
            connected = true
            return 'WhatsApp linked and started.'
          }
          if (response.sessionKey && sessionKey && response.sessionKey !== sessionKey)
            throw Error('The sign-in session changed.')
          result = response
          if (!response.qrDataUrl || response.qrDataUrl === qr)
            await delay(750, undefined, { signal: p.signal })
        }
      } catch {
        notice = 'Could not finish WhatsApp sign-in. Refresh the channel before retrying.'
      } finally {
        win?.dismiss()
        p.signal.removeEventListener('abort', closed)
      }
      if (
        !connected &&
        wasRunning &&
        (force || qr) &&
        !p.signal.aborted &&
        p.can('channels.start', 'admin')
      ) {
        try {
          const started = await p.call('channels.start', target, 'admin')
          if (started.started === false) throw Error()
          notice += ' Channel restarted.'
        } catch {
          notice += ' Check whether the channel needs to be restarted.'
        }
      }
      return notice
    },
    { sensitive: true },
  )
}
export function whatsappHandoff(result: Data) {
  const account = rows(result.accounts).find((a) => text(a.channel).toLowerCase() === 'whatsapp')
  if (!account) return
  const id = text(account.accountId)
  return screen('Link WhatsApp', (p) =>
    p.group('Finish setup', [row('WhatsApp', id || 'Default account', linkWhatsApp(p, id, false, false))]),
  )
}

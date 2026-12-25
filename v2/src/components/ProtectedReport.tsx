import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useRef, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { toast } from '../store'
import { Button, Dialog } from './ui'
import { reportDocument, protectedEnvelope } from './reportDocument'

function encode(bytes: Uint8Array) {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

async function encryptedCopy(html: string, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoder = new TextEncoder()
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  )
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(html))
  const nonce = encode(crypto.getRandomValues(new Uint8Array(18)))
  return protectedEnvelope(nonce, encode(iv), encode(salt), encode(new Uint8Array(data)))
}

export function ProtectedReport({ area }: { area: React.RefObject<HTMLDivElement | null> }) {
  const [snapshot, review] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  const second = useRef<HTMLInputElement>(null)
  function prepare() {
    const native = area.current?.querySelector('.native-tile')?.cloneNode(true) as HTMLElement | undefined
    if (!native) return
    native.querySelectorAll('button, .tile-mail-controls, .tile-mail-row input').forEach((b) => b.remove())
    fail('')
    review(reportDocument(native.outerHTML))
  }
  async function save() {
    const password = first.current!.value
    if (password.length < 10) return fail('Use at least 10 characters.')
    if (password !== second.current!.value) return fail('Enter the same password in both fields.')
    wait(true)
    try {
      const content = await encryptedCopy(snapshot, password)
      if (await window.hq.call('export', { name: 'Protected report.html', content })) {
        review('')
        toast('Saved the protected report.')
      }
    } catch {
      fail('Could not save this report. Try again.')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <Button label={uiText("Save password-protected report")} plain icon={LockKeyhole} onClick={prepare} />
      {snapshot && (
        <Dialog
          label={uiText("Save protected report")}
          header
          onClose={() => {
            if (!busy) review('')
          }}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={() => review('')}>
                {uiText("Cancel")}
              </button>
              <button className="primary" disabled={busy} onClick={() => void save()}>
                {uiText("Save copy")}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              Save all sections and source labels as a fixed HTML copy. Anyone with the file and password can
              open it offline. HQ cannot recover the password.
            </p>
            <label className="field-label">
              {uiText("Password")}
              <input className="field" type="password" autoComplete="new-password" ref={first} data-focus />
            </label>
            <label className="field-label">
              {uiText("Repeat password")}
              <input className="field" type="password" autoComplete="new-password" ref={second} />
            </label>
            {error && <p role="alert">{errorWords(error)}</p>}
          </div>
        </Dialog>
      )}
    </>
  )
}

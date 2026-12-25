import { useEffect, useRef, useState } from 'react'
import { ClipboardPaste, ImageUp } from 'lucide-react'
import { codeErrors, firstGatewayCode, type GatewayCode } from '../shared/gatewayCode'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { Dialog, Spinner } from './ui'

type Detector = { detect(image: ImageBitmap): Promise<{ rawValue: string }[]> }
// macOS reads the code with its own Vision framework. Nothing leaves this Mac.
const Detect = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => Detector })
  .BarcodeDetector
export const canReadQRCodes = !!Detect
const largest = 40 * 1024 * 1024

async function readCodes(image: Blob) {
  let bitmap: ImageBitmap
  try {
    if (!image.size || image.size > largest) throw Error()
    bitmap = await createImageBitmap(image)
  } catch {
    throw Error(codeErrors.image)
  }
  try {
    return (await new Detect!({ formats: ['qr_code'] }).detect(bitmap)).map((code) => code.rawValue)
  } catch {
    throw Error(codeErrors.image)
  } finally {
    bitmap.close()
  }
}

/** Reads a gateway's QR code from a picture, a screenshot on the clipboard or a dropped file. */
export function ReadQRCode({
  accept,
  close,
  hint,
}: {
  /** Takes the code, or says why it can't be used here. */
  accept: (code: GatewayCode) => string | void
  close: () => void
  hint: string
}) {
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [over, hover] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const live = useRef(true)
  const latest = useRef(0)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function read(source: () => Promise<Blob | undefined>) {
    const turn = ++latest.current
    const current = () => live.current && turn === latest.current
    wait(true)
    fail('')
    try {
      const image = await source()
      const texts = image && (await readCodes(image))
      if (!current()) return
      fail((texts && firstGatewayCode(texts, accept)) ?? '')
    } catch (e) {
      if (current()) fail(errorText(e))
    } finally {
      if (current()) wait(false)
    }
  }
  const paste = async () => {
    const image = await window.hq.call('clipboardImage', undefined)
    if (!image)
      throw Error('There is no image on the clipboard. Take a screenshot of the QR code with ⌃⇧⌘4 first.')
    return new Blob([image], { type: 'image/png' })
  }
  return (
    <Dialog
      label={uiText('Read a QR code')}
      header
      className="gateways-dialog"
      onClose={close}
      footer={
        <button className="secondary" onClick={close}>
          {uiText('Cancel')}
        </button>
      }
    >
      <div
        className="dialog-body"
        onPaste={(event) => {
          event.preventDefault()
          const image = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'))
          void read(image ? async () => image : paste)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          hover(true)
        }}
        onDragLeave={() => hover(false)}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          hover(false)
          const image = event.dataTransfer.files[0]
          if (image) void read(async () => image)
        }}
      >
        <p>{hint}</p>
        <div className="qr-drop" data-over={over || undefined}>
          {busy ? (
            <p role="status">
              <Spinner size={18} /> {uiText('Reading QR code…')}
            </p>
          ) : (
            <>
              <button className="primary" data-focus onClick={() => file.current?.click()}>
                <ImageUp size={16} /> {uiText('Choose Image…')}
              </button>
              <button className="secondary" onClick={() => void read(paste)}>
                <ClipboardPaste size={16} /> {uiText('Use Copied Image')}
              </button>
              <small>
                {uiText('Or drop a picture here. To copy a code from the screen, press ⌃⇧⌘4 and select it.')}
              </small>
            </>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          aria-label={uiText('QR code image')}
          onChange={(event) => {
            const image = event.target.files?.[0]
            event.target.value = ''
            if (image) void read(async () => image)
          }}
        />
        {error && (
          <p className="error" role="alert">
            {uiText(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}

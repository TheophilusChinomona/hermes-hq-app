import { uiText } from '../shared/localization'
import { useState } from 'react'
import {toast,useHQ} from '../store'
import {keepTile} from '../tileVersions'
import { History, RefreshCw } from 'lucide-react'
import { tileName, tileReference, versionWords, type Tile, type VersionRequest, type VersionResult } from '../shared/tiles'
import { Button, Dialog, Feedback, useResource } from './ui'
import { useAction } from './agent/Workspace'
import { NativeTile } from './NativeTile'
import { embeddedData } from './tileData'
import type { Dashboard } from '../shared/dashboard'
import { tileDocument } from './TilePreview'
import { pageStyle, themedPage } from '../shared/pageTheme'
import { usePageTheme } from '../pageTheme'

export function TileVersions({ pin, close, refresh }: {
  pin: Tile
  close: () => void
  refresh: (pin: Tile, version: number, restored?: number) => Promise<void>
}) {
  const readOnly=useHQ(s=>s.host?.readOnly)
  const ref = tileReference(pin)
  const list = useResource(async () => {
    const found = await window.hq.call('tileVersions', { ...ref, action: 'list' })
    if (readOnly || !found.changed) return found
    // Opening Versions looks at the tile: an edit asked in a chat since is kept now.
    try {
      const kept = await keepTile(pin, 'outside')
      return kept && !kept.cancelled ? kept : found
    } catch (e) {
      toast(e)
      return found
    }
  }, [pin.id])
  const [saved, update] = useState<VersionResult>()
  const result = saved ?? list.value
  const [preview, show] = useState<{ number: number; page: string; digest: string; data?:Dashboard }>()
  const action = useAction()
  const theme = usePageTheme()
  function apply(req: VersionRequest) {
    void action.run(async () => {
      const response = await window.hq.call('tileVersions', req)
      if (response.cancelled) return
      if (req.action === 'preview' && response.html && response.digest) {
        const template=document.createElement('template')
        template.innerHTML=response.html
        let data:Dashboard|undefined
        if(template.content.querySelector('script#hq-tile')){
          try{data=embeddedData(template.content,pin.label)}catch{/* Keep the static fallback available. */}
        }
        show({ number: req.number, page: tileDocument(response.html).text, digest: response.digest,data })
      } else {
        update(response)
        show(undefined)
        if (req.action === 'save' || req.action === 'restore') await refresh(pin, response.current, req.action === 'restore' ? req.number : undefined)
      }
    })
  }
  return (
    <Dialog
      header
      label={'Versions of ' + tileName(pin)}
      className="tile-preview tile-versions"
      onClose={() => {
        if (!action.busy) close()
      }}
    >
      <div className="dialog-body">
        <div className="tile-meta">
          <small>{pin.value}</small>
          <Button
            plain
            label={uiText("Refresh versions")}
            icon={RefreshCw}
            disabled={action.busy || list.loading}
            onClick={() => {
              update(undefined)
              show(undefined)
              list.reload()
              action.reset()
            }}
          />
        </div>
        <Feedback {...list} />
        {action.feedback}
        {result && (
          <>
            {readOnly&&!result.versions.length&&<p className="hint">{uiText("No saved versions")}</p>}
            {result.changed && !readOnly && (
              <div className="tile-meta">
                <small>
                  {result.versions.length
                    ? 'This design has changed.'
                    : 'Keep a copy of this design before making changes.'}
                </small>
                <button
                  className="secondary"
                  disabled={action.busy}
                  onClick={() => apply({ ...ref, action: 'save', expected: result.revision })}
                >
                  Save version
                </button>
              </div>
            )}
            {preview && (
              <>
                <div className="tile-document">
                  {preview.data?.cards.length?<NativeTile data={preview.data} full/>:<iframe
                    title={'Version ' + preview.number + ' preview'}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    srcDoc={themedPage(preview.page, pageStyle(preview.page, theme))}
                  />}
                </div>
                <div className="tile-meta">
                  <small>{uiText("Version")} {preview.number} · Restoring will replace the tile’s data too.</small>
                  <button className="secondary" disabled={action.busy} onClick={() => show(undefined)}>
                    {uiText("Hide preview")}
                  </button>
                  {!readOnly&&<button
                    className="primary"
                    disabled={action.busy}
                    onClick={() =>
                      apply({
                        ...ref,
                        action: 'restore',
                        number: preview.number,
                        digest: preview.digest,
                        expected: result.revision,
                      })
                    }
                  >
                    {uiText("Restore version…")}
                  </button>}
                </div>
              </>
            )}
            {[...result.versions]
              .sort((a, b) => b.number - a.number)
              .map((v) => (
                <button
                  key={v.number}
                  className="tile-version"
                  aria-pressed={preview?.number === v.number}
                  disabled={action.busy}
                  onClick={() =>
                    apply({ ...ref, action: 'preview', number: v.number, expected: result.revision })
                  }
                >
                  <History size={16} />
                  <div>
                    {uiText("Version")} {v.number}
                    {v.number === result.current && !result.changed ? ' · Current' : ''}
                    <small>
                      {new Date(v.at * 1000).toLocaleString()}
                      {versionWords(v) && ' · ' + versionWords(v)}
                    </small>
                  </div>
                </button>
              ))}
          </>
        )}
      </div>
    </Dialog>
  )
}

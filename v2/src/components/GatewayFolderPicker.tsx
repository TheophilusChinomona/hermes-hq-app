import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CornerLeftUp, Folder } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorText } from '../shared/identity'
import type { ProjectFolderPage, ProjectFolderRequest } from '../shared/types'
import { Dialog, Row, Section, Spinner } from './ui'

type Step = { action: 'start'; from?: string } | { action: 'open'; name: string } | { action: 'up' | 'retry' }

// Browse the folders on a remote gateway's computer. This Mac's own file
// picker cannot show them.
export function GatewayFolderPicker({
  profile,
  from,
  choose,
  close,
}: {
  profile: string
  from?: string
  choose: (page: ProjectFolderPage) => void
  close: () => void
}) {
  const [page, show] = useState<ProjectFolderPage>()
  const [busy, wait] = useState(true)
  const [error, fail] = useState('')
  const visit = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  async function run(request: ProjectFolderRequest) {
    const mine = ++visit.current
    wait(true)
    fail('')
    try {
      const next = await window.hq.call('projectFolder', request)
      if (mine !== visit.current) return
      show(next)
      return next
    } catch (e) {
      if (mine === visit.current) fail(errorText(e))
    } finally {
      if (mine === visit.current) wait(false)
    }
  }
  function go(step: Step) {
    if (step.action === 'start' || !page) return void run({ profile, action: 'start', from })
    void run({ profile, grant: page.grant, ...step }).then((next) => {
      if (next) list.current?.querySelector<HTMLElement>('.row')?.focus()
    })
  }
  async function use() {
    const next = page && (await run({ profile, grant: page.grant, action: 'use' }))
    if (!next || next.error) return
    flushSync(close)
    choose(next)
  }
  useEffect(() => {
    go({ action: 'start' })
    return () => {
      visit.current++
    }
  }, [profile])
  const reason = error || page?.error
  return (
    <Dialog
      header
      onClose={close}
      label={uiText('Choose folder')}
      footer={
        <>
          <button className="secondary" onClick={close}>
            {uiText('Cancel')}
          </button>
          <button
            className="primary ellipsis"
            disabled={busy || !page || !!reason}
            onClick={() => void use()}
          >
            {page ? uiText('Use') + ' “' + page.name + '”' : uiText('Use folder')}
          </button>
        </>
      }
    >
      <div className="dialog-body move-list folder-picker" ref={list} aria-busy={busy}>
        <p>{uiText('Folders on the gateway’s computer.')}</p>
        <Section title={page && <span title={page.path}>{page.shown}</span>} action={busy && <Spinner />}>
          {page?.up !== undefined && (
            <Row icon={CornerLeftUp} right={<></>} action={() => go({ action: 'up' })}>
              {page.up ? uiText('Up to') + ' ' + page.up : uiText('Up')}
            </Row>
          )}
          {reason ? (
            <Row
              right={
                <button className="secondary" disabled={busy} onClick={() => go({ action: 'retry' })}>
                  {uiText('Retry')}
                </button>
              }
            >
              <span role="alert">{uiText(reason)}</span>
            </Row>
          ) : (
            page?.folders.map((name) => (
              <Row key={name} icon={Folder} action={() => go({ action: 'open', name })}>
                {name}
              </Row>
            ))
          )}
          {page && !reason && !page.folders.length && <Row>{uiText('No folders in here.')}</Row>}
          {!page && busy && <Row>{uiText('Loading…')}</Row>}
        </Section>
      </div>
    </Dialog>
  )
}

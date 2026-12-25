import { absoluteFolder, folderName } from '../shared/folderPath'
import { thisComputer } from '../shared/computer'
import { useEffect, useState } from 'react'
import { Copy, GitBranch, RefreshCw } from 'lucide-react'
import { uiText } from '../shared/localization'
import { string, record } from '../shared/identity'
import { checkoutWords } from '../shared/checkout'
import { projectDirectory } from '../shared/projectChats'
import type { SavedProject } from '../shared/sessionProjects'
import type { Bot } from '../shared/types'
import { useHQ } from '../store'
import { offVisibilityChange, onVisibilityChange, windowHidden } from '../windowVisibility'
import { projectBots } from './ProjectPage'
import { useGatewayScope } from './sessionDirectory'
import { Button, copy, Dialog, Row, Section, useResource } from './ui'

/** The line under an open project's name: its folder and, on a coding project, the branch and what changed. */
export function ProjectFolder({
  project,
  coding,
  visible,
  bots,
  linked,
  refresh,
}: {
  project: SavedProject
  coding: boolean
  visible: boolean
  bots: Bot[]
  linked?: string
  refresh: () => void
}) {
  const { key, name, suffix, holders } = project
  const scope = useGatewayScope()
  const online = useHQ((s) => s.status === 'online')
  const gateway = useHQ((s) => s.host?.gatewayName || uiText(thisComputer(s.host?.platform)))
  const saved = useHQ((s) => string(record(s.prefs.sessionPrefs.projectBots)[key]))
  const [open, show] = useState(false)
  // Only a Bot whose own project is this folder may read it.
  const owner = holders.find(({ item }) => projectDirectory(item) === key)?.profile
  const on = coding && online && visible && !!owner && key !== '/'
  // The last answer stays up while a newer one loads, but never for another folder or gateway.
  const about = JSON.stringify([scope, owner, key])
  const status = useResource(
    async () =>
      on
        ? { about, checkout: await window.hq.call('projectCheckout', { profile: owner, project: key }) }
        : undefined,
    [about, on],
    true,
  )
  const checkout = on && !status.error && status.value?.about === about ? status.value.checkout : undefined
  const { reload } = status
  useEffect(() => {
    if (!on) return
    const update = () => {
      if (!windowHidden()) reload()
    }
    onVisibilityChange(update)
    return () => offVisibilityChange(update)
  }, [on, reload])
  if (!absoluteFolder(key)) return null
  const { details, brief } = checkout ? checkoutWords(checkout, uiText) : { details: [], brief: undefined }
  const branch = checkout && (checkout.detached ? uiText(checkout.branch) : checkout.branch)
  const folder = suffix ?? folderName(key)
  const { choice } = projectBots(project, bots, saved)
  const botName = (id: string) => bots.find((bot) => bot.id === id)?.name ?? '@' + id
  return (
    <>
      <button
        type="button"
        className="project-folder"
        title={key}
        onClick={() => show(true)}
        aria-label={[
          uiText('Working folder') + ' ' + key,
          branch && uiText('Branch') + ' ' + branch,
          ...details,
        ]
          .filter(Boolean)
          .join(', ')}
      >
        <span className="ellipsis">{folder}</span>
        {branch && (
          <>
            <GitBranch size={12} aria-hidden="true" />
            <span className="ellipsis">{branch}</span>
          </>
        )}
        {brief && <span>· {brief}</span>}
      </button>
      {open && (
        <Dialog header className="project-details" label={name} onClose={() => show(false)}>
          <div className="dialog-body">
            <Section>
              <Row detail={gateway}>{uiText('Gateway')}</Row>
              <Row detail={<span className="project-path">{key}</span>}>{uiText('Working folder')}</Row>
              {on && (
                <Row
                  detail={
                    checkout
                      ? [branch, ...details].join(' · ')
                      : uiText(status.loading ? 'Checking Git…' : 'Git status unavailable')
                  }
                  right={
                    <Button
                      plain
                      size={16}
                      icon={RefreshCw}
                      label={uiText('Refresh project status')}
                      disabled={status.loading}
                      onClick={() => {
                        reload()
                        refresh()
                      }}
                    />
                  }
                >
                  {uiText('Branch')}
                </Row>
              )}
              {on && checkout && (
                <Row
                  detail={
                    checkout.sha ? <code>{checkout.sha.slice(0, 8)}</code> : uiText('Commit unavailable')
                  }
                  right={
                    checkout.sha ? (
                      <Button
                        plain
                        size={16}
                        icon={Copy}
                        label={uiText('Copy commit') + ' ' + checkout.sha.slice(0, 8)}
                        onClick={() => void copy(checkout.sha!)}
                      />
                    ) : undefined
                  }
                >
                  {uiText('Commit')}
                </Row>
              )}
              {linked && linked !== key && (
                <Row detail={<span className="project-path">{linked}</span>}>
                  {uiText('Linked repository')}
                </Row>
              )}
              <Row detail={choice === 'ask' ? uiText('Ask every time') : botName(choice)}>
                {uiText('Default Bot')}
              </Row>
              <Row detail={holders.map(({ profile }) => botName(profile)).join(', ')}>
                {uiText('Bots in this project')}
              </Row>
            </Section>
          </div>
        </Dialog>
      )}
    </>
  )
}

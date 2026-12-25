import { absoluteFolder } from '../shared/folderPath'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Bookmark } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { errorText, record, string } from '../shared/identity'
import { projectLabel, type SavedProject } from '../shared/sessionProjects'
import type { Bot } from '../shared/types'
import { get, startDraft, useHQ } from '../store'
import { Face, faceSize } from './Face'
import { projectsChanged } from './SavedProjects'
import { saveView } from './SessionView'
import { Button, Dialog, Row, Section, Spinner } from './ui'

// Pick the Bot for a project's new chat. A Bot without the project gets it
// first, with the same name and folder, and then the chat starts.
export function ProjectStart({
  project,
  bots,
  adding,
  close,
}: {
  project: SavedProject
  bots: Bot[]
  adding?: string
  close: () => void
}) {
  const { key, holders } = project
  const saved = useHQ((s) => string(record(s.prefs.sessionPrefs.projectBots)[key]))
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const started = useRef(false)
  const own = bots.filter((bot) => holders.some((holder) => holder.profile === bot.id))
  // Only a folder can be shared. A project without one stays with its Bot.
  const others = absoluteFolder(key) ? bots.filter((bot) => !own.includes(bot)) : []
  async function start(profile: string) {
    if (busy) return
    fail('')
    let item = holders.find((holder) => holder.profile === profile)?.item
    if (!item) {
      wait(profile)
      try {
        item = await window.hq.call('createProject', { profile, name: holders[0].item.name, folder: key })
        projectsChanged()
      } catch (e) {
        fail(uiText('Couldn’t start a new chat.') + ' ' + uiText(errorText(e)))
        return wait('')
      }
    }
    flushSync(close)
    startDraft(profile, '', { id: item.id, name: item.name, key }, true)
  }
  useEffect(() => {
    if (!adding || started.current) return
    started.current = true
    void start(adding)
  }, [])
  const row = (bot: Bot) => (
    <div className="project-pick" key={bot.id}>
      <Row
        leading={<Face bot={bot} size={faceSize.inline} still />}
        action={() => void start(bot.id)}
        right={busy === bot.id ? <Spinner /> : saved === bot.id ? <small>{uiText('Default')}</small> : <></>}
        detail={busy === bot.id ? uiText('Adding project…') : undefined}
      >
        {bot.name}
      </Row>
      {saved !== bot.id && (
        <Button
          plain
          size={15}
          icon={Bookmark}
          label={uiText('Make default') + ': ' + bot.name}
          onClick={() =>
            saveView({ projectBots: { ...record(get().prefs.sessionPrefs.projectBots), [key]: bot.id } })
          }
        />
      )}
    </div>
  )
  return (
    <Dialog
      header
      onClose={() => {
        if (!busy) close()
      }}
      label={uiText('New chat')}
    >
      <div className="dialog-body move-list project-picks" aria-busy={!!busy}>
        {error && (
          <p role="alert" className="error">
            {errorWords(error)}
          </p>
        )}
        {own.length > 0 && (
          <Section title={uiText('In') + ' ' + projectLabel(project)}>{own.map(row)}</Section>
        )}
        {others.length > 0 && (
          <>
            <Section title={uiText('Other Bots')}>{others.map(row)}</Section>
            <p>{uiText('The Bot gets this project first, with the same name and folder.')}</p>
          </>
        )}
      </div>
    </Dialog>
  )
}

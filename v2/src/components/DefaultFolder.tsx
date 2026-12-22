import { uiText } from '../shared/localization'
import { useState } from 'react'
import { get, pref, toast, useHQ } from '../store'
import { isRemote } from '../shared/availability'
import { folderHint, folderKey, rememberFolder } from '../shared/folderPreferences'
import { Feedback, Row, Select, useResource } from './ui'
import type { Bot } from '../shared/types'

export function DefaultFolder({ bot }: { bot: Bot }) {
  const [scope, select] = useState('default')
  const canChoose = bot.id !== 'default' && !bot.members
  const profile = canChoose && scope === bot.id ? bot.id : 'default'
  return (
    <>
      {canChoose && (
        <Row
          right={
            <Select
              label={uiText("Project folder for")}
              value={profile}
              options={[
                ['default', uiText("All Bots")],
                [bot.id, bot.name],
              ]}
              change={select}
            />
          }
        >
          {uiText("Project folder for")}
        </Row>
      )}
      <FolderChoice key={profile} profile={profile} />
    </>
  )
}
function FolderChoice({ profile }: { profile: string }) {
  const remote = useHQ((s) => isRemote(s.host))
  const field = folderKey('project', profile)
  const suggested = useHQ((s) => folderHint(s.prefs.appearance[field]))
  const saved = useResource(() => window.hq.call('defaultFolder', { action: 'read', profile }), [profile])
  const [path, type] = useState<string>()
  const [busy, wait] = useState(false)
  const review = !!suggested && suggested !== saved.value
  async function change(action: 'choose' | 'clear') {
    if (busy) return
    wait(true)
    try {
      const result = await window.hq.call('defaultFolder', { action, path: path ?? suggested, profile })
      if (result === undefined) return
      pref({ appearance: rememberFolder(get().prefs.appearance, field, result) })
      type(undefined)
      saved.reloadWith(result)
    } catch (e) {
      toast(e)
    } finally {
      wait(false)
    }
  }
  const hint =
    profile === 'default'
      ? 'New chats use the Bot’s working folder. Explicit projects take priority.'
      : 'New chats use the All Bots folder unless you choose one here.'
  return (
    <>
      <Row
        detail={saved.value || hint}
        right={
          <button
            className="secondary"
            aria-label={remote ? 'Save folder' : uiText("Default project folder")}
            disabled={busy || saved.loading || (remote && !(path ?? suggested).trim())}
            onClick={() => void change('choose')}
          >
            {remote ? 'Save folder' : 'Choose folder…'}
          </button>
        }
      >
        {uiText("Default project folder")}
      </Row>
      {review && <Row detail={suggested}>{uiText("Confirm this folder on this Mac before using it")}</Row>}
      {remote && (
        <Row
          right={
            <input
              className="field"
              aria-label={uiText("Default project folder")}
              placeholder="/path/to/project"
              value={path ?? suggested}
              onChange={(e) => type(e.target.value)}
            />
          }
        >
          {uiText("Gateway folder")}
        </Row>
      )}
      {saved.error && <Feedback loading={false} error={saved.error} reload={saved.reload} />}
      {(saved.value || saved.error || review) && (
        <Row action={() => void change('clear')}>{uiText("Clear default project folder")}</Row>
      )}
    </>
  )
}

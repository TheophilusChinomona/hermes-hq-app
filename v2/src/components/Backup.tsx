import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useRef, useState } from 'react'
import { Download, Upload, RotateCcw } from 'lucide-react'
import {
  backupDefaults,
  backupLimit,
  chooseBackup,
  readBackup,
  writeBackup,
  type BackupPreview,
  type Group,
} from '../shared/backup'
import { get, pref, toast } from '../store'
import { dictationShortcut } from '../shared/dictationShortcut'
import { destinations } from '../workspace'
import { workspaceEntries } from '../shared/rail'
import { railItem } from '../rail'
import { Dialog, Row, Section, Toggle } from './ui'
import { errorText } from '../shared/identity'

const tools = workspaceEntries.map((n) => n.id)
const groups: Group[] = ['appearance', 'layout', 'destinations', 'shortcut']
const labels = { appearance: 'Appearance', layout: 'Layout', destinations: 'Pinned destinations', shortcut: 'Dictation shortcut' }
function summary(group: Group, preview: BackupPreview) {
  const value = preview[group] ?? {}
  if (group === 'shortcut') return dictationShortcut(value.dictationKey, true)?.display || 'Off'
  if (group === 'destinations') {
    return [
      value.workspacePins &&
        'HQ Bot · ' + (value.workspacePins.map((id) => destinations[id].label).join(', ') || 'No pins'),
      value.nativePins &&
        'Tools · ' + (value.nativePins.map((id) => railItem(id).label).join(', ') || 'No pins'),
      value.unavailablePins?.length &&
        value.unavailablePins.length + ' unavailable pinned destinations kept inactive',
    ]
      .filter(Boolean)
      .join(' • ')
  }
  const names: Record<string, string> = {
    theme: 'Theme',
    accent: 'Accent',
    showSteps: 'Tool steps',
    toolLayout: 'Live tool calls',
    keepSteps: 'Completed steps',
    richCards: 'Result cards',
    linkPreviews: 'Link previews',
    openLinksIn: 'Open links in',
    fileChanges: 'File changes',
    readableThoughts: 'Thinking summaries',
    compact: 'Compact sidebar',
    inspector: 'Details pane',
    sidebarWidth: 'Sidebar',
    infoWidth: 'Details width',
    browserWidth: 'Browser width',
  }
  return Object.entries(value)
    .map(
      ([key, v]) =>
        names[key] +
        ' ' +
        (typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'number' ? Math.round(v) + ' px' : v),
    )
    .join(' · ')
}
export function Backup() {
  const [open, show] = useState(false)
  const [preview, setPreview] = useState<BackupPreview>()
  const [selected, select] = useState<Group[]>([])
  const [reset, restore] = useState(false)
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  function clear() {
    setPreview(undefined)
    fail('')
    restore(false)
  }
  function review(text: string, reset: boolean) {
    const values = readBackup(text, tools)
    // Activating a microphone shortcut always requires an explicit choice.
    select(groups.filter((k) => k !== 'shortcut' && Object.keys(values[k]).length))
    setPreview(values)
    restore(reset)
  }
  async function run(action: () => void | Promise<void>) {
    if (busy) return
    wait(true)
    fail('')
    try {
      await action()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  const close = () => {
    if (!busy) {
      clear()
      show(false)
    }
  }
  return (
    <>
      <Row action={() => show(true)} detail={uiText("Export, import or reset these preferences on this Mac.")}>
        Back up appearance, layout and pins
      </Row>
      {open && (
        <Dialog
          label={uiText("Backup")}
          header
          onClose={close}
          footer={
            preview ? (
              <>
                <button className="secondary" disabled={busy} onClick={clear}>
                  {uiText("Cancel")}
                </button>
                <button
                  className={reset ? 'secondary danger' : 'primary'}
                  disabled={busy || !selected.length}
                  onClick={() =>
                    void run(() => {
                      pref(chooseBackup(get().prefs, preview, selected))
                      clear()
                      show(false)
                    })
                  }
                >
                  {reset ? 'Reset selected' : 'Apply selected'}
                </button>
              </>
            ) : undefined
          }
        >
          <div className="dialog-body">
            <p className="hint">
              {computerWords('Only local preferences on this Mac are included. Bots, chats, files, prompts, credentials and permissions stay as they are.')}
            </p>
            {preview ? (
              <Section title={reset ? 'Review defaults' : uiText("Review import")}>
                {groups
                  .filter((k) => Object.keys(preview[k] ?? {}).length && (k !== 'shortcut' || get().host?.platform === 'darwin'))
                  .map((k) => (
                    <Row
                      key={k}
                      detail={summary(k, preview)}
                      right={
                        <Toggle
                          label={labels[k]}
                          on={selected.includes(k)}
                          change={(on) => select(on ? [...selected, k] : selected.filter((v) => v !== k))}
                        />
                      }
                    >
                      {labels[k]}
                    </Row>
                  ))}
              </Section>
            ) : (
              <Section title={uiText("Local settings")}>
                <Row
                  icon={Download}
                  action={() =>
                    void run(async () => {
                      if (
                        await window.hq.call('export', {
                          name: 'HQ Bot settings.json',
                          content: writeBackup(get().prefs, tools),
                        })
                      )
                        toast('Settings exported.')
                    })
                  }
                >
                  Export settings
                </Row>
                <Row
                  icon={Upload}
                  action={() => {
                    if (!busy) file.current?.click()
                  }}
                  detail={uiText("Choose an HQ Bot backup or a JSON list of HQ destination IDs.")}
                >
                  {uiText("Import settings")}
                </Row>
                <input
                  hidden
                  type="file"
                  aria-label={uiText("Settings file")}
                  accept=".json,application/json"
                  ref={file}
                  onChange={(e) => {
                    const chosen = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    if (chosen)
                      void run(async () => {
                        if (chosen.size > backupLimit)
                          throw new Error('Choose a settings file no larger than 64 KB.')
                        review(await chosen.text(), false)
                      })
                  }}
                />
                <Row
                  icon={RotateCcw}
                  action={() => void run(() => review(writeBackup(backupDefaults, tools), true))}
                >
                  Reset local settings
                </Row>
              </Section>
            )}
            {preview && (
              <p className="hint">
                Only selected settings will be replaced.{' '}
                {preview.ignored ? preview.ignored + ' unsupported fields will be skipped.' : ''}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {errorWords(error)}
              </p>
            )}
            {busy && (
              <p className="hint" role="status">
                {uiText("Working…")}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}

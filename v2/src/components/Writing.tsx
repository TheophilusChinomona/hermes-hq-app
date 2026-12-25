import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, MoreHorizontal, Pencil, Plus, Star, TextCursorInput, Trash2 } from 'lucide-react'
import {
  current,
  discardFailed,
  get,
  guardWorkspace,
  modal,
  navigate,
  pref,
  selectBot,
  restoreSend,
  setDraft,
  startDraft,
  toast,
  useHQ,
  type Preferences,
} from '../store'
import type { RecoveryItem } from '../shared/types'
import { deletePrompt, inOrder, movePrompt, promptTitle, restorePrompt, storePrompt, type DeletedPrompt } from '../shared/promptLibrary'
import { anchor, Button, Dialog, Feedback, keyboardContext, Menu, menuGroups, Section, Row, copy, useResource, type Action, type MenuPoint } from './ui'
import './sessions.css'
import './writing.css'

type Snippet = Preferences['snippets'][number]

export function Snippets() {
  const snippets = useHQ((s) => s.prefs.snippets)
  const [query, search] = useState('')
  const [edit, change] = useState<Snippet>()
  const [confirm, ask] = useState<'discard' | 'remove'>()
  const [menu, openMenu] = useState<{ id: string; at: MenuPoint }>()
  const [gone, offerUndo] = useState<DeletedPrompt>()
  const [dragged, drag] = useState<string>()
  const [over, hover] = useState<string>()
  useEffect(() => {
    if (!gone) return
    const timer = setTimeout(() => offerUndo(undefined), 8000)
    return () => clearTimeout(timer)
  }, [gone])
  const previous = snippets.find((r) => r.id === edit?.id)
  const dirty = edit && (edit.text !== (previous?.text || '') || edit.title !== (previous?.title || ''))
  const back = () => {
    if (confirm) return ask(undefined)
    if (!edit) return modal()
    if (dirty) return ask('discard')
    change(undefined)
  }
  function insert(text: string) {
    const key = get().key
    guardWorkspace(() => {
      if (get().key !== key) return toast('Choose the destination conversation again.')
      const t = current()
      if (!t || t.readonly || t.submitting || t.prompts.length)
        return toast('The current conversation can’t accept a draft right now.')
      navigate('chat')
      setDraft([t.draft, text].filter(Boolean).join('\n\n'), key)
    })
  }
  const ordered = inOrder(snippets)
  const visible = ordered.filter((s) => (s.title + ' ' + s.text).toLowerCase().includes(query.trim().toLowerCase()))
  function remove(id: string) {
    const next = deletePrompt(get().prefs.snippets, id)
    if (!next.gone) return
    pref({ snippets: next.list })
    offerUndo(next.gone)
  }
  const place = (id: string, target?: string) => {
    if (target) pref({ snippets: movePrompt(get().prefs.snippets, id, target) })
  }
  const lane = (id: string) => {
    const mine = ordered.filter((s) => !!s.favorite === !!ordered.find((r) => r.id === id)?.favorite)
    const index = mine.findIndex((s) => s.id === id)
    return { above: mine[index - 1]?.id, below: mine[index + 1]?.id }
  }
  function actions(id: string): Action[] {
    const s = snippets.find((r) => r.id === id)
    if (!s) return []
    const { above, below } = lane(id)
    return menuGroups(
      [
        { label: uiText('Put in Message Box'), icon: TextCursorInput, action: () => insert(s.text) },
        { label: uiText('Edit…'), icon: Pencil, action: () => change(s) },
        { label: uiText('Copy'), icon: Copy, action: () => void copy(s.text) },
      ],
      // Moving a prompt past ones a search hides would look like nothing happened.
      query ? [] : [
        { label: uiText('Move up'), icon: ArrowUp, disabled: !above, action: () => place(id, above) },
        { label: uiText('Move down'), icon: ArrowDown, disabled: !below, action: () => place(id, below) },
      ],
      [{ label: uiText('Delete'), icon: Trash2, danger: true, action: () => remove(id) }],
    )
  }
  function save() {
    if (!edit?.text.trim()) return
    pref({ snippets: storePrompt(get().prefs.snippets, { ...edit, updated:Date.now(),title: edit.title.trim() }) })
    change(undefined)
    search('')
  }
  return (
    <Dialog
      label={edit ? (previous ? 'Edit prompt' : 'New prompt') : uiText("Prompt library")}
      header
      onClose={back}
      footer={
        confirm ? (
          <>
            <button className="secondary" onClick={() => ask(undefined)} data-focus>
              {uiText("Keep editing")}
            </button>
            <button
              className="primary"
              onClick={() => {
                if (confirm === 'remove' && edit) remove(edit.id)
                ask(undefined)
                change(undefined)
              }}
            >
              {confirm === 'remove' ? uiText("Delete prompt") : uiText("Discard changes")}
            </button>
          </>
        ) : edit ? (
          <>
            {previous && <Button label={uiText("Delete prompt")} icon={Trash2} onClick={() => ask('remove')} />}
            <button className="secondary" onClick={back}>
              {uiText("Cancel")}
            </button>
            <button className="primary" disabled={!edit.text.trim()} onClick={save}>
              Save prompt
            </button>
          </>
        ) : (
          <>
            <button
              className="secondary"
              disabled={!current()?.draft.trim()}
              onClick={() => change({ id: crypto.randomUUID(), text: current().draft, title: '' })}
            >
              Use current draft
            </button>
            <button
              className="primary"
              onClick={() => change({ id: crypto.randomUUID(), text: '', title: '' })}
            >
              <Plus size={16} /> New prompt
            </button>
          </>
        )
      }
    >
      <div className="dialog-body writing-view">
        {confirm ? (
          <p role="alert">
            {confirm === 'remove'
              ? computerWords('Delete this saved prompt from this Mac?')
              : 'Discard your changes to this prompt?'}
          </p>
        ) : edit ? (
          <>
            <label>
              {uiText("Name")}
              <input
                autoFocus
                className="field"
                maxLength={100}
                value={edit.title}
                onChange={(e) => change({ ...edit, title: e.target.value })}
              />
            </label>
            <label>
              Prompt or slash command
              <textarea
                className="field"
                rows={7}
                value={edit.text}
                onChange={(e) => change({ ...edit, text: e.target.value })}
              />
            </label>
            <p className="hint">{uiText("Saved on this Mac. Keep passwords and private keys out of prompts.")}</p>
          </>
        ) : (
          <>
            <input
              className="field"
              type="search"
              placeholder={uiText("Search prompts")}
              aria-label={uiText("Search prompts")}
              data-focus
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <p className="hint">{uiText("Choose a prompt to add it to your draft for review.")}</p>
            {!visible.length && (
              <p>
                {query ? 'No matching prompts.' : 'Save a prompt or a slash command to reuse it in any chat.'}
              </p>
            )}
            {!!visible.length && (
              <Section>
                {visible.map((s) => {
                  const title = promptTitle(s)
                  const from = visible.findIndex((r) => r.id === dragged)
                  const same = from >= 0 && !!visible[from].favorite === !!s.favorite
                  return <div
                    className="prompt-row"
                    key={s.id}
                    draggable={!query}
                    data-drop={over === s.id && same && dragged !== s.id ? (from < visible.indexOf(s) ? 'after' : 'before') : undefined}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-hq-prompt', s.id)
                      e.dataTransfer.effectAllowed = 'move'
                      drag(s.id)
                    }}
                    onDragOver={(e) => { if (same) { e.preventDefault(); hover(s.id) } }}
                    onDragEnd={() => { drag(undefined); hover(undefined) }}
                    onDrop={(e) => {
                      if (same) { e.preventDefault(); place(dragged!, s.id) }
                      drag(undefined)
                      hover(undefined)
                    }}
                  >
                  <Row
                    right={
                      <>
                        <Button
                          icon={Star}
                          size={16}
                          label={'Favorite ' + title}
                          aria-pressed={!!s.favorite}
                          onClick={() =>
                            pref({
                              snippets: snippets.map((r) =>
                                r.id === s.id ? { ...s, favorite: !s.favorite } : r,
                              ),
                            })
                          }
                        />
                        <Button icon={Pencil} size={16} label={'Edit ' + title} onClick={() => change(s)} />
                        <Button icon={MoreHorizontal} size={16} label={uiText('Actions for %@').replace('%@', () => title)} aria-haspopup="menu"
                          aria-expanded={menu?.id === s.id} onClick={(e) => openMenu({ id: s.id, at: anchor(e, false, true) })} />
                      </>
                    }
                  >
                    <button
                      className="snippet-choice"
                      aria-label={'Insert ' + title}
                      onClick={() => insert(s.text)}
                      onKeyDown={keyboardContext}
                      onContextMenu={(e) => { e.preventDefault(); openMenu({ id: s.id, at: { x: e.clientX, y: e.clientY } }) }}
                    >
                      <span className="ellipsis">{title}</span>
                      <small className="ellipsis">{s.text}</small>
                    </button>
                  </Row>
                  </div>
                })}
              </Section>
            )}
          </>
        )}
      </div>
      {menu && <Menu at={menu.at} items={actions(menu.id)} close={() => openMenu(undefined)} />}
      {gone && (
        <div className="toast session-undo" role="status">
          <span>{uiText('Deleted “%@”').replace('%@', () => promptTitle(gone.prompt))}</span>
          <button className="secondary" onClick={() => {
            pref({ snippets: restorePrompt(get().prefs.snippets, gone) })
            offerUndo(undefined)
          }}>{uiText('Undo')}</button>
        </div>
      )}
    </Dialog>
  )
}

export function RecoveryView() {
  const rows = useResource(() => window.hq.call('recoveryList', undefined), [])
  const [pending, wait] = useState(false)
  const [remove, confirm] = useState<string>()
  const bots = useHQ((s) => s.bots)
  const handle = async (row: RecoveryItem, action: 'check' | 'remove') => {
    wait(true)
    try {
      if (action === 'check') {
        if ((await window.hq.call('recoveryCheck', { profile: row.profile, id: row.id })) !== 'accepted') {
          toast('Still unconfirmed. Check the original chat before resending.')
          return
        }
        toast('Hermes accepted this message.')
      } else await window.hq.call('recoveryRemove', { id: row.id, profile: row.profile })
      if (action === 'check')
        for (const [key, t] of Object.entries(get().threads)) {
          if (
            t.profile === row.profile &&
            t.rows.some((m) => m.id === row.id && ['failed', 'unknown'].includes(m.delivery || ''))
          )
            discardFailed(row.id, key)
        }
      confirm(undefined)
      rows.reload()
    } catch (e) {
      toast(e)
    } finally {
      wait(false)
    }
  }
  async function open(row: RecoveryItem) {
    if (get().recording) return toast('Finish your recording before switching chats.')
    if (get().workEdit) return guardWorkspace(() => void open(row))
    wait(true)
    try{
      if(row.sid)await selectBot(row.profile,row.profile.startsWith('room:')?undefined:row.sid,true)
      if(row.cardSource)return toast('Check the card and delivery status in this conversation.')
      const found=(await window.hq.call('recoveryList',undefined)).find(v=>v.profile===row.profile&&v.id===row.id)
      if(!found)return toast('This message is no longer awaiting review.')
      const outgoing=await window.hq.call('recoveryDraft',{id:row.id,profile:row.profile})
      if(!row.sid&&!row.profile.startsWith('room:'))startDraft(row.profile,'',outgoing.project)
      const t=current()
      if(t?.profile!==row.profile||t.sid!==row.sid||t.error||t.readonly||t.submitting||t.cachedAt)return
      if(!restoreSend(get().key,outgoing,outgoing.files))return
      if(!outgoing.files.some(f=>f.missing))discardFailed(row.id,get().key)
      toast(outgoing.files.some(f=>f.missing)?'Replace or remove missing files before sending.':'Review this draft and the conversation before sending.')
    }catch(error){toast(error)}
    finally{wait(false)}
  }
  return (
    <Dialog label={uiText("Unconfirmed messages")} header>
      <div className="dialog-body writing-view">
        <p className="hint">
          An interrupted message may already have arrived. Check the conversation first. Nothing here is sent
          automatically.
        </p>
        <Feedback {...rows} />
        {rows.value?.length === 0 && <p>{uiText("No messages awaiting review.")}</p>}
        {rows.value?.map((row) => {
          const bot = bots.find((b) => b.id === row.profile)
          return (
            <Section key={row.id} title={bot?.name || row.profile}>
              <Row
                detail={new Date(row.time).toLocaleString()}
                right={
                  <Button
                    icon={Copy}
                    label={uiText("Copy message")}
                    disabled={!row.text}
                    onClick={() => void copy(row.text)}
                  />
                }
              >
                <span className="recovery-copy">{row.text}</span>
                {row.files.length > 0 && <small>Reattach {row.files.join(', ')}</small>}
              </Row>
              {remove === row.id ? (
                <>
                  <Row>{uiText("Remove this local recovery copy?")}</Row>
                  <Row action={() => confirm(undefined)}>{uiText("Keep copy")}</Row>
                  <Row action={() => !pending && void handle(row, 'remove')}>{uiText("Remove copy")}</Row>
                </>
              ) : (
                <>
                  {row.sid && (
                    <Row action={() => !pending && void handle(row, 'check')}>{uiText("Check delivery")}</Row>
                  )}
                  {bot && <Row action={() => !pending && void open(row)}>{uiText("Review in chat")}</Row>}
                  <Row action={() => confirm(row.id)}>{uiText("Dismiss")}</Row>
                </>
              )}
            </Section>
          )
        })}
      </div>
    </Dialog>
  )
}

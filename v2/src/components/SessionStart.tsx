import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ArrowUp, ChevronDown, Folder, FolderOpen, FolderPlus, MoreHorizontal, Pencil } from 'lucide-react'
import { mainBotProfile } from '../shared/identity'
import { projectKey } from '../shared/projectChats'
import type { Bot, Thread } from '../shared/types'
import { changeSessionDraft, modal, openAgent, openSessionDraft, pref, set, toast, useHQ } from '../store'
import { canStartChat } from '../shared/chatStarters'
import { localMainBot } from '../shared/mainBot'
import { setNewChatBot } from './ChatKeys'
import { Face } from './Face'
import { anchor, Button, Menu, type Action, type MenuPoint, useResource } from './ui'
import './sessionStart.css'

function SessionArt({ bots }: { bots: Bot[] }) {
  return (
    <span className="session-art" aria-hidden="true">
      <svg viewBox="0 0 420 130" fill="currentColor" className="session-stars">
        {[
          [139, 56, 0.78],
          [265, 27, 0.85],
          [283, 75, 0.49],
          [158, 97, 0.46],
        ].map(([x, y, s]) => (
          <path
            key={x}
            transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}
            d="M0-10C1.7-2.5 2.7-1.5 9 0 2.7 1.5 1.7 2.5 0 10-1.7 2.5-2.7 1.5-9 0-2.7-1.5-1.7-2.5 0-10Z"
          />
        ))}
        <circle cx="166" cy="26" r="2" opacity=".68" />
        <circle cx="112" cy="83" r="1.6" opacity=".5" />
        <circle cx="310" cy="48" r="2" opacity=".48" />
        <circle cx="253" cy="101" r="1.5" opacity=".58" />
      </svg>
      {bots.map((bot) => (
        <Face key={bot.id} bot={bot} size={112} />
      ))}
    </span>
  )
}

export function SessionHeading({ bot }: { bot?: Bot }) {
  const bots = useHQ((s) => s.bots)
  const main = useHQ(localMainBot)
  const available = bots.filter((b) => !b.members && !b.hidden)
  const key = useHQ((s) => s.key)
  const hide = useHQ((s) => s.prefs.hideChatIntro)
  const locked = useHQ((s) => !!s.recording || s.host?.readOnly)
  const [at, show] = useState<MenuPoint>()
  const name = bot?.name || 'Choose a Bot'
  return (
    <div className="session-heading">
      <h1>
        <button
          aria-label={bot ? (hide ? '' : 'Chat with ') + name + ' · Change Bot' : name}
          disabled={locked}
          data-session-bot
          aria-haspopup="menu"
          aria-expanded={!!at}
          onClick={(e) => show(at ? undefined : anchor(e))}
        >
          {!hide && <SessionArt bots={bot ? [bot] : available.slice(0, 3)} />}
          <span className="session-recipient">
            {bot && !hide && uiText("Chat with") + " "}
            <strong className="ellipsis">{name}</strong>
            <ChevronDown aria-hidden="true" />
          </span>
        </button>
      </h1>
      {at && (
        <Menu
          at={at}
          close={() => show(undefined)}
          items={available.map((b) => ({
            leading: <Face bot={b} size={24} />,
            label: b.name,
            detail: '@' + b.id,
            hint: b.id === main ? 'Main Bot' : undefined,
            choice: 'radio',
            checked: bot?.id === b.id,
            action: () => b.id !== bot?.id && changeSessionDraft(key, b.id),
          }))}
        />
      )}
    </div>
  )
}

export function SessionOptions({ bot, thread }: { bot?: Bot; thread?: Thread }) {
  const [at, show] = useState<MenuPoint>()
  const bots = useHQ((s) => s.bots)
  const prefs = useHQ((s) => s.prefs)
  const main = mainBotProfile(bots, prefs.newChatKey?.profile)
  const fallback = bot || bots.find((b) => b.id === mainBotProfile(bots))
  const nameable = useHQ((s) => s.host?.engine !== 'openclaw' && !s.host?.readOnly)
  const locked = useHQ((s) => !!s.recording || !!s.host?.readOnly)
  function choose(profile: string) {
    setNewChatBot(profile)
    if (
      thread &&
      (!canStartChat(thread) || thread.draftTitle || thread.draftProject || thread.modelOverride)
    ) {
      toast('Your new default will apply to the next chat.')
    } else if (profile && !thread) {
      changeSessionDraft(key, profile)
    } else if (!profile && thread) openSessionDraft()
  }
  const key = useHQ((s) => s.key)
  const items: Action[] = [
    {
      label: uiText("Show suggestions"),
      choice: 'checkbox',
      checked: !prefs.hideChatTips && !prefs.hideChatIntro,
      action: () =>
        pref(
          prefs.hideChatIntro
            ? { hideChatIntro: false, hideChatTips: false }
            : { hideChatTips: !prefs.hideChatTips },
        ),
    },
  ]
  if (fallback)
    items.push({
      label: 'Default to ' + fallback.name,
      choice: 'radio',
      checked: main === fallback.id,
      divider: true,
      disabled: locked,
      action: () => choose(fallback.id),
    })
  items.push({
    label: uiText("Ask Every Time"),
    checked: !main,
    choice: 'radio',
    disabled: locked,
    action: () => choose(''),
  })
  if (thread && nameable)
    items.push({
      label: thread.draftTitle ? uiText("Rename chat") : 'Name chat',
      icon: Pencil,
      divider: true,
      action: () => modal('renameChat'),
    })
  return (
    <>
      <Button
        plain
        icon={MoreHorizontal}
        label={uiText("New chat options")}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => show(at ? undefined : anchor(e, false, true))}
      />
      {at && <Menu at={at} items={items} close={() => show(undefined)} />}
    </>
  )
}

// Ask Every Time deliberately has no thread. Enter opens the chooser and
// the first choice stages the text for review in that Bot's real composer.
export function ChooseSessionBot() {
  const draft = useHQ((s) => s.sessionPrompt ?? '')
  const command = useHQ((s) => s.prefs.commandSend)
  const spellcheck = useHQ((s) => s.prefs.spellcheck)
  const locked = useHQ((s) => !!s.recording || !!s.host?.readOnly)
  const choose = () => {
    if (locked) return
    document.querySelector<HTMLButtonElement>('[data-session-bot]')?.click()
  }
  return (
    <main className="chat session-start" aria-label={uiText("New chat")}>
      <header className="chat-header window-drag">
        <div className="head-right">
          <SessionOptions />
        </div>
      </header>
      <div className="composer-dock">
        <SessionHeading />
        <div className="composer">
          <div className="compose-bar">
            <textarea
              id="composer"
              rows={2}
              placeholder={uiText("What would you like to work on?")}
              aria-label={uiText("Prompt")}
              spellCheck={spellcheck}
              disabled={locked}
              value={draft}
              onChange={(e) => set({ sessionPrompt: e.target.value })}
              onKeyDown={(e) => {
                if (
                  e.nativeEvent.isComposing ||
                  e.key !== 'Enter' ||
                  e.shiftKey ||
                  e.altKey ||
                  (command && !e.metaKey && !e.ctrlKey)
                )
                  return
                e.preventDefault()
                choose()
              }}
            />
            <Button className="send" icon={ArrowUp} label={uiText("Choose a Bot to continue")} disabled={locked} onClick={choose} />
          </div>
        </div>
      </div>
    </main>
  )
}

export function SessionProject({ thread }: { thread: Thread }) {
  const [at, show] = useState<MenuPoint>()
  const project = thread.draftProject
  const locked = useHQ((s) => !!s.recording)
  return (
    <>
      <button
        className="session-option"
        aria-label={project ? 'Choose project · ' + project.name : 'Choose project'}
        aria-haspopup="menu"
        aria-expanded={!!at}
        data-selected={!!project}
        disabled={locked}
        title={project?.name || 'Choose project'}
        onClick={(e) => show(at ? undefined : anchor(e, true))}
      >
        {project ? <FolderOpen size={17} /> : <Folder size={17} />}
        <span className="ellipsis">{project?.name || uiText("Project")}</span>
        <ChevronDown size={14} />
      </button>
      {at && <ProjectMenu thread={thread} at={at} close={() => show(undefined)} />}
    </>
  )
}

function ProjectMenu({ thread, at, close }: { thread: Thread; at: MenuPoint; close: () => void }) {
  const { profile, draftProject } = thread
  const key = useHQ((s) => s.key)
  const { value, loading, error } = useResource(() => window.hq.rpc(profile, 'projects.list', {}), [profile])
  const items: Action[] = [
    {
      label: uiText("No project"),
      icon: Folder,
      choice: 'radio',
      checked: !draftProject,
      action: () => changeSessionDraft(key, profile),
    },
  ]
  if (loading) items.push({ label: 'Loading projects…', disabled: true })
  if (error) items.push({ label: 'Couldn’t load projects. Reopen to retry.', disabled: true })
  for (const project of value?.projects ?? []) {
    if (project.archived) continue
    items.push({
      label: project.name,
      detail: project.primary_path ?? undefined,
      icon: FolderOpen,
      choice: 'radio',
      checked: project.id === draftProject?.id,
      action: () =>
        changeSessionDraft(key, profile, {
          id: project.id,
          name: project.name,
          key: projectKey(project, profile),
        }),
    })
  }
  items.push({
    label: uiText("New project"),
    icon: FolderPlus,
    divider: true,
    action: () => openAgent('projects', 'new', profile),
  })
  return <Menu at={at} items={items} close={close} />
}

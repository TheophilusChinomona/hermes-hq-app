import { useSyncExternalStore } from 'react'
import { Dialog } from './components/ui'
import { hasSessionDraft } from './sessionActions'
import { linkedBot, linkedProjects, type AppLink, type ProjectChoice } from './shared/appLinks'
import { canOpenWork, canUseMicrophone, isOpenClaw } from './shared/availability'
import { widgetKey } from './shared/tileWidgets'
import { errorText, keyFor } from './shared/identity'
import { readOnlyMessage } from './shared/readOnly'
import { uiText } from './shared/localization'
import { projectsChanged } from './components/SavedProjects'
import { openMarketEntry } from './marketLinks'
import {
  current,
  get,
  guardWorkspace,
  modal,
  navigate,
  newDraftKey,
  selectBot,
  set,
  startDraft,
  toast,
  useHQ,
} from './store'

type Question =
  | { kind: 'notice'; title: string; text: string }
  | { kind: 'talk'; profile: string; name: string }
  | { kind: 'project'; profile: string; message?: string; choices: ProjectChoice[] }
  | { kind: 'adopt'; profile: string; message?: string; choice: ProjectChoice }
let question: Question | undefined
const listeners = new Set<() => void>()
function ask(next?: Question) {
  question = next
  for (const tell of listeners) tell()
}
const watch = (tell: () => void) => {
  listeners.add(tell)
  return () => {
    listeners.delete(tell)
  }
}

const fill = (key: string, value: string) => uiText(key).replaceAll('%@', () => value)
const eligible = () => get().bots.filter((bot) => !bot.members && !bot.hidden)
const noBot = (name: string) => fill('HQ has no bot named “%@”.', name)
const newChatProblem = (text: string) =>
  ask({ kind: 'notice', title: uiText('Couldn’t Start a New Chat'), text })

async function openSession(sid: string) {
  const { active, host } = get()
  const bots = eligible()
    .map((bot) => bot.id)
    .sort((a, b) => Number(b === active) - Number(a === active))
  for (let at = 0; at < bots.length; at += 4) {
    const found = await Promise.all(
      bots.slice(at, at + 4).map((profile) =>
        window.hq.call('verifySession', { profile, sid }).then(
          (yes) => yes && profile,
          () => false as const,
        ),
      ),
    )
    // A different gateway or a new dialog replaced the place this link was opened from.
    if (get().host?.gatewayId !== host?.gatewayId || busy()) return
    const profile = found.find((id) => id)
    if (profile) return selectBot(profile, sid)
  }
  toast(uiText('Couldn’t find this chat on the gateway.'))
}

/** Tiles first, then the widget's tile over it. One that is gone leaves Tiles alone. */
async function openWidgetTile(key: string) {
  if (!canOpenWork(get().host, 'tiles')) return toast(uiText('That isn’t available on Mac yet.'))
  navigate('tiles')
  const gateway = get().host?.gatewayId
  const board = await window.hq.call('tiles', { action: 'list' }).catch(toast)
  const pin = board?.pins.find((row) => widgetKey(row.id) === key)
  if (pin && get().workspace?.page === 'tiles' && get().host?.gatewayId === gateway)
    set({ quickTile: pin.id })
}

function draft(profile: string, message = '', project?: ProjectChoice & { id: string }) {
  const key = newDraftKey(profile, project?.id)
  const old = get().threads[key]
  if (message && (hasSessionDraft(key, old) || old?.rows.length || old?.submitting))
    return newChatProblem(uiText('This Bot has an unsent new chat. Finish it first to keep both drafts.'))
  startDraft(profile, message, project && { id: project.id, name: project.name, key: project.key })
}

/** Another Bot's project joins this Bot only after the person agrees. */
function begin(profile: string, message: string | undefined, choice: ProjectChoice) {
  const { id } = choice
  if (id) return draft(profile, message, { ...choice, id })
  ask({ kind: 'adopt', profile, message, choice })
}

async function adopt(profile: string, message: string | undefined, choice: ProjectChoice) {
  const gateway = get().host?.gatewayId
  let id: string
  try {
    ;({ id } = await window.hq.call('createProject', { profile, name: choice.name, folder: choice.key }))
    projectsChanged()
  } catch (error) {
    return newChatProblem(uiText('Couldn’t start a new chat.') + ' ' + uiText(errorText(error)))
  }
  if (get().host?.gatewayId !== gateway) return
  if (busy()) return toast(uiText('Finish the open action, then open the link again.'))
  guardWorkspace(() => draft(profile, message, { ...choice, id }))
}

async function newChat(link: Extract<AppLink, { to: 'newChat' }>) {
  const bot = linkedBot(eligible(), link.bot)
  if (!bot) return newChatProblem(noBot(link.bot))
  if (!link.project) return draft(bot.id, link.message)
  const gateway = get().host?.gatewayId
  const unknown = uiText('Couldn’t identify that project. Open Sessions and choose its folder.')
  let choices: ProjectChoice[]
  try {
    if (isOpenClaw(get().host)) throw Error(unknown)
    const profiles = [
      bot.id,
      ...eligible()
        .map((row) => row.id)
        .filter((id) => id !== bot.id),
    ]
    const lists = []
    for (let at = 0; at < profiles.length; at += 4)
      lists.push(
        ...(await Promise.all(
          profiles.slice(at, at + 4).map((profile) =>
            window.hq.rpc(profile, 'projects.list', {}).then(
              ({ projects }) => ({ profile, projects }),
              (error) => {
                // Another Bot's list is a help. Without this Bot's own list the answer could be wrong.
                if (profile === bot.id) throw error
                return { profile, projects: [] }
              },
            ),
          ),
        )),
      )
    choices = linkedProjects(lists, bot.id, link.project)
  } catch (error) {
    return newChatProblem(errorText(error))
  }
  if (get().host?.gatewayId !== gateway || busy()) return
  // A link can only use a folder a Bot already has. It never adds a new one.
  if (!choices.length) return newChatProblem(unknown)
  if (choices.length > 1) return ask({ kind: 'project', profile: bot.id, message: link.message, choices })
  begin(bot.id, link.message, choices[0])
}

async function talk(profile: string) {
  await selectBot(profile)
  const { host, prefs, key, workspace, modal: page } = get()
  if (key !== keyFor(profile) || workspace || page || busy()) return
  if (!canUseMicrophone(host, prefs) || current().readonly)
    return toast(uiText('Enable voice input in the app and choose a writable chat.'))
  modal('voice')
}

function busy() {
  const { modal: page, gatewayOpen, recording, discardWork, guardBotInfoClose } = get()
  return (
    !!page ||
    !!gatewayOpen ||
    !!recording ||
    !!discardWork ||
    !!guardBotInfoClose ||
    !!question ||
    !!document.querySelector('dialog[open],:popover-open')
  )
}

function open(link: AppLink) {
  if (link.to === 'app') return
  if (link.to === 'phone') return toast(uiText('Open this call suggestion in your HQ chat.'))
  if (link.to === 'unavailable') return toast(uiText('That isn’t available on Mac yet.'))
  if (busy()) return toast(uiText('Finish the open action, then open the link again.'))
  if (link.to === 'page') return navigate(link.page)
  if (link.to === 'tile') return void openWidgetTile(link.key)
  if (link.to === 'task' || link.to === 'newTask') {
    if (!canOpenWork(get().host, 'tasks')) return toast(uiText('That isn’t available on Mac yet.'))
    if (link.to === 'task') return navigate('tasks', 'default', link.id)
    if (get().host?.readOnly) return toast(readOnlyMessage)
    return guardWorkspace(() => {
      navigate('tasks', 'default')
      const { workspace } = get()
      if (workspace?.page === 'tasks') set({ workspace: { ...workspace, newTask: true } })
    })
  }
  if (link.to === 'job') {
    const { host, bots } = get()
    if (!canOpenWork(host, 'jobs')) return toast(uiText('That isn’t available on Mac yet.'))
    const owner = bots.find((bot) => !bot.members && bot.id === link.profile)?.id
    return navigate('jobs', owner, link.id)
  }
  if (link.to === 'plugin' || link.to === 'skill') return openMarketEntry(link)
  if (link.to === 'talk') {
    const bot = linkedBot(eligible(), link.bot)
    if (!bot) return newChatProblem(noBot(link.bot))
    return ask({ kind: 'talk', profile: bot.id, name: bot.name })
  }
  guardWorkspace(() => void (link.to === 'session' ? openSession(link.sid) : newChat(link)).catch(toast))
}

/** Links wait for the Bots of this window, so a link that started HQ still finds its Bot by name. */
export function startAppLinks() {
  let waiting: AppLink[] = []
  const drain = () => {
    const { status, bots } = get()
    if (status !== 'online' || !bots.length || !waiting.length) return
    const next = waiting
    waiting = []
    next.forEach(open)
  }
  const stopEvents = window.hq.listen((event) => {
    if (event.kind !== 'appLink') return
    waiting = [...waiting, event.link].slice(-4)
    drain()
    if (waiting.length) toast(uiText('HQ will open the link when it reconnects.'))
  })
  const stopStore = useHQ.subscribe((state, old) => {
    if (state.status !== old.status || state.bots !== old.bots) drain()
  })
  return () => {
    stopEvents()
    stopStore()
  }
}

export function AppLinkDialog() {
  const open = useSyncExternalStore(watch, () => question)
  if (!open) return null
  const close = () => ask()
  if (open.kind === 'notice')
    return (
      <Dialog
        header
        label={open.title}
        className="work-discard"
        onClose={close}
        footer={
          <button className="primary" data-focus onClick={close}>
            {uiText('OK')}
          </button>
        }
      >
        <div className="dialog-body">{open.text}</div>
      </Dialog>
    )
  if (open.kind === 'talk')
    return (
      <Dialog
        header
        label={fill('Start voice conversation with %@?', open.name)}
        className="work-discard"
        onClose={close}
        footer={
          <>
            <button className="secondary" data-focus onClick={close}>
              {uiText('Cancel')}
            </button>
            <button
              className="primary"
              onClick={() => {
                close()
                guardWorkspace(() => void talk(open.profile).catch(toast))
              }}
            >
              {uiText('Start Talking')}
            </button>
          </>
        }
      >
        <div className="dialog-body">
          {fill(
            'A link asked to open your microphone and start a live voice conversation with %@.',
            open.name,
          )}
        </div>
      </Dialog>
    )
  if (open.kind === 'adopt') {
    const name = get().bots.find((bot) => bot.id === open.profile)?.name ?? open.profile
    return (
      <Dialog
        header
        label={fill('Add this project to %@?', name)}
        className="work-discard"
        onClose={close}
        footer={
          <>
            <button className="secondary" data-focus onClick={close}>
              {uiText('Cancel')}
            </button>
            <button
              className="primary"
              onClick={() => {
                close()
                void adopt(open.profile, open.message, open.choice).catch(toast)
              }}
            >
              {uiText('Add and Start Chat')}
            </button>
          </>
        }
      >
        <div className="dialog-body">
          <p>
            {open.choice.name}
            <br />
            <span className="muted">{open.choice.key}</span>
          </p>
          <p>{uiText('The Bot gets this project first, with the same name and folder.')}</p>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog
      header
      label={uiText('Choose a Project')}
      className="work-discard"
      onClose={close}
      footer={
        <button className="secondary" onClick={close}>
          {uiText('Cancel')}
        </button>
      }
    >
      <div className="dialog-body">
        <p>{uiText('Which folder should this chat use?')}</p>
        {open.choices.map((row, at) => (
          <button
            key={row.key}
            className="row"
            data-focus={at ? undefined : true}
            onClick={() => {
              close()
              begin(open.profile, open.message, row)
            }}
          >
            {row.folder ?? row.name}
          </button>
        ))}
      </div>
    </Dialog>
  )
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  Cpu,
  MessagesSquare,
  Pencil,
  Search,
  Shapes,
  Shuffle,
  TextQuote,
} from 'lucide-react'
import { matchWords } from '../shared/agent'
import { errorText } from '../shared/identity'
import type { LinkedInfo, LinkedProfileRequest } from '../shared/linkedProfile'
import { uiText } from '../shared/localization'
import { defaultHead, rollHead, type Head } from '../hq/heads/head'
import { headInk } from '../hq/heads/render'
import { set, useHQ } from '../store'
import { Face } from './Face'
import { FaceParts, FaceThemes } from './FaceChoices'
import { LinkedFace, openLinkedBot, openLinkedSource } from './LinkedBots'
import { Button, copy, Dialog, Feedback, Row, Section, Spinner, useResource } from './ui'

type Page = 'info' | 'edit' | 'face' | 'model' | 'instructions'
type Change = LinkedProfileRequest extends infer Q
  ? Q extends unknown
    ? Omit<Q, 'id' | 'profile'>
    : never
  : never
type Guard = { dirty: boolean; busy: boolean; question: string }
type PageProps = {
  info: LinkedInfo
  gateway: string
  profile: string
  call: (change: Change) => ReturnType<typeof request>
  guard: { current: Guard }
  back: () => void
  done: (info?: LinkedInfo) => void
  go: (page: Page) => void
  /** Closes this and does something else, after asking about unsaved changes. */
  exit: (action: () => void) => void
}
const titles: Record<Page, string> = {
  info: 'Bot Info',
  edit: 'Edit Bot',
  face: 'Edit Face',
  model: 'Default Model',
  instructions: 'Instructions',
}
const request = (q: LinkedProfileRequest) => window.hq.call('linkedProfile', q)

/** A linked Bot's info and editors. The Bot and everything saved here stay on its own gateway. */
export function LinkedProfile() {
  const open = useHQ((s) => s.linkedProfile)
  return open ? <Editor key={JSON.stringify([open.id, open.profile, open.page])} {...open} /> : null
}

function Editor({
  id,
  profile,
  page: first,
}: {
  id: string
  profile: string
  page: 'info' | 'edit' | 'face'
}) {
  const source = useHQ((s) => s.linkedBots?.find((row) => row.id === id))
  const bot = source?.bots.find((row) => row.profile === profile)
  const gateway = source?.name ?? ''
  const [pages, move] = useState<Page[]>([first])
  const page = pages[pages.length - 1]
  const guard = useRef<Guard>({ dirty: false, busy: false, question: '' })
  const [leaving, ask] = useState<() => void>()
  const details = useResource(
    async () => (await request({ id, profile, action: 'read' })).info!,
    [id, profile],
    true,
  )
  // Unlinked or removed here meanwhile: nothing on screen can be saved any more.
  const linked = !!bot
  function leave(action: () => void) {
    if (guard.current.busy) return
    if (guard.current.dirty) ask(() => action)
    else action()
  }
  function show(next: Page[]) {
    guard.current = { dirty: false, busy: false, question: '' }
    move(next)
  }
  const close = () => set({ linkedProfile: undefined })
  const up = () => (pages.length > 1 ? (show(pages.slice(0, -1)), details.reload()) : close())
  const info = details.value
  const Body = { info: Info, edit: Edit, face: FaceEditor, model: Model, instructions: Instructions }[page]
  return (
    <>
      {!linked || !info ? (
        <Dialog header label={uiText(titles[page])} onClose={close}>
          <div className="dialog-body">
            {linked ? (
              <Feedback {...details} />
            ) : (
              <p role="alert">{uiText('This link changed. Reopen the Bot from the list.')}</p>
            )}
          </div>
        </Dialog>
      ) : (
        <Body
          key={page}
          info={info}
          gateway={gateway}
          profile={profile}
          guard={guard}
          call={(change) => request({ ...change, id, profile } as LinkedProfileRequest)}
          back={() => leave(up)}
          exit={(action) =>
            leave(() => {
              close()
              action()
            })
          }
          go={(next) => leave(() => show([...pages, next]))}
          done={(saved) => {
            guard.current = { dirty: false, busy: false, question: '' }
            if (saved) details.reloadWith(saved)
            if (pages.length > 1) show(pages.slice(0, -1))
            else close()
          }}
        />
      )}
      {leaving && (
        <Dialog
          header
          label={guard.current.question}
          onClose={() => ask(undefined)}
          footer={
            <>
              <button className="secondary" data-focus onClick={() => ask(undefined)}>
                {uiText('Keep editing')}
              </button>
              <button
                className="secondary danger"
                onClick={() => {
                  ask(undefined)
                  leaving()
                }}
              >
                {uiText('Discard changes')}
              </button>
            </>
          }
        >
          <div className="dialog-body">{uiText('Your changes have not been saved.')}</div>
        </Dialog>
      )}
    </>
  )
}

/** Shared frame for the pages that save: Cancel, one button, and the reason a save did not happen. */
function Editing({
  page,
  guard,
  back,
  className,
  dirty,
  question,
  save,
  action,
  children,
  note,
  ready = true,
}: Pick<PageProps, 'guard' | 'back'> & {
  page: Page
  className?: string
  dirty: boolean
  question: string
  save: () => Promise<string | undefined | void>
  action?: string
  note?: ReactNode
  children: ReactNode
  ready?: boolean
}) {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  guard.current = { dirty, busy, question }
  async function run() {
    if (busy || !ready || !dirty) return
    wait(true)
    fail('')
    try {
      await save()
    } catch (e) {
      if (mounted.current) fail(errorText(e))
    } finally {
      if (mounted.current) wait(false)
    }
  }
  return (
    <Dialog
      header
      label={uiText(titles[page])}
      className={className}
      onClose={back}
      footer={
        <>
          {error ? (
            <p className="error" role="alert">
              {uiText(error)}
            </p>
          ) : (
            note
          )}
          <button className="secondary" disabled={busy} onClick={back}>
            {uiText('Cancel')}
          </button>
          <button className="primary" disabled={busy || !ready || !dirty} onClick={() => void run()}>
            {busy ? <Spinner /> : (action ?? uiText('Save'))}
          </button>
        </>
      }
    >
      <fieldset className="linked-page" disabled={busy}>
        {children}
      </fieldset>
    </Dialog>
  )
}

function Info({ info, gateway, profile, go, back, exit }: PageProps) {
  const target = useHQ((s) => s.linkedProfile)!
  const bot = { profile, face: info.face }
  const handle = '@' + profile
  const locked = !info.writable && <small>{uiText('Read-only on this gateway')}</small>
  return (
    <Dialog
      header
      label={uiText('Bot Info')}
      onClose={back}
      footer={
        <button className="primary" data-focus onClick={back}>
          {uiText('Done')}
        </button>
      }
    >
      <div className="dialog-body">
        <div className="linked-identity">
          <LinkedFace bot={bot} size={64} />
          <div>
            <h3>{info.name}</h3>
            <small>{gateway}</small>
          </div>
        </div>
        <Section title={uiText('Bot')}>
          {info.description && <Row detail={info.description}>{uiText('About')}</Row>}
          <Row icon={Copy} right={<span />} action={() => void copy(handle)}>
            {uiText('Copy %@').replace('%@', () => handle)}
          </Row>
          {info.drawing && (
            <Row icon={Shapes} action={() => go('face')}>
              {uiText('Change Face')}
            </Row>
          )}
          {info.writable && (
            <Row icon={Pencil} action={() => go('edit')}>
              {uiText('Edit Bot')}
            </Row>
          )}
          <Row icon={MessagesSquare} action={() => exit(() => openLinkedBot(target.id, profile, true))}>
            {uiText('View Chats')}
          </Row>
        </Section>
        <Section title={uiText('Brain')} action={locked}>
          <Row
            icon={Cpu}
            detail={[info.model || uiText('Choose'), info.provider].filter(Boolean).join(' · ')}
            action={info.models ? () => go('model') : undefined}
          >
            {uiText('Default Model')}
          </Row>
          {info.instructions && (
            <Row icon={TextQuote} action={() => go('instructions')}>
              {uiText('Instructions')}
            </Row>
          )}
        </Section>
        <Section title={gateway}>
          <Row
            icon={ArrowUpRight}
            right={<span />}
            detail={uiText('Opens %@ for photos and all available Bot settings.').replace(
              '%@',
              () => gateway,
            )}
            action={() => exit(() => openLinkedSource({ id: target.id, profile }, 'info'))}
          >
            {uiText('Open Full Bot Info')}
          </Row>
        </Section>
      </div>
    </Dialog>
  )
}

function Edit({ info, gateway, profile, call, guard, back, done, go, exit }: PageProps) {
  const id = useHQ((s) => s.linkedProfile?.id)
  const full = () => exit(() => openLinkedSource({ id: id!, profile }, 'info'))
  // Keep what was on screen when editing began, so a save can tell whether anyone else changed it.
  const [opened] = useState(() => ({ name: info.name, description: info.description, emoji: info.emoji }))
  const [name, setName] = useState(opened.name)
  const [description, describe] = useState(opened.description)
  const [emoji, mark] = useState(opened.emoji)
  const long = info.openClaw && Array.from(name.trim()).length > 64
  const changes = {
    ...(name.trim() !== opened.name ? { name: name.trim() } : {}),
    ...(!info.openClaw && description !== opened.description ? { description } : {}),
    ...(info.openClaw && emoji.trim() && emoji.trim() !== opened.emoji ? { emoji: emoji.trim() } : {}),
  }
  if (!info.writable)
    return <ReadOnly page="edit" back={back} face={info.drawing ? () => go('face') : undefined} full={full} />
  return (
    <Editing
      page="edit"
      guard={guard}
      back={back}
      dirty={Object.keys(changes).length > 0}
      ready={!!name.trim() && !long}
      question={uiText('Discard Bot changes?')}
      save={async () => done((await call({ action: 'save', opened, changes })).info)}
      note={
        <p className="hint">
          {uiText('Changes apply to this Bot on %@ wherever you use it.').replace('%@', () => gateway)}
        </p>
      }
    >
      <div className="dialog-body">
        <Row leading={<LinkedFace bot={{ profile, face: info.face }} size={40} />} action={() => go('face')}>
          {uiText('Change Face')}
        </Row>
        <label className="field-label" htmlFor="linked-name">
          {uiText('Bot name')}
        </label>
        <input
          id="linked-name"
          className="field"
          data-focus
          value={name}
          maxLength={80}
          aria-invalid={long || undefined}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        {long && <small className="error">{uiText('Use 64 characters or fewer.')}</small>}
        {info.openClaw ? (
          <>
            <label className="field-label" htmlFor="linked-emoji">
              {uiText('Emoji')}
            </label>
            <input
              id="linked-emoji"
              className="field"
              value={emoji}
              maxLength={32}
              onChange={(e) => mark(e.currentTarget.value)}
            />
          </>
        ) : (
          <>
            <label className="field-label" htmlFor="linked-description">
              {uiText('Description')}
            </label>
            <textarea
              id="linked-description"
              className="field"
              rows={3}
              value={description}
              maxLength={1000}
              onChange={(e) => describe(e.currentTarget.value)}
            />
          </>
        )}
      </div>
    </Editing>
  )
}

function FaceEditor({ info, gateway, profile, call, guard, back, done, exit }: PageProps) {
  const id = useHQ((s) => s.linkedProfile?.id)
  const [opened] = useState(info)
  const [draft, setDraft] = useState<Head | 'reset'>()
  const [round, more] = useState(0)
  const [confirming, confirm] = useState(false)
  const initial = defaultHead(profile, false)
  const head = draft === 'reset' ? initial : (draft ?? opened.face.head ?? undefined)
  const choose = (next: Head) => {
    confirm(false)
    setDraft(next)
  }
  const warn = opened.photo
  if (!info.drawing)
    return (
      <ReadOnly
        page="face"
        back={back}
        full={() => exit(() => openLinkedSource({ id: id!, profile }, 'info'))}
      />
    )
  return (
    <Editing
      page="face"
      className="bot-editor"
      guard={guard}
      back={back}
      dirty={!!draft}
      question={uiText('Discard face changes?')}
      action={confirming ? uiText('Replace Photo') : undefined}
      note={
        <p className="bot-handle" role={warn ? 'status' : undefined}>
          {(confirming
            ? uiText('Replace the photo on %@?')
            : warn
              ? uiText('Saving replaces the photo on %@.')
              : uiText('Updates %b on %@.').replace('%b', () => opened.name)
          ).replace('%@', () => gateway)}
        </p>
      }
      save={async () => {
        if (warn && !confirming) return confirm(true)
        done(
          (
            await call({
              action: 'face',
              head: draft === 'reset' ? null : draft!,
              headRevision: opened.headRevision,
              avatar: opened.avatar,
              ...(head ? { color: headInk(head) } : {}),
            })
          ).info,
        )
      }}
    >
      <div className="dialog-body">
        <fieldset className="face-stage">
          <span className="face-preview">
            <Face
              bot={{ ...opened.face, ...(head ? { head, color: headInk(head) } : {}) }}
              size={108}
              front
            />
          </span>
          <div className="face-tools">
            <Button
              icon={Shuffle}
              label={uiText('Shuffle face')}
              onClick={() => {
                choose(rollHead(Math.random, (head ?? initial).theme))
                more((n) => n + 1)
              }}
            />
          </div>
          <button
            type="button"
            className="link"
            title={uiText('Opens in %@').replace('%@', () => gateway)}
            onClick={() => exit(() => openLinkedSource({ id: id!, profile }, 'edit'))}
          >
            {uiText('Choose a photo…')}
          </button>
          {/* A photo stays in front of the drawing, so resetting it would change nothing on show. */}
          {!warn && !opened.usesDefaultFace && draft !== 'reset' && (
            <button type="button" className="link" onClick={() => setDraft('reset')}>
              {uiText('Reset Face')}
            </button>
          )}
        </fieldset>
        <fieldset className="face-choices">
          <fieldset className="face-options">
            <FaceThemes
              head={head ?? initial}
              basic={{ shape: opened.face.shape, color: opened.face.color, selected: !head }}
              photo={false}
              choose={choose}
            />
            <FaceParts
              head={head ?? initial}
              choose={choose}
              profile={profile}
              about={opened.name + ' ' + opened.description}
              round={round}
            />
          </fieldset>
        </fieldset>
      </div>
    </Editing>
  )
}

function Model({ info, gateway, profile, call, guard, back, done }: PageProps) {
  const catalog = useResource(async () => (await call({ action: 'models' })).models!, [])
  const [query, search] = useState('')
  const [choice, pick] = useState<{ provider: string; model: string }>()
  const [warning, warn] = useState('')
  const { value } = catalog
  const selected = choice ?? value
  const groups = useMemo(
    () =>
      (value?.providers ?? []).flatMap((provider) => {
        const models = provider.models.filter(
          (model) =>
            !query.trim() ||
            matchWords([model, provider.slug, provider.name].join(' '), query.trim().toLowerCase()),
        )
        return models.length ? [{ ...provider, models }] : []
      }),
    [value, query],
  )
  const only = uiText('Applies to %@ only.').replace('%@', () => info.name)
  return (
    <Editing
      page="model"
      guard={guard}
      back={back}
      dirty={!!choice && !!value && (choice.model !== value.model || choice.provider !== value.provider)}
      question={uiText('Discard model change?')}
      action={warning ? uiText('Use Model') : undefined}
      note={warning ? <p role="alert">{warning}</p> : undefined}
      save={async () => {
        const result = await call({
          action: 'model',
          opened: { provider: value!.provider, model: value!.model },
          ...choice!,
          confirm: !!warning,
        })
        if (result.warning)
          return warn(
            info.openClaw
              ? uiText(
                  'Change the shared default for @%@. Existing chat overrides will stay in place.',
                ).replace('%@', () => profile)
              : result.warning,
          )
        done(result.info)
      }}
    >
      <div className="dialog-body">
        <label className="search-field">
          <Search size={15} />
          <input
            type="search"
            data-focus
            aria-label={uiText('Search models')}
            placeholder={uiText('Search models')}
            value={query}
            onChange={(e) => search(e.currentTarget.value)}
          />
        </label>
        <p className="hint linked-note">
          {gateway} · {only}
        </p>
        <Feedback {...catalog} />
        {value && !value.providers.length && (
          <p className="hint">{uiText('No models are available on this gateway.')}</p>
        )}
        {groups.map((provider) => (
          <Section key={provider.slug} title={provider.name}>
            {provider.models.map((model) => {
              const on = selected?.model === model && selected.provider === provider.slug
              return (
                <Row
                  key={model}
                  current={on}
                  right={on ? <Check size={16} /> : <span />}
                  action={() => {
                    warn('')
                    pick({ provider: provider.slug, model })
                  }}
                >
                  {model}
                </Row>
              )
            })}
          </Section>
        ))}
      </div>
    </Editing>
  )
}

function Instructions({ info, gateway, call, guard, back, done }: PageProps) {
  const document = useResource(async () => (await call({ action: 'instructions' })).instructions ?? '', [])
  const [original, open] = useState<string>()
  const [text, edit] = useState('')
  useEffect(() => {
    if (document.value === undefined || original !== undefined) return
    open(document.value)
    edit(document.value)
  }, [document.value, original])
  return (
    <Editing
      page="instructions"
      guard={guard}
      back={back}
      dirty={original !== undefined && text !== original}
      question={uiText('Discard instruction changes?')}
      save={async () => {
        await call({ action: 'saveInstructions', original: original!, text })
        done()
      }}
    >
      <div className="dialog-body">
        <p className="hint linked-note">
          {info.name} · {gateway}
        </p>
        <Feedback {...document} />
        {original !== undefined && (
          <textarea
            className="soul"
            data-focus
            spellCheck
            aria-label={uiText('Instructions')}
            value={text}
            onChange={(e) => edit(e.currentTarget.value)}
          />
        )}
      </div>
    </Editing>
  )
}

function ReadOnly({
  page,
  back,
  face,
  full,
}: {
  page: Page
  back: () => void
  face?: () => void
  full: () => void
}) {
  return (
    <Dialog
      header
      label={uiText(titles[page])}
      onClose={back}
      footer={
        <button className="primary" data-focus onClick={back}>
          {uiText('Done')}
        </button>
      }
    >
      <div className="dialog-body">
        <p role="status">{uiText('Editing this Bot requires management access on its gateway.')}</p>
        <Section title={uiText('Bot')}>
          {face && (
            <Row icon={Shapes} action={face}>
              {uiText('Change Face')}
            </Row>
          )}
          <Row icon={ArrowUpRight} right={<span />} action={full}>
            {uiText('Open Full Bot Info')}
          </Row>
        </Section>
      </div>
    </Dialog>
  )
}

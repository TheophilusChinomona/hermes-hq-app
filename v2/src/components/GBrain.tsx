import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { lazy, Suspense, useRef, useState } from 'react'
import {
  ArrowLeft,
  FileText,
  LockKeyhole,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Users,
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { modal, useHQ } from '../store'
import { validFactId, type GBrainData, type GBrainItem } from '../shared/gbrain'
import { Button, Dialog, Feedback, Row, Section, Select, Spinner, Toggle, useResource } from './ui'
import { DashboardPages } from './DashboardPages'
import { useAction } from './agent/Workspace'
import './gbrain.css'

const AddFact = lazy(() => import('./GBrainChat').then((m) => ({ default: m.GBrainSave })))
type PageRef = Pick<GBrainItem, 'slug' | 'sourceId'>
const stamp = (day?: string) => day?.match(/^\d{4}-\d\d-\d\d/)?.[0] || day
const describe = (item: GBrainItem) =>
  [item.sourceId, item.type, stamp(item.date)].filter(Boolean).join(' · ')
const visibility = (f: GBrainItem) =>
  f.visibility === 'world'
    ? 'Shared with connected agents'
    : f.visibility === 'private'
      ? 'Private · Excluded from Bot recall'
      : 'Visibility unknown'

export function GBrainSetupLink({ profile, onOpen }: { profile: string; onOpen?: () => void }) {
  return (
    <button
      className="secondary"
      onClick={() => {
        onOpen?.()
        modal('plugin-page.hermes-hq-gbrain', profile)
      }}
    >
      Open GBrain
    </button>
  )
}

export function GBrain({ profile }: { profile: string }) {
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members && b.id !== 'all')
  const [selected, pick] = useState(profile)
  const current = bots.some((b) => b.id === selected) ? selected : profile
  return (
    <Knowledge
      key={current}
      profile={current}
      picker={
        <Select
          label={uiText("GBrain Bot")}
          value={current}
          change={pick}
          options={bots.map((b) => [b.id, '@' + b.id])}
        />
      }
    />
  )
}

function Knowledge({ profile, picker }: { profile: string; picker: React.ReactNode }) {
  const status = useResource(() => window.hq.call('gbrain', { profile, action: 'status' }), [profile])
  const [setup, configure] = useState(false)
  const [scope, choose] = useState<'pages' | 'facts'>('pages')
  const [query, type] = useState('')
  const [term, submit] = useState('')
  const [selected, open] = useState<PageRef>()
  const [add, adding] = useState(false)
  const [edit, editing] = useState<GBrainItem>()
  const [revision, refresh] = useState(0)
  const locked = useHQ((s) => !!s.host?.readOnly)
  const ready = status.value?.ready === true
  const access = useAction()
  const search = useRef<HTMLInputElement>(null)
  const data = status.value
  const reset = () => {
    submit('')
    type('')
  }
  const reload = () => refresh((i) => i + 1)
  const leave = () => {
    open(undefined)
    requestAnimationFrame(() => search.current?.focus({ preventScroll: true }))
  }
  if (selected) return <GBrainPage profile={profile} {...selected} back={leave} />
  return (
    <div
      className="gb"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || edit || add) return
        if (setup) {
          e.preventDefault()
          configure(false)
        } else if (query || term) {
          e.preventDefault()
          reset()
          search.current?.focus()
        }
      }}
    >
      <div className="gb-bar">
        {picker}
        {ready && (
          <span className="hint">
            {data?.count != null ? data.count + (data.count === 1 ? ' page' : ' pages') : uiText("Connected")}
            {locked ? ' · Read-only' : ''}
          </span>
        )}
        <div className="gb-spacer" />
        <Button
          plain
          icon={RefreshCw}
          label={uiText("Refresh GBrain")}
          disabled={status.loading}
          onClick={status.reload}
        />
        <Button
          plain
          icon={setup ? ArrowLeft : Settings2}
          label={setup ? 'Back to knowledge' : 'GBrain settings'}
          onClick={() => configure(!setup)}
        />
      </div>
      <Feedback {...status} />
      {data?.error && (
        <div className="gb-warning">
          <p role="status">{errorWords(data.error)}</p>
          <button className="secondary" onClick={status.reload}>
            {uiText("Check again")}
          </button>
        </div>
      )}
      {setup || (!status.loading && !ready) ? (
        <>
          {ready && data && (
            <Section title={'Bot access · @' + profile}>
              <Row
                detail={
                  data.enabled
                    ? 'Send matching shared facts to this Bot’s model in private one-to-one chats.'
                    : 'Allow Bot reads in the plugin dashboard first.'
                }
                right={
                  <Toggle
                    label={uiText("Automatic recall")}
                    on={!!data.autoRecall}
                    disabled={locked || !data.enabled || access.busy}
                    change={(enabled) =>
                      void access.run(async () => {
                        const updated = await window.hq.call('gbrain', { profile, action: 'recall', enabled })
                        status.reloadWith(updated)
                      })
                    }
                  />
                }
              >
                {uiText("Automatic recall")}
              </Row>
              {access.feedback}
            </Section>
          )}
          <DashboardPages profile={profile} gbrain />
        </>
      ) : (
        ready &&
        data && (
          <>
            <form
              className="gb-search"
              onSubmit={(e) => {
                e.preventDefault()
                submit(query.trim())
                reload()
              }}
            >
              <label className="search-field">
                <Search size={16} />
                <input
                  ref={search}
                  type="search"
                  placeholder={uiText("Search GBrain")}
                  aria-label={uiText("Search GBrain")}
                  maxLength={1000}
                  value={query}
                  onChange={(e) => {
                    type(e.target.value)
                    if (!e.target.value) submit('')
                  }}
                />
              </label>
              <button type="submit" className="secondary">
                {uiText("Search")}
              </button>
            </form>
            <div className="gb-bar">
              {(['pages', 'facts'] as const).map((key) => (
                <button
                  key={key}
                  className="gb-scope"
                  aria-pressed={scope === key}
                  onClick={() => {
                    choose(key)
                    submit(query.trim())
                  }}
                >
                  {key === 'pages' ? uiText("Pages") : uiText("Facts")}
                </button>
              ))}
              <div className="gb-spacer" />
              {data.canSave && !locked && (
                <button className="secondary" onClick={() => adding(true)}>
                  <Plus size={15} />
                  Add fact
                </button>
              )}
            </div>
            <Results
              key={JSON.stringify([scope, term, revision])}
              profile={profile}
              scope={scope}
              q={term}
              open={open}
              correct={scope === 'facts' && !locked && data.canCorrect ? editing : undefined}
            />
            {add && (
              <Suspense fallback={<Spinner />}>
                <AddFact
                  profile={profile}
                  onClose={() => adding(false)}
                  onSaved={() => {
                    choose('facts')
                    reset()
                    reload()
                  }}
                />
              </Suspense>
            )}
            {edit && (
              <Correction profile={profile} original={edit} close={() => editing(undefined)} done={reload} />
            )}
          </>
        )
      )}
    </div>
  )
}

function Results({
  profile,
  scope,
  q,
  open,
  correct,
}: {
  profile: string
  scope: 'pages' | 'facts'
  q: string
  open: (r: PageRef) => void
  correct?: (r: GBrainItem) => void
}) {
  const result = useResource(
    () => window.hq.call('gbrain', { profile, action: scope, q }),
    [profile, scope, q],
  )
  const items = result.value
  return (
    <>
      <Feedback {...result} />
      {items && (
        <>
          {items.results.length > 0 && (
            <Section title={q ? 'Matching pages' : 'Recent pages'}>
              <PageRows items={items.results} open={open} />
            </Section>
          )}
          {items.facts.length > 0 && <FactRows items={items.facts} correct={correct} />}
          {!items.results.length && !items.facts.length && (
            <p className="gb-empty hint" role="status">
              {q
                ? 'No matches. Try a shorter phrase or switch between Pages and Facts.'
                : scope === 'pages'
                  ? 'No pages yet. Add a page on the GBrain host, or open Facts to see saved messages.'
                  : 'No facts yet. Save a message to GBrain to find it here.'}
            </p>
          )}
        </>
      )}
    </>
  )
}
function PageRows({ items, open }: { items: GBrainItem[]; open: (r: PageRef) => void }) {
  return items.map((item, i) => (
    <Row
      key={i}
      icon={FileText}
      action={() => open({ slug: item.slug, sourceId: item.sourceId })}
      detail={
        <>
          {describe(item)}
          {item.text && <span className="gb-snippet">{item.text}</span>}
        </>
      }
    >
      <strong>{item.title}</strong>
    </Row>
  ))
}
function FactRows({ items, correct }: { items: GBrainItem[]; correct?: (item: GBrainItem) => void }) {
  return (
    <Section title={uiText("Saved facts")}>
      {items.map((f, i) => (
        <Row
          key={i}
          icon={f.visibility === 'world' ? Users : LockKeyhole}
          detail={[visibility(f), f.title, f.provenance, stamp(f.date)].filter(Boolean).join(' · ')}
          right={
            correct &&
            f.sourceId &&
            validFactId(f.id) &&
            ['private', 'world'].includes(f.visibility || '') ? (
              <Button plain icon={PenLine} label={uiText("Correct fact")} onClick={() => correct(f)} />
            ) : undefined
          }
        >
          <span className="gb-text">{f.text}</span>
        </Row>
      ))}
    </Section>
  )
}

function Correction({
  profile,
  original,
  close,
  done,
}: {
  profile: string
  original: GBrainItem
  close: () => void
  done: () => void
}) {
  const [fact, update] = useState(original.text)
  const save = useAction()
  const locked = useHQ((s) => !!s.host?.readOnly)
  return (
    <Dialog
      header
      label={uiText("Correct fact")}
      className="gbrain-chat"
      onClose={() => {
        if (!save.busy) close()
      }}
      footer={
        <>
          <button className="secondary" disabled={save.busy} onClick={close}>
            {uiText("Cancel")}
          </button>
          <button
            className="primary"
            disabled={locked || save.busy || !fact.trim() || fact.trim() === original.text}
            onClick={() =>
              void save.run(async () => {
                await window.hq.call('gbrain', { profile, action: 'correct', fact, original })
                done()
                close()
              })
            }
          >
            {uiText("Save correction")}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <label className="field-label" htmlFor="gbrain-correction">
          Replace saved fact · @{profile}
        </label>
        <textarea
          id="gbrain-correction"
          data-focus
          className="field"
          value={fact}
          rows={4}
          disabled={save.busy}
          maxLength={2000}
          onChange={(e) => update(e.target.value)}
        />
        <p className="hint">
          {visibility(original)}. This replaces the previous fact without changing its audience.
        </p>
        {save.feedback}
      </div>
    </Dialog>
  )
}

export function GBrainPage({
  profile,
  slug,
  sourceId,
  back,
}: PageRef & { profile: string; back: () => void }) {
  const [stack, set] = useState<PageRef[]>([])
  const current = stack.at(-1) || { slug, sourceId }
  const leave = () => (stack.length ? set(stack.slice(0, -1)) : back())
  return (
    <div
      className="gb"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault()
          e.stopPropagation()
          leave()
        }
      }}
    >
      <button autoFocus className="secondary" onClick={leave}>
        <ArrowLeft size={15} />
        {stack.length ? uiText("Previous page") : 'Back to results'}
      </button>
      <Reader
        key={JSON.stringify([profile, current])}
        profile={profile}
        {...current}
        open={(page) => set([...stack.slice(-49), page])}
      />
    </div>
  )
}
function Reader({
  profile,
  slug,
  sourceId,
  open,
}: PageRef & { profile: string; open: (r: PageRef) => void }) {
  const first = useResource(
    () => window.hq.call('gbrain', { profile, action: 'page', slug, sourceId, brief: true }),
    [profile, slug, sourceId],
  )
  const data = first.value
  return (
    <>
      <Feedback {...first} />
      {data?.page && (
        <article className="gb-reader">
          <h2>{data.page.title}</h2>
          <small className="hint">{['@' + profile, describe(data.page)].filter(Boolean).join(' · ')}</small>
          <div className="markdown">
            <Markdown
              skipHtml
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ children }) => <>{children}</>,
                img: ({ alt }) => <span>{alt}</span>,
              }}
            >
              {data.page.text}
            </Markdown>
          </div>
          {!!data.facts.length && <FactRows items={data.facts} />}
          <Related initial={data} profile={profile} slug={slug} sourceId={sourceId} open={open} />
        </article>
      )}
    </>
  )
}
function Related({
  initial,
  profile,
  slug,
  sourceId,
  open,
}: PageRef & {
  initial: GBrainData
  profile: string
  open: (r: PageRef) => void
}) {
  const resource = useResource(
    async () =>
      initial.brief
        ? window.hq.call('gbrain', { profile, action: 'page', slug, sourceId, brief: false })
        : initial,
    [initial, profile, slug, sourceId],
  )
  const data = resource.value
  return (
    <>
      <Feedback {...resource} />
      {data?.warning && <p className="hint">{data.warning}</p>}
      {!!data?.links?.length && (
        <Section title={uiText("Linked pages")}>
          <PageRows items={data.links} open={open} />
        </Section>
      )}
      {!!data?.backlinks?.length && (
        <Section title={uiText("Pages linking here")}>
          <PageRows items={data.backlinks} open={open} />
        </Section>
      )}
      {!!data?.timeline?.length && (
        <Section title={uiText("History")}>
          {data.timeline.map((entry, i) => (
            <Row key={i} detail={entry.date}>
              {entry.text}
            </Row>
          ))}
        </Section>
      )}
    </>
  )
}

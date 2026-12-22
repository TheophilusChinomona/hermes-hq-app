import { uiText } from '../shared/localization'
import {
  liveSources,
  nativeFormats,
  tileInstructions,
  type NativeFormat,
  type LiveSource,
} from '../shared/dashboard'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, CalendarClock, ChartColumn } from 'lucide-react'
import { Face } from './Face'
import { TileIdeas } from './TileIdeas'
import { errorText } from '../shared/identity'
import { fileLinks } from '../shared/messages'
import {
  tileName,
  tileSymbols,
  tileSizes,
  webLink,
  type Tile,
  type TileChange,
  type TilePage,
  type TileSize,
} from '../shared/tiles'
import { requestTile } from './TileRequests'
import { get, useHQ } from '../store'
import { Dialog, Select, Spinner } from './ui'

export type TileForm =
  | { kind: 'new'; description?: string }
  | { kind: 'edit' | 'unpin' | 'change' | 'duplicate'; pin: Tile }
  | { kind: 'page'; page?: TilePage }
  | { kind: 'removePage'; page: TilePage }

type Props = {
  form: TileForm
  sourceKey?: string
  initialBot: string
  initialPage: string
  pages: TilePage[]
  ownerIds?: string[]
  save: (change: TileChange) => Promise<boolean>
  close: () => void
  busy: boolean
  error: string
  protect: (kind?: string) => void
}

const sources = ['Ask a Bot', 'Live data', 'Files'] as const
const fileSources = ['Add a file', 'From chat', 'Web link'] as const
const sizes = Object.entries(tileSizes)

export function TileEditor({
  form,
  sourceKey,
  initialBot,
  initialPage,
  pages,
  ownerIds,
  save,
  close,
  busy,
  error,
  protect,
}: Props) {
  const [format, formatAs] = useState<NativeFormat>('auto')
  const [source, connect] = useState<LiveSource>('usage')
  const bots = useHQ((s) => s.bots).filter((b) => !b.members && !b.hidden && (!ownerIds || ownerIds.includes(b.id)))
  const threads = useHQ((s) => s.threads)
  const pin = 'pin' in form ? form.pin : undefined
  const isPage = 'page' === form.kind || form.kind === 'removePage'
  const remove = form.kind === 'unpin' || form.kind === 'removePage'
  const existing = 'page' in form ? form.page : undefined
  const initialName = pin?.title || existing?.name || ''
  const [symbol, icon] = useState(existing?.symbol || '')
  const [name, rename] = useState(initialName)
  const [tab, setTab] = useState<(typeof sources)[number]>('Ask a Bot')
  const [fileMode, setFileMode] = useState<(typeof fileSources)[number]>('Add a file')
  const mode = tab === 'Files' ? fileMode : tab
  const prompt = useRef<HTMLTextAreaElement>(null)
  const [page, move] = useState(initialPage)
  const [size, resize] = useState<TileSize>(pin?.size ?? 'small')
  const [profile, owner] = useState(() =>
    bots.some((b) => b.id === initialBot) ? initialBot : (bots[0]?.id ?? ''),
  )
  const [link, changeLink] = useState('')
  const [file, picked] = useState('')
  const [path, select] = useState('')
  const [ask, describe] = useState(form.kind === 'new' ? form.description ?? '' : '')
  const [failure, fail] = useState('')
  const live = mode === 'Live data'
  const fromChat = mode === 'From chat'
  const varying = form.kind === 'change' || form.kind === 'duplicate'
  const asking = varying || (form.kind === 'new' && mode === 'Ask a Bot')
  const ownerProfile = bots.find((b) => b.id === (varying ? form.pin.profile : profile))
  const fromLink = mode === 'Web link'
  const dirty =
    name !== initialName ||
    symbol !== (existing?.symbol || '') ||
    size !== (pin?.size ?? 'small') ||
    page !== initialPage ||
    !!(link || file || path || ask || format !== 'auto')
  useLayoutEffect(() => {
    if (dirty) {
      protect(isPage ? 'page name' : 'tile')
      return () => protect()
    }
  }, [dirty, isPage, protect])
  const choices = useMemo(() => {
    const byPath = new Map<string, { path: string; name: string; sid: string; title: string }>()
    if (form.kind === 'new' && fromChat)
      for (const t of Object.values(threads)) {
        if (t.profile !== profile || !t.sid) continue
        for (const m of t.rows) {
          if (m.delivery || !['assistant', 'user'].includes(m.role)) continue
          for (const item of [...(m.files ?? []), ...fileLinks(m.text)]) {
            if (item.path && item.mime !== 'inode/directory' && !item.roomFile)
              byPath.set(item.path, {
                path: item.path,
                name: item.name,
                sid: t.sid,
                title: t.title || 'Chat',
              })
          }
        }
      }
    return [...byPath.values()].reverse()
  }, [form.kind, threads, profile, fromChat])
  const chat = choices.find((v) => v.path === path)
  const value = fromLink ? link.trim() : fromChat ? chat?.path : file
  const canSave =
    ((form.kind !== 'new' && !varying) || !!ownerProfile) &&
    (remove ||
      (isPage
        ? !!name.trim() && (!existing || dirty)
        : form.kind === 'edit'
          ? dirty
          : asking
            ? !!ask.trim()
            : live
              ? true
              : fromLink
                ? !!webLink(link)
                : !!value))
  async function pick() {
    try {
      const result = await window.hq.call('pick', {})
      if (result.length > 1) throw new Error('Choose one file per tile.')
      if (result[0]?.path) picked(result[0].path)
      fail('')
    } catch (e) {
      fail(errorText(e))
    }
  }
  function submit() {
    if (!canSave || busy) return
    const fields = { page, title: name, size }
    if (live) return void save({ action: 'live', profile, source, ...fields })
    if (asking) {
      const path = JSON.stringify(pin?.value)
      const request =
        form.kind === 'change'
          ? 'Revise the existing HTML dashboard tile at ' + path + ' in place. Apply these changes: '
          : form.kind === 'duplicate'
            ? 'Make a new, separate HTML dashboard tile based on ' +
              path +
              '. Keep the original untouched. For the new copy: '
            : 'Create a dashboard tile for '
      const text =
        request +
        ask
          .trim()
          .concat(
            '. ',
            varying
              ? 'Keep the current document format and update its data and static fallback together. For managed tiles use tiles_get, then tiles_update with the current revision for edits or tiles_create for a new copy.'
              : tileInstructions(format),
            ' Design for the ',
          ) +
        tileSizes[size].toLowerCase() +
        ' size. Do not schedule updates or pin anything. Return each finished file as a MEDIA attachment so I can review it in HQ Bot.'
      protect()
      if (
        !requestTile(
          {
            profile: pin?.profile || profile,
            kind: form.kind === 'change' || form.kind === 'duplicate' ? form.kind : 'new',
            sourceKey,
            page,
            size,
          },
          text,
        )
      ) {
        protect('tile')
        fail(get().notice || 'Finish this Bot’s unsent chat before creating a new draft.')
      }
      return
    }
    switch (form.kind) {
      case 'new':
        if (value)
          void save({
            ...fields,
            action: 'pin',
            profile,
            link: fromLink,
            value,
            sessionId: chat?.sid,
            sessionTitle: chat?.title,
          })
        return
      case 'edit':
        return void save({ ...fields, action: 'edit', id: form.pin.id })
      case 'unpin':
        return void save({ action: 'unpin', id: form.pin.id })
      case 'page':
        return void save({ action: 'page', id: form.page?.id, name, symbol })
      case 'removePage':
        return void save({ action: 'removePage', id: form.page.id })
    }
  }
  const heading = varying
    ? form.kind === 'change'
      ? 'Change with Bot'
      : 'Duplicate with Bot'
    : remove
      ? isPage
        ? 'Remove page?'
        : 'Remove tile?'
      : isPage
        ? existing
          ? 'Rename page'
          : 'New page'
        : pin
          ? 'Edit tile'
          : 'Add Tile'
  const action = asking
    ? 'Review in chat'
    : remove
      ? isPage
        ? 'Remove page'
        : 'Remove tile'
      : isPage
        ? existing
          ? 'Save name'
          : 'Create page'
        : pin
          ? 'Save changes'
          : 'Add to Tiles'
  return (
    <Dialog
      header
      label={heading}
      className={form.kind === 'new' ? 'tile-editor tile-create' : 'tile-editor'}
      onClose={close}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={close}>
            {uiText("Cancel")}
          </button>
          <button
            className={remove ? 'secondary danger' : 'primary'}
            disabled={!canSave || busy}
            onClick={submit}
          >
            {busy ? <Spinner /> : action}
          </button>
        </>
      }
    >
      {form.kind === 'new' && (
        <div className="tile-options tile-tabs" role="group" aria-label={uiText("Tile source")}>
          {sources.map((item) => (
            <button
              key={item}
              aria-pressed={tab === item}
              onClick={() => {
                setTab(item)
                fail('')
              }}
            >
              {item}
            </button>
          ))}
        </div>
      )}
      <div className="dialog-body" key={tab}>
        {remove ? (
          <p>
            {pin
              ? 'Remove “' +
                tileName(pin) +
                '” from Tiles on all your HQ devices? The original file or link will stay available.'
              : 'Remove “' +
                existing?.name +
                '” from your HQ devices? Its tiles will move to ' +
                pages[0].name +
                '.'}
          </p>
        ) : isPage ? (
          <>
            <label className="field-label" htmlFor="tile-page">
              Page name
            </label>
            <input
              data-focus
              className="field"
              id="tile-page"
              value={name}
              maxLength={60}
              onChange={(e) => rename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit()
              }}
            />
            <div className="tile-choice">
              <span>{uiText("Icon")}</span>
              <Select
                label={uiText("Page icon")}
                value={symbol}
                change={icon}
                options={[
                  ['', uiText("None")],
                  ...(symbol && !Object.hasOwn(tileSymbols, symbol)
                    ? [[symbol, 'Current icon'] as [string, string]]
                    : []),
                  ...Object.entries(tileSymbols),
                ]}
              />
            </div>
          </>
        ) : (
          <>
            {varying && pin && (
              <>
                {!ownerProfile && <p className="error" role="alert">{uiText("Bot unavailable")}</p>}
                <p className="hint">
                  {form.kind === 'change'
                    ? 'Ask the Bot to edit this file in place. Save a version first to keep the current design.'
                    : 'Ask the Bot to create a separate file and leave the original untouched.'}
                </p>
                <label className="field-label" htmlFor="tile-revise">
                  What should change?
                </label>
                <textarea
                  className="field"
                  id="tile-revise"
                  rows={4}
                  value={ask}
                  data-focus
                  onChange={(e) => describe(e.target.value)}
                />
              </>
            )}
            {!pin && (
              <>
                {asking ? (
                  <>
                    <label className="field-label" htmlFor="tile-ask">
                      On the Tile
                    </label>
                    <textarea
                      ref={prompt}
                      data-focus
                      id="tile-ask"
                      className="field"
                      rows={2}
                      aria-label={uiText("What should this tile show?")}
                      placeholder={uiText("What should it show?")}
                      value={ask}
                      onChange={(e) => describe(e.target.value)}
                    />
                    <p className="hint">
                      Review the draft in chat before sending. Pin the result from the reply.
                    </p>
                  </>
                ) : live ? (
                  <>
                    <div className="tile-options" role="group" aria-label={uiText("Live data source")}>
                      {Object.entries(liveSources).map(([id, name]) => (
                        <button
                          key={id}
                          aria-pressed={source === id}
                          onClick={() => connect(id as LiveSource)}
                        >
                          {id === 'usage' ? <ChartColumn size={16} /> : <CalendarClock size={16} />}
                          {name}
                        </button>
                      ))}
                    </div>
                    <p className="hint">
                      Refreshes every 30 seconds while visible, without sending a prompt.
                    </p>
                  </>
                ) : (
                  <div className="tile-options" role="group" aria-label={uiText("File source")}>
                    {fileSources.map((item) => (
                      <button
                        key={item}
                        aria-pressed={mode === item}
                        onClick={() => {
                          setFileMode(item)
                          fail('')
                        }}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                )}
                <span className="field-label">{asking ? 'Made By' : uiText("Bot")}</span>
                <div className="tile-makers" role="group" aria-label={uiText("Tile Bot")}>
                  {bots.map((bot) => (
                    <button
                      key={bot.id}
                      aria-pressed={bot.id === profile}
                      title={bot.name}
                      onClick={() => {
                        if (profile !== bot.id) select('')
                        owner(bot.id)
                      }}
                    >
                      <Face bot={bot} size={40} still />
                      <span>{bot.name}</span>
                    </button>
                  ))}
                  {!bots.length && <p className="hint">{uiText("Connect a Bot to add a tile.")}</p>}
                </div>
                {asking ? (
                  <>
                    {!ask.trim() && ownerProfile && (
                      <TileIdeas
                        bot={ownerProfile}
                        choose={(text, suggested) => {
                          describe(text)
                          if (suggested) {
                            formatAs(suggested)
                            resize('medium')
                          } else if (format === 'email') formatAs('auto')
                          prompt.current?.focus()
                        }}
                      />
                    )}
                    <div className="tile-choice">
                      <span>{uiText("Format")}</span>
                      <Select
                        label={uiText("Tile format")}
                        value={format}
                        options={Object.entries(nativeFormats)}
                        change={(value) => {
                          const next = value as NativeFormat
                          formatAs(next)
                          if (next === 'report') resize('extraLarge')
                          else if (['chart', 'metrics', 'list', 'email'].includes(next))
                            resize('medium')
                        }}
                      />
                    </div>
                  </>
                ) : live ? null : fromLink ? (
                  <>
                    <label className="field-label" htmlFor="tile-link">
                      {uiText("Web address")}
                    </label>
                    <input
                      id="tile-link"
                      type="url"
                      className="field"
                      placeholder="https://example.com"
                      value={link}
                      maxLength={4096}
                      onChange={(e) => changeLink(e.target.value)}
                    />
                    {link && !webLink(link) && (
                      <p className="hint">{uiText("Use an http or https link without a username or password.")}</p>
                    )}
                  </>
                ) : fromChat ? (
                  <div className="tile-choice">
                    {choices.length ? (
                      <>
                        <span>{uiText("Chat file")}</span>
                        <Select
                          label={uiText("Chat file")}
                          value={path}
                          change={select}
                          options={[
                            ['', uiText("Choose a file")],
                            ...choices.map((c): [string, string] => [c.path, c.name + ' · ' + c.title]),
                          ]}
                        />
                      </>
                    ) : (
                      <small>{uiText("Open a chat with a shared file to find it here.")}</small>
                    )}
                  </div>
                ) : (
                  <button className="secondary tile-pick" onClick={pick}>
                    <FolderOpen size={16} />
                    {file ? 'Change file' : 'Choose file'}
                  </button>
                )}
              </>
            )}
            {(pin || (!asking && !live && value)) && <p className="hint tile-path">{pin?.value || value}</p>}
            {!asking && (
              <>
                <label className="field-label" htmlFor="tile-name">
                  Name (optional)
                </label>
                <input
                  id="tile-name"
                  data-focus={pin ? '' : undefined}
                  className="field"
                  value={name}
                  maxLength={120}
                  placeholder={pin ? tileName({ ...pin, title: undefined }) : uiText("Automatic")}
                  onChange={(e) => rename(e.target.value)}
                />
              </>
            )}
            <div className="tile-choice">
              <span>{uiText("Size")}</span>
              <Select label={uiText("Tile size")} value={size} options={sizes} change={(v) => resize(v as TileSize)} />
            </div>
            {!varying && (pin || pages.length > 1) && (
              <div className="tile-choice">
                <span>{uiText("Page")}</span>
                <Select
                  label={uiText("Tile page")}
                  value={page}
                  options={pages.map((p) => [p.id, p.name])}
                  change={move}
                />
              </div>
            )}
            {!pin && !asking && !live && (
              <p className="hint">
                HQ syncs the {fromLink ? 'link' : 'file path'} and tile settings across your devices.
              </p>
            )}
          </>
        )}
        {(failure || error) && (
          <p role="alert" className="error">
            {failure || error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

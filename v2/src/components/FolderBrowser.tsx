import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Clipboard,
  File,
  FileDiff,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import type { ChatRef, FolderGrant, FolderRef } from '../shared/types'
import { matchChange } from '../shared/changedFiles'
import {folderKey,folderHint,nestedPath,rememberFolder} from '../shared/folderPreferences'
import { get, pref, useHQ, showFile, toast } from '../store'
import { Button, copy, Feedback, Row, Section, Select, useResource } from './ui'

export function BrowseFolder({ profile, sid, choose }: ChatRef & { choose: (grant: FolderGrant) => void }) {
  const [busy, setBusy] = useState(false)
  const field=folderKey('files',profile)
  const saved=useHQ(s=>folderHint(s.prefs.appearance[field]))
  const remote=useHQ(s=>s.host?.gatewayName!==undefined)
  async function open() {
    setBusy(true)
    try {
      const selected = await window.hq.call('folderOpen', { profile, sid,startAt:saved||undefined })
      if (!selected) return
      const w = get().workspace
      if (w?.page === 'files' && w.profile === profile) choose(selected)
      else void window.hq.call('folderClose', { grant: selected.grant }).catch(toast)
    } catch (error) {
      toast(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
    <button className="secondary" title={saved||undefined} disabled={busy} onClick={() => void open()}>
      <FolderOpen size={16} /> {uiText("Browse folder")}
    </button>
    {saved&&<div className="files-start">
      <span className="ellipsis" title={saved}>{remote?uiText("Gateway folder"):'Start in'} · {saved}</span>
      <button className="link" disabled={busy} onClick={()=>pref({appearance:rememberFolder(get().prefs.appearance,field,'')})}>{uiText("Forget folder")}</button>
    </div>}
    </>
  )
}

function Diff({ folder, name, back }: { folder: FolderRef; name: string; back: () => void }) {
  const resource = useResource(
    () => window.hq.call('folderDiff', { ...folder, name }),
    [folder.grant, folder.path, name],
  )
  const diff = resource.value
  return (
    <>
      <div className="folder-toolbar">
        <Button data-page-back label={uiText("Back to changes")} icon={ArrowLeft} onClick={back} />
        <strong className="ellipsis">{name}</strong>
        <Button label={uiText("Reload diff")} icon={RefreshCw} onClick={resource.reload} />
      </div>
      <Feedback {...resource} />
      {diff && !diff.staged && !diff.working && <p className="hint">{uiText("No changes remain for this file.")}</p>}
      {diff &&
        (
          [
            ['Working tree', diff.working],
            ['Staged', diff.staged],
          ] as const
        ).map(
          ([title, body]) =>
            body && (
              <Section
                key={title}
                title={title}
                action={
                  <Button
                    label={'Copy ' + title.toLowerCase() + ' diff'}
                    icon={Clipboard}
                    onClick={() => void copy(body)}
                  />
                }
              >
                <pre className="folder-diff" tabIndex={0} aria-label={title + ' diff'}>
                  {body.split('\n').map((line, i) => (
                    <span
                      key={i}
                      className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}
                    >
                      {line + '\n'}
                    </span>
                  ))}
                </pre>
              </Section>
            ),
        )}
    </>
  )
}

export function FolderBrowser({ source, back }: { source: FolderGrant; back: () => void }) {
  const [path, go] = useState('')
  const [mode, view] = useState(source.jump?.changes?'changes':'files')
  const [jump,clear]=useState(source.jump)
  const [unmatched,missing]=useState('')
  const [hidden, reveal] = useState(false)
  const [query, search] = useState('')
  const [limit, show] = useState(100)
  const [diff, inspect] = useState<string>()
  const { grant, root, profile } = source
  const folder = { grant, path, profile }
  useEffect(() => {
    return () => {
      void window.hq.call('folderClose', { grant }).catch(toast)
    }
  }, [grant])
  const changes = mode === 'changes'
  const resource = useResource(async () => {
    if (changes)
      return (await window.hq.call('folderChanges', folder)).map(({ name, code }) => ({
        name,
        kind: code === '??' ? 'file' : 'diff',
        code,
      }))
    return (await window.hq.call('folderRead', { ...folder, hidden })).map((row) => ({ ...row, code: '' }))
  }, [path, mode, hidden, grant])
  function change(next: string) {
    search('')
    go(next)
    show(100)
  }
  async function open(name: string, kind: string) {
    const target = [path, name].filter(Boolean).join('/')
    if (kind === 'folder') return change(target)
    if (kind === 'diff') return inspect(name)
    if (!get().modal)
      showFile({
        id: grant + ':' + target,
        name,
        mime: 'application/octet-stream',
        bytes: 0,
        folderRef: { ...folder, path: target },
      })
  }
  useEffect(()=>{
    const rows=resource.value
    if(!jump?.file||!rows||path||!changes)return
    const name=matchChange(jump.file,root,rows.map(r=>r.name),jump.cwd)
    const selected=rows.find(r=>r.name===name)
    clear(undefined)
    if(selected)void open(selected.name,selected.kind)
    else missing(jump.file)
  },[resource.value,jump,path,changes,root])
  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    if (!q || !resource.value) return resource.value
    return resource.value.filter((row) => row.name.toLocaleLowerCase().includes(q))
  }, [resource.value, query])
  const location = nestedPath(root,path)
  const field=folderKey('files',profile)
  const saved=useHQ(s=>folderHint(s.prefs.appearance[field]))
  if (diff)
    return (
      <Diff
        folder={folder}
        name={diff}
        back={() => {
          inspect(undefined)
          resource.reload()
        }}
      />
    )
  return (
    <>
      <div className="folder-toolbar">
        <button className="secondary" data-page-back onClick={back}>
          <ArrowLeft size={16} /> {uiText("Chat files")}
        </button>
        <Select
          label={uiText("Folder view")}
          value={mode}
          options={[
            ['files', uiText("Folder")],
            ['changes', uiText("Changes")],
          ]}
          change={(next) => {
            clear(undefined)
            view(next)
            change(path)
          }}
        />
        <button className="link" disabled={!resource.value||!!resource.error}
          onClick={()=>pref({appearance:rememberFolder(get().prefs.appearance,field,saved===location?'':location)})}>
          {saved===location?uiText("Forget folder"):uiText("Use as starting folder")}
        </button>
        <Button data-page-refresh label={uiText("Refresh folder")} icon={RefreshCw} onClick={resource.reload} />
      </div>
      <div className="folder-toolbar">
        <Button
          label={uiText("Parent folder")}
          icon={ArrowUp}
          disabled={!path}
          onClick={() => change(path.split('/').slice(0, -1).join('/'))}
        />
        <span className="ellipsis" title={location} dir="rtl">
          <bdi>{location}</bdi>
        </span>
        <Button label={uiText("Copy folder path")} icon={Clipboard} onClick={() => void copy(location)} />
      </div>
      <div className="file-filters">
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label={uiText("Filter paths")}
            type="search"
            placeholder={uiText("Filter paths")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && <Button label={uiText("Clear filter")} icon={X} onClick={() => search('')} />}
        </label>
        {!changes && (
          <label className="folder-hidden">
            <input type="checkbox" checked={hidden} onChange={(e) => reveal(e.target.checked)} /> {uiText("Show hidden")}
          </label>
        )}
      </div>
      {unmatched&&changes&&!path&&<p role="status" className="hint">No unique current change for {unmatched}. Showing all changes in this folder.</p>}
      <p className="hint">
        {changes
          ? 'Git changes in this folder and its subfolders. Select a file to review it.'
          : source.remote?'Browsing the working folder on this gateway. Select a file to preview it.':computerWords('Browsing on this Mac. Nothing is sent to your bot.')}
      </p>
      <Feedback {...resource} />
      {rows?.length === 0 && (
        <p role="status">
          {query ? uiText("No matching paths.") : changes ? uiText("No changes in this folder.") : uiText("No items to display.")}
        </p>
      )}
      {!!rows?.length && (
        <Section title={rows.length + ' ' + (rows.length === 1 ? 'item' : 'items')}>
          {rows.slice(0, limit).map(({ name, kind, code }) => (
            <Row
              key={name}
              icon={kind === 'folder' ? Folder : kind === 'diff' ? FileDiff : File}
              action={kind === 'link' ? undefined : () => void open(name, kind)}
              detail={
                kind === 'link'
                  ? uiText("Link or special file · unavailable")
                  : code === '??'
                    ? uiText("Untracked")
                    : code
                      ? changeLabel(code)
                      : undefined
              }
            >
              <span className="ellipsis" title={name}>
                {name}
              </span>
            </Row>
          ))}
        </Section>
      )}
      {rows && rows.length > limit && (
        <button className="earlier" onClick={() => show(limit + 100)}>
          {uiText("Show more")}
        </button>
      )}
    </>
  )
}
function changeLabel(code: string) {
  const labels: Record<string, string> = {
    D: 'Deleted',
    M: 'Modified',
    A: 'Added',
    U: 'Unmerged',
    T: 'Type changed',
  }
  return [
    code[0] !== ' ' && (labels[code[0]] || code[0]) + ' · staged',
    code[1] !== ' ' && (labels[code[1]] || code[1]) + ' · working tree',
  ]
    .filter(Boolean)
    .join(' / ')
}

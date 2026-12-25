import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { memo, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Camera,
  Pencil,
  Copy,
  Eraser,
  ExternalLink,
  Globe,
  Eye,
  EyeOff,
  KeyRound,
  MessageCirclePlus,
  MoreHorizontal,
  Pin,
  PinOff,
  PanelRightOpen,
  Trash2,
  Plus,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { VaultEditor } from './agent/Vault'
import { OnePassword } from './agent/OnePassword'
import { addFiles,showFile,modal,closeBrowser, current, get, setDraft, toast, useHQ, openOutside } from '../store'
import { openedQuietly } from '../quietPage'
import { browserCommand, closeTab, loadPage, newTab, selectTab, usePages, pinPage, forgetPages, clearSiteData, type BrowserTab } from '../browser'
import { type LoginTarget,addressURL } from '../shared/browser'
import { isOpenClaw } from '../shared/availability'
import { BrowserFind } from './BrowserFind'
import type { Bot } from '../shared/types'
import { Button, Spinner, copy, Menu, Dialog, Feedback,Row,useResource, anchor, type Action, type MenuPoint } from './ui'

const quickLinks = [
  ['GitHub', 'https://github.com/'],
  ['Hacker News', 'https://news.ycombinator.com/'],
  ['Wikipedia', 'https://en.wikipedia.org/'],
]
function tabName(tab: BrowserTab) {
  return tab.title || (tab.url ? new URL(tab.url).hostname : 'New tab')
}

// WebContentsView draws above HTML. Detach it whenever a different desktop
// surface covers this pane, without navigating away from the user's page.
function WebPage({ id }: { id: string }) {
  const space = useRef<HTMLDivElement>(null)
  const covered = useHQ((s) => !!(s.gatewayOpen || s.modal || s.workspace || s.sidebarOpen || s.discardWork))
  useLayoutEffect(() => {
    const el = space.current!
    if (covered) return
    let frame = 0
    let last = ''
    let hidden = false
    function hide() {
      cancelAnimationFrame(frame)
      frame = 0
      if (hidden) return
      hidden = true
      last = ''
      void browserCommand({ action: 'hide', id }).catch(toast)
    }
    function apply() {
      frame = 0
      if (document.querySelector('[role="menu"],dialog[open],[role="dialog"]:not([popover]),:popover-open'))
        return hide()
      const { x, y, width, height } = el.getBoundingClientRect()
      if (!width || !height) return hide()
      const bounds = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
      const next = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
      if (!hidden && next === last) return
      hidden = false
      last = next
      void browserCommand({ action: 'show', id, bounds }).catch(toast)
    }
    function sync() {
      if (hidden || document.querySelector('[role="menu"],dialog[open],[role="dialog"]:not([popover]),:popover-open'))
        return apply()
      if (!frame) frame = requestAnimationFrame(apply)
    }
    const size = new ResizeObserver(sync)
    size.observe(el)
    const portals = new MutationObserver(sync)
    portals.observe(document.body, { childList: true })
    document.addEventListener('toggle', sync, true)
    window.addEventListener('resize', sync)
    apply()
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      portals.disconnect()
      document.removeEventListener('toggle', sync, true)
      window.removeEventListener('resize', sync)
      hidden = false
      hide()
    }
  }, [id, covered])
  return (
    <div
      className="browser-page"
      ref={space}
      aria-label={uiText("Web page")}
      role="region"
      tabIndex={0}
      onFocus={() => void browserCommand({ action: 'focus', id }).catch(toast)}
    />
  )
}

function LoginChooser({target,profile,onClose}:{target:LoginTarget;profile:string;onClose:()=>void}){
  const vault=useResource(async () => {
    try {
      return await window.hq.call('vault',{profile})
    } catch {
      // Older gateways can list logins without managing their sources.
      const {items} = await window.hq.rpc(profile,'vault.list',{})
      return { items, sources: [], revision: '' }
    }
  },[profile])
  const [source, unlock]=useState('')
  const password=useRef<HTMLInputElement>(null)
  const [busy, wait]=useState(false)
  const [adding, addLogin]=useState(false)
  const [move, selectMove]=useState(false)
  const enabled=vault.value?.sources.some(s=>s.name==='onepassword' && s.enabled && s.installed)
  const manager=useResource(async()=>enabled ? (await window.hq.call('onePassword',{profile,action:'status'})).status : undefined,[enabled,profile])
  const status=manager.value
  const reload=()=>{ vault.reload(); unlock(''); selectMove(false); addLogin(false) }
  async function confirmUnlock() {
    if (!password.current || !vault.value?.revision || busy) return
    const value=password.current.value
    password.current.value=''
    wait(true)
    try {
      await window.hq.call('vault',{profile,edit:{action:'unlock',name:source,password:value,revision:vault.value.revision}})
      reload()
    } catch (error) { toast(error) } finally { wait(false) }
  }
  useLayoutEffect(()=>window.hq.listen(event=>{
    if(event.kind==='vaultChanged'&&(!event.profile||event.profile===profile)&&!move)reload()
  }),[move,profile])
  const matches=vault.value?.items?.filter(item=>item.kind==='login'&&(item.origin===target.origin||item.allowed_origins?.includes(target.origin)))??[]
  function choose(handle:string){
    flushSync(onClose)
    requestAnimationFrame(()=>void window.hq.call('browserLogin',{...target,handle})
      .then(count=>toast('Filled '+count+(count===1?' field.':' fields.'))).catch(toast))
  }
  return <Dialog header label={uiText("Fill saved login")} onClose={onClose}>
    <div className="dialog-body">
      <p className="settings-note">Choose a login saved for <strong>{target.origin}</strong>. You’ll submit the form yourself.</p>
      {adding ? <VaultEditor loginOrigin={target.origin} profile={profile} busy={busy} close={reload}
        save={async change => {
          if (busy || !vault.value?.revision || change.action !== 'add' ||
              change.record.kind !== 'login' || change.record.origin !== target.origin) return
          wait(true)
          try {
            await window.hq.call('vault',{profile,edit:{...change,revision:vault.value.revision}})
            reload()
          } catch (error) { toast(error) } finally { wait(false) }
        }}/> : move && status ? <OnePassword profile={profile} status={status} moveOrigin={target.origin} close={reload}/> :
       source ? <>
        <label>{uiText("Unlock")} {source} for this session
          <input ref={password} autoFocus type="password" autoComplete="off" className="field" />
        </label>
        <p>{uiText("Your password goes once to the manager on this Bot’s Hermes host.")}</p>
        <button className="primary" disabled={busy} onClick={()=>void confirmUnlock()}>{uiText("Unlock")}</button>
        <button className="secondary" disabled={busy} onClick={()=>unlock('')}>{uiText("Cancel")}</button>
      </> : <>
      {vault.value?.revision && <Row action={()=>addLogin(true)}>{uiText("Save login…")}</Row>}
      {vault.value?.sources.filter(s=>s.installed && s.enabled && s.needs_unlock && !s.unlocked).map(s=>
        <Row key={s.name} action={()=>unlock(s.name)}>{uiText("Unlock")} {s.display_name}…</Row>)}
      {status?.supported && status.connected && status.ours && status.move && status.password &&
        <Row action={()=>selectMove(true)}>{uiText("Move login from 1Password Private…")}</Row>}
      <Feedback {...vault}/>
      {vault.value&&!matches.length&&<p>{uiText("No saved logins for this site. Check the sources in Vault.")}</p>}
      {matches.map(item=><Row key={item.id} icon={KeyRound} action={()=>choose(item.id)}
        detail={[item.identifier,item.backend].filter(Boolean).join(' · ')}>{item.label}</Row>)}
      </>}
    </div>
  </Dialog>
}

export const BrowserPane = memo(function BrowserPane({ bot, scope, overlay }: { bot: Bot; scope: string; overlay: boolean }) {
  const readOnly=useHQ(s=>s.host?.readOnly)
  const draftReadOnly=useHQ(s=>!!(s.host?.readOnly||s.threads[s.key]?.readonly))
  const botBrowser=useHQ(s=>!isOpenClaw(s.host))&&!bot.members
  const { tabs, selected, pins,owner } = usePages((s) => s[scope])
  const [actions,menu]=useState<MenuPoint>()
  const [forget,confirm]=useState(false)
  const [signOut,confirmSignOut]=useState(false)
  const [login,chooseLogin]=useState<LoginTarget>()
  const [share,consent]=useState<{id:string;url:string;document?:number;scope:string;botId:string}>()
  const tab = tabs.find((item) => item.id === selected)!
  useLayoutEffect(() => {
    if (login && (login.id !== tab?.id || login.document !== tab?.document || readOnly)) {
      chooseLogin(undefined)
      if (!readOnly) toast('This page changed. Choose a login again.')
    }
  }, [login, tab?.id, tab?.document, readOnly])
  useLayoutEffect(() => {
    if (
      share &&
      (share.id !== tab?.id ||
        share.url !== tab?.url ||
        share.document !== tab?.document ||
        share.scope !== scope ||
        share.botId !== bot.id ||
        !botBrowser ||
        !owner.sid ||
        readOnly)
    ) {
      consent(undefined)
    }
  }, [share, tab?.id, tab?.url, tab?.document, scope, bot.id, botBrowser, owner.sid, readOnly])
  const address = useRef<HTMLInputElement>(null)
  const [draft, edit] = useState<string>()
  const [invalid, warn] = useState(false)
  const loaded = !!tab.url && !tab.error
  const visit = (url: string) => {
    warn(false)
    edit(undefined)
    loadPage(scope, tab.id, url)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const url = addressURL(draft ?? tab.url)
    if (url) visit(url)
    else {
      warn(true)
      address.current?.select()
    }
  }
  useLayoutEffect(() => {
    edit(undefined)
    warn(false)
    // A page the Bot opened never takes the keys from the message box.
    if (!openedQuietly(tab.url)) address.current?.select()
    const shortcut = (event: KeyboardEvent) => {
      if ((!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== 'l') return
      if (get().gatewayOpen || get().modal || get().workspace || get().sidebarOpen) return
      event.preventDefault()
      address.current?.select()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [selected])
  const ask = () => {
    const target = current()
    if (!loaded || target?.browserScope !== scope || get().host?.readOnly || target.readonly) return
    const page = [tab.title.replace(/\s+/g, ' ').trim().slice(0, 200), tab.url].filter(Boolean).join('\n')
    // Move the caret as part of this click. A delayed focus change can put
    // the user's next Return in the composer instead of the address bar.
    flushSync(() => {
      setDraft([target.draft, page].filter(Boolean).join('\n\n') + '\n')
      if (overlay) closeBrowser()
    })
    const input = document.querySelector<HTMLTextAreaElement>('#composer')
    input?.focus({ preventScroll: true })
    if (input) input.setSelectionRange(input.value.length, input.value.length)
  }
  const control = (action: 'back' | 'forward' | 'reload' | 'stop') => {
    warn(false)
    edit(undefined)
    void browserCommand({ action, id: tab.id }).catch(toast)
  }
  const actionName = bot.members ? 'Add to chat' : 'Ask ' + bot.name
  const pinned=pins.includes(tab.url)
  const stop=()=>void browserCommand({action:'share',id:tab.id,enabled:false,url:tab.url}).catch(toast)
  useLayoutEffect(()=>()=>{void browserCommand({action:'share',id:selected,enabled:false,url:''}).catch(()=>{})},[selected])
  const capture = (markup: boolean) => {
    const key = get().key, sid = current()?.sid
    const valid = () => get().key === key && current()?.sid === sid && current()?.browserScope === scope &&
      !get().modal && !get().workspace && get().browserOpen && !get().host?.readOnly && !get().gatewayOpen && !current()?.readonly &&
      usePages.getState()[scope]?.selected === tab.id
    // Closing the menu reattaches the native page view on the next frame.
    requestAnimationFrame(async () => {
      if (!valid() || !tab.document) return
      try {
        const data = await window.hq.call('browserSnapshot', {id: tab.id, scope, document: tab.document, url: tab.url})
        if (!valid()) return
        const file = await window.hq.call('stage', { name: 'Browser screenshot.png', mime: 'image/png', data })
        if (!valid()) return
        if (markup) showFile(file, undefined, key)
        else {
          await addFiles([file], key)
          if (valid() && get().threads[key]?.files.some(f=>f.id===file.id)) {
            if (overlay) closeBrowser()
            toast('Screenshot added to the draft.')
          }
        }
      } catch (error) { toast(error) }
    })
  }
  const items:Action[]=[
    ...(loaded && !tab.privateApp && !tab.detached && !readOnly ? [
      {label:uiText("Mark up screenshot…"),icon:Pencil,disabled:tab.loading || !tab.document,action:()=>capture(true)},
    ] : []),
    ...(loaded&&!tab.detached?[{
      label:uiText("Find in page…"), icon:Search,
      action:()=>{window.dispatchEvent(new CustomEvent('hq.browser.command',{detail:'find'}))},
    }]:[]),
    ...(loaded&&tab.marks?[{label:uiText("Clear Highlights"),icon:Eraser,action:()=>void browserCommand({action:'clearMarks',id:tab.id}).catch(toast)}]:[]),
    ...(botBrowser?[{label:'Watch '+bot.name+'’s browser',icon:Eye,action:()=>modal('watchBrowser',bot.id)}]:[]),
    ...(loaded?[{label:pinned?'Unpin page':'Pin page for '+bot.name, icon:pinned?PinOff:Pin,
      action:()=>void pinPage(scope,tab.url,!pinned).catch(toast)},
      {label:tab.detached?uiText("Return to chat"):uiText("Open in separate window"),icon:PanelRightOpen,disabled:tab.loading,
       action:()=>void browserCommand({action:tab.detached?'return':'detach',id:tab.id}).catch(toast)}
      ]:[]),
    ...(botBrowser&&loaded&&tab.url.startsWith('https://')&&!tab.detached&&!tab.sharing&&!readOnly?[{
      label:uiText("Fill saved login…"),icon:KeyRound,disabled:tab.loading||!tab.document,
      action:()=>chooseLogin({id:tab.id,origin:new URL(tab.url).origin,document:tab.document!})}]:[]),
    ...(botBrowser&&owner.sid&&loaded&&!tab.privateApp&&!tab.detached&&!readOnly?[{
      label:tab.sharing?'Stop sharing page':'Share page with '+bot.name+'…',icon:tab.sharing?EyeOff:Eye,disabled:tab.loading||(!tab.sharing&&tab.document===undefined),
      action:()=>tab.sharing?stop():consent({id:tab.id,url:tab.url,document:tab.document,scope,botId:bot.id})}]:[]),
    ...(pins.length?[{label:uiText("Pinned pages"),icon:Pin,sub:pins.map(url=>({label:url,action:()=>newTab(scope,url)}))}]:[]),
    {label:uiText("Clear website data…"),divider:true,icon:Trash2,danger:true,action:()=>confirmSignOut(true)},
    {label:uiText("Clear chat tabs…"),icon:Trash2,danger:true,action:()=>confirm(true)}
  ]
  return (
    <aside className="inspector browser-pane" aria-label={uiText("Browser")}>
      <header className="info-header window-drag">
        <h2>{tab.privateApp?'SSH preview':uiText("Browser")}</h2>
        {loaded && (
          <>
            <button
              type="button"
              className="pill small browser-ask"
              title={uiText("Add this page to your draft")}
              onClick={ask}
              disabled={tab.loading || draftReadOnly}
            >
              <MessageCirclePlus size={15} />
              <span className="ellipsis">{actionName}</span>
            </button>
            {!tab.privateApp&&<Button
              plain
              icon={ExternalLink}
              label={uiText("Open in default browser")}
              onClick={() => openOutside(tab.url)}
            />}
          </>
        )}
        <Button plain label={uiText("Browser options")} icon={MoreHorizontal} aria-haspopup="menu" aria-expanded={!!actions} onClick={e=>menu(actions ? undefined : anchor(e,false,true))}/>
        <Button plain label={uiText("New tab")} icon={Plus} onClick={() => newTab(scope)} />
        <Button plain label={uiText("Close browser")} icon={X} onClick={closeBrowser} />
      </header>
      {(tabs.length > 1 || tab.url) && (
        <div className="browser-tabs" role="tablist" aria-label={uiText("Browser tabs")}>
          {tabs.map((item, index) => {
            const name = tabName(item)
            return (
              <div className="browser-tab" key={item.id} role="presentation">
                <button
                  role="tab"
                  title={name}
                  aria-label={name}
                  aria-selected={item.id === selected}
                  tabIndex={item.id === selected ? 0 : -1}
                  onClick={() => selectTab(scope, item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete') {
                      e.preventDefault()
                      void closeTab(scope, item.id).catch(toast)
                      return
                    }
                    const i =
                      e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? tabs.length - 1
                          : e.key === 'ArrowRight'
                            ? index + 1
                            : e.key === 'ArrowLeft'
                              ? index - 1
                              : undefined
                    if (i === undefined) return
                    e.preventDefault()
                    const next = tabs[(i + tabs.length) % tabs.length]
                    flushSync(() => selectTab(scope, next.id))
                    document.querySelector<HTMLElement>('.browser-tab [aria-selected=true]')?.focus()
                  }}
                >
                  {item.loading ? <Spinner size={13} /> : pins.includes(item.url)?<Pin size={13} aria-label={uiText("Pinned")}/>:<Globe size={13} aria-hidden="true" />}
                  <span className="ellipsis">{name}</span>
                </button>
                <Button
                  plain
                  label={'Close tab ' + name}
                  size={13}
                  icon={X}
                  onClick={() => void closeTab(scope, item.id).catch(toast)}
                />
              </div>
            )
          })}
        </div>
      )}
      <form className="browser-toolbar" onSubmit={submit}>
        <Button plain label={uiText("Back")} icon={ArrowLeft} disabled={!tab.back} onClick={() => control('back')} />
        <Button
          plain
          label={uiText("Forward")}
          icon={ArrowRight}
          disabled={!tab.forward}
          onClick={() => control('forward')}
        />
        <Button
          plain
          label={tab.loading ? uiText("Stop loading") : uiText("Reload")}
          icon={tab.loading ? X : RotateCw}
          size={16}
          disabled={!tab.url}
          onClick={() => control(tab.loading ? 'stop' : 'reload')}
        />
        {loaded && !tab.privateApp && !tab.detached && !readOnly &&
          <Button plain type="button" label={uiText("Add screenshot to draft")} icon={Camera} size={16}
            disabled={tab.loading || !tab.document} onClick={()=>capture(false)} />}
        <div className="browser-address">
          <input
            id="browser-address"
            ref={address}
            aria-label={uiText("Address or search")}
            aria-invalid={invalid}
            value={draft ?? tab.url}
            placeholder={uiText("Enter URL or search…")}
            autoCapitalize="off"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              edit(e.target.value)
              warn(false)
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => {
              if (!invalid) edit(undefined)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && (invalid || draft !== undefined)) {
                e.stopPropagation()
                warn(false)
                edit(undefined)
              }
            }}
          />
          {loaded && draft === undefined && (
            <Button plain size={14} icon={Copy} label={uiText("Copy link")} onClick={() => void copy(tab.url)} />
          )}
        </div>
      </form>
      {loaded && !tab.detached && <BrowserFind key={tab.id + ':' + tab.url} tab={tab} />}
      {invalid && (
        <p className="browser-warning" role="alert">
          Enter a search or an HTTP or HTTPS address without sign-in details.
        </p>
      )}
      {actions&&<Menu at={actions} items={items} close={()=>menu(undefined)}/>}
      {tab.sharing&&<div className="browser-sharing" role="status">
        <Eye size={15}/><span className="ellipsis">Sharing with {bot.name}</span>
        <button className="pill small" onClick={stop}>{uiText("Stop sharing")}</button>
      </div>}
      {login && login.id === tab.id && login.document === tab.document && !readOnly && <LoginChooser target={login} profile={owner.profile} onClose={()=>chooseLogin(undefined)}/>}
      {share &&
        share.id === tab.id &&
        share.url === tab.url &&
        share.document === tab.document &&
        share.scope === scope &&
        share.botId === bot.id &&
        botBrowser &&
        owner.sid &&
        !readOnly && (
          <Dialog label={'Share with '+bot.name+'?'} header onClose={()=>consent(undefined)} footer={<>
            <button className="secondary" onClick={()=>consent(undefined)}>{uiText("Cancel")}</button>
            <button className="pill" onClick={()=>{
              const chosen=share
              consent(undefined)
              if(!readOnly&&chosen.id===tab.id&&chosen.url===tab.url&&typeof chosen.document==='number'&&chosen.document===tab.document)
                void browserCommand({action:'share',id:chosen.id,url:chosen.url,document:chosen.document,enabled:true}).catch(toast)
            }}>{uiText("Share page")}</button>
          </>}><div className="dialog-body">{bot.name} can read visible text, the address and controls on <strong>{new URL(share.url).host}</strong>, scroll and highlight items. You’ll be asked before clicks or typing. Sharing ends when you leave this page.</div></Dialog>
        )}
      {signOut&&<Dialog label={uiText("Clear website data?")} header onClose={()=>confirmSignOut(false)} footer={<>
        <button className="secondary" onClick={()=>confirmSignOut(false)}>{uiText("Cancel")}</button>
        <button className="pill" onClick={()=>{confirmSignOut(false);void clearSiteData(scope).catch(toast)}}>{uiText("Clear data")}</button>
      </>}><div className="dialog-body">{uiText("Close")} {bot.name}’s browser tabs and clear website sign-ins and cached data on this device. Saved addresses, pins and Vault items stay in place.</div></Dialog>}
      {forget&&<Dialog label={uiText("Clear chat tabs?")} header onClose={()=>confirm(false)} footer={<>
        <button className="secondary" onClick={()=>confirm(false)}>{uiText("Cancel")}</button>
        <button className="pill" onClick={()=>{confirm(false);void forgetPages(scope).catch(toast)}}>{uiText("Clear tabs")}</button>
      </>}><div className="dialog-body">{uiText("Close all pages for this chat and forget their addresses. Pinned pages and website sign-ins stay on this device.")}</div></Dialog>}
      {tab.detached?<div className="browser-start">
        <PanelRightOpen size={32}/><h3>{uiText("Open in a separate window")}</h3>
        <button className="pill" onClick={()=>void browserCommand({action:'return',id:tab.id}).catch(toast)}>{uiText("Return to chat")}</button>
      </div>:tab.error ? (
        <div className="browser-start">
          <Globe size={34} />
          <h3>{uiText("Page unavailable")}</h3>
          <p role="alert">{errorWords(tab.error)}</p>
          <button type="button" className="pill" onClick={() => visit(tab.url)}>
            {uiText("Try again")}
          </button>
        </div>
      ) : tab.url ? (
        <WebPage id={tab.id} />
      ) : (
        <div className="browser-start">
          <Globe size={36} aria-hidden="true" />
          <h3>{uiText("Browse beside your chat")}</h3>
          <p>
            Open a page, then use <strong>{actionName}</strong> to add its title and link to your draft.
          </p>
          <div className="browser-links">
            {quickLinks.map(([name, url]) => (
              <button className="pill small" key={name} onClick={() => visit(url)}>
                {name}
                <ArrowUpRight size={13} />
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
})

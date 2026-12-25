import { say } from '../dialogText'
import { BrowserWindow, dialog, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { record, string } from '../../src/shared/identity'
import { allowGuardInPolicy, hardenFrameHtml, isolatedHeaders } from './isolation'
import type { WidgetView } from './widget'

const root = 'hq-plugin://widget/'
const doc = root + 'frame'
const api = root + 'request'
// This trusted shell and the untrusted widget have different security origins.
// The sandboxed frame can offer a MessagePort, but cannot read the shell nonce.
function shell(nonce: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  body,iframe{display:block;margin:0;border:0;height:100vh;width:100%}
  </style><iframe id="content" title="Dashboard widget" sandbox="allow-scripts"></iframe>
  <script>
  const frame=document.getElementById("content")
  const channel=crypto.randomUUID()
  let connected=false
  window.addEventListener("message",event=>{
    if(connected||event.source!==frame.contentWindow||event.data?.type!=="openclaw:widget-bridge-port-offer")return
    const port=event.ports[0]
    if(!port)return
    connected=true
    port.onmessage=async event=>{
      const d=event.data
      if(d?.type!=="openclaw:widget-bridge-request"||(d.ticket&&d.ticket!==channel))return
      const message={type:"openclaw:widget-bridge-response",id:d.id}
      try{
        const payload=JSON.stringify({method:d.method,params:d.params})
        if(payload.length>65536)throw Error()
        const result=await fetch("request",{method:"POST",headers:{"X-HQ-Widget":"${nonce}","Content-Type":"application/json"},body:payload})
        if(!result.ok)throw Error()
        port.postMessage({...message,ok:true,result:await result.json()})
      }catch{port.postMessage({...message,ok:false,error:"Request unavailable or declined. Refresh the dashboard and try again."})}
    }
    port.start()
    port.postMessage({type:"openclaw:widget-host-init",ticket:channel})
  })
  frame.src="frame"
  </script></html>`
}
const base =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; "
const framePolicy =
  base +
  "sandbox allow-scripts; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'"
// One widget inside HQ's own page. The page is the host here, so a policy that
// names the gateway's Control UI as the only ancestor would blank the frame.
export function widgetDocument(content: string, policy: string) {
  const kept = policy
    .split(',')
    .map((part) =>
      part
        .split(';')
        .filter((d) => d.trim() && !/^\s*frame-ancestors(\s|$)/i.test(d))
        .join(';'),
    )
    .filter((part) => part.trim())
    .join(',')
  return page(hardenFrameHtml(content), kept ? framePolicy + ', ' + allowGuardInPolicy(kept) : framePolicy)
}
function page(html: string, policy: string) {
  return new Response(html, {
    headers: isolatedHeaders(policy),
  })
}
export async function widgetWindow(
  view: WidgetView,
  content: string,
  policy: string,
  windows: Set<BrowserWindow>,
) {
  const site = session.fromPartition('hq-claw-widget-' + randomUUID(), { cache: false })
  site.setPermissionCheckHandler(() => false)
  site.setPermissionRequestHandler((_c, _p, done) => done(false))
  site.setDevicePermissionHandler(() => false)
  site.setDisplayMediaRequestHandler((_r, done) => done(null))
  site.on('will-download', (event) => event.preventDefault())
  const win = new BrowserWindow({
    title: view.title + ' · Dashboard widget',
    width: 900,
    height: 670,
    minWidth: 380,
    minHeight: 350,
    show: false,
    webPreferences: {
      session: site,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      disableDialogs: true,
      spellcheck: false,
    },
  })
  windows.add(win)
  const nonce = randomUUID()
  const valid = () => !win.isDestroyed() && view.valid()
  const deny = () => new Response(null, { status: 403 })
  const confirm = async (title: string, detail: string) => {
    if (!valid() || !win.isFocused()) throw Error()
    const result = await dialog.showMessageBox(win, {
      type: 'question',
      message: title,
      detail: view.title + '\n\n' + detail,
      buttons: [say('Cancel'), say('Continue')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (!valid() || !win.isFocused() || result.response !== 1) throw Error()
  }
  let count = 0,
    asking = false
  site.webRequest.onBeforeRequest((r, done) => {
    const allow =
      (r.resourceType === 'mainFrame' && r.url === root) ||
      (r.resourceType === 'subFrame' && r.url === doc) ||
      (r.url === api && r.method === 'POST') ||
      (['image', 'font', 'media'].includes(r.resourceType) && /^(data:|blob:)/.test(r.url))
    done({ cancel: !allow || !valid() })
  })
  site.protocol.handle('hq-plugin', async (r) => {
    if (!valid()) return deny()
    if (r.url === root && r.method === 'GET')
      return page(shell(nonce), base + "connect-src 'self'; frame-src 'self'; frame-ancestors 'none'")
    if (r.url === doc && r.method === 'GET')
      return page(
        hardenFrameHtml(content),
        policy ? framePolicy + ', ' + allowGuardInPolicy(policy) : framePolicy,
      )
    if (r.url !== api || r.method !== 'POST' || r.headers.get('x-hq-widget') !== nonce || count >= 12)
      return deny()
    count++
    try {
      const raw = await r.text()
      if (raw.length > 65536 || !valid()) return deny()
      const input = record(JSON.parse(raw))
      const result = await view.invoke(string(input.method), record(input.params), async (title, detail) => {
        if (asking) throw Error()
        asking = true
        try {
          await confirm(title, detail)
        } finally {
          asking = false
        }
      })
      return valid() ? Response.json(result ?? null) : deny()
    } catch {
      return deny()
    } finally {
      count--
    }
  })
  const web = win.webContents
  web.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  win.on('page-title-updated', (e) => e.preventDefault())
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-attach-webview', (e) => e.preventDefault())
  web.on('will-navigate', (e) => e.preventDefault())
  web.on('will-redirect', (e) => e.preventDefault())
  web.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || e.url !== doc) e.preventDefault()
  })
  const timer = setInterval(() => {
    if (!valid() && !win.isDestroyed()) win.destroy()
  }, 1500)
  win.once('closed', () => {
    view.close()
    clearInterval(timer)
    windows.delete(win)
    site.protocol.unhandle('hq-plugin')
    site.webRequest.onBeforeRequest(null)
    void site.clearData().catch(() => {})
    void site.closeAllConnections().catch(() => {})
  })
  try {
    await win.loadURL(root)
    if (!valid()) throw Error()
    win.show()
  } catch {
    if (!win.isDestroyed()) win.destroy()
    throw Error('Cannot open this widget. Refresh the dashboard.')
  }
}

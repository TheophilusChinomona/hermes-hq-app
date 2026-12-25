export type BrowserState = {
  url: string
  title: string
  back: boolean
  forward: boolean
  loading: boolean
  document?:number
  sharing?:boolean
  /** The Bot has outlined something on this page. */
  marks?:boolean
  detached?:boolean
  privateApp?:boolean
  error?: string
}

export type LoginTarget={id:string;origin:string;document:number}
export type BrowserShortcut = 'find' | 'next' | 'previous' | 'refresh'
export type BrowserMatch = { ticket: string; ordinal: number; count: number }
export type BrowserEvent = { kind: 'browser'; id: string } & (
  | { shortcut: BrowserShortcut }
  | { match: BrowserMatch }
  | { sharing:boolean } | { marks:boolean } | { detached:boolean } | { state: BrowserState } | { open: string } | { address: true } | { escape: true }
)

type Bounds = { x: number; y: number; width: number; height: number }

export type BrowserCommand =
  | { action: 'go'; id: string; scope: string; url: string }
  | { action: 'show'; id: string; bounds: Bounds }
  | { action: 'find'; id: string; document: number; ticket: string; query: string; step?: 'previous' | 'next' }
  | { action: 'stopFind'; id: string; ticket: string }
  | { action:'clearData'; id:string }
  | { action:'share'; id:string; enabled:true; url:string; document: number }
  | { action:'share'; id:string; enabled:false; url:string; document?: number }
  | {action:'bind';id:string;sid:string}
  | {action:'detach'|'return';id:string}
  | {action:'clearMarks';id:string}
  | { action: 'hide' | 'close' | 'back' | 'forward' | 'reload' | 'stop' | 'focus'; id: string }

export function browserURL(raw: string) {
  try {
    const url = new URL(raw)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
      return url.href
  } catch {
    // Search terms and incomplete addresses must be resolved before navigation.
  }
}

// The browser's native surface uses window points. Round both edges independently
// so fractional layout or a zoom change cannot overlap the adjacent controls.
export function browserBounds(box: Bounds, zoom: number, limit: Pick<Bounds, 'width' | 'height'>) {
  const x = Math.max(0, Math.round(box.x * zoom))
  const y = Math.max(0, Math.round(box.y * zoom))
  const width = Math.min(limit.width, Math.round((box.x + box.width) * zoom)) - x
  const height = Math.min(limit.height, Math.round((box.y + box.height) * zoom)) - y
  if (width > 0 && height > 0) return { x, y, width, height }
}

// The address bar accepts the same three inputs as HQ: web links, local
// development hosts (HTTP by default), and searches. Never search a blocked URL.
export function addressURL(input: string) {
  const text = input.trim()
  if (!text) return
  const local = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i.test(text)
  if (local) return browserURL('http://' + text)
  if (/^https?:/i.test(text)) return browserURL(text)
  if (/^[^\s/:@]+\.[^\s/:@]+(?::\d+)?(?:[/?#]|$)/.test(text)) return browserURL('https://' + text)
  if (/^([a-z][\w+.-]*:|[./\\]|[^\s/]+@)/i.test(text)) return
  return 'https://www.google.com/search?q=' + encodeURIComponent(text)
}

export type LinkPreview={title?:string;icon?:string}
export function previewURL(raw:string){
  if(typeof raw!=='string'||raw.length>2048)return
  try{
    const url=new URL(raw)
    if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||
      !/^[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}$/i.test(url.hostname)||
      /\.(localhost|local|onion|lan|home|internal|arpa|invalid|test|example)$/i.test(url.hostname)||
      /\/(?:sign-?in|log-?in|auth|oauth2?|authorize|reset-?password|confirm|logout|signout|verify|invite)(?:[./]|$)/i.test(url.pathname)||
      /(?:token|signature|access[-_]?key|password|auth|email|nonce|code|jwt|session|secret|credential|ticket|signed|invite)=/i.test(url.search))return
    url.hash=''
    return url
  }catch{return}
}

export type SavedPages={pages:string[];active?:string;pins:string[]}
export type PageOwner={profile:string;sid?:string}
export type BrowserHistoryCommand=PageOwner & (
  | {action:'restore';scope:string;remember:boolean;signIns:boolean}
  | {action:'save';pages:string[];active?:string}
  | {action:'pin';url:string;enabled:boolean}
  | {action:'forget'}
)
export function isLoopbackHost(host: string): boolean {
  const value = host.trim().toLowerCase()
  if (!value) return false
  if (/^(?:[a-z0-9_-]+\.)*localhost\.?$/.test(value)) return true
  const bare = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (/^(?:127|0)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(bare)) return true
  if (bare === '::' || bare === '::1' || /^(?:0{1,4}:){7}0{0,3}[01]$/.test(bare)) return true
  if (/^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(bare)) return true
  if (/^::ffff:(?:0|[0-9a-f]{1,2}):[0-9a-f]{1,4}$/.test(bare)) return true
  if (/^::ffff:(?:127|0)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(bare)) return true
  return false
}

// A gateway may report a model server's base URL as a browser destination.
export function isLocalModelAPI(address: string) {
  const url = new URL(address)
  if (!isLoopbackHost(url.hostname)) return false
  try {
    return /\/v\d+(?:\/(?:models|chat\/completions|completions|responses|embeddings))?\/?$/i.test(decodeURIComponent(url.pathname))
  } catch {
    return false
  }
}

export function savedURL(raw:string){
  if(typeof raw!=='string'||raw.length>4096)return
  const safe=browserURL(raw)
  if(!safe||safe.length>4096)return
  const url=new URL(safe)
  // Never reopen one-time login, reset and sign-out callbacks.
  if(/\/(?:auth|oauth2?|callback|authorize|reset-?password|confirm|logout|signout|verify)(?:[./]|$)/i.test(url.pathname)||
    /(?:^|[?&#])(?:[\w.-]*[_-])?(?:token|signature|access[-_]?key|password|auth|nonce|code|jwt|session|secret|credential|ticket|signed|invite)=/i.test(url.search+url.hash))return
  return safe
}

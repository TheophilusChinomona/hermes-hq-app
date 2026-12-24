import { linkedFace, type LinkedBot } from './linkedBots'

export type AccessToken = {client:string; secret:string}
export type NearbyClaw={name:string;host:string;port:number;address?:string}
export type OpenClawLogin = {
  stayInPicker?: boolean
  management?:boolean
  tlsFingerprint?:string
  address: string
  name: string
  /** Only an explicit reauthentication may reuse an existing device identity. */
  gateway?: string
  method: 'token' | 'password' | 'setup'
  secret: string
}
export type GatewayLogin = {
  stayInPicker?: boolean
  address:string
  name:string
  method?:'browser'|'password'
  username?:string
  password?:string
  access?:AccessToken
}
export type SignInOptions = {
  /** The normalized HTTPS address that Electron checked. */
  address:string
  version?:string
  browser?:string
  password:boolean
  protected:boolean
  outdated:boolean
  olderRelease?: {date:string; canUpdate:boolean}
  openClaw?:boolean
}

export type GatewayBot = {profile:string; name:string; unread:number; working:boolean; attention?:string; face?:LinkedBot['face']
  /** The Bot has a photo that its window has not loaded yet. Only the owner's report carries this. */
  photoPending?:boolean}
export type GatewayPresence = {state:'online'|'offline'|'connecting'|'closed'; bots:GatewayBot[]}
export type GatewaySection = GatewayPresence & {id:string; name:string; engine?: 'openclaw'; background?: boolean; sleeping?: boolean}
export type BrowseSection = Omit<GatewaySection, 'bots'> & {row:string; bots:(GatewayBot & {row:string})[]}
export type BrowseRequest = {view:string; action:'start'|'refresh'|'stop'|'open'; row?:string}
export type BrowseResult = {sections?:BrowseSection[]; local?:{profile:string; sid?:string}}
// Read markers are scoped to their own account in the main process. Never
// include them in a GatewaySection returned to another account's window.
export type GatewayMarker = {profile: string; through: number; mutedUntil: number; unread: boolean}
export type GatewaySnapshot = GatewayPresence & {
  markers: GatewayMarker[]
  alerts?: Pick<import('./notifications').NotificationPrefs, 'notifications' | 'disabledAlerts'> & { projectNotify?: {profile:string; session:string}[] }
}

const reauthPattern =
  /sign[ -]?in(?: to [\w ]+)? again|did not accept this sign-in|refused this sign-in|session expired|token expired|unauthoriz|not authorized|invalid credentials|access refused|401\b/i

export function needsReauth(error?: string): boolean {
  return !!error && reauthPattern.test(error)
}

export function safePresence(value:GatewayPresence, drawings=false):GatewayPresence {
  const state=value.state
  if(!['online','offline','connecting','closed'].includes(state) || !Array.isArray(value.bots)) throw Error('Invalid gateway summary.')
  if(state !== 'online') return {state,bots:[]}
  // Photos are small copies. Past this total the rest keep their drawn faces.
  let room=4_000_000
  const fits=(face:NonNullable<GatewayBot['face']>)=>{
    const {image,...drawn}=face
    return !image || (room-=image.length)>=0 ? face : drawn
  }
  return {state,bots:value.bots.slice(0,500).map(({profile,name,unread,working,attention,face})=>{
    if(typeof profile!=='string'||!profile||profile.length>512||typeof name!=='string')throw Error('Invalid Bot summary.')
    return {profile,name:name.slice(0,160),unread:Math.max(0,Math.min(10000,Math.floor(Number(unread)||0))),working:!!working,
      ...(drawings && face ? {face:fits(linkedFace(face,profile))} : {}),
      ...(typeof attention==='string' && attention.length && attention.length<=512?{attention}:{})}
  })}
}


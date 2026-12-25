import type {GroupsCapabilitiesResult,GroupsStateResult,Room} from '../../vendor/hermes/gateway-contract.generated'
import type {Message,Question} from './types'
// App-managed groups use a separate namespace. A room with a similar name on
// the gateway is still an independent hosted group.
export type AppStatus={
 dismissals?: { anchor: string; receipt: Message }[]
 prompts:Question[];holds:string[];holdDetection:boolean;omitted:number;retry?:string;reconcile?:string
 activity:{at:number;who?:string;text:string}[]
}
export type GroupState=GroupsStateResult&{app?:AppStatus}
export type GroupCapabilities=GroupsCapabilitiesResult&{appGroups?:boolean}
export type LocalGroupRequest=
 |{action:'create';name:string;members:string[];id:string;image?:string;solo?:boolean}
 |{action:'photo';id:string;image:string|null}
 |{action:'membership';id:string;profile:string;member:boolean}
 |{action:'holds';id:string;enabled:boolean;revision:number}
 |{action:'reconcile';id:string;turn:string}
 |{action:'retry';id:string;entry:string}
/** `photoHere`: the shared copy had no space for the photo, so only this Mac shows it. */
export type LocalGroupResponse={room:Room;photoHere?:boolean}
// The gateway's shared copy leaves out a longer photo, so both apps shrink theirs to fit.
export const groupPhotoLimit=24000
export const sharedGroupPhoto=(v:unknown):v is string=>typeof v==='string'&&v.length<=groupPhotoLimit&&
 /^data:image\/(?:webp|jpeg|png);base64,[a-zA-Z0-9+/=]+$/.test(v)
export const appMethods=['groups.rename','groups.members.update','groups.disband','groups.stop']
export const appGroup=(id:string)=>/^hq-app-[a-f0-9]{32}$/.test(id)

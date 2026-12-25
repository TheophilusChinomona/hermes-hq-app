export const shellRoute='/api/plugins/hermes-hq-push/terminal'
export const maxShells=8
export const maxKeys=65536
export const faces=['SF Mono','Menlo','Hack Nerd Font'] as const
export type Face=typeof faces[number]
export type ShellSize={cols:number;rows:number}
export type ShellHandshake=ShellSize&{session:string;since:number}
// machine: the name of another saved gateway this tab's shell runs on.
export type ShellTab={key:string;name:string;machine?:string}
export type ShellView={
 computer:string
 // Other saved gateways a tab can open on.
 machines?:{id:string;name:string}[]
 allowed:boolean
 requireUnlock:boolean
 open:boolean
 size:number
 face:Face
 tabs:ShellTab[]
 fresh?:boolean
 selected?:string
}
export type ShellRequest=
 |{action:'inspect'|'allow'|'forget'}
 |{action:'lock';enabled:boolean}
 |{action:'close'|'add';page:string}
 // fresh: start in a new tab, so a reviewed command never lands in a busy shell.
 |{action:'open';page:string;fresh?:true}
 |{action:'font';page:string;face:Face;size:number}
 |{action:'attach'|'resize';page:string;key:string;size:ShellSize}
 |{action:'consumed';page:string;key:string;bytes:number}
 |{action:'keys';page:string;key:string;bytes:Uint8Array}
 |{action:'move';page:string;key:string;by:-1|1}
 |{action:'rename';page:string;key:string;name:string}
 |{action:'select'|'end'|'remove';page:string;key:string}
 |{action:'addOn';page:string;machine:string}
export type ShellPhase='connecting'|'retrying'|'connected'|'stopped'|'ended'
export type ShellEvent={kind:'shells';page:string}&(
 |{type:'lock'|'changed'}
 |{type:'status';key:string;phase:ShellPhase;message:string;reset?:boolean}
 |{type:'output';key:string;data:Uint8Array}
)

// The two sides agree on this sentence, so the page can offer the update instead of only naming it.
export const shellAddOn='To use Terminal, update the HQ add-on to version 0.9.25 or later.'
/** The open tab a command for the computer running Hermes may go to. A shell on another gateway never gets it. */
export const tabForCommand=({tabs,selected}:Pick<ShellView,'tabs'|'selected'>)=>{
 const own=tabs.filter(t=>!t.machine)
 return own.find(t=>t.key===selected)??own[0]
}
export function validSize(size:ShellSize){
 return size && Number.isInteger(size.cols) && size.cols>0 && size.cols<=2000 &&
 Number.isInteger(size.rows) && size.rows>0 && size.rows<=1000
}
export function shellFailure(code:number){
 switch(code){
 case 1000:return 'Shell ended.'
 case 4409:return 'This session is open in another window.'
 case 4403:return 'Terminal is turned off on this computer.'
 case 4501:return 'This computer doesn’t support Terminal.'
 case 4429:return 'All eight shells are in use. End a shell to make room.'
 case 4400:case 4500:return 'The computer refused this shell.'
 case 404:return 'The relay couldn’t reach Terminal. Check the add-on and relay versions.'
 }
}

export function pasteText(text:string){
 // A paste can include an escape that ends bracketed paste mode, or hidden
 // control keys. Only accept printable text, tabs and reviewed newlines.
 return text.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,'')
}

// Queries never read the clipboard. Only plain text can be offered for review.
export function shellCopyOffer(payload:string){
 if(payload.length>87386 || !/^c?;[a-zA-Z0-9+/]+={0,2}$/.test(payload))return
 try{
  const binary=atob(payload.slice(payload.indexOf(';')+1))
  if(!binary.length||binary.length>maxKeys)return
  const value=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,ch=>ch.charCodeAt(0)))
  if(value && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value))return value
 }catch{ /* Ignore malformed base64 or non-text output. */ }
}

export const terminalKeys=[['Esc','\x1b'],['Tab','\t'],['←','\x1b[D'],['↑','\x1b[A'],['↓','\x1b[B'],['→','\x1b[C'],['Home','\x1b[H'],['End','\x1b[F']] as const

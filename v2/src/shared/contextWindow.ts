import type {SettingDraft} from './agent'
export const sizes=[1000000,400000,256000,200000,128000,64000]
export const sizeLabel=(v:number)=>v>=1000000?v/1000000+'M':v>=1000?v/1000+'K':v.toLocaleString()
export function parseWindow(raw:string):SettingDraft{
 const text=raw.trim().toLowerCase().replace(/[\s,_]/g,'').replace(/tokens$/,'')
 if(text==='0'||text==='auto'||text==='automatic')return {value:0,raw}
 const match=/^(\d+(?:\.\d+)?)([km]?)$/.exec(text)
 if(!match)return {value:null,raw,error:'Enter a token count such as 200K, or 0 for Automatic.'}
 const n=Math.round(Number(match[1])*(match[2]==='m'?1000000:match[2]==='k'?1000:1))
 if(!Number.isSafeInteger(n)||n>100000000||n<64000)return {value:null,raw,error:'Use 64K to 100M tokens, or 0 for Automatic.'}
 return {value:n,raw}
}

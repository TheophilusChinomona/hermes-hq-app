export const hqLinks = {
  website: 'https://gethermeshq.com',
  github: 'https://github.com/mrcharlesiv/hermes-hq-app',
  discord: 'https://discord.gg/KP9cDXD6ET',
} as const

import type { ChatMenu } from './chatMenu'

export type DesktopMenu={
  ready:boolean
  editing?:boolean
  recordingShortcut?:boolean
  places:{id:string;label:string}[]
  tasks?:boolean
  canUseTasks?:boolean
  canUseFavorites?:boolean
  canMemo?:boolean
  botChat?:boolean
  terminal?:boolean
  recent?: {id:string;label:string;room?:boolean}[]
  talk?:'live'|'muted'
  chat?:ChatMenu
}
// HQ reserves the ninth shortcut for the last visible place on a long rail.
export function placeNumber(index:number,count:number){
 if(index<0||index>=count)return
 if(index<8)return index+1
 if(index===count-1)return 9
}

export const interfaceFonts = [
  ['standard', 'Default (Inter)'], ['nous', 'Nous'], ['system', 'System'], ['mono', 'Monospaced'],
  ['avenir', 'Avenir Next'], ['barlowCondensed', 'Barlow Condensed'], ['baskerville', 'Baskerville'],
  ['bebasNeue', 'Bebas Neue'], ['charter', 'Charter'], ['courier', 'Courier New'],
  ['georgia', 'Georgia'], ['gillSans', 'Gill Sans'], ['manrope', 'Manrope'], ['optima', 'Optima'],
  ['outfit', 'Outfit'], ['palatino', 'Palatino'], ['sora', 'Sora'], ['spaceGrotesk', 'Space Grotesk'],
  ['trebuchet', 'Trebuchet MS'], ['verdana', 'Verdana'],
] as const

export const textSizes = [
  ['small', 'Small'], ['standard', 'Standard'], ['large', 'Large'], ['larger', 'Extra large'], ['largest', 'Largest'],
] as const

export function stepTextSize(scale: string | undefined, step: number) {
  const index = textSizes.findIndex(([id]) => id === scale)
  if (!step) return 'standard'
  return textSizes[Math.min(textSizes.length - 1, Math.max(0, (index < 0 ? 1 : index) + step))][0]
}

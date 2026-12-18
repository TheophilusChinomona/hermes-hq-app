// The settings wire substitutes the local gateway account id on each device.
export const commandKey='hq.favorite-commands|{account}'
export function commandStars(value:unknown){
 if(!Array.isArray(value))return []
 return [...new Set(value.flatMap(item=>typeof item==='string'&&/^\/[a-z0-9][\w.:/-]{0,127}$/i.test(item)?[item.toLowerCase()]:[]))].slice(-50)
}
export function toggleCommand(current:string[],command:string){
 const key=command.toLowerCase()
 return commandStars(current.includes(key)?current.filter(c=>c!==key):[...current,key])
}
export function commandGroups<T extends string[]>(entries:T[],stars:string[]){
 const rank=new Map(stars.map((name,index)=>[name,index]))
 const top:T[]=[],rest:T[]=[]
 for (const e of entries)(rank.has(e[0].toLowerCase())?top:rest).push(e)
 top.sort((a,b)=>rank.get(a[0].toLowerCase())!-rank.get(b[0].toLowerCase())!)
 return [top,rest] as const
}

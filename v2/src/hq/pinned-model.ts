/** Preserve roster order and identity; extra pins stay reachable as ordinary rows. Pins the owner has dragged into
 *  place (pinned-order.ts) come first in that order; a pin never placed keeps its roster place after them. */
export const pinnedTiles = <T extends {pinned?:boolean}>(rows:readonly T[],enabled:boolean,keyOf?:(row:T)=>string,order:readonly string[]=[]):T[] =>
  enabled ? orderPins(rows.filter(row=>row.pinned),keyOf,order).slice(0,6) : []

function orderPins<T>(rows:readonly T[],keyOf:((row:T)=>string)|undefined,order:readonly string[]):T[] {
  if(!keyOf || !order.length) return rows.slice()
  const rank=new Map(order.map((key,index)=>[key,index]))
  return rows.map((row,index)=>({row,index,rank:rank.get(keyOf(row)) ?? Infinity}))
    .sort((a,b)=>a.rank-b.rank || a.index-b.index).map(entry=>entry.row)
}

/** `keys` with the one at `from` moved to `to`. */
export function movedKey<T>(keys:readonly T[],from:number,to:number):T[] {
  const next=keys.slice()
  next.splice(to,0,...next.splice(from,1))
  return next
}

/** The saved order after a drop: the tiles' new order (`after`) fills the places the tiles (`before`) held in it, so a
 *  pin filtered out of view keeps its own; tiles that were never placed follow. Past `limit` keys, the oldest keys
 *  not on screen (unpinned or deleted bots) go first. */
export function nextPinOrder(saved:readonly string[],before:readonly string[],after:readonly string[],limit=64):string[] {
  const shown=new Set(before),queue=after.slice()
  const placed=[...saved.map(key=>shown.has(key) ? queue.shift() ?? key : key),...queue]
  let extra=placed.length-limit
  return extra>0 ? placed.filter(key=>shown.has(key) || extra--<=0) : placed
}

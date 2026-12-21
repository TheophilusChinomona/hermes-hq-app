import type { Ops } from './types'

type Graph = Ops['learningGraph'][1]
type Node = Graph['nodes'][number]
export type Point = { x: number; y: number }
export type Camera = Point & { scale: number }
export type Star = Point & { node: Node; cluster: number; radius: number }
export const tones = ['indigo', 'green', 'blue', 'teal', 'pink', 'orange'] as const
export const category = (n: Node) => n.category.trim() || (n.kind === 'Memory' ? 'Memory' : 'General')

export function constellation(graph: Graph) {
  const groups = new Map<string, Node[]>()
  for (const node of graph.nodes) {
    const key = category(node)
    const group = groups.get(key) ?? []
    group.push(node)
    groups.set(key, group)
  }
  const ordered = [...groups].sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b))
  const radius = (count: number) => 24 + 18 * Math.sqrt(count - 1)
  const largest = radius(ordered[0]?.[1].length || 1)
  const ring = ordered.length < 2 ? 0 : (largest + 38) / Math.sin(Math.PI / ordered.length)
  const stars = new Map<string, Star>()
  const clusters = ordered.map(([name, group], cluster) => {
    const angle = cluster * 2 * Math.PI / ordered.length - Math.PI / 2
    const x = ring * Math.cos(angle), y = ring * Math.sin(angle)
    group.sort((a, b) => b.uses - a.uses || a.id.localeCompare(b.id))
    group.forEach((node, i) => {
      const theta = i * Math.PI * (3 - Math.sqrt(5))
      const distance = 18 * Math.sqrt(i)
      stars.set(node.id, {
        node, cluster, radius: Math.min(7, 3 + Math.log1p(Math.max(0, node.uses))),
        x: x + distance * Math.cos(theta), y: y + distance * Math.sin(theta),
      })
    })
    return { name, x, y, radius: radius(group.length), count: group.length, tone: tones[cluster % tones.length] }
  })
  const edges = graph.edges.flatMap(({ a, b }) => {
    const from = stars.get(a), to = stars.get(b)
    return from && to ? [{ from, to }] : []
  })
  return { clusters, stars: [...stars.values()], edges, extent: ring + largest }
}

export function project(point: Point, camera: Camera) {
  return { x: (point.x - camera.x) * camera.scale, y: (point.y - camera.y) * camera.scale }
}

// Coordinates are relative to the canvas centre. During pinch, the point below
// the old midpoint should land below the new midpoint even as scale changes.
export function moveCamera(view: Camera, from: Point, to: Point, factor: number, fit: number, extent: number) {
  const scale = Math.max(fit * 0.75, Math.min(12, view.scale * factor))
  const axis = (key: keyof Point) => Math.max(-extent, Math.min(extent,
    view[key] + from[key] / view.scale - to[key] / scale))
  return { x: axis('x'), y: axis('y'), scale }
}

export function nearest<T extends Point>(items: T[], point: Point, reach: number) {
  let found: T | undefined
  for (const item of items) {
    const distance = Math.hypot(point.x - item.x, point.y - item.y)
    if (distance <= reach) {
      found = item
      reach = distance
    }
  }
  return found
}

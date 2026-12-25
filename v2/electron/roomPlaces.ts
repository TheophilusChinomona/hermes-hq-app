import { readMarkers, readRoomPlaces, type RoomPlace } from './closedRoster'
import type { GatewayMarker } from '../src/shared/gateways'

type File = { read(): unknown; save(kept: Kept): void }
type Kept = { places: RoomPlace[]; marks: GatewayMarker[] }
type Known = { places: Map<string, RoomPlace>; marks: Map<string, GatewayMarker> }

/** What only a gateway's own window knows: which groups this device hid or pinned there, and what
 * was read. It is kept for when that window is closed. Nothing here is a name or a message. */
export class RoomPlaces {
  private known = new Map<string, Known>()
  constructor(private file: (id: string) => File) {}

  private get(id: string): Known | undefined {
    let known = this.known.get(id)
    if (known) return known
    const saved = this.file(id).read() as Partial<Kept> | undefined
    if (!saved || !Array.isArray(saved.places)) return
    known = { places: readRoomPlaces(saved.places), marks: readMarkers(saved.marks) }
    this.known.set(id, known)
    return known
  }

  /** Undefined until the gateway's window has reported once: a group could be hidden there. */
  of(id: string): ReadonlyMap<string, RoomPlace> | undefined {
    return this.get(id)?.places
  }

  marks(id: string): ReadonlyMap<string, GatewayMarker> | undefined {
    return this.get(id)?.marks
  }

  /** The window's own list of placed groups is the truth. An empty one is kept too. */
  note(id: string, groups: unknown, marks: ReadonlyMap<string, GatewayMarker>) {
    if (!Array.isArray(groups)) return
    const places = readRoomPlaces(groups)
    const text = (rows?: ReadonlyMap<string, RoomPlace>) =>
      rows && JSON.stringify([...rows.values()].sort((a, b) => (a.profile < b.profile ? -1 : 1)))
    const before = this.get(id)
    // A window that is still loading reports no Bots yet, or no groups. What it leaves out stays.
    const kept = new Map([...(before?.marks ?? [])].filter(([profile]) => !marks.has(profile)))
    this.known.set(id, { places, marks: new Map([...kept, ...marks].slice(-1000)) })
    if (text(before?.places) !== text(places)) this.save(id)
  }

  /** The window closed. Marks change with every message, so they are written only now. */
  closed(id: string) {
    if (this.known.has(id)) this.save(id)
  }

  forget(id: string) {
    this.known.delete(id)
  }

  private save(id: string) {
    const { places, marks } = this.known.get(id)!
    this.file(id).save({ places: [...places.values()], marks: [...marks.values()] })
  }
}

import { useEffect, useRef, useState } from 'react'
import { get, set, toast, useHQ } from '../store'
import { tileName, tileSource as identity, type Tile } from '../shared/tiles'
import { reportPins, sameReport, type ReportItem, type ReportPage } from '../shared/tileWindow'
import { tileDocument } from './TilePreview'
import { pageStyle, themedPage } from '../shared/pageTheme'
import { usePageTheme } from '../pageTheme'
import { useTileBoard, useTileData } from './tileData'

export async function openTileWindow(page: string) {
  const id = crypto.randomUUID()
  try {
    if (await window.hq.call('tileWindow', { id, action: 'open' })) set({ tileMonitor: { id, page } })
  } catch (e) {
    toast(e)
  }
}

function Item({
  pin,
  fresh,
  update,
}: {
  pin: Tile
  fresh: boolean
  update: (item: Partial<ReportItem>) => void
}) {
  // Polling for page membership must not override a report's refresh interval.
  const { data, value, error, loading, failures, reload } = useTileData(pin, false, fresh)
  useEffect(() => {
    function refresh(event: Event) {
      if ((event as CustomEvent).detail === pin.id) reload()
    }
    document.addEventListener('hq-tile-refresh', refresh)
    return () => document.removeEventListener('hq-tile-refresh', refresh)
  }, [pin.id, reload])
  useEffect(() => {
    if (loading) return
    const page = value?.type === 'text' && !data ? tileDocument(value.data || '') : undefined
    update({ data, html: page?.text, error: !!error })
    const seconds = data?.seconds ?? (page?.seconds || (pin.jobId || error ? 30 : 0))
    if (!seconds) return
    const timer = setTimeout(reload, 1000 * Math.max(seconds, Math.min(seconds * 2 ** failures, 3600)))
    return () => clearTimeout(timer)
  }, [data, value, error, loading, pin.jobId, failures, reload])
  return null
}

type MonitorProps = { id: string; page: string }

function closed(id: string) {
  if (get().tileMonitor?.id === id) set({ tileMonitor: undefined })
}

// Keep the read surface in the owning desktop, including its local approvals.
// Mount a fresh board only for a visible presentation generation. Unmounting
// cancels membership and item timers, listeners and queued preview reads.
export default function TileMonitor(props: MonitorProps) {
  const { id } = props
  const [generation, display] = useState<number>()
  useEffect(() => {
    const off = window.hq.tileListen((event) => {
      if (event.id !== id) return
      if (event.state === 'closed') closed(id)
      else display(event.state === 'visible' ? event.generation : undefined)
    })
    // Subscribe before sampling. The window can close while this module loads.
    void window.hq
      .call('tileWindow', { id, action: 'check' })
      .then((open) => {
        if (!open) closed(id)
      })
      .catch(() => closed(id))
    return () => {
      off()
      void window.hq.call('tileWindow', { id, action: 'close' }).catch(() => {})
    }
  }, [id])
  return generation === undefined ? null : <Report key={generation} {...props} generation={generation} />
}

function Report({ id, page, generation }: MonitorProps & { generation: number }) {
  const last = useRef<ReportPage>(undefined)
  const theme = usePageTheme()
  const { dark, contrast, tokens } = theme
  const approvals = useHQ((s) => s.prefs.tilePreviews)
  const hidden = useHQ((s) => s.prefs.hiddenArtifacts)
  const bots = useHQ((s) => s.bots)
  const revision = useHQ((s) => s.artifactRevision)
  const [items, change] = useState(new Map<string, Partial<ReportItem>>())
  const { board: value, reload, loading, error } = useTileBoard(revision)
  const pins = reportPins(value, page, bots, approvals, hidden)
  const name = value?.pages.find((p) => p.id === page)?.name ?? 'Tiles'
  const visible = JSON.stringify(pins.map(identity))
  useEffect(() => {
    const keep = new Set(pins.map(identity))
    change((old) =>
      [...old.keys()].some((key) => !keep.has(key))
        ? new Map([...old].filter(([key]) => keep.has(key)))
        : old,
    )
  }, [visible])
  function update(key: string, item: Partial<ReportItem>) {
    change((old) => new Map(old).set(key, item))
  }
  useEffect(() => {
    if (loading) return
    const timer = setTimeout(reload, 30000)
    return () => clearTimeout(timer)
  }, [loading])
  useEffect(() => {
    if (!value && !error) return
    const timer = setTimeout(() => {
      const frames = pins.map((p) => {
        const item = items.get(identity(p))
        return {
          title: tileName(p),
          owner: bots.find((b) => b.id === p.profile)?.name || p.profile,
          ...item,
          ...(item?.html && { html: themedPage(item.html, pageStyle(item.html, theme)) }),
          ...(error && { error: true }),
        }
      })
      const page = { name, dark, contrast, tokens, items: frames }
      if (sameReport(last.current, page)) return
      last.current = page
      void window.hq
        .call('tileWindow', { id, action: 'show', generation, page })
        .then((open) => {
          if (!open) closed(id)
        })
        .catch(() => closed(id))
    }, 80)
    return () => clearTimeout(timer)
  }, [id, generation, value, items, approvals, hidden, bots, theme, error])
  return (
    <>
      {pins.map((pin) => (
        <Item
          key={identity(pin)}
          pin={pin}
          fresh={generation > 1}
          update={(item) => update(identity(pin), item)}
        />
      ))}
    </>
  )
}

import { useEffect, useState } from 'react'
import { get, set, toast, useHQ } from '../store'
import { tileName, tileOwner, tilePage, tileSource as identity, type Tile } from '../shared/tiles'
import type { ReportItem } from '../shared/tileWindow'
import { staticPage } from './TilePreview'
import { useTileBoard, useTileData } from './tileData'

export async function openTileWindow(page: string) {
  const id = crypto.randomUUID()
  try {
    if (await window.hq.call('tileWindow', { id, action: 'open' })) set({ tileMonitor: { id, page } })
  } catch (e) {
    toast(e)
  }
}

function Item({ pin, update }: { pin: Tile; update: (item: Partial<ReportItem>) => void }) {
  // Polling for page membership must not override a report's refresh interval.
  const { data, value, error, loading, failures, reload } = useTileData(pin, false)
  useEffect(() => {
    function refresh(event: Event) {
      if ((event as CustomEvent).detail === pin.id) reload()
    }
    document.addEventListener('hq-tile-refresh', refresh)
    return () => document.removeEventListener('hq-tile-refresh', refresh)
  }, [pin.id, reload])
  useEffect(() => {
    if (loading) return
    const page = value?.type === 'text' && !data ? staticPage(value.data || '') : undefined
    update({ data, html: page?.text, error: !!error })
    const seconds = data?.seconds ?? (page?.seconds || (pin.jobId || error ? 30 : 0))
    if (!seconds) return
    const timer = setTimeout(reload, 1000 * Math.max(seconds, Math.min(seconds * 2 ** failures, 3600)))
    return () => clearTimeout(timer)
  }, [data, value, error, loading, pin.jobId, failures, reload])
  return null
}

// Keep the read surface in the owning desktop, including its local approvals.
// The separate window has no desktop IPC, only a one-way presentation feed.
export default function TileMonitor({
  id,
  page,
  dark,
  contrast,
}: {
  id: string
  page: string
  dark: boolean
  contrast: boolean
}) {
  const approvals = useHQ((s) => s.prefs.tilePreviews)
  const hidden = useHQ((s) => s.prefs.hiddenArtifacts)
  const bots = useHQ((s) => s.bots)
  const revision = useHQ((s) => s.artifactRevision)
  const [items, change] = useState(new Map<string, Partial<ReportItem>>())
  const { board: value, reload, loading, error } = useTileBoard(revision)
  const pins =
    value?.pins.filter(
      (p) =>
        p.kind === 'file' &&
        tileOwner(bots, p.profile, value) &&
        /(?:\.html?|\.tile\.json)$/i.test(p.value) &&
        tilePage(value.pages, p) === page &&
        approvals.includes(value.previewKeys[p.id]) &&
        !hidden.includes(JSON.stringify([p.profile, p.value])),
    ) ?? []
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
    let active = true
    const send = async () => {
      const frames = pins.map((p) => ({
        title: tileName(p),
        owner: bots.find((b) => b.id === p.profile)?.name || p.profile,
        ...items.get(identity(p)),
        ...(error && { error: true }),
      }))
      const open = await window.hq
        .call('tileWindow', { id, action: 'show', page: { name, dark, contrast, items: frames } })
        .catch(() => false)
      if (active && !open && get().tileMonitor?.id === id) set({ tileMonitor: undefined })
    }
    const timer = setTimeout(() => void send(), 80)
    const heartbeat = setInterval(async () => {
      const open = await window.hq.call('tileWindow', { id, action: 'check' }).catch(() => false)
      if (active && !open && get().tileMonitor?.id === id) set({ tileMonitor: undefined })
    }, 5000)
    return () => {
      active = false
      clearTimeout(timer)
      clearInterval(heartbeat)
    }
  }, [id, value, items, approvals, hidden, bots, dark, contrast, error])
  useEffect(
    () => () => {
      void window.hq.call('tileWindow', { id, action: 'close' }).catch(() => {})
    },
    [id],
  )
  return (
    <>
      {pins.map((pin) => (
        <Item key={identity(pin)} pin={pin} update={(item) => update(identity(pin), item)} />
      ))}
    </>
  )
}

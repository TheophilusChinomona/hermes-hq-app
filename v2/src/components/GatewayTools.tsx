import { windowHidden } from '../windowVisibility'
import { Marketplace } from './Marketplace'
import { useEffect, useState } from 'react'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { graphCenter, spawnRows, type GatewayTool } from '../shared/gatewayTools'
import type { Bot, Ops } from '../shared/types'
import type { ForeignSessionRow, ForeignSource } from '../../vendor/hermes/gateway-contract.generated'
import { errorText } from '../shared/identity'
import { modal, pref, selectBot, useHQ } from '../store'
import { useSessionChanges } from '../sessionChanges'
import { appProviders, providerDetail, railItem } from '../rail'
import { AgentSearch } from './agent/Config'
import { Button, Dialog, Feedback, Row, Section, Select, useResource } from './ui'
import {Composio} from './Composio'
import { navigationIcons } from './NavigationIcon'
import {GBrain} from './GBrain'
import './gatewayTools.css'

function SpawnTree() {
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members)
  const [selected, choose] = useState('')
  const profiles = bots.filter((b) => !selected || selected === b.id).map((b) => b.id)
  const tree = useResource(
    async () => {
      const results = []
      for (let i = 0; i < profiles.length; i += 3) {
        results.push(
          ...(await Promise.all(
            profiles.slice(i, i + 3).map(async (profile) => {
              try {
                const status = await window.hq.rpc(profile, 'delegation.status', {})
                if (!Array.isArray(status.active)) throw Error('This gateway does not report active helpers.')
                return { profile, paused: status.paused, rows: spawnRows(status.active) }
              } catch (e) {
                return { profile, error: errorText(e) }
              }
            }),
          )),
        )
      }
      return results
    },
    [JSON.stringify(profiles)],
    true,
  )
  useEffect(() => {
    if (tree.loading) return
    const timer = setInterval(() => {
      if (!windowHidden()) tree.reload()
    }, 10000)
    return () => clearInterval(timer)
  }, [tree.loading])
  return (
    <>
      <Row
        right={
          <Select
            label="Monitor Bots"
            value={selected}
            change={choose}
            options={[['', 'All Bots'], ...bots.map((b) => [b.id, b.name] as [string, string])]}
          />
        }
      >
        Monitor Bots
      </Row>
      <Section
        title="Active helpers"
        action={
          <Button plain data-page-refresh label="Refresh tree" icon={RefreshCw} disabled={tree.loading} onClick={tree.reload} />
        }
      >
        {!tree.value && <Feedback {...tree} />}
        {tree.value
          ?.filter((result) => profiles.includes(result.profile))
          .map(({ profile, error, rows, paused }) => {
            const bot = bots.find((b) => b.id === profile)!
            const chats = new Map<string, typeof rows>()
            for (const item of rows ?? []) chats.set(item.owner, [...(chats.get(item.owner) ?? []), item])
            return (
              <div key={profile}>
                <Row
                  detail={
                    error ||
                    (paused
                      ? 'Delegation paused'
                      : rows?.length
                        ? rows.length + ' active'
                        : 'No active helpers')
                  }
                >
                  {bot.name}
                </Row>
                {[...chats].map(([owner, items]) => (
                  <div key={owner}>
                    <Row
                      action={
                        owner
                          ? () => void selectBot(profile, owner === bot.session ? undefined : owner)
                          : undefined
                      }
                    >
                      {owner || 'Unassigned'}
                    </Row>
                    {items?.map(({ row, depth }) => (
                      <div key={row.subagent_id} style={{ paddingInlineStart: 12 + Math.min(6, depth) * 14 }}>
                        <Row
                          detail={[
                            row.status || 'Running',
                            row.model,
                            row.tool_count != null && row.tool_count + ' tools',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        >
                          {depth > 0 ? '↳ ' : ''}
                          {row.goal || row.subagent_id}
                        </Row>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )
          })}
      </Section>
    </>
  )
}
function ImportSessions({ profile }: { profile: string }) {
  const [source, filter] = useState<ForeignSource | ''>('')
  const [offset, page] = useState(0)
  const [query, type] = useState('')
  const [session, review] = useState<ForeignSessionRow>()
  const [busy, save] = useState(false)
  const [error, fail] = useState('')
  const [made, finish] = useState('')
  const readonly = useHQ((s) => s.host?.readOnly)
  const list = useResource(
    async () => ({
      offset,
      source,
      ...(await window.hq.rpc(profile, 'session.foreign.list', {
        source: source || undefined,
        offset,
        limit: 50,
      })),
    }),
    [profile, source, offset],
  )
  const preview = useResource(
    async () =>
      session
        ? { id: session.id, ...(await window.hq.rpc(profile, 'session.foreign.preview', { id: session.id })) }
        : undefined,
    [profile, session],
  )
  const data = preview.value?.id === session?.id ? preview.value : undefined
  const rows = list.value?.source === source && list.value.offset === offset ? list.value : undefined
  const next = rows?.next_offset
  async function transfer() {
    if (!session || !data || readonly || busy || made || data.already_imported) return
    save(true)
    fail('')
    try {
      const { session_id } = await window.hq.rpc(profile, 'session.foreign.import', { id: session.id })
      if (!session_id) throw Error('The gateway did not confirm the import. Refresh before trying again.')
      useSessionChanges.setState((s) => ({ version: s.version + 1 }))
      finish(session_id)
    } catch (e) {
      fail(errorText(e))
      preview.reload()
    } finally {
      save(false)
    }
  }
  if (session) {
    const existing = made || data?.already_imported
    return (
      <>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            review(undefined)
            finish('')
            fail('')
          }}
        >
          <ArrowLeft size={14} />
          Back to sessions
        </button>
        <Section title={session.title || session.label}>
          <Feedback {...preview} />
          {data && (
            <>
              <p>
                {data.truncated
                  ? 'Showing the last ' + (data.messages?.length || 0) + ' turns of ' + data.total + '. '
                  : ''}
                Import copies the conversation to @{profile}. It leaves the original in place and sends no
                message.
              </p>
              {error && <p role="alert">{error}</p>}
              {existing ? (
                <Row action={() => void selectBot(profile, existing)}>
                  {made ? 'Open imported chat' : 'Open previously imported chat'}
                </Row>
              ) : (
                <button
                  className="primary"
                  disabled={busy || readonly || !data.messages?.length}
                  onClick={() => void transfer()}
                >
                  {busy ? 'Importing…' : 'Import into @' + profile}
                </button>
              )}
              {data.messages?.map((m, i) => (
                <div key={i}>
                  <strong>{m.role}</strong>
                  <p className="gateway-text">{m.content}</p>
                </div>
              ))}
            </>
          )}
        </Section>
      </>
    )
  }
  return (
    <>
      <Row
        right={
          <Select
            label="Coding app"
            options={[
              ['', 'All apps'],
              ['claude', 'Claude Code'],
              ['codex', 'Codex'],
            ]}
            value={source}
            change={(value) => {
              filter(value as ForeignSource | '')
              page(0)
            }}
          />
        }
      >
        Coding app
      </Row>
      <AgentSearch value={query} change={type} label="Search this page" />
      <Feedback {...list} />
      {rows && (
        <Section title={rows.host || 'Gateway computer'}>
          {!!rows.unreadable && <p>{rows.unreadable} logs could not be read.</p>}
          {!rows.sessions?.length && <Row>No coding sessions found.</Row>}
          {rows.sessions
            ?.filter((s) =>
              [s.label, s.title, s.cwd, s.excerpt]
                .join(' ')
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            )
            .map((s) => (
              <Row
                key={s.id}
                action={() => review(s)}
                detail={[s.label, s.cwd, s.excerpt].filter(Boolean).join(' · ')}
              >
                {s.title || s.label || s.id}
              </Row>
            ))}
          {offset > 0 && <Row action={() => page(0)}>First page</Row>}
          {next != null && next > offset && <Row action={() => page(next)}>Next page</Row>}
        </Section>
      )}
    </>
  )
}
type Graph = Ops['learningGraph'][1]
function Constellation({ graph, id, open, overview }: { overview?:boolean;graph: Graph; id: string; open: (id: string) => void }) {
  const center = graph.nodes.find((n) => n.id === id)
  const linked = new Set(graph.edges.flatMap((e) => (e.a === id ? [e.b] : e.b === id ? [e.a] : [])))
  const neighbors = graph.nodes.filter((n) => linked.has(n.id))
  if (!center || !neighbors.length) return null
  const stars = neighbors.slice(0, 8)
  return (
    <>
      <div className="star-map" role="group" aria-label="Connected records">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {stars.map((star, i) => {
            const angle = (i * 2 * Math.PI) / stars.length - Math.PI / 2
            return (
              <line
                key={star.id}
                x1={50}
                y1={50}
                x2={50 + 37 * Math.cos(angle)}
                y2={50 + 37 * Math.sin(angle)}
                stroke="currentColor"
                strokeWidth={0.4}
              />
            )
          })}
        </svg>
        {overview?<button className="secondary ellipsis" onClick={()=>open(center.id)} title={center.label}>{center.label}</button>:
        <span title={center.label} className="ellipsis">
          {center.label}
        </span>}
        {stars.map((star, i) => {
          const angle = (i * 2 * Math.PI) / stars.length - Math.PI / 2
          return (
            <button
              key={star.id}
              className="secondary ellipsis"
              onClick={() => open(star.id)}
              title={star.label}
              style={{ left: 50 + 37 * Math.cos(angle) + '%', top: 50 + 37 * Math.sin(angle) + '%' }}
            >
              {star.label}
            </button>
          )
        })}
      </div>
      {!overview&&<Section title="Linked records">
        {neighbors.map((n) => (
          <Row key={n.id} action={() => open(n.id)} detail={n.kind}>
            {n.label}
          </Row>
        ))}
      </Section>}
    </>
  )
}
function StarMap({ profile }: { profile: string }) {
  const prefs=useHQ(s=>s.prefs.appearance)
  const modeKey='pages.more.starmap.view'
  const mode=prefs[modeKey]==='list'?'list':'map'
  const switcher=<Select label="Star Map view" value={mode} options={[[ 'map','Map'],['list','List']]}
     change={value=>pref({appearance:{...prefs,[modeKey]:value}})}/>
  const graph = useResource(() => window.hq.call('learningGraph', { profile }), [profile])
  const [id, pick] = useState('')
  const [kind, filter] = useState('')
  const [query, write] = useState('')
  const details = useResource(
    async () => (id ? { id, text: await window.hq.call('learningRecord', { profile, id }) } : undefined),
    [profile, id],
  )
  const node = graph.value?.nodes.find((n) => n.id === id)
  const matches = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase())
  const filtered=graph.value?.nodes.filter(n=>(!kind||kind===n.kind)&&matches(n.label+' '+n.category))??[]
  const included=new Set(filtered.map(n=>n.id))
  const overview={nodes:filtered,edges:graph.value?.edges.filter(e=>included.has(e.a)&&included.has(e.b))??[],memory:[]}
  const center=mode==='map'&&!id?graphCenter(overview):undefined
  if (node && graph.value)
    return (
      <>
        <button className="secondary star-back" onClick={() => pick('')}>
          <ArrowLeft size={14} />
          All records
        </button>
        <Section title={node.label} action={switcher}>
          <Row
            detail={[node.category, node.kind === 'Skill' && node.uses + ' uses', node.pinned && 'Pinned']
              .filter(Boolean)
              .join(' · ')}
          >
            {node.kind}
          </Row>
          <Feedback {...details} />
          {details.value?.id === id && <p className="gateway-text">{details.value.text}</p>}
        </Section>
        {mode==='map'?<Constellation graph={graph.value} id={id} open={pick}/>:
          <Section title="Linked records">
            {graph.value.edges.flatMap(e=>e.a===id?[e.b]:e.b===id?[e.a]:[]).map(key=>{
              const linked=graph.value?.nodes.find(n=>n.id===key)
              return linked&&<Row key={key} detail={linked.kind} action={()=>pick(key)}>{linked.label}</Row>
            })}
            {!graph.value.edges.some(e=>e.a===id||e.b===id)&&<Row>No linked records.</Row>}
          </Section>}
      </>
    )
  return (
    <>
      <Row right={switcher}>View</Row>
      <AgentSearch label="Search skills and memory" value={query} change={write} />
      <Row
        right={
          <Select
            label="Record type"
            options={[
              ['', 'All'],
              ['Memory', 'Memory'],
              ['Skill', 'Skills'],
            ]}
            value={kind}
            change={filter}
          />
        }
      >
        Record type
      </Row>
      <Feedback {...graph} />
      {center&&<Constellation graph={overview} id={center} open={pick} overview/>}
      {graph.value && (
        <Section title="Records">
          {!graph.value.nodes.length && !graph.value.memory.length && <Row>No skills or memory yet.</Row>}
          {filtered.map((n) => (
              <Row key={n.id} action={() => pick(n.id)} detail={n.kind + ' · ' + n.category}>
                {n.label}
              </Row>
            ))}
          {kind !== 'Skill' &&
            graph.value.memory
              .filter((m) => matches(m.title + ' ' + m.body))
              .map((m, i) => (
                <details key={i}>
                  <summary>{m.title || m.source}</summary>
                  <p className="gateway-text">{m.body}</p>
                </details>
              ))}
        </Section>
      )}
    </>
  )
}
function ConnectApps({ bot }: { bot: Bot }) {
  const connected = useHQ((s) => s.composioConnected)
  return (
    <Dialog header label="Connect Apps" className="connect-apps-dialog">
      <div className="dialog-body">
        <Section>
          {appProviders.map((id) => (
            <Row
              key={id}
              icon={navigationIcons[id]}
              detail={providerDetail(id, connected)}
              action={() => modal(id, bot.id)}
            >
              {railItem(id).label}
            </Row>
          ))}
        </Section>
      </div>
    </Dialog>
  )
}

export default function GatewayTools({ tool, bot }: { tool: Exclude<GatewayTool, 'connectors'>; bot: Bot }) {
  if (tool === 'connect-apps') return <ConnectApps bot={bot} />
  if (tool === 'composio') return (
    <Dialog label="Composio" className="catalog-dialog">
      <div className="apps-header">
        <Button plain icon={ArrowLeft} label="Back to Connect Apps" onClick={() => modal('connect-apps', bot.id)} />
        <h2>Composio</h2>
      </div>
      <div className="dialog-body gateway-tools">
        <Composio />
      </div>
    </Dialog>
  )
  return (
    <Dialog header label={railItem(tool).label}
      className={tool === 'marketplace' || tool === 'plugin-page.hermes-hq-gbrain' ? 'catalog-dialog' : ''}>
      <div className="dialog-body gateway-tools">
        {tool !== 'spawn-tree' && tool!=='plugin-page.hermes-hq-gbrain'&& <small>Connected as @{bot.id}</small>}
        {tool==='plugin-page.hermes-hq-gbrain'?<GBrain profile={bot.id}/>:tool === 'marketplace' ? (
          <Marketplace profile={bot.id} />
        ) : tool === 'spawn-tree' ? (
          <SpawnTree />
        ) : tool === 'star-map' ? (
          <StarMap profile={bot.id} />
        ) : (
          <ImportSessions profile={bot.id} />
        )}
      </div>
    </Dialog>
  )
}

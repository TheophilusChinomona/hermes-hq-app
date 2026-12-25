import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { SpawnTree } from './SpawnTree'
import { Marketplace } from './Marketplace'
import { useMemo, useState } from 'react'
import { ArrowLeft, Pin } from 'lucide-react'
import { Constellation } from './Constellation'
import { category, constellation } from '../shared/constellation'
import { searchText } from '../shared/searchText'
import { canReturnToSearch, returnToSearch } from '../searchReturn'
import { createdByWord, starShown, starTitle, usedLine, type GatewayTool, type StarFilter } from '../shared/gatewayTools'
import { fill } from '../shared/modelFallback'
import type { Bot, Ops } from '../shared/types'
import type { ForeignSessionRow, ForeignSource } from '../../vendor/hermes/gateway-contract.generated'
import { errorText } from '../shared/identity'
import { modal, pref, selectBot, useHQ } from '../store'
import { useSessionChanges } from '../sessionChanges'
import { railItem } from '../rail'
import { AgentSearch } from './agent/Config'
import { Button, Dialog, Feedback, Row, Section, Select, useResource } from './ui'
import {Composio} from './Composio'
import {GBrain} from './GBrain'
import './gatewayTools.css'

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
          {uiText("Back to sessions")}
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
              {error && <p role="alert">{errorWords(error)}</p>}
              {existing ? (
                <Row action={() => void selectBot(profile, existing)}>
                  {made ? uiText("Open imported chat") : uiText("Open previously imported chat")}
                </Row>
              ) : (
                <button
                  className="primary"
                  disabled={busy || readonly || !data.messages?.length}
                  onClick={() => void transfer()}
                >
                  {busy ? uiText("Importing…") : 'Import into @' + profile}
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
            label={uiText("Coding app")}
            options={[
              ['', uiText("All apps")],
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
        {uiText("Coding app")}
      </Row>
      <AgentSearch value={query} change={type} label={uiText("Search this page")} />
      <Feedback {...list} />
      {rows && (
        <Section title={rows.host || uiText("Gateway computer")}>
          {!!rows.unreadable && <p>{rows.unreadable} logs could not be read.</p>}
          {!rows.sessions?.length && <Row>{uiText("No coding sessions found.")}</Row>}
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
          {offset > 0 && <Row action={() => page(0)}>{uiText("First page")}</Row>}
          {next != null && next > offset && <Row action={() => page(next)}>{uiText("Next page")}</Row>}
        </Section>
      )}
    </>
  )
}
type Graph = Ops['learningGraph'][1]
function Records({graph, open}: {graph: Graph; open: (id: string) => void}) {
  const { clusters, stars } = useMemo(() => constellation(graph), [graph])
  return stars.map(({ node, cluster }) => (
    <Row key={node.id} action={() => open(node.id)} detail={node.kind + ' · ' + category(node)}
      leading={<span aria-hidden className="star-dot" data-hq-tone={clusters[cluster].tone} />}
      right={node.pinned ? <small className="star-pin"><Pin size={13}/> {uiText("Pinned")}</small> : undefined}>
      {node.label}
    </Row>
  ))
}

function StarMap({ profile }: { profile: string }) {
  const prefs=useHQ(s=>s.prefs.appearance)
  const modeKey='pages.more.starmap.view'
  const mode=prefs[modeKey]==='list'?'list':'map'
  const switcher=<Select label={uiText("Star Map view")} value={mode} options={[[ 'map',uiText("Map")],['list',uiText("List")]]}
     change={value=>pref({appearance:{...prefs,[modeKey]:value}})}/>
  const graph = useResource(() => window.hq.call('learningGraph', { profile }), [profile])
  const [id, pick] = useState('')
  const [kind, filter] = useState('')
  const [skills, only] = useState<StarFilter>('')
  const [query, write] = useState('')
  const details = useResource(
    async () => (id ? { id, text: await window.hq.call('learningRecord', { profile, id }) } : undefined),
    [profile, id],
  )
  const node = graph.value?.nodes.find((n) => n.id === id)
  const term = searchText(query.trim())
  const overview = useMemo(() => {
    const nodes = graph.value?.nodes.filter(n => (!kind || kind === n.kind) && starShown(n, skills) &&
      searchText(n.label + ' ' + category(n)).includes(term)) ?? []
    const included = new Set(nodes.map(n => n.id))
    const edges = graph.value?.edges.filter(e => included.has(e.a) && included.has(e.b)) ?? []
    const memory = kind === 'Skill' || skills ? [] : graph.value?.memory.filter(m =>
      searchText(m.title + ' ' + m.body).includes(term)) ?? []
    return { nodes, edges, memory }
  }, [term, kind, skills, graph.value])
  const linked = useMemo(() => {
    const ids = new Set(graph.value?.edges.flatMap(e => e.a === id ? [e.b] : e.b === id ? [e.a] : []))
    return { nodes: graph.value?.nodes.filter(n => ids.has(n.id)) ?? [], edges: [], memory: [] }
  }, [graph.value, id])
  if (node && graph.value)
    return (
      <>
        <button className="secondary star-back" autoFocus data-search-back onClick={() => pick('')}>
          <ArrowLeft size={14} />
          {uiText("All records")}
        </button>
        <Section title={node.label} action={switcher}>
          <Row
            detail={[starTitle(category(node)), node.kind === 'Skill' && fill(usedLine(node.uses), node.uses > 1 ? String(node.uses) : ''), node.pinned && uiText('Pinned')]
              .filter(Boolean)
              .join(' · ')}
          >
            {uiText(node.profile ? 'Profile Memory' : node.kind)}
          </Row>
          <Row right={<span className="muted">{uiText(starTitle(node.state))}</span>}>{uiText('State')}</Row>
          {node.createdBy && <Row right={<span className="muted">{uiText(createdByWord(node.createdBy))}</span>}>{uiText('Created By')}</Row>}
          <Feedback {...details} />
          {details.value?.id === id && <p className="gateway-text">{details.value.text}</p>}
        </Section>
        {mode === 'map' && <Constellation graph={graph.value} selected={id} open={pick}/>}
        <Section title={uiText("Linked records")}>
          {linked.nodes.length ? <Records graph={linked} open={pick}/> : <Row>{uiText("No linked records.")}</Row>}
        </Section>
      </>
    )
  return (
    <>
      <Row right={switcher}>{uiText("View")}</Row>
      <AgentSearch label={uiText("Search skills and memory")} value={query} change={write} />
      <Row
        right={
          <Select
            label={uiText("Record type")}
            options={[
              ['', uiText("All")],
              ['Memory', uiText("Memory")],
              ['Skill', uiText("Skills")],
            ]}
            value={kind}
            change={filter}
          />
        }
      >
        {uiText("Record type")}
      </Row>
      <Row right={<Select label={uiText('Show skills')} value={skills} change={value => only(value as StarFilter)}
        options={[['', uiText('All')], ['used', uiText('Used')], ['learned', uiText('Learned')]]} />}>
        {uiText('Show')}
      </Row>
      <Feedback {...graph} />
      {mode === 'map' && !!overview.nodes.length && <Constellation graph={overview} open={pick}/>}
      {graph.value && (
        <Section title={uiText("Records")}>
          {!overview.nodes.length && !overview.memory.length &&
            <Row right={skills && !term && !kind ? <button className="secondary" onClick={() => only('')}>{uiText('Show All')}</button> : undefined}>
              {skills && !term && !kind ? fill('Nothing here matches this filter yet.') : term || kind ? 'No matching records.' : uiText("No skills or memory yet.")}</Row>}
          <Records graph={overview} open={pick}/>
          {overview.memory.map((m, i) => (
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
export default function GatewayTools({ tool, bot }: { tool: Exclude<GatewayTool, 'connectors' | 'connect-apps'>; bot: Bot }) {
  if (tool === 'composio') return (
    <Dialog label="Composio" className="catalog-dialog">
      <div className="apps-header">
        <Button plain icon={ArrowLeft} label={uiText("Back to Connect Apps")} onClick={() => modal('connect-apps', bot.id)} />
        <h2>Composio</h2>
      </div>
      <div className="dialog-body gateway-tools">
        <Composio />
      </div>
    </Dialog>
  )
  return (
    <Dialog header label={railItem(tool).label}
      className={tool === 'import-sessions' ? '' : 'catalog-dialog'}>
      <div className="dialog-body gateway-tools">
        {canReturnToSearch() && (tool === 'star-map' || tool === 'spawn-tree') &&
          <button className="secondary star-back" onClick={returnToSearch}><ArrowLeft size={14}/>{uiText("Back to search")}</button>}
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

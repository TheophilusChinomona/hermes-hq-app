import { uiText } from '../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  KeyRound,
  Maximize2,
  Minimize2,
  Play,
  SlidersHorizontal,
  Square,
  SquareTerminal,
  WandSparkles,
} from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { wizards, type Wizard } from '../../shared/setup'
import { errorText } from '../../shared/identity'
import { matchWords } from '../../shared/agent'
import { get, loadChat, modal, useHQ } from '../../store'
import { SetupCheck } from '../ModelReadiness'
import { AgentSearch } from './Config'
import type { FeatureProps } from './AgentHub'
import { Button, copy, Feedback, Row, Section, Select, useResource } from '../ui'

function Reference({ bot, query, go }: FeatureProps) {
  const profile = bot.id
  const [q, type] = useState('')
  const topic = query?.startsWith('help/')
    ? query.slice(5)
    : query === 'peer'
      ? 'peer'
      : query === 'gateway-help'
        ? 'gateway'
        : undefined
  const help = useResource(() => window.hq.call('hermesHelp', { profile, topic }), [profile, topic])
  const matches = (help.value?.topics || []).filter((row) => matchWords(row.name + ' ' + row.summary, q))
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('setup', topic ? 'help' : undefined)}>
          <ArrowLeft size={14} />
          {topic ? 'All CLI commands' : uiText("Interactive setup")}
        </button>
        <span className="spacer" />
        <button className="secondary" onClick={() => go('console', topic)}>
          <SquareTerminal size={14} />
          {uiText("Hermes Console")}
        </button>
      </div>
      <p className="agent-note">
        Reference from the installed <strong>hermes</strong> CLI. Opening help never runs the command. For
        actions outside the Console, copy the command to your own terminal and add the required options.
      </p>
      <Feedback {...help} />
      {help.value &&
        (topic || !help.value.topics.length ? (
          <>
            <div className="agent-actions">
              <code>
                hermes --profile {profile} {topic}
              </code>
              <Button
                plain
                label={uiText("Copy CLI command")}
                icon={Copy}
                onClick={() => void copy('hermes --profile ' + profile + (topic ? ' ' + topic : ''))}
              />
            </div>
            <pre className="agent-pre cli-help" tabIndex={0}>
              {help.value.text}
            </pre>
          </>
        ) : (
          <>
            <AgentSearch label={uiText("Search CLI reference")} value={q} change={type} />
            <Section title={matches.length + ' commands'}>
              {matches.map((c) => (
                <Row
                  key={c.name}
                  icon={BookOpen}
                  detail={c.summary}
                  action={() => go('setup', 'help/' + c.name)}
                >
                  <code>hermes {c.name}</code>
                </Row>
              ))}
            </Section>
            {!matches.length && <p className="agent-empty">{uiText("No matching commands.")}</p>}
            <details className="agent-disclosure">
              <summary>{uiText("Complete help")}</summary>
              <pre className="agent-pre" tabIndex={0}>
                {help.value.text}
              </pre>
            </details>
          </>
        ))}
    </>
  )
}

function Live({
  bot,
  wizard,
  local,
  leave,
  target,
  protect,
  close,
  invalidate,
}: FeatureProps & { wizard: Wizard; target?: string; close: () => void }) {
  const profile = bot.id
  const el = useRef<HTMLDivElement>(null)
  const [status, done] = useState<string>()
  const [fail, error] = useState('')
  const [large, enlarge] = useState(false)
  const [stop, confirm] = useState(false)
  const refresh = useRef(invalidate)
  refresh.current = invalidate
  const title = wizards.find((w) => w[0] === wizard)![1]
  useEffect(() => {
    if (!el.current) return
    let active = true,
      started = false
    const id = crypto.randomUUID()
    const term = new Terminal({
      fontFamily: 'Menlo, monospace',
      fontSize: 12,
      lineHeight: 1.17,
      cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      scrollback: 1500,
      allowProposedApi: false,
      allowTransparency: false,
      theme: {
        background: getComputedStyle(el.current).getPropertyValue('--terminal-background').trim(),
        foreground: '#f4f4f5',
        selectionBackground: '#525967',
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el.current)
    // Interactive Hermes owns Escape. Keep clipboard writes explicit.
    term.parser.registerOscHandler(52, () => true)
    term.attachCustomKeyEventHandler((e) => {
      if (e.key === 'Escape') e.preventDefault()
      if (e.metaKey && e.key === 'c' && term.hasSelection()) {
        if (e.type === 'keydown') void copy(term.getSelection())
        return false
      }
      return true
    })
    const resize = new ResizeObserver(() => {
      if (el.current?.clientWidth && el.current.clientHeight) fit.fit()
    })
    resize.observe(el.current)
    const end = (exit: number) => {
      if (!active) return
      started = false
      term.options.disableStdin = true
      protect()
      done(
        exit === 0
          ? 'Completed'
          : exit === 127
            ? 'Hermes could not start.'
            : 'Hermes exited with code ' + exit + '.',
      )
      confirm(false)
      refresh.current()
      if (wizard === 'resume' && get().threads[get().key]?.sid === target) void loadChat(get().key, true)
    }
    const unlisten = window.hq.terminalListen((packet) => {
      if (packet.id !== id || !active) return
      if ('data' in packet) term.write(packet.data)
      else end(packet.exit)
    })
    term.onData((data) => {
      if (!started) return
      for (let n = 0; n < data.length; n += 16000)
        window.hq.terminalSend({ id, data: data.slice(n, n + 16000) })
    })
    term.onResize(({ cols, rows }) => {
      if (started) window.hq.terminalSend({ id, cols, rows })
    })
    const frame = requestAnimationFrame(() => {
      if (!active) return
      fit.fit()
      term.focus()
      protect('terminal')
      started = true
      window.hq
        .call('terminalOpen', { id, profile, wizard, target, rows: term.rows, cols: term.cols })
        .catch((e) => {
          if (active) {
            error(errorText(e))
            end(127)
          }
        })
    })
    return () => {
      active = false
      cancelAnimationFrame(frame)
      protect()
      if (started) {
        void window.hq.call('terminalClose', { id }).catch(() => {})
        refresh.current()
        if (wizard === 'resume' && get().threads[get().key]?.sid === target) void loadChat(get().key, true)
      }
      resize.disconnect()
      unlisten()
      term.dispose()
    }
  }, [profile, wizard, target, protect])
  return (
    <div className={'live-hermes' + (large ? ' expanded' : '')}>
      <div className="agent-actions">
        <small>
          {title} · @{profile}
        </small>
        <Button
          plain
          icon={large ? Minimize2 : Maximize2}
          label={large ? 'Restore terminal' : 'Expand terminal'}
          onClick={() => enlarge(!large)}
        />
        <button className="secondary" onClick={() => (status ? close() : confirm(true))}>
          {status ? (
            <>
              <Check size={14} />
              {uiText("Done")}
            </>
          ) : (
            <>
              <Square size={12} />
              End session
            </>
          )}
        </button>
      </div>
      {stop && (
        <div className="agent-form">
          <p>{uiText("End this interactive session? Changes that Hermes already saved will remain.")}</p>
          <div className="agent-actions">
            <button className="secondary" autoFocus onClick={() => confirm(false)}>
              {uiText("Keep running")}
            </button>
            <button className="primary" onClick={close}>
              End session now
            </button>
          </div>
        </div>
      )}
      {fail && (
        <p role="alert" className="agent-banner danger">
          {fail}
        </p>
      )}
      {status === 'Completed' &&
        (wizard === 'model' || wizard === 'setup') &&
        (local ? (
          <div className="agent-actions">
            <small>{uiText("Return to setup to start Hermes and open your Bots.")}</small>
            <button className="primary" onClick={() => leave(() => modal())}>
              Back to connection
            </button>
          </div>
        ) : (
          <SetupCheck profile={profile} />
        ))}
      <div className="hermes-tty" ref={el} role="region" aria-label={uiText("Hermes terminal")} />
      <p className="agent-copy" role="status">
        {status ||
          'Type directly in Hermes. Use the arrow keys and Return to choose an option. Control C interrupts the current prompt.'}
      </p>
    </div>
  )
}
const launchLabels: Record<Wizard, string> = {
  setup: 'Start Hermes setup',
  model: 'Choose a model',
  fallback: 'Add a fallback provider',
  moa: 'Configure model roles',
  memory: 'Choose a memory provider',
  config: 'Set up agent behavior',
  terminal: 'Choose a terminal environment',
  speech: 'Set up text to speech',
  tools: 'Choose tools',
  mcp: 'Configure server',
  'mcp-login': 'Sign in to server',
  gateway: 'Set up messaging',
  whatsapp: 'Pair WhatsApp',
  'whatsapp-cloud': 'Set up WhatsApp Business',
  vault: 'Add a Vault item',
  dashboard: 'Set dashboard password',
  telemetry: 'Review telemetry',
  chat: 'Open terminal chat',
  resume: 'Resume in Terminal',
  version: 'Check Hermes version',
}

function Launcher(props: FeatureProps & { wizard: Wizard }) {
  const { bot, wizard, go, t } = props
  const [session, setSession] = useState<{ target?: string }>()
  const [server, pick] = useState('')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const isMcp = wizard === 'mcp' || wizard === 'mcp-login'
  const mcp = useResource(
    () => (isMcp ? window.hq.rpc(bot.id, 'mcp.servers.status', {}) : Promise.resolve(undefined)),
    [bot.id, wizard],
  )
  const servers = (mcp.value?.servers || []).map((s) => s.name)
  const target = wizard === 'resume' ? t?.sid : isMcp ? server || servers[0] : undefined
  const unavailable =
    wizard === 'resume'
      ? !target || t?.readonly || t?.running || t?.submitting || t?.error
      : isMcp
        ? !target
        : false
  const [, name, description, args] = wizards.find((w) => w[0] === wizard)!
  if (session) return <Live {...props} target={session.target} close={() => setSession(undefined)} />
  return (
    <>
      <div className="agent-actions left">
        <button className="secondary" onClick={() => go('setup')}>
          <ArrowLeft size={14} />
          All interactive tools
        </button>
      </div>
      <div className="agent-form">
        <h3>{name}</h3>
        <p>{description}</p>
        {(wizard === 'model' || wizard === 'setup') && (
          <ol className="setup-instructions">
            <li>{uiText("Choose your AI provider. Use the arrow keys to move and Return to select.")}</li>
            <li>{uiText("Sign in when prompted. Enter a key only in the provider prompt. Keep it out of chat.")}</li>
            <li>
              Pick a model for <strong>@{bot.id}</strong>.{' '}
              {wizard === 'setup' && 'You can skip optional integrations and add them later.'}
            </li>
          </ol>
        )}
        <code>
          hermes --profile {bot.id} {args.join(' ')} {target}
        </code>
        {isMcp && (
          <>
            <Feedback {...mcp} />
            {servers.length ? (
              <Select label={uiText("MCP server")} value={target || ''} change={pick} options={servers} />
            ) : (
              mcp.value && <p>{uiText("There are no configured servers. Add one using the MCP commands first.")}</p>
            )}
          </>
        )}
        {wizard === 'resume' && unavailable && (
          <p>{uiText("Open a saved conversation and wait for replies to finish before resuming here.")}</p>
        )}
        <p className="agent-note">
          Hermes saves changes as you go. Other Bots can share these accounts and settings. HQ doesn’t keep a
          terminal transcript.
        </p>
        <div className="agent-actions">
          {readOnly && <small>{uiText("This gateway is read-only.")}</small>}
          <button
            className="primary"
            disabled={!!unavailable || readOnly}
            onClick={() => setSession({ target })}
          >
            <Play size={13} />
            {launchLabels[wizard]}
          </button>
        </div>
      </div>
      {isMcp && (
        <Section>
          <Row icon={SquareTerminal} action={() => go('console', 'mcp')}>
            MCP commands
          </Row>
        </Section>
      )}
      {wizard === 'fallback' && (
        <Section>
          <Row icon={SlidersHorizontal} action={() => go('settings', 'fallback')}>
            Review fallback settings
          </Row>
        </Section>
      )}
    </>
  )
}
const toolGroups: [string, Wizard[]][] = [
  ['Get started', ['model', 'setup']],
  ['Behavior and access', ['config', 'tools', 'memory', 'speech', 'terminal', 'vault']],
  ['Messaging and sign-in', ['gateway', 'dashboard', 'whatsapp', 'whatsapp-cloud']],
  ['Advanced models and integrations', ['fallback', 'moa', 'mcp', 'mcp-login']],
  ['Terminal and diagnostics', ['chat', 'resume', 'telemetry', 'version']],
]

export default function Setup(props: FeatureProps) {
  const { query, go, t } = props
  const [q, type] = useState('')
  const wizard = wizards.find((w) => w[0] === query)
  if (wizard) return <Launcher key={wizard[0]} {...props} wizard={wizard[0]} />
  if (query) return <Reference {...props} />
  const available = wizards.filter(
    ([key, label, summary]) =>
      (!props.local || !['mcp', 'mcp-login'].includes(key)) &&
      (key !== 'resume' || !!t?.sid) &&
      matchWords([key, label, summary].join(' '), q),
  )
  return (
    <>
      {!q && (
        <div className="agent-form">
          <h3>{uiText("Set up")} {props.bot.name}</h3>
          <p>
            Start with a model so your Bot can reply. Choose Hermes setup to review the full configuration,
            including optional tools and messaging.
          </p>
          {props.local ? (
            <small>{uiText("Start Hermes to check the model after setup.")}</small>
          ) : (
            <SetupCheck profile={props.bot.id} />
          )}
        </div>
      )}
      <AgentSearch label={uiText("Search interactive tools")} value={q} change={type} />
      {toolGroups.map(([title, ids]) => {
        const tools = ids.flatMap((id) => available.filter(([key]) => key === id))
        return (
          tools.length > 0 && (
            <Section key={title} title={title}>
              {tools.map(([key, name, detail]) => (
                <Row
                  key={key}
                  icon={
                    ['model', 'vault'].includes(key)
                      ? KeyRound
                      : ['chat', 'resume', 'version'].includes(key)
                        ? SquareTerminal
                        : WandSparkles
                  }
                  detail={detail}
                  action={() => go('setup', key)}
                >
                  {name}
                </Row>
              ))}
            </Section>
          )
        )
      })}
      {!available.length && <p className="agent-empty">{uiText("No matching tools.")}</p>}
      <Section>
        <Row icon={SquareTerminal} action={() => go('console')}>
          {uiText("Hermes Console")}
        </Row>
        <Row icon={BookOpen} action={() => go('setup', 'help')}>
          {uiText("Full CLI reference")}
        </Row>
      </Section>
    </>
  )
}

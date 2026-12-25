import { useState } from 'react'
import { ArrowLeft, Copy, Download, FileText, Share } from 'lucide-react'
import { lineLevel, logLevels, type LogLevel } from '../../shared/gatewayLogs'
import { fillWords } from '../../shared/hermesUpdate'
import { uiText } from '../../shared/localization'
import { toast, useHQ } from '../../store'
import { Button, copy, Feedback, Menu, Select, useResource, type MenuPoint } from '../ui'
import { Refresh } from './Workspace'
import type { FeatureProps } from './AgentHub'

/** Recent logs from a gateway on another computer, newest first. */
export function GatewayLogs({ bot, go }: FeatureProps) {
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const [level, pick] = useState<LogLevel>('all')
  const [open, expand] = useState<number>()
  const [menu, show] = useState<{ line: string; at: MenuPoint }>()
  const logs = useResource(
    async () => ({ level, lines: await window.hq.call('gatewayLogs', { profile: bot.id, level }) }),
    [bot.id, level],
    true,
  )
  const lines = logs.value?.lines ?? []
  const shown = logs.value?.level
  // Shared oldest first, as the gateway wrote them.
  const text = () => [...lines].reverse().join('\n')
  const save = () => void window.hq.call('export', { name: 'Hermes Logs.txt', content: text() }).catch(toast)
  const stale =
    shown !== undefined && shown !== level
      ? fillWords(
          uiText('Couldn’t load %1$@. Showing %2$@.'),
          uiText(logLevels[level]),
          uiText(logLevels[shown]),
        )
      : uiText('Couldn’t refresh. Showing the last lines.')
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('system', 'maintenance')}>
          <ArrowLeft size={14} />
          {uiText('Gateway maintenance')}
        </button>
        <span className="spacer" />
        <Select
          label={uiText('Log level')}
          value={level}
          change={(value) => {
            expand(undefined)
            pick(value as LogLevel)
          }}
          options={Object.entries(logLevels).map(([id, name]): [string, string] => [id, uiText(name)])}
        />
        <Button
          plain
          icon={Copy}
          size={15}
          label={uiText('Copy logs')}
          disabled={!lines.length}
          onClick={() => void copy(text())}
        />
        <Button
          plain
          icon={Download}
          size={15}
          label={uiText('Save logs…')}
          disabled={!lines.length}
          onClick={save}
        />
        {mac && (
          <Button
            plain
            icon={Share}
            size={15}
            label={uiText('Share logs…')}
            disabled={!lines.length}
            onClick={() => void window.hq.call('shareText', { text: text() }).catch(toast)}
          />
        )}
        <Refresh label={uiText('logs')} refresh={logs.reload} />
      </div>
      <h3 className="agent-heading">{uiText('Recent logs')}</h3>
      <p className="agent-note">
        {fillWords(
          uiText('The last 200 lines from %@, newest first. Review the text before sharing it.'),
          '@' + bot.id,
        )}
      </p>
      {logs.value && logs.error ? (
        <div className="feedback" role="alert">
          {stale} <button onClick={logs.reload}>{uiText('Try again')}</button>
        </div>
      ) : (
        !logs.value && <Feedback {...logs} />
      )}
      {logs.value &&
        (lines.length ? (
          <div
            className="gateway-logs"
            role="list"
            aria-label={uiText('Log output')}
            aria-busy={logs.loading}
          >
            {lines.map((line, i) => (
              <button
                key={i}
                role="listitem"
                data-level={lineLevel(line)}
                data-open={open === i || undefined}
                aria-expanded={line.length > 120 ? open === i : undefined}
                onClick={() => {
                  if (!getSelection()?.toString()) expand(open === i ? undefined : i)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  show({ line, at: { trigger: e.currentTarget, x: e.clientX, y: e.clientY } })
                }}
              >
                {line || ' '}
              </button>
            ))}
          </div>
        ) : (
          <p className="agent-empty">
            <FileText size={22} />
            {shown === 'all'
              ? uiText('The gateway’s log is empty.')
              : fillWords(
                  uiText('The gateway’s recent log has no %@.'),
                  uiText(logLevels[shown ?? level]).toLowerCase(),
                )}
          </p>
        ))}
      {menu && (
        <Menu
          at={menu.at}
          close={() => show(undefined)}
          items={[{ label: uiText('Copy line'), icon: Copy, action: () => void copy(menu.line) }]}
        />
      )}
    </>
  )
}

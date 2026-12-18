import { useEffect, useState, useRef } from 'react'
import { errorText } from '../../shared/identity'
import { pluginOrigin, type PluginManagement, type PluginReport } from '../../shared/plugins'
import { managePlugin } from '../../pluginUpdates'
import { useHQ } from '../../store'
import { Row, Toggle } from '../ui'

export function InstallPlugin({
  profile,
  source,
  done,
  catalogEntry = false,
  label,
  installed = false,
  maintenance,
}: {
  profile: string
  source?: string
  done: () => void
  catalogEntry?: boolean
  label?: string
  installed?: boolean
  maintenance?: () => void
}) {
  const [address, type] = useState(source ?? '')
  const [catalog, mode] = useState(catalogEntry)
  const [busy, wait] = useState(false)
  const [report, show] = useState<PluginReport>()
  const [error, fail] = useState('')
  const [automatic, confirm] = useState<boolean>()
  const readonly = useHQ((s) => s.host?.readOnly || s.status !== 'online')
  const locked = busy || readonly
  const updated = report?.plugins?.filter((p) => p.updatable).length || 0
  const started = useRef(false)
  const heading = useRef<HTMLElement>(null)
  useEffect(() => {
    if (installed && !started.current) {
      started.current = true
      void request({ profile, action: 'updates' })
    }
  }, [profile, installed])
  useEffect(() => {
    if (report?.token || report?.outcome === 'done' || report?.outcome === 'blocked') heading.current?.focus()
  }, [report])
  useEffect(() => {
    if (!report?.token) return
    return () => {
      void window.hq.call('managePlugin', { profile, action: 'cancel', token: report.token! }).catch(() => {})
    }
  }, [report, profile])
  async function request(q: PluginManagement) {
    if (busy) return
    wait(true)
    fail('')
    confirm(undefined)
    try {
      const result = await managePlugin(q)
      show(result)
      if (result.outcome === 'done') done()
    } catch (e) {
      fail(errorText(e))
      show(undefined)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="agent-disclosure plugin-manager">
      {installed && !busy && !report && (
        <button className="secondary" onClick={() => void request({ profile, action: 'updates' })}>
          Refresh installed plugins
        </button>
      )}
      {!installed && !report && (
        <>
          {!source && (
            <>
              <label className="config-copy">
                {catalog ? 'Catalog name' : 'GitHub repository'}
                <input
                  aria-label={catalog ? 'Catalog name' : 'GitHub repository'}
                  className="field"
                  type="text"
                  value={address}
                  onChange={(e) => type(e.target.value)}
                  disabled={locked}
                  spellCheck={false}
                  placeholder={catalog ? 'Plugin name' : 'owner/repository or owner/repository/folder'}
                />
              </label>
              <Toggle
                label="Use a catalog name"
                disabled={locked}
                on={catalog}
                change={(value) => {
                  mode(value)
                  type('')
                }}
              />
            </>
          )}
          <div className="agent-actions left">
            <button
              className="secondary"
              disabled={locked || !pluginOrigin(address, catalog)}
              onClick={() => void request({ action: 'inspect', source: address, catalog, profile })}
            >
              {label ?? (source && !catalogEntry ? 'Review Proactivity plugin' : 'Review plugin')}
            </button>
            {!source && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void request({ action: 'updates', profile })}
              >
                Manage installed plugins
              </button>
            )}
          </div>
        </>
      )}
      {busy && <p role="status">Waiting for Hermes…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {report && (
        <>
          <strong tabIndex={-1} ref={heading}>
            {report.title}
          </strong>
          <p role={report.outcome === 'blocked' || report.partial ? 'alert' : 'status'}>
            {report.description}
          </p>
          {report.lines.length > 0 && (
            <ul>
              {report.lines.map((message, i) => (
                <li key={i}>{message}</li>
              ))}
            </ul>
          )}
          {report.plugins && (
            <div className="agent-actions left">
              <button
                className="secondary"
                disabled={locked}
                onClick={() => void request({ profile, action: 'check' })}
              >
                Check for plugin updates
              </button>
              {updated > 1 && (
                <button
                  className="secondary"
                  disabled={locked}
                  onClick={() => void request({ profile, action: 'prepare-updates' })}
                >
                  Review all updates
                </button>
              )}
            </div>
          )}
          {report.plugins?.length === 0 && <p>No installed plugins.</p>}
          {report.plugins?.map((p) => (
            <Row
              key={p.key}
              detail={[
                p.version,
                p.source,
                p.held ? 'Pinned · ' + p.held : p.available ? 'Update · ' + p.available : '',
              ]
                .filter(Boolean)
                .join(' · ')}
              right={
                <div className="agent-actions left">
                  {p.updatable && (
                    <button
                      className="secondary"
                      aria-label={'Update ' + p.name}
                      disabled={locked}
                      onClick={() =>
                        void request({ profile, key: p.key, action: 'prepare', change: 'update' })
                      }
                    >
                      Update
                    </button>
                  )}
                  {p.removable && (
                    <button
                      className="secondary danger"
                      aria-label={'Remove ' + p.name}
                      disabled={locked}
                      onClick={() =>
                        void request({ profile, key: p.key, action: 'prepare', change: 'remove' })
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>
              }
            >
              {p.name}
            </Row>
          ))}
          {report.automatic !== undefined && (
            <Row
              detail={
                'Hermes can install eligible updates for @' +
                profile +
                (report.hours ? ' every ' + report.hours + ' hours' : '') +
                '. This affects all clients.'
              }
              right={
                <Toggle
                  label="Automatic plugin updates"
                  disabled={locked}
                  on={automatic ?? report.automatic}
                  change={(value) => confirm(value === report.automatic ? undefined : value)}
                />
              }
            >
              Automatic plugin updates
            </Row>
          )}
          <div className="agent-actions left">
            {report.token && (
              <button
                className="primary"
                disabled={locked}
                onClick={() => void request({ profile, action: 'confirm', token: report.token! })}
              >
                {report.title}
              </button>
            )}
            {automatic !== undefined && report.automatic !== undefined && (
              <button
                className="primary"
                disabled={locked}
                onClick={() =>
                  void request({
                    profile,
                    action: 'automatic',
                    enabled: automatic,
                    before: report.automatic!,
                  })
                }
              >
                Save automatic updates
              </button>
            )}
            {report.restart && maintenance && (
              <button className="secondary" disabled={locked} onClick={maintenance}>
                Review gateway restart
              </button>
            )}
            {installed && !report.plugins && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void request({ profile, action: 'updates' })}
              >
                {report.token ? 'Cancel' : 'Refresh installed plugins'}
              </button>
            )}
            {!installed && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  show(undefined)
                  confirm(undefined)
                }}
              >
                {report.token ? 'Cancel' : 'Done'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useEffect, useState, useRef } from 'react'
import { errorText } from '../../shared/identity'
import { commitPin, countsForPluginBadge, pluginOrigin, type PluginManagement, type PluginReport } from '../../shared/plugins'
import { managePlugin } from '../../pluginUpdates'
import { localMainBot } from '../../shared/mainBot'
import { startDraft, useHQ } from '../../store'
import { Row, Toggle } from '../ui'
import { openAddOns } from '../../addOns'

export function InstallPlugin({
  profile,
  source,
  done,
  catalogEntry = false,
  label,
  installed = false,
  addOns = false,
  maintenance,
}: {
  profile: string
  source?: string
  done: () => void
  catalogEntry?: boolean
  label?: string
  installed?: boolean
  addOns?: boolean
  maintenance?: () => void
}) {
  const [address, type] = useState(source ?? '')
  const [catalog, mode] = useState(catalogEntry)
  const [enable, turnOn] = useState(true)
  const [force, replace] = useState(false)
  const [ref, pin] = useState('')
  const pinned = commitPin(ref.trim())
  const [busy, wait] = useState(false)
  const [report, show] = useState<PluginReport>()
  const [error, fail] = useState('')
  const [automatic, confirm] = useState<boolean>()
  const readonly = useHQ((s) => s.host?.readOnly || s.status !== 'online')
  const locked = busy || readonly
  const rows = report?.plugins?.filter(p => !addOns || !countsForPluginBadge(p.name))
  const updated = rows?.filter((p) => p.updatable && countsForPluginBadge(p.name)).length || 0
  const mainId = useHQ(localMainBot)
  const main = useHQ(s => s.bots.find(b => b.id === mainId && !b.hidden && !b.members && !b.gatewayReadOnly))
  const computer = (report?.computer ?? rows?.filter(p => p.needsComputer).map(p => p.name) ?? [])
    .filter(name => /^[\w][\w.-]{0,127}$/.test(name))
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
      if (result.outcome === 'done') {
        window.dispatchEvent(new Event('hq-gbrain-changed'))
        done()
      }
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
          {uiText("Refresh installed plugins")}
        </button>
      )}
      {!installed && !report && (
        <>
          {!source && (
            <>
              <label className="config-copy">
                {catalog ? uiText("Catalog name") : uiText("GitHub repository")}
                <input
                  aria-label={catalog ? uiText("Catalog name") : uiText("GitHub repository")}
                  className="field"
                  type="text"
                  value={address}
                  onChange={(e) => type(e.target.value)}
                  disabled={locked}
                  spellCheck={false}
                  placeholder={catalog ? uiText("Plugin name") : 'owner/repository or owner/repository/folder'}
                />
              </label>
              <Row right={<Toggle
                label={uiText("Use a catalog name")}
                disabled={locked}
                on={catalog}
                change={(value) => {
                  mode(value)
                  type('')
                }}
              />}>
                {uiText("Use a catalog name")}
              </Row>
              {!catalog && (
                <fieldset className="plugin-options" disabled={locked}>
                  <legend>{uiText("Options")}</legend>
                  <Row right={<Toggle label={uiText("Turn On After Installing")} disabled={locked} on={enable} change={turnOn} />}>
                    {uiText("Turn On After Installing")}
                  </Row>
                  <Row right={<Toggle label={uiText("Replace If Already Installed")} disabled={locked} on={force} change={replace} />}>
                    {uiText("Replace If Already Installed")}
                  </Row>
                  <label className="config-copy">
                    {uiText("Pin to Commit (Optional)")}
                    <input
                      className="field"
                      value={ref}
                      onChange={(e) => pin(e.target.value)}
                      spellCheck={false}
                      aria-invalid={!pinned}
                      placeholder={uiText("Full 40-character commit SHA")}
                    />
                  </label>
                  {pinned ? (
                    <p className="settings-note">{uiText("Everyone installing this SHA gets the same code; the plugin then refuses updates until re-pinned. Leave empty for the latest commit.")}</p>
                  ) : (
                    <p className="error" role="alert">{uiText("Must be a full 40-character commit SHA (branches and tags are not accepted).")}</p>
                  )}
                </fieldset>
              )}
            </>
          )}
          <div className="agent-actions left">
            <button
              className="secondary"
              disabled={locked || !pluginOrigin(address, catalog) || (!source && !catalog && !pinned)}
              onClick={() => void request({ action: 'inspect', source: address, catalog, profile,
                ...(!source && !catalog ? { options: { enable, force, ref: ref.trim() } } : {}) })}
            >
              {label ?? (source && !catalogEntry ? uiText("Review Proactivity plugin") : uiText("Review plugin"))}
            </button>
            {!source && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void request({ action: 'updates', profile })}
              >
                {uiText("Manage installed plugins")}
              </button>
            )}
          </div>
        </>
      )}
      {addOns && !readonly && (
        <Row action={() => void openAddOns()} detail={uiText("Checks every Bot, installs what is missing and follows the restart.")}>
          {uiText("Set up or update for all Bots…")}
        </Row>
      )}
      {busy && <p role="status">{uiText("Waiting for Hermes…")}</p>}
      {error && (
        <p role="alert" className="error">
          {errorWords(error)}
        </p>
      )}
      {report && (
        <>
          <strong tabIndex={-1} ref={heading}>
            {report.title}
          </strong>
          <p role={report.outcome === 'blocked' || report.partial || report.confirm ? 'alert' : 'status'}>
            {report.description}
          </p>
          {report.lines.length > 0 && (
            <ul>
              {report.lines.map((message, i) => (
                <li key={i}>{message}</li>
              ))}
            </ul>
          )}
          {main && !locked && computer.length > 0 &&
            <Row detail={uiText("Open a draft to review the new Python packages on the Hermes computer.")}
              action={() => startDraft(main.id, 'Please review the Python dependencies needed to update ' +
                computer.join(', ') + ' for @' + profile + '. Show me the changes and ask for approval before installing.')}>
              {uiText("Ask")} {main.name} to Update
            </Row>}
          {report.plugins && (
            <div className="agent-actions left">
              <button
                className="secondary"
                disabled={locked}
                onClick={() => void request({ profile, action: 'check' })}
              >
                {uiText("Check for plugin updates")}
              </button>
              {updated > 1 && (
                <button
                  className="secondary"
                  disabled={locked}
                  onClick={() => void request({ profile, action: 'prepare-updates' })}
                >
                  {uiText("Review all updates")}
                </button>
              )}
            </div>
          )}
          {rows?.length === 0 && <p>{addOns ? 'No HQ add-ons reported for this Bot.' : uiText("No installed plugins.")}</p>}
          {addOns && main && !locked && rows && !rows.some(p=>['hermes-hq-push','dispatch-push'].includes(p.name)) && (
            <Row detail={uiText("Opens a draft for review. Nothing is sent automatically.")}
              action={()=>startDraft(main.id, 'Please check whether the Hermes HQ push add-on is installed on @' + profile +
                ' and review the installation steps with me before making any changes.')}>
              {uiText("Ask")} {main.name} about push setup
            </Row>
          )}
          {rows?.map((p) => (
            <Row
              key={p.key}
              detail={[
                !countsForPluginBadge(p.name) && 'HQ add-on',
                p.requiredVersion && 'HQ needs ' + p.requiredVersion,
                p.needsComputer && 'Review on the Hermes computer',
                p.version,
                p.source,
                p.held ? 'Pinned · ' + p.held : p.available ? 'Update · ' + p.available : '',
              ]
                .filter(Boolean)
                .join(' · ')}
              right={
                <div className="agent-actions left">
                  {main && p.requiredVersion && !p.updatable && !p.held &&
                    <button className="secondary" disabled={locked}
                      onClick={() => startDraft(main.id, 'Please review the HQ add-on ' + p.name + ' on @' + profile +
                        '. HQ needs version ' + p.requiredVersion + '. Show the source and permissions and ask before updating or restarting.')}>
                      Draft update request
                    </button>}
                  {p.updatable && (
                    <button
                      className="secondary"
                      aria-label={'Update ' + p.name}
                      disabled={locked}
                      onClick={() =>
                        void request({ profile, key: p.key, action: 'prepare', change: 'update' })
                      }
                    >
                      {uiText("Update")}
                    </button>
                  )}
                  {!addOns && p.removable && (
                    <button
                      className="secondary danger"
                      aria-label={'Remove ' + p.name}
                      disabled={locked}
                      onClick={() =>
                        void request({ profile, key: p.key, action: 'prepare', change: 'remove' })
                      }
                    >
                      {uiText("Remove")}
                    </button>
                  )}
                </div>
              }
            >
              {p.name}
            </Row>
          ))}
          {!addOns && report.automatic !== undefined && (
            <Row
              detail={
                'Hermes can install eligible updates for @' +
                profile +
                (report.hours ? ' every ' + report.hours + ' hours' : '') +
                '. This affects all clients.'
              }
              right={
                <Toggle
                  label={uiText("Automatic plugin updates")}
                  disabled={locked}
                  on={automatic ?? report.automatic}
                  change={(value) => confirm(value === report.automatic ? undefined : value)}
                />
              }
            >
              {uiText("Automatic plugin updates")}
            </Row>
          )}
          <div className="agent-actions left">
            {report.token && (
              <button
                className={report.confirm ? 'secondary danger' : 'primary'}
                disabled={locked}
                onClick={() => void request({ profile, action: 'confirm', token: report.token! })}
              >
                {report.confirm ? uiText(report.confirm) : report.title}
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
                {uiText("Save automatic updates")}
              </button>
            )}
            {report.restart && maintenance && (
              <button className="secondary" disabled={locked} onClick={maintenance}>
                {uiText("Review gateway restart")}
              </button>
            )}
            {installed && !report.plugins && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void request({ profile, action: 'updates' })}
              >
                {report.token ? uiText("Cancel") : uiText("Refresh installed plugins")}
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
                {report.token ? uiText("Cancel") : uiText("Done")}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

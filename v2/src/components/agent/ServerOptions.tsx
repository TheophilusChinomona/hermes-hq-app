import { uiText } from '../../shared/localization'
import type { McpPair } from '../../shared/agent'
export function ServerOptions({
  command,
  auth,
  values,
  change,
  cwd,
  setCwd,
  client,
  identify,
  scope,
  setScope,
}: {
  command: boolean
  auth: string
  values: McpPair[]
  change: (pairs: McpPair[]) => void
  cwd: string
  setCwd: (value: string) => void
  client: string
  identify: (value: string) => void
  scope: string
  setScope: (value: string) => void
}) {
  const kind = command ? 'Environment variable' : 'Header'
  if (!command && auth === 'bearer') return null
  function update(index: number, key: keyof McpPair, value: string) {
    change(values.map((item, i) => (index === i ? { ...item, [key]: value } : item)))
  }
  return (
    <details className="agent-disclosure">
      <summary>{uiText("Advanced settings")}</summary>
      <div className="agent-form">
        {command && (
          <label>
            Working directory
            <input
              className="field"
              placeholder={uiText("Absolute path on the gateway")}
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
            />
          </label>
        )}
        {auth === 'oauth' && (
          <>
            <label>
              OAuth client ID (optional)
              <input
                className="field"
                value={client}
                spellCheck={false}
                onChange={(e) => identify(e.target.value)}
              />
            </label>
            <label>
              OAuth scopes (optional)
              <input
                className="field"
                placeholder={uiText("Space-separated scopes")}
                value={scope}
                spellCheck={false}
                onChange={(e) => setScope(e.target.value)}
              />
            </label>
          </>
        )}
        {values.map((pair, i) => (
          <fieldset key={i} className="agent-form">
            <label>
              {kind} name
              <input
                className="field"
                value={pair.key}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => update(i, 'key', e.target.value)}
              />
            </label>
            <label>
              {kind} {uiText("value")}
              <input
                className="field"
                type="password"
                value={pair.value}
                autoComplete="new-password"
                onChange={(e) => update(i, 'value', e.target.value)}
              />
            </label>
            <button className="secondary" onClick={() => change(values.filter((_, n) => n !== i))}>
              {uiText("Remove")} {kind.toLowerCase()}
            </button>
          </fieldset>
        ))}
        <button
          className="secondary"
          disabled={values.length >= 64}
          onClick={() => change([...values, { key: '', value: '' }])}
        >
          {uiText("Add")} {kind.toLowerCase()}
        </button>
        <p>
          Hermes saves these values in the server configuration. Use a variable reference such as{' '}
          <code>{'$' + '{SERVICE_KEY}'}</code> to keep credentials in the gateway environment.
        </p>
      </div>
    </details>
  )
}

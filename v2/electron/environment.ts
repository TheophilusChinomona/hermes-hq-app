import { createHmac, randomBytes } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { AgentOps, EnvironmentIndex } from '../src/shared/agent'
import type { GatewayHttp } from './gatewayHttp'
import { validProfile } from './connection'
type Owner = (profile: string) => string | undefined
type Input = AgentOps['agentKeys'][0]
const path = '/api/env'
const keyName = (key: string) => typeof key === 'string' && /^[a-zA-Z_][a-zA-Z_0-9]{0,159}$/.test(key)
const reserved =
  /^(?:LD_|DYLD_|GIT_|PYTHON|NODE_|PERL|RUBY|JAVA_|_JAVA_|JDK_|PIP_|UV_|NPM_CONFIG_|CGO_|HERMES_(?:HOME|PROFILE|ENV|CONFIG|YOLO|ACCEPT|REDACT|INTERACTIVE|EXEC|GATEWAY|CRON|SESSION|SINGLE_QUERY|OPTIONAL_MCPS)|(?:PATH|HOME|TMPDIR|XDG_CONFIG_HOME|SHELL|BROWSER|EDITOR|VISUAL|PAGER|MANPAGER|SSH_AUTH_SOCK|SSH_ASKPASS|SSH_ASKPASS_REQUIRE|SUDO_ASKPASS|ELECTRON_RUN_AS_NODE|CLASSPATH|GOFLAGS|GOPATH|GOBIN|RUSTFLAGS|RUSTC_WRAPPER|CARGO_BUILD_RUSTC_WRAPPER|CC|CXX|MAKEFLAGS|GEM_HOME|GEM_PATH|FPATH|IFS|BASH_ENV|ENV|ZDOTDIR|PROMPT_COMMAND|VIMINIT|EXINIT|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE|AWS_CA_BUNDLE|OPENSSL_CONF|OPENSSL_ENGINES|SSLKEYLOGFILE|GLIBC_TUNABLES|GCONV_PATH|HOSTALIASES|CURL_HOME|NETRC)$)/i
const stale = 'This Bot or its environment changed. Refresh before continuing.'
const safe = (v: unknown) => maskSecrets(string(v)).slice(0, 500)
/** The page that makes a key. Hermes gives the address, so only a plain https one is offered. */
export function keyPage(raw: unknown) {
  const url = typeof raw === 'string' && raw.length <= 2048 ? URL.parse(raw.trim()) : null
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
}
export function remoteEnvironment(http: GatewayHttp, owner: Owner) {
  const key = randomBytes(32)
  const writing = new Set<string>()
  return async ({ profile, edit }: Input): Promise<EnvironmentIndex> => {
    const identity = owner(profile)
    if (!identity || !validProfile(profile) || profile === 'all') throw Error('Choose a connected Bot.')
    const request = { path, profile, includeDefaultProfile: true }
    const check = () => {
      if (owner(profile) !== identity) throw Error(stale)
    }
    const read = async () => {
      check()
      const body = await http(request)
      check()
      const rows = Object.entries(body).filter(
        ([name, v]) => keyName(name) && typeof record(v).is_set === 'boolean',
      )
      if (!rows.length) throw Error('This gateway does not list environment keys.')
      const revision = createHmac('sha256', key)
        .update(JSON.stringify([identity, rows.sort(([a], [b]) => a.localeCompare(b))]))
        .digest('hex')
      const fields = rows.map(([name, v]) => {
        const row = record(v)
        return {
          key: name,
          label: safe(row.provider_label),
          category: safe(row.category) || 'other',
          description: safe(row.description),
          present: row.is_set === true,
          managed: reserved.test(name) || row.managed === true || row.read_only === true,
          password: row.is_password !== false,
          channel: row.channel_managed === true,
          advanced: row.advanced === true,
          ...(row.provider_primary === true ? { primary: true } : {}),
          ...(/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(string(row.provider))
            ? { provider: string(row.provider) }
            : {}),
          ...(keyPage(row.url) ? { url: keyPage(row.url) } : {}),
        }
      })
      return { fields, revision, shared: false }
    }
    if (!edit) return read()
    if (writing.has(profile)) throw Error('Wait for the current environment change.')
    writing.add(profile)
    try {
      const before = await read()
      if (edit.revision !== before.revision) throw Error(stale)
      const current = before.fields.find((f) => f.key === edit.key)
      if (!keyName(edit.key) || reserved.test(edit.key) || current?.managed || current?.channel)
        throw Error('Choose an editable key.')
      if (
        edit.action === 'save' &&
        typeof edit.value === 'string' &&
        edit.value.trim() &&
        edit.value.length <= 64000 &&
        !/[\x00\r\n]/.test(edit.value)
      ) {
        const answer = await http({
          ...request,
          method: 'PUT',
          body: { key: edit.key, value: edit.value.trim() },
        })
        if (answer.ok === false) throw Error('The gateway declined this change.')
      } else if (edit.action === 'remove' && edit.confirm === edit.key && current?.present) {
        const answer = await http({ ...request, method: 'DELETE', body: { key: edit.key } })
        if (answer.found === false || answer.ok === false) throw Error(stale)
      } else throw Error('Check the variable and confirm the change.')
      const after = await read()
      if (!!after.fields.find((f) => f.key === edit.key)?.present !== (edit.action === 'save'))
        throw Error('Refresh to verify the variable.')
      return after
    } finally {
      writing.delete(profile)
    }
  }
}
type Sheet = {
  focused: () => boolean
  approve: () => Promise<void>
  hideOnBlur: (hide: () => void) => () => void
  display: (label: string, value: string, signal: AbortSignal) => Promise<void>
}
export type RevealRequest = { ticket: string } & (
  { action: 'hide' } | { action: 'reveal'; profile: string; key: string; revision: string }
)
export class EnvironmentReveal {
  private active?: { ticket: string; controller: AbortController }
  constructor(
    private http: GatewayHttp,
    private owner: Owner,
    private list: (q: Input) => Promise<EnvironmentIndex>,
    private sheet: () => Sheet,
    private lifetime = 20000,
  ) {}
  clear() {
    this.active?.controller.abort()
    this.active = undefined
  }
  async run(q: RevealRequest) {
    if (q.action === 'hide') {
      if (this.active?.ticket === q.ticket) this.clear()
      return
    }
    if (this.active) throw Error('Finish the previous approval first.')
    const { profile, key, revision, ticket } = q
    const identity = this.owner(profile)
    if (
      q.action !== 'reveal' ||
      !identity ||
      !keyName(key) ||
      typeof ticket !== 'string' ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(ticket)
    )
      throw Error('Choose a saved value.')
    const controller = new AbortController()
    const { signal } = controller
    const sheet = this.sheet()
    const check = () => {
      if (signal.aborted || identity !== this.owner(profile) || !sheet.focused())
        throw Error('The request to reveal this value ended.')
    }
    check()
    this.active = { ticket, controller }
    let release: (() => void) | undefined
    let timer: NodeJS.Timeout | undefined
    let watch: NodeJS.Timeout | undefined
    try {
      await sheet.approve()
      check()
      release = sheet.hideOnBlur(() => controller.abort())
      const current = await this.list({ profile })
      check()
      const field = current.fields.find((f) => f.key === key)
      if (
        !field?.present ||
        field.channel ||
        field.managed ||
        current.shared ||
        current.revision !== revision
      )
        throw Error(stale)
      const result = await this.http({
        profile,
        path: path + '/reveal',
        method: 'POST',
        includeDefaultProfile: true,
        body: { key },
      })
      check()
      if (
        result.key !== key ||
        typeof result.value !== 'string' ||
        !result.value ||
        result.value.length > 64000
      )
        throw Error('This gateway could not reveal the value.')
      timer = setTimeout(() => controller.abort(), this.lifetime)
      watch = setInterval(() => {
        if (identity !== this.owner(profile)) controller.abort()
      }, 250)
      try {
        await sheet.display(key + ' · @' + profile, result.value, signal)
      } catch {
        if (!signal.aborted) throw Error('Could not display this value.')
      }
    } finally {
      release?.()
      clearTimeout(timer)
      clearInterval(watch)
      if (this.active?.controller === controller) this.clear()
    }
  }
}

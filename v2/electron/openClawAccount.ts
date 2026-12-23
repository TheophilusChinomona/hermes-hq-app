import { createHash } from 'node:crypto'
import type { GatewayAccounts } from './accounts'
import type { DesktopEvent, Ops } from '../src/shared/types'
import type { OpenClawLogin } from '../src/shared/gateways'
import { certificatePin, openClawSetup } from '../src/shared/openClaw'
import type { Files } from './files'
import { OpenClawChat } from './openClawChat'
import { createOpenClawCredentials, openClawAddress, OpenClawTransport } from './openClawTransport'

// A window gets a single identity. Every new socket (including a retry after
// reauthentication) reads the latest device grant from the encrypted index.
export function openClawClient(
  accounts: GatewayAccounts,
  id: string,
  emit: (event: DesktopEvent) => void,
  files?: Files,
  current: () => void = () => {},
) {
  return new OpenClawChat(
    (handlers) => {
      current()
      let saved = accounts.openClaw(id)
      return new OpenClawTransport(saved.base, saved.device, {
        ...handlers,
        onCredentials(device) {
          saved = accounts.rotateOpenClaw(id, saved, device)
        },
      })
    },
    emit,
    files,
  )
}

const signInCacheTtlMs = 15 * 60 * 1000

// Keep a pending device key in memory while its pairing request awaits approval.
// A cancelled or failed attempt never creates a saved gateway.
export class OpenClawSignIn {
  private pending?: { base: string; tlsFingerprint?: string; key: string; expires: number }
  private approved?: { hash: string; expires: number }
  constructor(private now: () => number = Date.now) {}
  clear() {
    this.pending = undefined
    this.approved = undefined
  }
  // The person approved management on this computer for this one waiting
  // request. Checking it again must not ask for their fingerprint each time.
  confirmed({ address, gateway, method, secret, tlsFingerprint }: OpenClawLogin) {
    let base: string
    try {
      base = openClawAddress(address)
    } catch {
      base = 'raw:' + String(address ?? '')
    }
    let pin: string | undefined
    if (tlsFingerprint !== undefined) {
      try {
        pin = certificatePin(tlsFingerprint)
      } catch {
        pin = 'raw:' + String(tlsFingerprint)
      }
    }
    const request = createHash('sha256')
      .update(JSON.stringify([base, gateway, method, secret, pin]))
      .digest('hex')
    const current = this.now()
    if (this.approved && this.approved.expires <= current) this.approved = undefined
    return {
      already: this.approved?.hash === request,
      keep: () => {
        this.approved = { hash: request, expires: this.now() + signInCacheTtlMs }
      },
    }
  }
  async connect(accounts: GatewayAccounts, input: OpenClawLogin, signal: AbortSignal) {
    const { gateway, method, secret, name } = input
    if (
      typeof name !== 'string' ||
      name.length > 64 ||
      /[\x00-\x1f\x7f]/.test(name) ||
      !['token', 'password', 'setup'].includes(method) ||
      typeof secret !== 'string' ||
      secret.length > (method === 'setup' ? 16384 : 8192) ||
      !secret.trim() ||
      (gateway !== undefined && (typeof gateway !== 'string' || !gateway))
    )
      throw Error('Check the gateway name and sign-in details.')
    const base = openClawAddress(input.address)
    const setup = method === 'setup' ? openClawSetup(secret) : undefined
    if (setup && setup.address !== base) throw Error('Check the gateway address in the setup code.')
    if (setup?.limitedAccess && input.management === true)
      throw Error('This setup code allows chat access only.')
    const previous = gateway ? accounts.openClaw(gateway) : undefined
    const supplied = input.tlsFingerprint === undefined ? undefined : certificatePin(input.tlsFingerprint)
    const saved = previous?.device.tlsFingerprint
    if (setup?.tlsFingerprint && supplied !== setup.tlsFingerprint)
      throw Error('Verify the setup code fingerprint first.')
    if (saved && supplied && saved !== supplied)
      throw Error('The certificate changed. Check it before adding a new gateway.')
    const tlsFingerprint = saved ?? supplied
    if (tlsFingerprint && !base.startsWith('wss://'))
      throw Error('Use a secure OpenClaw address for a pinned certificate.')
    if (previous && previous.base !== base) throw Error('Add a new gateway to change the address.')
    signal.throwIfAborted()
    accounts.prepareSignIn()
    const now = this.now()
    if (this.pending && this.pending.expires <= now) this.pending = undefined
    const privateKey =
      previous?.device.privateKey ??
      (this.pending?.base === base && this.pending.tlsFingerprint === tlsFingerprint
        ? this.pending.key
        : undefined)
    const device = createOpenClawCredentials({
      management:input.management===true,
      privateKey,
      tlsFingerprint,
      ...(setup
        ? { bootstrapToken: setup.bootstrapToken, token: setup.token, password: setup.password }
        : method === 'password'
          ? { password: secret }
          : { token: secret.trim() }),
    })
    this.pending = gateway
      ? undefined
      : { base, tlsFingerprint, key: device.privateKey, expires: this.now() + signInCacheTtlMs }
    const client = new OpenClawTransport(base, device)
    const cancel = () => client.close()
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await client.connect()
      signal.throwIfAborted()
      if (gateway && accounts.openClaw(gateway) !== previous) throw Error('The sign-in changed. Reconnect.')
      if (!client.credentials.deviceToken)
        throw Error(
          'OpenClaw did not issue a device token. Check device pairing on your gateway and try again.',
        )
      const id = accounts.addOpenClaw(base, client.credentials, name, gateway, input.stayInPicker === true)
      this.clear()
      return id
    } finally {
      signal.removeEventListener('abort', cancel)
      client.close()
    }
  }
}

// This is a positive list. In particular, no Hermes RPC, plugin, host shell,
// credential, profile editor or shared preference operation can fall through.
export const openClawOperations = new Set<keyof Ops>([
  'reviewAppUpdate', 'clawUpdates', 'guideBookmark',
  'clawCommands','clawTheme','clawRead','clawAnalytics','clawUsageDetail','clawUsage','clawSide','clawTool','clawLive',
  'localRoster',
  'host',
  'edit',
  'cancelSetup',
  'roster',
  'preview',
  'open',
  'history',
  'replyAudience',
  'verifySession',
  'sessions',
  'send',
  'answer',
  'rename',
  'modelControls',
  'modelChange',
  'sessionChange',
  'sessionAction',
  'recentChats',
  'keepChats',
  'clearChats',
  'draftIndex',
  'draftFiles',
  'restoreFiles',
  'recoveryList',
  'recoveryRemove',
  'recoveryDraft',
  'recoveryReview',
  'recoveryCheck',
  'gatewayReadOnly',
  'gatewayRename',
  'gatewayList',
  'cloud',
  'sshInspect',
  'sshConnect',
  'gatewayProbe',
  'gatewayAdd',
  'openClawFind',
  'openClawInspect',
  'openClawAdd',
  'gatewayCancel',
  'clipboardText',
  'gatewayBackground',
  'gatewayPresence',
  'gatewayTabs',
  'gatewayDirectory',
  'gatewayBrowse',
  'linkedBots',
  'linkedSidebar',
  'gatewaySessions',
  'linkedChat',
  'gatewayUse',
  'gatewayRemove',
  'openWorkspace',
  'desktopMenu',
  'menuCommands',
  'systemChat',
  'shareMenuSettings',
  'closeWindow',
  'liveTool',
  'hardware',
  'relaunch',
  'attachmentLimit',
  'browser',
  'browserHistory',
  'browserSnapshot',
  'linkPreview',
  'pick',
  'stage',
  'inspect',
  'mediaThumb',
  'mediaClose',
  'mediaWindow',
  'memoAudio',
  'fileExport',
  'fileRelease',
  'linkedNote',
  'savePhoto',
  'showFile',
  'notices',
  'external',
  'shareText',
  'export',
  'notify',
  'clearNotices',
  // These only use this Mac. Each window's own account still decides what it can send.
  'dockIcon',
  'shareTable',
  'macShare',
  'macShortcut',
  'cancelUpload',
])

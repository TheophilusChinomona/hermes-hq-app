import type * as W from '../../vendor/hermes/gateway-contract.generated'

type Target = W.ConnectionOperationTarget
const links = (target: Target) => target.kind === 'connector' || target.kind === 'mcp'
const ends = (target: Target) => target.action === 'disable' || target.action === 'remove'

/** A finished target that left something connected, rather than turned off or removed. */
export const nowConnected = (target: Target) => target.state === 'connected' && !ends(target)

type Words = {
  button: string
  /** Each takes the name of the app, server, plugin or skill. */
  title: string
  working: string
  done: string
  failed: string
}
export function connectionWords(target: Target): Words {
  if (target.action === 'disable')
    return { button: 'Turn off', title: 'Turn off %@', working: 'Turning off %@…', done: '%@ is off', failed: '%@ couldn’t be turned off' }
  if (target.action === 'remove')
    return { button: 'Remove', title: 'Remove %@', working: 'Removing %@…', done: '%@ removed', failed: '%@ couldn’t be removed' }
  if (target.action === 'enable')
    return { button: 'Turn on', title: 'Turn on %@', working: 'Turning on %@…', done: '%@ is on', failed: '%@ couldn’t be turned on' }
  if (target.action === 'install' && target.update)
    return { button: 'Update', title: 'Update %@', working: 'Updating %@…', done: '%@ updated', failed: '%@ couldn’t be updated' }
  const words = { working: 'Setting up %@…', done: links(target) ? '%@ connected' : '%@ is ready', failed: '%@ didn’t connect' }
  if (!links(target)) return { ...words, button: 'Install', title: 'Install %@' }
  // Older gateways describe a server with the same fields as an app, so only the kind and action tell them apart.
  if (target.kind === 'mcp' && target.action === 'install') return { ...words, button: 'Add server', title: 'Add the %@ server' }
  return target.action === 'reconnect'
    ? { ...words, button: 'Reconnect', title: 'Reconnect %@' }
    : { ...words, button: 'Connect', title: 'Connect %@' }
}

/** What approving a server runs or contacts, as [caption, exact text]. Hermes sends names of variables, never values. */
export function launchFacts(launch: W.ConnectionTargetLaunch | null | undefined): [caption: string, text: string][] {
  if (!launch?.target) return []
  const caption = launch.kind === 'stdio' ? 'Runs a command on the Hermes computer'
    : launch.kind === 'remote' ? 'Contacts a web address' : ''
  const facts: [string, string][] = [[caption, launch.target]]
  if (launch.previous_target) facts.push(['Was', launch.previous_target])
  if (launch.cwd) facts.push(['Folder', launch.cwd])
  if (launch.env?.length) facts.push(['Environment variables', launch.env.join(', ')])
  return facts
}

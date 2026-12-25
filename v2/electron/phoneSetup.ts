import { randomUUID } from 'node:crypto'
import {
  phoneText,
  type PhoneCheck,
  type PhoneChoices,
  type PhoneDirectory,
  type PhoneSettings,
  type SavedPhone,
} from '../src/shared/phone'
import { digest, phoneUnread, phoneWebhook, samplehost, type AssistantDetails } from './samplehost'

export type PhoneAccount = { key: string; setup?: SavedPhone; callback?: string; sendResults?: boolean }
const changed = 'Phone settings changed. Refresh and review them again.'
export const destinationList = (countries: string[]) =>
  countries.length ? countries.join(', ') : 'Check allowed destinations in samplehost'
export const phoneRates =
  'samplehost charges may include voice minutes, AI, voicemail detection and recording. Check rates in the portal before continuing.'

/** Slower or less reliable than the settings Optimize applies. The limits are the iPhone's. */
function untuned({ telephony, transcriptionModel }: AssistantDetails) {
  const { noise_suppression: noise, greeting_delay_ms: greeting, user_idle_timeout_secs: idle, user_idle_reply_secs: reply } = telephony
  const above = (value: unknown, limit: number) => typeof value === 'number' && value > limit
  return (!!transcriptionModel && transcriptionModel !== 'deepgram/flux') || (typeof noise === 'string' && !!noise && noise !== 'aicoustics') ||
    above(greeting, 1000) || above(reply, 6) || (typeof idle === 'number' && idle < 60)
}

export async function setupStatus(
  api: samplehost,
  account: PhoneAccount,
  directory: PhoneDirectory,
): Promise<PhoneSettings> {
  const setup = account.setup
  const checks: PhoneCheck[] = [{
    label: 'Active phone number', ok: !!directory.numbers.length,
    ...(directory.numbers.length ? { hint: 'Choose an active number in this account.', fix: 'number' }
      : { hint: 'Buy or activate a voice number in the samplehost portal, then refresh.', fix: 'portal' }),
  }]
  if (setup) {
    const number = directory.numbers.find((n) => n.id === setup.number)
    const connection = directory.connections.find((c) => c.id === setup.connection)
    // A read that fails says nothing about the setup. It is never shown as a fault with something to change.
    const unread = new Set<string>()
    const read = <T>(name: string, work: Promise<T>) => work.catch((error) => {
      if (phoneUnread(error)) unread.add(name)
      return undefined
    })
    const [line, app, assistant] = await Promise.all([
      read('line', api.number(setup.number)),
      read('app', api.application(setup.connection)),
      read('assistant', api.assistant(setup.assistant)),
    ])
    const outbound = app?.outbound ? await read('outbound', api.outbound(app.outbound)) : undefined
    const needs: Record<string, string[]> = {
      'Active phone number': ['line'], 'Number linked to the selected voice connection': ['line'],
      'Active connection with HTTPS events': ['app'], 'Active outbound voice profile': ['app', 'outbound'],
      'Compatible phone assistant': ['assistant'], 'Recording matches this Mac': ['assistant'],
    }
    checks[0].ok = number?.name === setup.from && line?.from === setup.from
    checks.push(
      {
        label: 'Number linked to the selected voice connection',
        ok: number?.connection === setup.connection && line?.connection === setup.connection,
        hint: 'Link the number again, or choose the connection it uses now.',
        fix: number && app ? 'link' : directory.numbers.length ? 'number' : 'portal',
      },
      {
        label: 'Active connection with HTTPS events',
        ok:
          !!connection?.enabled &&
          !connection.needsWebhook &&
          !!app?.enabled &&
          app.name === setup.connectionName &&
          app.webhookValid,
        hint: 'Turn the connection on with a public HTTPS event address, or choose another Voice API connection.',
        fix: 'connection',
      },
      {
        label: 'Active outbound voice profile',
        ok:
          !!outbound &&
          outbound.id === connection?.outbound &&
          directory.outbound.some((o) => o.id === outbound.id && o.enabled),
        hint: 'Attach an enabled outbound voice profile to this connection.',
        fix: 'connection',
      },
      {
        label: 'Compatible phone assistant',
        ok: !!assistant?.enabled && assistant.compatible && assistant.name === setup.label,
        ...(assistant && !assistant.enabled
          ? { hint: 'Turn on telephony for this assistant in the samplehost portal, or choose another one.', fix: 'portal' as const }
          : { hint: 'Choose an assistant that takes instructions during a call.', fix: 'assistant' as const }),
      },
      {
        label: 'Recording matches this Mac', ok: assistant?.recording === setup.recording,
        hint: 'Set recording ' + (setup.recording ? 'on' : 'off') + ' for this assistant everywhere it is used.',
        fix: assistant?.enabled ? 'recording' : 'assistant',
      },
    )
    if (outbound)
      checks.push({
        label: 'Allowed destinations · ' + destinationList(outbound.countries),
        ok: !!outbound.countries.length,
        hint: 'Allow the countries you call in this outbound profile in the samplehost portal.',
        fix: 'portal',
      })
    if (number?.country && outbound?.countries.length && !outbound.countries.includes(number.country))
      checks.push({ label: 'This profile does not allow calls to ' + number.country + '.', ok: false,
        hint: 'Other destinations may work. Add this country to the profile in the samplehost portal.', fix: 'portal' })
    if (assistant && !assistant.compatible)
      checks.push({ label: 'Realtime models may ignore call instructions or guidance', ok: false,
        hint: 'Choose another model for this assistant in the samplehost portal.', fix: 'portal' })
    if (assistant?.interruptions === false)
      checks.push({ label: 'Recipient interruptions are off in samplehost', ok: false,
        hint: 'Optimize this assistant so people can talk over it.', fix: 'optimize' })
    else if (assistant?.enabled && untuned(assistant))
      checks.push({ label: 'Assistant call settings', ok: true, hint: 'These settings can be tuned for smoother conversations.', fix: 'optimize' })
    for (const check of checks)
      if (!check.ok && needs[check.label]?.some((name) => unread.has(name))) {
        check.unknown = true
        check.hint = 'Couldn’t check this right now. Try again.'
        delete check.fix
      }
  }
  return { connected: true, setup, checks, directory }
}

// Both reviews read the exact resources affected. A changing balance is informational and
// unrelated account activity must not invalidate a review.
export async function planSetup(api: samplehost, account: PhoneAccount, choices: PhoneChoices) {
  const { number, connection, assistant, recording } = choices
  if (!phoneText(choices.owner, 80) || typeof recording !== 'boolean')
    throw Error('Check the name and recording choice.')
  const owner = choices.owner.trim()
  const callback =
    choices.questionURL === undefined
      ? account.callback
      : choices.questionURL
        ? phoneWebhook(choices.questionURL).url
        : undefined
  const directory = await api.directory()
  const selected = directory.numbers.find((n) => n.id === number)
  if (!selected) throw Error('Select an active number in this account.')
  const line = await api.number(number)
  if (line.from !== selected.name || line.connection !== selected.connection) throw Error(changed)
  if (assistant !== 'new' && !directory.assistants.some((a) => a.id === assistant))
    throw Error('Select a phone assistant.')
  const agent = assistant === 'new' ? undefined : await api.assistant(assistant)
  const optimize = !!agent && choices.optimize === true
  if (agent && !agent.enabled)
    throw Error('Choose a telephony assistant that supports live instructions or create one.')
  const create = connection === 'new'
  const repair = !create && choices.repair === true
  if (!create && !directory.connections.some((c) => c.id === connection))
    throw Error('Choose a voice connection.')
  const before = repair ? await api.application(connection) : undefined
  const app = create || repair ? undefined : await api.connection(connection)
  const webhook = app?.webhook ?? phoneWebhook(choices.webhook || before?.webhook)
  const outbound = app?.outbound || choices.outbound
  const profile = directory.outbound.find((p) => p.id === outbound && p.enabled)
  const country = choices.country?.trim().toUpperCase() || ''
  if (outbound === 'new') {
    if (!/^[A-Z]{2}$/.test(country)) throw Error('Enter a two-letter destination country code, such as US.')
  } else if (!profile) throw Error('Select an active outbound profile or create one.')
  if (profile) {
    const actual = app ? { name: app.outboundName, countries: app.countries } : await api.outbound(profile.id)
    if (profile.name !== actual.name || digest(profile.countries) !== digest(actual.countries))
      throw Error(changed)
  }
  const items = [
    line.from + (owner ? ' · Calling for ' + owner : ' · No caller name provided'),
    app
      ? 'Use ' + app.name
      : repair
        ? 'Repair and activate ' + before!.name + ' for every number using it.'
        : 'Create HQ Bot Voice.',
    'Call events go to ' + webhook.host + '.',
    profile
      ? 'Outbound via ' + profile.name + ' · ' + destinationList(profile.countries)
      : 'Create an outbound profile for ' + country + ' only.',
    ...(create || connection !== line.connection
      ? ['Link ' + line.from + ' to this connection. This also changes incoming call routing.']
      : []),
    agent ? 'Use ' + agent.name : 'Create HQ Bot Caller with telephony enabled.',
    ...(agent && !agent.compatible ? ['Realtime models may ignore call instructions or live guidance.'] : []),
    ...(optimize ? ['Optimize this shared assistant everywhere. Use Flux transcription, interruptions, noise suppression, pickup and idle timing, and a 30-minute limit.'] : []),
    ...(!optimize && agent?.interruptions === false
      ? ['Recipient interruptions are off for this assistant in samplehost.']
      : []),
    'Audio recording ' +
      (recording ? 'on' : 'off') +
      (agent && agent.recording !== recording ? ' · Changes this assistant everywhere it is used.' : ''),
    callback
      ? 'Send assistant questions to ' + phoneWebhook(callback).host + ' and answer them in chat.'
      : 'Send live guidance in chat. No question webhook.',
    'Balance · ' + directory.balance,
    phoneRates,
    'This saves the setup without placing a call.',
  ]
  const revision = digest({
    number,
    line,
    agent,
    optimize,
    before,
    app,
    webhook,
    profile,
    country,
    recording,
    owner,
    callback,
  })
  return {
    items,
    revision,
    async apply(guard: () => void) {
      guard()
      const outboundID = profile?.id ?? (await api.createOutbound(country, randomUUID()))
      if (!profile) {
        const created = await api.outbound(outboundID)
        if (created.countries.length !== 1 || created.countries[0] !== country) throw Error(changed)
      }
      guard()
      if (before) await api.repair(before, outboundID, webhook.url, randomUUID(), guard)
      guard()
      const appID = create ? await api.createConnection(outboundID, webhook.url, randomUUID()) : connection
      const confirmed = await api.connection(appID)
      if (
        confirmed.outbound !== outboundID ||
        confirmed.name !== (app?.name ?? before?.name ?? 'HQ Bot Voice') ||
        confirmed.webhook.url !== webhook.url ||
        (profile && confirmed.outboundName !== profile.name) ||
        digest(confirmed.countries) !== digest(profile?.countries ?? [country])
      )
        throw Error('Check the voice profile and event URL in samplehost.')
      guard()
      const assistantID = agent?.id ?? (await api.createAssistant(recording, randomUUID()))
      if (agent && (optimize || agent.recording !== recording)) {
        guard()
        await api.setRecording(agent, recording, randomUUID(), guard, optimize)
      }
      const verified = await api.assistant(assistantID)
      if (
        !verified.enabled ||
        (optimize && (verified.interruptions !== true || verified.transcriptionModel !== 'deepgram/flux' ||
          verified.telephony.noise_suppression !== 'aicoustics' || verified.telephony.greeting_delay_ms !== 400)) ||
        verified.recording !== recording ||
        verified.name !== (agent?.name ?? 'HQ Bot Caller') ||
        (agent && (verified.model !== agent.model || (!optimize && verified.interruptions !== agent.interruptions)))
      )
        throw Error('Check telephony and recording on the phone assistant.')
      guard()
      if (line.connection !== appID)
        await api.link(number, line.from, line.connection, appID, randomUUID(), guard)
      const current = await api.number(number)
      if (current.from !== line.from || current.connection !== appID) throw Error(changed)
      guard()
      const setup: SavedPhone = {
        number,
        from: line.from,
        owner,
        connection: appID,
        connectionName: confirmed.name,
        assistant: assistantID,
        label: verified.name,
        recording,
        questions: !!callback,
      }
      return { setup, callback, key: account.key }
    },
  }
}

export async function verifyPhone(api: samplehost, account: PhoneAccount) {
  const saved = account.setup
  if (!saved) throw Error('Finish setting up Phone calls in Voice & microphone first.')
  const [line, agent, connection] = await Promise.all([
    api.number(saved.number),
    api.assistant(saved.assistant),
    api.connection(saved.connection),
  ])
  if (
    line.from !== saved.from ||
    line.connection !== saved.connection ||
    agent.name !== saved.label ||
    !agent.enabled ||
    agent.recording !== saved.recording ||
    connection.name !== saved.connectionName ||
    !!account.callback !== saved.questions
  )
    throw Error('Phone service details changed. Check the number, connection and recording in Phone calls.')
  return { saved, connection, agent, revision: digest([account, line, agent, connection]) }
}

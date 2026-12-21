import { randomUUID } from 'node:crypto'
import {
  phoneText,
  type PhoneChoices,
  type PhoneDirectory,
  type PhoneSettings,
  type SavedPhone,
} from '../src/shared/phone'
import { digest, phoneWebhook, samplehost } from './samplehost'

export type PhoneAccount = { key: string; setup?: SavedPhone; callback?: string }
const changed = 'Phone settings changed. Refresh and review them again.'
export const destinationList = (countries: string[]) =>
  countries.length ? countries.join(', ') : 'Check allowed destinations in samplehost'
export const phoneRates =
  'samplehost charges may include voice minutes, AI, voicemail detection and recording. Check rates in the portal before continuing.'

export async function setupStatus(
  api: samplehost,
  account: PhoneAccount,
  directory: PhoneDirectory,
): Promise<PhoneSettings> {
  const setup = account.setup
  const checks = [{ label: 'Active phone number', ok: !!directory.numbers.length }]
  if (setup) {
    const number = directory.numbers.find((n) => n.id === setup.number)
    const connection = directory.connections.find((c) => c.id === setup.connection)
    const [line, app, assistant] = await Promise.all([
      api.number(setup.number).catch(() => undefined),
      api.application(setup.connection).catch(() => undefined),
      api.assistant(setup.assistant).catch(() => undefined),
    ])
    const outbound = app?.outbound ? await api.outbound(app.outbound).catch(() => undefined) : undefined
    checks[0].ok = number?.name === setup.from && line?.from === setup.from
    checks.push(
      {
        label: 'Number linked to the selected voice connection',
        ok: number?.connection === setup.connection && line?.connection === setup.connection,
      },
      {
        label: 'Active connection with HTTPS events',
        ok:
          !!connection?.enabled &&
          !connection.needsWebhook &&
          !!app?.enabled &&
          app.name === setup.connectionName &&
          app.webhookValid,
      },
      {
        label: 'Active outbound voice profile',
        ok:
          !!outbound &&
          outbound.id === connection?.outbound &&
          directory.outbound.some((o) => o.id === outbound.id && o.enabled),
      },
      {
        label: 'Compatible phone assistant',
        ok: !!assistant?.enabled && assistant.compatible && assistant.name === setup.label,
      },
      { label: 'Recording matches this Mac', ok: assistant?.recording === setup.recording },
    )
    if (outbound)
      checks.push({
        label: 'Allowed destinations · ' + destinationList(outbound.countries),
        ok: !!outbound.countries.length,
      })
    if (number?.country && outbound?.countries.length && !outbound.countries.includes(number.country))
      checks.push({ label: 'This profile does not allow calls to ' + number.country + '.', ok: false })
    if (assistant && !assistant.compatible)
      checks.push({ label: 'Realtime models may ignore call instructions or guidance', ok: false })
    if (assistant?.interruptions === false)
      checks.push({ label: 'Recipient interruptions are off in samplehost', ok: false })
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

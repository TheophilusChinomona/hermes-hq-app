import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronLeft, RefreshCw } from 'lucide-react'
import { useHQ } from '../store'
import { PhoneGuide } from './PhoneGuide'
import type { PhoneChoices, PhoneDirectory, PhoneFix, PhoneReview, PhoneResponse, SavedPhone } from '../shared/phone'
import { PhoneFeedback, PhoneHistory, ReviewPhone, returnToCall, usePhone } from './PhoneControls'
import { Row, Section, Select, Toggle, Spinner } from './ui'
import { errorText } from '../shared/identity'

type Pair = [string, string]
const fixLabels: Record<PhoneFix, string> = {
  connection: 'Fix Voice Connection', link: 'Link Number', optimize: 'Optimize Assistant', recording: 'Sync Recording',
  number: 'Choose Number', assistant: 'Choose Assistant', portal: 'Open samplehost',
}
const outboundFor = (directory: PhoneDirectory, connection?: string) => {
  const app = directory.connections.find((c) => c.id === connection)
  return (
    directory.outbound.find((p) => p.id === app?.outbound && p.enabled)?.id ??
    directory.outbound.find((p) => p.enabled)?.id ??
    'new'
  )
}
const selectOptions = (rows: { id: string; name: string }[], create?: string): Pair[] => [
  ...rows.map((item): Pair => [item.id, item.name]),
  ...(create ? [['new', create] as Pair] : []),
]
/** Names, countries and numbers stay as samplehost has them. */
function checkLabel(label: string) {
  const country = /^This profile does not allow calls to (.+)\.$/.exec(label)?.[1]
  if (country) return uiText('This profile does not allow calls to %@.').replace('%@', () => country)
  const [name, ...rest] = label.split(' · ')
  return [uiText(name), ...rest].join(' · ')
}
function initial(directory: PhoneDirectory, setup?: SavedPhone): PhoneChoices {
  const number = directory.numbers.find((n) => n.id === setup?.number) ?? directory.numbers[0]
  const connection = directory.connections.find((c) => c.id === (setup?.connection || number?.connection))
  return {
    number: number?.id || '',
    connection: connection?.id || 'new',
    outbound: outboundFor(directory, connection?.id),
    country: number?.country || '',
    assistant: directory.assistants.find((a) => a.id === setup?.assistant)?.id || 'new',
    recording: setup?.recording ?? false,
    owner: setup?.owner || '',
  }
}

function SetupFields({
  directory,
  setup,
  busy,
  preset,
  submit,
}: {
  /** Where a failed check leads. */
  preset?: Partial<PhoneChoices>
  directory: PhoneDirectory
  setup?: SavedPhone
  busy: boolean
  submit: (choices: PhoneChoices) => void
}) {
  const [choices, change] = useState<PhoneChoices>(() => ({ ...initial(directory, setup), ...preset }))
  const update = (fields: Partial<PhoneChoices>) => change((prev) => ({ ...prev, ...fields }))
  const connection = directory.connections.find((c) => c.id === choices.connection)
  const routed = directory.numbers.find(n => n.id === choices.number)?.connection
  const needsRepair =
    !!connection &&
    (!connection.enabled ||
      connection.needsWebhook ||
      !directory.outbound.some((p) => p.enabled && p.id === connection.outbound))
  const editing = !connection || choices.repair
  const [ask, allow] = useState(!!setup?.questions)
  if (!directory.numbers.length)
    return (
      <p className="settings-note">
        Activate a voice number in the samplehost portal. Check the price and monthly charge there, then refresh.
      </p>
    )
  return (
    <fieldset className="phone-fields" disabled={busy}>
      <Section title={uiText("Caller and number")}>
        <Row
          right={
            <Select
              label={uiText("Caller number")}
              value={choices.number}
              options={selectOptions(directory.numbers)}
              change={(number) => {
                const line = directory.numbers.find((n) => n.id === number)
                const app = directory.connections.find((c) => c.id === line?.connection)
                update({
                  number,
                  connection: app?.id || 'new',
                  outbound: outboundFor(directory, app?.id),
                  repair: false,
                  webhook: '',
                  country: line?.country || '',
                })
              }}
            />
          }
        >
          {uiText("Caller number")}
        </Row>
        <Row detail={uiText("The assistant identifies itself as AI and says who it represents.")}>
          <label>
            {uiText("Calling for")}
            <input
              className="field"
              aria-label={uiText("Calling for")}
              maxLength={80}
              value={choices.owner}
              onChange={(e) => update({ owner: e.target.value })}
              placeholder={uiText("Your name (optional)")}
            />
          </label>
        </Row>
        <Row
          right={
            <Select
              label={uiText("Voice connection")}
              value={choices.connection}
              options={selectOptions(directory.connections, 'Create connection')}
              change={(id) =>
                update({ connection: id, outbound: outboundFor(directory, id), repair: false, webhook: '' })
              }
            />
          }
        >
          {uiText("Voice connection")}
        </Row>
        {connection && (
          <Row
            right={
              <Toggle
                label={uiText("Repair connection")}
                on={!!choices.repair}
                change={(repair) => update({ repair })}
              />
            }
            detail={
              needsRepair
                ? 'This connection needs an active outbound profile and an HTTPS webhook.'
                : 'Change the outbound profile or event destination for all linked numbers.'
            }
          >
            {uiText("Repair connection")}
          </Row>
        )}
        {editing && (
          <>
            <Row
              right={
                <Select
                  label={uiText("Outbound voice profile")}
                  value={choices.outbound || 'new'}
                  options={selectOptions(
                    directory.outbound.filter((p) => p.enabled),
                    'Create profile',
                  )}
                  change={(outbound) => update({ outbound })}
                />
              }
            >
              {uiText("Outbound voice profile")}
            </Row>
            {choices.outbound === 'new' && (
              <Row detail={uiText("Allow outgoing calls to one country. Use a two-letter country code.")}>
                <label>
                  {uiText("Destination country")}
                  <input
                    aria-label={uiText("Destination country")}
                    className="field"
                    placeholder="US"
                    value={choices.country}
                    maxLength={2}
                    onChange={(e) => update({ country: e.target.value.toUpperCase() })}
                  />
                </label>
              </Row>
            )}
            <Row detail={uiText("Use a trusted HTTPS endpoint you control. It receives call events including phone numbers.")}>
              <label>
                {uiText("Call events webhook")}
                <input
                  aria-label={uiText("Call events webhook")}
                  type="password"
                  className="field"
                  autoComplete="off"
                  placeholder={
                    connection && !connection.needsWebhook ? 'Keep existing endpoint' : 'https://…'
                  }
                  value={choices.webhook || ''}
                  onChange={(e) => update({ webhook: e.target.value })}
                />
              </label>
            </Row>
          </>
        )}
      </Section>
      <Section title={uiText("Assistant")}>
        <Row
          right={
            <Select
              label={uiText("Phone assistant")}
              value={choices.assistant}
              options={selectOptions(directory.assistants, 'Create assistant')}
              change={(assistant) => update({ assistant, optimize: false })}
            />
          }
        >
          {uiText("Phone assistant")}
        </Row>
        {routed && !directory.connections.some(c => c.id === routed) && <Row>
          This number may use TeXML or SIP. Choose a Voice API connection for outbound calls. Changing it also changes incoming routing.
        </Row>}
        {choices.assistant !== 'new' && <Row
          detail={uiText("Use Flux transcription, allow interruptions and tune pickup, silence and noise suppression everywhere this assistant is used.")}
          right={<Toggle label={uiText("Optimize assistant")} on={!!choices.optimize} change={optimize => update({ optimize })} />}>
          {uiText("Optimize assistant")}
        </Row>}
        <Row
          detail={uiText("Applies to this assistant in samplehost. Get permission to record. Transcripts are separate.")}
          right={
            <Toggle
              label={uiText("Record calls")}
              on={choices.recording}
              change={(recording) => update({ recording })}
            />
          }
        >
          {uiText("Record calls")}
        </Row>
        <Row
          detail={uiText("Let the assistant ask you questions during the call. You can always send live guidance.")}
          right={
            <Toggle
              label={uiText("Ask during calls")}
              on={ask}
              change={(value) => {
                allow(value)
                update({ questionURL: undefined })
              }}
            />
          }
        >
          {uiText("Ask during calls")}
        </Row>
        {ask && (
          <Row detail={uiText("The question webhook receives each question. Only your answer in chat is sent back to the assistant.")}>
            <label>
              {uiText("Question webhook")}
              <input
                className="field"
                type="password"
                autoComplete="off"
                aria-label={uiText("Question webhook")}
                placeholder={setup?.questions ? 'Keep existing endpoint' : 'https://…'}
                value={choices.questionURL || ''}
                onChange={(e) => update({ questionURL: e.target.value || undefined })}
              />
            </label>
          </Row>
        )}
      </Section>
      <div className="phone-actions">
        <button
          className="primary"
          disabled={
            (!!needsRepair && !choices.repair) ||
            (editing && choices.outbound === 'new' && !/^[A-Z]{2}$/.test(choices.country || '')) ||
            (editing && !choices.webhook && (!connection || connection.needsWebhook)) ||
            (ask && !setup?.questions && !choices.questionURL)
          }
          onClick={() => submit({ ...choices, questionURL: ask ? choices.questionURL : '' })}
        >
          Review phone setup
        </button>
      </div>
    </fieldset>
  )
}
type SettingsProps = { profile: string; back: () => void }
export function PhoneSettings(props: SettingsProps) {
  return <AccountSettings key={props.profile} {...props} />
}
function AccountSettings({ profile, back }: SettingsProps) {
  const readOnly = useHQ((s) => s.host?.readOnly)
  const request = usePhone()
  const [data, load] = useState<PhoneResponse>()
  const [key, enter] = useState('')
  const [replacing, replace] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const [review, show] = useState<PhoneReview>()
  const [confirm, ask] = useState<'disconnect' | 'forget'>()
  const [version, reset] = useState(0)
  useEffect(() => {
    let current = true
    window.hq.call('phone', { profile, action: 'recent' }).then(
      (response) => {
        if (current) load(response)
      },
      (err) => {
        if (current) request.fail(errorText(err))
      },
    )
    return () => {
      current = false
    }
  }, [profile, version])
  const refresh = async () => {
    const result = await request.run({ profile, action: 'refresh' })
    if (result) load((old) => ({ ...result, calls: old?.calls }))
  }
  const cancel = () => {
    show(undefined)
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLButtonElement>('.phone-fields .primary')?.focus(),
    )
  }
  const { busy } = request
  const setup = data?.setup
  const directory = data?.directory
  const [guide, showGuide] = useState(false)
  const [preset, start] = useState<{ choices: Partial<PhoneChoices>; focus?: string; turn: number }>()
  useEffect(() => {
    if (!preset?.focus) return
    const field = form.current?.querySelector<HTMLElement>('[aria-label="' + CSS.escape(uiText(preset.focus)) + '"]')
    field?.focus()
    field?.scrollIntoView({ block: 'center' })
  }, [preset])
  async function prepare(choices: PhoneChoices) {
    const result = await request.run({ profile, action: 'prepare', choices })
    if (result?.review) show(result.review)
  }
  /** Lead from a failed check to what puts it right. Changes to the account always go through the review. */
  async function fix(kind: PhoneFix) {
    if (!directory?.numbers.length || !setup) return void request.run({ profile, action: 'portal' })
    if (kind === 'portal') return void request.run({ profile, action: 'portal' })
    const place = (focus: string, choices: Partial<PhoneChoices> = {}) => start((old) => ({ choices, focus, turn: (old?.turn ?? 0) + 1 }))
    if (kind === 'number') return place('Caller number')
    if (kind === 'assistant') return place('Phone assistant')
    const connection = directory.connections.find((c) => c.id === setup.connection)
    if (kind === 'connection' && !connection) return place('Voice connection')
    const outbound = outboundFor(directory, connection?.id)
    // samplehost sends call details to this address, so only the person can choose it.
    if (kind === 'connection' && connection!.needsWebhook) return place('Call events webhook', { repair: true, outbound })
    const country = directory.numbers.find((n) => n.id === setup.number)?.country ?? ''
    if (kind === 'connection' && outbound === 'new' && !/^[A-Z]{2}$/.test(country)) return place('Destination country', { repair: true, outbound })
    await prepare({
      ...initial(directory, setup), number: setup.number, connection: setup.connection, assistant: setup.assistant, outbound, country,
      questionURL: setup.questions ? undefined : '',
      ...(kind === 'connection' && { repair: true }),
      ...(kind === 'optimize' && { optimize: true }),
    })
  }
  return (
    <div className="phone-settings">
      {!review && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            cancel()
            back()
          }}
        >
          <ChevronLeft size={14} />
          {uiText("Voice & microphone")}
        </button>
      )}
      {review && (
        <ReviewPhone
          profile={profile}
          review={review}
          busy={busy}
          cancel={cancel}
          confirm={async () => {
            const result = await request.run({ profile, action: 'apply', token: review.token })
            show(undefined)
            if (result) {
              load(result)
              reset((v) => v + 1)
            }
          }}
        />
      )}
      <div ref={form} hidden={!!review}>
        <Section title={uiText("Phone calls")}>
          <Row
            icon={ArrowUpRight}
            action={readOnly ? undefined : () => void request.run({ profile, action: 'portal' })}
            detail={uiText("Create a samplehost account, check rates, activate a number and get your API key.")}
          >
            Open samplehost portal
          </Row>
          <Row label={uiText("Setup & how to use guide")} icon={BookOpen} action={() => showGuide(true)}
            detail={uiText("Set up samplehost, place a call from a chat and follow it live.")}>{uiText("Setup & how to use guide")}</Row>
          {!data && !request.error && (
            <Row>
              <Spinner />
            </Row>
          )}
          {data && (!data.connected || replacing) && !readOnly && (
            <>
              <Row
                detail={
                  replacing
                    ? computerWords('The current key stays in place until the new key verifies this setup. Call history stays on this Mac.')
                    : computerWords('Encrypted on this Mac for this gateway. The key goes only to samplehost.')
                }
              >
                <label>
                  {uiText("samplehost API key")}
                  <input
                    autoFocus={replacing}
                    disabled={busy}
                    className="field"
                    autoComplete="off"
                    type="password"
                    aria-label={uiText("samplehost API key")}
                    placeholder={uiText("samplehost API key")}
                    value={key}
                    onChange={(e) => enter(e.target.value)}
                  />
                </label>
              </Row>
              <Row
                detail={uiText("Phone setup is shared by Bots on this gateway. Call history stays with each chat.")}
                right={
                  <>
                    {replacing && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          replace(false)
                          enter('')
                        }}
                      >
                        {uiText("Cancel")}
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={busy || !key.trim()}
                      onClick={async () => {
                        enter('')
                        const result = await request.run({
                          profile,
                          action: replacing ? 'replace' : 'connect',
                          key,
                        })
                        if (result) {
                          replace(false)
                          load((old) => ({ ...result, calls: old?.calls }))
                        }
                      }}
                    >
                      {replacing ? 'Verify and replace' : 'Connect samplehost'}
                    </button>
                  </>
                }
              >
                {replacing ? uiText("Replace API key") : uiText("Sign in")}
              </Row>
            </>
          )}
          {data?.connected && !replacing && (
            <>
              <Row
                detail={
                  setup
                    ? setup.label + ' · Recording ' + (setup.recording ? 'on' : 'off')
                    : 'Choose a number and a phone assistant.'
                }
                right={
                  !readOnly && (
                    <button className="secondary" disabled={busy} onClick={refresh}>
                      <RefreshCw size={14} />
                      {directory ? uiText("Refresh") : 'Check setup'}
                    </button>
                  )
                }
              >
                {setup?.from || 'samplehost connected'}
              </Row>
              {directory && <Row right={directory.balance}>{uiText("Balance")}</Row>}
              {data.checks && <Row detail={!setup || data.checks.some(check => !check.ok)
                ? uiText('Review the items that need attention before placing a call.')
                : 'The selected phone resources passed the checks.'}>{uiText("Check my setup")}</Row>}
              {data.checks?.map((check) => (
                <Row
                  key={check.label}
                  detail={(!check.ok || check.fix) && check.hint && uiText(check.hint)}
                  right={!check.fix || readOnly || (check.fix !== 'portal' && (data.active || confirm)) ? (
                    <span className={check.ok || check.unknown ? 'muted' : 'danger'}>
                      {check.ok ? uiText("Ready") : check.unknown ? uiText("Couldn’t check") : uiText("Needs fixing")}</span>
                  ) : (
                    <button className="secondary" disabled={busy} aria-label={uiText(fixLabels[check.fix]) + ' · ' + check.label}
                      onClick={() => void fix(check.fix!)}>{uiText(fixLabels[check.fix])}</button>
                  )}
                >
                  {checkLabel(check.label)}
                </Row>
              ))}
              {!readOnly && (
                <>
                  {!data.active && !confirm && (
                    <Row action={busy ? undefined : () => replace(true)}>{uiText("Replace API key")}</Row>
                  )}
                  <Row
                    action={busy || data.active ? undefined : () => ask('disconnect')}
                    detail={uiText("Remove the key and phone settings from this Mac. Numbers, subscriptions and local call history stay in place.")}
                  >
                    Disconnect samplehost
                  </Row>
                </>
              )}
            </>
          )}
          {data?.current && (
            <Row action={() => void returnToCall(data.current!, data.current!.id)}>{uiText("Return to active call")}</Row>
          )}
          {data?.active && !data.current && (
            <Row>{uiText("A call belongs to a Bot that is unavailable. Check samplehost and reopen the original Bot.")}</Row>
          )}
          {readOnly && <Row>{uiText("Phone setup is read-only.")}</Row>}
        </Section>
        {data?.connected && setup && !replacing && !confirm && (
          <Section title={uiText("Chat Results")}>
            <Row
              detail={uiText("The original chat receives the outcome, answers and transcript. Turning this off takes effect immediately and cancels unsent results. You can also opt out when reviewing a call.")}
              right={
                <Toggle
                  label={uiText("Send Call Results to the Chat")}
                  on={data.sendResults !== false}
                  disabled={busy || readOnly}
                  change={async (on) => {
                    const result = await request.run({ profile, action: 'sharing', on })
                    if (result) load((old) => ({ ...old, ...result }))
                  }}
                />
              }
            >
              {uiText("Send Call Results to the Chat")}
            </Row>
          </Section>
        )}
        {confirm ? (
          <div className="phone-actions">
            <button className="secondary" onClick={() => ask(undefined)}>
              {uiText("Cancel")}
            </button>
            <button
              className="secondary danger"
              disabled={busy}
              onClick={async () => {
                const result = await request.run({ profile, action: confirm })
                ask(undefined)
                if (result) {
                  load(result)
                  reset((v) => v + 1)
                }
              }}
            >
              {confirm === 'disconnect' ? 'Remove key & settings' : 'Clear local history'}
            </button>
          </div>
        ) : (
          directory &&
          !replacing &&
          !data?.active &&
          !readOnly && (
            <SetupFields
              key={JSON.stringify([
                preset?.turn,
                setup,
                directory.numbers,
                directory.assistants,
                directory.connections,
                directory.outbound,
              ])}
              directory={directory}
              setup={setup}
              busy={busy}
              preset={preset?.choices}
              submit={prepare}
            />
          )
        )}
      </div>
      {guide && <PhoneGuide close={() => showGuide(false)} portal={readOnly ? undefined : () => void request.run({ profile, action: 'portal' })} />}
      <PhoneFeedback {...request} />
      {!review && !confirm && !replacing && !!data?.calls?.length && (
        <>
          <PhoneHistory calls={data.calls} choose={(call) => void returnToCall(call, call.id)} />
          {!readOnly && !data.active && (
            <Row
              detail={uiText("Remove this Bot’s call details and transcripts on this Mac. samplehost keeps its own records.")}
              action={() => ask('forget')}
            >
              Clear call history
            </Row>
          )}
        </>
      )}
    </div>
  )
}

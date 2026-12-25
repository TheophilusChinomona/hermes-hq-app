import { computerWords } from '../computerText'
import { uiText } from '../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { Copy, FileText, MoreHorizontal, Phone, Share as ShareIcon } from 'lucide-react'
import { voiceHistory } from '../shared/liveVoice'
import { errorText } from '../shared/identity'
import type { Thread } from '../shared/types'
import {
  activeCall,
  maxPhoneContext,
  maxPhoneGreeting,
  maxPhonePurpose,
  phoneLabels,
  phoneProposal,
  phoneResult,
  type PhonePlan,
  type PhoneReview,
  type PhoneCall,
  type PhoneScope,
} from '../shared/phone'
import { deliveryLabels } from '../shared/phoneResults'
import { phoneShare } from '../shared/phoneCards'
import { get, modal, setDraft, settings, shareText, toast, useHQ } from '../store'
import { CallTimer, CallTranscript, EndCall } from './PhoneLive'
import { Button, Dialog, Menu, Row, Section, Spinner, Toggle, anchor, copy, menuGroups, type MenuPoint } from './ui'
import {
  callTime,
  openPhone,
  PhoneFeedback,
  PhoneHistory,
  returnToCall,
  ReviewPhone,
  usePhone,
  usePhoneHistory,
} from './PhoneControls'

/** A live call belongs in this chat's Activity. Keep the existing shortcuts for
 * call history and for returning to a different chat without exposing its details. */
export function useChatPhone(scope: PhoneScope, enabled: boolean) {
  const visible = useHQ((s) => enabled && s.modal !== 'phone')
  const { data } = usePhoneHistory(scope, visible)
  const latest = data?.calls?.[0]
  const other = data?.current
  const live = data?.calls?.find(call => activeCall(call.state))
  const question = live?.question?.id
  useEffect(() => {
    if (visible && question) toast('The phone assistant needs your answer. Open the call to respond.')
  }, [visible, question])
  if (!visible) return null
  if (other && (scope.profile !== other.profile || scope.sid !== other.sid))
    return { shortcut: (
      <button className="phone-chip" onClick={() => void returnToCall(other, other.id)}>
        <Phone size={14} />
        {uiText("Return to active call")}
      </button>
    ) }
  if (live) return { live }
  if (!latest) return null
  return { shortcut: (
    <button className="phone-chip" onClick={() => openPhone(get().key, undefined, latest.id)}>
      <Phone size={14} />
      <span>{phoneLabels[latest.state]} · {latest.name || latest.to}</span>
      <small>{uiText("Call history")}</small>
    </button>
  ) }
}

function CallDetails({
  call,
  disabled,
  refresh,
  request,
}: {
  call: PhoneCall
  disabled: boolean
  refresh: () => void
  request: ReturnType<typeof usePhone>
}) {
  const [drafts, write] = useState<Record<string, string>>({})
  const [transcript, include] = useState(false)
  const [acknowledge, confirm] = useState(false)
  const [preview, share] = useState<PhoneCall>()
  const [removing, remove] = useState(false)
  const { profile, sid, id, question } = call
  const target = question?.id || 'guidance'
  const answer = drafts[target] || ''
  const reply = (text: string) => write((old) => ({ ...old, [target]: text }))
  const scope = { profile, sid, id }
  const active = activeCall(call.state)
  const { busy, run } = request
  const [ending, stop] = useState(false)
  const [endError, endFailed] = useState('')
  const [options, showOptions] = useState<MenuPoint>()
  async function hangUp() {
    stop(true)
    request.fail('')
    endFailed('')
    try {
      const ended = await window.hq.call('phone', { ...scope, action: 'hangup' })
      if (ended.notice) toast(ended.notice)
    } catch (err) {
      endFailed(errorText(err))
    } finally {
      stop(false)
      refresh()
    }
  }
  const resultBox = useRef<HTMLDivElement>(null)
  useEffect(() => { if (preview) resultBox.current?.focus() }, [preview])
  const message = phoneResult(preview ?? call, transcript)
  const inDraft = useHQ((s) => !!preview && !!call.reported && s.threads[s.key]?.draft.includes(message))
  const guide = async () => {
    if (!answer.trim() || busy || ending) return
    if (await run({ ...scope, action: 'intervene', text: answer, question: question?.id })) reply('')
  }
  const add = async () => {
    const { threads, key, host } = get()
    const thread = threads[key]
    if (
      !preview ||
      disabled ||
      thread?.profile !== profile ||
      thread.sid !== sid ||
      thread.readonly ||
      thread.archived ||
      thread.cachedAt ||
      host?.readOnly ||
      get().status !== 'online'
    )
      return toast('Open the original chat to add the result.')
    if (call.reported && thread.draft.includes(message)) return
    if (message !== phoneResult(call, transcript)) {
      share(call)
      request.fail('The call details changed. Review the updated result before adding it.')
      return
    }
    setDraft([thread.draft, message].filter(Boolean).join('\n\n'), key)
    modal()
    toast('Call result added to your draft.')
    await run({ ...scope, action: 'reported' })
  }
  return (
    <>
      <div className="phone-status" data-active={active}>
        <div>
          <strong title={call.name || call.to}>{call.name || call.to}</strong>
          {call.name && <div>{call.to}</div>}
          <div role="status">
            {phoneLabels[call.state]}{!active && ' · ' + callTime(call)}
          </div>
        </div>
        {active && <CallTimer call={call} />}
        {!active && !disabled && !removing &&
          <button className="secondary" onClick={() => {
            if (preview) resultBox.current?.focus()
            else share(call)
          }}>{uiText("Share…")}</button>}
        {active && call.state !== 'uncertain' && (
          <EndCall call={call} disabled={ending || (call.state === 'ending' && !call.detail && !call.unconfirmed)}
            end={() => void hangUp()} />
        )}
        <Button plain icon={MoreHorizontal} label={uiText("Call Options")} aria-haspopup="menu" aria-expanded={!!options}
          onClick={(e) => showOptions(options ? undefined : anchor(e, false, true))} />
        {options && <Menu at={options} close={() => showOptions(undefined)} items={menuGroups(
          [{ label: uiText("Copy Number"), icon: Copy, action: () => void copy(call.to) }],
          active ? [] : [
            { label: uiText("Copy Call"), icon: FileText, action: () => void copy(phoneShare(call)) },
            { label: uiText("Share Call…"), icon: ShareIcon, action: () => void shareText(phoneShare(call)).catch(toast) },
          ])} />}
      </div>
      <p>{call.purpose}</p>
      <p className="hint">
        {call.assistant} · From {call.from} · Recording {call.recording ? 'on' : 'off'}
      </p>
      {active && endError ? (
        <p role="alert">{endError}</p>
      ) : (
        call.detail && <p role="status">{call.detail}</p>
      )}
      {active && <p className="hint">{uiText("You can close this view and return to the call from chat.")}</p>}
      {call.state === 'uncertain' && (
        <>
          <button className="secondary" onClick={() => void run({ profile, action: 'portal' })}>
            Open samplehost portal
          </button>
          <Row right={<Toggle label={uiText("Call no longer active")} on={acknowledge} change={confirm} />}>
            I checked samplehost and this call is no longer active.
          </Row>
          <button
            className="secondary"
            disabled={busy || !acknowledge || disabled}
            onClick={() => void run({ ...scope, action: 'acknowledge' })}
          >
            Clear pending call
          </button>
        </>
      )}
      {call.state === 'talking' && !disabled && !call.unconfirmed && (
        <form
          className="phone-guidance"
          onSubmit={(e) => {
            e.preventDefault()
            void guide()
          }}
        >
          <label role={question ? "alert" : undefined} className="field-label" htmlFor="phone-guidance">
            {question?.question || 'Send guidance to the assistant'}
          </label>
          {!!question?.choices.length && (
            <div className="phone-choices">
              {question.choices.map((choice, i) => (
                <button
                  type="button"
                  key={i}
                  disabled={busy || ending}
                  className="secondary"
                  onClick={() => reply(choice)}
                >
                  {choice}
                </button>
              ))}
            </div>
          )}
          <input
            id="phone-guidance"
            autoComplete="off"
            className="field"
            maxLength={600}
            disabled={busy || ending}
            value={answer}
            onChange={(e) => reply(e.target.value)}
          />
          <div className="phone-actions">
            <button className="primary" disabled={busy || ending || !answer.trim()}>
              {question ? 'Send answer' : uiText("Send guidance")}
            </button>
          </div>
        </form>
      )}
      {call.result && <Row right={uiText(deliveryLabels[call.result])}>{uiText("Sent to Chat")}</Row>}
      {call.summary && (
        <Section title={uiText("Call summary")}>
          <Row>{call.summary}</Row>
        </Section>
      )}
      {call.transcript.length > 0 && (
        <Section title={uiText("Transcript")}>
          <CallTranscript call={call} active={active} />
        </Section>
      )}
      {call.state !== 'uncertain' && (
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            if (await run({ ...scope, action: 'check' })) refresh()
          }}
        >
          Refresh call
        </button>
      )}
      {!active && !disabled && !removing && (
        <Section title={uiText("Share with this chat")}>
          {!!call.transcript.length && (
            <Row right={<Toggle label={uiText("Include call transcript")} on={transcript} change={include} />}>
              {uiText("Include call transcript")}
            </Row>
          )}
          <Row
            detail={uiText("You can edit the result before sending.")}
            action={() => share(preview ? undefined : call)}
          >
            {preview ? 'Hide result' : call.reported ? 'Review result again' : 'Review result'}
          </Row>
          {preview && (
            <>
              <div className="phone-result" ref={resultBox} tabIndex={-1}>{message}</div>
              <div className="phone-actions">
                <button className="primary" disabled={busy || inDraft} onClick={add}>
                  {inDraft ? 'Already in draft' : uiText("Add to draft")}
                </button>
              </div>
            </>
          )}
        </Section>
      )}
      {!active &&
        !disabled &&
        !preview &&
        (removing ? (
          <Section title={uiText("Remove this call from history?")}>
            <Row>
              Only the details and transcript for {call.to} {computerWords('on this Mac will be removed. samplehost keeps its own records.')}
            </Row>
            <div className="phone-actions">
              <button className="secondary" autoFocus disabled={busy} onClick={() => remove(false)}>
                {uiText("Cancel")}
              </button>
              <button
                className="secondary danger"
                disabled={busy}
                onClick={async () => {
                  if (await run({ ...scope, action: 'remove' })) refresh()
                }}
              >
                Remove call
              </button>
            </div>
          </Section>
        ) : (
          <Row action={() => remove(true)}>{uiText("Remove from history")}</Row>
        ))}
    </>
  )
}
function PhoneSheet({
  scope,
  proposal,
  initial,
  disabled,
}: {
  scope: PhoneScope
  proposal?: string
  initial?: string
  disabled: boolean
}) {
  const { profile, sid } = scope
  const botName = useHQ(s => s.bots.find(b => b.id === profile)?.name)
  const request = usePhone()
  const { run, busy } = request
  const { data, notice, error, refresh } = usePhoneHistory(scope, true, busy)
  const [selected, select] = useState(initial)
  const [review, show] = useState<PhoneReview>()
  const [plan, write] = useState<Omit<PhonePlan, 'recording'>>({ name: '', to: '', purpose: '', voicemail: false })
  const setup = data?.setup
  const [filled, fill] = useState(false)
  // Filled in before the form shows, so a quick press cannot replace the proposal with an empty plan.
  if (proposal && setup && !filled) {
    fill(true)
    const parsed = phoneProposal(proposal, setup.from)
    if (parsed) write(parsed)
    else request.fail('Check the country code and enter the full phone number.')
  }
  // The dial response can take seconds. Look up only the local pending
  // intent so the owner can request hangup before samplehost returns an ID.
  useEffect(() => {
    if (!busy || !review) return
    const timer = setInterval(() => window.dispatchEvent(new Event('hq-phone-change')), 750)
    return () => clearInterval(timer)
  }, [busy, review])
  const calls = data?.calls || []
  const live = calls.find((c) => activeCall(c.state))
  const call = live ?? calls.find((c) => c.id === selected)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (live) select(live.id)
  }, [live?.id])
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [selected, review, call?.id])
  const cancel = () => {
    show(undefined)
  }
  const dial = async () => {
    if (!review) return
    const same = get().threads[get().key]
    if (
      same?.profile !== profile ||
      same.sid !== sid ||
      same.readonly ||
      same.archived ||
      get().host?.readOnly
    )
      return cancel()
    const result = await run({ ...scope, action: 'dial', token: review.token })
    show(undefined)
    if (result?.call) {
      select(result.call.id)
      write({ name: '', to: '', purpose: '', voicemail: false })
    }
  }
  return (
    <Dialog
      header
      label={review ? 'Confirm phone call' : call ? uiText("Phone call") : uiText("Phone calls")}
      className="phone-dialog"
      onClose={() => {
        if (!busy) {
          cancel()
          modal()
        }
      }}
    >
      <div className="dialog-body" ref={body}>
        {!data && !error && <Spinner />}
        <PhoneFeedback {...request} error={request.error || error} notice={request.notice || notice} />
        {review && !live ? (
          <ReviewPhone
            profile={profile}
            review={review}
            busy={busy || disabled}
            confirm={dial}
            cancel={cancel}
          />
        ) : call ? (
          <>
            {!activeCall(call.state) && (
              <div className="phone-actions">
                <button className="secondary" onClick={() => select(undefined)}>{uiText("All calls")}</button>
                {!disabled && setup && [false, true].map(voicemail =>
                  <button className="secondary" key={String(voicemail)} onClick={() => {
                    write({ to: call.to, name: call.name, purpose: call.purpose, voicemail,
                      ...(call.result === 'off' && { sendResult: false }) })
                    select(undefined)
                  }}>{voicemail ? 'Leave a message' : 'Call again'}</button>)}
              </div>
            )}
            <CallDetails key={call.id} call={call} disabled={disabled} request={request} refresh={refresh} />
          </>
        ) : (
          data && (
            <>
              {data.current ? (
                <Row action={() => void returnToCall(data.current!, data.current!.id)}>
                  {uiText("Return to active call")}
                </Row>
              ) : data.active ? (
                <Row>
                  {uiText("A call belongs to a Bot that is unavailable. Check samplehost and reopen the original Bot.")}
                </Row>
              ) : !disabled && setup ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (busy || disabled) return
                    const result = await run({
                      ...scope,
                      action: 'review',
                      plan: { ...plan, botName: plan.shareNames ? botName : undefined, recording: setup.recording },
                    })
                    if (result?.review) show(result.review)
                  }}
                >
                  <fieldset className="phone-fields" disabled={busy}>
                    <label className="field-label" htmlFor="phone-to">
                      Phone number
                    </label>
                    <input
                      id="phone-to"
                      autoFocus
                      className="field"
                      type="tel"
                      required
                      placeholder="+1 212 555 0142"
                      maxLength={64}
                      value={plan.to}
                      onChange={(e) => write({ ...plan, to: e.target.value })}
                    />
                    <label className="field-label" htmlFor="phone-name">
                      Recipient name (optional)
                    </label>
                    <input
                      id="phone-name"
                      className="field"
                      maxLength={120}
                      value={plan.name}
                      onChange={(e) => write({ ...plan, name: e.target.value })}
                    />
                    <Row right={<Toggle label={uiText("Share names with samplehost")} on={!!plan.shareNames}
                      change={shareNames => write({...plan, shareNames})}/>}>
                      Share recipient and Bot names with samplehost
                    </Row>
                    <Row right={<Toggle label={uiText("Share chat context with samplehost")} on={!!plan.shareContext}
                      change={shareContext => {
                        const thread = get().threads[get().key]
                        if (thread?.profile !== profile || thread.sid !== sid) return
                        const chatContext = shareContext ? voiceHistory(thread.rows)
                          .map(line => (line.role === 'user' ? 'You' : 'Bot') + ': ' + line.text)
                          .join('\n').slice(-maxPhoneContext) : undefined
                        write({...plan, shareContext, chatContext})
                      }}/>}>
                      {uiText("Share chat context with samplehost")}
                    </Row>
                    {plan.shareContext && <>
                      <label className="field-label" htmlFor="phone-context">{uiText("Edit the excerpt before sharing")}</label>
                      <textarea id="phone-context" rows={5} maxLength={maxPhoneContext}
                        value={plan.chatContext ?? ''} onChange={e => write({...plan, chatContext:e.target.value})}/>
                    </>}
                    <label className="field-label" htmlFor="phone-purpose">
                      Call purpose
                    </label>
                    <textarea
                      id="phone-purpose"
                      className="field"
                      required
                      maxLength={maxPhonePurpose}
                      placeholder={uiText("What should the assistant ask?")}
                      value={plan.purpose}
                      onChange={(e) => write({ ...plan, purpose: e.target.value })}
                    />
                    <label className="field-label" htmlFor="phone-greeting">
                      Opening message (optional)
                    </label>
                    <textarea
                      id="phone-greeting"
                      className="field"
                      rows={2}
                      maxLength={maxPhoneGreeting}
                      placeholder={uiText("Is it a good time to talk?")}
                      value={plan.greeting || ''}
                      onChange={(e) => write({ ...plan, greeting: e.target.value })}
                    />
                    <p className="hint">
                      {setup.recording
                        ? 'The assistant identifies itself as AI and announces the recording first.'
                        : 'The assistant identifies itself as AI first.'}
                    </p>
                    <Row
                      right={
                        <Toggle
                          label={uiText("Call me directly")}
                          on={!!plan.callingOwner}
                          change={(callingOwner) => write({ ...plan, callingOwner })}
                        />
                      }
                    >
                      {uiText("Call me directly")}
                    </Row>
                    <Row
                      right={
                        <Toggle
                          label={uiText("Leave a voicemail")}
                          on={plan.voicemail}
                          change={(voicemail) => write({ ...plan, voicemail })}
                        />
                      }
                    >
                      {uiText("Leave a voicemail")}
                    </Row>
                    {data.sendResults !== false && (
                      <Row
                        detail={plan.sendResult === false
                          ? uiText("HQ won’t send this call’s results to chat. You can find them in Call History.")
                          : uiText("Your bot will receive the outcome, answers and transcript.")}
                        right={
                          <Toggle
                            label={uiText("Send Results to This Chat")}
                            on={plan.sendResult !== false}
                            change={(on) => write({ ...plan, sendResult: on ? undefined : false })}
                          />
                        }
                      >
                        {uiText("Send Results to This Chat")}
                      </Row>
                    )}
                    <p className="hint">
                      From {setup.from} · {setup.label} · Recording {setup.recording ? 'on' : 'off'}
                    </p>
                    <div className="phone-actions">
                      <button
                        className="primary"
                        type="submit"
                        disabled={busy || !plan.to || !plan.purpose.trim()}
                      >
                        Review call
                      </button>
                    </div>
                  </fieldset>
                </form>
              ) : null}
              {!disabled && (
                <Row
                  action={() => settings('Voice & microphone', profile, 'Phone calls')}
                  detail={
                    setup
                      ? 'Change the number, assistant or recording.'
                      : 'Connect samplehost and select a number to place calls.'
                  }
                >
                  Phone settings
                </Row>
              )}
              <PhoneHistory calls={calls} choose={(c) => select(c.id)} />
            </>
          )
        )}
      </div>
    </Dialog>
  )
}
export function PhoneDialog({ t }: { t: Thread }) {
  const request = useHQ((s) => s.phoneRequest)
  const allowed = useHQ((s) => s.host?.engine !== 'openclaw' && request?.key === s.key)
  const writable = useHQ((s) => !s.host?.readOnly && s.status === 'online')
  if (!allowed || !request || t.profile !== request.profile || request.sid !== t.sid)
    return (
      <Dialog header label={uiText("Phone calls")}>
        <div className="dialog-body">{uiText("Open the original chat for this call.")}</div>
      </Dialog>
    )
  return (
    <PhoneSheet
      scope={{ profile: request.profile, sid: request.sid }}
      proposal={request.proposal}
      initial={request.call}
      disabled={!writable || !!t.readonly || !!t.archived || !!t.cachedAt}
    />
  )
}

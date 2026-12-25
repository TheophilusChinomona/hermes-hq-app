import { computerWords } from '../computerText'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, CircleCheck, Clock3, Hourglass, Puzzle, RotateCw } from 'lucide-react'
import { callAddOns, hideAddOns, openAddOns, useAddOnOffer, useAddOnReminder, useAddOns } from '../addOns'
import {
  addOnHeadline,
  addOnLine,
  addOnStepTitle,
  addOnTitle,
  addOnWhy,
  botNames,
  versionAtLeast,
  type AddOnEnd,
  type AddOnRequest,
} from '../shared/addOns'
import { addOnName, fallbackLine, showsChanges, versionWords, type AddOnChanges } from '../shared/addOnNotes'
import { fillWords } from '../shared/hermesUpdate'
import { uiText } from '../shared/localization'
import { isOpenClaw } from '../shared/availability'
import { selectBot, settings, toast, useHQ } from '../store'
import { StepList } from './HermesUpdate'
import { Dialog, Row, Section, Spinner, Toggle } from './ui'
import '../updates.css'

const icons: Record<AddOnEnd['kind'], typeof Puzzle> = {
  on: CircleCheck,
  upToDate: CircleCheck,
  notOut: Clock3,
  unreachable: CircleAlert,
  slow: Hourglass,
  yours: RotateCw,
  failed: CircleAlert,
}
const mood: Partial<Record<AddOnEnd['kind'], string>> = {
  on: 'updated',
  upToDate: 'updated',
  notOut: 'failed',
  unreachable: 'failed',
  slow: 'failed',
  failed: 'failed',
}
export function AddOnHost() {
  useAddOnOffer()
  const { shown } = useAddOns()
  return shown ? <AddOnSheet /> : null
}
/** One sheet for setting up or updating HQ's add-ons. Closing it never stops the work. */
function AddOnSheet() {
  const { state } = useAddOns()
  const run = state?.run
  const primary = useRef<HTMLButtonElement>(null)
  const phase = run?.phase ?? 'checking'
  const end = run?.end
  useEffect(() => {
    primary.current?.focus()
  }, [phase, end?.kind])
  const act = (q: AddOnRequest) => void callAddOns(q).catch(toast)
  const chat = () => {
    hideAddOns()
    void selectBot('default').catch(toast)
  }
  const Icon = end ? icons[end.kind] : Puzzle
  const line = run && addOnLine(run, uiText)
  const steps =
    run &&
    (phase === 'asking' ||
      phase === 'working' ||
      end?.kind === 'on' ||
      end?.kind === 'slow' ||
      end?.kind === 'yours' ||
      (end?.kind === 'failed' && run.steps.some((step) => step.id === 'install' && step.state === 'done')))
  return (
    <Dialog
      label={uiText('HQ add-ons')}
      header
      className="update-sheet"
      onClose={hideAddOns}
      footer={
        <>
          <button className="secondary" onClick={hideAddOns}>
            {uiText(phase === 'asking' ? 'Not Now' : phase === 'ended' ? 'Done' : 'Hide')}
          </button>
          {phase === 'asking' && run && (
            <button ref={primary} className="primary" onClick={() => act({ action: 'install' })}>
              {uiText(run.setUp ? 'Set Up' : 'Update')}
            </button>
          )}
          {end?.kind === 'yours' && run && (
            <button className="secondary" onClick={() => act({ action: 'askInstead' })}>
              {fillWords(uiText('Ask %@ Instead'), run.bot)}
            </button>
          )}
          {(end?.kind === 'slow' || end?.kind === 'failed') && run && (
            <button className="secondary" onClick={chat}>
              {fillWords(uiText('Open %@’s Chat'), run.bot)}
            </button>
          )}
          {(end?.kind === 'failed' || end?.kind === 'unreachable') && (
            <button ref={primary} className="primary" onClick={() => void openAddOns(true)}>
              {uiText('Try Again')}
            </button>
          )}
        </>
      }
    >
      <div className="dialog-body">
        <div className="update-summary">
          {phase === 'checking' || phase === 'working' ? (
            <Spinner size={28} />
          ) : (
            <Icon size={28} aria-hidden="true" data-end={end && mood[end.kind]} />
          )}
          <h3 role="status">{run ? addOnHeadline(run, uiText) : uiText('Checking Hermes…')}</h3>
          {line && <p>{line}</p>}
        </div>
        {run && showsChanges(run) && (
          <Section title={uiText(run.setUp ? 'What’s Included' : 'What’s Changing')}>
            {run.changes!.map((item) => (
              <Changes key={item.plugin} item={item} setUp={run.setUp} />
            ))}
          </Section>
        )}
        {steps && (
          <StepList
            steps={run.steps.map((step) => ({
              ...step,
              title: addOnStepTitle(run, step.id, uiText),
              detail: step.note && fillWords(uiText(step.note.key), ...step.note.values),
            }))}
          />
        )}
        {phase === 'asking' && run?.canChoose && (
          <Section>
            <RestartRow byHand={run.byHand} bot={run.bot} />
          </Section>
        )}
        {end?.kind === 'on' && run?.addOns !== 'browser' && (
          <Section>
            <Row
              action={() => {
                hideAddOns()
                settings('Notifications')
              }}
              right={<ArrowRight size={15} aria-hidden="true" />}
              detail={uiText('Get alerts from this gateway after you close HQ.')}
            >
              {uiText('Open Notifications')}
            </Row>
          </Section>
        )}
      </div>
    </Dialog>
  )
}

function RestartRow({ byHand, bot, disabled }: { byHand: boolean; bot: string; disabled?: boolean }) {
  return (
    <Row
      detail={
        byHand
          ? uiText('After an add-on update, you restart it on its computer.')
          : fillWords(uiText('After an add-on update, %@ restarts it from its chat.'), bot)
      }
      right={
        <Toggle
          label={uiText('I’ll Restart Hermes Myself')}
          on={byHand}
          disabled={disabled}
          change={(on) => void callAddOns({ action: 'byHand', on }).catch(toast)}
        />
      }
    >
      {uiText('I’ll Restart Hermes Myself')}
    </Row>
  )
}
/** The same choice in Settings, before any update asks. A Hermes that Nous hosts has no computer to restart it on. */
export function RestartChoice() {
  const { state } = useAddOns()
  const bot = useHQ((s) => s.bots.find((row) => row.id === 'default')?.name ?? 'Hermes')
  const usable = useHQ((s) => !!s.host && !s.host.readOnly && !isOpenClaw(s.host))
  return usable && state?.canChoose ? <RestartRow byHand={state.byHand} bot={bot} /> : null
}
/** Settings › Notifications: what this gateway's Hermes still needs, and the sheet that sets it up. */
export function AddOnReminder({ otherwise }: { otherwise?: ReactNode }) {
  const state = useAddOnReminder()?.state
  const title = state && addOnTitle(state, uiText)
  const online = useHQ((s) => s.status === 'online')
  return title && state.need ? (
    <Row detail={addOnWhy(state.need, uiText)} action={online ? () => void openAddOns() : undefined}>
      {title}
    </Row>
  ) : (
    otherwise
  )
}
/** Whether this gateway has the push add-on that other settings need, and the button that sets it up. */
export function PushAddOn() {
  const { state } = useAddOns()
  const locked = useHQ((s) => !!s.host?.readOnly)
  const online = useHQ((s) => s.status === 'online')
  const [failed, fail] = useState(false)
  const phase = state?.run?.phase
  useEffect(() => {
    if (!online || (phase && phase !== 'ended')) return
    let live = true
    callAddOns({ action: 'installed' }).then(
      () => {
        if (live) fail(false)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [online, phase])
  const push = online && !failed ? state?.push : undefined
  const words =
    !online || failed || push?.state === 'unknown'
      ? 'Can’t Check Now'
      : !push
        ? 'Checking…'
        : push.state === 'missing'
          ? 'Not Installed'
          : versionAtLeast(push.version, '0.9.21')
            ? 'Ready'
            : versionAtLeast(push.version, '0.9.19')
              ? 'Contacts Only'
              : 'Update Needed'
  const why =
    push &&
    (
      {
        'Not Installed':
          computerWords('Device Access needs the HQ add-on on your gateway, and it isn’t installed there. Until it is, Bots can’t ask this Mac for anything.'),
        'Update Needed':
          computerWords('The HQ add-on on your gateway is out of date. Until it’s updated, Bots can’t ask this Mac for anything.'),
        'Contacts Only':
          'The HQ add-on on your gateway takes only Contacts. Update it to share anything else.',
      } as Record<string, string>
    )[words]
  const action =
    !locked && push && (push.state === 'missing' ? 'Install' : push.state === 'outdated' ? 'Update' : '')
  return (
    <Section title={uiText('On Your Gateway')}>
      <Row
        className="gateway-description"
        detail={[uiText(words), push?.version, why && uiText(why)].filter(Boolean).join(' · ')}
        right={
          action && (
            <button
              className="secondary"
              disabled={!!phase && phase !== 'ended'}
              onClick={() => void openAddOns()}
            >
              {uiText(action)}
            </button>
          )
        }
      >
        Hermes HQ Push
      </Row>
    </Section>
  )
}
/** One add-on: its versions, then a line for each newer one. */
function Changes({ item, setUp }: { item: AddOnChanges; setUp: boolean }) {
  const [all, showAll] = useState(false)
  const span = versionWords(item, setUp)
  const earlier = item.lines.length - 3
  return (
    <>
      <Row
        detail={item.bots.length > 0 && fillWords(uiText('For %@'), botNames(item.bots, uiText))}
        right={<small className="update-span">{fillWords(uiText(span.key), ...span.values)}</small>}
      >
        {uiText(addOnName[item.plugin])}
      </Row>
      {item.lines.length > 0 ? (
        <ul className="update-changes" aria-busy={item.loading || undefined}>
          {(all ? item.lines : item.lines.slice(0, 3)).map((row) => (
            <li key={row.version}>
              <small>{row.version}</small> <span>{row.line}</span>
            </li>
          ))}
          {earlier > 0 && (
            <li>
              <button className="link" aria-expanded={all} onClick={() => showAll(!all)}>
                {all
                  ? uiText('Show Fewer')
                  : earlier === 1
                    ? uiText('Show 1 Earlier Update')
                    : fillWords(uiText('Show %@ Earlier Updates'), String(earlier))}
              </button>
            </li>
          )}
        </ul>
      ) : item.loading ? (
        <p className="hint" role="status">
          <Spinner size={14} /> {uiText('Checking what’s new…')}
        </p>
      ) : (
        <p>{fillWords(uiText(fallbackLine(item, setUp)), item.to)}</p>
      )}
    </>
  )
}

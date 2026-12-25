import { uiText } from '../shared/localization'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { errorText } from '../shared/identity'
import {
  changes,
  defaultTiming,
  deliveryOptions,
  expression,
  frequencies,
  readTiming,
  toggleWeekday,
  weekdayList,
  type JobFields,
  type BlueprintReview,
  type JobBlueprint,
  type JobModel,
  type JobResponse,
  type Timing,
} from '../shared/jobs'
import type { JobExtrasReply } from '../shared/jobExtras'
import { isRemote } from '../shared/availability'
import type { Bot } from '../shared/types'
import { toast, useHQ } from '../store'
import { alias, modelCatalog } from '../shared/providerMenus'
import {
  cleanSchedule,
  hostClock,
  nextCronRun,
  scheduleWords,
  skipNote,
  suggestedName,
  whenWords,
} from '../shared/jobSchedule'
import { deliveryPlaces } from '../shared/jobDelivery'
import { JobPlaces } from './JobPlaces'
import { useJobsBadge } from '../jobsBadge'
import { Feedback, Select, Spinner, Toggle, useResource } from './ui'
import { useAction } from './agent/Workspace'
import { JobDelay } from './JobDelay'

const empty: JobFields = { name: '', prompt: '', schedule: '', deliver: 'bot-chat', model: '', provider: '' }
const created: JobResponse = {}
type Props = {
  bot: Bot
  /** The Bots a new job can belong to. */
  bots?: Bot[]
  choose?: (bot: Bot) => void
  id?: string
  blueprint?: JobBlueprint
  preset?: JobFields
  beforeSave?: () => Promise<void>
  onSave: (id?: string, model?: JobModel, created?: JobFields) => void
  cancel: () => void
  protect?: (kind?: 'job') => void
  routine?: boolean
}

export function JobEditor(props: Props) {
  const { bot, id, preset } = props
  const existing = useResource<JobResponse>(
    () =>
      id ? window.hq.call('jobDetails', { profile: bot.id, id, action: 'get' }) : Promise.resolve(created),
    [id, id && bot.id],
  )
  // A new job keeps what was typed when it moves to another Bot.
  if (!id) return <Form {...props} initial={preset ?? empty} details={created} />
  if (!existing.value?.job)
    return (
      <>
        <Feedback {...existing} />
        <button className="secondary" onClick={props.cancel}>
          {uiText('Cancel')}
        </button>
      </>
    )
  return <Form {...props} initial={existing.value.job} details={existing.value} />
}

// The week as this Mac's region starts it.
function weekOrder(language: string) {
  const locale = new Intl.Locale(language || navigator.language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number }
    weekInfo?: { firstDay: number }
  }
  const first = ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7
  const name = (day: number, weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(language || undefined, { weekday, timeZone: 'UTC' }).format(
      Date.UTC(2023, 0, 1 + day),
    )
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7).map((day) => ({
    day,
    short: name(day, 'short'),
    long: name(day, 'long'),
  }))
}

function Clock({ timing, change }: { timing: Timing; change: (timing: Timing) => void }) {
  const { frequency } = timing
  const language = useHQ((s) => s.prefs.language)
  const week = useMemo(() => weekOrder(language), [language])
  return (
    <div className="job-clock">
      <label className="job-cell">
        {uiText('Frequency')}
        <select
          className="field"
          value={frequency}
          onChange={(e) => change({ ...timing, frequency: e.target.value, day: '1' })}
        >
          {frequencies.map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {frequency === 'weekly' && (
        <div className="job-cell job-days" role="group" aria-label={uiText('Days')}>
          {uiText('Days')}
          <span className="segment-strip">
            {week.map(({ day, short, long }) => (
              <button
                type="button"
                key={day}
                aria-label={long}
                title={long}
                aria-pressed={weekdayList(timing.day).includes(day)}
                onClick={() => change({ ...timing, day: toggleWeekday(timing.day, day) })}
              >
                {short}
              </button>
            ))}
          </span>
        </div>
      )}
      {frequency === 'monthly' && (
        <label className="job-cell">
          {uiText('Day of month')}
          <input
            className="field"
            type="number"
            min={1}
            max={31}
            value={timing.day}
            onChange={(e) => change({ ...timing, day: e.target.value })}
          />
        </label>
      )}
      {frequency === 'once' && (
        <label className="job-cell">
          {uiText('Date')}
          <input
            type="date"
            className="field"
            value={timing.date}
            onChange={(e) => change({ ...timing, date: e.target.value })}
          />
        </label>
      )}
      {frequency === 'interval' && (
        <label className="job-cell">
          {uiText('Minutes')}
          <input
            type="number"
            min={1}
            max={525600}
            className="field"
            value={timing.minutes}
            onChange={(e) => change({ ...timing, minutes: e.target.value })}
          />
        </label>
      )}
      {frequency === 'hourly' ? (
        <label className="job-cell">
          {uiText('Minute of the hour')}
          <select
            className="field"
            value={timing.time.slice(-2)}
            onChange={(e) => change({ ...timing, time: '08:' + e.target.value })}
          >
            {Array.from({ length: 60 }, (_, i) => (
              <option key={i}>{String(i).padStart(2, '0')}</option>
            ))}
          </select>
        </label>
      ) : (
        frequency !== 'custom' &&
        frequency !== 'interval' && (
          <label className="job-cell">
            {uiText('Time')}
            <input
              className="field"
              type="time"
              value={timing.time}
              onChange={(e) => change({ ...timing, time: e.target.value })}
            />
          </label>
        )
      )}
    </div>
  )
}

function blueprintDefaults(blueprint?: JobBlueprint): Record<string, string> {
  return Object.fromEntries((blueprint?.fields ?? []).map((field) => [field.name, field.default ?? '']))
}

function Form({
  bot,
  bots = [],
  choose: move,
  id,
  preset,
  blueprint,
  initial,
  details,
  protect,
  cancel,
  routine,
  onSave,
  beforeSave,
}: Props & { initial: JobFields; details: JobResponse }) {
  const remote = useHQ((s) => isRemote(s.host))
  const { revision, scriptOnly, hasScript, canFallback, fallbacks = [] } = details
  const [review, setReview] = useState<BlueprintReview>()
  const [fallback, setFallback] = useState<JobModel | null>()
  const profile = bot.id
  const [draft, setDraft] = useState(initial)
  const [timing, clock] = useState(() => (initial.schedule ? readTiming(initial.schedule) : defaultTiming))
  // Keep the selected schema and revision together while the profile catalog loads.
  const [template, choose] = useState<JobBlueprint | undefined>(blueprint)
  const key = template?.key ?? ''
  const [slots, fill] = useState(() => blueprintDefaults(blueprint))
  const [skills, useSkills] = useState<string[]>(details.skills ?? [])
  const [immediate, runAfter] = useState(false)
  // Hermes saves one paused job per id, so a retry after a lost reply cannot make a second one.
  const [draftID] = useState(() => crypto.randomUUID())
  const support = useResource<JobExtrasReply>(
    () => window.hq.call('jobExtras', { profile, action: 'support', draft: draftID, id }).catch(() => ({})),
    [profile, id, draftID],
  )
  const canPause = !!support.value?.paused && !id && !review
  const delay = support.value?.delay ?? 0
  const action = useAction()
  const starters = useResource<JobResponse>(
    () =>
      id || preset ? Promise.resolve({}) : window.hq.call('jobDetails', { profile, action: 'builtins' }),
    [remote, profile, id, preset],
  )
  const catalog = useResource(
    async () => ({ ...(await window.hq.call('jobDetails', { profile, action: 'catalog' })), profile }),
    [profile],
  )
  const models = useResource(
    () => window.hq.rpc(profile, 'model.options', { include_unconfigured: false, picker_usage: false }),
    [profile],
  )
  const available = catalog.value?.blueprints?.length
    ? catalog.value.blueprints
    : (starters.value?.blueprints ?? [])
  const blueprints =
    template && !available.some((row) => row.key === key) ? [template, ...available] : available
  const destinations = new Map(deliveryOptions)
  // Another Bot may have its own copy of the chosen blueprint, or none.
  const owner = useRef(profile)
  useEffect(() => {
    // The last Bot's list is still here for a moment after a change.
    if (owner.current === profile || catalog.value?.profile !== profile) return
    owner.current = profile
    if (!template) return
    const same = catalog.value.blueprints?.find((entry) => entry.key === template.key)
    choose(same)
    fill((old) =>
      same
        ? {
            ...blueprintDefaults(same),
            ...Object.fromEntries(same.fields.filter((f) => f.name in old).map((f) => [f.name, old[f.name]])),
          }
        : {},
    )
    if (!same) toast(uiText('%@ doesn’t have this blueprint.').replace('%@', () => bot.name))
  }, [profile, catalog.value])
  const roster = useHQ((s) => s.bots)
  for (const [k, v] of catalog.value?.targets ?? []) {
    const owner = k.startsWith('bot-chat:') && roster.find((b) => b.id === k.slice(9))
    destinations.set(k, owner ? uiText('Bot Chat (%@)').replace('%@', () => owner.name) : v)
  }
  const menus = useHQ((s) => s.prefs.providerPrefs)
  const options = [{ model: '', provider: '' }]
  for (const p of modelCatalog(menus, models.value?.providers ?? [], draft.provider, draft.model))
    for (const model of new Set([...(p.featured_models ?? []), ...(p.models ?? [])]))
      options.push({ model, provider: p.slug })
  let selected = options.findIndex((o) => o.provider === draft.provider && o.model === draft.model)
  if (selected < 0) selected = options.push({ model: draft.model, provider: draft.provider }) - 1
  // The gateway writes its own clock on every job's next run.
  const clocks = useResource(
    () => window.hq.rpc(profile, 'cron.manage', { action: 'list', include_disabled: true }),
    [profile],
  )
  const { language, timezone } = useHQ((s) => s.prefs)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const known = useJobsBadge((s) => s.rows)
  const others = useMemo(() => [...known.values()].flatMap(({ jobs }) => jobs), [known])
  const next = useMemo(() => {
    const at = nextCronRun(
      draft.schedule,
      hostClock(
        // This Bot's jobs first, then any other's.
        [...(clocks.value?.jobs ?? []), ...others].map((job) => job.next_run_at),
        details.timezone,
        now,
      ),
      now,
    )
    return at ? whenWords(at, { language, timezone, now }) : ''
  }, [draft.schedule, clocks.value, others, details.timezone, now, language, timezone])
  const said = scheduleWords(draft.schedule, language)
  const skipped = skipNote(draft.schedule)
  const offered = scriptOnly ? '' : suggestedName(draft.prompt)
  // Left blank, the name comes from the instructions.
  const complete: JobFields = {
    ...draft,
    name: draft.name.trim() || offered,
    schedule: cleanSchedule(draft.schedule),
    deliver: draft.deliver.trim() && deliveryPlaces(draft.deliver).join(','),
  }
  const patch = (v: Partial<JobFields>) => setDraft((old) => ({ ...old, ...v }))
  // Untouched fields are compared as they were saved.
  const changed = Object.fromEntries(
    Object.entries(changes(initial, complete)).filter(
      ([key]) => draft[key as keyof JobFields] !== initial[key as keyof JobFields],
    ),
  ) as Partial<JobFields>
  const edited = Object.keys(changed).length > 0 || fallback !== undefined
  const dirty =
    !!preset ||
    Object.keys(changes(initial, draft)).length > 0 ||
    edited ||
    !!key ||
    !!review ||
    immediate ||
    action.busy
  useLayoutEffect(() => {
    if (dirty && protect) {
      protect('job')
      return () => protect()
    }
  }, [dirty, protect])
  const ready =
    complete.schedule &&
    complete.name &&
    (scriptOnly || draft.prompt.trim() || (!!id && !initial.prompt && (hasScript || skills.length))) &&
    complete.deliver &&
    (!fallback || fallback.model !== draft.model || fallback.provider !== draft.provider) &&
    (!id || (revision && edited))
  function save(paused = false) {
    if (!ready) return
    void action.run(async () => {
      await beforeSave?.()
      let saved = id
      if (id && revision) {
        await window.hq.call('jobDetails', {
          profile,
          id,
          action: 'update',
          fields: changed,
          fallback,
          expected: revision,
        })
      } else if (paused) {
        saved = (
          await window.hq.call('jobExtras', {
            profile,
            action: 'createPaused',
            draft: draftID,
            fields: complete,
            skills,
          })
        ).id
      } else if (
        draft.model ||
        skills.length ||
        preset ||
        immediate ||
        review ||
        remote ||
        complete.deliver !== empty.deliver
      ) {
        const created = await window.hq.call('jobDetails', {
          profile,
          action: 'create',
          fields: complete,
          skills,
          review,
        })
        saved = created.id
      } else {
        const added = await window.hq.rpc(profile, 'cron.manage', {
          action: 'add',
          name: complete.name,
          schedule: complete.schedule,
          prompt: draft.prompt.trim(),
          deliver: complete.deliver,
        })
        if (added.success === false || added.error)
          throw new Error(added.error || 'Hermes could not save this job.')
        saved = added.job_id ?? added.job?.job_id
        if (added.warning) toast(added.warning)
      }
      if (paused) toast(uiText('Job saved paused. Resume it in Jobs to start its schedule.'))
      if (immediate && !paused && saved) {
        try {
          const result = await window.hq.call('jobDetails', { profile, id: saved, action: 'run' })
          toast(
            remote || result.dispatch === 'claimed'
              ? 'Job created. Hermes accepted the first run.'
              : 'Job created and queued for the next scheduler check.',
          )
        } catch (e) {
          toast('Job created. Check the first run in Jobs. ' + errorText(e))
        }
      }
      onSave(
        saved,
        { model: draft.model, provider: draft.provider },
        !id && (paused || !immediate) ? complete : undefined,
      )
    })
  }
  const token = routine ? 'routine' : 'job'
  const title = id ? 'Edit ' + token : 'New ' + token
  return (
    <div className="job-editor">
      {!routine && <h2>{title}</h2>}
      <fieldset disabled={action.busy}>
        {!id && move && bots.length > 1 && (
          <div className="job-template">
            <span>{uiText('Bot')}</span>
            <Select
              label={uiText('Bot')}
              value={bot.id}
              options={bots.map((b): [string, string] => [b.id, b.name])}
              change={(next) => {
                const owner = bots.find((b) => b.id === next)
                if (!owner || owner.id === bot.id) return
                // What was typed stays. A blueprint is looked up again among the other Bot's.
                setReview(undefined)
                action.reset()
                move(owner)
              }}
            />
          </div>
        )}
        {!id && !preset && catalog.loading && !blueprints.length && (
          <p className="hint" role="status">
            Loading blueprints for {bot.name}…
          </p>
        )}
        {catalog.value?.warning && (
          <p className="hint" role="status">
            {catalog.value.warning}
          </p>
        )}
        {!id && !preset && blueprints.length > 0 && (
          <div className="job-template">
            <span>{uiText('Blueprint')}</span>
            <Select
              label={uiText('Blueprint')}
              options={[
                ['', uiText('Start from scratch')],
                ...blueprints.map((t): [string, string] => [t.key, t.title]),
              ]}
              value={key}
              change={(k) => {
                setReview(undefined)
                const entry = blueprints.find((b) => b.key === k)
                choose(entry)
                fill(blueprintDefaults(entry))
                action.reset()
              }}
            />
          </div>
        )}
        {template && review ? (
          <div className="job-slots">
            <strong>
              {template.title} · {bot.name}
            </strong>
            <p className="hint">{template.description}</p>
            {template.fields.map((f) => (
              <p key={f.name}>
                {f.label} · {review.values[f.name] || uiText('Default')}
              </p>
            ))}
            <p className="hint">
              {uiText(
                'Hermes fills in the instructions and schedule on creation. Check your choices before saving.',
              )}
            </p>
          </div>
        ) : template ? (
          <div className="job-slots">
            <p className="hint">{template.description}</p>
            {template.fields.map((f) => {
              const value = slots[f.name] ?? ''
              const update = (v: string) => fill({ ...slots, [f.name]: v })
              return (
                <label key={f.name} className="job-cell">
                  {f.label}
                  {f.optional ? ' ' + uiText('(optional)') : ''}
                  {f.options.length ? (
                    <select className="field" value={value} onChange={(e) => update(e.target.value)}>
                      {!f.options.includes('') && <option value="">{uiText('Choose…')}</option>}
                      {[...new Set(f.options)].map((o) => (
                        <option key={o} value={o}>
                          {destinations.get(o) || o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="field"
                      type={f.type === 'time' ? 'time' : 'text'}
                      value={value}
                      maxLength={4000}
                      onChange={(e) => update(e.target.value)}
                    />
                  )}
                </label>
              )
            })}
          </div>
        ) : (
          <>
            <label htmlFor="routine-name" className="field-label">
              {uiText('Name')}
            </label>
            <input
              autoFocus
              className="field"
              id="routine-name"
              maxLength={150}
              placeholder={offered || uiText('Morning briefing')}
              aria-describedby={!draft.name.trim() && offered ? 'routine-name-hint' : undefined}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
            {!draft.name.trim() && offered && (
              <p className="hint" id="routine-name-hint">
                {uiText('Leave the name blank and it’s named after the prompt.')}
              </p>
            )}
            <Clock
              timing={timing}
              change={(next) => {
                clock(next)
                if (next.frequency !== 'custom') patch({ schedule: expression(next) })
              }}
            />
            {timing.frequency === 'custom' && (
              <>
                <label className="field-label" htmlFor="routine-when">
                  {uiText('Schedule')}
                </label>
                <input
                  className="field"
                  id="routine-when"
                  maxLength={256}
                  placeholder={uiText('Every weekday at 8am')}
                  value={draft.schedule}
                  onChange={(e) => patch({ schedule: e.target.value })}
                />
              </>
            )}
            {(said || next || skipped) && (
              <div className="job-preview" role="status">
                {said && <span>{said}</span>}
                {next && (
                  <small>
                    {(id ? uiText('Next run: %@') : uiText('First run: %@')).replace('%@', () => next)}
                  </small>
                )}
                {skipped && <small>{skipped}</small>}
              </div>
            )}
            <p className="hint">
              {timing.frequency === 'custom'
                ? 'Use plain language or cron, such as “0 8 * * 1-5”. '
                : draft.schedule && draft.schedule + ' · '}
              {details.timezone ? `Time zone · ${details.timezone}` : 'Hermes uses its configured time zone.'}
            </p>
            {(hasScript || scriptOnly) && (
              <p className="hint">
                {scriptOnly
                  ? 'Script-only job. The existing script runs without a model.'
                  : 'This schedule keeps its existing script and monitor settings.'}
              </p>
            )}
            {!scriptOnly && (
              <>
                <label className="field-label" htmlFor="routine-prompt">
                  Instructions for {bot.name}
                </label>
                <textarea
                  className="field"
                  id="routine-prompt"
                  maxLength={64000}
                  rows={5}
                  placeholder={uiText('What should your Bot do?')}
                  value={draft.prompt}
                  onChange={(e) => patch({ prompt: e.target.value })}
                />
              </>
            )}
            {!!skills.length && (
              <p className="hint">
                {uiText('Skills ·')} {skills.join(', ')}
              </p>
            )}
            <JobPlaces
              value={draft.deliver}
              change={(deliver) => patch({ deliver })}
              places={destinations}
              needsHome={catalog.value?.needsHome}
              failed={
                (!catalog.value && catalog.error) || catalog.value?.targetsFailed ? catalog.reload : undefined
              }
            />
            <div className="job-clock">
              {!scriptOnly && (
                <label className="job-cell">
                  {uiText('Model')}
                  <select
                    className="field"
                    value={selected}
                    onChange={(e) => patch(options[Number(e.target.value)])}
                  >
                    {options.map(({ model, provider }, i) => (
                      <option key={i} value={i}>
                        {i
                          ? (alias(menus, provider, model) || model) +
                            ' · ' +
                            (alias(menus, provider) || provider)
                          : uiText('Bot default')}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {!scriptOnly && id && canFallback && (
              <label className="job-cell">
                {uiText('Fallback model')}
                <select
                  className="field"
                  value={
                    fallback === undefined
                      ? 'keep'
                      : fallback === null
                        ? 'clear'
                        : String(
                            options.findIndex(
                              (o) => o.model === fallback.model && o.provider === fallback.provider,
                            ),
                          )
                  }
                  onChange={(e) =>
                    setFallback(
                      e.target.value === 'keep'
                        ? undefined
                        : e.target.value === 'clear'
                          ? null
                          : options[Number(e.target.value)],
                    )
                  }
                >
                  <option value="keep">
                    {fallbacks.length
                      ? 'Keep ' + fallbacks.map((p) => p.model).join(', ')
                      : uiText('Keep the current settings')}
                  </option>
                  {!!fallbacks.length && <option value="clear">{uiText('Remove job fallback')}</option>}
                  {options.map(
                    (o, i) =>
                      i > 0 &&
                      o.model &&
                      o.provider && (
                        <option
                          key={i}
                          value={i}
                          disabled={o.model === draft.model && o.provider === draft.provider}
                        >
                          {o.model} · {o.provider}
                        </option>
                      ),
                  )}
                </select>
              </label>
            )}
            {!scriptOnly && id && !canFallback && draft.model && (
              <small className="hint">
                {uiText('This scheduler does not advertise a separate fallback for this job.')}
              </small>
            )}
            {delay > 0 && timing.frequency !== 'once' && <JobDelay seconds={delay} />}
            {!id && (
              <div className="job-template">
                <span>{uiText('Also run after creation')}</span>
                <Toggle label={uiText('Also run after creation')} on={immediate} change={runAfter} />
              </div>
            )}
            {immediate && (
              <p className="hint">
                Hermes will queue a run as soon as you save. The selected destination will receive the result.
              </p>
            )}
          </>
        )}
      </fieldset>
      {action.feedback}
      <div className="job-buttons">
        <button className="secondary" disabled={action.busy} onClick={cancel}>
          {uiText('Cancel')}
        </button>
        {template && review ? (
          <>
            <button className="secondary" disabled={action.busy} onClick={() => setReview(undefined)}>
              {uiText('Back')}
            </button>
            <button
              className="primary"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  const result = await window.hq.call('jobDetails', {
                    profile,
                    action: 'instantiate',
                    review,
                  })
                  onSave(result.id)
                })
              }
            >
              {uiText('Create')} {token}
            </button>
          </>
        ) : template ? (
          <button
            className="primary"
            disabled={action.busy || template.fields.some((f) => !f.optional && !slots[f.name]?.trim())}
            onClick={() =>
              void action.run(async () => {
                const result = await window.hq.call('jobDetails', {
                  profile,
                  action: 'blueprint',
                  key,
                  revision: template.revision,
                  values: slots,
                })
                if (!result.job && result.review) {
                  setReview(result.review)
                  return
                }
                if (!result.job) throw new Error('This blueprint could not be loaded.')
                const fields = result.job
                if (fields.deliver === 'origin' || !fields.deliver) fields.deliver = 'bot-chat'
                setReview(result.review)
                setDraft(fields)
                clock(readTiming(fields.schedule))
                useSkills(result.skills ?? [])
                choose(undefined)
                fill({})
              })
            }
          >
            {action.busy ? <Spinner /> : <Check size={16} />}
            {uiText('Review blueprint')}
          </button>
        ) : (
          <>
            {canPause && (
              <button className="secondary" disabled={!ready || action.busy} onClick={() => save(true)}>
                {uiText('Save Paused')}
              </button>
            )}
            <button className="primary" disabled={!ready || action.busy} onClick={() => save()}>
              {action.busy ? <Spinner /> : id ? uiText('Save changes') : 'Create ' + token}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

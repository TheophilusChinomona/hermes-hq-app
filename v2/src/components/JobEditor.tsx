import { uiText } from '../shared/localization'
import { useLayoutEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { errorText } from '../shared/identity'
import {
  changes,
  defaultTiming,
  deliveryOptions,
  expression,
  frequencies,
  readTiming,
  weekdays,
  type JobFields,
  type BlueprintReview,
  type JobBlueprint,
  type JobModel,
  type JobResponse,
  type Timing,
} from '../shared/jobs'
import type { JobExtrasReply } from '../shared/jobExtras'
import {isRemote} from '../shared/availability'
import type { Bot } from '../shared/types'
import { toast,useHQ } from '../store'
import {alias,modelCatalog} from '../shared/providerMenus'
import { Feedback, Select, Spinner, Toggle, useResource } from './ui'
import { useAction } from './agent/Workspace'
import { JobDelay } from './JobDelay'

const empty: JobFields = { name: '', prompt: '', schedule: '', deliver: 'bot-chat', model: '', provider: '' }
type Props = {
  bot: Bot
  id?: string
  blueprint?: JobBlueprint
  preset?: JobFields
  beforeSave?:()=>Promise<void>
  onSave: (id?: string, model?:JobModel, created?: JobFields) => void
  cancel: () => void
  protect?: (kind?: 'job') => void
  routine?: boolean
}

export function JobEditor(props: Props) {
  const { bot, id, preset } = props
  const existing = useResource<JobResponse>(
    () =>
      id
        ? window.hq.call('jobDetails', { profile: bot.id, id, action: 'get' })
        : Promise.resolve({ job: preset ?? empty }),
    [id, bot.id],
  )
  if (!existing.value?.job)
    return (
      <>
        <Feedback {...existing} />
        <button className="secondary" onClick={props.cancel}>
          {uiText("Cancel")}
        </button>
      </>
    )
  return <Form {...props} initial={existing.value.job} details={existing.value} />
}

function Clock({ timing, change }: { timing: Timing; change: (timing: Timing) => void }) {
  const { frequency } = timing
  return (
    <div className="job-clock">
      <label className="job-cell">
        {uiText("Frequency")}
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
        <label className="job-cell">
          {uiText("Day")}
          <select
            className="field"
            value={timing.day}
            onChange={(e) => change({ ...timing, day: e.target.value })}
          >
            {weekdays.map((name, i) => (
              <option value={i} key={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {frequency === 'monthly' && (
        <label className="job-cell">
          {uiText("Day of month")}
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
          {uiText("Date")}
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
          {uiText("Minutes")}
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
          {uiText("Minute of the hour")}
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
            {uiText("Time")}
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
}: Props & { initial: JobFields; details:JobResponse }) {
  const remote = useHQ(s=>isRemote(s.host))
  const {revision,scriptOnly,hasScript,canFallback,fallbacks=[]}=details
  const [review,setReview]=useState<BlueprintReview>()
  const [fallback,setFallback]=useState<JobModel|null>()
  const [custom,setCustom]=useState(false)
  const profile = bot.id
  const [draft, setDraft] = useState(initial)
  const [timing, clock] = useState(() => (initial.schedule ? readTiming(initial.schedule) : defaultTiming))
  // Keep the selected schema and revision together while the profile catalog loads.
  const [template, choose] = useState<JobBlueprint | undefined>(blueprint)
  const key = template?.key ?? ''
  const [slots, fill] = useState(() => blueprintDefaults(blueprint))
  const [skills, useSkills] = useState<string[]>(details.skills??[])
  const [immediate, runAfter] = useState(false)
  // Hermes saves one paused job per id, so a retry after a lost reply cannot make a second one.
  const [draftID] = useState(() => crypto.randomUUID())
  const support = useResource<JobExtrasReply>(
    () => window.hq.call('jobExtras', { profile, action: 'support', draft: draftID, id }).catch(() => ({})), [profile, id, draftID])
  const canPause = !!support.value?.paused && !id && !review
  const delay = support.value?.delay ?? 0
  const action = useAction()
  const starters=useResource<JobResponse>(()=>id||preset?Promise.resolve({}):window.hq.call('jobDetails',{profile,action:'builtins'}),[remote,profile,id,preset])
  const catalog = useResource(() => window.hq.call('jobDetails', { profile, action: 'catalog' }), [profile])
  const models = useResource(
    () => window.hq.rpc(profile, 'model.options', { include_unconfigured: false, picker_usage: false }),
    [profile],
  )
  const available = catalog.value?.blueprints?.length ? catalog.value.blueprints : starters.value?.blueprints ?? []
  const blueprints = template && !available.some((row) => row.key === key) ? [template, ...available] : available
  const destinations = new Map(deliveryOptions)
  for (const [k, v] of catalog.value?.targets ?? []) destinations.set(k, v)
  if (!custom && draft.deliver && !destinations.has(draft.deliver)) destinations.set(draft.deliver, draft.deliver)
  const menus=useHQ(s=>s.prefs.providerPrefs)
  const options = [{ model: '', provider: '' }]
  for (const p of modelCatalog(menus,models.value?.providers??[],draft.provider,draft.model))
    for (const model of new Set([...(p.featured_models ?? []), ...(p.models ?? [])]))
      options.push({ model, provider: p.slug })
  let selected = options.findIndex((o) => o.provider === draft.provider && o.model === draft.model)
  if (selected < 0) selected = options.push({ model: draft.model, provider: draft.provider }) - 1
  const patch = (v: Partial<JobFields>) => setDraft((old) => ({ ...old, ...v }))
  const changed = changes(initial, draft)
  const edited = Object.keys(changed).length > 0 || fallback!==undefined
  const dirty = !!preset || edited || !!key || !!review || immediate || action.busy
  useLayoutEffect(() => {
    if (dirty && protect) {
      protect('job')
      return () => protect()
    }
  }, [dirty, protect])
  const ready =
    draft.schedule.trim() &&
    draft.name.trim() &&
    (scriptOnly || draft.prompt.trim() || !!id&&!initial.prompt&&(hasScript||skills.length)) &&
    draft.deliver.trim() && (!fallback || fallback.model!==draft.model || fallback.provider!==draft.provider) &&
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
        saved = (await window.hq.call('jobExtras', { profile, action: 'createPaused', draft: draftID, fields: draft, skills })).id
      } else if (draft.model || skills.length || preset || immediate || review || remote || custom) {
        const created = await window.hq.call('jobDetails', {
          profile,
          action: 'create',
          fields: draft,
          skills,
          review,
        })
        saved = created.id
      } else {
        const added = await window.hq.rpc(profile, 'cron.manage', {
          action: 'add',
          name: draft.name.trim(),
          schedule: draft.schedule.trim(),
          prompt: draft.prompt.trim(),
          deliver: draft.deliver,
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
          toast(remote || result.dispatch === 'claimed' ?'Job created. Hermes accepted the first run.':'Job created and queued for the next scheduler check.')
        } catch (e) {
          toast('Job created. Check the first run in Jobs. ' + errorText(e))
        }
      }
      onSave(saved,{model:draft.model,provider:draft.provider},!id && (paused || !immediate) ? draft : undefined)
    })
  }
  const token = routine ? 'routine' : 'job'
  const title = id ? 'Edit ' + token : 'New ' + token
  return (
    <div className="job-editor">
      {!routine && <h2>{title}</h2>}
      <fieldset disabled={action.busy}>
        {!id&&!preset&&catalog.loading&&!blueprints.length&&<p className="hint" role="status">Loading blueprints for {bot.name}…</p>}
        {catalog.value?.warning&&<p className="hint" role="status">{catalog.value.warning}</p>}
        {!id && !preset && blueprints.length > 0 && (
          <div className="job-template">
            <span>{uiText("Blueprint")}</span>
            <Select
              label={uiText("Blueprint")}
              options={[
                ['', uiText("Start from scratch")],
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
        {template&&review ? (
          <div className="job-slots">
          <strong>{template.title} · {bot.name}</strong>
          <p className="hint">{template.description}</p>
          {template.fields.map(f=><p key={f.name}>{f.label} · {review.values[f.name]||uiText("Default")}</p>)}
          <p className="hint">{uiText("Hermes fills in the instructions and schedule on creation. Check your choices before saving.")}</p>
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
                  {f.optional ? " " + uiText("(optional)") : ''}
                  {f.options.length ? (
                    <select className="field" value={value} onChange={(e) => update(e.target.value)}>
                      {!f.options.includes('') && <option value="">{uiText("Choose…")}</option>}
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
              {uiText("Name")}
            </label>
            <input
              autoFocus
              className="field"
              id="routine-name"
              maxLength={150}
              placeholder={uiText("Morning briefing")}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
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
                  {uiText("Schedule")}
                </label>
                <input
                  className="field"
                  id="routine-when"
                  maxLength={256}
                  placeholder={uiText("Every weekday at 8am")}
                  value={draft.schedule}
                  onChange={(e) => patch({ schedule: e.target.value })}
                />
              </>
            )}
            <p className="hint">
              {timing.frequency === 'custom'
                ? 'Use plain language or cron, such as “0 8 * * 1-5”. '
                : draft.schedule && draft.schedule + ' · '}
              {details.timezone?`Time zone · ${details.timezone}`:'Hermes uses its configured time zone.'}
            </p>
            {(hasScript||scriptOnly)&&<p className="hint">{scriptOnly?'Script-only job. The existing script runs without a model.':'This schedule keeps its existing script and monitor settings.'}</p>}
            {!scriptOnly&&<><label className="field-label" htmlFor="routine-prompt">
              Instructions for {bot.name}
            </label>
            <textarea
              className="field"
              id="routine-prompt"
              maxLength={64000}
              rows={5}
              placeholder={uiText("What should your Bot do?")}
              value={draft.prompt}
              onChange={(e) => patch({ prompt: e.target.value })}
            /></> }
            {!!skills.length && <p className="hint">{uiText("Skills ·")} {skills.join(', ')}</p>}
            <div className="job-clock">
              <label className="job-cell">
                {uiText("Deliver results to")}
                <select
                  className="field"
                  value={custom?'__custom':draft.deliver}
                  onChange={(e) => {
                    const value=e.target.value
                    setCustom(value==='__custom')
                    patch({deliver:value==='__custom'?'':value})
                  }}
                >
                  {!draft.deliver && <option value="">{uiText("Choose…")}</option>}
                  <option value="__custom">{uiText("Custom destinations…")}</option>
                  {[...destinations].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {!scriptOnly&&<label className="job-cell">
                {uiText("Model")}
                <select
                  className="field"
                  value={selected}
                  onChange={(e) => patch(options[Number(e.target.value)])}
                >
                  {options.map(({ model, provider }, i) => (
                    <option key={i} value={i}>
                      {i ? (alias(menus,provider,model)||model) + ' · ' + (alias(menus,provider)||provider) : uiText("Bot default")}
                    </option>
                  ))}
                </select>
              </label>}
            </div>
            {custom&&<label className="job-cell">{uiText("Destinations")}
              <input className="field" maxLength={256} value={draft.deliver} placeholder="inbox, telegram" onChange={e=>patch({deliver:e.target.value})}/>
              <small>{uiText("Separate multiple configured targets with commas.")}</small>
            </label>}
            {!scriptOnly&&id&&canFallback&&<label className="job-cell">
              {uiText("Fallback model")}
              <select className="field" value={fallback===undefined?'keep':fallback===null?'clear':String(options.findIndex(o=>o.model===fallback.model&&o.provider===fallback.provider))}
                onChange={e=>setFallback(e.target.value==='keep'?undefined:e.target.value==='clear'?null:options[Number(e.target.value)])}>
                <option value="keep">{fallbacks.length?'Keep '+fallbacks.map(p=>p.model).join(', '):uiText("Keep the current settings")}</option>
                {!!fallbacks.length&&<option value="clear">{uiText("Remove job fallback")}</option>}
                {options.map((o,i)=>i>0&&o.model&&o.provider&&<option key={i} value={i} disabled={o.model===draft.model&&o.provider===draft.provider}>{o.model} · {o.provider}</option>)}
              </select>
            </label>}
            {!scriptOnly&&id&&!canFallback&&draft.model&&<small className="hint">{uiText("This scheduler does not advertise a separate fallback for this job.")}</small>}
            {delay > 0 && timing.frequency !== 'once' && <JobDelay seconds={delay} />}
            {!id && (
              <div className="job-template">
                <span>{uiText("Also run after creation")}</span>
                <Toggle label={uiText("Also run after creation")} on={immediate} change={runAfter} />
              </div>
            )}
            {immediate && (
              <p className="hint">
                Hermes will queue a run as soon as you save. The selected destination will receive the result.
              </p>
            )}
            {!catalog.value && catalog.error && (
              <p className="hint">
                Could not load additional destinations or blueprints for this Bot. <button className="secondary" onClick={catalog.reload}>{uiText("Retry")}</button>
              </p>
            )}
          </>
        )}
      </fieldset>
      {action.feedback}
      <div className="job-buttons">
        <button className="secondary" disabled={action.busy} onClick={cancel}>
          {uiText("Cancel")}
        </button>
        {template&&review ? <>
          <button className="secondary" disabled={action.busy} onClick={()=>setReview(undefined)}>{uiText("Back")}</button>
          <button className="primary" disabled={action.busy} onClick={()=>void action.run(async()=>{
            const result=await window.hq.call('jobDetails',{profile,action:'instantiate',review})
            onSave(result.id)
          })}>{uiText("Create")} {token}</button>
        </> : template ? (
          <button
            className="primary"
            disabled={action.busy || template.fields.some((f) => !f.optional && !slots[f.name]?.trim())}
            onClick={() =>
              void action.run(async () => {
                const result = await window.hq.call('jobDetails', {
                  profile,
                  action: 'blueprint',
                  key,
                  revision:template.revision,
                  values: slots,
                })
                if(!result.job&&result.review){setReview(result.review);return}
                if (!result.job) throw new Error('This blueprint could not be loaded.')
                const fields = result.job
                if (fields.deliver === 'origin' || !fields.deliver) fields.deliver = 'bot-chat'
                setReview(result.review)
                setCustom(false)
                setDraft(fields)
                clock(readTiming(fields.schedule))
                useSkills(result.skills ?? [])
                choose(undefined)
                fill({})
              })
            }
          >
            {action.busy ? <Spinner /> : <Check size={16} />}{uiText("Review blueprint")}
          </button>
        ) : (
          <>
          {canPause && <button className="secondary" disabled={!ready || action.busy} onClick={() => save(true)}>{uiText("Save Paused")}</button>}
          <button className="primary" disabled={!ready || action.busy} onClick={() => save()}>
            {action.busy ? <Spinner /> : id ? uiText("Save changes") : 'Create ' + token}
          </button>
          </>
        )}
      </div>
    </div>
  )
}

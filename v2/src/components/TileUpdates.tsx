import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useLayoutEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {choiceFor,latestPin,tileJobs as jobs,tileSchedules,rememberTileModel} from '../tileSchedules'
import {pausedJob as paused,suggestedSchedule,type ScheduledTile as Linked} from '../shared/tileModels'
import {TileModelEditor} from './TileModels'
import { tileName, type Tile, type TileChange } from '../shared/tiles'
import { jobIssue,unchangedJob } from '../shared/jobs'
import { errorText } from '../shared/identity'
import { get, guardWorkspace, startDraft, useHQ,toast } from '../store'
import { Button, Dialog, Feedback, Select, useResource } from './ui'
import { JobEditor } from './JobEditor'
import { JobHistory } from './JobHistory'
import { useAction } from './agent/Workspace'

export type UpdateTarget = { pin: Tile } | { page: string; pins: Tile[];all?:boolean }
type Props = {
  target: UpdateTarget
  close: () => void
  protect: (kind?: string) => void
  save: (v: TileChange) => Promise<boolean>
  busy: boolean
  error: string
}
type Update={action:'pause'|'resume'|'run'; rows:Linked[]}
const id = (row: Linked) => JSON.stringify([row.pin.profile, row.job.job_id])

export function TileUpdates({ target, close, protect, save, busy, error }: Props) {
  const bots = useHQ((s) => s.bots)
  const pin = 'pin' in target ? target.pin : undefined
  const bot = bots.find((b) => b.id === pin?.profile && !b.members)
  const [selected, choose] = useState('')
  const [editor, edit] = useState<'new' | 'edit'|'model'>()
  const defaults=choiceFor()
  const readOnly=useHQ(s=>s.host?.readOnly)
  const all='all' in target&&target.all
  const [history, show] = useState('')
  const [request, confirm] = useState<Update>()
  const [failed,retry]=useState<Update>()
  const [created, remember] = useState('')
  const action = useAction()
  const list=useResource(()=>tileSchedules('pins' in target?target.pins:[target.pin],!!pin),[target])
  const suggestion=pin&&!pin.jobId?suggestedSchedule(pin.value,list.value?.options??[]):undefined
  const body = useRef<HTMLDivElement>(null)
  // Confirming a page action removes the initiating button. Keep keyboard
  // focus in this dialog when its content changes or the list reloads.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) {
      body.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
      if (document.activeElement === document.body) body.current?.focus({ preventScroll: true })
    }
  }, [request, editor, list.loading])
  const linked = list.value?.linked ?? []
  const locked = busy || action.busy
  const submit = () => {
    if (!request) return
    const operation = request.action
    void action.run(
      async () => {
        const failures: string[] = []
        const retryable:Linked[]=[]
        retry(undefined)
        for (const { pin: p, job } of request.rows)
          try {
            await latestPin(p)
            const fresh=await jobs(p.profile)
            const latest=fresh.find(r=>r.job_id===job.job_id)
            if(latest && latest.state!=='completed' && operation!=='run' && paused(latest)===(operation==='pause'))continue
            unchangedJob(job,fresh)
            if (operation === 'run')
              await window.hq.call('jobDetails', { action: 'run', profile: p.profile, id: job.job_id })
            else {
              const result = await window.hq.rpc(p.profile, 'cron.manage', {
                action: operation,
                name: job.job_id,
              })
              if (result.error || result.success === false)
                throw new Error(result.error || 'Could not update this job.')
            }
          } catch (e) {
            if(operation!=='run')retryable.push({pin:p,job})
            failures.push((bots.find(b=>b.id===p.profile)?.name||p.profile)+' · '+(job.name || job.job_id) + ' · ' + errorText(e))
          }
        confirm(undefined)
        list.reload()
        if(retryable.length)retry({action:operation,rows:retryable})
        if (failures.length) throw new Error((request.rows.length>1?(request.rows.length-failures.length)+' of '+request.rows.length+' updated. ':'')+failures.join(' · '))
      },
      operation === 'run'
        ? 'Hermes accepted the update. Check run history for the result.'
        : operation === 'pause'
          ? 'Updates paused.'
          : 'Updates resumed.',
    )
  }
  return (
    <Dialog
      header
      label={'Updates for ' + (pin ? tileName(pin) : 'page' in target ? target.page : 'Tiles')}
      className="tile-updates"
      onClose={() => {
        if (!locked) close()
      }}
    >
      <div className="dialog-body" ref={body} tabIndex={-1}>
        {editor==='model'&&pin&&linked[0]?(
          <TileModelEditor profile={pin.profile} rows={linked} single protect={protect}
           cancel={()=>guardWorkspace(()=>edit(undefined))} refresh={()=>{edit(undefined);list.reload()}}/>
        ):editor && pin && bot ? (
          <JobEditor
            bot={bot}
            id={editor === 'edit' ? pin.jobId : undefined}
            protect={protect}
            beforeSave={()=>latestPin(pin)}
            preset={{
              name: ('Refresh ' + tileName(pin)).slice(0, 150),
              schedule: '0 8 * * *',
              deliver: 'local',
              model: defaults.primary?.model||'',
              provider: defaults.primary?.provider||'',
              prompt:
                'Refresh the data in the HTML tile at ' +
                JSON.stringify(pin.value) +
                '. Keep the same file, design and controls. For a managed tile, use tiles_get and tiles_refresh with its current revision. Otherwise keep the JSON data, timestamp and static fallback in sync. Do not change schedules. Report any data source errors.',
            }}
            cancel={() => guardWorkspace(() => edit(undefined))}
            onSave={(jobId,model) => {
              edit(undefined)
              if (editor === 'new' && jobId) {
                remember(jobId)
                void save({ action: 'job', id: pin.id, jobId }).then(linked=>{
                  if(linked)return rememberTileModel({...pin,jobId},model)
                }).catch(toast)
              } else list.reload()
            }}
          />
        ) : (
          <>
            {error && (
              <p className="error" role="alert">
                {created
                  ? 'The job was created but could not be linked. Refresh Tiles and choose the existing job. '
                  : ''}
                {errorWords(error)}
              </p>
            )}
            {action.feedback}
            {failed&&!request&&<button className="secondary" disabled={locked||list.loading} onClick={()=>confirm(failed)}>
              Retry failed updates ({failed.rows.length})
            </button>}
            <Feedback {...list} />
            {list.value && (
              <>
                {request ? (
                  <div className="tile-update">
                    <strong>
                      {request.action === 'run'
                        ? (request.rows.length > 1 ? uiText('Update %d tiles now?').replace('%d', String(request.rows.length)) : 'Run this job now?')
                        : request.action === 'pause'
                          ? 'Pause these updates?'
                          : 'Resume these updates?'}
                    </strong>
                    {request.rows.map((row) => (
                      <small key={id(row)}>
                        {bots.find((b) => b.id === row.pin.profile)?.name} · {row.job.name || row.job.job_id}{' '}
                        · {row.job.schedule}
                      </small>
                    ))}
                    <p className="hint">
                      {request.action === 'run'
                        ? (request.rows.some(row => paused(row.job))
                            ? 'Run once and keep paused schedules paused.'
                            : request.rows.length > 1 ? uiText('Hermes will run each of these jobs once.') : 'Hermes will run this job once.')
                        : 'This changes the linked jobs everywhere they are used.'}
                    </p>
                    <div className="tile-actions">
                      <button className="secondary" disabled={locked} onClick={() => confirm(undefined)}>
                        {uiText("Cancel")}
                      </button>
                      <button className="primary" disabled={locked} onClick={submit}>
                        {request.action === 'run'
                          ? uiText("Run now")
                          : request.action === 'pause'
                            ? 'Pause updates'
                            : 'Resume updates'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="tile-meta">
                      <small>{pin ? bot?.name + ' · ' + pin.value : linked.length + ' linked jobs'}</small>
                      <Button
                        plain
                        icon={RefreshCw}
                        label={uiText("Refresh updates")}
                        disabled={locked}
                        onClick={list.reload}
                      />
                    </div>
                    {!!list.value.missing.length && (
                      <p className="hint">Unavailable schedules · {list.value.missing.join(', ')}</p>
                    )}
                    {!pin && (
                      <div className="tile-actions">
                        {(() => {
                          const rows = [...new Map(linked.filter(({ job }) => job.state !== 'completed' && !paused(job)).map((row) => [id(row), row])).values()]
                          return <button className="secondary" disabled={locked || readOnly || !rows.length}
                            title={rows.length ? undefined : uiText('No active tile jobs')}
                            onClick={() => confirm({ action: 'run', rows })}>{uiText('Update all now')} ({rows.length})</button>
                        })()}
                        {(['pause', 'resume'] as const).map((operation) => {
                          const rows = linked.filter(
                            ({ job }) =>
                              job.state !== 'completed' && paused(job) === (operation === 'resume'),
                          )
                          return (
                            <button
                              key={operation}
                              className="secondary"
                              disabled={locked || !rows.length}
                              onClick={() => confirm({ action: operation, rows })}
                            >
                              {all?(operation==='pause'?'Pause all tile updates':'Resume all tile updates'):operation === 'pause' ? 'Pause page' : 'Resume page'} ({rows.length})
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {linked.map((row) => {
                      const { pin: p, job } = row
                      const issue = jobIssue(job)
                      const key = id(row)
                      return (
                        <section key={key} className="tile-update">
                          <strong>{job.name || job.job_id}</strong>
                          <small>
                            {bots.find((b) => b.id === p.profile)?.name} · {job.schedule} ·{' '}
                            {job.state || (paused(job) ? uiText("Paused") : uiText("Active"))}
                            {job.model ? ' · ' + job.model : ''}
                          </small>
                          {job.last_run_at && (
                            <small>
                              Last run · {new Date(job.last_run_at).toLocaleString()} · {job.last_status}
                            </small>
                          )}
                          {job.prompt_preview && <p className="hint">{job.prompt_preview}</p>}
                          {issue && <p className="error">{issue}</p>}
                          <div className="tile-actions">
                            {job.state!=='completed'&&(
                              <button
                                className="secondary"
                                disabled={locked}
                                onClick={() => confirm({ action: 'run', rows: [row] })}
                              >
                                Update now
                              </button>
                            )}
                            {job.state !== 'completed' && (
                              <button
                                className="secondary"
                                disabled={locked}
                                onClick={() =>
                                  confirm({ action: paused(job) ? 'resume' : 'pause', rows: [row] })
                                }
                              >
                                {paused(job) ? uiText("Resume") : uiText("Pause")}
                              </button>
                            )}
                            {pin&&!job.no_agent&&!readOnly&&job.state!=='completed'&&
                              <button className="secondary" disabled={locked} onClick={()=>edit('model')}>{uiText("Model")}</button>}
                            {pin && job.state!=='completed' && (
                              <button className="secondary" disabled={locked} onClick={() => edit('edit')}>
                                Edit schedule
                              </button>
                            )}
                            {(
                              <button className="secondary" onClick={() => show(history === key ? '' : key)}>
                                {history === key ? 'Hide history' : uiText("Run history")}
                              </button>
                            )}
                            {issue && (
                              <button
                                className="secondary"
                                onClick={() =>
                                  void action.run(async () => {
                                    startDraft(
                                      p.profile,
                                      'Investigate the latest failure of scheduled job ' +
                                        JSON.stringify(job.job_id) +
                                        ' for tile ' +
                                        JSON.stringify(p.value) +
                                        '. Explain the cause and propose a fix before making any changes.',
                                    )
                                    if (get().workspace?.page === 'tiles')
                                      throw new Error(get().notice || 'Finish this Bot’s unsent chat first.')
                                  })
                                }
                              >
                                Ask Bot to fix
                              </button>
                            )}
                          </div>
                          {history === key && <JobHistory profile={p.profile} id={job.job_id} />}
                        </section>
                      )
                    })}
                    {pin && bot && (
                      <div className="tile-update">
                        {suggestion&&!selected&&<button className="secondary" disabled={locked} onClick={()=>choose(suggestion.job_id)}>
                          Suggested job · {suggestion.name||suggestion.job_id}
                        </button>}
                        {!!list.value.options.length && (
                          <div className="tile-choice">
                            <span>{uiText("Existing job")}</span>
                            <Select
                              label={uiText("Existing job")}
                              options={[
                                ['', uiText("Choose a job")],
                                ...list.value.options.map((j): [string, string] => [
                                  j.job_id,
                                  (j.name || j.job_id) + ' · ' + j.schedule,
                                ]),
                              ]}
                              value={selected}
                              change={choose}
                            />
                          </div>
                        )}
                        <div className="tile-actions">
                          {selected && (
                            <button
                              className="primary"
                              disabled={locked || selected === pin.jobId}
                              onClick={() => void action.run(async()=>{
                                const initial=list.value?.options.find(r=>r.job_id===selected)
                                if(!initial)throw Error('Select an existing schedule first.')
                                await latestPin(pin)
                                unchangedJob(initial,await jobs(pin.profile))
                                await save({action:'job',id:pin.id,jobId:selected})
                              })}
                            >
                              Link job
                            </button>
                          )}
                          {!created && (
                            <button className="secondary" disabled={locked} onClick={() => edit('new')}>
                              New schedule
                            </button>
                          )}
                          {pin.jobId && (
                            <button
                              className="secondary"
                              disabled={locked}
                              onClick={() => void save({ action: 'job', id: pin.id })}
                            >
                              Unlink job
                            </button>
                          )}
                        </div>
                        <small>
                          Linking or unlinking leaves the existing job and its instructions unchanged.
                        </small>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}

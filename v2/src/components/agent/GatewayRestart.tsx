import { useEffect, useRef, useState } from 'react'
import { errorText } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import {
  restartBusy,
  restartNote,
  restartStep,
  restartWords,
  type RestartPhase,
} from '../../shared/gatewayRestart'
import { useHQ } from '../../store'
import { Dialog, Spinner } from '../ui'

/** A saved change that needs a restart, and the restart itself followed to its end on the same page. */
export function useGatewayRestart(profile: string, finished: () => void) {
  const [needed, need] = useState<{ detail?: string; text?: string }>()
  const [phase, step] = useState<RestartPhase>({ kind: 'idle' })
  const live = useRef(true)
  const done = useRef(finished)
  done.current = finished
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function start() {
    if (restartBusy(phase)) return
    step({ kind: 'running' })
    let seen = false
    try {
      const run = await window.hq.call('maintenanceRun', { operation: 'gateway-restart', profile })
      const began = Date.now()
      let next: RestartPhase = { kind: 'running' }
      while (live.current && restartBusy(next)) {
        await new Promise((wake) => setTimeout(wake, next.kind === 'stalled' ? 5000 : 2000))
        if (!live.current) return
        const status = await window.hq.call('maintenanceStatus', run).catch(() => undefined)
        seen ||= !!status?.running
        next = restartStep(status, seen, Date.now() - began)
        if (live.current) step(next)
      }
      if (live.current && next.kind === 'done') {
        need(undefined)
        done.current()
      }
    } catch (e) {
      if (live.current) step({ kind: 'failed', reason: uiText(errorText(e)) })
    }
  }
  return {
    needed,
    phase,
    start,
    /** Undefined says the last change no longer needs one. */
    need: (value?: { detail?: string; text?: string }) => {
      need(value)
      if (!restartBusy(phase)) step({ kind: 'idle' })
    },
  }
}

export function GatewayRestart({ state }: { state: ReturnType<typeof useGatewayRestart> }) {
  const locked = useHQ((s) => s.host?.readOnly || s.status !== 'online')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const [asking, ask] = useState(false)
  const { needed, phase, start } = state
  if (readOnly || (!needed && phase.kind === 'idle')) return null
  const busy = restartBusy(phase)
  return (
    <div className="agent-banner gateway-restart">
      <span>
        {needed && <span>{needed.text ?? restartNote(needed.detail)}</span>}
        {phase.kind !== 'idle' && (
          <span
            role={phase.kind === 'failed' ? 'alert' : 'status'}
            className={phase.kind === 'failed' ? 'danger' : undefined}
          >
            {busy && <Spinner size={13} />} {restartWords(phase)}
          </span>
        )}
      </span>
      {needed && !busy && (
        <button className="secondary" disabled={locked} onClick={() => ask(true)}>
          {uiText('Restart Gateway…')}
        </button>
      )}
      {asking && (
        <Dialog
          header
          label={uiText('Restart Your Gateway?')}
          onClose={() => ask(false)}
          footer={
            <>
              <button className="secondary" data-focus onClick={() => ask(false)}>
                {uiText('Cancel')}
              </button>
              <button
                className="primary"
                disabled={locked}
                onClick={() => {
                  ask(false)
                  void start()
                }}
              >
                {uiText('Restart')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            {uiText('Bots stop for a moment and running replies are interrupted.')}
          </div>
        </Dialog>
      )}
    </div>
  )
}

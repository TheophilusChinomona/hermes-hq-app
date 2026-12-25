import { useEffect, useRef, useState } from 'react'
import { Activity } from 'lucide-react'
import { errorText } from '../../shared/identity'
import { latencyStats, pingLimit } from '../../shared/latency'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { windowHidden } from '../../windowVisibility'
import { Row, Section, Toggle } from '../ui'
import { ReportChart } from './ClawReport'

/** Measures the round trip to an OpenClaw gateway: once, or every 2 seconds while this page is open. */
export function ClawPing({ profile }: { profile: string }) {
  const [samples, add] = useState<{ label: string; value: number }[]>([])
  const [live, follow] = useState(false)
  const [pinging, wait] = useState(false)
  const [error, fail] = useState('')
  const owner = useRef(0)
  const busy = useRef(false)
  async function ping() {
    if (busy.current) return
    const visit = owner.current
    busy.current = true
    wait(true)
    try {
      const { ping: value } = await window.hq.call('clawTool', { profile, action: 'ping' })
      if (visit !== owner.current || value === undefined) return
      fail('')
      add((old) =>
        [...old, { label: new Date().toLocaleTimeString(), value: Number(value.toFixed(1)) }].slice(
          -pingLimit,
        ),
      )
    } catch (e) {
      if (visit === owner.current) fail(errorText(e))
    } finally {
      if (visit === owner.current) {
        busy.current = false
        wait(false)
      }
    }
  }
  useEffect(() => {
    add([])
    follow(false)
    fail('')
    wait(false)
    busy.current = false
    return () => {
      owner.current++
    }
  }, [profile])
  useEffect(() => {
    if (!live) return
    void ping()
    const timer = setInterval(() => {
      if (!windowHidden()) void ping()
    }, 2000)
    return () => clearInterval(timer)
  }, [live, profile])
  const stats = latencyStats(samples.map((sample) => sample.value))
  const figure = (label: string, value: number) => (
    <div>
      <small>{uiText(label)}</small>
      <strong>{value.toFixed(1)}</strong> ms
    </div>
  )
  return (
    <Section title={uiText('Latency')}>
      <Row
        detail={
          stats
            ? uiText('Latest ping %1$@ ms · %2$@/%3$@ samples')
                .replace('%1$@', stats.latest.toFixed(1))
                .replace('%2$@', String(samples.length))
                .replace('%3$@', String(pingLimit))
            : uiText('Check once or turn on Live to measure every 2 seconds while this page is open.')
        }
        right={
          <>
            <button
              type="button"
              className="secondary"
              disabled={pinging && !live}
              onClick={() => void ping()}
            >
              <Activity size={14} aria-hidden="true" /> {uiText(pinging && !live ? 'Pinging…' : 'Ping once')}
            </button>
            <span className="muted" aria-hidden="true">
              {uiText('Live')}
            </span>
            <Toggle label={uiText('Live latency monitoring')} on={live} change={follow} />
          </>
        }
      >
        {uiText('Round trip')}
      </Row>
      {stats && (
        <div className="claw-ping">
          {figure('Avg ping', stats.average)}
          {figure('p50', stats.p50)}
          {figure('p95', stats.p95)}
          {figure('p99', stats.p99)}
        </div>
      )}
      {samples.length > 1 && (
        <ReportChart title={uiText('Latency')} chart={{ points: samples, line: true }} />
      )}
      {error && (
        <p className="error" role="alert">
          {errorWords(error)}
        </p>
      )}
    </Section>
  )
}

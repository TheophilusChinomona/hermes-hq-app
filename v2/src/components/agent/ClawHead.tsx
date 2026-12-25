import type { ReactNode } from 'react'
import { ChevronLeft, Gauge } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { clawAbout, clawPin } from '../../shared/clawAbout'
import type { ClawSection } from '../../shared/clawSections'
import { pinIcon } from '../NavigationIcon'

/** The top of every OpenClaw page: what it is for, or the way back from a detail. */
export function ClawHead({
  section,
  status,
  back,
  picker,
  children,
}: {
  section: ClawSection
  status?: ReactNode
  back?: { label: string; title: string; disabled: boolean; action: () => void }
  picker?: ReactNode
  children?: ReactNode
}) {
  const Icon = pinIcon(clawPin(section), Gauge)
  return (
    <div className={'claw-head' + (back ? ' claw-navigation' : '')}>
      {back ? (
        <button className="secondary" disabled={back.disabled} onClick={back.action}>
          <ChevronLeft size={14} />
          {back.label}
        </button>
      ) : (
        <Icon className="setting-mark" size={32} aria-hidden="true" />
      )}
      <div className="claw-about">
        {back ? <h3>{back.title}</h3> : <p>{uiText(clawAbout[section])}</p>}
        {status && <small>{status}</small>}
      </div>
      <div className="claw-tools">
        {picker}
        {children}
      </div>
    </div>
  )
}

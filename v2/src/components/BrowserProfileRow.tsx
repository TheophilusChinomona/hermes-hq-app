import { useEffect, useRef } from 'react'
import { uiText } from '../shared/localization'
import { browserSummary } from '../shared/browserChoice'
import { modal, useHQ } from '../store'
import { Row, useResource } from './ui'

/** Bot info › Computer › Profile and Window. Hidden when this gateway's browser add-on has no profile choice. */
export function BrowserProfileRow({ profile }: { profile: string }) {
  const online = useHQ((s) => s.status === 'online')
  const editing = useHQ((s) => s.modal === 'browserProfile')
  const { value, reload } = useResource(
    async () => {
      // Offline keeps the last answer on screen.
      if (!online) throw Error('Offline')
      return (await window.hq.call('watchConfig', { profile })).choice ?? null
    },
    [profile, online],
    true,
  )
  // Read again once the settings close, and after a change made in the Watch Browser window.
  const open = useRef(editing)
  useEffect(() => {
    if (open.current && !editing) reload()
    open.current = editing
  }, [editing, reload])
  useEffect(() => {
    let last = Date.now()
    const focus = () => {
      if (Date.now() - last < 3000) return
      last = Date.now()
      reload()
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [reload])
  if (!value) return null
  return (
    <Row action={() => modal('browserProfile', profile)} detail={browserSummary(value)}>
      {uiText('Profile and Window')}
    </Row>
  )
}

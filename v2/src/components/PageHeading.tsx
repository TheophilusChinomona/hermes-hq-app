import type { Ref } from 'react'
import { ChevronDown } from 'lucide-react'
import { openGateways } from '../native'
import { useHQ } from '../store'

export function PageHeading({
  title,
  ref,
  onOpen,
  scope,
}: {
  title: string
  ref?: Ref<HTMLHeadingElement>
  onOpen?: () => void
  scope?: string
}) {
  const gateway = useHQ((s) => s.host?.gatewayName || 'This Mac')
  const canSwitch = useHQ((s) => s.host?.canSwitchGateways)
  const name = <span className="ellipsis" title={gateway}>{gateway}</span>
  return (
    <div className="page-heading">
      <h2 ref={ref} tabIndex={ref ? -1 : undefined}>{title}</h2>
      {canSwitch ? (
        <button
          type="button"
          aria-label={'Gateways, ' + gateway}
          aria-haspopup="dialog"
          onClick={() => {
            onOpen?.()
            openGateways()
          }}
        >
          {name}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      ) : name}
      {scope && <small className="page-scope">· {scope}</small>}
    </div>
  )
}

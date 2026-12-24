import { thisComputer } from '../shared/computer'
import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { anchor, Menu, menuGroups, useResource, type MenuPoint } from './ui'
import { useHQ } from '../store'
import { openGateways } from '../native'

export function TaskSourcePicker({ value, change }: { value: string; change: (value: string) => void }) {
  const [menu, showMenu] = useState<MenuPoint>()
  const gateway = useHQ(s => s.host?.gatewayName || thisComputer(s.host?.platform))
  const local = useHQ(s => thisComputer(s.host?.platform))
  const catalog = useResource(() => window.hq.call('gatewayList', undefined), [], true)
  const roots = [{ id: '', name: local }, ...(catalog.value?.gateways ?? [])]
  const names = new Map(roots.map((row, i) => [row.id, row.name +
    (roots.filter(other => other.name === row.name).length > 1 ? ' ' + (roots.slice(0, i).filter(other => other.name === row.name).length + 1) : '')]))
  const current = catalog.value?.active ?? ''
  const label = value === 'combined' ? 'Combined Tasks' : value === 'single' ? gateway : names.get(value) ?? 'Choose gateway'
  if (roots.length < 2) return <span className="ellipsis">{gateway}</span>
  return <>
    <button aria-label={'Task sources, ' + label} aria-haspopup="menu" onClick={e => showMenu(anchor(e))}>
      <span className="ellipsis">{label}</span><ChevronDown size={12} aria-hidden="true" />
    </button>
    {menu && <Menu at={menu} close={() => showMenu(undefined)} items={menuGroups(
      [{ label: uiText("Combined Tasks"), choice: 'radio', checked: value === 'combined', action: () => change('combined') }],
      roots.map(row => ({ label: names.get(row.id)!, choice: 'radio', checked: value === 'single' ? row.id === current : value === row.id,
        action: () => change(row.id === current ? 'single' : row.id) })),
      [{ label: uiText("Manage gateways"), action: openGateways }],
    )} />}
  </>
}

import './clawLive.css'
import type { SurfaceProps } from './liveCommand'
import { ClawTerminal } from './ClawTerminal'
import { ClawDesktop } from './ClawDesktop'
import { ClawBrowser } from './ClawBrowser'

export default function LivePanel(props: SurfaceProps) {
  const { view } = props
  if (view.kind === 'desktop') return <ClawDesktop {...props} view={view} />
  if (view.kind === 'browser') return <ClawBrowser {...props} view={view} />
  if (view.kind === 'terminal') return <ClawTerminal {...props} view={view} />
  return null
}

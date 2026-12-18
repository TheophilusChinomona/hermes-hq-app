import type { ReactNode } from 'react'
import { Cpu } from 'lucide-react'

const marks = import.meta.glob<string>('../../assets/providers/*.svg', {
  eager: true,
  import: 'default',
  query: '?no-inline',
})

export function ProviderMark({
  brand,
  size = 12,
  fallback,
}: {
  brand: string
  size?: number
  fallback?: ReactNode
}) {
  const light = marks[`../../assets/providers/${brand}.svg`]
  if (!light) return fallback ?? <Cpu size={size} aria-hidden="true" />
  const dark = marks[`../../assets/providers/${brand}-dark.svg`]
  return (
    <>
      <img src={light} className={dark ? 'mark-light' : undefined} width={size} height={size} alt="" />
      {dark && <img src={dark} className="mark-dark" width={size} height={size} alt="" />}
    </>
  )
}

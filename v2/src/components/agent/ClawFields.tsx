import { ArrowDown, ArrowUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fillWords } from '../../shared/clawWords'
import type { ClawField } from '../../shared/clawTools'
import { uiText } from '../../shared/localization'
import { Button, Row } from '../ui'

function sequence(value: string, count: number) {
  try {
    const parsed: unknown = JSON.parse(value)
    if (
      Array.isArray(parsed) &&
      parsed.length === count &&
      new Set(parsed).size === count &&
      parsed.every((n) => Number.isInteger(n) && n >= 0 && n < count)
    )
      return parsed as number[]
  } catch {
    /* Start from the order the gateway sent. */
  }
  return Array.from({ length: count }, (_, i) => i)
}
/** A short list whose places can be changed with the arrows. */
export function OrderField({
  field,
  value,
  change,
}: {
  field: ClawField
  value: string
  change: (v: string) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  // The arrow follows its row, so pressing it again keeps moving the same one.
  const follow = useRef<{ item: number; step: number } | undefined>(undefined)
  const items = field.choices || []
  const order = sequence(value, items.length)
  useEffect(() => {
    if (!follow.current) return
    const { item, step } = follow.current
    follow.current = undefined
    const [up, down] = list.current?.querySelectorAll<HTMLButtonElement>(`[data-item="${item}"] button`) ?? []
    const wanted = step < 0 ? up : down
    ;(wanted?.disabled ? (step < 0 ? down : up) : wanted)?.focus()
  }, [value])
  const move = (place: number, step: number) => {
    const next = [...order]
    ;[next[place], next[place + step]] = [next[place + step], next[place]]
    follow.current = { item: order[place], step }
    change(JSON.stringify(next))
  }
  return (
    <div role="group" aria-label={uiText(field.label)} ref={list}>
      <Row detail={field.help && uiText(field.help)}>{uiText(field.label)}</Row>
      {order.map((item, place) => {
        const { label, detail } = items[item]
        return (
          <div key={item} className="claw-order" data-item={item}>
            <Row
              detail={detail}
              right={
                <>
                  <Button
                    plain
                    size={16}
                    icon={ArrowUp}
                    label={uiText('Move up') + ': ' + label}
                    disabled={!place}
                    onClick={() => move(place, -1)}
                  />
                  <Button
                    plain
                    size={16}
                    icon={ArrowDown}
                    label={uiText('Move down') + ': ' + label}
                    disabled={place === items.length - 1}
                    onClick={() => move(place, 1)}
                  />
                </>
              }
            >
              {label}
            </Row>
          </div>
        )
      })}
    </div>
  )
}
/** “Expires in 4:32”, then “Expired”. */
export function Countdown({ until }: { until: number }) {
  const [now, tick] = useState(() => Date.now())
  const left = Math.max(0, Math.floor((until - now) / 1000))
  useEffect(() => {
    tick(Date.now())
    if (until <= Date.now()) return
    const timer = window.setInterval(() => {
      tick(Date.now())
      if (until <= Date.now()) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [until])
  return (
    <span className="claw-countdown" data-expired={!left || undefined} role="timer">
      {left
        ? fillWords(uiText('Expires in %@'), [
            Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'),
          ])
        : uiText('Expired')}
    </span>
  )
}

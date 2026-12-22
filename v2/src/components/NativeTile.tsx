import { uiText } from '../shared/localization'
import { useId, type ReactNode } from 'react'
import { tileTones } from '../icons/catalog'
import { cardSummary, type Card, type Dashboard, type EmailList } from '../shared/dashboard'
import './nativeTile.css'

function Plot({ points, labels, bars = false }: { points: number[]; labels?: string[]; bars?: boolean }) {
  const id = useId()
  const low = bars ? Math.min(0, ...points) : Math.min(...points)
  const high = bars ? Math.max(0, ...points) : Math.max(...points)
  const y = (n: number) => (high === low ? 50 : 94 - (88 * (n - low)) / (high - low))
  const step = 300 / points.length
  const line = points.map((n, i) => [(i * 300) / (points.length - 1), y(n)].join(',')).join(' ')
  return (
    <div className="tile-plot">
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient x1="0" x2="0" y1="0" y2="1" id={id}>
            <stop stopColor="currentColor" stopOpacity=".22" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {[6, 50, 94].map((n) => (
          <path
            key={n}
            d={'M0 ' + n + ' H300'}
            stroke="currentColor"
            opacity=".13"
            vectorEffect="non-scaling-stroke"
            strokeDasharray="3 4"
          />
        ))}
        {bars ? (
          points.map((n, i) => (
            <rect
              key={i}
              x={(i + 0.12) * step}
              y={Math.min(y(n), y(0))}
              rx={Math.min(3, step / 6)}
              width={step * 0.76}
              height={Math.max(0.6, Math.abs(y(n) - y(0)))}
              fill="currentColor"
            >
              <title>
                {labels?.[i]} {n}
              </title>
            </rect>
          ))
        ) : (
          <>
            <polygon points={'0,100 ' + line + ' 300,100'} fill={'url(#' + id + ')'} />
            <polyline
              points={line}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          </>
        )}
      </svg>
      {labels && (
        <div className="tile-axis">
          <span className="ellipsis">{labels[0]}</span>
          <span className="ellipsis">{labels.at(-1)}</span>
        </div>
      )}
    </div>
  )
}
function Content({ card: c, full }: { card: Card; full: boolean }) {
  switch (c.kind) {
    case 'metric':
    case 'trend':
      return (
        <>
          <div className="native-value">
            <strong>{c.value}</strong>
            {c.change && <span data-tone={c.tone}>{c.change}</span>}
          </div>
          {c.points && <Plot points={c.points} />}
        </>
      )
    case 'chart':
      return (
        <>
          <Plot points={c.points} labels={c.labels} bars={c.style === 'bar'} />
          {full && (
            <details>
              <summary>{uiText("Chart values")}</summary>
              <dl>
                {c.points.map((n, i) => (
                  <div key={i}>
                    <dt>{c.labels?.[i] ?? i + 1}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </>
      )
    case 'progress': {
      const value = Math.min(1, c.value / c.max)
      return (
        <div className="tile-progress" data-shape={c.shape}>
          <strong>{Math.round(value * 100)}%</strong>
          {c.shape === 'ring' ? (
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <circle cx="20" cy="20" r="17" fill="none" stroke="var(--line)" strokeWidth="3.5" />
              <circle
                cx="20"
                cy="20"
                r="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                pathLength="100"
                strokeDasharray={value * 100 + ' 100'}
                strokeLinecap="round"
                transform="rotate(-90 20 20)"
              />
            </svg>
          ) : (
            <progress value={value} max="1" aria-label={c.title} />
          )}
          <small>
            {c.value.toLocaleString()} of {c.max.toLocaleString()}
          </small>
        </div>
      )
    }
    case 'metrics':
    case 'list':
    case 'status':
      return (
        <dl className={'native-' + c.kind}>
          {c.items.map((i, n) => (
            <div key={n}>
              <dt>{i.label}</dt>
              <dd data-tone={i.tone}>{i.value}</dd>
            </div>
          ))}
        </dl>
      )
    case 'text':
      return <p>{c.text}</p>
  }
}
export function NativeTile({
  data,
  full = false,
  comment,
  email,
}: {
  data: Dashboard
  full?: boolean
  comment?: (target: string) => void
  email?: (card: Card & EmailList, index: number) => ReactNode
}) {
  const cards = full ? data.cards : data.cards.slice(0, 1)
  return (
    <div className="native-tile" data-expanded={full} data-report={cards.length > 1}>
      {cards.map((card, i) => (
        <section key={i} data-kind={card.kind} data-hq-tone={tileTones[card.kind]}>
          <header>
            <h3>{card.title}</h3>
            {comment && (
              <button
                className="link"
                onClick={() => comment(card.title)}
                aria-label={'Comment on ' + card.title}
              >
                {uiText("Comment")}
              </button>
            )}
          </header>
          {'selection' in card ? (
            <>
              <small className="tile-mailbox">
                {card.mailbox} · {card.items.length === 1 ? '1 email' : card.items.length + ' emails'}
              </small>
              {!card.items.length ? (
                <p>{uiText("No emails to review.")}</p>
              ) : full && email ? (
                email(card, i)
              ) : (
                <Content card={card} full={full} />
              )}
            </>
          ) : (
            <Content card={card} full={full} />
          )}
          {card.caption && <small>{card.caption}</small>}
          {!full && data.cards.length > 1 && (
            <small className="tile-count">+ {data.cards.length - 1} {uiText("more")}</small>
          )}
        </section>
      ))}
      {full && (data.source || data.asOf) && (
        <small className="tile-origin">
          {[data.source, data.asOf && 'As of ' + new Date(data.asOf).toLocaleString()]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
    </div>
  )
}
export function describeCard(data: Dashboard) {
  return data.cards
    .map((c) => c.title + ' · ' + cardSummary(c))
    .join(' · ')
    .slice(0, 500)
}

import { uiText } from '../../shared/localization'
import { useState } from 'react'
import type { ClawRow } from '../../shared/clawTools'
import { ChatTable } from '../ChatTable'

export function ReportTable({ table }: { table: NonNullable<ClawRow['table']> }) {
  return (
    <div className="claw-report">
      <ChatTable>
        <thead>
          <tr>
            {table.columns.map((name, i) => (
              <th key={i} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((cells, i) => (
            <tr key={i}>
              {cells.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </ChatTable>
    </div>
  )
}
export function ReportChart({ chart, title }: { chart: NonNullable<ClawRow['chart']>; title: string }) {
  const { points, line } = chart
  // The newest point, until someone picks another.
  const [selected, set] = useState<number>()
  const index = Math.min(points.length - 1, selected ?? points.length - 1)
  if (!points.length) return null
  const values = points.map((p) => p.value)
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values)
  const step = 500 / points.length
  const x = (i: number) => (i + 0.5) * step
  const y = (n: number) => 111 - (102 * (n - min)) / (max - min || 1)
  const value = points[index].label + ' · ' + points[index].value.toLocaleString()
  return (
    <div className="claw-report claw-report-chart">
      <svg viewBox="0 0 500 120" aria-hidden="true">
        <line x1={0} x2={500} y1={y(0)} y2={y(0)} stroke="var(--stroke)" />
        {line && points.length > 1 && (
          <>
            <polygon
              fill="color-mix(in srgb, var(--blue) 12%, transparent)"
              points={[x(0) + ',' + y(0), ...points.map((p, i) => x(i) + ',' + y(p.value)), x(points.length - 1) + ',' + y(0)].join(' ')}
            />
            <polyline
              fill="none"
              stroke="var(--blue)"
              strokeWidth={2}
              strokeLinejoin="round"
              points={points.map((p, i) => x(i) + ',' + y(p.value)).join(' ')}
            />
          </>
        )}
        {points.map((p, i) => {
          const fill = i === index ? 'var(--blue)' : 'var(--mark)'
          return line ? (
            (i === index || points.length <= 24) && <circle key={i} cx={x(i)} cy={y(p.value)} r={i === index ? 5 : 2.5} fill="var(--blue)" />
          ) : (
            <rect
              key={i}
              x={x(i) - 0.4 * step}
              y={Math.min(y(0), y(p.value))}
              width={0.8 * step}
              height={Math.max(2, Math.abs(y(p.value) - y(0)))}
              rx={2}
              fill={fill}
            />
          )
        })}
      </svg>
      <input
        type="range"
        min={0}
        max={points.length - 1}
        aria-label={title}
        aria-valuetext={value}
        value={index}
        onChange={(e) => set(e.target.valueAsNumber)}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse') {
            const r = e.currentTarget.getBoundingClientRect()
            if (r.width <= 0) return
            set(
              Math.max(
                0,
                Math.min(points.length - 1, Math.floor(((e.clientX - r.left) / r.width) * points.length)),
              ),
            )
          }
        }}
      />
      <span>{value}</span>
      <details>
        <summary>{uiText("Chart data")}</summary>
        <ReportTable
          table={{ columns: ['Label', 'Value'], rows: points.map((d) => [d.label, String(d.value)]) }}
        />
      </details>
    </div>
  )
}

import { uiText } from '../shared/localization'
import { allowance } from '../shared/allowance'
import { useUsageDirection } from './useUsage'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import { toast } from '../store'
import { Button, Feedback, Row, Section, useResource } from './ui'

export function Billing({ profile }: { profile: string }) {
  const direction = useUsageDirection()
  const report = useResource(() => window.hq.call('billing', { profile }), [profile])
  const b = report.value
  return (
    <Section
      title={uiText("Nous billing")}
      action={
        <Button
          plain
          label={uiText("Refresh billing")}
          icon={RefreshCw}
          disabled={report.loading}
          onClick={report.reload}
        />
      }
    >
      <Feedback {...report} />
      {b?.status === 'free' && (
        <Row detail={uiText("There is no billing account on this gateway.")}>
          Free tier{b.model ? ' · ' + b.model : ''}
        </Row>
      )}
      {b?.status === 'signedOut' && <Row>{uiText("Sign in to Nous on this Bot’s gateway to check billing.")}</Row>}
      {b?.status === 'unavailable' && <Row>{uiText("This gateway did not return billing information.")}</Row>}
      {b?.status === 'connected' && (
        <>
          <Row
            detail={[b.account, b.role].filter(Boolean).join(' · ') || 'Signed in'}
            right={<small>{b.balance ?? uiText("Unavailable")}</small>}
          >
            Account balance
          </Row>
          {b.method && <Row right={<small>{b.method}</small>}>{uiText("Payment method")}</Row>}
          {b.reload && <Row detail={b.reload}>{uiText("Auto reload")}</Row>}
          {b.cap && (
            <Row detail={[b.spent && b.spent + ' spent', b.cap + ' limit'].filter(Boolean).join(' · ')}>
              Monthly spending
            </Row>
          )}
          {b.plan && (
            <Row detail={[b.plan, b.renews && 'Renews ' + b.renews].filter(Boolean).join(' · ')}>
              Nous plan
            </Row>
          )}
          {b.allowances.map((bar, i) => (
            <Row
              key={i}
              detail={(direction === 'used' ? bar.usedDetail ?? bar.detail : bar.detail) + (bar.reset ? ' · Resets ' + new Date(bar.reset).toLocaleString() : '')}
              right={
                bar.left !== undefined && (
                  <progress className="billing-allowance" aria-label={bar.name + (direction === 'left' ? ' remaining' : ' used')}
                    aria-valuetext={allowance(bar.left * 100, 0, direction).text}
                    max={1} value={direction === 'left' ? bar.left : 1 - bar.left} />
                )
              }
            >
              {bar.name}
            </Row>
          ))}
          {!b.allowances.length && <Row>{uiText("Allowances unavailable for this account.")}</Row>}
          {b.available && <Row right={<small>{b.available}</small>}>{uiText("Spendable credits")}</Row>}
          {b.invoices.map((row, i) => (
            <Row key={i} right={<small>{row.total}</small>} detail={row.status}>
              Invoice {row.label}
            </Row>
          ))}
          <Row
            icon={ArrowUpRight}
            detail={
              b.invoices.length
                ? 'Open Nous Portal in your browser.'
                : 'This gateway does not list invoices. Find them in your Nous account.'
            }
            action={() =>
              void window.hq.call('external', { url: 'https://portal.nousresearch.com/billing' }).catch(toast)
            }
          >
            View billing and invoices in Nous Portal
          </Row>
        </>
      )}
    </Section>
  )
}

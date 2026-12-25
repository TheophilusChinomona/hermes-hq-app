import { Hand, TriangleAlert } from 'lucide-react'
import { needTitle } from '../shared/moreAlerts'
import type { ClawNeed } from '../shared/clawTools'
import { uiText } from '../shared/localization'
import { openAgent, workProfile } from '../store'

/** What this OpenClaw gateway waits on, first in More. Each row opens the page that settles it. */
export function MoreNeeds({ needs, close }: { needs: readonly ClawNeed[]; close: () => void }) {
  if (!needs.length) return null
  return (
    <section className="more-needs" aria-labelledby="more-needs-title">
      <h3 id="more-needs-title">{uiText('Needs you')}</h3>
      <div className="inset-group">
        {needs.map(({ title, detail, open, tone }) => {
          const Icon = tone === 'bad' ? TriangleAlert : Hand
          return (
            <div key={open + title} className="place-option">
              <button
                title={detail}
                aria-description={detail}
                data-tone={tone}
                onClick={() => {
                  close()
                  openAgent('system', open, workProfile())
                }}
              >
                <Icon size={17} />
                <span className="ellipsis">{needTitle(title)}</span>
                {detail && <small className="muted ellipsis">{detail}</small>}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

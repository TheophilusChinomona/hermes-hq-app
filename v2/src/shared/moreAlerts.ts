import type { ClawNeed } from './clawTools'
import { uiText } from './localization'
import { badgeText } from './placeBadges'

/** Counts and fault messages keep their own words around a translated sentence. */
export function needTitle(title: string) {
  const many = /^(\d+) (.+)$/.exec(title)
  if (many) return uiText('%@ ' + many[2]).replace('%@', () => many[1])
  const fault = /^(.+) isn’t working$/.exec(title)
  return fault ? uiText('%@ isn’t working').replace('%@', () => fault[1]) : uiText(title)
}

export function connectorText(count: number) {
  return count === 1
    ? uiText('1 connector needs attention')
    : uiText('%@ connectors need attention').replace('%@', badgeText(count))
}
/** The mark on More. Something waiting for an answer is orange; a fault is red. */
export function moreBadge(
  connectors: number,
  needs: readonly Pick<ClawNeed, 'title' | 'tone' | 'count'>[],
): { 'data-updates'?: string; 'data-waiting'?: true; 'aria-description'?: string } {
  const count = needs.reduce((sum, need) => sum + (need.count ?? 1), connectors)
  if (!count) return {}
  return {
    'data-updates': badgeText(count),
    ...(!connectors && needs.some((need) => need.tone === 'wait') ? { 'data-waiting': true } : {}),
    'aria-description': [
      connectors ? connectorText(connectors) : '',
      ...needs.map((need) => needTitle(need.title)),
    ]
      .filter(Boolean)
      .join(', '),
  }
}

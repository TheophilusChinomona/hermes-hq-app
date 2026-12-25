import { uiText } from '../shared/localization'
import { useState } from 'react'
import { fill } from '../shared/modelFallback'
import { AgentSearch } from './agent/Config'
import { Row } from './ui'

/** What Bots can do with an app. Large apps list hundreds of actions, so the list can be searched. */
export function ToolActions({ tools }: { tools: { name: string; description?: string }[] }) {
  const [query, find] = useState('')
  const term = query.trim().toLowerCase()
  const shown = tools.filter(
    (tool) => !term || (tool.name + '\n' + (tool.description ?? '')).toLowerCase().includes(term),
  )
  return (
    <>
      <AgentSearch label={uiText('Search Actions')} value={query} change={find} />
      {shown.map((tool, i) => (
        <Row key={tool.name + i} detail={tool.description}>
          {tool.name}
        </Row>
      ))}
      {!shown.length && (
        <p className="settings-note tool-note" role="status">
          {fill('No Results for “%@”', query.trim())}
        </p>
      )}
    </>
  )
}

import type { Bot, Thread } from './types'

// Use only this Bot's introduction and this draft's project, never a previous conversation.
export function chatStarters(bot: Pick<Bot, 'name' | 'description'>, project: boolean) {
  const words = new Set((bot.name + ' ' + bot.description).toLowerCase().split(/[^\p{L}]+/u))
  const matches = (...terms: string[]) => terms.some((term) => words.has(term))
  const plan = {
    title: 'Plan my day',
    draft: 'Help me plan today. Ask what’s on my list, then suggest what to tackle first and why.',
  }
  const update = {
    title: 'Draft a project update',
    draft: 'Help me write a short project update. Ask what changed, what’s blocked and what comes next.',
  }
  const notes = {
    title: 'Summarize my notes',
    draft: 'Summarize the notes I share into key decisions, open questions and next steps.',
  }
  const compare = {
    title: 'Compare my options',
    draft: 'Help me compare my options. Ask what I’m choosing between and which tradeoffs matter most.',
  }
  if (matches('code', 'coding', 'developer', 'engineering', 'builds', 'software'))
    return [
      {
        title: 'Review recent changes',
        draft:
          'Review recent changes in this project. Flag possible regressions and missing tests. Leave the files unchanged.',
      },
      {
        title: 'Make a test plan',
        draft: 'Help me design a test plan for a change. Ask about the feature and the risks first.',
      },
      {
        title: 'Explain the code',
        draft: 'Walk me through the code I share. Explain the main flow, assumptions and edge cases.',
      },
    ]
  if (project)
    return [
      {
        title: 'Pick the next step',
        draft:
          'Help me decide what to do next on this project. Ask what matters most and suggest a concrete first step.',
      },
      {
        title: 'Summarize this project',
        draft: 'Give me an overview of this project, its main files and what I should read first.',
      },
      update,
    ]
  if (matches('research', 'researcher', 'analysis', 'analyst', 'reading'))
    return [
      compare,
      {
        title: 'Check a claim',
        draft:
          'Help me check a claim. Ask me for the claim and its source, then separate the evidence from assumptions.',
      },
      notes,
    ]
  if (matches('notes', 'meetings', 'notetaker'))
    return [
      notes,
      {
        title: 'Find action items',
        draft:
          'Turn the notes I share into action items. Include owners and dates only when the notes mention them.',
      },
      update,
    ]
  if (matches('writing', 'write', 'writer', 'editor', 'email', 'replies'))
    return words.has('planning')
      ? [plan, update, notes]
      : [
          update,
          {
            title: 'Polish a draft',
            draft:
              'Help me tighten a draft while keeping my voice. Ask me for the text and who will read it.',
          },
          notes,
        ]
  return [plan, compare, notes]
}

export function canStartChat(t: Thread) {
  return (
    !t.draft &&
    !t.files.length &&
    !t.links?.length &&
    !t.quoted &&
    !t.rows.length &&
    !t.next &&
    !t.running &&
    !t.submitting &&
    !t.queued.length &&
    !t.prompts.length &&
    !t.loading &&
    !t.cachedAt &&
    !t.readonly &&
    !t.archived &&
    !t.error &&
    !t.branch
  )
}

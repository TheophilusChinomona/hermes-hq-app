// Only the Tasks read is fictional. Other Electron calls keep their normal handlers.
import { agentOperations as operations } from '../../electron/agent'
import { normalizeTaskList } from '../../src/shared/tasks'

export * from '../../electron/agent'

export function agentOperations(...args: Parameters<typeof operations>) {
  return {
    ...operations(...args),
    tasks: async () =>
      normalizeTaskList({
        rev: 1,
        goals: [],
        suggestions: [],
        settings: {},
        sections: [{ id: 'design', name: 'Design', color: 'purple' }],
        tasks: [
          ...(process.env.HQ_FIXTURE_LARGE_LIST === '1'
            ? Array.from({ length: 1200 }, (_, i) => ({
                id: 'archive-' + i,
                rev: 1,
                title: 'Archived fixture ' + i,
                status: 'done',
                done_at: '2020-01-01',
              }))
            : []),
          { id: '1', rev: 1, title: 'Print the review drawings', section: 'design', priority: 2 },
          {
            id: '2',
            rev: 1,
            title: 'Choose the finish for the prototype',
            status: 'needs_you',
            who: 'together',
            bot: 'jasper',
            status_note: 'Brushed or satin brass?',
          },
          { id: '3', rev: 1, title: 'Pick up the samples', section: 'design' },
          { id: '4', rev: 1, title: 'Confirm the delivery date', who: 'bot', bot: 'atlas' },
          {
            id: '5',
            rev: 1,
            title: 'Review the lighting plan',
            status: 'done',
            done_at: new Date().toISOString(),
          },
        ],
      }),
  }
}

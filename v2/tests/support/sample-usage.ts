import { agentOperations as operations } from '../../electron/agent'

export * from '../../electron/agent'

// Exercise the normal tile and IPC handlers without an installed Hermes runtime.
export function agentOperations(...args: Parameters<typeof operations>): ReturnType<typeof operations> {
  return {
    ...operations(...args),
    agentUsage: async ({ profile, days }) => {
      if (profile !== 'jasper') throw Error('Only Jasper has a usage report in this fixture.')
      return {
        days,
        total: {
          sessions: 3,
          calls: 5,
          input: 230,
          output: 70,
          cached: 0,
          reasoning: 0,
          estimate: 0,
          actual: 0,
        },
        daily: [],
        models: [],
        tasks: [],
        skills: [],
        tools: [],
      }
    },
  }
}

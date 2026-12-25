/** WARNING is a minimum, so Warnings also lists errors. */
export const logLevels = { all: 'All', errors: 'Errors', warnings: 'Warnings' }
export type LogLevel = keyof typeof logLevels
/** The level stamped on a line, read from its first words so a quoted ERROR in a message doesn't count. */
export function lineLevel(line: string): 'error' | 'warning' | undefined {
  for (const word of line.slice(0, 60).split(' ').filter(Boolean).slice(0, 4)) {
    if (/^\[?(ERROR|CRITICAL)\]?$/.test(word)) return 'error'
    if (/^\[?WARN(ING)?\]?$/.test(word)) return 'warning'
  }
}

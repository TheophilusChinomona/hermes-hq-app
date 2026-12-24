import { record, string } from './identity'

const verbs: Record<string, string> = {
  click: 'Clicked', double_click: 'Double-clicked', right_click: 'Right-clicked', middle_click: 'Middle-clicked',
  drag: 'Dragged', type: 'Typed', key: 'Pressed keys', scroll: 'Scrolled', set_value: 'Changed a value',
  move: 'Moved the pointer', wait: 'Waited', focus_app: 'Switched apps', list_apps: 'Checked open apps',
  list_windows: 'Checked open windows', screenshot: 'Captured the screen', capture: 'Captured the screen',
  program: 'Ran a set of screen steps',
}
const verb = (action: unknown) => Object.hasOwn(verbs, string(action)) ? verbs[string(action)] : 'Used the computer'

/** Only the kind of action. Typed text, keys and program code can hold a password, so they never appear here. */
export function screenCaption(args: Record<string, unknown>) {
  const count = args.action === 'run_steps' && Array.isArray(args.steps) ? args.steps.length : 0
  const text = count ? 'Did ' + count + (count === 1 ? ' step' : ' steps') : verb(args.action)
  return text + (args.app ? ' in ' + string(args.app).slice(0, 80) : '')
}
export function screenSteps(name: string | undefined, args: string | undefined): string[] {
  if (name !== 'computer_use' || !args?.includes('run_steps')) return []
  try {
    const value = record(JSON.parse(args))
    return value.action === 'run_steps' && Array.isArray(value.steps)
      ? value.steps.slice(0, 50).map((step) => verb(record(step).action)) : []
  } catch {
    return []
  }
}

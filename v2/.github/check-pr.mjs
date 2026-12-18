import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const template = readFileSync(new URL('./pull_request_template.md', import.meta.url), 'utf8').replaceAll(
  '\r',
  '',
)
const reviews = [...template.matchAll(/^- \[ \] (.+)$/gm)].map((match) => match[1])
const platforms = ['Desktop', 'iPhone', 'iPad']
const filled = (text) => !!text && !/^(?:[-.\s]*|tbd|todo|n\/?a|none)$/i.test(text.trim())
const uiFiles = [
  /^src\/(?:.*\.(?:tsx|css)|icons\/.*|navigationArt\.ts|workspace\.ts|settingsSearch\.ts|rail\.ts)$/,
  /^src\/shared\/(?:(?:rail|chatPlacement|native|macTheme|gatewayTools|clawSections)\.ts|macPalettes\.json)$/,
  /^native\/(?:.*\.(?:swift|patch|tsx)|places\.json)$/,
  /^tests\/design\.spec\.ts-snapshots\//,
  /^(?:index|tiles)\.html$/,
]

function checkNavigation(routes, errors, counts) {
  const missing = new Set(platforms)
  const ordinary = new Set()
  const pins = []
  let available = false
  for (const line of routes.split('\n').filter((line) => line.trim())) {
    const [device, type, path, extra] = line
      .replace(/^- +/, '')
      .split('|')
      .map((part) => part.trim())
    if (!platforms.includes(device) || !filled(path) || extra !== undefined) {
      errors.push('Use a line like “- Desktop | work | More → Tasks” under ## Navigation.')
      continue
    }
    missing.delete(device)
    const kind = type.toLowerCase()
    if (kind === 'unavailable') continue
    available = true
    const steps = path.split(/→|->|>/).map((step) => step.trim())
    if (!steps.every(filled)) {
      errors.push(device + ' has an empty route step.')
      continue
    }
    const desktop = device === 'Desktop'
    const settings = desktop ? ['Settings'] : ['More', 'Settings']
    const startsWith = (prefix) => prefix.every((step, i) => step === steps[i])
    const target = device + '|' + steps.at(-1).toLowerCase()
    const root = steps[0]
    // General is already visible when Settings opens, even with the index hidden.
    const gatewayAction =
      desktop &&
      root === 'Settings' &&
      steps.length === 2 &&
      /^(?:Add gateway|Manage gateways|(?:.+ )?Switch)$/.test(steps[1])
    if (steps.length > 1 && /^(?:search|search settings|⌘\s*K)$/i.test(root))
      errors.push(device + ' needs an ordinary route in addition to direct search.')
    if (steps.includes('Settings navigation'))
      errors.push('Give the standard Settings route. Report the compact check under ## Verification.')
    switch (kind) {
      case 'index':
        if (
          !(root === 'More' && steps.length === 1) &&
          !(startsWith(settings) && steps.length === settings.length)
        )
          errors.push(device + ' index must open More or ' + settings.join(' → ') + '.')
        break
      case 'pin':
        if (steps.length !== 1) errors.push(device + ' pins must open in one action.')
        pins.push({ device, target })
        break
      case 'work':
        if (steps.length !== 2 || root !== 'More' || /^settings$/i.test(steps[1]))
          errors.push(device + ' work must open in two actions via More → destination.')
        break
      case 'settings':
        if (gatewayAction)
          errors.push(
            'Use action for gateway controls on General. They take two clicks even in compact Settings.',
          )
        else if (!startsWith(settings) || steps.length !== settings.length + 1)
          errors.push(device + ' configuration must open via ' + settings.join(' → ') + ' → page.')
        break
      case 'detail': {
        // Allow deeper editors, but a Settings page or More row is not itself a detail.
        const configuration = root === 'Settings' || (root === 'More' && steps[1] === 'Settings')
        const parentLength = configuration ? settings.length + 1 : root === 'More' ? 2 : 1
        if (
          (configuration && !startsWith(settings)) ||
          steps.length <= parentLength ||
          ['Settings', 'More'].includes(steps.at(-2))
        )
          errors.push(device + ' details need the ordinary path to the owning page before the final action.')
        break
      }
      case 'action':
        if (steps.length > 2 || root === 'More' || (root === 'Settings' && !gatewayAction))
          errors.push(
            device + ' actions need one control or a local menu and command. Use work or settings for pages.',
          )
        break
      case 'in place':
        if (steps.length !== 1)
          errors.push(device + ' in place needs a single existing surface with no route.')
        break
      default:
        errors.push(device + ' needs index, pin, work, settings, detail, action, in place, or unavailable.')
        continue
    }
    if (['work', 'settings', 'detail'].includes(kind)) ordinary.add(target)
    const count = kind === 'in place' ? 0 : steps.length
    const compact = desktop && root === 'Settings' && ['index', 'settings', 'detail'].includes(kind)
    counts.push({ device, kind, count, compact: compact ? count + 1 : undefined })
  }
  for (const { device, target } of pins) {
    if (!ordinary.has(target))
      errors.push(device + ' pins also need a work, settings or detail route ending at the same destination.')
  }
  if (missing.size)
    errors.push(
      'Add routes for ' + [...missing].join(', ') + ' or write “No UI change — reason” for internal changes.',
    )
  else if (!available)
    errors.push('Describe at least one supported platform or explain why there is no UI change.')
}

export function reviewPR(body, files = []) {
  // Treat the event as data. Never expand PR text in the shell or print it in logs.
  const text = (body ?? '').replaceAll('\r', '').replace(/<!--[\s\S]*?-->/g, '')
  const sections = new Map()
  const errors = []
  const counts = []
  for (const chunk of text.split(/^## +/m).slice(1)) {
    const [title, ...lines] = chunk.split('\n')
    const name = title.trim()
    if (sections.has(name)) errors.push('Combine duplicate PR sections under one heading.')
    sections.set(name, lines.join('\n').trim())
  }
  if (!filled(sections.get('Change'))) errors.push('Describe the problem and change under ## Change.')
  const verification = sections.get('Verification') ?? ''
  if (!filled(verification.replace(/^- \[[ xX]\].*$/gm, '')))
    errors.push('List the checks and results under ## Verification, including any skips.')

  const routes = sections.get('Navigation') ?? ''
  const internal = routes.match(/^No UI change[ \t]*[—-][ \t]*(.+)$/i)
  const noUI = internal && filled(internal[1])
  const touchesUI = files.some((file) => uiFiles.some((pattern) => pattern.test(file)))
  if ((!noUI || touchesUI) && !filled(sections.get('Design evidence')))
    errors.push(
      'Under ## Design evidence, show fictional examples or explain how you verified unchanged visuals.',
    )
  if (noUI) return { errors, counts }

  if (!filled(sections.get('Simplicity')))
    errors.push('Explain the choice of home and controls under ## Simplicity.')
  const checked = verification.split('\n').filter((line) => /^- \[x\] /i.test(line))
  for (const review of reviews) {
    if (!checked.some((line) => line.slice(6).trim() === review))
      errors.push('Review and check “' + review + '”')
  }
  checkNavigation(routes, errors, counts)
  return { errors, counts }
}

export function checkPR(body, files) {
  return reviewPR(body, files).errors
}

function main() {
  const draft = process.argv[2]
  if (!draft && !process.env.GITHUB_EVENT_PATH) {
    console.error('Usage: npm run check:pr -- /path/to/pr.md [base-commit]')
    process.exitCode = 1
    return
  }
  const body = draft
    ? readFileSync(draft, 'utf8')
    : JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request.body
  // Actions checks out the PR merge commit. Its first parent is the exact base for this run.
  const base = draft ? process.argv[3] : 'HEAD^1'
  const files = base
    ? execFileSync(
        'git',
        ['diff', '--relative', '--name-only', '--no-renames', '-z', '--end-of-options', base, 'HEAD', '--'],
        { encoding: 'utf8' },
      ).split('\0')
    : []
  const { errors, counts } = reviewPR(body, files)
  if (errors.length) {
    for (const error of errors) console.error('::error::' + error)
    console.error('See CONTRIBUTING.md for examples and DESIGN.md for navigation limits.')
    process.exitCode = 1
    return
  }
  if (!counts.length) console.log('Internal change with no declared UI routes.')
  for (const { device, kind, count, compact } of counts) {
    const unit = device === 'Desktop' ? 'click' : 'tap'
    const suffix = compact ? ' (' + compact + ' compact)' : ''
    console.log(device, kind, count, unit + (count === 1 ? '' : 's') + suffix)
  }
}

if (import.meta.main) main()

// Only these fixed entry points can be launched. Interactive answers go to the
// foreground Hermes process. They are never appended to an argument vector.
export const wizards = [
  ['setup', 'Hermes setup', 'Walk through the full configuration for this Bot.', ['setup']],
  ['model', 'Model & provider', 'Sign in, choose a model, or configure a custom endpoint.', ['model']],
  ['fallback', 'Add fallback provider', 'Choose a backup provider for failed requests.', ['fallback', 'add']],
  ['moa', 'Mixture of agents', 'Choose the provider and model for each slot.', ['moa', 'configure']],
  ['memory', 'Memory provider', 'Choose or configure a memory integration.', ['memory', 'setup']],
  ['config', 'Agent behavior', 'Configure how the agent works.', ['setup', 'agent']],
  ['terminal', 'Terminal environment', 'Pick where this Bot runs commands.', ['setup', 'terminal']],
  ['speech', 'Text to speech', 'Choose a voice provider and its credentials.', ['setup', 'tts']],
  ['tools', 'Tools by platform', 'Choose toolsets separately for each platform.', ['tools']],
  [
    'mcp',
    'Configure an MCP server',
    'Select a server already configured in this profile.',
    ['mcp', 'configure'],
  ],
  ['mcp-login', 'MCP sign-in', 'Authorize an installed MCP server with its provider.', ['mcp', 'login']],
  ['gateway', 'Messaging gateway', 'Configure messaging platforms and access.', ['gateway', 'setup']],
  ['whatsapp', 'WhatsApp', 'Pair WhatsApp with the messaging gateway.', ['whatsapp']],
  ['whatsapp-cloud', 'WhatsApp Business', 'Set up the WhatsApp Business Cloud API.', ['whatsapp-cloud']],
  ['vault', 'Add to Vault', 'Enter a login, payment, or address in the Hermes vault.', ['vault', 'add']],
  [
    'dashboard',
    'Dashboard password',
    'Set the dashboard and web app password in a hidden prompt. Hermes stores a password hash and creates a signing secret if needed. A running gateway must restart to use the new credentials.',
    ['dashboard', 'password'],
  ],
  ['telemetry', 'Telemetry', 'Review and change telemetry preferences.', ['setup', 'telemetry']],
  ['chat', 'Interactive chat', 'Open a separate session in the full Hermes terminal client.', ['--tui']],
  [
    'resume',
    'Resume this conversation',
    'Open the current saved chat in the full Hermes terminal client.',
    ['--tui', '--resume'],
  ],
  ['version', 'Hermes version', 'Check the installed client and runtime.', ['--version']],
] as const
export type Wizard = (typeof wizards)[number][0]
export type TerminalOpen = {
  profile: string
  id: string
  wizard: Wizard
  target?: string
  rows: number
  cols: number
}
export type TerminalInput = { id: string } & ({ data: string } | { rows: number; cols: number })
export type TerminalOutput = { id: string } & ({ data: Uint8Array } | { exit: number })
export type HelpIndex = { text: string; topics: { name: string; summary: string }[] }

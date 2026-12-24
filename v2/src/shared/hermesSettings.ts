import type { AgentField } from './agent'

/** Names and help for settings whose key alone says little. A setting shows only when the gateway reports it. */
export const settingNames: Record<string, string> = {
  'compression.prepare_ahead': 'Prepare compaction ahead',
  'compression.codex_responses_native': 'Codex compaction',
  'compression.codex_app_server_auto': 'Codex app-server compaction',
  'agent.offline_wait_minutes': 'Wait when offline',
  'plugins.system_prompt_sections_max_chars': 'Plugin instructions limit',
  'webapp.isolate_listener': 'Separate web app listener',
  'lsp.enabled': 'Language servers',
}
export const settingHelp: Record<string, string> = {
  'compression.prepare_ahead':
    'Write the next summary in the background as a chat nears its limit. Off writes it when compaction runs.',
  'compression.codex_responses_native':
    'Automatic lets Codex compact chats on a ChatGPT subscription. On also covers other supported routes. Off keeps Hermes summaries.',
  'compression.codex_app_server_auto':
    'Codex decides when to compact, Hermes uses its own threshold, or Off never compacts automatically.',
  'agent.offline_wait_minutes':
    'Minutes to wait when this Hermes computer cannot reach the provider, then continue. 0 turns this off.',
  'plugins.system_prompt_sections_max_chars':
    'Characters all plugins may add to a Bot’s instructions. 0 uses the same limit as a file such as AGENTS.md.',
  'webapp.isolate_listener':
    'Accept web app connections in a separate process that can restart on its own. Linux only, on 127.0.0.1.',
  'lsp.enabled': 'Check code while the Bot edits it. This uses more memory on the Hermes computer.',
}
const choices: Record<string, Record<string, string>> = {
  'compression.codex_responses_native': { auto: 'Automatic', on: 'On', off: 'Off' },
  'compression.codex_app_server_auto': { native: 'Codex decides', hermes: 'Hermes threshold', off: 'Off' },
}
export const settingChoice = (field: Pick<AgentField, 'key'>, value: string): string | undefined =>
  Object.hasOwn(choices, field.key) ? choices[field.key][value] : undefined

# Which Grok Bot settings still belong in HQ Bot?

**Mac desktop review · December 13, 2026**

All seven original HQ Bot tab names also appear in Grok Bot 1.7.0. The clearest unnecessary carryover is **Show suggestions**. It replaces two useful shortcuts with fixed questions. The most consequential problems are inaccurate status labels and controls shown where the selected gateway cannot perform the action.

## Changes since the review

The observations and recommendations below describe the original review. The desktop build now includes these changes.

- **Activity** opens Jobs and Chat history directly for the current Bot. The suggestions switch and both fixed questions are gone. Older backups keep their supported preferences and pins.
- **Usage** shows provider-reported details. A provider that only reports availability no longer produces an “Active” label. “Billing” still finds this page.
- **Skills** uses one switch in the detail view and names the affected Bot. Disabled skills no longer offer to start a draft.
- The [Mac settings navigation](../src/components/agent/SettingsFinder.tsx) follows HQ’s search and gateway layout. Controls share search terms with ⌘ K. Each result keeps the selected Bot or identifies a local setting.
- **Chat & browser** groups reactions, tool calls, result cards and link handling. **Appearance** owns visual styling, and **Typing & shortcuts** owns sending and new-chat behavior.
- **General** leads with the active gateway, saved connections and Add gateway. The [window tests](../tests/settings-navigation-workspace.spec.ts) cover switching with independent drafts. Local identity and the optional companion window have their own sections. Graphics acceleration reads the app’s startup setting and changes are reflected across windows. Alerts, spelling, completed tool steps, backup scope and About labels are more explicit.
- **Remote gateways** keep profile and service actions that the desktop can perform remotely. The [availability rules](../src/shared/availability.ts) filter local-only work and configuration routes. Voice playback stays available. Recording is blocked before microphone access.
- [Settings tests](../tests/settings-workspace.spec.ts), [skill tests](../tests/skills.spec.ts), [Activity tests](../tests/inspector.spec.ts) and [gateway checks](../tests/remote-gateways.spec.ts) cover these cases with fictional profiles.

## Original audit

## How two settings windows appeared

1. The first app checkpoint, `73b143e`, explicitly names Grok Bot as the layout and interaction reference in `README.md`, lines 5 and 67. Its `src/components/Search.tsx`, lines 23–31, lists the seven tabs below. The initial editor already used Hermes for capabilities such as tools and usage. Bot-specific links also existed in `Manage.tsx`.
2. Checkpoint `3067b78` adds a second window titled **Hermes Agent** with a profile picker, schema editor and a link back to **HQ Bot settings**. See `src/components/agent/AgentHub.tsx`, lines 148–228, in that checkpoint. This layered Hermes administration over the earlier navigation.
3. The [current navigation](../src/components/agent/AgentHub.tsx) puts both scopes in Settings. The gear opens General. The sliders and ⇧⌘, open Advanced settings. Both target the same window. The limited offline recovery view still works without a gateway.

The comparison uses the installed Grok Bot’s bundled English interface labels, the two historical HQ Bot checkpoints, the current renderer and Electron handlers, and a disposable gateway. Matching labels establish a design reference. They cannot establish who authored a particular implementation. No personal conversation, account, API key, live meeting or paid service was used.

## What actually happened in the test app

| Test with a fictional Bot | Observed result | Recommended change |
| --- | --- | --- |
| Start a draft, then click **Add to meeting** | HQ Bot appended a question about calendar access. No prompt was sent and no meeting operation was requested. | Remove the action from Activity. A useful question could be an optional prompt in the library. |
| Compare Activity before and after **Hide** in Suggested | Jobs and Chat history went from zero links each to one each. The scheduling suggestion only writes a question. | Keep both links visible. Retire the suggestions switch and tolerate its old backup key. |
| Open the disabled **calendar** skill | Two switches both reported off. The detail still said “Enabled in the Jasper profile.” | Keep one switch. Show its actual state and the target Bot. |
| Return only `available: true` for usage, with no plan name or status | The plan row displayed **Active**. This response is valid under the [usage contract](../vendor/hermes/billing-types.ts). | Rename the destination **Usage**. Only show plan, allowance, renewal and cost when reported. Never infer a subscription from availability. Keep “billing” as a search term. |
| Run without the native HQ Workspace companion | Gateways was absent from General and present in More. | Keep Gateways available independently. Label the optional companion’s settings as a separate window. |
| Change the Settings target from Jasper to Atlas with a draft open | Jasper’s chat token counts disappeared from Atlas’s usage. The voice and permissions followed Atlas. Closing returned to Jasper’s unchanged draft. | Keep that boundary. [Regression test](../tests/settings-workspace.spec.ts) |

These checks used the [Electron fixture](../tests/support/fixture.ts). The first five describe issues reproduced in the reviewed build. The remote availability findings below come from the desktop code. They do not claim a production gateway trial.

**Verification note.** The [keyring and channel test](../tests/agent.spec.ts) passed once, then timed out on subsequent runs. A separate run with longer test waits verified the disposable key was saved and removed. Opening the Telegram field reached the correct **Channels & pairing** page, where the local Hermes helper timed out loading the catalog. After the cleanup, the unchanged desktop build passed the same test with extra time in the test runner. The fixture reached the channel review and discarded the edit. Catalog loading still timed out in other runs. No live channel was configured. The [search regression test](../tests/settings-search.spec.ts) passed after separating pointer hover from keyboard selection, so Return on “cron jobs” opens Jobs even when the pointer is over the advanced search link.

## Every original tab

| Original HQ Bot tab | What the port actually provided | Decision for Hermes |
| --- | --- | --- |
| General | Local name and avatar, theme, accent, date language, compact sidebar, suggestions, tool steps, spelling, send shortcut, shortcut help, microphone, graphics acceleration, restart and time zone. | Keep ordinary desktop controls. Label the local profile clearly. Retire suggestions. Put graphics acceleration under troubleshooting and share its true state across windows. |
| Texting | Desktop alerts, preview text, channel status and a setup command, Mac voice and speed. | The name suggested phone messaging. Keep Notifications, Voice & microphone, and Channels & pairing separate. A connected channel is a Hermes service. |
| Computer | The selected Bot’s display status, refresh, live viewing, conditional wake/stop and setup help. | Keep with the Bot’s activity. Only expose supported actions. This is an operational tool, so it no longer needs a Settings tab. |
| Permissions | Toolset and MCP server switches plus app and skill shortcuts. | Keep **Tools & permissions**. Changes affect a Hermes profile immediately. Distinguish account links from Bot access and from macOS permissions. |
| Vault | Available sources, lock status, search and item metadata. | Keep when the gateway supports it. Differentiate vault items from local environment keys. An empty or unavailable vault should not imply the Bot can access a password manager. |
| Usage & billing | Chat model, input/output/total tokens, API calls, optional cost, plan bars and renewal. | Keep actual usage and provider-supplied allowances. There is no HQ Bot checkout or payment-method editor here. Drop the unconditional account and plan claim. |
| Updates | Installed HQ Bot, Hermes and macOS versions, refresh, copy details and keyboard help. | **About HQ Bot** is accurate. Refreshing version details does not install software. Remove source rebuild instructions in a packaged build. |

The old footer’s **New group chat** belongs with conversation creation. Bot identity, default model, instructions, connected apps, skills, Jobs and chat history were reachable from the original Bot settings too. Today [Bot Info](../src/components/Manage.tsx) links to the same editors or work views. The former Routines modal has no remaining opener. Retain the Jobs workspace and old search terms.

## The 18 destinations in the unified build

| Scope | Page | Keep, change or limit |
| --- | --- | --- |
| This Mac | General | Keep local identity and date display. Label the local profile separately from gateway sign-in. Explain that time zone changes display, while Hermes owns job schedules. Separate graphics troubleshooting and companion settings. |
| This Mac | Appearance | Keep theme, accent, compact sidebar and tool display. Remove the suggested prompt switch. Describe completed steps as a display preference. |
| This Mac | Typing & shortcuts | Keep send behavior and keyboard help. Spelling applies to the composer. Bot instructions have their own spellcheck. |
| This Mac | Notifications | Keep alerts and privacy controls. “Show notification previews” also covers task and job text. |
| This Mac | Voice & microphone | Keep local read-aloud, speed and voice per Bot. Only offer dictation and two-way voice where transcription works. Distinguish Mac speech from Hermes speech providers. |
| This Mac | Backup & recovery | Say “Back up appearance, layout and pins.” It does not back up Hermes, accounts or chat history. Keep unconfirmed sends here. Prompt library is already accessible from the composer and search. |
| This Mac | About HQ Bot | Keep app and system versions. Suppress unsupported local gateway calls remotely. Show unavailable information honestly. |
| Bot | Profile & instructions | Keep identity and reviewed SOUL.md updates. Use the same editor and conflict check from Bot Info. |
| Bot | Model & reasoning | Keep as the direct route into profile defaults. The composer changes just the current chat. Provider credentials belong under Models & providers. |
| Bot | Tools & permissions | Keep the profile switches. Show which Bot is affected before a group chat falls back to the default profile. |
| Bot | Memory settings | Keep memory behavior here. Read or edit remembered content from **More → Memory**. |
| Bot | Advanced settings | Retain installed Hermes options for local profiles. Expose uncommon command-line and provider settings through search and categories. Clearly identify settings that affect other Hermes clients. |
| Hermes services | Models & providers | Keep provider accounts, endpoints and fallbacks. Link to the one model editor and label chat versus Bot scope. |
| Hermes services | Apps & extensions | Separate account connections from installed plugins and per-Bot skills. Consolidate duplicate switches. Keep links to profile access where they help. |
| Hermes services | Channels & pairing | Keep platform setup, pairing, routes and webhooks. Make the native editor primary. Put wizard and command-copy alternatives under advanced setup. |
| Hermes services | Vault & keys | Keep separate capabilities for vault metadata and local key management. Gate each independently. |
| Hermes services | Usage & plan | Use **Usage**. Display the provider’s plan only when known. Route usage and billing aliases to this page. Keep local historical analytics distinct from current-chat counts. |
| Hermes services | System & setup | Keep diagnostics, setup, logs and console where supported. Remove redundant links to Usage and Vault if the sidebar already shows them. |

## All original saved preferences

The first checkpoint defines **31** keys in `src/store.ts`, lines 44–76. At review time all 31 appeared in the [Preferences type](../src/store.ts). The cleanup retired `showSuggestions` and moved the graphics setting to the app host. These include internal state that people never configure directly. Removing a visible menu item does not justify deleting stored data.

| Original keys | Actual use and recommendation |
| --- | --- |
| `displayName`, `avatar` | Local identity in [Profile](../src/components/Details.tsx). Gateway names can override the footer label. Keep both and clarify scope. |
| `theme`, `accent`, `compact`, `inspector`, `sidebarWidth`, `infoWidth` | [Desktop layout](../src/main.tsx), color and pane state. Keep. |
| `showSuggestions` | [Activity](../src/components/Inspector.tsx) trades real links for fixed prompts. Retire the UI. Ignore legacy values safely on [backup import](../src/shared/backup.ts). |
| `showSteps` | [Chat](../src/components/Chat.tsx) controls inline visibility. Inspector keeps the independent tool record. Keep. |
| `spellcheck`, `commandSend` | [Composer](../src/components/Composer.tsx) spelling and Return behavior. Keep. |
| `microphone`, `voice`, `speed`, `voices` | [Recording and playback](../src/voice.ts). The single voice and speed are fallbacks for missing per-Bot entries. Do not delete them during migration. |
| `hardware` | Electron uses one [app-wide startup flag](../electron/main.ts), while renderer preferences can vary by gateway partition. Read the actual flag in every window. |
| `notifications`, `showBody`, `muted` | Message alerts and per-Bot muting. Also verify [job deliveries](../src/deliveries.ts) and [task reminders](../src/components/TaskReminders.tsx). Keep. |
| `language`, `timezone` | Display dates and times in chat, sessions and work views. Keep. |
| `collapsed`, `pinned`, `sections`, `rowOrder` | [Bot list](../src/components/Sidebar.tsx) organization. Keep distinct from work destination pins. |
| `seen`, `unread`, `last` | Read markers and reopening the correct Bot. Preserve. |
| `replyLinks`, `favorites` | [Message actions](../src/components/Message.tsx), linked replies and Library. Preserve. |

Ten keys arrived later. `inboxAlerts`, `browserWidth`, `snippets`, `hiddenArtifacts`, `nativePins`, `workspacePins`, `tilePreviews`, `tilePage`, `toolLayout` and `keepSteps` support additional HQ features. They were absent from the original port.

## What belongs to Hermes

- [Advanced settings](../electron/agent.py) loads the installed Hermes schema and normalized defaults, with a compatibility entry for reasoning effort. The fixture showed **965** fields for this installation. That count varies by Hermes version. The directory is generated from Hermes. Individual provider fields were not all exercised.
- The [100-row HQ settings comparison](hq-settings.csv) includes seven optional `tts.xai.*` fields. [Model recognition](../src/shared/header-model.ts) also recognizes Grok. These support provider choice. I found no mandatory Grok login, Grok payment flow, Grok updater or Grok-hosted workspace in the desktop settings paths.
- [Bot instructions](../src/components/BotInstructions.tsx) save against the original profile revision. [Capabilities and skills](../src/components/Apps.tsx) use profile configuration, while connectors use an account owner. [Usage and Vault](../src/components/Settings.tsx) read gateway data. These are genuine Hermes integrations.
- The [Electron dispatcher](../electron/main.ts) blocks local agent operations, gateway diagnostics, terminal sessions, transcription, live screen opening and local-folder opening in remote windows. Check capabilities before offering those actions, especially before [microphone capture](../src/voice.ts). Retain remote-capable profile and gateway operations. This is a compatibility issue in the reviewed build, with no evidence that Grok caused it.

## Recommended order

1. Correct inaccurate state first. Test a disabled skill and a provider that returns usage with no plan. Verify the selected Bot before every change. Block unsupported remote actions before recording or displaying an editor.
2. Remove the two prompts from Activity and keep Jobs and Chat history available. Preserve old search aliases and import compatibility. Do not reset pins, drafts, profile revisions or notification privacy.
3. Reduce duplicate links and clarify local profile, backup, speech, usage and version labels. Retest local, remote, offline and companion-free configurations in both appearances and at 520 × 500.

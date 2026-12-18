# Mac Shortcuts and Share

## Move a saved v1 action to v2

Keep v1 and the original shortcut available. In Shortcuts, duplicate the workflow and edit only the copy. Leave triggers disconnected while testing. For a workflow that sends messages or affects another service, test the replacement action alone first.

| Saved action in v1 | Action to add from the v2 app | Expected result |
| --- | --- | --- |
| Open Bot (`DispatchOpenBotIntent`) | Open Bot Chat (`OpenBotChatIntent`) | Open the selected Bot’s chat. |
| Send a Memo to Bot (`DispatchMemoIntent`) | Record Voice Memo (`RecordVoiceNoteIntent`) | Start a voice memo for review. Discard the test recording. |

1. In v1, verify which gateway, account and Bot handle the saved action used. If you cannot verify the destination, stop. A display name can belong to several Bots.
2. Verify the same account in v2 and bring its gateway window to the front. In the copy, remove each old action and put one replacement in its place. Choose **HQ 2 Preview**, **HQ Bot 2 Local** or **HQ Bot**, whichever v2 build you use. The old titles are search keywords for the replacements.
3. Click **Bot** in each new action and select the entry with the right gateway and `@handle`. Choose explicitly even if the preferred Bot happens to match. Leaving the field empty allows the Mac’s **Bot for Apple Shortcuts** preference or a prompt. If the entry is missing or ambiguous, stop and check the signed-in account.
4. Run the replacement by itself. Check that Open Bot Chat opens the expected conversation without sending anything. For Record Voice Memo, check the Bot, stop the recording, review it and choose **Discard**. Reconnect other steps and variables only after verification. Point each trigger at just one workflow.

### Why the Bot needs to be chosen again

The native source at `96104dafcd` keeps two hidden actions in `App/Intents/LegacyIntents.swift`. Each requires a `bot` parameter of type `DispatchBotEntity`. Its ID is `<sign-in UUID>:bot:ios-direct::<handle>`. The original sign-in epoch, account digest and roster live separately in v1. A name or handle alone cannot establish that binding.

For DEC02, the supported route is explicit reselection. The original app (`com.charlesmcdowell.dispatch`) and native variant (`com.charlesmcdowell.hermeshq.native`) have separate identities from preview (`com.hqbot.preview2.mac`), local (`com.hqbot.local2.mac`) and desktop (`com.hqbot.desktop`). V2 neither imports sign-ins nor edits workflows. Its [entity query](../../electron/mac/MacShortcuts.swift) requires one exact current ID for a saved Bot. The [desktop broker](../../electron/macShortcuts.ts) checks the gateway, account, entity kind and profile generation. It ignores repeat deliveries of the same ticket through its deadline, including after rejection or cancellation. Two actions or two triggers can still create separate tickets.

## Routes on Mac

| Starting point | Destination | Clicks |
| --- | --- | --- |
| Shortcuts editor, configured action | Run | 1, plus any system authentication |
| Chat | Bot row | 1 |
| Chat | Composer **+ → Voice memo** | 2 |
| Chat | **More → Favorites**, **Tasks** or **Jobs** | 2, or 1 from a visible pin |
| Chat | **Settings → Typing & shortcuts** | 2, or 3 with **Settings navigation** in a compact window |
| Source app with a visible Share button | **Share → HQ → Continue → Bot picker → Bot → Open draft** | 6 on the current gateway with the default destination |

Share stages an unsent draft. Choosing a different gateway or a new chat adds steps. Keep an existing draft by choosing a different destination or cancelling. Siri invocation and the system’s Share menu depend on the installation.

## Reproduce the local checks

The [synthetic fixture](../../tests/mac/ShortcutsV1.json) describes the saved v1 parameters and separate sign-in data. It contains no exported workflow. Both Bots were named Jasper. Their handles were `@atlas` and `@tulip`. The [migration test](../../tests/mac-shortcuts.spec.ts) uses a different Jasper as the preferred Bot and opens local and Studio windows with matching handles. It exercises the Swift picker, saved-ID lookup and both `perform()` calls through a private inbox and a test adapter into Electron. It checks rejection of stale and foreign choices, one recording for review, intact drafts and zero sends or uploads.

On a Mac with Xcode, Node 24 and locked dependencies, run the migration checks from the project root.

```sh
node_modules/.bin/tsx --test tests/mac-shortcuts-native.test.ts tests/mac-shortcuts.test.ts
npm run build
node_modules/.bin/playwright test tests/mac-shortcuts.spec.ts --workers=1 --grep 'Saved v1 Open Bot'
```

### Other Mac integration checks

Run on a Mac with Xcode and this project’s locked dependencies. The native test runs the ten Swift `perform()` implementations against a private inbox, the desktop broker and a fictional window. The window supplies synthetic results. It never dispatches to a live Bot, scheduler or microphone.

```sh
node_modules/.bin/tsx --test tests/mac-native.test.ts tests/mac-shortcuts-native.test.ts tests/mac-shortcuts.test.ts tests/mac-share.test.ts
```

After a desktop build, the following selection uses fictional Electron data and a synthetic microphone. The task and job cases need the disposable Hermes fixture. The Share review covers the keyboard, both appearances and reduced motion at 520 × 500.

```sh
node_modules/.bin/playwright test tests/mac-share.spec.ts tests/mac-shortcuts.spec.ts --workers=1 --grep 'Mac shares preserve|Native Share keeps|New Chat refuses|Voice shortcuts use|Add, Get and Complete|Run Job uses|Apple Shortcuts prefers'
```

The [metadata verifier](../../scripts/check-mac-shortcuts.swift) checks the ten exact discoverable types, authentication and one provider entry per action. Each legacy keyword must identify one foreground replacement with its expected title, Bot parameter and persistent entity query. On macOS 26.4.1 with Xcode 27.2 the processor extracted 26 phrases and three entity queries for each v2 bundle ID. These checks did not install or register the app.

## Integrated checks

The [desktop receiver](../../electron/macShare.ts) rejects concurrent and repeated delivery of the same ticket during the review interval. Removing the destination gateway cancels an import that is still unpacking. [Receiver tests](../../tests/mac-share.test.ts) cover cancellation, review and cleanup. The local copy is discarded when the share is cancelled.

The [local scheduler](../../electron/jobs.py) now preserves a paused schedule during Run Job. A paused job needs a live scheduler that can run it immediately. Without one the action reports that it cannot run the job. The [isolated scheduler test](../../scripts/check-hermes-scheduler.ts) ran a real disposable job, verified its reply and paused state, resumed it and verified a second run. The [remote scheduler](../../electron/remoteJobs.ts) checks that the same job is still paused after triggering it, including when a response is lost. [Remote tests](../../tests/remote-jobs.test.ts) use a controlled service.

## What remains on the release candidate

- **OS04** requires opening the signed extension from Finder, Safari and a text selection with HQ running and quit. Check real provider lifetimes, receipt, cancellation, duplicate delivery, a locked account and sign-out during import.
- **DEC02** still needs macOS to open a disposable workflow saved by v1 with both apps installed. Record which bundle each original action resolves to, or whether it is unavailable. In a duplicate, replace both actions as above, save, reopen and test each separately with v2 running and quit. Switch accounts and remove a test Bot. Verify that a stale selection stops or asks for a new choice, even with a default configured. Confirm one execution per Run. Fixtures cannot establish cross-bundle resolution or how Shortcuts restores missing parameters.
- **OS05 and QA06** cover system search, picker presentation, Siri recognition, locked-device authentication, foreground focus and real microphone authorization on the installed candidate. Use isolated accounts and disposable data.
- **Remote schedules** need a live remote account with a disposable job. Check the schedule on the host after Run Job, including after a lost connection.

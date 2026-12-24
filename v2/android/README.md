# HQ Bot for Android

This is the Android client for HQ 2. Open this directory as a separate Gradle project. The app uses Kotlin, Jetpack Compose and Android platform services. The default build runs without a Node installation, Xcode, Firebase configuration or a local copy of the iOS project.

## Run it

Use JDK 17, the Android SDK Platform 36, Build Tools 35.0.0 and Android platform-tools. Set `ANDROID_HOME` or put `sdk.dir` in your local `local.properties`. The checked-in Gradle 8.13 wrapper verifies the distribution checksum. The minimum supported API level is 26. The debug application ID is `com.hqbot.android.debug`. The release ID is `com.hqbot.android`. Release signing is external.

```sh
cd v2/android
./gradlew :app:assembleDebug
adb -s "$SERIAL" install -r app/build/outputs/apk/debug/app-debug.apk
```

For a smaller, optimized build, run `./gradlew :app:assemblePreview` and install `app/build/outputs/apk/preview/app-preview.apk`. **HQ Bot Preview** uses the ID `com.hqbot.android.preview` and your local development certificate. It can coexist with the debug app. Install updates from the same signing environment to retain the preview’s local data. Keep production signing separate.

Select the intended emulator or test device using `SERIAL`. On first launch choose **Try a sample workspace**, then **Otto**. The five sample Bots and their messages are fictional. You can exercise the composer, receive a simulated response, or leave a draft while visiting another tab. Sample state is temporary. A real connection requires a compatible Hermes dashboard or OpenClaw gateway. Your gateway determines which operations and access scopes are available.

## Find your way around

- The default phone tabs are Bots, Sessions, Jobs and More. A visible pin opens in one tap. The navigation rail uses the same saved choices on a wide screen.
- For numbers instead of blue dots, open **More → Settings → Edit Tabs** and turn on **Always Show Counts**. This choice stays on the device. An orange number counts conversations waiting for you, including muted ones. The visible number stops at 99+ and accessibility services get the full count.
- Each tap plays the selected tab’s animation once. **Reduce Motion** and Android’s system setting for disabling animations keep the icons still.
- Open work such as Tasks, Files, Tiles or Status & Maintenance from More in two taps. Tap a project through Sessions → Projects, then choose the project.
- In More, swipe a page toward the leading edge to reveal Pin or Unpin. A full swipe applies it. You can also hold the page, use the accessibility action, or use the view menu in Tasks, Goals, Kanban and Jobs. Undo restores the previous layout if no intervening edit changed it.
- With multiple saved gateways, tap the title on Bots, Sessions or More to switch accounts. A checkmark marks the current gateway. Drafts stay with the original gateway, Bot and chat.
- Open configuration such as Appearance, Notifications or Billing in three taps from More → Settings. Details stay with their owner. For example, App Icon takes one additional tap in Appearance.
- Search from More for destinations, settings, Bots, projects and conversations. Hardware keyboard shortcuts include Ctrl+K for search. Settings that change the current Bot show which Bot is selected.
- To change one Bot’s default, tap the chat title → Brain → Default model. Browse one provider or search across providers by name, alias or model ID. Review the exact ID before saving. Existing chat overrides stay in place. Reasoning effort opens from the same Brain tab.
- Open **Home screen widgets** from Settings search. Choose a task view or a previously approved Tile and review what the launcher will display. Hiding a preview clears its content. A widget on the home screen can be seen by anyone using the device.
- To change a Bot’s browser, tap the chat title → Profile and Window. Open More → Settings → Browser settings for the shared default and exceptions.
- Use More → Settings → Messaging to set up and test a channel. If the gateway requires a restart after saving, open Gateway maintenance and review the impact first.
- After signing into Hermes, review device access, optional shared settings and Android alerts before enabling them. See [gateway alerts](gateway/README.md) for the separate delivery component.

### Try the new workflows

- Hold the waveform for **Voice options**. You can change the current Bot’s voice model, enable Read Replies Aloud on this device, dictate or open Voice settings. Choose **+ → Talk with** to reach the same call controls while drafting.
- **More → Settings → Voice & calls → Send Memo on Release** is off by default. Turn it on to send a held memo when the recorder shows the recipient in an idle, saved Hermes chat. A draft, a locked take, a brief recording or a changed conversation still needs review. Try it with Otto in the sample workspace first.
- In a supported Bot chat, tap the waveform beside an empty message to open Voice call. With a draft in progress, use the phone button at the top. Tap the mic to dictate. Hold the mic to record a voice memo, then release to review, slide left to cancel or slide up to record hands-free. First use requires an explicit Record tap and Android permission. **Add to draft** keeps the recording local until you send the message. The same recorder opens through **+ → Voice memo** without a gesture.
- Before starting a standard call, turn on **Keep talking in the background** to keep Mute and End available outside HQ. On supported Android 16 systems, HQ also requests a Live Update for the call when allowed. The notification hides the Bot, conversation and transcript. Message alerts use regular notifications.
- In a conversation, choose **Voice call → GPT-Live**. By default a request for help ends the call and opens a phrase for review. Select **Review Bot requests during the call** to edit and send individual requests without leaving the call. The reply belongs to that conversation and may be spoken by OpenAI. Reconnecting leaves previous requests alone. **Try a sample without audio** works without a microphone or an account.
- In a sample conversation, try `/shopping`, `/orders`, `/flights` and `/hotels`. Open a card, choose an option and review the recipient, exact message and price. Preparing a draft leaves it unsent. A direct request requires its own confirmation. In a real account, this can ask the Bot to place an order or change a reservation. A message receipt alone does not confirm a purchase. Eligible orders have a separate choice to open Link or PayPal.
- In **More → Settings → Notifications**, opt into gateway alerts for the Bots you select. **Follow alerts for an hour** keeps a visible, stoppable Android notification while waiting for changes on a compatible gateway. The regular background check can run later than scheduled. Timely delivery with the app closed requires the optional push configuration.

### Plugin pages

Open an installed page from **More → page name**, a saved pin or search. For matching plugins, use the native reader or select **Open dashboard**. Check the plugin name and Bot first. Android uses the bundled HQ plugin SDK and a new WebView origin on each opening. The app routes SDK reads to the selected plugin and Bot. A separate Android confirmation shows each proposed change. Closing the dashboard discards its local page state.

The interactive view expects a self-contained JavaScript bundle, optional stylesheet and the HQ plugin SDK. It supports JSON requests. Dashboards requiring direct network access, separately hosted assets, file uploads, forms that leave the page or browser storage need the full gateway dashboard. Android System WebView must support web message listeners.

## Check a change

The [Android workflow map](WORKFLOWS.md) connects the iPhone and iPad acceptance list to Android screens and device tests. Use `python3 scripts/workflows.py` to check the selections or supply area numbers to select a smaller test run.

```sh
./gradlew :app:testDebugUnitTest :app:lintDebug
./gradlew :app:assembleDebug :app:assembleDebugAndroidTest
```

Run the following only on a disposable emulator set up for these tests. The UI suite uses the sample workspace and local test gateways. It exercises notifications, launcher aliases and clipboard handling. Use a clean debug installation with no real accounts. Leave the emulator unlocked. On API 33 or later grant the notification permission to exercise those checks.

```sh
adb -s "$SERIAL" install -r -t app/build/outputs/apk/debug/app-debug.apk
adb -s "$SERIAL" install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s "$SERIAL" shell pm grant com.hqbot.android.debug android.permission.POST_NOTIFICATIONS
adb -s "$SERIAL" shell am instrument -w \
  -e fixtureClipboard true -e fixtureLauncher true -e screens true \
  com.hqbot.android.debug.test/androidx.test.runner.AndroidJUnitRunner
```

With `screens` enabled, sample screenshots are written under the debug app’s `cache/fixture-*.png`. Inspect only the fictional fixture screenshots. Android WebView tests that require isolated profiles need a system WebView with multi-profile support. Build and run with `-PhqFirebase=true` only when testing the optional notification transport.

For a repeatable run, use an ARM64 Mac or x86-64 host with a matching default system image, current platform-tools and an emulator that supports the Pixel 8 profile. Run from this directory after building the APKs. Each command creates its own empty emulator, checks its identity and private ADB server, and removes that emulator when done. The rear lens is synthetic and host audio is disabled.

```sh
python3 -B scripts/emulator_test.py --api 36 -- \
  python3 -B scripts/device_workflows.py --output build/matrix-36 --capture
python3 -B scripts/emulator_test.py --api 36 -- \
  python3 -B scripts/check_device_permissions.py
python3 -B scripts/emulator_test.py --api 36 -- \
  bash scripts/check-upgrade.sh /absolute/path/to/earlier-debug.apk
```

The workflow runner requires a new output directory. Its `results.json` records both APK hashes, motion settings, each method result and incomplete batches. Use `device_workflows.py 6` for Tasks or `--shards 3 --shard 1` for the first of three disjoint sets. Use a separate emulator and output directory for each set. Add `--reduce-motion` to test with system animations off. Audit those runs separately. The permission check exercises actual launcher changes and ongoing call controls using simulated call state. The upgrade rehearsal needs a previous debug APK signed by the same development certificate.

On Android 15 and 16 the permission check also exercises the lock screen and the system launcher. It uses the stock English emulator image. Its widget test supplies fictional content directly to the widget provider, confirms each pin in the launcher, follows the displayed item into HQ and checks removal of the preview. These operations require the disposable emulator and its private ADB server.

### Check the optimized preview

Build the preview first. Select a disposable emulator using `ANDROID_SERIAL`, then run `python3 scripts/check-preview.py`. The check verifies the package, signature and alignment, launches the optimized app, opens Tasks and sends a sample message to Otto. It refuses an existing preview installation. It removes the copy it installed when finished.

Set `HQ_PREVIEW_REVIEWS=1` to also hold and release the composer mic, review and discard a sample memo, review a GPT-Live request, read the Bot's sample reply and rehearse a Link approval from the same chat. These checks run through the installed app's visible controls. They use the fictional workspace without microphone access, a live provider or a payment account.

### Package an internal build

```sh
python3 -B scripts/package_release.py internal --code 3 --version 2.0.0
HQ_CHECK_INTERNAL=1 HQ_PREVIEW_MEASURE=1 python3 -B scripts/emulator_test.py --api 36 -- \
  python3 -B scripts/check-preview.py
```

The packager writes a signed, optimized APK, an Android App Bundle and `build.json` under `build/distributions/internal/`. The package ID is `com.hqbot.android.internal`. Its private test certificate is created once in `~/.local/share/hq-bot/internal-signing/` for the build user. Use that same private build environment for updates. The manifest check verifies the ID, version, API levels and absence of debug access. The script verifies the APK signer, 16 KB zip alignment and the bundle signature. Nothing is uploaded.

For a production build, use `release` and a fresh version code. Set `HQ_ANDROID_KEYSTORE`, `HQ_ANDROID_STORE_PASS_FILE` and `HQ_ANDROID_KEY_ALIAS` in the signing environment. Set `HQ_ANDROID_KEY_PASS_FILE` for a distinct key password, and `HQ_ANDROID_CERT_SHA256` to verify the expected signing certificate. The keystore and password files must be private to the owner and outside all checkouts. Production packaging does not create a key.

To include Firebase, pass `--firebase` with the external path of a matching Android `google-services.json`. Internal and production variants need registrations for their respective package IDs. This is client configuration only. Keep the server credential on the gateway as described in [gateway alerts](gateway/README.md).

### Compare with the native gateway fixtures

From this directory on the Android worker, run `python3 -B gateway/check_native.py` in a virtual environment with `cryptography`. This requires the worker's isolated Android environment, the native Git objects pinned by the workspace script, and the iOS fixtures in this same checkout. The test builds a separate temporary APK with a loopback-only test certificate. It uses the iPhone simulator's Hermes and OpenClaw data, then removes its package. For the separate notification service, see [gateway checks](gateway/README.md).

Repeat the shared login and draft checks across the default phone, a 320 dp handset with 130% text, and a tablet in both orientations. The compact case also enables increased contrast, reduced transparency and reduced motion. The 744 × 1133 dp portrait case checks bottom tabs and a single chat pane. The 1133 × 744 dp landscape case checks the rail and the directory beside the composer. `HQ_COMPARE_UI=1` exports fictional screenshots to `build/shared-reference` in both appearances.

```sh
for layout in phone compact portrait tablet; do
  HQ_COMPARE_UI=1 python3 -B scripts/emulator_test.py --api 36 --display "$layout" -- \
    python3 -B gateway/check_native.py || exit 1
done
```

On a Mac with the HQ 2 simulator preview and its Xcode test dependencies, set `HQ_SIM_APP` to the absolute path of the preview application. Run `python3 -B scripts/emulator_test.py --api 36 -- python3 -B gateway/check_handoff.py` to send one fictional message on Android, respond on an independent Apple simulator, then reopen Android. Each client also creates a shared task and leaves a private draft. The test checks delivery order, conversation ownership, draft separation, searching for each other’s task and duplicate records. Set `HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro` to repeat with an iPad.

Set `HQ_COMPARE_UI=1` on the same handoff command to export the two fictional conversations and two task searches to `build/shared-handoff/`. Save the phone and tablet runs separately. The export runs only after both clients have completed the transfer and the gateway has confirmed the two messages.

## Code map

All Kotlin paths below are relative to [the Android package](app/src/main/java/com/hqbot/android).

| Start here | Responsibility |
| --- | --- |
| `MainActivity.kt`, `Home.kt`, `Navigation.kt`, `SettingLinks.kt` | Entry points, back stacks, pins, availability and search |
| `HqModel.kt`, `Vault.kt`, `AttachmentStore.kt`, `DemoStore.kt` | Account lifetime, local persistence, draft ownership and sample isolation |
| `GatewayHttp.kt`, `SshTunnel.kt`, `HermesSocket.kt`, `HermesGateway.kt` | Sign-in, HTTP, SSH, Bot-scoped requests and session events |
| `ClawGateway.kt`, `claw/`, `clawpages/`, `clawinfo/` | OpenClaw pairing, advertised methods and workspace pages |
| `Conversation.kt`, `ChatEvents.kt`, `TurnDelivery.kt`, `ChatDecisions.kt` | Composer, streaming, replies, queued work and decisions |
| `GatewayPages.kt`, `ProfileTools.kt` | Work, settings, tools and the active Bot binding |
| `DemoGateway.kt`, `DemoReplies.kt` | Local workspace and interactive examples |

The iOS reference comes from the commit in [workspace.py](../scripts/workspace.py) and HQ 2’s [native patches](../native). Use [the iOS workflow list](../docs/ios-rebuild.csv) and [delivery scenarios](../docs/hq-delivery.csv) to check behavior. An implemented screen alone does not establish equivalent live service behavior.

## Rebuild shared assets

Regenerate only the outputs affected by a source change. Run the Node commands in `v2` with its npm dependencies installed. The Swift exporters need a Mac and the pinned native source. They read committed objects.

```sh
node --import tsx android/scripts/assets.mjs
node --import tsx android/scripts/dock.mjs
node android/scripts/launcher.mjs
node android/scripts/portraits.mjs
node android/scripts/project-icons.mjs
node android/scripts/themes.mjs
node android/scripts/tile-catalog.mjs
cd android
python3 -B scripts/completion_cues.py
python3 -B scripts/plugin_host.py "$HQ_WORKSPACE_SOURCE"
python3 -B scripts/backdrops/regenerate.py "$HQ_WORKSPACE_SOURCE" \
  96104dafcd1227c34a49a52be01d16fe55af7d4c app/src/main/assets/backdrops
```

When runtime dependencies change, regenerate the bundled notices with `./gradlew -I scripts/notice-inventory.gradle :app:writeHqNoticeInventory` followed by `python3 -B scripts/notices.py`. Repeat with the Firebase Gradle property for that distribution. Review the inventory and the local notice text before distribution.

<div align="center">

<img src=".github/readme/icon.png" width="112" alt="HQ app icon">

# HQ

**One app for your AI agents.**

Chat with your agents, talk to them out loud, approve what they want to run and follow their work, from your iPhone,
iPad or Mac. HQ connects to the [Hermes Agent](https://github.com/NousResearch/hermes-agent) or
[OpenClaw](https://github.com/openclaw/openclaw) gateway you already run.

<sub>HQ is an independent app. It is not affiliated with, endorsed by or sponsored by Nous Research, the makers of Hermes Agent, or by OpenClaw.</sub>

[![App Store](https://img.shields.io/badge/App_Store-iPhone_and_iPad-0D96F6?logo=apple&logoColor=white)](https://apps.apple.com/us/app/id6816242629)
[![TestFlight](https://img.shields.io/badge/TestFlight-public_beta-0D96F6?logo=apple&logoColor=white)](https://testflight.apple.com/join/vUsk6C3U)
[![Website](https://img.shields.io/badge/Website-gethqapp.com-8861DC)](https://gethqapp.com)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue)](LICENSE)

<img src=".github/readme/hero.png" alt="HQ 2 on Mac with a chat about a design review, beside two iPhones showing a command waiting for approval and the Bots list" width="100%">

<sub>Screenshots show HQ 2 with sample data. HQ 2 for Mac is in preview.</sub>

</div>

---

<p align="center">
<a href="#get-hq">Get HQ</a> ·
<a href="#tour">Tour</a> ·
<a href="#connect-your-agent">Connect your agent</a> ·
<a href="#add-ons">Add-ons</a> ·
<a href="#privacy">Privacy</a> ·
<a href="#build-it-yourself">Build it yourself</a> ·
<a href="#faq">FAQ</a> ·
<a href="#contributing">Contributing</a>
</p>

## Get HQ

HQ 2 is the current app. It's a rebuild with a new look and navigation, an iPad app and OpenClaw support.

| Device | What you get today | Where |
|---|---|---|
| **iPhone and iPad** | HQ 2, for iOS and iPadOS 26 or later | [App Store](https://apps.apple.com/us/app/id6816242629), or newer builds on [TestFlight](https://testflight.apple.com/join/vUsk6C3U) |
| **Mac** | The original HQ, for Hermes. HQ 2 for Mac is in preview | [Download](https://gethqapp.com/download/Hermes-HQ.dmg), or [build HQ 2](#build-it-yourself) |
| **Windows** | The original HQ, for Hermes, as an unsigned build. HQ 2 for Windows is planned | [Download](https://gethqapp.com/download/Hermes-HQ-Windows.zip) |

HQ is free. You bring your own agent and model access.

## Tour

### Chat, talk and make the call

<p align="center">
  <img src=".github/readme/approval.png" width="31%" alt="A bot asking for approval to restart a web server, with Reject, More and Run buttons">
  <img src=".github/readme/draft.png" width="31%" alt="A drafted email with Don't Send, Edit and Send buttons">
  <img src=".github/readme/talk.png" width="31%" alt="A live voice conversation with a bot">
</p>

- **Approvals in the chat.** Read the exact command, then run it or reject it. OpenClaw's command requests show up here
  too, and you answer those in OpenClaw.
- **Drafts you can edit.** Change an email or a Slack reply before it goes out.
- **Decision cards.** See the original message and the choices side by side.
- **Talk.** Have a live, hands-free voice conversation, then switch back to text in the same chat.
- **Voice memos, Siri and Shortcuts** for when typing is too slow.
- **Share** photos, files and links to a bot from any app.
- **Notifications** when a Hermes reply is ready or a bot needs you, with Live Activities for longer work.

### Follow the work

<p align="center">
  <img src=".github/readme/tasks.png" width="31%" alt="Today's tasks and goals, with items waiting on you">
  <img src=".github/readme/jobs.png" width="31%" alt="Running and scheduled jobs">
  <img src=".github/readme/tiles.png" width="31%" alt="A Tiles dashboard with charts and an agenda">
</p>

- **Tasks and Goals.** See the steps an agent has finished, what's left and what it needs from you.
- **Jobs.** Put a morning brief on a schedule, pause it or run it now.
- **Tiles.** Build a dashboard by describing what you want to see.
- **Sessions.** Chats and projects in one place, with search.
- **Shared browser.** Watch a bot's browser, take control when it needs you, then hand it back.

### On your Mac

<p align="center">
  <img src=".github/readme/mac-kanban.png" width="49%" alt="The Kanban board in HQ 2 for Mac">
  <img src=".github/readme/mac-tiles.png" width="49%" alt="Tiles in HQ 2 for Mac">
</p>

HQ 2 for Mac keeps chats in tabs, with the bot's activity, library and tool calls beside the conversation. Kanban,
Jobs, Files and anything else you pin are one click away, and ⌘K finds the rest.

### Make it yours

<p align="center">
  <img src=".github/readme/light.png" width="31%" alt="The Bots list in light mode">
  <img src=".github/readme/nebula.png" width="31%" alt="The Bots list on the Nebula background">
  <img src=".github/readme/blossom.png" width="31%" alt="The Bots list on the Blossom background">
</p>

Give each bot its own face and color, pin your favorites and sort the rest into sections. Pick a theme, a background
and an app icon.

## Connect your agent

1. **Run an agent** on a computer or server you control: [Hermes Agent](https://hermes-agent.nousresearch.com/docs/) or
   [OpenClaw](https://github.com/openclaw/openclaw).
2. **Open HQ** and pick how to connect. The app walks you through it.
   - **You have an address:** choose **I have an address** and sign in.
   - **You don't:** choose **Help me connect my Bot** and copy a message to send to your Hermes agent. It replies with
     the address.
   - **OpenClaw:** choose **Connect to OpenClaw**, then enter the gateway address or paste a setup code.
3. **Keep that computer awake.** For private access away from home, put both devices on the same Tailscale network.

You can add several gateways and switch between them. Stuck? [gethqapp.com/support](https://gethqapp.com/support).

## Add-ons

Some Hermes features need a small add-on on the computer running it. HQ offers each one when you first need it.

| Add-on | What it unlocks |
|---|---|
| **hermes-hq-push** | Notifications (sealed end to end), Live Activity steps, Tasks, Terminal, and letting bots use this phone's Contacts, Calendar, Reminders, Health and more (each off until you turn it on) |
| **hermes-hq-browser** | Watching a bot's browser live and taking control |
| **hermes-hq-proactive** | Check-ins: a bot can bring you something before you ask, on the days and hours you choose |
| **hermes-hq-gbrain** | Browsing and searching a GBrain knowledge base, and asking it from a chat |

Source and install notes: [mrcharlesiv/hermes-hq-plugins](https://github.com/mrcharlesiv/hermes-hq-plugins).

## Privacy

- Your chats, files and voice go between your device and **your own computer**. There's no HQ server that
  sees them.
- Notifications go through a relay that holds the app's Apple push key, but they're **sealed with AES-256-GCM** on
  your computer, with a key only your gateway and your device share.
- Sign-ins live in the **Keychain**. Passwords and secrets you type into a bot's question are never logged or
  cached.
- Device access (Contacts, Calendar, Health…) is **off by default**, one switch per kind, with a log of recent
  requests that stays on the phone.
- No account, no ads, no analytics. Full policy: [gethqapp.com/privacy](https://gethqapp.com/privacy).

## Build it yourself

This repository holds two apps.

| App | Where | Built with |
|---|---|---|
| **HQ 2** | [`v2/`](v2/) | Electron and TypeScript on Mac; the native Swift app plus patches on iPhone and iPad |
| **Original HQ** | the repository root, and [`windows/`](windows/) | Swift 6, UIKit and SwiftUI; WinUI on Windows |

### HQ 2

For the Mac app you need Node.js 24:

```sh
git clone https://github.com/mrcharlesiv/hermes-hq-app.git
cd hermes-hq-app/v2
npm ci
npm run dev
```

For iPhone and iPad you also need Xcode, XcodeGen and Python 3. This builds the simulator app:

```sh
HQ_WORKSPACE_SOURCE="$(cd .. && pwd)" npm run build:ios
```

The [HQ 2 README](v2/README.md) covers the tests and packaging, and the [design guide](v2/DESIGN.md) covers changes to
the interface. Source for an [Android app](v2/android/) is there too; it hasn't been released.

### Original HQ

**You need:** a Mac with Xcode 27.2 or later, and [XcodeGen](https://github.com/yonaskolb/XcodeGen)
(`brew install xcodegen`).

```sh
git clone https://github.com/mrcharlesiv/hermes-hq-app.git
cd hermes-hq-app
xcodegen generate                 # makes HermesHQNative.xcodeproj from project.yml
open HermesHQNative.xcodeproj     # pick the HermesHQNative scheme and a simulator, then Run
```

From the command line (find a simulator ID with `xcrun simctl list devices`):

```sh
scripts/build.sh build <simulator-id>     # build
scripts/build.sh test  <simulator-id>     # build and run the unit tests (5,000+)
scripts/build-mac.sh build                # the Mac app
```

> Run tests on a freshly created simulator (`xcrun simctl create`). One that has signed in to a gateway changes
> some of the wording the tests expect.

**No Hermes handy?** `scripts/fixtures/` has stand-in gateways with made-up bots and chats. They run on
`127.0.0.1` and are what the end-to-end tests use.

**On your own iPhone or Mac.** The project is set up for the maintainer's Apple team. Change these in
`project.yml`, then run `xcodegen generate` again:

- `DEVELOPMENT_TEAM`
- `bundleIdPrefix` and the `HQ_APP_BUNDLE_ID_*` entries
- the app group and iCloud entries in the `.entitlements` files under `App/Identity/`, `NotificationService/`,
  `ShareExtension/` and `TalkActivityWidget/`

**Notifications in your own build.** The public relay only delivers to the official app. Make an Apple push key for
your bundle ID and give it to the push add-on as `HERMES_HQ_APNS_KEY_PATH`, `HERMES_HQ_APNS_KEY_ID` and
`HERMES_HQ_APNS_TEAM_ID`; it then sends to Apple directly.

### Original HQ code layout

| Folder | What's in it |
|---|---|
| `HermesKit/` | Everything that isn't UI: gateway connection and sign-in, JSON-RPC socket, models, stores and caches, chat state |
| `App/` | The app's UI (UIKit and SwiftUI), one folder per area: `Chat/`, `Bots/`, `Sessions/`, `Pages/`, `Settings/`, `Mac/`… |
| `Shared/`, `ShareKit/`, `LiveKit/` | Code shared with the extensions (sealed alerts, the Share roster, Live Activities) |
| `NotificationService/`, `ShareExtension/`, `TalkActivityWidget/` | App extensions |
| `Packages/WallpaperArt/` | The drawn chat and app backgrounds |
| `Tests/`, `UITests/` | Unit tests (Swift Testing) and end-to-end tests against the stand-in gateways |
| `scripts/` | Build, test and stand-in gateway scripts |
| `docs/` | [`ARCHITECTURE.md`](docs/ARCHITECTURE.md) is the place to start; `docs/spec/` describes how the app talks to the gateway, feature by feature |

Swift 6 language mode with main-actor isolation by default. Minimum iOS 26.

## FAQ

**Do I need an agent to use HQ?**
Yes. HQ is the app you use to reach it. You'll need Hermes Agent or OpenClaw running on your computer or server.

**Does it cost anything?**
The app is free, and so is this code under the GPLv3. Your model provider, hosting and connected services may charge
separately.

**Does my computer have to be on?**
Yes, your bots run on it.

**Is the iPad app on the App Store?**
Yes, since HQ 2.

**Is there an HQ 2 for Mac or Windows?**
HQ 2 for Mac is in preview, and you can build it from this repository. HQ 2 for Windows is planned. The Mac and Windows
downloads are the original HQ for now.

**Is this made by Nous Research or OpenClaw?**
No. HQ is an independent app. It is not affiliated with, endorsed by or sponsored by either.

**Can I build my own version and put it on the App Store?**
Under the GPLv3, yes, as long as your version stays open source, and with its own name and icon. See
[TRADEMARKS.md](TRADEMARKS.md).

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Pull requests need a
one-time [Contributor License Agreement](CLA.md): you keep your copyright, and the official app can ship your work.
Found a security problem? Report it privately through
[GitHub's security advisories](https://github.com/mrcharlesiv/hermes-hq-app/security/advisories/new), not an issue.

## License

HQ is free software under the [GNU General Public License v3.0](LICENSE).

The maintainer also distributes the official app (App Store, TestFlight and the Mac download) under separate terms.
"HQ" and the app's icons aren't covered by the license; see [TRADEMARKS.md](TRADEMARKS.md). Third-party code
and fonts keep their own licenses, listed in `App/Resources/Licenses/` and in the app under Settings › About.

<div align="center">
<sub>Copyright © 2026 Charles McDowell · Made for people who run their own agents.</sub>
</div>

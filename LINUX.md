# HQ 2 on Linux

HQ 2 runs on Linux as a desktop app for x64 and arm64, under Wayland and X11.

## Build and install

You need Node.js 24, npm and the usual Electron libraries (GTK 3, NSS).

```sh
cd v2
npm ci
npm run install:linux
```

This builds the app and installs it for you alone, without root:

- the app in `~/.local/share/hq-bot`
- the `hq-bot` command in `~/.local/bin`, a launcher that starts HQ Bot in a systemd scope of its own, so closing the
  terminal or session that started it does not take its helper processes with it
- the icons and the launcher entry `com.hqbot.linux.desktop` under `~/.local/share`

To only build it, run `npm run package:linux`. The result is `v2/release/HQ Bot-linux-x64` or `HQ Bot-linux-arm64`, and
its `install.sh` installs that copy. Add `-- --arch=arm64` or `-- --arch=x64` to build for the other kind of computer.

Run the installer again to update. It keeps the old app until the new one is in place, and puts it back if something
fails. Only one install runs at a time. If one was cut off, the next run says which lock folder to remove and where a
saved copy is.

```sh
bash packaging/linux/install.sh --uninstall           # keeps ~/.config/HQ Bot, with saved gateways and drafts
bash packaging/linux/install.sh --uninstall --purge   # deletes those too
```

## Saved sign-ins

HQ keeps sign-ins in the system keyring, so install and start `gnome-keyring`, or KWallet on KDE. On desktops that
Chromium does not know, such as Hyprland or Sway, HQ asks for the GNOME keyring by itself. An explicit
`--password-store=…` still wins. HQ never saves sign-ins with Chromium's unprotected `basic_text` store.

Start with `HQ_DIAGNOSTIC_STORAGE=1` to print which store is in use.

## Approvals

Showing a saved value, creating a device invitation and changing access to saved passwords ask for an administrator
password through polkit. HQ first says what you are approving, because the system prompt only names `/usr/bin/true`.
Anything other than a clear yes is refused, including a missing polkit agent.

- A polkit rule that approves without asking applies here too, like passwordless `sudo`.
- NixOS has no `/usr/bin/pkexec`, so these actions are refused there.

Other approvals use a confirmation box. Terminal has no device unlock on Linux.

## Not on Linux

- Hermes Cloud sign-in, alerts while HQ is closed, Device Access and Apple Shortcuts
- speech recognition on the computer itself; recording uses the gateway's transcription

If the window misbehaves under Wayland, start it with `--ozone-platform=x11`.

## Graphics recovery

If the GPU process cannot start, Chromium would normally abort the whole app. HQ Bot restarts itself instead. If that
restart fails within a minute too, it saves the software-rendering choice and restarts once more. The **Hardware
acceleration** switch under Settings → Troubleshooting then shows off; turn it back on there and restart HQ Bot when the
graphics driver is sorted.

A common cause is that HQ Bot's helper processes were killed from outside, for example by stopping the systemd scope of
the terminal that started the binary directly. Start it with the `hq-bot` command or the app launcher.

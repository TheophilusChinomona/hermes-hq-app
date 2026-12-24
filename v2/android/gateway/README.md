# Android gateway alerts

HQ 2 can show notifications while the Android app is closed. This optional companion extends the Hermes HQ push add-on. Existing Apple delivery stays available. Normal chat, alerts while connected, task reminders and the Android sample workspace work independently.

## Install on a staging copy

This patch targets version `0.9.102` of the `hermes-hq-push` add-on. The instructions assume a clean staging directory with the `hermes-hq-push` subdirectory. Run the commands from this Android project and set `PLUGIN_STAGE` to that directory. Review local changes and dependencies before deploying. The companion uses the existing authenticated dashboard router, Python's SQLite library and the push add-on's `cryptography` dependency.

```sh
set -eu
ANDROID_PROJECT="$PWD"
cd "${PLUGIN_STAGE:?Specify the staging directory}"
test -f hermes-hq-push/dashboard/plugin_api.py
git apply --check "$ANDROID_PROJECT/gateway/android-inbox.patch"
cp "$ANDROID_PROJECT/gateway/android_inbox.py" hermes-hq-push/android_inbox.py
git apply "$ANDROID_PROJECT/gateway/android-inbox.patch"
```

Keep the new file next to `push.py` when packaging. Apply the existing Mac push patch if needed. The offline tests exercise both patch orders. Deploy the add-on through the existing gateway update process. Its data directory must be private and writable. Check that the dashboard requires authentication for all five endpoints and uses HTTPS. Avoid recording request bodies, device proofs or provider tokens in logs.

Once the dashboard reloads, authenticated `GET /api/plugins/hermes-hq-push/android/status` should report `version` 1. Version 0 indicates that the Python cryptography dependency is unavailable. A missing route usually means the companion is absent. The other routes under this prefix are POST only.

| Route | Purpose |
| --- | --- |
| `register` | Bind this phone, its per-device key, the current Bot roster and an optional wake channel. |
| `poll` | Retrieve a bounded batch, acknowledge the prior cursor and renew this phone's registration. |
| `watch` | Wait up to 20 seconds for a change on the registered phone. The client still has to poll to retrieve and acknowledge events. |
| `revoke` | Remove this phone's registration and queued events together. |

## Enable on the phone

Open **More → Settings → Notifications** in three taps. Enable **Show alerts** and grant Android permission if needed. Select **Gateway alerts**, review the gateway and Bot count, then tap **Register phone**. A new roster needs a separate **Update registered Bots** review. A writable Hermes dashboard reachable directly over HTTPS is required. SSH connections and OpenClaw have no background registration here.

The standalone build schedules a network check every 15 minutes. Android can delay it. Approvals and input requests expire after 10 minutes, so a short-lived request may expire between checks. A completed reply or a settled event expires after one hour. Opening an alert returns to HQ for a fresh review. The notification carries no message text, command or approval button.

For a time-sensitive conversation, select **Follow alerts for an hour** and confirm **Follow alerts**. This works without Firebase when status includes `"watch": true`. It uses more battery and data. Android shows an ongoing notification with the remaining time. Use **Stop following** there or in Notifications to end it early. Following requires an active registration, valid authorization and notification permission. It does not restart automatically after a reboot. Periodic checks continue independently. Allow at least 20 seconds plus network overhead for an authenticated watch request at any reverse proxy.

Disabling **Gateway alerts** stops local delivery first. If the dashboard is offline, use **Remove registration** after reconnecting. For rollback, revoke registrations before retiring the patched add-on. Removing the companion leaves its private database in the add-on's data directory.

## Optional Firebase wake-ups

The default APK uses no Firebase SDK. For a configured distribution, register the exact Android application ID in your Firebase project, including the suffix on internal or debug builds. Pass `--firebase /private/path/google-services.json` to [the packaging script](../scripts/package_release.py) to select the matching client. For local Gradle builds, place that app's Firebase string resources, including `google_app_id`, `gcm_defaultSenderId`, `project_id` and `google_api_key`, in the ignored `app/src/fcm/res/values/` directory. Keep project configuration out of source control. Rebuild with `./gradlew -PhqFirebase=true :app:assembleDebug`. See the [Android client setup](https://firebase.google.com/docs/cloud-messaging/android/client).

Install `firebase-admin` in the server's Python environment, set `HQ_ANDROID_FCM_PROJECT` to the matching project ID and configure [server application credentials](https://firebase.google.com/docs/admin/setup) on the gateway. Keep server credentials off the device. When registering, choose **Check immediately**. An unconfigured or mismatched project cannot enable this option. Periodic checks continue independently.

The gateway sends an opaque device ID in a data message with a five-minute lifetime. Google receives the delivery token and timing. The app still needs a valid dashboard session, matching device proof and local key to retrieve and open an alert. Failed wake-ups do not block the inbox.

## Storage and tests

`android-inbox.db` holds a per-device proof digest, sealing material, Bot roster, optional Firebase registration token and a bounded queue of sealed events. Limit access to the service account and protect backups. Each gateway supports up to 64 registrations with up to 64 events per device. Registrations expire after 30 days without renewal. Expired data is pruned on subsequent database operations.

Run the offline fixture against an unmodified add-on source in a disposable Python environment. It copies its inputs and applies the patches there. The Android JVM tests also use the sealed cross-platform fixture in `app/src/test/resources/inbox-vector.json`.

```sh
python3 -m venv build/inbox-test
. build/inbox-test/bin/activate
python3 -m pip install 'fastapi>=0.115,<1' 'cryptography>=43'
python3 -B gateway/test_inbox.py "$PLUGIN_SOURCE/hermes-hq-push"
./gradlew :app:testDebugUnitTest --tests '*Inbox*'
```

On the isolated worker with its environment loaded, run `python3 -B gateway/check_phone.py "$PLUGIN_SOURCE/hermes-hq-push"` for an end-to-end check on the dedicated fictional AVD. The test assembles a temporary APK under a separate package, uses a local TLS fixture with a disposable test certificate, stops the process, triggers the real Android job, verifies alert privacy, revokes one of two registrations and uninstalls the temporary package. Its certificate and activity are never part of the regular app. It does not contact Firebase or an external gateway.

On a new disposable Android 16 emulator the test also opens the real notification shade, taps an approval after the app process exits, cancels the switch to the other fictional gateway and checks the original account. The foreground watch checks immediate settlement from a second client and explicit Stop. To exercise the optional SDK path, repeat with `--fcm`. A locally constructed Firebase `RemoteMessage` enters the same validation and job queue as the messaging service. The fixture rejects a message with extra session data. Actual push delivery still requires the project, server credentials and a registered device.

```sh
python3 -B scripts/emulator_test.py --api 36 -- \
  python3 -B gateway/check_phone.py "$PLUGIN_SOURCE/hermes-hq-push" --fcm
```

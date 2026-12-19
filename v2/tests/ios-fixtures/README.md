# Native integration tests

The native regression runner creates and deletes its own iPhone 16 and iPad mini simulators. It requires the same pinned Hermes source checkout, dependencies and Xcode setup as the iOS preview. Fixture runs also use `uv` to run an isolated Python 3.13 environment with aiortc and aiohttp.

```sh
# Only the conditional suites
npm run test:ios-regressions -- --fixtures

# Every native test, including the local integrations
npm run test:ios-regressions -- --fixtures --full

# One suite on both devices
npm run test:ios-regressions -- --fixtures ShareFixtureTests
```

Run one fixture job at a time. The upstream tests use fixed loopback ports. Each device starts from new fictional data. Startup fails if another process owns a required port. Only child processes of this invocation are stopped. The runner removes its temporary account files, media and logs on exit. The icon writer renders into a private temporary directory on the simulator and reads the PNGs back without editing the asset catalog.

The performance, Nous, questions, screen, voice, Talk, onboarding and share servers come from the pinned archive. The demo roster and Plaid replay adapt its offline test server. Plaid uses the recorded synthetic chat frames and an actual socket outage. The WebRTC peer exchanges data-channel messages without sending audio or using a provider.

## Consent alert

For the real system cancellation test, set `HQ_SIM_AXE` to the absolute path of an [AXe](https://github.com/cameroncooke/AXe) executable with its bundled frameworks. The driver watches for the loopback sign-in dialog only during that test on the newly created device and taps Cancel. With no driver this single test stays disabled. The worker can run the remaining tests unattended. No physical device or production account is used.

## Verification

Look for the device-specific `RESULT` lines and the Xcode result bundles under the printed artifacts directory. A successful Xcode exit can include skips. Inspect the skipped count on each device before claiming full coverage.

#!/bin/bash
# Exercises the actual iOS target against isolated accounts, never the active simulator.
# Supply --full for the entire upstream native test target, or pass individual suite names.
set -euo pipefail
cd "$(dirname "$0")/.."
# --fixtures starts fresh synthetic loopback services per device. Pass --full
# after it to include the ordinary native tests as well.
fixtures=()
if [[ ${1:-} == --fixtures ]]; then
  shift
  fixtures=(uv run --no-project --python 3.13 --with aiortc==1.14.0 --with 'aiohttp>=3.13,<4'
            python -B "$PWD/tests/ios-fixtures/run.py")
  if [[ $# == 0 ]]; then
    set -- PerformanceFixtureTests ConnectionLifecycleTests TransportPoolTests ConnectionReplayTests \
      LoopbackFixtureTests NousFixtureTests ThrowAwayCheckTests TicketPerSocketTests QuestionsLiveTests \
      ScreenLiveWireTests VoiceGatewayLiveTests VoiceLiveFixtureTests GatewayWordsLiveTests ShareFixtureTests \
      OnboardingFixtureTests LiveDemoGatewayTests PlaidLoopbackTests PlaidReplayTests GPTLiveWebRTCTests \
      'AppIconTests/writeDrawnIcons()' NousSheetTests
  fi
fi
mkdir -p release
root=$(mktemp -d "$PWD/release/mobile-tests.XXXXXXXX")
echo "Native test artifacts at $root"
PYTHONPATH=scripts python3 - "$root" <<'PY'
from pathlib import Path
import sys
from workspace import assemble
src = Path(sys.argv[1]).resolve() / "src"
src.mkdir()
assemble(src, True)
PY
cd "$root/src"
xcodebuild build-for-testing -project HermesHQNative.xcodeproj -scheme HermesHQNative \
  -destination 'generic/platform=iOS Simulator' -configuration Debug -derivedDataPath "$root/derived" \
  -onlyUsePackageVersionsFromResolvedFile -jobs "${HQ_BUILD_JOBS:-10}" -quiet \
  CODE_SIGNING_ALLOWED=YES AD_HOC_CODE_SIGNING_ALLOWED=YES DEVELOPMENT_TEAM= CODE_SIGN_IDENTITY=- \
  CODE_SIGN_STYLE=Manual COMPILER_INDEX_STORE_ENABLE=NO DEBUG_INFORMATION_FORMAT=dwarf ARCHS=arm64 \
  HQ_APP_BUNDLE_ID=com.hqbot.mobile.preview HQ_KEYCHAIN_SERVICE=com.hqbot.mobile.preview \
  HQ_URL_SCHEME=hqbot-mobile-preview HQ_URL_NAME=com.hqbot.mobile.preview 'HQ_BUNDLE_DISPLAY_NAME=HQ Bot'
runs=("$root"/derived/Build/Products/*.xctestrun)
[[ -f ${runs[0]} && ${#runs[@]} == 1 ]]
runtime=${HQ_SIM_RUNTIME:-$(xcrun simctl list runtimes -j | python3 -c 'import json,sys
models = {"iPhone-16", "iPad-mini-A17-Pro"}
systems = [r for r in json.load(sys.stdin)["runtimes"] if r["isAvailable"] and ".iOS-" in r["identifier"]
           and models <= {d["identifier"].split(".")[-1] for d in r["supportedDeviceTypes"]}]
if not systems:
    sys.exit("Install an iOS simulator runtime supporting iPhone 16 and iPad mini (A17 Pro).")
print(max(systems, key=lambda r: (r["version"] == "26.5", tuple(map(int, r["version"].split(".")))))["identifier"])')}
if [[ $# == 0 ]]; then
  set -- ProofAccessJobsTests ProofClawAuditTests ProofClawConfigTests ProofClawLiveTests ProofClawCompatibilityTests OpenClawPolishTests ClawSessionsTests \
    ProofChatTests CardDiscoveryTests Hermes108Tests ProofWorkTests InlinePageTests TileThemeTests VoiceRecordSilenceTests \
    Hermes110AgentMachinesTests Hermes110ApprovalsTests Hermes110CatalogTests Hermes110ClipsTests \
    Hermes110ComposerTests Hermes110ComputerUseTests Hermes110ConnectorsTests Hermes110CopyBotsTests \
    Hermes110DictationLimitTests Hermes110GatewayListsTests Hermes110GeminiLiveTests Hermes110GeneratedVideoTests \
    Hermes110GoalTests Hermes110JobsTests Hermes110LiveVoiceAccessTests Hermes110MaintenanceTests \
    Hermes110ModelSettingsTests Hermes110ModelsTests Hermes110NoticesTests Hermes110OriginTests Hermes110OutcomeTests \
    Hermes110PluginsTests Hermes110ProjectAgentsTests Hermes110ProviderSignInTests Hermes110SSHTests \
    Hermes110SavedJobTests Hermes110SendsTests Hermes110SettingsTests Hermes110SkillsTests Hermes110SpokenApprovalTests \
    Hermes110SlashAttachmentsTests Hermes110SlashTests Hermes110SpeechProvidersTests Hermes110TerminalMachinesTests \
    Hermes110UnheardResultTests HistoryFallbackTests QuietTurnTests ReturnReadTests \
    'SessionTopPageTests/aFailedProbeUsesTheEarlyTopPageAPartialOneReadsInFull()' \
    QuestionCacheTests QuestionsScreenTests OpenClawThemeSyncTests \
    'M9SettingsTests/kanbanTabIsFoundOnTheTabsPage()' 'UsageLimitsTests/expiredWindowsAreOmitted()'
fi
selection=()
if [[ "$1" == --full ]]; then
  selection=(-only-testing:HermesHQNativeTests)
else
  for suite in "$@"; do selection+=("-only-testing:HermesHQNativeTests/$suite"); done
fi
run_device() (
  set -eu
  kind=$1
  device=$(xcrun simctl create "HQ Bot regression $kind $$" "com.apple.CoreSimulator.SimDeviceType.$kind" "$runtime")
  trap 'xcrun simctl shutdown "$device" >/dev/null 2>&1 || true; xcrun simctl delete "$device"' EXIT
  xcrun simctl boot "$device"
  xcrun simctl bootstatus "$device" >/dev/null
  echo "Testing $kind on $runtime"
  export HQ_FIXTURE_DEVICE="$device"
  ${fixtures[@]+"${fixtures[@]}"} xcodebuild test-without-building -xctestrun "${runs[0]}" -destination "platform=iOS Simulator,id=$device" \
    -parallel-testing-enabled NO -resultBundlePath "$root/$kind.xcresult" "${selection[@]}"
)
status=0
for kind in iPhone-16 iPad-mini-A17-Pro; do
  # A failed first suite must not hide results on the second device.
  set +e
  run_device "$kind"
  code=$?
  set -e
  echo "RESULT $kind $code"
  if [[ $code != 0 ]]; then status=$code; fi
done
exit "$status"

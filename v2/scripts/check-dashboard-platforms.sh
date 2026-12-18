#!/bin/bash
# Run this from the project root on a Mac with the simulator toolchain.
set -euo pipefail
bash scripts/check-dashboard-ios.sh
npm run test:ios-tabs
npm run build:ios
HQ_SIM_TILES=1 HQ_SIM_APPEARANCE=light HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPhone-16 bash scripts/ios-native-qa.sh
HQ_SIM_TILES=1 HQ_SIM_APPEARANCE=dark HQ_SIM_REDUCE_MOTION=1 HQ_SIM_DEVICE=com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro bash scripts/ios-native-qa.sh

import Foundation
import LocalAuthentication

// Only a fixed purpose crosses this boundary. No credentials or account identifiers.
let reason: String
switch Array(CommandLine.arguments.dropFirst()) {
case []: reason = "Unlock Terminal in HQ Bot"
case ["reveal"]: reason = "Reveal one saved value in HQ Bot"
case ["deviceAccess"]: reason = "Allow Bots on this gateway to use the selected Mac services"
case ["vault"]: reason = "Change password access in HQ Bot"
case ["management"]: reason = "Request OpenClaw management access on this Mac"
case ["gatewayEdit"]: reason = "Approve a sensitive OpenClaw change in HQ Bot"
case ["phone"]: reason = "Approve a phone service change in HQ Bot"
default: exit(2)
}
let context = LAContext()
guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { exit(2) }
context.evaluatePolicy(.deviceOwnerAuthentication,
                       localizedReason: reason) { granted, _ in
    exit(granted ? 0 : 1)
}
dispatchMain()

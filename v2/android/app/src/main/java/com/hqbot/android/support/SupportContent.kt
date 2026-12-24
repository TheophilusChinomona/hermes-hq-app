package com.hqbot.android.support

// Settings.tsx (About), ios-more.patch and the pinned MoreLinksFooter / HQCommunity.
// WhatsNewCoordinator.openFeedback also opens the community invite. No report parameters.
internal enum class SupportLink(val title: String, val url: String) {
    Support("HQ support", "https://gethermeshq.com/support"),
    Feedback("Give feedback on Discord", "https://discord.gg/KP9cDXD6ET"),
    Privacy("HQ privacy policy", "https://gethermeshq.com/privacy"),
    Website("HQ website", "https://gethermeshq.com"),
}

internal data class TroubleshootingTip(val route: String, val title: String, val detail: String)

internal val troubleshootingTips = listOf(
    TroubleshootingTip(
        "gateway", "Can’t connect",
        "Check Wi-Fi or mobile data. If you use a private network, join it first. Open Gateway to verify the address and your sign-in.",
    ),
    TroubleshootingTip(
        "chat", "A message looks stuck",
        "Check the conversation before sending again to avoid a duplicate. Review how you send messages in Chat.",
    ),
    TroubleshootingTip(
        "models", "A Bot stops replying",
        "If the gateway is connected, check that the selected model is available to this Bot in Models.",
    ),
    TroubleshootingTip(
        "notifications", "Alerts don’t arrive",
        "Check Notifications in HQ and in Android’s app settings. Do Not Disturb can silence alerts.",
    ),
    TroubleshootingTip(
        "voice", "Voice input or playback fails",
        "For input, check Android’s microphone permission for HQ. For playback, check media volume and the audio output. Review Voice settings.",
    ),
    TroubleshootingTip(
        "device-access", "A device tool is unavailable",
        "Check Device Access and the corresponding Android permission. Allow only the access you need.",
    ),
    TroubleshootingTip(
        "appearance", "Text is hard to read",
        "Review Appearance in HQ and check font size and display size in Android settings.",
    ),
    TroubleshootingTip(
        "sync", "Settings differ across devices",
        "Check that both devices use the same gateway. Review which settings sync and which stay on this device.",
    ),
    TroubleshootingTip(
        "backup-reset", "Before you reset",
        "Review what a backup includes and what a reset removes. Keep a copy of anything you need first.",
    ),
)

package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.services.UNCONFIRMED
import org.junit.Assert.assertEquals

private fun MarketQaUi.requestTelegramLink(number: Int) {
    val action = if (number == 1) "Start Telegram setup" else "Start again"
    tap(action)
    review("Start Telegram setup?", "Request a pairing link for @${wire.bot}.")
    if (number == 1) {
        confirm("Cancel")
        assertEquals(0, wire.count("start"))
        tap(action)
        review("Start Telegram setup?")
    }
    confirm("Start", "channels:${wire.bot}", "start")
    row("Suggested username · paper_sample_$number")
    item(hasTestTag("telegram.qr") and hasContentDescription("Scan in Telegram on another device, or use Open Telegram."))
    item(hasTestTag("telegram.time") and hasText("Expires in ", substring = true))
    row("Waiting for Telegram…")
    wire.settled()
}

private fun MarketQaUi.approveTelegramLink() {
    wire.approveLink()
    row("PaperStudioBot", "Verify the Bot and review the user IDs before enabling it.")
    item(hasSetTextAction() and hasText("Allowed Telegram user IDs") and hasText("73002"))
    ui.onNodeWithTag("telegram.qr").assertDoesNotExist()
}

internal fun MarketQaUi.telegramExpiry() {
    openSetting("messaging", "Messaging")
    row("Telegram", "Needs setup")
    selectBot("ivy")
    row("Telegram", "Needs setup")
    tap("Telegram")
    tap("Set up with Telegram")
    requestTelegramLink(1)
    wire.expireLink()
    item(hasTestTag("telegram.expired") and hasText("This link expired. Start again."))
    ui.onNodeWithTag("telegram.qr").assertDoesNotExist()
    ui.onNodeWithTag("telegram.time").assertDoesNotExist()

    requestTelegramLink(2)
    approveTelegramLink()
    type("Allowed Telegram user IDs", "19, bad")
    row("Review and enable").assertIsNotEnabled()
    type("Allowed Telegram user IDs", "19, 73002 19")
    tap("Review and enable")
    review("Enable Telegram?", "Allow these users to message @ivy and restart the gateway if needed.\n\n19, 73002")
    confirm("Cancel")
    assertEquals(0, wire.count("apply"))
    item(hasSetTextAction() and hasText("19, 73002 19"))
    tap("Review and enable")
    review("Enable Telegram?")
    confirm("Enable", "channels:ivy", "ready", "apply", "channels:ivy")
    notice("Telegram configured.")
    row("Telegram", "Connected")
    switch("Enabled", true)
    refresh("channels:ivy")
    switch("Enabled", true)
    back()
    row("Telegram", "Connected")
    selectBot("default")
    row("Telegram", "Needs setup")
    assertOriginalState()
}

internal fun MarketQaUi.telegramMissingReceipt() {
    search("messaging", "Telegram", "telegram qr")
    tap("Set up with Telegram")
    requestTelegramLink(1)
    approveTelegramLink()
    tap("Review and enable")
    review("Enable Telegram?", "Allow these users to message @default and restart the gateway if needed.\n\n73002")
    confirm("Enable", "channels:default", "ready", "apply")
    notice(UNCONFIRMED)
    row("Check the Telegram channel before trying again. The gateway may already have received your request.")
    absent("Review and enable")
    tap("Return to channel")
    notice("Check Telegram’s current status.")
    row("Telegram", "Connected")
    switch("Enabled", true)
    refresh("channels:default")
    switch("Enabled", true)
    absent("Set up with Telegram")
    assertEquals(1, wire.count("apply"))
    assertOriginalState()
}

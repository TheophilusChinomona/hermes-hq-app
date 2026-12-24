package com.hqbot.android

import androidx.compose.ui.test.*
import org.junit.Assert.*

internal fun IdentityQaFlows.createFromTemplate() {
    manage(IdentityQaEntry.SETTINGS)
    tap("New Bot from template")
    for ((handle, reason) in listOf(
        "active" to "This handle is reserved.",
        "ivy" to "This handle is already in use.",
        "leaf" to "This handle is already in use.", // Former handle of Ivy.
        "Bad handle" to "Use up to 64 lowercase letters, digits, hyphens or underscores. Start with a letter or digit.",
    )) {
        fill("New Bot handle", handle)
        see(reason)
        disabled("Review changes")
    }
    fill("New Bot handle", "rowan")
    form("Reviewer")
    fact("Instructions", IDENTITY_QA_STARTER)
    fill("New Bot description", " Review the exhibition notes. ")
    fun review() {
        form("Review changes")
        see("Create @rowan on this gateway")
        fact("Starter instructions", IDENTITY_QA_STARTER)
        fact("Description", "Review the exhibition notes.")
        state { assertFalse(bots.any { it.key == "rowan" }) }
        wire.assertWrites()
    }
    review()
    form("Go back")
    form("Cancel")
    await(dialog and hasText("Discard profile changes?")).assertExists()
    confirm("Keep editing")
    await(field("New Bot handle") and hasText("rowan")).assertExists()
    review()
    form("Create Bot") { wire.directory(identityQaCreate(copy = false)) }
    see("Created @rowan. Check provider access in Bot Info before chatting.")
    until("one new Bot after roster refresh") { state { !refreshing && bots.count { it.key == "rowan" } == 1 } }
    reloadProfile("rowan", "Rowan")
    see("Review the exhibition notes.")
    fact("Default model", "studio-mini")
    toDirectory()
    leaveDirectory()
    wire.assertWrites("profiles.create")
}

internal fun IdentityQaFlows.copyOnlyTheModel() {
    manage()
    profile("ivy", "Ivy", query = "ink-pro")
    fact("Skills installed", "3")
    form("Use as template")
    see("From Ivy · @ivy")
    // ivy-2 is reserved by the previous_names history, even though it is absent from the roster.
    await(field("New Bot handle") and hasText("ivy-3")).assertExists()
    await(hasText("No starter instructions") and isSelected()).assertExists()
    form("Review changes")
    see("Create @ivy-3 on this gateway")
    fact("Model and provider from Ivy · @ivy", "ink-pro · paper")
    fact("Starter instructions", "None")
    fact("Description", "None")
    see("No chats, memory, files, private instructions, channels or skills are copied.")
    see("The new Bot may use this gateway’s default provider sign-in. Check its access before chatting.")
    wire.assertWrites()
    form("Create Bot") { wire.directory(identityQaCreate(copy = true)) }
    see("Check result")
    fact("@ivy-3", "Not listed")
    absent("Create Bot")
    state { assertFalse(bots.any { it.key == "ivy-3" }) }
    wire.assertWrites("profiles.create")
    wire.inspect { delayedCreation = null }
    form("Check directory again") { wire.directory() }
    see("Created @ivy-3. Check provider access in Bot Info before chatting.")
    until("an independent copy with no inherited chat") {
        state {
            val copy = bots.singleOrNull { it.key == "ivy-3" }
            !refreshing && copy?.model == "ink-pro" && copy.provider == "paper" &&
                copy.description.isEmpty() && copy.primaryChat.isEmpty() && !copy.pinned
        }
    }
    fact("Skills installed", "0")
    reloadProfile("ivy", "Ivy")
    see("Catalogues the prints.")
    fact("Skills installed", "3")
    toDirectory()
    leaveDirectory()
    wire.assertWrites("profiles.create")
}

internal fun IdentityQaFlows.transferWithCostReview() {
    manage(IdentityQaEntry.PIN)
    profile("ivy", "Ivy")
    form("Copy to another Bot")
    see("From Ivy · @ivy")
    fact("Model and provider", "ink-pro · paper")
    for (excluded in listOf("@default", "@ivy", "@juno", "@herald")) {
        fill("Find a receiving Bot", excluded)
        see("No available Bots match this search.")
        disabled("Review changes")
    }
    fill("Find a receiving Bot", "@wren")
    tap("Wren · @wren")
    fact("Receiving Bot", "Wren · @wren")
    form("Review changes")
    see("Replace the model for Wren · @wren")
    fact("Current model", "frame-lite · birch")
    fact("New model from Ivy · @ivy", "ink-pro · paper")
    typed("Wren @wren", "Replace default model")
    wire.assertWrites()
    form("Replace default model") { wire.directory(identityQaTransfer(acceptCost = false)) }
    see("Review model cost")
    see("Ink Pro has a higher rate.")
    wire.assertWrites("profiles.configure")
    state { assertEquals("frame-lite", bots.single { it.key == "wren" }.model) }
    // The typed confirmation from the ordinary review must not approve the extra cost.
    typed("Wren @wren", "Accept cost and replace model")
    form("Accept cost and replace model") { wire.directory(identityQaTransfer(acceptCost = true)) }
    see("Updated the default model for @wren.")
    until("the recipient's roster model") {
        state { !refreshing && bots.single { it.key == "wren" }.model == "ink-pro" }
    }
    reloadProfile("wren", "Wren")
    fact("Default model", "ink-pro")
    fact("Provider", "paper")
    fact("Skills installed", "1")
    see("Checks the frames.")
    state {
        assertEquals("ink-pro", bots.single { it.key == "ivy" }.model)
        assertEquals("maple-mini", bot?.model)
    }
    toDirectory()
    leaveDirectory()
    wire.assertWrites("profiles.configure", "profiles.configure")
}

internal fun IdentityQaFlows.rebaseDisplayName() {
    manage()
    profile("ivy", "Ivy")
    form("Edit Bot")
    disabled("Review changes")
    fill("Display name", "Ivy Prints")
    fun review() {
        form("Review changes")
        see("Edit Ivy · @ivy on this gateway")
        fact("Current display name", "Ivy")
        fact("New display name", "Ivy Prints")
        see("The handle stays @ivy.")
        absent("New description")
    }
    review()
    wire.assertWrites()
    form("Save changes") { wire.directory(identityQaEdit(7, conflict = true)) }
    see("This Bot changed since you opened it. Refresh the directory and review the latest details.")
    await(field("Display name") and hasText("Ivy Prints")).assertExists()
    await(field("Description") and hasText("Catalogues the prints.")).assertExists()
    wire.assertWrites("profiles.configure")
    form("Refresh and keep my edits") { wire.directory() }
    await(field("Description") and hasText("The other editor kept the margins.")).assertExists()
    await(field("Display name") and hasText("Ivy Prints")).assertExists()
    await(hasText("Your edits are still here. Review them against the latest saved profile.")).performScrollTo().assertIsDisplayed()
    review()
    wire.assertWrites("profiles.configure")
    form("Save changes") { wire.directory(identityQaEdit(8, conflict = false)) }
    see("Saved the Bot’s profile.")
    until("profile revision nine") {
        state { !refreshing && bots.single { it.key == "ivy" }.profileRevision == 9L }
    }
    reloadProfile("ivy", "Ivy Prints")
    see("The other editor kept the margins.")
    state {
        val updated = bots.single { it.key == "ivy" }
        assertTrue(updated.pinned)
        assertEquals("Ivy Prints", updated.name)
        assertEquals("room", updated.primaryChat)
    }
    toDirectory()
    leaveDirectory()
    wire.assertWrites("profiles.configure", "profiles.configure")
}

internal fun IdentityQaFlows.incompleteDirectory() {
    wire.inspect { view = IdentityQaView.UNAVAILABLE }
    manage(IdentityQaEntry.SETTINGS, ready = false)
    absent("New Bot from template")
    wire.inspect { view = IdentityQaView.ROSTER_ONLY }
    refreshDirectory("Only part of the directory is available. Refresh to verify the profiles.")
    absent("New Bot from template")
    profile("ivy", "Ivy")
    fact("Default model", "ink-pro")
    absent("Edit Bot")
    absent("Delete Bot")
    absent("Change handle")
    absent("Copy to another Bot")
    toDirectory()
    wire.inspect { view = IdentityQaView.DISAGREE }
    refreshDirectory("The gateway’s profile lists disagree. Refresh after the directory updates.")
    absent("New Bot from template")
    wire.inspect { view = IdentityQaView.READ_ONLY }
    refreshDirectory("This gateway is read-only.")
    absent("New Bot from template")
    wire.inspect { view = IdentityQaView.LIVE }
    refreshDirectory("New Bot from template")
    profile("default", "Maple")
    see("The default Bot is protected.")
    absent("Delete Bot")
    toDirectory()
    profile("juno", "Juno")
    see("This Bot is active. Finish its work and refresh before making changes.")
    absent("Edit Bot")
    absent("Change handle")
    toDirectory()
    profile("ivy", "Ivy")
    await(button("Edit Bot")).assertIsEnabled()
    toDirectory()
    leaveDirectory()
    wire.assertWrites()
}

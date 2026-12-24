package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

private fun PrefsQaUi.backupRow(id: String) = await(hasTestTag("profilebackup.$id"))
private fun PrefsQaUi.choose(id: String) = tap(hasTestTag("profilebackup.$id"), scroll = true)

private fun PrefsQaUi.concealed() {
    for (marker in listOf(PREFS_QA_PRIVATE, PREFS_QA_DRAFT, PREFS_QA_IVY_DRAFT, "INK_TOKEN")) {
        val content = hasText(marker, substring = true) or hasContentDescription(marker, substring = true)
        ui.onAllNodes(content, useUnmergedTree = true).assertCountEquals(0)
    }
}

private fun PrefsQaUi.ivyBackup(viaSearch: Boolean = false) {
    tab("sessions")
    tap("Plans ivy")
    await(hasText("Saved Ivy sketch")).assertExists()
    setDraft(PREFS_QA_IVY_DRAFT)
    if (viaSearch) search("Bot settings backup", "Bot settings backup") else {
        settings("backup-reset")
        tap("Bot settings backup", scroll = true)
    }
    backupRow("reset").assertIsEnabled()
    await(hasText("Current Bot · @ivy")).assertExists()
    model {
        assertEquals(listOf("settings", "backup-reset", BOT_BACKUP), nav.stack)
        assertEquals("ivy", api?.profile)
        assertEquals(threadKey("ivy", "side"), selected?.key)
        assertEquals(PREFS_QA_DRAFT, drafts[room]?.text)
    }
}

private fun PrefsQaUi.status(message: String) {
    await(hasText(message, substring = true)).assertExists()
    backupRow("reset").assertIsEnabled()
    wire.settled()
    concealed()
}

private fun PrefsQaUi.finishIvy(puts: Int) {
    assertEquals(puts, wire.profile.puts)
    assertTrue(wire.writes().isEmpty())
    tap("Done", scroll = true)
    await(hasText("Reset local preferences")).assertExists()
    assertEquals("backup-reset", model { nav.page })
    tab("sessions")
    await(hasTestTag("composer") and hasText(PREFS_QA_IVY_DRAFT)).assertExists()
    await(hasText("Saved Ivy sketch")).assertExists()
    model {
        assertEquals(threadKey("ivy", "side"), selected?.key)
        assertEquals("ivy", api?.profile)
        assertEquals(PREFS_QA_DRAFT, drafts[room]?.text)
        assertFalse(prefs.has("theme"))
        assertEquals(listOf("Saved Ivy sketch"), chat!!.rows.map { it.text })
        assertEquals(PREFS_QA_IVY_DRAFT, draft().text)
    }
}

private fun PrefsQaUi.reviewReset() {
    wire.profile.expect("defaults", "read")
    choose("reset")
    await(hasText("Review reset")).assertExists()
    backupRow("approveReset").assertIsOff().assertTextContains("Confirm reset for @ivy")
    backupRow("confirm").assertIsNotEnabled()
    wire.settled()
    concealed()
}

private fun PrefsQaUi.approveAll() {
    backupRow("approveAccess").assertIsOff()
    backupRow("approveRemoval").assertIsOff()
    choose("approveAccess")
    choose("approveReset")
    backupRow("confirm").assertIsNotEnabled()
    choose("approveRemoval")
    backupRow("confirm").assertIsEnabled()
}

private fun PrefsQaUi.keepTools() {
    backupRow("setting.toolsets").assertIsOn()
    choose("setting.toolsets")
    ui.onNodeWithTag("profilebackup.approveAccess").assertDoesNotExist()
    ui.onNodeWithTag("profilebackup.approveRemoval").assertDoesNotExist()
    choose("approveReset")
    backupRow("confirm").assertIsEnabled()
}

private fun PrefsQaUi.reviewImport(bytes: ByteArray) {
    files.open(bytes)
    wire.profile.expect("read")
    choose("import")
    await(hasText("Review import")).assertExists()
    files.settled()
    wire.settled()
    concealed()
}

internal fun PrefsQaUi.deviceRoundTrip() {
    val tabs = listOf("bots", "sessions", "tasks")
    model {
        setVisiblePins(tabs)
        setScoped("saved", "paper", PREFS_QA_PRIVATE)
        set(DEVICE_PERSON, DevicePerson("Blue studio").json())
    }
    appearance("Dark")
    tap("Reduce motion", scroll = true)
    settings("backup-reset")
    files.create(verified = false)
    tap("Export Settings", scroll = true)
    await(hasText("Settings exported.")).assertExists()
    val bytes = files.exported()
    val copy = JSONObject(bytes.toString(Charsets.UTF_8))
    assertEquals(setOf("format", "settings"), copy.keys().asSequence().toSet())
    assertEquals("hq.android.preferences.v1", copy.getString("format"))
    val values = copy.getJSONObject("settings")
    assertEquals(setOf(SKIN, "theme", "pins", "reduceMotion"), values.keys().asSequence().toSet())
    assertEquals(tabs, values.namesOf("pins"))
    assertTrue(values.getBoolean("reduceMotion"))
    assertEquals("dark", values.getString("theme"))
    assertTrue(listOf(PREFS_QA_PRIVATE, PREFS_QA_DRAFT, "Blue studio", "fixture-only", account.key)
        .none { it in copy.toString() })

    tap("Reset local preferences", scroll = true)
    dialog("Cancel")
    assertEquals("dark", model { prefs.text("theme") })
    tap("Reset local preferences", scroll = true)
    dialog("Reset")
    model {
        assertEquals(initialPins, savedPins)
        assertFalse(prefs.has("theme") || prefs.has("reduceMotion"))
        assertEquals(PREFS_QA_DRAFT, draft().text)
        assertEquals("Blue studio", prefs.child(DEVICE_PERSON).text("name"))
    }

    // An invalid tab list cannot partly restore the theme. A valid document may
    // contain newer fields, but it cannot opt in to sync or overwrite local identity.
    val invalid = copy.copyObject()
    invalid.getJSONObject("settings").put("pins", JSONArray(listOf("bots", "bots")))
    files.open(invalid.toString().toByteArray())
    tap("Import Settings", scroll = true)
    await(hasText("Choose a valid HQ Android settings backup.")).assertExists()
    ui.onNodeWithText("Apply these settings?").assertDoesNotExist()
    assertFalse(model { prefs.has("theme") })
    val extra = copy.copyObject()
    extra.getJSONObject("settings")
        .put("synced", JSONArray(listOf("settings"))).put("notifications", true)
        .put(DEVICE_PERSON, obj("name" to "Other studio")).put("saved", JSONObject())
    fun offer() {
        files.open(extra.toString().toByteArray())
        tap("Import Settings", scroll = true)
        await(hasText("Apply these settings?")).assertExists()
        files.settled()
    }
    offer()
    dialog("Cancel")
    assertEquals(initialPins, model { savedPins })
    assertFalse(model { prefs.has("theme") })
    offer()
    dialog("Apply")
    persisted { it.text("theme") == "dark" && it.namesOf("pins") == tabs }
    restart()
    model {
        assertTrue(prefs.getBoolean("reduceMotion"))
        assertEquals("dark", prefs.text("theme"))
        assertEquals(tabs, savedPins)
        assertEquals("Blue studio", prefs.child(DEVICE_PERSON).text("name"))
        assertTrue(prefs.child("saved").text("paper") == PREFS_QA_PRIVATE)
        assertFalse(prefs.optBoolean("notifications") || prefs.has("syncBase"))
        assertTrue(prefs.namesOf("synced").isEmpty())
    }
    assertEquals(0, wire.profile.puts)
    assertTrue(wire.writes().isEmpty())
}

internal fun PrefsQaUi.profileRoundTrip() {
    ivyBackup()
    val server = wire.profile
    val before = server.current()
    server.expect("read")
    choose("export")
    await(hasText("Choose settings to export")).assertExists()
    backupRow("reviewExport").assertIsNotEnabled()
    choose("setting.display.theme")
    choose("setting.agent.max_turns")
    choose("reviewExport")
    await(hasText("2 settings in the copy")).assertExists()
    concealed()
    wire.settled()
    files.create(verified = true)
    server.expect("read", "read")
    choose("confirm")
    status("Exported 2 settings to a JSON file.")
    val bytes = files.exported()
    val expected = obj("display" to obj("theme" to "dark"), "agent" to obj("max_turns" to 52))
    assertTrue(prefsQaEqual(JSONObject(bytes.toString(Charsets.UTF_8)), expected))
    assertEquals(0, server.puts)

    reviewReset()
    keepTools()
    val reset = obj("display" to obj("theme" to "light"), "agent" to obj("max_turns" to 90))
    server.expect("defaults", "read", "put", "read", patch = reset)
    choose("confirm")
    status("Reset 2 settings. Verified with a fresh read.")
    assertTrue(prefsQaEqual(before.get("toolsets"), server.current().get("toolsets")))
    reviewImport(bytes)
    backupRow("setting.display.theme").assertTextContains("Now · light\nAfter · dark")
    backupRow("setting.agent.max_turns").assertTextContains("Now · 90\nAfter · 52")
    server.expect("read", "put", "read", patch = expected)
    choose("confirm")
    status("Imported 2 settings. Verified with a fresh read.")
    assertTrue(prefsQaEqual(server.current(), before))
    finishIvy(2)
}

internal fun PrefsQaUi.cancelToolImport() {
    ivyBackup(viaSearch = true)
    val server = wire.profile
    val before = server.current()
    // A device backup cannot be treated as a Bot file, even with an extra valid leaf.
    server.expect()
    files.open("""{"format":"hq.android.preferences.v1","settings":{},"toolsets":[]}""".toByteArray())
    choose("import")
    status("Use the separate device backup for app preferences.")
    val incoming = obj("display" to obj("theme" to "light"), "toolsets" to JSONArray(),
        "approvals" to obj("mode" to "off"), "api_key" to PREFS_QA_PRIVATE).toString().toByteArray()
    reviewImport(incoming)
    backupRow("setting.toolsets").assertTextContains("After · None (empty list)", substring = true)
    backupRow("approveRemoval").assertTextContains("loses terminal, memory", substring = true)
    backupRow("approveWithoutPrompts").assertTextContains("every chat and job for @ivy", substring = true)
    choose("approveAccess")
    choose("approveWithoutPrompts")
    backupRow("confirm").assertIsNotEnabled()
    choose("approveRemoval")
    backupRow("confirm").assertIsEnabled()
    choose("cancel")
    status("Canceled. No changes were sent.")
    assertEquals(0, server.puts)
    assertTrue(prefsQaEqual(before, server.current()))

    reviewImport(incoming)
    for (id in listOf("approveAccess", "approveRemoval", "approveWithoutPrompts")) backupRow(id).assertIsOff()
    choose("approveAccess")
    choose("approveRemoval")
    backupRow("confirm").assertIsNotEnabled()
    choose("setting.approvals.mode")
    backupRow("approveAccess").assertIsOff()
    backupRow("approveRemoval").assertIsOff()
    choose("setting.toolsets")
    backupRow("confirm").assertTextContains("Import 1 setting").assertIsEnabled()
    server.expect("read", "put", "read", patch = obj("display" to obj("theme" to "light")))
    choose("confirm")
    status("Imported 1 setting. Verified with a fresh read.")
    before.getJSONObject("display").put("theme", "light")
    assertTrue(prefsQaEqual(before, server.current()))
    finishIvy(1)
}

internal fun PrefsQaUi.staleReset() {
    ivyBackup(viaSearch = true)
    val server = wire.profile
    server.expect("defaults", "wrong")
    choose("reset")
    status("The account or Bot changed.")
    ui.onNodeWithTag("profilebackup.confirm").assertDoesNotExist()

    reviewReset()
    approveAll()
    server.peerDefault(80)
    server.expect("defaults")
    choose("confirm")
    status("The settings changed or the review expired.")
    assertEquals(0, server.puts)

    reviewReset()
    backupRow("setting.agent.max_turns").assertTextContains("Now · 52\nAfter · 80")
    approveAll()
    server.peerTheme("system")
    server.expect("defaults", "read")
    choose("confirm")
    status("The settings changed or the review expired.")
    assertEquals(0, server.puts)
    assertEquals("system", server.current().child("display").text("theme"))

    reviewReset()
    backupRow("setting.display.theme").assertTextContains("Now · system\nAfter · light")
    approveAll()
    val patch = obj("display" to obj("theme" to "light"), "agent" to obj("max_turns" to 80),
        "toolsets" to JSONArray(listOf("terminal")))
    server.expect("defaults", "read", "put", "read", patch = patch)
    choose("confirm")
    status("Reset 3 settings. Verified with a fresh read.")
    val current = server.current()
    assertEquals(listOf("terminal"), current.namesOf("toolsets"))
    assertEquals("manual", current.child("approvals").text("mode"))
    assertEquals(80, current.child("agent").getInt("max_turns"))
    assertEquals("light", current.child("display").getString("theme"))
    finishIvy(1)
}

internal fun PrefsQaUi.uncertainReset() {
    ivyBackup()
    val server = wire.profile
    val agent = obj("max_turns" to 90)
    reviewReset()
    keepTools()
    server.expect("defaults", "read", "put", "read",
        patch = obj("display" to obj("theme" to "light"), "agent" to agent),
        result = PrefsQaProfile.Result.THEME_ONLY)
    choose("confirm")
    status("Only part of the save was confirmed.")
    await(hasText("Still unconfirmed — Maximum agent steps.", substring = true)).assertExists()
    server.expect("read")
    choose("verify")
    status("1 of 2 requested values match. Nothing was resent.")
    assertEquals(1, server.puts)
    assertEquals(52, server.current().child("agent").getInt("max_turns"))

    // Only a fresh review can submit the missing field. Its response is lost
    // after the change lands. Both subsequent checks must remain GET-only.
    reviewReset()
    ui.onNodeWithTag("profilebackup.setting.display.theme").assertDoesNotExist()
    keepTools()
    backupRow("confirm").assertTextContains("Reset 1 setting")
    server.expect("defaults", "read", "put", patch = obj("agent" to agent),
        result = PrefsQaProfile.Result.LOST_REPLY)
    choose("confirm")
    status("The save couldn’t be confirmed.")
    assertEquals(2, server.puts)
    server.expect("unavailable")
    choose("verify")
    status("Couldn’t check the current values. No changes were resent.")
    server.expect("read")
    choose("verify")
    status("1 of 1 requested values match. Nothing was resent.")
    ui.onNodeWithTag("profilebackup.verify").assertDoesNotExist()
    assertEquals(90, server.current().child("agent").getInt("max_turns"))
    assertEquals(listOf("terminal", "memory"), server.current().namesOf("toolsets"))
    finishIvy(2)
}

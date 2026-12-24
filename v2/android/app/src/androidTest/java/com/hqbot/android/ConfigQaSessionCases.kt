package com.hqbot.android

import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.test.espresso.Espresso
import org.json.JSONArray
import org.junit.Assert.*
import java.io.ByteArrayOutputStream

private fun ConfigQaUi.sessionSettings(search: String? = null) {
    wire.loadArchive()
    if (search == null) settings(SESSION_SETTINGS, "Archiving & Project Folder")
    else find(search, search)
    Espresso.closeSoftKeyboard()
    await(hasText("Sessions · Maple"))
    await(hasTestTag("sessions.archive.review"))
    wire.verify()
    retained()
}

private fun ConfigQaUi.archiveReview(on: Boolean) {
    await(hasTestTag("sessions.archive.review") and isEnabled()).performScrollTo().activate()
    await(dialog and hasText("Apply to Maple?"))
    val action = if (on) "Archive chats after 14 days" else "Stop archiving inactive chats"
    await(dialog and hasText("$action. Pinned sessions stay put. Chats already archived remain recoverable."))
    wire.verify()
}

private fun ConfigQaUi.applyArchive(on: Boolean) {
    wire.archive(on, 14)
    confirm("Apply")
    await(hasTestTag("sessions.archive.review") and hasText("Review changes") and !isEnabled())
    wire.verify()
    ui.runOnIdle { assertFalse(model.prefs.has(ARCHIVE_SETTINGS)) }
    retained()
}

internal fun ConfigQaUi.archivePolicy() {
    wire.seedSessionPair()
    restart()
    chat()
    until { ui.runOnIdle {
        val pair = model.threads.filter { it.profile == "default" && it.sid in setOf("kept", "shelved") }
        pair.size == 2 && pair.all { !it.archived && model.isPinned(it) == (it.sid == "kept") }
    } }
    sessionSettings()
    val toggle = hasText("Auto-Archive Stale Chats") and hasClickAction()
    val days = hasText("Archive after (days)") and hasSetTextAction()
    await(toggle).performScrollTo().activate()
    replace(await(days and entered("30")), "0")
    await(hasText("Enter a whole number of days, at least one."))
    ui.onNodeWithTag("sessions.archive.review").assertIsNotEnabled()
    replace(await(days), "14")
    archiveReview(true)
    confirm("Cancel")
    await(days and entered("14"))
    archiveReview(true)
    wire.changeElsewhere("default", obj("sessions" to obj("auto_archive" to true, "auto_archive_days" to 28)))
    wire.archive(true, 14, stale = true)
    confirm("Apply")
    await(hasText("This item changed. Refresh and review before saving."))
    wire.loadArchive()
    await(hasText("Try again") and hasClickAction()).performScrollTo().activate()
    replace(await(days and entered("28")), "14")
    archiveReview(true)
    applyArchive(true)

    wire.showAgedSessions()
    restart()
    chat()
    sessionSettings("Auto-Archive Stale Chats")
    await(days and entered("14"))
    await(toggle).performScrollTo().activate()
    ui.onNode(days).assertDoesNotExist()
    archiveReview(false)
    applyArchive(false)

    tab("sessions")
    await(hasText("Pinned palette"))
    ui.runOnIdle {
        val pinned = model.threads.single { it.sid == "kept" && it.profile == "default" }
        assertTrue(model.isPinned(pinned) && !pinned.archived)
    }
    tap(hasContentDescription("Filter and Sort"))
    tap(hasText("Archived"))
    tap(hasText("Paper palette"))
    await(hasText("Restore") and hasClickAction()).assertIsDisplayed()
    // The modal sheet owns a separate window. Route Back to the focused window,
    // rather than waiting for Espresso to focus the underlying activity.
    ui.waitForIdle()
    androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        .sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
    until { !present(hasText("Restore") and hasClickAction()) }
    retained()
}

private fun ConfigQaUi.saveFolder(path: String, available: Boolean) {
    val folder = hasSetTextAction() and hasText("Folder")
    replace(await(folder).performScrollTo(), path)
    wire.folder(path, available)
    await(hasText("Save folder") and hasClickAction()).performScrollTo().activate()
    if (available) {
        await(hasText("Saved for new chats on this device."))
        await(hasText("Clear folder"))
    } else await(hasText("Couldn’t open this folder. Check the path on the gateway."))
    wire.verify()
    ui.runOnIdle {
        val folders = model.prefs.child(FOLDER_DEFAULTS)
        if (available) assertEquals(path, folders.getString("default")) else assertFalse(folders.has("default"))
        assertFalse(folders.has("ivy"))
        assertTrue(model.selected?.cwd.isNullOrEmpty())
    }
    retained()
}

internal fun ConfigQaUi.projectFolder() {
    val override = "/studio/print room"
    sessionSettings()
    saveFolder("/studio/missing", false)
    saveFolder(override, true)
    chat()
    val first = newTurn("Compare both edges in this folder.", override)
    finishTurn(first)
    restart()
    chat()
    sessionSettings("Default Project Folder")
    await(hasSetTextAction() and hasText("Folder") and entered(override))
    await(hasText("Clear folder") and hasClickAction()).performScrollTo().activate()
    await(hasText("Using the Bot’s usual folder."))
    await(hasSetTextAction() and hasText("Folder") and entered(""))
    ui.runOnIdle { assertFalse(model.prefs.child(FOLDER_DEFAULTS).has("default")) }
    chat()
    val second = newTurn("Compare both edges in the usual folder.")
    assertNotEquals(first, second)
    finishTurn(second)
    restart()
    chat()
    ui.runOnIdle { assertFalse(model.prefs.child(FOLDER_DEFAULTS).has("default")) }
}

internal fun ConfigQaUi.reviewBotFolder() {
    val runtime = newTurn("Check the layout sample.", usualFolder = "/studio/bench")
    finishTurn(runtime)
    restart()
    chat()
}

// Use the actual new-chat and Send controls. Supply only the bytes a photo picker
// would return. Nothing is selected from a real device or photo collection.
private fun ConfigQaUi.newTurn(words: String, folder: String? = null, picture: ByteArray? = null,
                               usualFolder: String = "/studio"): String {
    tap(hasContentDescription("Chat Actions"))
    tap(popup and hasText("New Chat"))
    until { ui.runOnIdle { model.selected?.fresh == true && model.api?.profile == "default" && model.loading.isEmpty() } }
    replace(await(hasTestTag("composer") and isEnabled() and entered("")), words)
    if (picture != null) {
        ui.runOnIdle {
            model.attach(listOf(FileContent(Picked(id(), "Swatch.png", "image/png", picture.size), picture)))
        }
        await(hasTestTag("draft-attachments"))
        until { ui.runOnIdle { model.transfers.isEmpty() && model.draft().files.size == 1 } }
    }
    val send = await(hasTestTag("send") and isEnabled())
    val input = ui.runOnIdle { model.draft().input }
    val runtime = wire.newChat(words, input, folder, picture)
    send.activate()
    until { wire.settled() && ui.runOnIdle { model.sending.isEmpty() && model.chat?.runtime == runtime } }
    ui.runOnIdle {
        assertEquals("default", model.selected?.profile)
        assertEquals(folder ?: usualFolder, model.selected?.cwd)
        assertTrue(model.draft().empty && model.unconfirmed.isEmpty())
        val posted = checkNotNull(model.chat).rows.single { it.role == "user" }
        assertEquals("hq-$input", posted.inputId)
        assertEquals(words, posted.text)
        assertEquals(if (picture != null) 1 else 0, posted.media.size)
    }
    return runtime
}

private fun ConfigQaUi.finishTurn(runtime: String) {
    val answer = "The sample comparison is ready."
    event("message.complete", obj("text" to answer), runtime)
    until { ui.runOnIdle {
        model.chat?.let { it.runtime == runtime && !it.running && it.rows.lastOrNull()?.text == answer } == true
    } }
    ui.assertVisibleReply(answer)
}

internal fun ConfigQaUi.sendSwatchAndReviewQuestion() {
    val bitmap = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
    val png = try {
        bitmap.eraseColor(0xff74a5b6.toInt())
        ByteArrayOutputStream().use {
            check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
            it.toByteArray()
        }
    } finally { bitmap.recycle() }
    val runtime = newTurn("Which color matches this swatch?", picture = png)
    event("clarify.request", obj("prompt_id" to "sample-swatch", "execution_generation" to 2,
        "questions" to JSONArray()
            .put(obj("qid" to "finish", "question" to "Which finish should we compare?",
                "choices" to JSONArray(listOf("Matte", "Gloss"))))
            .put(obj("qid" to "paper", "question" to "Which paper?"))), runtime)
    await(hasText("Which finish should we compare?", substring = true))
    tap(hasText("Answer"))
    tap(dialog and hasText("Matte"))
    replace(await(dialog and hasTestTag("clarify.paper")).performScrollTo(), "Ivory")
    confirm("Later")
    tap(hasText("Continue answering"))
    await(dialog and hasText("Matte")).assertIsSelected()
    await(dialog and hasTestTag("clarify.paper") and entered("Ivory"))
    confirm("Later")
    await(hasText("Continue answering"))
    ui.runOnIdle { assertEquals("sample-swatch", model.chat?.questions?.single()?.id) }
    wire.verify()
    restart()
    chat()
    ui.onNodeWithText("Continue answering").assertDoesNotExist()
}

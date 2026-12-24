package com.hqbot.android

import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.test.platform.app.InstrumentationRegistry
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Run on a disposable device with no configured gateways. The sample workspace never opens a socket. */
@RunWith(AndroidJUnit4::class)
class PhoneTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    private fun waitFor(matcher: SemanticsMatcher) {
        ui.waitUntil(timeoutMillis = 12000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    }
    private fun tap(text: String) {
        waitFor(hasText(text))
        ui.onNodeWithText(text).performClick()
    }
    private fun hideKeyboard() {
        ui.waitForIdle()
        val activity = ui.activity
        val ime = androidx.core.view.WindowInsetsCompat.Type.ime()
        val dialog = ui.runOnUiThread {
            val decor = activity.window.decorView
            if (decor.hasWindowFocus()) {
                androidx.core.view.WindowCompat.getInsetsController(activity.window, decor).hide(ime)
                false
            } else true
        }
        // Sending a second, competing hide request can lose Espresso's result
        // callback after recreation. For the Activity, wait on the insets that
        // actually control the dock. Dialogs own a different input connection.
        if (dialog) androidx.test.espresso.Espresso.closeSoftKeyboard()
        else ui.waitUntil(8_000) {
            ui.runOnUiThread {
                androidx.core.view.ViewCompat.getRootWindowInsets(activity.window.decorView)?.isVisible(ime) == false
            }
        }
        ui.waitForIdle()
    }
    private fun dockItem(id: String): SemanticsMatcher {
        hideKeyboard()
        val tab = hasTestTag("tab-$id")
        val activity = ui.activity
        val ime = androidx.core.view.WindowInsetsCompat.Type.ime()
        var hiddenAgain = false
        ui.waitUntil(12_000) {
            // Changing Return to Send restarts the input connection. Its late IME
            // request may land after the previous connection was already hidden.
            val visible = ui.runOnUiThread {
                val decor = activity.window.decorView
                val raised = androidx.core.view.ViewCompat.getRootWindowInsets(decor)?.isVisible(ime) == true
                if (!hiddenAgain && raised && decor.hasWindowFocus()) {
                    androidx.core.view.WindowCompat.getInsetsController(activity.window, decor).hide(ime)
                    hiddenAgain = true
                }
                raised
            }
            !visible && ui.onAllNodes(tab).fetchSemanticsNodes().isNotEmpty()
        }
        return tab
    }
    private fun tab(id: String) {
        ui.onNode(dockItem(id)).performClick()
    }
    private fun sample() {
        waitFor(hasText("Try a sample workspace"))
        ui.onNodeWithText("Try a sample workspace").performScrollTo().performClick()
        waitFor(hasText("Otto"))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(Engine.DEMO, model.engine)
            assertTrue(model.accounts.isEmpty())
            // Match the iPhone walkthrough, which enables the optional page field at setup.
            model.savePageActions(PageActions(enabled = true))
        }
    }
    private fun compose(chat: String, draft: String) {
        tap(chat)
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        ui.onNodeWithTag("composer").assertTextContains(draft)
    }

    private fun submitDraft() {
        waitFor(hasTestTag("send") and isEnabled())
        ui.onNodeWithTag("send").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
    }

    private fun capture(name: String) = ui.captureSample(ui.activity, name) {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        if (name.startsWith("setup-")) {
            ui.runOnIdle {
                assertNull(model.account)
                assertTrue(model.accounts.isEmpty() && !model.loginBusy && model.loginTarget == null)
            }
            ui.onAllNodes(hasSetTextAction()).assertAll(hasText(""))
        } else ui.runOnIdle { assertEquals(Engine.DEMO, model.engine) }
    }

    private fun findPage(label: String, query: String = label) {
        val more = dockItem("more")
        // The dock moves as the IME closes. Use its accessibility action during the transition.
        fun selectMore() { ui.onNode(more).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick) }
        selectMore()
        if (ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java].nav.page } != "more") selectMore()
        val field = hasTestTag("search-Search pages and settings")
        waitFor(field)
        ui.onNode(field).performTextReplacement(query)
        ui.onNode(field).assertTextContains(query)
        val result = hasText(label) and hasClickAction() and !hasSetTextAction()
        try {
            waitFor(result)
        } catch (timeout: ComposeTimeoutException) {
            ui.onNode(field).assertTextContains(query)
            capture("search-failure")
            throw AssertionError("Missing sample search result for $label", timeout)
        }
        ui.onNode(result).performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
    }

    @Test fun aWebsiteItemIsScopedToOneBotAndDoesNotEnterChat() {
        sample()
        compose("Otto", "Please keep this separate")
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.chat!!.rows }
        findPage("Passwords")
        tap("Add item")
        waitFor(hasText("Review sample"))
        capture("vault-editor")
        tap("Review sample")
        tap("Cancel")
        tap("Review sample")
        tap("Save sample")
        waitFor(hasText("Studio login") and hasClickAction())
        ui.onNode(hasText("Studio login") and hasClickAction()).performClick()
        waitFor(hasText("Website"))
        capture("vault-detail")
        ui.onNodeWithText("Delete item").performScrollTo().performClick()
        tap("Delete")
        waitFor(hasText("Add item"))
        ui.onNodeWithText("Studio login").assertDoesNotExist()
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Please keep this separate"))
        ui.runOnIdle { assertEquals(before, m.chat!!.rows) }
    }

    @Test fun botSettingsReviewStaysSeparateFromLocalPreferences() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Bot settings backup")
        fun action(id: String) {
            val tag = "profilebackup." + id
            waitFor(hasTestTag(tag))
            ui.onNodeWithTag(tag).performScrollTo().performClick()
        }
        waitFor(hasTestTag("profilebackup.export"))
        ui.runOnIdle { assertEquals(listOf("settings", "backup-reset", BOT_BACKUP), m.nav.stack) }
        capture("bot-backup")
        action("export")
        action("toggleAll")
        action("reviewExport")
        waitFor(hasText("Review export"))
        capture("bot-backup-review")
        action("confirm")
        waitFor(hasText("Exported ", substring = true))
        action("reset")
        waitFor(hasText("Review reset"))
        action("cancel")
        ui.onNodeWithText("Done").performScrollTo().performClick()
        waitFor(hasText("Reset local preferences"))
        ui.runOnIdle { assertEquals("backup-reset", m.nav.page) }
        ui.onNodeWithText("Bot settings backup").performScrollTo().performClick()
        waitFor(hasTestTag("profilebackup.import"))
    }

    @Test fun gatewayAlertRegistrationIsOptionalAndTheDemoStaysLocal() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Gateway alerts")
        waitFor(hasTestTag("setting-gatewayAlerts"))
        if (!ui.runOnIdle { m.prefs.optBoolean("notifications") }) {
            ui.onNodeWithText("Show alerts").performScrollTo().performClick()
        }
        waitFor(hasText("Gateway alerts") and hasClickAction())
        ui.onNodeWithText("Gateway alerts").performScrollTo().performClick()
        waitFor(hasText("Receive gateway alerts?"))
        capture("gateway-alerts")
        tap("Try alerts")
        waitFor(hasText("On in this demo. No device is registered."))
        ui.runOnIdle { assertTrue(m.inboxDemo) }
        ui.onNodeWithText("Gateway alerts").performScrollTo().performClick()
        tap("Turn off")
        ui.runOnIdle { assertFalse(m.inboxDemo) }
    }

    @Test fun swipeAcrossOnlyTheCurrentPhotosAndReviewTheMiddleOne() {
        sample()
        compose("Otto", "Keep all three")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val files = listOf(0xff74a5b6, 0xfff0cd9c, 0xff94b290).map { color ->
            val bitmap = Bitmap.createBitmap(360, 420, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(color.toInt())
            val data = java.io.ByteArrayOutputStream().use { output ->
                assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
                output.toByteArray()
            }
            bitmap.recycle()
            FileContent(Picked(id(), "Studio.png", "image/png", data.size), data)
        }
        ui.runOnIdle { model.attach(files) }
        waitFor(hasTestTag("draft-attachments"))
        val original = ui.runOnIdle { model.draft().files }
        ui.onNodeWithTag("draft-attachments").performScrollToIndex(1)
        ui.onNodeWithTag("draft-preview-" + original[1].id).performClick()
        fun page(n: Int) {
            waitFor(hasText("Photo " + n + " of 3"))
            waitFor(hasTestTag("viewer.canvas"))
            ui.runOnIdle { assertEquals(original[n - 1], model.previews.getValue(model.nav.tab).local) }
        }
        page(2)
        ui.onNodeWithTag("viewer.canvas").performTouchInput { swipeLeft() }
        page(3)
        ui.onNodeWithTag("viewer.next").assertIsNotEnabled()
        ui.onNodeWithTag("viewer.previous").performClick()
        page(2)
        ui.onNodeWithTag("viewer.zoom.in").performClick()
        ui.onNodeWithTag("viewer.canvas").performTouchInput { swipeRight() }
        page(2)
        capture("photo-group")
        ui.onNodeWithTag("viewer.markup").performClick()
        waitFor(hasTestTag("markup.canvas"))
        ui.onNodeWithTag("viewer.next").assertDoesNotExist()
        ui.onNodeWithTag("markup.canvas").performTouchInput {
            swipe(percentOffset(.30f, .44f), percentOffset(.65f, .56f), 200L)
        }
        waitFor(hasTestTag("markup.submit") and isEnabled())
        ui.onNodeWithTag("markup.submit").performClick()
        waitFor(hasTestTag("markup.confirm") and isEnabled())
        ui.onNodeWithTag("markup.confirm").performClick()
        waitFor(hasTestTag("composer"))
        val updated = ui.runOnIdle { model.draft() }
        assertEquals("Keep all three", updated.text)
        assertEquals(4, updated.files.size)
        assertEquals(original, updated.files.take(3))
        val copy = kotlinx.coroutines.runBlocking { model.file(updated.files.last()) }
        val annotated = android.graphics.BitmapFactory.decodeByteArray(copy, 0, copy.size)
        assertEquals(0xfff0cd9c.toInt(), annotated.getPixel(15, 15))
        annotated.recycle()
        submitDraft()
        waitFor(hasTestTag("chat-media"))
        ui.onAllNodesWithTag("chat-media").assertCountEquals(4)
        ui.waitUntil(10000) { ui.runOnIdle { model.sending.isEmpty() && model.chat?.running == false } }
        ui.onAllNodesWithTag("chat-media")[1].performScrollTo().assertIsDisplayed().performClick()
        ui.runOnIdle {
            val row = model.chat!!.rows.last { it.role == "user" }
            val cursor = model.previews[model.nav.tab]
            assertEquals("attachment", model.nav.page)
            assertEquals(row.key, cursor?.message)
            assertEquals(1, cursor?.slot)
            assertEquals(4, cursor?.sequence(listOf(row), emptyList())?.photos?.size)
        }
        try {
            waitFor(hasText("Photo 2 of 4"))
        } catch (failure: ComposeTimeoutException) {
            val current = ui.runOnIdle {
                val cursor = model.previews[model.nav.tab]
                val sequence = cursor?.sequence(model.chat?.rows.orEmpty(), model.draft().files)
                "page=${model.nav.page} selection=${cursor?.slot} count=${sequence?.photos?.size}"
            }
            val visible = ui.onAllNodes(isRoot()).fetchSemanticsNodes().indices.joinToString { index ->
                ui.onAllNodes(isRoot())[index].printToString(maxDepth = 6).take(1400)
            }
            throw AssertionError("$current $visible", failure)
        }
        waitFor(hasTestTag("viewer.canvas"))
        ui.onNodeWithTag("viewer.previous").performClick()
        waitFor(hasText("Photo 1 of 4"))
        ui.onNodeWithTag("viewer.previous").assertIsNotEnabled()
        ui.onNodeWithTag("viewer.close").performClick()
        waitFor(hasTestTag("composer"))
    }

    @Test fun markUpAPhotoAsACopyAndReopenItFromTheConversation() {
        sample()
        compose("Otto", "Keep my original note")
        hideKeyboard()
        val bitmap = Bitmap.createBitmap(480, 360, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(0xFFABD9DF.toInt())
        val canvas = android.graphics.Canvas(bitmap)
        val paint = android.graphics.Paint().apply { color = 0xFF2A536F.toInt() }
        canvas.drawRect(90f, 90f, 390f, 270f, paint)
        paint.color = 0xFFFEE1B3.toInt()
        canvas.drawCircle(230f, 180f, 65f, paint)
        val original = java.io.ByteArrayOutputStream().use { output ->
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
            output.toByteArray()
        }
        bitmap.recycle()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            model.attach(listOf(FileContent(Picked(id(), "Sample.png", "image/png", original.size), original)))
        }
        waitFor(hasTestTag("draft-attachments"))
        val first = ui.runOnIdle { model.draft().files.single() }
        ui.onNodeWithTag("draft-preview-" + first.id).performClick()
        waitFor(hasTestTag("viewer.canvas"))
        capture("photo-preview")
        ui.onNodeWithTag("viewer.markup").performClick()
        waitFor(hasTestTag("markup.canvas"))
        fun drawMark() = ui.onNodeWithTag("markup.canvas").performTouchInput {
            swipe(percentOffset(.32f, .52f), percentOffset(.66f, .48f), 300L)
        }
        drawMark()
        waitFor(hasTestTag("markup.undo") and isEnabled())
        ui.onNodeWithTag("markup.undo").performClick()
        ui.onNodeWithTag("markup.submit").assertIsNotEnabled()
        drawMark()
        waitFor(hasTestTag("markup.submit") and isEnabled())
        capture("photo-markup")
        ui.onNodeWithTag("markup.submit").performClick()
        waitFor(hasTestTag("markup.confirm") and isEnabled())
        capture("photo-review")
        ui.onNodeWithTag("markup.confirm").performClick()
        waitFor(hasTestTag("draft-attachments"))
        ui.waitUntil(10_000) { model.draft().files.size == 2 }
        val files = ui.runOnIdle { model.draft().files }
        assertEquals(first, files.first())
        assertNotEquals(first.id, files.last().id)
        assertEquals("image/png", files.last().mime)
        kotlinx.coroutines.runBlocking {
            assertArrayEquals(original, model.file(files.first()))
            assertFalse(original.contentEquals(model.file(files.last())))
        }
        ui.onNodeWithTag("composer").assertTextContains("Keep my original note")
        submitDraft()
        waitFor(hasTestTag("chat-media"))
        ui.onAllNodesWithTag("chat-media").assertCountEquals(2)
        ui.onAllNodesWithTag("chat-media")[1].performClick()
        waitFor(hasTestTag("viewer.canvas"))
        capture("photo-posted")
        ui.onNodeWithTag("viewer.close").performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertTrue(model.previews.isEmpty())
            assertTrue(model.draft().files.isEmpty())
            assertEquals(2, model.chat!!.rows.last { it.role == "user" }.media.size)
        }
    }

    @Test fun calendarReviewDropsUnselectedFieldsAndDoesNotGrantFutureReadAccess() {
        sample()
        compose("Otto", "Keep the notes")
        hideKeyboard()
        ui.onNodeWithContentDescription("Add to message").performClick()
        for (choice in listOf("Personal tools", "Calendar events", "Allow once")) {
            val label = hasText(choice) and hasClickAction()
            waitFor(label)
            ui.onNode(label).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        fun select(id: String) {
            val item = hasTestTag("agenda_" + id) and isEnabled()
            waitFor(item)
            ui.onNode(item).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        select("demo_deny")
        waitFor(hasTestTag("agenda_denied"))
        select("permission")
        select("preview")
        waitFor(hasTestTag("agenda_event_1"))
        capture("agenda")
        select("event_1")
        val preview = ui.onNodeWithTag("agenda_review")
        waitFor(hasTestTag("agenda_review") and hasText("09:30 UTC", substring = true))
        preview.assertTextEquals("Calendar event\nStarts · Mon, 14 Jun 2032 · 09:30 UTC")
        select("title")
        preview.assertTextContains("Jasper · Compare brass finishes", substring = true)
        select("title")
        select("end")
        preview.assertTextEquals("Calendar event\nStarts · Mon, 14 Jun 2032 · 09:30 UTC\nEnds · Mon, 14 Jun 2032 · 10:00 UTC")
        capture("agenda-review")
        select("insert")
        waitFor(hasText("Insert in draft?") or hasText("Insert this message?"))
        tap("Insert")
        waitFor(hasTestTag("composer") and hasText("10:00 UTC", substring = true))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            val text = model.draft().text
            assertTrue(text.startsWith("Keep the notes"))
            assertFalse(text.contains("brass"))
            assertFalse(model.prefs.toString().contains("brass"))
            assertFalse(model.prefs.toString().contains("09:30 UTC"))
            assertTrue(model.prefs.namesOf("personalTools").isEmpty())
            assertTrue(model.unconfirmed.isEmpty())
            val entries = com.hqbot.android.device.deviceHistory(model.prefs.optJSONArray("personalToolHistory"))
            assertTrue(entries.any { it.feature.key == "agenda" && it.action.name == "REVIEWED" })
            assertTrue(entries.any { it.feature.key == "agenda" && it.action.name == "DENIED" })
        }
    }

    @Test fun aMovementSessionNeedsTwoReviewsAndKeepsMeasurementsOutOfAccessHistory() {
        sample()
        compose("Otto", "Private draft")
        hideKeyboard()
        ui.onNodeWithContentDescription("Add to message").performClick()
        fun choose(label: String) {
            val button = hasText(label) and hasClickAction()
            waitFor(button)
            ui.onNode(button).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        for (label in listOf("Personal tools", "Movement", "Allow once", "Check step access",
                "Allow demo access", "Start session", "Add 12 demo steps", "Stop and review")) choose(label)
        waitFor(hasText("24 steps detected", substring = true))
        capture("movement-review")
        choose("Insert")
        waitFor(hasText("Insert in draft?") or hasText("Insert this message?"))
        choose("Insert")
        waitFor(hasTestTag("composer") and hasText("24 steps detected", substring = true))
        ui.onNodeWithTag("composer").assertTextContains("Private draft", substring = true)
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertFalse(model.prefs.toString().contains("24 steps"))
            assertTrue(model.unconfirmed.isEmpty())
        }
    }

    @Test fun reminderFileImportNeedsReviewAndBlocksRepeatSelections() {
        sample()
        compose("Otto", "Remember to review")
        findPage("Tasks")
        waitFor(hasContentDescription("Filters and options"))
        ui.onNodeWithContentDescription("Filters and options").performClick()
        waitFor(hasText("Import reminders"))
        ui.onNodeWithText("Import reminders").performScrollTo().performClick()
        fun run(tag: String) {
            val button = hasTestTag("reminders." + tag) and isEnabled()
            waitFor(button)
            ui.onNode(button).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        run("choose")
        waitFor(hasTestTag("reminders.selectAll"))
        capture("reminders-selection")
        ui.onNodeWithTag("reminders.review").assertIsNotEnabled()
        run("selectAll")
        run("review")
        waitFor(hasTestTag("reminders.confirm"))
        capture("reminders-review")
        run("confirm")
        waitFor(hasTestTag("reminders.results"))
        waitFor(hasText("Imported 3 of 3 into Inbox.", substring = true))
        capture("reminders-result")
        ui.onNodeWithTag("reminders.results").performScrollToNode(hasTestTag("reminders.more"))
        run("more")
        waitFor(hasText("No new reminders to import.", substring = true))
        ui.onNodeWithTag("reminders.review").assertDoesNotExist()
        run("done")
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Remember to review"))
    }

    @Test fun personalToolsUseOnlyReviewedFictionalDataAndKeepTheExistingDraft() {
        sample()
        compose("Otto", "Keep original")
        hideKeyboard()
        // The composer can still be settling as the dock comes back after IME dismissal.
        ui.onNodeWithContentDescription("Add to message").assertIsDisplayed()
            .performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        for (label in listOf("Personal tools", "Approximate location", "Allow once", "Check approximate location access",
                "Allow one snapshot", "Take snapshot")) {
            val choice = hasText(label) and hasClickAction() and isEnabled()
            try {
                waitFor(choice)
            } catch (error: ComposeTimeoutException) {
                throw AssertionError("Personal tools did not offer \"$label\"", error)
            }
            ui.onNode(choice).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        waitFor(hasText("Use in draft"))
        capture("location-review")
        tap("Use in draft")
        waitFor(hasText("Insert in draft?") or hasText("Insert this message?"))
        tap("Insert")
        waitFor(hasTestTag("composer") and hasText("37.8", substring = true))
        ui.onNodeWithTag("composer").assertTextContains("Keep original", substring = true)
        findPage("Personal tools", "location")
        waitFor(hasTestTag("setting-personalTools"))
        capture("device-access")
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(model.prefs.namesOf("personalTools").isEmpty())
            assertFalse(model.prefs.toString().contains("37.8"))
            assertTrue(model.unconfirmed.isEmpty())
        }
        findPage("Recent access")
        waitFor(hasTestTag("device.history"))
        ui.onNodeWithText("Allowed once").assertExists()
        ui.onNodeWithText("Preview opened").assertExists()
        ui.onNodeWithText("Reviewed for a chat draft").assertExists()
        ui.onNodeWithText("37.8", substring = true).assertDoesNotExist()
        capture("device-history")
        tap("Clear history")
        tap("Clear")
        waitFor(hasText("No recent access"))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("37.8", substring = true))
    }

    @Test fun findMovesBetweenOccurrencesWithinOneMessage() {
        sample()
        compose("Otto", "Map then map then MAP.")
        submitDraft()
        waitFor(hasText("Map then map then MAP."))
        hideKeyboard()
        ui.onNodeWithContentDescription("Chat Actions").performClick()
        tap("Find")
        waitFor(hasTestTag("search-Find in chat"))
        ui.onNodeWithTag("search-Find in chat").performTextReplacement("map")
        waitFor(hasText("1 of 3"))
        ui.onNodeWithTag("current-match", useUnmergedTree = true).assertTextContains("Map then map then MAP.")
        ui.onNodeWithContentDescription("Next match").performClick()
        waitFor(hasText("2 of 3"))
        hideKeyboard()
        capture("chat-find")
        ui.onNodeWithContentDescription("Previous match").performClick()
        waitFor(hasText("1 of 3"))
        ui.onNodeWithContentDescription("Previous match").performClick()
        waitFor(hasText("3 of 3"))
        ui.onNodeWithText("Done").performClick()
        ui.onNodeWithTag("search-Find in chat").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertIsDisplayed()
    }

    @Test fun chatEdgeFiltersByBotPreservesDraftsAndCanBeTurnedOff() {
        sample()
        compose("Ivy", "Bring back this draft")
        hideKeyboard()
        waitFor(hasTestTag("chat-edge"))
        ui.onNodeWithTag("chat-edge").performTouchInput {
            swipe(center, androidx.compose.ui.geometry.Offset(-width * 2f, centerY), 240)
        }
        waitFor(hasTestTag("chat-drawer"))
        waitFor(hasTestTag("drawer-chat-floor"))
        ui.onNodeWithTag("drawer-chat-weekly").assertDoesNotExist()
        capture("chat-drawer")
        ui.onNodeWithTag("drawer.search").performClick()
        val search = hasTestTag("search-Search this Bot’s chats")
        ui.onNode(search).performTextReplacement("floor")
        ui.onNodeWithTag("drawer-chat-reading-list").assertDoesNotExist()
        ui.onNodeWithTag("drawer-chat-floor").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").performTextReplacement("Floor plan note")
        hideKeyboard()
        ui.onNodeWithTag("chat-edge").performClick()
        waitFor(hasText("Bot Chat"))
        ui.onNode(hasText("Bot Chat") and hasClickAction()).performClick()
        waitFor(hasTestTag("composer") and hasText("Bring back this draft"))
        findPage("Swipe Left in a Bot’s Chat", "right edge")
        waitFor(hasTestTag("setting-swipeLeft"))
        ui.onNode(hasText("Swipe Left in a Bot’s Chat") and hasClickAction()).performScrollTo().performClick()
        waitFor(hasText("Chat edge tab"))
        capture("chat-edge-choices")
        ui.onNode(hasText("Off") and hasClickAction()).performScrollTo().performClick()
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("chat-edge").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Bring back this draft")
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("Floor plan note", model.drafts[threadKey("ivy", "floor")]!!.text)
            assertEquals(ChatEdge.OFF, ChatEdge.current(model.prefs))
        }
    }

    @Test fun sideQuestionUsesItsOwnInputAndLeavesTheMainChatAlone() {
        sample()
        compose("Otto", "Unfinished paragraph")
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val initial = ui.runOnIdle {
            m.set("swipeLeft", "sideQuestion")
            m.chat!!.rows
        }
        ui.onNodeWithTag("chat-edge").performClick()
        waitFor(hasTestTag("side-input"))
        ui.onNodeWithTag("side-input").performTextReplacement("Which box?")
        ui.onNodeWithTag("side-ask").performClick()
        waitFor(hasText("Add answer to draft"))
        hideKeyboard()
        capture("side-question")
        ui.onNodeWithContentDescription("Close side question").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Unfinished paragraph")
        ui.runOnIdle {
            assertEquals(initial, m.chat!!.rows)
            assertFalse(m.chat!!.running)
            assertTrue(m.unconfirmed.isEmpty())
        }
        ui.onNodeWithTag("composer").performTextReplacement("/btw Which sample?")
        submitDraft()
        waitFor(hasTestTag("side-input"))
        ui.onNodeWithTag("side-input").assertTextContains("Which sample?")
        ui.onNodeWithContentDescription("Close side question").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("/btw Which sample?")
        ui.runOnIdle { assertEquals(1, m.sideDesk.chats.values.single().size) }
    }

    @Test fun maintenanceRequiresReviewTracksCompletionAndKeepsDraft() {
        sample()
        compose("Otto", "Leave this here during maintenance")
        findPage("Gateway maintenance", "restart Hermes")
        fun step(name: String) {
            val enabled = hasTestTag("maintenance." + name) and isEnabled()
            waitFor(enabled)
            if (name == "cancel" || name == "confirm") ui.onNode(enabled).performClick()
            else ui.onNode(enabled).performScrollTo().performClick()
        }
        step("check")
        step("reviewUpdate")
        waitFor(hasTestTag("maintenance.review"))
        capture("maintenance-review")
        step("cancel")
        ui.onNodeWithTag("maintenance.progress").assertDoesNotExist()
        step("reviewUpdate")
        step("confirm")
        waitFor(hasTestTag("maintenance.progress") and hasText("Hermes updated", substring = true))
        capture("maintenance-result")
        step("demo.Working")
        step("reviewRestart")
        waitFor(hasTestTag("maintenance.status"))
        ui.onNodeWithTag("maintenance.confirm").assertDoesNotExist()
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Status & Maintenance"))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Leave this here during maintenance"))
    }

    @Test fun eventReviewIsOptionalAndNeverIncludesTheChat() {
        sample()
        compose("Otto", "Private project instructions")
        findPage("Help and diagnostics", "diagnostics")
        fun selectTag(tag: String) {
            waitFor(hasTestTag(tag))
            ui.onNodeWithTag(tag).performScrollTo().performClick()
        }
        selectTag("support.events")
        selectTag("diagnostics.error")
        selectTag("diagnostics.timing")
        selectTag("diagnostics.flag")
        waitFor(hasText("Recent events · 3"))
        capture("event-log")
        selectTag("diagnostics.review")
        waitFor(hasTestTag("support.androidApi"))
        ui.onNodeWithTag("support.preview").assertDoesNotExist()
        selectTag("support.events")
        waitFor(hasTestTag("support.preview"))
        val preview = ui.onNodeWithTag("support.preview").performScrollTo().fetchSemanticsNode()
            .config[androidx.compose.ui.semantics.SemanticsProperties.Text].single().text
        val report = org.json.JSONObject(preview)
        assertTrue(report.getBoolean("demo"))
        assertEquals(2, report.length())
        assertEquals("""["timeout","slow_frame","flag"]""", report.getJSONArray("events").toString())
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("support.guide"))
        selectTag("support.events")
        selectTag("diagnostics.clear")
        waitFor(hasText("No events in this session."))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Private project instructions"))
    }

    @Test fun diagnosticReviewIsOptInAndOpensInsideAbout() {
        sample()
        compose("Otto", "Keep this outside the report")
        findPage("Help and diagnostics", "diagnostics")
        waitFor(hasTestTag("support.diagnostics"))
        capture("help")
        ui.onNodeWithTag("support.diagnostics").performScrollTo().performClick()
        waitFor(hasTestTag("support.androidApi"))
        ui.onNodeWithTag("support.preview").assertDoesNotExist()
        ui.onNodeWithTag("support.androidApi").performScrollTo().performClick()
        waitFor(hasTestTag("support.preview"))
        ui.onNodeWithTag("support.preview").performScrollTo().assertTextContains("androidApi", substring = true)
        val node = ui.onNodeWithTag("support.preview").fetchSemanticsNode()
        val report = node.config[androidx.compose.ui.semantics.SemanticsProperties.Text].single().text
        val fields = org.json.JSONObject(report)
        assertEquals(2, fields.length())
        assertTrue(fields.getBoolean("demo"))
        assertFalse(report.contains("Otto"))
        assertFalse(report.contains("Keep this"))
        ui.onNodeWithText("Copy report").assertDoesNotExist()
        capture("diagnostics")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("support.guide"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("HQ Bot for Android"))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this outside the report")
    }

    @Test fun browserSettingDeepLinkRestrictsOnlySelectedBot() {
        sample()
        compose("Otto", "Choose a finish later")
        findPage("Local & private URLs", "localhost network")
        val access = hasText("Browser opens private addresses")
        waitFor(hasTestTag("browser.NETWORK"))
        ui.onNode(access and hasText("On")).assertIsDisplayed().performClick()
        waitFor(hasText("Restrict private addresses?"))
        ui.onNodeWithText("for Otto", substring = true).assertExists()
        capture("browser-settings-review")
        tap("Restrict access")
        waitFor(hasText("Demo updated."))
        ui.onNode(access and hasText("Off")).assertExists().assertHasNoClickAction()
        capture("browser-settings")
        if (ui.onAllNodesWithText("Ivy").fetchSemanticsNodes().isEmpty()) tap("Demo · Otto")
        tap("Ivy")
        waitFor(hasText("Demo · Ivy"))
        waitFor(hasText("Other tools allow private URLs") and hasText("On"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("settings.directory"))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Choose a finish later")
    }

    @Test fun lockedPageFieldsKeepExplicitSearchAndPrimaryDraftAcrossBotChoice() {
        waitFor(hasText("Try a sample workspace"))
        ui.onNodeWithText("Try a sample workspace").performScrollTo().performClick()
        waitFor(hasText("Otto"))
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle { assertFalse(m.pageActions.enabled) }
        ui.onNodeWithTag("page.chat.bots").assertDoesNotExist()
        ui.onNodeWithContentDescription("Search Bots").performClick()
        val input = hasTestTag("search-Search Bots")
        waitFor(input)
        ui.onNode(input).performTextReplacement("Ivy")
        ui.onNodeWithText("Herald").assertDoesNotExist()
        capture("bots-search")
        ui.onNodeWithContentDescription("Cancel search").performClick()
        waitFor(hasText("Herald"))
        tab("more")
        waitFor(hasContentDescription("Search pages and settings"))
        ui.onNodeWithTag("search-Search pages and settings").assertDoesNotExist()
        ui.onNodeWithContentDescription("Search pages and settings").performClick()
        val more = hasTestTag("search-Search pages and settings")
        waitFor(more)
        ui.onNode(more).performTextReplacement("Quick Actions by Page")
        val shortcut = hasText("Show Quick Action Field") and hasClickAction() and !hasSetTextAction()
        waitFor(shortcut)
        ui.onNode(shortcut).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("setting-pageQuickActions"))
        ui.onNodeWithText("Show Quick Action Field").performScrollTo().performClick()
        waitFor(hasTestTag("page.settings.bots"))
        ui.onNodeWithTag("page.settings.sessions").performScrollTo()
        capture("page-choices")
        ui.onNodeWithTag("page.settings.sessions").onChild().performClick()
        waitFor(hasTestTag("page.choice.chat"))
        ui.onNodeWithTag("page.choice.chat").performClick()
        ui.runOnIdle {
            assertTrue(m.pageActions.enabled)
            assertEquals(PageAction.CHAT, m.pageActions.preference(ActionPage.SESSIONS))
        }
        tab("bots")
        waitFor(hasTestTag("page.chat.bots"))
        ui.onNodeWithContentDescription("Choose Main Bot").performClick()
        waitFor(hasTestTag("main.choice.ivy"))
        ui.onNodeWithTag("main.choice.ivy").performClick()
        waitFor(hasText("Chat with Ivy"))
        ui.onNodeWithTag("page.chat.bots").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").performTextReplacement("Ivy primary draft")
        ui.runOnIdle { assertEquals(threadKey("ivy", "finish"), m.selected?.key) }
        tab("sessions")
        waitFor(hasTestTag("page.chat.sessions"))
        ui.onNodeWithTag("page.chat.sessions").performClick()
        waitFor(hasTestTag("composer") and hasText("Ivy primary draft"))
        hideKeyboard()
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("page.chat.sessions"))
        ui.onNodeWithContentDescription("Choose Main Bot").performClick()
        tap("Ask Every Time")
        ui.onNodeWithTag("page.chat.sessions").performClick()
        waitFor(hasTestTag("main.choice.default"))
        ui.onNodeWithTag("main.choice.default").performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertEquals(threadKey("default", "weekly"), m.selected?.key)
            assertEquals("", m.prefs.opt(MAIN_CHAT_BOT))
            assertEquals("Ivy primary draft", m.drafts[threadKey("ivy", "finish")]?.text)
            assertTrue(m.unconfirmed.isEmpty())
        }
    }

    @Test fun botSwipeScopeFiltersAllChatsAndNeverMutes() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val ivy = hasTestTag("bot-row-ivy")
        waitFor(ivy)
        capture("bots-actions-start")
        fun drag(fraction: Float) {
            ui.onNode(ivy).performTouchInput {
                val start = androidx.compose.ui.geometry.Offset(width * .91f, centerY)
                swipe(start, start.copy(x = start.x - fraction * width), 265L)
            }
        }
        drag(.83f)
        waitFor(hasTestTag("drawer-chat-floor"))
        ui.onNodeWithTag("drawer.scope").assertTextContains("Ivy")
        ui.onNodeWithTag("drawer-chat-weekly").assertDoesNotExist()
        capture("bot-swipe-full")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(ivy)
        drag(.38f)
        waitFor(hasTestTag("swipe.ivy.Mute"))
        ui.onNodeWithTag("swipe.ivy.More").assertIsDisplayed()
        capture("bot-swipe-short")
        // Close the tray with a reverse drag. It must never count the original
        // reveal towards a full swipe, even on the narrowest phone.
        ui.onNode(ivy).performTouchInput {
            swipe(androidx.compose.ui.geometry.Offset(width * .13f, centerY),
                androidx.compose.ui.geometry.Offset(width * .73f, centerY), 190)
        }
        ui.onNodeWithTag("chat-drawer").assertDoesNotExist()
        ui.onNodeWithTag("swipe.ivy.Mute").assertDoesNotExist()
        ui.runOnIdle { assertFalse(m.prefs.isMuted("ivy")) }
        drag(.38f)
        waitFor(hasTestTag("swipe.ivy.Chats"))
        ui.onNodeWithTag("swipe.ivy.Chats").performClick()
        waitFor(hasTestTag("drawer-chat-floor"))
        ui.onNodeWithTag("drawer.scope").performClick()
        waitFor(hasTestTag("drawer.scope.all"))
        ui.onNodeWithTag("drawer.scope.all").performClick()
        waitFor(hasTestTag("drawer.primary.default"))
        ui.onNodeWithTag("drawer.primary.ivy").assertExists()
        capture("all-chats")
        ui.onNodeWithTag("drawer.working").performClick()
        ui.onNodeWithTag("drawer.working").assertIsSelected()
        waitFor(hasText("No other chats"))
        ui.onNodeWithTag("drawer.working").performClick()
        ui.onNodeWithTag("drawer.search").performClick()
        ui.onNodeWithTag("search-Search all chats").performTextReplacement("Ivy")
        ui.onNodeWithTag("drawer.primary.ivy").assertExists()
        // Otto’s Weekly priorities preview explicitly mentions Ivy. A text search includes
        // those matches too, unlike the owner-only filter tested above.
        ui.onNodeWithTag("drawer.primary.default").assertExists()
        ui.onNodeWithTag("drawer.primary.herald").assertDoesNotExist()
        ui.onNodeWithTag("search-Search all chats").performTextReplacement("Herald")
        ui.onNodeWithTag("drawer.primary.herald").assertExists()
        ui.onNodeWithTag("drawer.primary.ivy").assertDoesNotExist()
        ui.onNodeWithTag("drawer.primary.default").assertDoesNotExist()
        ui.onNodeWithContentDescription("Clear search").performClick()
        waitFor(hasTestTag("drawer.primary.default"))
        ui.onNodeWithContentDescription("Close chats").performClick()
        waitFor(ivy)
        ui.runOnIdle { assertEquals("bots", m.nav.page); assertFalse(m.prefs.isMuted("ivy")) }
        ui.onNodeWithContentDescription("Bot actions").performClick()
        tap("All Chats")
        waitFor(hasTestTag("drawer.primary.default"))
        ui.onNodeWithContentDescription("Close chats").performClick()
        waitFor(ivy)
        ui.onNodeWithContentDescription("Bot actions").performClick()
        tap("Filter and Sort")
        tap("Activity")
        capture("bots-filters")
        tap("Recently Active")
        waitFor(hasTestTag("bots.filter-token"))
        ui.onNodeWithTag("bots.filter-token").performClick()
        ui.onNodeWithTag("bots.filter-token").assertDoesNotExist()
    }

    @Test fun sectionsKeepMembershipOnCollapseRenameAndUndoWithoutSending() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun row(text: String) {
            val match = hasText(text) and hasAnyAncestor(isDialog()) and hasClickAction()
            waitFor(match)
            ui.onNode(match).performScrollTo().performClick()
        }
        fun member(sectionName: String) {
            ui.waitUntil(6000) {
                val groups = com.hqbot.android.botsections.botSections(model.bots.map(Bot::membership), model.sectionDocument)
                groups.any { it.name == sectionName && "ivy" in it.members }
            }
        }
        ui.onNodeWithContentDescription("Bot actions").performClick()
        tap("New Section")
        waitFor(hasText("Section name"))
        ui.onNodeWithText("Section name").performTextReplacement("Materials")
        tap("Create")
        waitFor(hasContentDescription("Manage Materials section"))
        ui.onNodeWithText("Ivy").performTouchInput { longClick() }
        waitFor(hasText("Move to Section"))
        ui.onNodeWithText("Move to Section").performScrollTo().performClick()
        row("Materials")
        tap("Move")
        member("Materials")
        waitFor(hasContentDescription("Manage Materials section"))
        ui.onNodeWithText("Materials").performClick()
        ui.onNodeWithText("Ivy").assertDoesNotExist()
        ui.onNodeWithText("Materials").performClick()
        waitFor(hasText("Ivy"))
        ui.onNodeWithContentDescription("Manage Materials section").performClick()
        row("Rename…")
        waitFor(hasText("Section name"))
        ui.onNodeWithText("Section name").performTextReplacement("Workshop")
        tap("Review")
        tap("Rename")
        member("Workshop")
        waitFor(hasContentDescription("Manage Workshop section"))
        ui.onNodeWithContentDescription("Manage Workshop section").performClick()
        row("Delete Section")
        waitFor(hasText("Delete section?"))
        capture("section-review")
        tap("Delete Section")
        waitFor(hasText("Section deleted"))
        member("Unassigned")
        tap("Undo")
        member("Workshop")
        ui.runOnIdle {
            assertFalse(model.prefs.has(BOT_SECTIONS))
            assertTrue(model.unconfirmed.isEmpty())
        }
    }

    @Test fun botMenuOpensGroupCreationAndFilteredRoomsExactly() {
        sample()
        ui.onNodeWithContentDescription("Bot actions").performClick()
        tap("New Group Chat")
        waitFor(hasTestTag("groups.name"))
        capture("bots-new-group")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("groups.new"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasContentDescription("Bot actions"))
        ui.onNodeWithContentDescription("Bot actions").performClick()
        tap("Filter and Sort")
        tap("Show")
        val groups = hasText("Group Chats") and hasAnyAncestor(hasTestTag("bots.filters"))
        waitFor(groups)
        ui.onNode(groups).performClick()
        waitFor(hasTestTag("bots.filter-token"))
        waitFor(hasText("Launch Room"))
        ui.onNodeWithTag("bot-row-ivy").assertDoesNotExist()
        capture("bots-only-rooms")
        tap("Launch Room")
        waitFor(hasText("Who can take the release notes?", substring = true))
    }

    @Test fun sessionsKeepQueryAndBotFilterWhenSwitchingToProjects() {
        sample()
        tab("sessions")
        val search = hasTestTag("search-Search conversations")
        waitFor(search)
        capture("sessions-shared-search")
        val pinned = hasTestTag("sessions.group.Pinned")
        waitFor(pinned)
        ui.onNode(pinned).performClick()
        ui.onNodeWithText("Weekly priorities").assertDoesNotExist()
        ui.onNode(pinned).performClick()
        waitFor(hasText("Weekly priorities"))
        tap("Projects")
        waitFor(hasContentDescription("New project"))
        waitFor(search)
        ui.onNode(search).performTextReplacement("Finish samples")
        waitFor(hasText("Finish samples") and !hasSetTextAction())
        hideKeyboard()
        capture("projects-filter-text")
        tap("Chats")
        ui.onNode(search).assertTextContains("Finish samples")
        ui.onNodeWithText("Flight options").assertDoesNotExist()
        ui.onNodeWithContentDescription("Clear search").performClick()
        waitFor(hasText("Flight options"))
        ui.onNodeWithContentDescription("Filter and Sort").performClick()
        val choice = hasText("Ivy") and hasClickAction()
        waitFor(choice)
        ui.onNode(choice).performScrollTo().performClick()
        val chip = hasTestTag("sessions.filter-strip")
        waitFor(chip)
        ui.onNodeWithText("Flight options").assertDoesNotExist()
        tap("Projects")
        waitFor(hasContentDescription("New project"))
        ui.onNode(chip).assertIsDisplayed()
        waitFor(hasText("Studio renovation"))
        capture("projects-filter-owner")
        tap("Chats")
        ui.onNode(chip).performClick()
        waitFor(hasText("Flight options"))
    }

    @Test fun botsSwitchBetweenFacesAndRowsAndPerBotChatsOpenExactly() {
        sample()
        fun menu(label: String) {
            ui.onNodeWithContentDescription("Bot actions").performClick()
            tap("Filter and Sort")
            waitFor(hasText(label))
            ui.onNodeWithText(label).performScrollTo().performClick()
        }
        menu("Pinned Bots")
        tap("Rows")
        menu("Chats Under Bots")
        tap("Pinned Only")
        waitFor(hasTestTag("under." + threadKey("default", "weekly")))
        ui.onNodeWithText("Ivy").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnLongClick)
        tap("Chats Under This Bot")
        tap("Pinned + 1 recent")
        val exact = hasTestTag("under." + threadKey("ivy", "finish"))
        waitFor(exact)
        capture("bots-rows")
        ui.onNodeWithTag("more.ivy").performScrollTo().performClick()
        waitFor(hasTestTag("drawer-chat-floor"))
        ui.onNodeWithTag("drawer-chat-floor").performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(threadKey("ivy", "floor"), m.selected?.key)
            assertEquals(ChatsUnder.PINNED, ChatsUnder.forBot(m.prefs, "default"))
            assertEquals(ChatsUnder.ONE, ChatsUnder.forBot(m.prefs, "ivy"))
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(exact)
        ui.onNode(exact).performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle { assertEquals(threadKey("ivy", "finish"), ViewModelProvider(ui.activity)[HqModel::class.java].selected?.key) }
    }

    @Test fun replyFileChangesFoldOpenAndHideIndependentlyOfReactions() {
        val model = sampleResponse("changes", "changes.reply")
        waitFor(hasText("2 files changed"))
        ui.onNodeWithText("Studio/Notes.md").assertDoesNotExist()
        capture("changes-folded")
        activate("changes.expand")
        waitFor(hasText("Studio/Notes.md"))
        waitFor(hasText("Studio/Queue.txt"))
        capture("changes-open")
        tap("Studio/Notes.md")
        waitFor(hasTestTag("changes.diff"))
        capture("changes-lines")
        androidx.test.espresso.Espresso.pressBack()
        ui.onNodeWithTag("composer").performTextReplacement("Do not lose my note")
        val reactions = ui.runOnIdle { model.prefs.opt("messageReactions") }
        fun choose(value: String) {
            findPage("File Changes", "collapse diffs")
            waitFor(hasTestTag("setting-" + FILE_CHANGES))
            ui.onNodeWithText("File Changes").performScrollTo().performClick()
            tap(value)
            tab("bots")
            waitFor(hasTestTag("composer") and hasText("Do not lose my note"))
            ui.runOnIdle { assertEquals(reactions, model.prefs.opt("messageReactions")) }
        }
        choose("Off")
        ui.onNodeWithTag("changes.reply").assertDoesNotExist()
        ui.runOnIdle {
            assertTrue(model.pages.any { it.id == "review" })
            assertTrue(model.chat!!.rows.any { it.inlineDiff != null })
        }
        choose("Open")
        waitFor(hasText("Studio/Queue.txt"))
        choose("Folded")
        waitFor(hasText("2 files changed"))
        ui.onNodeWithText("Studio/Notes.md").assertDoesNotExist()
    }

    @Test fun loadingTheConversationRetiresTheAddMenuAndKeepsItsDraft() {
        sample()
        compose("Otto", "Studio windows")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val add = hasContentDescription("Add to message")
        waitFor(add and isEnabled())
        ui.onNode(add).performSemanticsAction(SemanticsActions.OnClick)
        waitFor(hasText("Camera") and hasAnyAncestor(isPopup()))
        val key = ui.runOnIdle {
            requireNotNull(model.selected).key.also { model.loading[it] = true }
        }
        ui.onNode(add).assertIsNotEnabled()
        ui.onNodeWithText("Camera").assertDoesNotExist()
        ui.runOnIdle { model.loading.remove(key) }
        waitFor(add and isEnabled())
        ui.onNodeWithText("Camera").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Studio windows")
        ui.runOnIdle { assertNull(model.pendingPicker) }
    }

    @Test fun inlineCameraRetakePreservesTheDraftAndRespectsFlashChoices() {
        sample()
        compose("Otto", "Keep this photo caption")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun openCamera() {
            hideKeyboard()
            val add = hasContentDescription("Add to message") and isEnabled()
            waitFor(add)
            ui.onNode(add).assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
            tap("Camera")
            waitFor(hasTestTag("inline-camera.viewfinder"))
            waitFor(hasTestTag("inline-camera.shutter") and isEnabled())
        }
        fun flashSetting() {
            findPage("Remember Flash Setting", "camera photo auto")
            waitFor(hasTestTag("setting-rememberFlash"))
            ui.onNodeWithText("Remember Flash Setting").performScrollTo().performClick()
            tab("bots")
        }
        openCamera()
        activate("inline-camera.flash")
        ui.runOnIdle { assertFalse(model.prefs.has("cameraFlash")) }
        activate("inline-camera.close")
        flashSetting()
        openCamera()
        activate("inline-camera.flash")
        activate("inline-camera.grid")
        ui.runOnIdle { assertEquals("on", model.prefs.text("cameraFlash")) }
        capture("camera")
        activate("inline-camera.shutter")
        waitFor(hasTestTag("inline-camera.review"))
        capture("camera-review")
        ui.runOnIdle { assertTrue(model.draft().files.isEmpty()) }
        activate("inline-camera.retake")
        waitFor(hasTestTag("inline-camera.shutter") and isEnabled())
        activate("inline-camera.flip")
        waitFor(hasTestTag("inline-camera.shutter") and isEnabled())
        activate("inline-camera.shutter")
        waitFor(hasTestTag("inline-camera.use"))
        activate("inline-camera.use")
        ui.waitUntil(12000) { model.pendingPicker == null && model.draft().files.size == 1 }
        ui.onNodeWithTag("composer").assertTextContains("Keep this photo caption")
        ui.runOnIdle {
            assertEquals("image/jpeg", model.draft().files.single().mime)
            assertTrue(model.chat?.rows.orEmpty().none { it.text == "Keep this photo caption" })
        }
        flashSetting()
        ui.runOnIdle {
            assertFalse(model.prefs.has("cameraFlash"))
            assertEquals(1, model.draft().files.size)
        }
    }

    @Test fun chatActionShortcutsCanPinAndUnpinWithoutLosingTheDraftOrOpeningADifferentChat() {
        sample()
        val words = "Keep the studio list"
        compose("Otto", words)
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val current = ui.runOnIdle { m.selected!! }
        val wasPinned = ui.runOnIdle { m.isPinned(current) }
        for (pin in listOf(!wasPinned, wasPinned)) {
            ui.onNodeWithContentDescription("Chat Actions").performClick()
            waitFor(hasTestTag("chat.actions"))
            val popup = hasAnyAncestor(isPopup()) and hasClickAction()
            for (label in listOf("Share", "Find", "Session Info"))
                ui.onNode(popup and hasText(label)).assertIsDisplayed()
            ui.onNode(popup and hasText(if (pin) "Pin" else "Unpin"))
                .performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
            ui.waitUntil(5000) { ui.onAllNodesWithTag("chat.actions").fetchSemanticsNodes().isEmpty() }
            ui.runOnIdle {
                assertEquals(current.key, m.selected!!.key)
                assertEquals(pin, m.isPinned(current))
                assertEquals(words, m.draft().text)
            }
        }
    }

    @Test fun m16BookmarksLinksAndBrowserReturnToTheSameFilteredLibraryAndDraft() {
        sample()
        compose("Otto", "/links")
        submitDraft()
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val demo = com.hqbot.android.weblinks.WebLinkDemoData
        waitFor(hasContentDescription(demo.title, substring = true) and hasClickAction())
        val thread = ui.runOnIdle { m.selected!!.key }
        val words = "Keep my note about the roof"
        ui.onNodeWithTag("composer").performTextReplacement(words)
        hideKeyboard()
        fun action(match: SemanticsMatcher) {
            waitFor(match and hasClickAction())
            ui.onNode(match and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        }
        // Markdown and link cards expose their own actions outside the bubble’s merged text.
        val reply = hasTestTag("bubble-assistant") and
            hasAnyDescendant(hasContentDescription(demo.title, substring = true))
        waitFor(reply)
        ui.onNode(reply).performSemanticsAction(SemanticsActions.OnLongClick)
        action(hasText("Bookmark"))
        action(hasContentDescription("Chat Actions"))
        action(hasText("Inspector") and hasAnyAncestor(isPopup()))
        action(hasText("Library"))
        val list = ui.onNodeWithTag("inspector.library")
        val book = hasText("Here are the notes", substring = true) and hasClickAction() and
            hasAnyAncestor(hasTestTag("inspector.library"))
        waitFor(book)
        waitFor(hasText("Links in this chat"))
        capture("library-bookmarks")
        action(book)
        waitFor(hasTestTag("library.bookmark.text"))
        ui.onNodeWithTag("library.bookmark.text").assertTextContains(demo.message)
        tap("Done")
        val search = ui.onNodeWithTag("search-Search bookmarks, links and files")
        search.performTextReplacement("field-notes")
        search.performImeAction()
        val link = hasText(demo.guide) and hasClickAction() and !hasSetTextAction()
        list.performScrollToNode(link)
        action(link)
        waitFor(hasText("Open sample link?"))
        tap("Cancel")
        ui.runOnIdle { assertNull(m.browserTabs[thread]) }
        action(link)
        tap("Open in HQ")
        waitFor(hasTestTag("browser.url") and hasText(demo.guide))
        ui.runOnIdle {
            assertEquals(thread, m.selected!!.key)
            assertEquals(words, m.draft().text)
            m.back()
        }
        waitFor(hasTestTag("inspector.library"))
        search.assertTextContains("field-notes")
        list.performScrollToNode(link)
        ui.onNodeWithContentDescription("Clear search").performClick()
        action(hasContentDescription("Remove Bookmark"))
        waitFor(hasText("Hold a message and choose Bookmark", substring = true))
        ui.runOnIdle {
            assertFalse(m.prefs.child("saved").keys().asSequence().any { it.startsWith(thread + "/") })
            m.back()
        }
        waitFor(hasTestTag("composer") and hasText(words))
        ui.runOnIdle {
            assertEquals(thread, m.selected!!.key)
            assertEquals(demo.guide, m.webTabs(thread).active.address)
            assertTrue(m.chat!!.rows.none { it.text == words })
        }
    }

    @Test fun reviewedWebsiteCardOpensInTheSameChatWithoutChangingItsDraft() {
        sample()
        compose("Otto", "/links")
        submitDraft()
        hideKeyboard()
        val title = com.hqbot.android.weblinks.WebLinkDemoData.title
        val guide = com.hqbot.android.weblinks.WebLinkDemoData.guide
        val card = hasContentDescription(title, substring = true) and hasClickAction()
        try {
            waitFor(card)
        } catch (e: ComposeTimeoutException) {
            capture("link-card-timeout")
            val state = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java].chat }
            val links = ui.onAllNodesWithTag("chat.link.card", useUnmergedTree = true).fetchSemanticsNodes()
            val last = state?.rows?.lastOrNull()
            throw AssertionError("Sample links count=" + links.size + " last role=" + last?.role +
                " complete=" + (last?.partial == false) + " has guide=" + (last?.text?.contains(guide) == true), e)
        }
        capture("link-cards")
        ui.onNodeWithTag("composer").performTextReplacement("Keep this separate")
        hideKeyboard()
        ui.onNode(card).performClick()
        waitFor(hasText(guide))
        tap("Cancel")
        ui.onNode(card).performClick()
        tap("Open in HQ")
        waitFor(hasText(title))
        ui.onNodeWithTag("browser.url").assertTextContains(guide)
        val model = ViewModelProvider(ui.activity)[HqModel::class.java]
        ui.runOnIdle {
            val owner = requireNotNull(model.selected).key
            assertEquals(guide, model.webTabs(owner).active.address)
            assertFalse(model.webTabs("other").tabs.any { it.address == guide })
            model.back()
        }
        waitFor(hasTestTag("composer") and hasText("Keep this separate"))
        findPage("Show link cards", "Load page titles")
        waitFor(hasTestTag("setting-" + LINK_PREVIEWS))
        ui.runOnIdle { assertFalse(model.prefs.has(LINK_PREVIEWS)) }
    }

    @Test fun bundledLicensesSearchAndBackRetainTheConversation() {
        sample()
        compose("Otto", "Save the library list")
        findPage("Open-source licenses", "acknowledgements")
        waitFor(hasTestTag("about.search"))
        ui.onNodeWithTag("about.search").performTextReplacement("jsoup")
        hideKeyboard()
        val row = "license-row-org.jsoup:jsoup:1.24.1"
        waitFor(hasTestTag(row))
        capture("license-list")
        activate(row)
        waitFor(hasTestTag("license.text"))
        capture("license-notice")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag(row))
        ui.onNodeWithTag("about.search").assertTextContains("jsoup")
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Save the library list"))
    }

    @Test fun allCompletionChoicesContainTheExpectedPcmAudio() {
        val resources = ui.activity.resources
        assertEquals(cueNames.size, soundFiles.size)
        assertEquals(14, soundFiles.toSet().size)
        for (res in soundFiles) {
            val data = resources.openRawResource(res).use { it.readBytes() }
            val header = java.nio.ByteBuffer.wrap(data).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            assertEquals("RIFF", String(data, 0, 4, Charsets.US_ASCII))
            assertEquals("WAVE", String(data, 8, 4, Charsets.US_ASCII))
            assertEquals(data.size - 8, header.getInt(4))
            assertEquals(1, header.getShort(20).toInt())
            assertEquals(1, header.getShort(22).toInt())
            assertEquals(16, header.getShort(34).toInt())
            assertEquals(data.size - 44, header.getInt(40))
            assertTrue((44 until data.size step 2).any { header.getShort(it).toInt() != 0 })
        }
    }

    @Test fun dictationReviewsLocalAndHermesTakesBeforeInsertion() {
        sample()
        compose("Otto", "Keep this text")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        hideKeyboard()
        val initial = ui.runOnIdle { m.draft() }
        fun dictate() {
            waitFor(hasContentDescription("Dictate"))
            ui.onNodeWithContentDescription("Dictate").performClick()
            waitFor(hasTestTag("dictation.start") and isEnabled())
        }
        dictate()
        capture("dictation-sources")
        activate("dictation.start")
        waitFor(hasTestTag("dictation.preview"))
        capture("dictation-live")
        activate("dictation.stop")
        waitFor(hasTestTag("dictation.words"))
        ui.onNodeWithTag("dictation.words").assertTextContains("Save two seats", substring = true)
        activate("dictation.close")
        ui.waitUntil(5000) { ui.onAllNodesWithTag("dictation.sheet").fetchSemanticsNodes().isEmpty() }
        ui.runOnIdle { assertEquals(initial, m.draft()); assertFalse(m.dictating) }
        dictate()
        activate("dictation.source.Hermes")
        activate("dictation.start")
        waitFor(hasTestTag("dictation.stop") and isEnabled())
        activate("dictation.stop")
        waitFor(hasTestTag("dictation.transcribe"))
        capture("dictation-hermes")
        ui.runOnIdle { assertEquals(initial, m.draft()) }
        activate("dictation.transcribe")
        waitFor(hasTestTag("dictation.words"))
        ui.onNodeWithTag("dictation.words").performTextReplacement("Two seats, please.")
        hideKeyboard()
        capture("dictation-review")
        activate("dictation.insert")
        waitFor(hasTestTag("composer") and hasText("Keep this text Two seats, please."))
        ui.runOnIdle {
            assertEquals(initial.copy(text = "Keep this text Two seats, please."), m.draft())
            assertNull(m.pendingPicker)
        }
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun hardwareDictationAndReplyCuesRespectPreferencesAndDraft() {
        sample()
        compose("Otto", "A draft on my phone")
        val model = ViewModelProvider(ui.activity)[HqModel::class.java]
        findPage("Dictation shortcut")
        val record = hasTestTag("dictation.record")
        waitFor(hasText("Ctrl + Shift + D"))
        ui.onNodeWithText("Dictation shortcut").performScrollTo().performClick()
        waitFor(record and isFocused())
        ui.onNode(record).performKeyInput {
            keyDown(Key.CtrlLeft)
            pressKey(Key.C)
            keyUp(Key.CtrlLeft)
        }
        waitFor(hasText("Reserved for text editing."))
        ui.onNodeWithTag("dictation.save").assertIsNotEnabled()
        ui.onNode(record).performKeyInput {
            keyDown(Key.CtrlLeft)
            keyDown(Key.ShiftLeft)
            pressKey(Key.J)
            keyUp(Key.ShiftLeft)
            keyUp(Key.CtrlLeft)
        }
        waitFor(hasText("Ctrl + Shift + J"))
        capture("dictation-key")
        activate("dictation.save")
        ui.runOnIdle { assertEquals(KeyChord('j', ctrl = true, shift = true), model.prefs.dictationKey()) }
        findPage("Completion sound")
        waitFor(hasText("Two-Note Comfort"))
        ui.onNodeWithText("Completion sound").performScrollTo().performClick()
        waitFor(hasTestTag("sound.choices"))
        ui.onNodeWithTag("sound.choices").performScrollToNode(hasTestTag("sound.choice.14"))
        activate("sound.choice.14")
        ui.onNodeWithTag("sound.choice.14").assertIsSelected()
        capture("completion-sound")
        tap("Done")
        waitFor(hasText("Music Box"))
        ui.onNodeWithText("New reply sound").performScrollTo().performClick()
        ui.runOnIdle {
            assertEquals(14, model.prefs.completionSound())
            assertFalse(model.prefs.optBoolean("replySound", true))
            assertEquals("A draft on my phone", model.draft().text)
            assertFalse(SharedDoc.SETTINGS.enabled(model.prefs))
        }
    }

    @Test fun sessionSettingsUseOnlyTheVerifiedBotFolderForNewChats() {
        sample()
        compose("Otto", "Keep the earlier note")
        val model = ViewModelProvider(ui.activity)[HqModel::class.java]
        findPage("Default Project Folder")
        val field = hasText("Folder") and hasSetTextAction()
        waitFor(field)
        fun save(path: String) {
            ui.onNode(field).performTextReplacement(path)
            hideKeyboard()
            ui.onNodeWithText("Save folder").performScrollTo()
                .performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        save("/studio/missing")
        waitFor(hasText("Couldn’t open this folder.", substring = true))
        ui.runOnIdle { assertFalse(model.prefs.child(FOLDER_DEFAULTS).has("default")) }
        save("/studio/gallery")
        waitFor(hasText("Clear folder"))
        capture("session-defaults")
        ui.runOnIdle {
            assertEquals("Keep the earlier note", model.draft().text)
            model.newChat(model.bots.single { it.key == "default" })
        }
        waitFor(hasTestTag("composer") and isEnabled())
        ui.onNodeWithTag("composer").performTextReplacement("Show the gallery schedule")
        submitDraft()
        ui.waitUntil(10000) { ui.runOnIdle { model.selected?.cwd == "/studio/gallery" && model.selected?.fresh == false } }
        findPage("Auto-Archive Stale Chats")
        val toggle = hasText("Auto-Archive Stale Chats") and hasClickAction()
        waitFor(toggle)
        ui.onNode(toggle).performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        ui.onNode(hasText("Archive after (days)") and hasSetTextAction()).performTextReplacement("14")
        hideKeyboard()
        ui.onNodeWithText("Review changes").performScrollTo().performClick()
        tap("Apply")
        ui.waitUntil(5000) { ui.runOnIdle {
            model.prefs.child(ARCHIVE_SETTINGS).child("default").optInt("auto_archive_days") == 14
        } }
        ui.onNodeWithText("Clear folder").performScrollTo().performClick()
        ui.runOnIdle {
            assertTrue(model.prefs.child(FOLDER_DEFAULTS).isNull("default"))
            assertTrue(model.prefs.child(ARCHIVE_SETTINGS).isNull("ivy"))
            assertEquals("/studio/gallery", model.selected?.cwd)
            model.newChat(model.bots.single { it.key == "default" })
        }
        waitFor(hasTestTag("composer") and isEnabled())
        ui.onNodeWithTag("composer").performTextReplacement("Use the usual folder")
        submitDraft()
        ui.waitUntil(10000) { ui.runOnIdle { model.selected?.fresh == false && model.selected?.cwd == "" } }
    }

    @Test fun twoPluginPagesKeepSearchPinAndDraftWithTheIntendedBot() {
        sample()
        compose("Otto", "My original question")
        tab("more")
        val model = ViewModelProvider(ui.activity)[HqModel::class.java]
        ui.waitUntil(10000) { ui.runOnIdle { model.pluginIndex?.pages?.isNotEmpty() == true } }
        val owners = ui.runOnIdle { model.pluginIndex!!.search("Field Notes") }
        assertEquals(2, owners.size)
        val ivy = owners.single { it.profile == "ivy" }.destination
        val otto = owners.single { it.profile == "default" }.destination
        ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Field Notes"))
        ui.onAllNodesWithText("Field Notes").assertCountEquals(1)
        ui.onNodeWithText("Field Notes").performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Moonflower watch"))
        ui.runOnIdle { assertEquals(otto, model.nav.page) }
        ui.onNodeWithContentDescription("Choose Bot").performClick()
        tap("Ivy")
        waitFor(hasText("Seed library"))
        ui.runOnIdle { assertEquals(ivy, model.nav.page) }
        ui.onNodeWithText("Moonflower watch").assertDoesNotExist()
        capture("plugin-notes-ivy")
        ui.onNodeWithContentDescription("Pin Field Notes").performClick()
        waitFor(hasTestTag("tab-" + ivy))
        ui.onNodeWithContentDescription("Back").performClick()
        val field = hasTestTag("search-Search pages and settings")
        waitFor(field)
        ui.onNode(field).performTextReplacement("Field Notes")
        val ottoResult = hasText("Field Notes") and hasText("Otto") and hasClickAction()
        val ivyResult = hasText("Field Notes") and hasText("Ivy") and hasClickAction()
        waitFor(ottoResult)
        waitFor(ivyResult)
        ui.onNode(ottoResult).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Moonflower watch"))
        capture("plugin-notes-otto")
        tab(ivy)
        waitFor(hasText("Seed library"))
        ui.onNodeWithText("Moonflower watch").assertDoesNotExist()
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("My original question"))
        ui.runOnIdle {
            assertEquals("default", model.selected?.profile)
            assertTrue(ivy in model.pins)
            assertFalse(otto in model.pins)
            assertEquals("My original question", model.draft().text)
        }
    }

    @Test fun checkInSuggestionUndoReviewAndDraftAreScopedToTheChat() {
        sample()
        compose("Otto", "/suggestions")
        submitDraft()
        hideKeyboard()
        fun choose(action: String) {
            val match = hasTestTag("suggestions." + action) and isEnabled()
            waitFor(match)
            ui.onNode(match).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        waitFor(hasTestTag("suggestions.deck"))
        waitFor(hasText("Draft the open studio agenda"))
        capture("check-in-suggestions")
        choose("hide")
        choose("undo")
        waitFor(hasText("Draft the open studio agenda"))
        ui.onNodeWithTag("composer").performTextReplacement("Save me")
        hideKeyboard()
        choose("review")
        waitFor(hasTestTag("suggestions.dialog"))
        capture("check-in-review")
        choose("draft")
        waitFor(hasTestTag("composer") and hasText("What would you do", substring = true))
        ui.onNodeWithTag("composer").assertTextContains("Save me", substring = true)
        choose("review")
        choose("start")
        val model = ViewModelProvider(ui.activity)[HqModel::class.java]
        ui.waitUntil(10000) { ui.runOnIdle {
            (model.api as? DemoGateway)?.suggestions(model.chat!!)?.state?.value?.sentTitles?.size == 1
        } }
        ui.runOnIdle {
            assertEquals(listOf("Draft the open studio agenda"),
                (model.api as DemoGateway).suggestions(model.chat!!).state.value.sentTitles)
            assertTrue(model.draft().text.contains("Save me"))
            assertTrue(model.chat!!.rows.none { it.text.contains("[Plan:") })
        }
        tab("bots")
        tap("Ivy")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("suggestions.deck").assertDoesNotExist()
        ui.runOnIdle {
            assertEquals("ivy", model.selected?.profile)
            assertTrue(model.draft().empty)
        }
    }

    @Test fun archiveUndoAndDeleteUndoProtectTheReviewedChat() {
        sample()
        tab("sessions")
        val key = threadKey("ivy", "floor")
        fun review(action: String) {
            ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Floor plan"))
            ui.onNodeWithText("Floor plan").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnLongClick)
            waitFor(hasText(action))
            ui.onNodeWithText(action).performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        review("Archive")
        waitFor(hasText("Chat archived"))
        tap("Undo")
        waitFor(hasText("Floor plan"))
        review("Delete Chat")
        waitFor(hasText("Deleting chat…"))
        capture("delete-undo")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(setOf(key), m.deletingKeys)
            assertFalse(m.threads.single { it.key == key }.archived)
        }
        tap("Undo")
        waitFor(hasText("Floor plan"))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertNull(m.sessionUndo)
            assertTrue(m.threads.any { it.key == key })
        }
    }

    @Test fun consecutiveChatDeletesShareOneUndoAndLosingForegroundKeepsBoth() {
        sample()
        tab("sessions")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val rows = setOf(threadKey("ivy", "floor"), threadKey("ivy", "reading-list"))
        fun remove(title: String) {
            ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(title))
            ui.onNodeWithText(title).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnLongClick)
            waitFor(hasText("Delete Chat"))
            ui.onNodeWithText("Delete Chat").performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
            ui.waitUntil(8000) { ui.runOnIdle { model.sessionUndo != null && !model.changing && !model.chatMenuVisible } }
        }
        remove("Floor plan")
        waitFor(hasText("Deleting chat…"))
        val first = ui.runOnIdle { requireNotNull(model.sessionUndo) }
        remove("Reading list")
        waitFor(hasText("Deleting 2 chats…"))
        capture("delete-batch")
        ui.runOnIdle {
            model.finishUndo(first, false)
            assertEquals(rows, model.deletingKeys)
            assertEquals(rows, model.threads.map { it.key }.intersect(rows))
        }
        tap("Undo")
        waitFor(hasText("Floor plan"))
        waitFor(hasText("Reading list"))
        ui.runOnIdle {
            assertNull(model.sessionUndo)
            model.deleteAfterUndo(model.threads.single { it.title == "Floor plan" })
        }
        waitFor(hasText("Deleting chat…"))
        ui.runOnIdle {
            val pending = requireNotNull(model.sessionUndo)
            model.foreground(false)
            model.finishUndo(pending, false)
            model.foreground(true)
            assertNull(model.sessionUndo)
            assertEquals(rows, model.threads.map { it.key }.intersect(rows))
        }
    }

    @Test fun batchDeletionCommitsOnlyUnchangedUnprotectedChats() {
        sample()
        tab("sessions")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val first = ui.runOnIdle { model.threads.single { it.title == "Floor plan" } }
        val second = ui.runOnIdle { model.threads.single { it.title == "Reading list" } }
        ui.runOnIdle {
            model.deleteAfterUndo(first.copy(protected = true))
            assertNull(model.sessionUndo)
            model.deleteAfterUndo(first)
        }
        waitFor(hasText("Deleting chat…"))
        ui.runOnIdle { model.deleteAfterUndo(second) }
        waitFor(hasText("Deleting 2 chats…"))
        ui.runOnIdle {
            model.drafts[second.key] = Draft(text = "New draft after review")
            model.finishUndo(requireNotNull(model.sessionUndo), false)
        }
        ui.waitUntil(8000) { ui.runOnIdle { !model.changing && model.deletingKeys.isEmpty() } }
        ui.runOnIdle {
            assertTrue(model.threads.none { it.key == first.key })
            assertTrue(model.threads.any { it.key == second.key })
            assertEquals("New draft after review", model.drafts[second.key]?.text)
        }
    }

    @Test fun taskAndManualShortcutsUnderAPortraitPreserveTheRosterAndSourceDraft() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            m.set("botPins", org.json.JSONArray(listOf("default", "ivy")))
            m.set("botChatShortcuts", org.json.JSONArray(listOf(threadKey("ivy", "floor"))))
        }
        val link = "under." + threadKey("ivy", "sample-lamps")
        waitFor(hasTestTag(link))
        ui.onNodeWithTag("bot.face.ivy").assertExists()
        ui.onNodeWithTag("under." + threadKey("ivy", "floor")).assertExists()
        ui.onNodeWithTag(link).assertTextContains("Task: Choose a finish for the lamps")
        capture("pinned-shortcuts")
        ui.onNodeWithTag(link).performClick()
        waitFor(hasTestTag("bubble-assistant"))
        ui.onNodeWithTag("composer").performTextReplacement("Check before choosing")
        hideKeyboard()
        ui.runOnIdle {
            assertEquals("brass", m.selected?.planChat?.item)
            assertEquals("sample-lamps", m.selected?.sid)
            assertEquals("ivy", m.selected?.profile)
            assertTrue(m.sending.isEmpty())
            m.back()
        }
        waitFor(hasTestTag("bot.face.ivy"))
        ui.onNodeWithTag(link).performClick()
        waitFor(hasTestTag("composer") and hasText("Check before choosing"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("bot.face.ivy"))
        ui.runOnIdle {
            assertTrue(m.prefs.text("pinnedLook") != "rows")
            m.set("showTasks", false)
        }
        ui.onNodeWithTag(link).assertDoesNotExist()
        ui.onNodeWithTag("under." + threadKey("ivy", "floor")).assertExists()
    }

    @Test fun showUnderBotAndMarkAllReadLeaveThePinAlone() {
        sample()
        tab("sessions")
        fun action(label: String) {
            ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Floor plan"))
            ui.onNodeWithText("Floor plan").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnLongClick)
            tap(label)
        }
        action("Show under Ivy")
        action("Mark as unread")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.threads.first { it.sid == "floor" }.unread)
        }
        ui.onNodeWithContentDescription("Filter and Sort").performClick()
        ui.onNodeWithText("Mark all as read").performScrollTo().performClick()
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.threads.none { it.unread })
            assertTrue(m.isPinned(m.threads.first { it.sid == "weekly" }))
        }
        tab("bots")
        waitFor(hasTestTag("under." + threadKey("ivy", "floor")))
        ui.onNodeWithTag("under." + threadKey("ivy", "floor")).performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle { assertEquals("floor", ViewModelProvider(ui.activity)[HqModel::class.java].selected?.sid) }
    }

    @Test fun raisedSettingsAndBotInfoKeepReadableLabelsInBothAppearances() {
        sample()
        tap("Otto")
        waitFor(hasTestTag("composer"))
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun legible(text: String, dark: Boolean) {
            // Semantics still expose the right title if both its glyphs and its
            // background render black. Sample only the unmerged text bounds.
            val label = ui.onNodeWithText(text, useUnmergedTree = true).assertIsDisplayed()
            ui.waitUntil(6_000) {
                val pixels = label.captureToImage().toPixelMap()
                var bright = 0
                var dim = 0
                for (y in 0 until pixels.height step 2) for (x in 0 until pixels.width step 2) {
                    val color = pixels[x, y]
                    if (color.green > .76f) bright++
                    if (color.green < .30f) dim++
                }
                val samples = (pixels.width + 1) / 2 * ((pixels.height + 1) / 2)
                bright >= 10 && dim >= 10 && (if (dark) dim else bright) > samples / 2
            }
        }
        for (dark in listOf(true, false)) {
            ui.runOnIdle { model.set("theme", if (dark) "dark" else "light") }
            tab("more")
            ui.onNodeWithContentDescription("Settings").performClick()
            waitFor(hasTestTag("settings.row.appearance"))
            legible("Settings", dark)
            legible("Studio · Demo", dark)
            legible("Appearance", dark)
            ui.onNodeWithContentDescription("Back").performClick()
            waitFor(hasTestTag("more.directory"))
            tab("bots")
            waitFor(hasTestTag("composer"))
            ui.onNodeWithContentDescription("Bot Info").performClick()
            waitFor(hasTestTag("bot.tab.SETTINGS"))
            legible("Bot Info", dark)
            ui.onNodeWithContentDescription("Back").performClick()
            waitFor(hasTestTag("composer"))
        }
    }

    @Test fun settingsSummarySearchAndBackPreserveTheOwningTabAndDraft() {
        sample()
        compose("Otto", "Keep this unsent while reviewing sound options")
        tab("more")
        ui.onNodeWithContentDescription("Settings").performClick()
        waitFor(hasTestTag("settings.row.appearance"))
        ui.onNodeWithTag("settings.row.gateway").assertTextContains("Studio · Demo")
        ui.onNodeWithTag("settings.row.appearance").assertTextContains("HQ")
        ui.onNodeWithTag("settings.row.edit-tabs").assertTextContains("Edit Tabs")
        ui.onNodeWithTag("settings.row.sounds").assertTextContains("Two-Note Comfort")
        capture("settings")
        ui.onNodeWithContentDescription("Search settings").performClick()
        val input = hasTestTag("search-Search settings")
        waitFor(input)
        ui.onNode(input).performTextReplacement("dark mode")
        hideKeyboard()
        tap("Appearance")
        waitFor(hasText("Accent"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(input and hasText("dark mode"))
        hideKeyboard()
        ui.onNodeWithContentDescription("Close search").performClick()
        waitFor(hasTestTag("settings.row.gateway"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("more.directory"))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep this unsent while reviewing sound options"))
    }

    @Test fun browserConfigurationIsThreeTapsFromAnotherTab() {
        sample()
        tab("more")
        ui.onNodeWithContentDescription("Settings").performClick()
        waitFor(hasTestTag("settings.directory"))
        ui.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Browser settings"))
        tap("Browser settings")
        waitFor(hasTestTag("browser.PROFILE"))
        ui.onNodeWithText("Demo · Otto").assertIsDisplayed()
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("settings.directory"))
    }

    @Test fun billingIsASettingsDetailAndDoesNotChangeBots() {
        sample()
        compose("Otto", "Budget for cabinets")
        findPage("Billing", "subscription")
        waitFor(hasTestTag("billing.list"))
        waitFor(hasTestTag("billing.available"))
        capture("billing")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("settings.directory"))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Budget for cabinets")
    }

    @Test fun directSearchTurnsOnReactionsAndTheDraftSurvives() {
        sample()
        compose("Otto", "Check the finish")
        hideKeyboard()
        findPage("Message reactions", "Tapback")
        waitFor(hasTestTag("setting-messageReactions"))
        ui.onNodeWithText("Message reactions").performScrollTo().performClick()
        tab("bots")
        waitFor(hasTestTag("bubble-assistant"))
        ui.onNodeWithTag("bubble-assistant").performTouchInput { longClick() }
        waitFor(hasTestTag("reaction.send.0"))
        capture("reactions")
        ui.onNodeWithTag("reaction.send.0").performClick()
        waitFor(hasContentDescription("Heart, 1, including you"))
        capture("heart")
        ui.onNodeWithTag("bubble-assistant").performTouchInput { longClick() }
        waitFor(hasContentDescription("Remove Heart"))
        ui.onNodeWithTag("reaction.send.0").performClick()
        ui.waitUntil(5000) { ui.onAllNodesWithContentDescription("Heart, 1, including you").fetchSemanticsNodes().isEmpty() }
        ui.onNodeWithTag("composer").assertTextContains("Check the finish")
    }

    @Test fun liveScreenNoticeOpensTheViewerAndClearsWhenTheTurnStops() {
        sample()
        compose("Otto", "/screen")
        hideKeyboard()
        submitDraft()
        waitFor(hasTestTag("presence.banner"))
        capture("screen-notice")
        ui.onNodeWithTag("presence.watch").performClick()
        waitFor(hasTestTag("viewer.watch"))
        ui.onNodeWithTag("viewer.give").assertDoesNotExist()
        ui.onNodeWithTag("viewer.watch").performClick()
        waitFor(hasText("View only"))
        ui.onNodeWithTag("viewer.stop").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Viewing stopped."))
        ui.onNodeWithTag("viewer.close").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasContentDescription("Stop reply"))
        tab("more")
        tab("bots")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle { assertNotNull(model.screens.active("default")) }
        waitFor(hasContentDescription("Stop reply"))
        ui.onNodeWithContentDescription("Stop reply").performClick()
        ui.waitUntil(6500) { ui.runOnIdle { model.screens.active("default") == null } }
        ui.onNodeWithTag("presence.banner").assertDoesNotExist()
    }

    @Test fun browserActivityLivesInChatAndTheBotSwitchRoundTrips() {
        sample()
        compose("Otto", "/watch")
        hideKeyboard()
        submitDraft()
        waitFor(hasTestTag("presence.browser"))
        ui.onNodeWithTag("presence.banner").assertDoesNotExist()
        capture("browser-activity")
        ui.onNodeWithTag("presence.watch").performClick()
        waitFor(hasTestTag("viewer.browser.0"))
        ui.onNodeWithTag("viewer.close").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasContentDescription("Stop reply"))
        ui.onNodeWithContentDescription("Stop reply").performClick()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.waitUntil(6500) { ui.runOnIdle { model.screens.state.tools.isEmpty() } }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        val label = hasText("Alert when it uses its computer")
        waitFor(label)
        ui.onNode(label).performScrollTo()
        capture("screen-switch")
        ui.onNode(label).performClick()
        ui.waitUntil(8000) { ui.runOnIdle { model.bot?.screenNotice == false } }
        ui.onNode(label).performScrollTo().performClick()
        ui.waitUntil(8000) { ui.runOnIdle { model.bot?.screenNotice == true } }
    }

    @Test fun reviewComputerScreenshotsAndReturnToTheSameDraft() {
        sample()
        compose("Otto", "Keep these field notes")
        hideKeyboard()
        ui.onNodeWithContentDescription("Chat Actions").performClick()
        waitFor(hasText("Computer"))
        ui.onNodeWithText("Computer").performScrollTo().performClick()
        waitFor(hasTestTag("stepshots.latest"))
        ui.onNodeWithTag("stepshots.latest").performScrollTo().performClick()
        waitFor(hasTestTag("stepshots.item.0"))
        capture("step-gallery")
        activate("stepshots.item.0")
        waitFor(hasTestTag("stepshots.image"))
        activate("stepshots.zoomIn")
        capture("step-picture")
        activate("stepshots.back")
        waitFor(hasTestTag("stepshots.list"))
        ui.onNodeWithTag("stepshots.list").performScrollToNode(hasTestTag("stepshots.item.2"))
        activate("stepshots.item.2")
        waitFor(hasText("This screenshot expired"))
        capture("step-expired")
        activate("stepshots.close")
        activate("viewer.close")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep these field notes")
    }

    @Test fun viewingRequiresSelectionAndControlAndReturnsWithDraft() {
        sample()
        compose("Otto", "Keep these field notes")
        hideKeyboard()
        fun action(key: String) {
            val target = hasTestTag("viewer." + key)
            waitFor(target and isEnabled())
            ui.onNode(target).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        for ((name, key) in listOf("Watch Browser" to "browser.0", "Computer" to "watch")) {
            ui.onNodeWithContentDescription("Chat Actions").performClick()
            waitFor(hasText(name))
            ui.onNodeWithText(name).performScrollTo().performClick()
            waitFor(hasTestTag("viewer." + key))
            ui.onNodeWithTag("viewer.give").assertDoesNotExist()
            action(key)
            waitFor(hasText("View only"))
            waitFor(hasTestTag("viewer.picture"))
            capture("view-" + if (name == "Computer") "computer" else "browser")
            action("take")
            waitFor(hasText("You have control"))
            if (name == "Computer") {
                action("keyboard")
                action("hold.Shift")
                action("key.Tab")
                waitFor(hasText("Sample input · Shift + Tab"))
                ui.onNodeWithTag("viewer.hold.Shift").performScrollTo()
                capture("computer-keys")
                ui.onNodeWithTag("viewer.type").performTextInput("Unsent studio note")
                hideKeyboard()
            } else {
                action("keyboard")
                waitFor(hasTestTag("watch.text"))
                ui.onNodeWithTag("watch.text").performTextReplacement("Willow")
                hideKeyboard()
                ui.onNodeWithTag("watch.insert").performScrollTo()
                capture("browser-keys")
                ui.onNodeWithTag("watch.insert").assertIsEnabled().performClick()
                waitFor(hasText("Sample browser input received"))
                ui.onNodeWithTag("watch.text").performTextReplacement("Unsent studio note")
                hideKeyboard()
            }
            action("give")
            waitFor(hasText("View only"))
            ui.onNodeWithTag("viewer.type").assertDoesNotExist()
            ui.onNodeWithTag("watch.text").assertDoesNotExist()
            ui.onNodeWithTag("viewer.keyboard").assertDoesNotExist()
            if (name == "Computer") {
                action("take")
                waitFor(hasText("You have control"))
                action("keyboard")
                ui.onNodeWithText("Unsent studio note").assertDoesNotExist()
                action("give")
                waitFor(hasText("View only"))
            }
            action("stop")
            waitFor(hasText("Viewing stopped."))
            action("close")
            waitFor(hasTestTag("composer"))
            ui.onNodeWithTag("composer").assertTextContains("Keep these field notes")
        }
    }

    private fun shareFromAnotherApp(missing: Boolean = false, clipOnly: Boolean = false) {
        hideKeyboard()
        val activity = ui.activity
        ui.runOnUiThread {
            activity.startActivity(Intent().setClassName(InstrumentationRegistry.getInstrumentation().context.packageName,
                "com.hqbot.android.ShareFixture").putExtra("missing", missing).putExtra("clipOnly", clipOnly))
        }
        // While the sender owns the foreground there is no Compose root to query.
        // Wait for delivery and resume on the original Activity before inspecting its dialog.
        ui.waitUntil(12_000) {
            ui.runOnUiThread {
                activity.lifecycle.currentState == androidx.lifecycle.Lifecycle.State.RESUMED &&
                    ViewModelProvider(activity)[HqModel::class.java].share != null
            }
        }
        waitFor(hasTestTag("share.review"))
        waitFor(hasTestTag("share.file.1"))
        ui.onNodeWithTag("share.file.2").assertDoesNotExist()
        ui.onNodeWithTag("share.message").assertTextContains("https://gallery.example/tour")
    }

    private fun chooseShareRecipient(name: String) {
        val field = hasTestTag("share.search")
        ui.onNodeWithTag("share.list").performScrollToNode(field)
        ui.onNode(field).performTextReplacement(name)
        hideKeyboard()
        val bot = hasText(name) and hasText("Bot Chat", substring = true) and
            hasClickAction() and hasAnyAncestor(hasTestTag("share.list")) and !hasSetTextAction()
        ui.onNodeWithTag("share.list").performScrollToNode(bot)
        ui.onNode(bot).performClick()
        waitFor(hasTestTag("share.insert") and isEnabled())
    }

    @Test fun incomingPhotosAndLinkCancelThenAppendExactlyOnceToTheSelectedDraft() {
        sample()
        compose("Otto", "Keep my first note")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.draft() }
        shareFromAnotherApp()
        chooseShareRecipient("Ivy")
        ui.onNodeWithTag("share.cancel").performClick()
        ui.runOnIdle {
            assertNull(m.share)
            assertEquals(before, m.draft())
            assertTrue(m.drafts.values.all { it.files.isEmpty() && it.links.isEmpty() })
        }
        shareFromAnotherApp()
        chooseShareRecipient("Otto")
        ui.onNodeWithTag("share.insert").assertTextContains("Append to draft").performClick()
        ui.waitUntil(12000) { ui.runOnIdle { m.share == null && m.draft().files.size == 2 } }
        waitFor(hasTestTag("composer") and hasText("Keep my first note"))
        ui.runOnIdle {
            assertEquals("default", m.selected?.profile)
            assertEquals(before.input, m.draft().input)
            assertEquals(listOf("maple", "ivy"), m.draft().files.map { it.name.substringBeforeLast('.') })
            assertEquals(listOf("https://gallery.example/tour"), m.draft().links)
            assertTrue(m.sending.isEmpty() && m.unconfirmed.isEmpty())
        }
    }

    @Test fun rotatingDuringShareKeepsTheEditedMessageRecipientAndExcludedPhoto() {
        sample()
        compose("Otto", "Keep my older note")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.draft() }
        shareFromAnotherApp()
        ui.onNodeWithTag("share.file.1").performClick()
        ui.onNodeWithTag("share.message").performTextReplacement("Only the maple")
        hideKeyboard()
        chooseShareRecipient("Ivy")
        val opening = ui.runOnIdle { checkNotNull(m.share) }
        ui.activityRule.scenario.recreate()
        waitFor(hasTestTag("share.insert") and isEnabled())
        ui.onNodeWithTag("share.list").performScrollToIndex(0)
        ui.onNodeWithTag("share.message").assertTextContains("Only the maple")
        ui.onNodeWithTag("share.file.1").assertIsOff()
        ui.onNodeWithTag("share.file.0").assertIsOn()
        ui.runOnIdle {
            assertSame(opening, m.share)
            assertEquals("ivy", opening.review.display.value.recipient?.profile)
            assertEquals("Ivy", opening.review.display.value.query)
            assertEquals(before, m.draft())
        }
        ui.onNodeWithTag("share.insert").assertIsDisplayed().assertIsEnabled().performClick()
        try {
            waitFor(hasTestTag("composer") and hasText("Only the maple"))
        } catch (timeout: ComposeTimeoutException) {
            val detail = ui.runOnIdle {
                "active=${m.share === opening} busy=${opening.review.working.value} " +
                    "error=${opening.review.display.value.error} failure=${m.shareFailure} " +
                    "foreground=${m.inForeground} page=${m.nav.page} recipient=${m.selected?.profile} " +
                    "text matches=${m.draft().text == "Only the maple"} files=${m.draft().files.size}"
            }
            throw AssertionError("Share after recreation. $detail", timeout)
        }
        ui.runOnIdle {
            assertNull(m.share)
            assertEquals("ivy", m.selected?.profile)
            assertEquals("maple", m.draft().files.single().name.substringBeforeLast('.'))
            assertTrue(m.drafts.values.contains(before))
            assertTrue(m.sending.isEmpty() && m.unconfirmed.isEmpty())
        }
    }

    @Test fun missingShareItemKeepsReviewAndCanBeRemovedBeforeRetrying() {
        sample()
        compose("Otto", "Original note")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.draft() }
        shareFromAnotherApp(missing = true, clipOnly = true)
        chooseShareRecipient("Ivy")
        ui.onNodeWithTag("share.insert").performClick()
        waitFor(hasTestTag("share.error"))
        ui.runOnIdle {
            assertEquals(before, m.draft())
            assertTrue(m.drafts.values.all { it.files.isEmpty() })
        }
        ui.onNodeWithTag("share.list").performScrollToIndex(0)
        ui.onNodeWithTag("share.file.1").performClick()
        ui.onNodeWithTag("share.message").performTextReplacement("Revised for Ivy")
        hideKeyboard()
        ui.onNodeWithTag("share.insert").performClick()
        waitFor(hasTestTag("composer") and hasText("Revised for Ivy"))
        ui.runOnIdle {
            assertEquals("ivy", m.selected?.profile)
            assertEquals("maple", m.draft().files.single().name.substringBeforeLast('.'))
            assertTrue(m.draft().links.isEmpty())
            assertTrue(m.drafts.values.contains(before))
            assertTrue(m.sending.isEmpty() && m.unconfirmed.isEmpty())
        }
    }

    private fun visitStudioFavorite(kind: String, vararg fields: Pair<String, String>): HqModel {
        sample()
        compose("Otto", "Keep this while opening a favorite")
        val model = ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            val scope = com.hqbot.android.quick.QuickScope.from(m.api!!)
            val tile = com.hqbot.android.quick.makeTile(kind, scope, id = "visit")
                .change("name" to "My saved target", *fields).resize("wide")
            m.saveFavorites(obj("tiles" to org.json.JSONArray().put(tile.data), "seeded" to true))
            m
        }
        findPage("Favorites", "quick actions")
        waitFor(hasTestTag("quick.tile.visit"))
        tap("My saved target")
        waitFor(hasTestTag("quick.review.open"))
        ui.onNodeWithTag("quick.review.open").performScrollTo().performClick()
        return model
    }

    private fun checkFavoriteDraft(m: HqModel, route: String) {
        ui.runOnIdle {
            assertEquals(route, m.nav.page)
            assertTrue(m.drafts.values.any { it.text == "Keep this while opening a favorite" })
            assertTrue(m.unconfirmed.isEmpty())
            assertFalse(m.sending.values.any { it })
        }
    }

    @Test fun favoriteShortcutOpensOneSavedActionWithoutSendingOrLosingEdits() {
        sample()
        compose("Otto", "Keep my pencil notes")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            val tile = obj("id" to "outlook", "kind" to "send", "bot" to "ivy", "name" to "Museum hours",
                "message" to "When do the doors open?", "wide" to true)
            model.saveFavorites(obj("tiles" to org.json.JSONArray().put(tile), "seeded" to true))
        }
        findPage("Favorites", "quick actions")
        waitFor(hasTestTag("quick.tile.outlook"))
        ui.onNodeWithContentDescription("Options for Museum hours").performClick()
        waitFor(hasTestTag("quick.pin"))
        ui.onNodeWithTag("quick.pin").performClick()
        waitFor(hasTestTag("quick.pin.name"))
        ui.onNodeWithTag("quick.pin.name").assertTextContains("HQ Favorite")
        ui.onNodeWithTag("quick.pin.confirm").performClick()
        val link = ui.runOnIdle {
            val token = checkNotNull(model.sampleFavoriteLink)
            assertTrue(FavoriteLauncher.valid(token))
            model.selectTab("bots")
            token
        }
        ui.waitForIdle()
        ui.runOnUiThread { ui.activity.startActivity(FavoriteLauncher.intent(ui.activity, link)) }
        waitFor(hasText("Review action"))
        waitFor(hasText("When do the doors open?"))
        ui.runOnIdle {
            assertTrue(model.favoriteQuestions.isEmpty() && model.sending.isEmpty() && model.unconfirmed.isEmpty())
            assertNull(model.favoriteVisit)
            assertEquals("Keep my pencil notes", model.draft().text)
        }
        ui.onNodeWithTag("quick.review.open").performScrollTo().performClick()
        waitFor(hasTestTag("composer") and hasText("When do the doors open?"))
        ui.runOnIdle {
            assertEquals("ivy", model.selected?.profile)
            assertTrue(model.drafts.values.any { it.text == "Keep my pencil notes" })
            assertTrue(model.sending.isEmpty() && model.unconfirmed.isEmpty())
        }
    }

    @Test fun favoriteTalkOpensTheChosenBotWithMicrophoneOff() {
        val m = visitStudioFavorite("talk", "bot" to "ivy", "botName" to "Ivy")
        waitFor(hasTestTag("calls.start"))
        ui.runOnIdle { assertEquals("ivy", m.selected?.profile) }
        ui.onNodeWithTag("calls.end").assertDoesNotExist()
        checkFavoriteDraft(m, "call")
    }

    @Test fun favoriteRoomOpensOnlyTheReviewedRoom() {
        val m = visitStudioFavorite("group-chat", "roomKey" to "gw:default/launch", "roomName" to "Launch Room")
        waitFor(hasTestTag("groups.composer"))
        waitFor(hasText("west entrance", substring = true))
        checkFavoriteDraft(m, "groups")
    }

    @Test fun favoriteFolderOpensOnTheNamedBotAndReturnsToItsParent() {
        val m = visitStudioFavorite("files-folder", "bot" to "ivy", "folderPath" to "/Studio/Design")
        waitFor(hasText("Notes.md"))
        waitFor(hasText("Sunrise.png"))
        checkFavoriteDraft(m, "files")
        ui.runOnIdle { assertEquals("default", m.selected?.profile) }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Design"))
        checkFavoriteDraft(m, "files")
    }

    @Test fun favoriteTileRequiresLocalApprovalBeforeOpeningTheExactReport() {
        val m = visitStudioFavorite("dashboard-tile", "pin" to "default\u001f/Studio/Reports/Brief.html",
            "pinName" to "Studio update")
        waitFor(hasText("Show this preview?"))
        ui.onNodeWithContentDescription("Report actions").assertDoesNotExist()
        ui.onNode(hasText("Show preview") and hasAnyAncestor(isDialog())).performClick()
        waitFor(hasContentDescription("Report actions"))
        waitFor(hasTestTag("tile.controls.toggle"))
        checkFavoriteDraft(m, "pinned")
    }

    @Test fun favoritesReviewTargetsOnlyTheNamedBotAndPreservesAnotherDraft() {
        sample()
        compose("Otto", "Keep the studio schedule")
        findPage("Favorites", "quick actions")
        val grid = hasTestTag("quick-actions.grid")
        waitFor(grid)
        capture("favorites")
        val brief = hasText("Brief") and hasClickAction()
        ui.onNode(grid).performScrollToNode(brief)
        ui.onNode(brief).performClick()
        waitFor(hasText("Review action"))
        ui.onNode(hasSetTextAction()).performTextInput("Summer trip")
        hideKeyboard()
        capture("favorite-review")
        ui.onNodeWithTag("quick.review.open").performScrollTo().performClick()
        waitFor(hasTestTag("composer") and hasText("Summer trip", substring = true))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("herald", model.selected?.profile)
            assertTrue(model.drafts.values.any { it.text == "Keep the studio schedule" })
            assertFalse(model.sending.values.any { it })
            assertTrue(model.unconfirmed.isEmpty())
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(grid)
        ui.onNodeWithTag("quick-actions.add").performClick()
        waitFor(hasTestTag("quick.add.new-chat"))
        capture("favorite-gallery")
    }

    @Test fun projectIconTabsKeepTheSelectedTealTileWhenBrowsingRing() {
        sample()
        tab("sessions")
        tap("Projects")
        tap("Studio renovation")
        val change = hasContentDescription("Change icon and color", substring = true)
        waitFor(change)
        ui.onNode(change).performScrollTo().performClick()
        fun select(tag: String) {
            val item = "project.look." + tag
            waitFor(hasTestTag(item))
            ui.onNodeWithTag(item).performScrollTo().performClick()
            ui.onNodeWithTag(item).assertIsSelected()
        }
        select("style.emoji")
        select("emoji.0")
        select("style.tile")
        select("symbol.star.square.fill")
        capture("project-icon-styles")
        select("style.ring")
        waitFor(hasContentDescription("Star · Teal · Tile", substring = true))
        ui.onNodeWithTag("project.look.save").performClick()
        waitFor(hasContentDescription("Change icon and color, Star · Teal · Tile"))
        ui.onNode(change).performClick()
        waitFor(hasTestTag("project.look.style.tile"))
        ui.onNodeWithTag("project.look.style.tile").assertIsSelected()
        select("style.letters")
        select("symbol.s.square")
        ui.onNodeWithTag("project.look.save").performClick()
        waitFor(hasContentDescription("Change icon and color, S · Teal · Letters"))
    }

    @Test fun projectsFromSessionsAndExactSearchReturnToTheRightFolder() {
        sample()
        tab("sessions")
        tap("Projects")
        waitFor(hasText("Studio renovation"))
        capture("projects")
        tap("Studio renovation")
        val start = hasContentDescription("New chat with Otto") and hasClickAction()
        waitFor(start)
        ui.onNodeWithContentDescription("New Chat").assertDoesNotExist()
        ui.onNodeWithText("Chats").assertDoesNotExist()
        capture("project-detail")
        ui.onNode(start).assertIsDisplayed().performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("studio", model.selected?.projectId)
            assertEquals("default", model.selected?.profile)
            assertEquals("/home/demo/Projects/studio", model.selected?.cwd)
            assertTrue(model.selected!!.fresh)
            assertTrue(model.draft().empty)
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(start)
        findPage("Field guide", "Field guide")
        waitFor(hasText("Search this project"))
        capture("project-found")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("search-Search pages and settings"))
        ui.onNodeWithTag("search-Search pages and settings").assertTextContains("Field guide")
    }

    @Test fun projectBackKeepsTheDirectorySearchAndTheNextChatUsesTheChosenFolder() {
        sample()
        compose("Otto", "Keep the original note")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        tab("sessions")
        tap("Projects")
        val search = hasTestTag("search-Search conversations")
        waitFor(search)
        ui.onNode(search).performTextReplacement("Summer")
        hideKeyboard()
        tap("Summer trip")
        val newChat = hasContentDescription("New chat with Wren") and isEnabled()
        waitFor(newChat)
        ui.onNodeWithContentDescription("New Chat").assertDoesNotExist()
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(search and hasText("Summer"))
        ui.onNodeWithContentDescription("Clear search").performClick()
        tap("Field guide")
        val ivy = hasContentDescription("New chat with Ivy") and isEnabled()
        waitFor(ivy)
        ui.onNode(newChat).assertDoesNotExist()
        ui.onNode(ivy).performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            val chat = checkNotNull(model.selected)
            assertEquals("ivy", chat.profile)
            assertEquals("guide", chat.projectId)
            assertEquals("/home/demo/Projects/field-guide", chat.cwd)
            assertTrue(chat.fresh)
            assertTrue(model.draft().empty)
            assertEquals("Keep the original note", model.drafts[original]?.text)
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(ivy)
    }

    @Test fun syncIsOptInByCategoryAndStoresNoChat() {
        sample()
        compose("Otto", "This stays on the phone")
        findPage("Sync", "synchronize")
        waitFor(hasTestTag("sync-settings"))
        capture("sync")
        tap("Appearance and chat")
        tap("Cancel")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.prefs.namesOf("synced").isEmpty())
            assertFalse(m.prefs.has("syncBase"))
        }
        tap("Appearance and chat")
        tap("Enable sync")
        waitFor(hasText("Up to date"))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(listOf("settings"), m.prefs.namesOf("synced"))
            assertTrue(m.prefs.child("syncBase").has("settings"))
            assertFalse(m.prefs.child("syncBase").toString().contains("This stays"))
        }
        tap("Appearance and chat")
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("This stays on the phone")
    }

    @Test fun botInfoCustomDefaultRequiresReviewAndPreservesSearchAndDraft() {
        sample()
        val draft = "Leave the existing conversation alone"
        compose("Otto", draft)
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key to model.bot!! }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        tap("Brain")
        tap("Default model")
        waitFor(hasTestTag("bot.detail.header"))
        val search = ui.onNodeWithTag("search-Search models and providers")
        waitFor(hasTestTag("bot.models.custom"))
        val custom = ui.onNodeWithTag("bot.models.custom")
        custom.performScrollTo().performTextReplacement("study sample")
        ui.onNodeWithText("Use this model").assertIsNotEnabled()
        custom.performTextReplacement("studio/marigold-v2")
        search.performTextReplacement("orchard sprout")
        waitFor(hasText("sprout") and hasText("orchard"))
        ui.onNodeWithTag("bot.models.custom").assertDoesNotExist()
        search.performTextClearance()
        hideKeyboard()
        ui.onNodeWithTag("bot.models").performScrollToNode(hasTestTag("bot.models.custom"))
        custom.assertTextContains("studio/marigold-v2")
        ui.onNodeWithText("Use this model").performScrollTo().performClick()
        waitFor(hasText("This ID isn’t in the menu", substring = true))
        tap("Cancel")
        ui.runOnIdle { assertEquals(original, model.selected!!.key to model.bot!!) }
        ui.onNodeWithText("Use this model").performScrollTo().performClick()
        waitFor(hasText("Change Bot default?"))
        ui.onNode(hasAnyAncestor(isDialog()) and hasText("Set default")).performClick()
        waitFor(hasTestTag("bot.tab.BRAIN") and isSelected())
        ui.runOnIdle {
            assertEquals("studio/marigold-v2", model.bot?.model)
            assertEquals(original.second.provider, model.bot?.provider)
            assertEquals(original.first, model.selected?.key)
        }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("composer") and hasText(draft))
    }

    @Test fun botInfoFollowsBrainChatsArtifactsAndSettingsBackToSameDraft() {
        sample()
        val draft = "Keep my annotation in the studio chat"
        compose("Otto", draft)
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        waitFor(hasText("View Screen"))
        if (ui.activity.resources.configuration.screenWidthDp < 700)
            ui.onNodeWithTag("tab-bots").assertDoesNotExist()
        capture("bot-info")
        tap("Brain")
        waitFor(hasText("Default model") and hasText("Sonnet"))
        capture("bot-brain")
        ui.onNodeWithText("Context window").performScrollTo().performClick()
        waitFor(hasText("Custom token limit"))
        waitFor(hasText("Demo · Bot · Otto"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("bot.tab.BRAIN") and isSelected())
        tap("Reasoning effort")
        waitFor(hasText("All Hermes settings"))
        waitFor(hasText("Reasoning effort", substring = true))
        capture("bot-effort")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("bot.tab.BRAIN") and isSelected())
        tap("Chats")
        waitFor(hasText("All Chats with Otto"))
        capture("bot-chats")
        tap("Artifacts")
        waitFor(hasTestTag("artifacts.list"))
        waitFor(hasText("Launch", substring = true))
        ui.onNodeWithContentDescription("Filter by Bot").assertDoesNotExist()
        capture("bot-artifacts")
        ui.onNodeWithTag("bot.tab.SETTINGS").performClick()
        waitFor(hasText("Mute Notifications"))
        capture("bot-settings")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains(draft)
        ui.runOnIdle { assertEquals(original, model.selected?.key) }
    }

    @Test fun botChatsReviewOneMembershipAndKeepTheOriginalDraft() {
        sample()
        val draft = "Keep this in Otto’s chat"
        compose("Otto", draft)
        hideKeyboard()
        ui.onNodeWithContentDescription("Bot Info").performClick()
        waitFor(hasTestTag("bot.tab.CHATS"))
        ui.onNodeWithTag("bot.tab.CHATS").performClick()
        fun openGroups() {
            waitFor(hasText("Add to Group Chat…"))
            ui.onNodeWithText("Add to Group Chat…").performScrollTo().performClick()
            waitFor(hasTestTag("bot.groups.list"))
        }
        val row = hasTestTag("bot.groups.row.gw:default/gallery")
        fun gallery(on: Boolean) {
            ui.onNodeWithTag("bot.groups.list").performScrollToKey("gw:default/gallery")
            val ready = row and isEnabled() and if (on) isOn() else isOff()
            waitFor(ready)
            ui.onNode(ready).assertIsDisplayed().performClick()
            waitFor(hasTestTag("bot.groups.confirm") and isEnabled())
        }
        openGroups()
        capture("bot-groups")
        gallery(false)
        tap("Cancel")
        gallery(false)
        ui.onNodeWithTag("bot.groups.confirm").performClick()
        waitFor(row and isOn())
        ui.onNodeWithContentDescription("Back to Bot chats").performClick()
        openGroups()
        gallery(true)
        ui.onNodeWithTag("bot.groups.confirm").performClick()
        waitFor(row and isOff())
        ui.onNodeWithContentDescription("Back to Bot chats").performClick()
        waitFor(hasTestTag("bot.tab.CHATS") and isSelected())
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains(draft)
    }

    @Test fun botSettingsKeepMessageColorsAndRosterChoicesWithOneBot() {
        sample()
        val draft = "Leave the sample in the original chat"
        compose("Otto", draft)
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        waitFor(hasTestTag("bot.tab.SETTINGS"))
        ui.onNodeWithTag("bot.tab.SETTINGS").performClick()
        waitFor(hasTestTag("bot.colors"))
        fun pick(label: String) {
            val item = hasAnyAncestor(hasTestTag("bot.colors")) and hasContentDescription(label)
            waitFor(item)
            ui.onNode(item).performScrollTo().performClick()
            ui.onNode(item).assertIsSelected()
        }
        pick("Face")
        capture("bot-colors")
        pick("Indigo")
        ui.onNodeWithContentDescription("Custom message color").performScrollTo().performClick()
        waitFor(hasSetTextAction() and hasText("Hex color"))
        ui.onNode(hasSetTextAction() and hasText("Hex color")).performTextReplacement("#EEDDAA")
        hideKeyboard()
        tap("Use color")
        waitFor(hasContentDescription("#EEDDAA") and isSelected())
        ui.runOnIdle {
            assertEquals("#EEDDAA", model.prefs.child(BOT_MESSAGE_COLORS).get("default"))
            assertFalse(model.prefs.child(BOT_MESSAGE_COLORS).has("ivy"))
        }
        ui.onNodeWithText("Pinned").performScrollTo().performClick()
        ui.runOnIdle { assertFalse("default" in botPins(model.bots, model.prefs)) }
        ui.onNodeWithText("Pinned").performScrollTo().performClick()
        ui.runOnIdle { assertTrue("default" in botPins(model.bots, model.prefs)) }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains(draft)
        capture("bot-bubbles")
        ui.onNodeWithContentDescription("Bot Info").performClick()
        waitFor(hasTestTag("bot.tab.ABOUT") and isSelected())
        ui.onNodeWithTag("bot.tab.SETTINGS").performClick()
        pick("Chat Bubbles")
        ui.runOnIdle {
            assertFalse(model.prefs.child(BOT_MESSAGE_COLORS).has("default"))
            assertEquals(original, model.selected?.key)
        }
    }

    @Test fun botInfoOpensTheCorrectCallAndMemoWithoutStartingEither() {
        sample()
        val draft = "Keep these voice notes"
        compose("Otto", draft)
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        tap("Talk")
        waitFor(hasTestTag("calls.start"))
        ui.runOnIdle { assertEquals(original, model.selected?.key); assertEquals(draft, model.draft().text) }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithContentDescription("Bot Info").performClick()
        tap("Memo")
        waitFor(hasTestTag("memo.record"))
        ui.onNodeWithTag("memo.close").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains(draft)
        ui.runOnIdle { assertEquals(original, model.selected?.key); assertTrue(model.draft().files.isEmpty()) }
    }

    // performScrollTo scrolls the nearest rail. Bring a nested picker into the editor's
    // vertical viewport as well so the touch always lands on an actual visible control.
    private fun SemanticsNodeInteraction.tapPortraitChoice() {
        performScrollTo()
        val editor = ui.onNodeWithTag("bot.face.editor")
        val viewport = editor.fetchSemanticsNode().boundsInRoot
        val item = fetchSemanticsNode()
        val dy = item.positionInRoot.y + item.size.height / 2f - viewport.center.y
        if (kotlin.math.abs(dy) + item.size.height / 2f > viewport.height / 2f) {
            editor.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, dy) }
        }
        assertIsDisplayed().performClick()
    }

    private fun openSamplePortrait(): HqModel {
        sample()
        tap("Otto")
        waitFor(hasContentDescription("Bot Info"))
        ui.onNodeWithContentDescription("Bot Info").performClick()
        tap("Edit")
        waitFor(hasTestTag("face.theme.hq"))
        return ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
    }

    @Test fun c18PortraitThemesAndPartControlsStayLocalUntilSave() {
        val m = openSamplePortrait()
        val before = ui.runOnIdle { m.bot!!.portrait() }
        fun choice(name: String) {
            val tag = "face." + name
            ui.onNodeWithTag(tag).tapPortraitChoice()
            ui.onNodeWithTag(tag).assertIsSelected()
        }
        fun remix() {
            ui.onNodeWithTag("face.remix").tapPortraitChoice()
            ui.onNodeWithContentDescription("Undo face change").tapPortraitChoice()
        }
        choice("theme.matrix")
        ui.onNodeWithContentDescription("Octagon face").tapPortraitChoice()
        ui.onNodeWithContentDescription("Octagon face").assertIsSelected()
        choice("theme.pixel")
        remix()
        choice("theme.orb")
        remix()
        choice("theme.dots")
        choice("pattern.bloom")
        choice("theme.robot")
        choice("shape.cat")
        choice("visor.goggles")
        choice("shell.chrome")
        choice("antenna.twin")
        choice("ears.headset")
        ui.onNodeWithTag("face.theme.robot").performScrollTo()
        capture("portrait-themes")
        ui.runOnIdle { assertEquals(before, m.styled(m.bot!!).portrait()) }
        ui.onNodeWithText("Save on this device").tapPortraitChoice()
        waitFor(hasText("Appearance saved on this device."))
        ui.runOnIdle {
            val style = m.styled(m.bot!!).portrait().style
            assertEquals("robot", style.theme)
            assertEquals("cat", style.robot)
            assertEquals("goggles", style.visor)
            assertEquals("chrome", style.shell)
            assertEquals("twin", style.antenna)
            assertEquals("headset", style.ears)
            assertEquals(before, m.bot!!.portrait())
        }
    }

    @Test fun c18DescriptionReviewsTheRobotOrEmojiAndUndoRestoresTheDesign() {
        val m = openSamplePortrait()
        fun choose(tag: String) = ui.onNodeWithTag("face." + tag).tapPortraitChoice()
        choose("describe")
        ui.onNodeWithTag("face.description").performTextReplacement("Blue robot with goggles")
        hideKeyboard()
        ui.onNodeWithTag("face.theme.hq").assertIsSelected()
        choose("use")
        ui.onNodeWithTag("face.theme.robot").assertIsSelected()
        ui.onNodeWithTag("face.visor.goggles").assertIsSelected()
        ui.onNodeWithContentDescription("Sky color").assertIsSelected()
        choose("theme.glyph")
        ui.onNodeWithTag("face.letters").performScrollTo().performTextReplacement("MH")
        hideKeyboard()
        choose("idea.2")
        ui.onNodeWithContentDescription("Undo face change").tapPortraitChoice()
        ui.onNodeWithTag("face.letters").assertTextContains("MH")
        ui.onNodeWithText("Save on this device").tapPortraitChoice()
        waitFor(hasText("Appearance saved on this device."))
        ui.runOnIdle { assertEquals("MH", m.styled(m.bot!!).portrait().style.glyph) }
    }

    @Test fun c18AllPortraitsDrawInBothAppearancesAndAtSmallSizes() {
        val art = HeadArt(ui.activity.assets)
        val robot = Bot("iris", "Iris")
        for (theme in FaceOptions.offeredThemes) for (dark in listOf(false, true)) {
            val choices = art.saved.ideas.suggestions(robot, theme, 0)
            for ((i, choice) in choices.withIndex()) {
                val side = if (i % 2 == 0) 24 else 128
                val painter: FacePainter = when (theme) {
                    "matrix" -> MatrixPainter(art.saved, choice, dark, side.toFloat(), if (i < 2) "thinking" else "")
                    "shape" -> ShapePainter(art.saved, choice, dark, side < 64)
                    "hq" -> continue // Already covered by the main avatar and animation checks.
                    else -> TilePainter(art, choice, side < 64)
                }
                val image = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
                val canvas = android.graphics.Canvas(image)
                painter.render(canvas, side.toFloat(), side.toFloat(), if (i % 3 == 0) art.motion.still("reading") else null)
                assertEquals(1, canvas.saveCount)
                val pixels = IntArray(side * side)
                image.getPixels(pixels, 0, side, 0, 0, side, side)
                assertTrue(theme, pixels.count { it ushr 24 > 0 } > pixels.size / 10)
                assertTrue(theme, pixels.toSet().size > 5)
                image.recycle()
            }
        }
    }

    @Test fun savedShapeSelectionSurvivesClosingBotInfoAndSwitchingBackToHq() {
        sample()
        tap("Otto")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun edit() {
            waitFor(hasContentDescription("Bot Info"))
            ui.onNodeWithContentDescription("Bot Info").performClick()
            tap("Edit")
        }
        edit()
        ui.onNodeWithText("Shapes").tapPortraitChoice()
        ui.onNodeWithContentDescription("Blob face").tapPortraitChoice()
        ui.onNodeWithContentDescription("Denim color").tapPortraitChoice()
        ui.onNodeWithText("Color").tapPortraitChoice()
        ui.onNodeWithText("Save on this device").tapPortraitChoice()
        waitFor(hasText("Appearance saved on this device."))
        ui.runOnIdle {
            val shape = m.styled(m.bot!!).portrait()
            assertEquals("blob", shape.form)
            assertEquals("denim", shape.tone)
            assertEquals(FaceStyle("shape", "color"), shape.style)
            assertFalse(m.bot!!.faceStyle.shapes)
        }
        repeat(2) { androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
            .sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK); ui.waitForIdle() }
        edit()
        ui.onNodeWithText("Shapes").assertIsSelected()
        ui.onNodeWithContentDescription("Denim color").assertIsSelected()
        ui.onNodeWithText("HQ").tapPortraitChoice()
        waitFor(hasContentDescription("Bunny face"))
        ui.onNodeWithText("Save on this device").tapPortraitChoice()
        ui.runOnIdle { assertFalse(m.styled(m.bot!!).faceStyle.shapes) }
    }

    @Test fun editARealPortraitAndShareOnlyAfterReview() {
        sample()
        tap("Otto")
        waitFor(hasContentDescription("Bot Info"))
        ui.onNodeWithContentDescription("Bot Info").performClick()
        tap("Edit")
        waitFor(hasContentDescription("Bunny face"))
        ui.onNodeWithContentDescription("Bunny face").tapPortraitChoice()
        ui.onNodeWithContentDescription("Sky color").tapPortraitChoice()
        capture("portrait")
        ui.onNodeWithText("Save on this device").tapPortraitChoice()
        waitFor(hasText("Appearance saved on this device."))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("bunny", m.styled(m.bot!!).form)
            assertEquals("hex", m.bot!!.form)
        }
        ui.onNodeWithText("Update sample Bot").assertIsEnabled().performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        tap("Cancel")
        ui.onNodeWithText("Update sample Bot").assertIsEnabled().performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        tap("Update Bot")
        ui.waitUntil(10000) { ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java].bot?.form == "bunny" } }
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("sky", m.bot!!.color)
            assertFalse(m.prefs.child("faces").has("default"))
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("bot.tab.ABOUT"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("composer"))
        tab("bots")
        waitFor(hasText("Otto"))
        capture("portrait-updated")
    }

    @Test fun waveformOpensTalkAndTheMicKeepsDictationSeparate() {
        sample()
        tap("Otto")
        waitFor(hasTestTag("composer.talk"))
        waitFor(hasTestTag("memo.tip"))
        ui.onAllNodesWithContentDescription("Voice call").assertCountEquals(1)
        capture("talk-tip")
        activate("memo.tip.close")
        activate("composer.talk")
        waitFor(hasTestTag("calls.page"))
        ui.onNodeWithTag("memo.record").assertDoesNotExist()
        ui.onNodeWithContentDescription("Close voice call").performClick()
        waitFor(hasTestTag("composer.talk"))
        ui.onNodeWithTag("memo.tip").assertDoesNotExist()
        ui.onNodeWithTag("composer").performTextReplacement("Keep my notes")
        hideKeyboard()
        ui.onNodeWithTag("composer.talk").assertDoesNotExist()
        ui.onAllNodesWithContentDescription("Voice call").assertCountEquals(1)
        ui.onNodeWithTag("composer.mic").performTouchInput { click() }
        waitFor(hasText("Start dictation"))
        ui.onNodeWithTag("memo.record").assertDoesNotExist()
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertNull(m.activeMemo)
            assertEquals("Keep my notes", m.draft().text)
        }
    }

    @Test fun voiceOptionsAndPlusKeepTheOwningBotAndDraft() {
        sample()
        tap("Otto")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        waitFor(hasTestTag("composer.talk"))
        val original = ui.runOnIdle { m.selected!!.key to m.chat!!.rows.size }
        fun openOptions() {
            waitFor(hasTestTag("composer.talk"))
            ui.onNodeWithTag("composer.talk").performSemanticsAction(SemanticsActions.OnLongClick)
            waitFor(hasTestTag("voice.options"))
        }
        fun choose(title: String) {
            waitFor(hasText(title) and hasClickAction())
            ui.onNode(hasText(title) and hasClickAction()).performScrollTo()
                .assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        }
        ui.onNodeWithTag("composer.talk").performTouchInput { longClick() }
        waitFor(hasTestTag("voice.options"))
        ui.onNodeWithTag("calls.page").assertDoesNotExist()
        ui.onNodeWithTag("memo.record").assertDoesNotExist()
        capture("voice-options")
        val reading = ui.onNodeWithTag("chat.readReplies")
        reading.assertIsOff().performSemanticsAction(SemanticsActions.OnClick)
        reading.assertIsOn().performSemanticsAction(SemanticsActions.OnClick)
        reading.assertIsOff()
        choose("Voice model")
        waitFor(hasTestTag("voice.engine.picker"))
        ui.onNodeWithText("Voice for Otto").assertIsDisplayed()
        tap("Cancel")
        openOptions()
        choose("How voice works")
        tap("Done")
        openOptions()
        choose("Voice settings")
        waitFor(hasText("Voice Model"))
        ui.runOnIdle { assertEquals("voice", m.nav.page) }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("composer.talk"))
        ui.onNodeWithTag("composer").performTextReplacement("Finish the notes")
        hideKeyboard()
        ui.onNodeWithContentDescription("Add to message").performClick()
        choose("Talk with Otto")
        waitFor(hasTestTag("calls.page"))
        ui.onNodeWithContentDescription("Close voice call").performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertEquals(original, m.selected!!.key to m.chat!!.rows.size)
            assertEquals("Finish the notes", m.draft().text)
            assertFalse(m.prefs.optBoolean(READ_REPLIES))
        }
    }

    private fun holdComposerMic() {
        val mic = ui.onNodeWithTag("composer.mic")
        mic.assertIsDisplayed().assertIsEnabled()
            .assert(SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick))
        mic.performTouchInput { down(center) }
        ui.mainClock.advanceTimeBy(850)
        try {
            waitFor(hasTestTag("memo.heldOverlay"))
        } catch (e: ComposeTimeoutException) {
            val state = ui.runOnIdle {
                val m = ViewModelProvider(ui.activity)[HqModel::class.java]
                listOf(m.nav.page, m.activeMemo != null, m.dictating, m.focused, m.pendingPicker != null,
                    m.chat?.running, m.selected?.key?.let { it in m.transfers })
            }
            throw AssertionError("Mic hold failed (page, memo, dictating, focus, picker, running, uploading) $state", e)
        }
        waitFor(hasTestTag("memo.status") and hasText("Recording"))
    }

    @Test fun sendingTheMemoOnReleaseNeedsOptInAnEmptyDraftAndTheSameBot() {
        sample()
        tap("Otto")
        waitFor(hasTestTag("composer.talk"))
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun count() = m.chat!!.rows.count { it.role == "user" && it.media.any { file -> file.recorded } }
        val before = ui.runOnIdle {
            assertFalse(m.prefs.optBoolean(SEND_MEMO_ON_RELEASE))
            assertNull(m.memoReleaseTarget())
            m.selected!!.key to count()
        }
        findPage(SEND_MEMO_TITLE, "hold microphone")
        waitFor(hasTestTag("setting-$SEND_MEMO_ON_RELEASE"))
        hideKeyboard()
        ui.onNodeWithText(SEND_MEMO_TITLE).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        ui.runOnIdle { assertTrue(m.prefs.optBoolean(SEND_MEMO_ON_RELEASE)) }
        tab("bots")
        waitFor(hasTestTag("composer.talk"))
        holdComposerMic()
        waitFor(hasTestTag("memo.release") and hasText("Release to send to Otto"))
        ui.onRoot(useUnmergedTree = true).performTouchInput { up() }
        ui.waitUntil(15_000) {
            ui.runOnIdle {
                m.activeMemo == null && m.sending.isEmpty() && !m.chat!!.running && count() == before.second + 1
            }
        }
        ui.onNodeWithTag("composer").performTextReplacement("Leave this here")
        hideKeyboard()
        holdComposerMic()
        ui.onNodeWithTag("memo.release").assertDoesNotExist()
        ui.onRoot(useUnmergedTree = true).performTouchInput { up() }
        waitFor(hasTestTag("memo.waveform"))
        activate("memo.close")
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertEquals(before.first, m.selected?.key)
            assertEquals(before.second + 1, count())
            assertTrue(m.unconfirmed.isEmpty())
            assertEquals("Leave this here", m.draft().text)
            assertTrue(m.draft().files.isEmpty())
        }
    }

    @Test fun holdingTheComposerMicReviewsOnLiftAndOnlyAddsOnRequest() {
        sample()
        compose("Otto", "Keep this draft")
        ui.onNodeWithTag("composer").performClick().assertIsFocused()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.draft() to m.chat?.rows?.size }
        holdComposerMic()
        ui.onRoot(useUnmergedTree = true).performTouchInput { up() }
        waitFor(hasTestTag("memo.waveform"))
        ui.onNodeWithTag("memo.locked").assertDoesNotExist()
        ui.runOnIdle {
            assertEquals(before.first, m.draft())
            assertFalse(m.dictating)
        }
        activate("memo.add")
        waitFor(hasTestTag("memo.transcript"))
        ui.runOnIdle {
            assertEquals(before.second, m.chat?.rows?.size)
            assertEquals("Keep this draft", m.draft().text)
            assertEquals(1, m.draft().files.size)
            assertNotNull(m.draft().recording)
            assertNull(m.activeMemo)
        }
    }

    @Test fun composerMemoSwipesCancelOrLockAndTheAccessibleActionWaitsForRecord() {
        sample()
        compose("Otto", "Keep my meeting notes")
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { m.draft() }
        val unit = ui.activity.resources.displayMetrics.density
        holdComposerMic()
        ui.onRoot(useUnmergedTree = true).performTouchInput {
            moveBy(androidx.compose.ui.geometry.Offset(-160f * unit, 0f))
            up()
        }
        waitFor(hasTestTag("composer.mic"))
        ui.runOnIdle { assertNull(m.activeMemo) }
        holdComposerMic()
        ui.onRoot(useUnmergedTree = true).performTouchInput {
            moveBy(androidx.compose.ui.geometry.Offset(0f, -100f * unit))
            up()
        }
        waitFor(hasTestTag("memo.locked"))
        activate("memo.stop")
        waitFor(hasTestTag("memo.waveform"))
        activate("memo.close")
        waitFor(hasTestTag("composer.mic"))
        ui.onNodeWithTag("composer.mic").performSemanticsAction(SemanticsActions.OnLongClick)
        waitFor(hasTestTag("memo.status") and hasText("Ready to record"))
        activate("memo.close")
        waitFor(hasTestTag("composer.mic"))
        ui.runOnIdle {
            assertEquals(before, m.draft())
            assertNull(m.activeMemo)
            assertFalse(m.dictating)
        }
    }

    @Test fun recordingPausesResumesAndAddsOnlyTheReviewedAudioToTheDraft() {
        sample()
        compose("Otto", "Keep this draft")
        hideKeyboard()
        ui.onNodeWithContentDescription("Add to message").assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        waitFor(hasText("Voice memo"))
        ui.onNodeWithText("Voice memo").performScrollTo().assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        waitFor(hasTestTag("memo.record"))
        waitFor(hasTestTag("memo.demo"))
        capture("memo-ready")
        ui.onNodeWithTag("memo.record").performTouchInput { click(center) }
        activate("memo.pause")
        waitFor(hasTestTag("memo.paused"))
        capture("memo-paused")
        activate("memo.resume")
        activate("memo.stop")
        waitFor(hasTestTag("memo.waveform"))
        activate("memo.speed")
        waitFor(hasContentDescription("Playback speed 1.5×"))
        capture("memo-review")
        activate("memo.review.play")
        activate("memo.add")
        waitFor(hasTestTag("memo.transcript"))
        waitFor(hasContentDescription("Playback speed 1.5×"))
        activate("memo.chip.speed")
        waitFor(hasContentDescription("Playback speed 2×"))
        activate("memo.chip.speed")
        waitFor(hasContentDescription("Playback speed 0.75×"))
        capture("memo-chip")
        activate("memo.transcript")
        activate("memo.transcript.request")
        waitFor(hasTestTag("memo.transcript.apply") and isEnabled())
        activate("memo.transcript.apply")
        waitFor(hasText("Edit transcript"))
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            assertEquals("Keep this draft", m.draft().text)
            assertTrue(m.draft().recording!!.words.contains("brass samples"))
            assertEquals("audio/wav", m.draft().files.single().mime)
            assertTrue(m.unconfirmed.isEmpty())
            assertNull(m.activeMemo)
        }
        ui.onNodeWithContentDescription("Remove voice-memo.wav").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        ui.runOnIdle {
            assertTrue(m.draft().files.isEmpty())
            assertEquals("Keep this draft", m.draft().text)
            assertNull(m.draft().recording)
        }
    }

    @Test fun appRunGroupRecordingSurvivesBackAndOnlyTheReviewedMemberGetsTheWords() {
        sample()
        compose("Otto", "Keep this direct draft")
        findPage("Group Chats")
        fun openStudio() {
            val tag = "groups.room.app:default/studio"
            waitFor(hasTestTag(tag))
            activate(tag)
            waitFor(hasTestTag("groups.composer") and isEnabled())
        }
        openStudio()
        val typed = "@ink Review this material"
        ui.onNodeWithTag("groups.composer").performTextReplacement(typed)
        hideKeyboard()
        waitFor(hasTestTag("groups.memo") and isEnabled())
        activate("groups.memo")
        activate("memo.record")
        activate("memo.stop")
        activate("memo.add")
        activate("groups.memo.words")
        activate("memo.transcript.request")
        waitFor(hasTestTag("memo.transcript.apply") and isEnabled())
        val said = "Compare @ivy and the brass samples"
        ui.onNodeWithTag("memo.transcript.words").performTextReplacement(said)
        activate("memo.transcript.apply")
        waitFor(hasText(said))
        hideKeyboard()
        capture("group-memo-draft")
        ui.onNodeWithContentDescription("Back to groups").performClick()
        openStudio()
        waitFor(hasTestTag("groups.composer") and hasText(typed))
        waitFor(hasText(said))
        waitFor(hasTestTag("groups.review") and isEnabled())
        activate("groups.review")
        waitFor(hasText("Review message"))
        val preview = "Voice Memo: $said\n$typed"
        ui.onNodeWithText(preview).assertExists()
        ui.onNodeWithText("dispatch-attachments", substring = true).assertDoesNotExist()
        capture("group-memo-review")
        activate("groups.send")
        waitFor(hasTestTag("groups.memo.listen") and isEnabled())
        ui.onNodeWithText(preview).assertExists()
        ui.onNodeWithTag("groups.memo.words").assertDoesNotExist()
        activate("groups.memo.listen")
        waitFor(hasTestTag("viewer.media.speed"))
        activate("viewer.close")
        waitFor(hasTestTag("groups.composer") and isEnabled())
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep this direct draft"))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(model.draft().files.isEmpty())
            assertNull(model.draft().recording)
        }
    }

    @Test fun hostedGroupPhotoCanBeSetReopenedAndRemovedOnThisDevice() {
        sample()
        findPage("Group Chats")
        tap("Launch Room")
        waitFor(hasTestTag("groups.info") and isEnabled())
        val edit = hasContentDescription("Edit group name and photo") and isEnabled()
        fun editPhoto() {
            ui.onNodeWithTag("groups.info").performClick()
            waitFor(edit)
            ui.onNode(edit).performClick()
            waitFor(hasText("Everyone sees the name. The photo stays on this device."))
        }
        fun saveAndReturn() {
            val save = hasText("Save") and hasAnyAncestor(isDialog()) and isEnabled()
            waitFor(save)
            ui.onNode(save).performSemanticsAction(SemanticsActions.OnClick)
            waitFor(edit)
            ui.onNodeWithContentDescription("Back to group").performClick()
            waitFor(hasTestTag("groups.info") and isEnabled())
        }
        editPhoto()
        tap("Use sample photo")
        waitFor(hasText("Remove photo"))
        saveAndReturn()
        ui.onNodeWithContentDescription("Back to groups").performClick()
        waitFor(hasText("Launch Room"))
        tap("Launch Room")
        waitFor(hasTestTag("groups.info") and isEnabled())
        editPhoto()
        waitFor(hasText("Remove photo"))
        capture("group-photo")
        tap("Remove photo")
        saveAndReturn()
        editPhoto()
        ui.onNodeWithText("Remove photo").assertDoesNotExist()
    }

    @Test fun groupReviewAndBackLeaveDirectChatAlone() {
        sample()
        compose("Otto", "Keep this in the direct chat")
        findPage("Group Chats")
        waitFor(hasText("Launch Room"))
        capture("groups")
        tap("Launch Room")
        waitFor(hasTestTag("groups.composer"))
        waitFor(hasText("west entrance", substring = true))
        ui.onNodeWithText("Group Chats").assertDoesNotExist()
        ui.onNodeWithContentDescription("Back to groups").assertExists()
        capture("group")
        val draft = "Review the studio tour"
        ui.onNodeWithTag("groups.composer").performTextReplacement(draft)
        hideKeyboard()
        waitFor(hasTestTag("groups.review") and isEnabled())
        ui.onNodeWithTag("groups.review").performClick()
        waitFor(hasText("Review message"))
        capture("group-review")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("groups.composer"))
        ui.onNodeWithTag("groups.composer").assertTextContains(draft)
        ui.onNodeWithTag("groups.info").performClick()
        waitFor(hasTestTag("groups.details"))
        val purpose = hasText("Plan the studio opening", substring = true)
        ui.onNodeWithTag("groups.details").performScrollToNode(purpose)
        ui.onNode(purpose).assertIsDisplayed()
        capture("group-info")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("groups.composer"))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this in the direct chat")
    }

    @Test fun instructionEditsRemainWithTheRightBotAndDoNotReplaceChatDrafts() {
        sample()
        compose("Otto", "Leave the original plan in the composer")
        findPage("Instructions", "personality")
        val field = hasSetTextAction() and hasText("Instructions")
        fun write(words: String) {
            waitFor(field and isEnabled())
            ui.onNode(field).performTextReplacement(words)
            hideKeyboard()
        }
        fun choose(handle: String) {
            ui.onNodeWithContentDescription("Choose Bot").performClick()
            tap(handle)
            waitFor(hasText("Instructions for " + handle))
        }
        write("Otto keeps the calendar.")
        choose("@ivy")
        ui.onNodeWithText("Restore draft").assertDoesNotExist()
        write("Ivy organizes notes.")
        choose("@default")
        waitFor(hasText("Restore draft"))
        capture("recover-instructions")
        tap("Restore draft")
        waitFor(field and hasText("Otto keeps the calendar."))
        choose("@ivy")
        tap("Restore draft")
        waitFor(field and hasText("Ivy organizes notes."))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Leave the original plan in the composer")
    }

    @Test fun serviceRoutesAreRealAndLocalBotChoiceDoesNotSwitchChat() {
        sample()
        compose("Otto", "Leave my direct chat alone")
        findPage("Providers")
        waitFor(hasText("Helper models"))
        capture("providers")
        ui.onNodeWithContentDescription("Choose Bot").performClick()
        tap("@ivy")
        waitFor(hasText("Models for @ivy"))
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Leave my direct chat alone")
        ui.runOnIdle { assertEquals("default", ViewModelProvider(ui.activity)[HqModel::class.java].selected?.profile) }
        tab("more")
        waitFor(hasText("Models for @ivy"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Settings"))
        findPage("Skills & Plugins", "extension catalog")
        waitFor(hasText("Filters and sort"))
        capture("marketplace")
        findPage("Passwords")
        waitFor(hasText("Saved details stay in their manager", substring = true))
        capture("vault")
        findPage("Hermes Agent")
        waitFor(hasText("Models and providers"))
        capture("config")
        tap("Check-ins")
        waitFor(hasTestTag("checkins"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Models and providers"))
    }

    @Test fun liveVoiceSampleAddsOnlyTheReviewedPhraseToTheExistingDraft() {
        sample()
        compose("Otto", "Keep my notes")
        hideKeyboard()
        ui.onNodeWithContentDescription("Voice call").performClick()
        waitFor(hasText("GPT-Live"))
        ui.onNodeWithText("GPT-Live").performScrollTo().performClick()
        waitFor(hasTestTag("realtime.start"))
        capture("live-setup")
        ui.onNodeWithTag("realtime.start").performClick()
        waitFor(hasTestTag("realtime.end"))
        capture("live-call")
        ui.onNodeWithTag("realtime.mic").performClick()
        ui.onNodeWithTag("realtime.next").assertIsNotEnabled()
        ui.onNodeWithTag("realtime.mic").performClick()
        ui.onNodeWithTag("realtime.end").performClick()
        waitFor(hasText("Review phrase"))
        ui.onNodeWithText("Review phrase").performScrollTo().performClick()
        waitFor(hasTestTag("realtime.phrase"))
        ui.onNodeWithTag("realtime.phrase").performTextReplacement("Name the little garden")
        hideKeyboard()
        capture("live-review")
        ui.onNodeWithTag("realtime.draft").assertIsDisplayed().performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep my notes\n\nName the little garden")
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(2, model.chat!!.rows.size)
            assertTrue(model.unconfirmed.isEmpty())
        }
    }

    @Test fun compareBotProfilesUsesSettingsSearchAndPreservesEachDraft() {
        sample()
        compose("Otto", "Keep my rough plan")
        findPage("Compare Bots", "compare profiles")
        val m = ViewModelProvider(ui.activity)[HqModel::class.java]
        val field = "search-Find another Bot"
        waitFor(hasTestTag(field))
        ui.onNodeWithTag(field).performTextReplacement("@ivy")
        activate("compare.choose.ivy")
        waitFor(hasTestTag("compare.profiles"))
        waitFor(hasText("Materials", substring = true))
        hideKeyboard()
        capture("compare-bots")
        ui.onNodeWithTag("compare.profiles").onChildren().filterToOne(hasScrollToIndexAction())
            .performScrollToNode(hasText("/Studio/Design"))
        ui.onNodeWithText("/Studio/Reports").assertExists()
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag(field))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Manage profiles"))
        ui.runOnIdle {
            assertEquals("profiles", m.nav.page)
            assertEquals("default", m.selected?.profile)
            assertEquals("Keep my rough plan", m.draft().text)
        }
    }

    @Test fun duplicateFromBotSettingsNeedsSeparateReviewAndPreservesDraft() {
        sample()
        val words = "Keep this with Otto"
        compose("Otto", words)
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        val count = ui.runOnIdle { model.bots.size }
        ui.onNodeWithContentDescription("Bot Info").performClick()
        waitFor(hasTestTag("bot.tab.SETTINGS"))
        ui.onNodeWithTag("bot.tab.SETTINGS").performClick()
        fun openDuplicate() {
            waitFor(hasText("Duplicate Bot") and hasClickAction())
            ui.onNode(hasText("Duplicate Bot") and hasClickAction()).performScrollTo().performClick()
            waitFor(hasText("New Bot handle"))
            waitFor(hasText("From Otto · @default"))
            ui.onNodeWithText("New Bot handle").assertTextContains("default-2")
            ui.onNodeWithText("Review changes").performScrollTo().performClick()
            waitFor(hasText("Bot name and handle"))
        }
        val submit = hasText("Duplicate Bot") and hasClickAction()
        openDuplicate()
        ui.onNode(submit).assertIsNotEnabled()
        ui.onNodeWithText("Bot name and handle").performTextReplacement("Ivy @ivy")
        hideKeyboard()
        ui.onNode(submit).assertIsNotEnabled()
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("New Bot handle"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("bot.tab.SETTINGS") and isSelected())
        ui.runOnIdle { assertEquals(count, model.bots.size) }
        openDuplicate()
        capture("bot-duplicate")
        ui.onNodeWithText("Bot name and handle").performTextReplacement("Otto @default")
        hideKeyboard()
        ui.onNode(submit).assertIsEnabled().performScrollTo().performClick()
        waitFor(hasText("Created @default-2 in this demo."))
        ui.runOnIdle {
            assertEquals(count + 1, model.bots.size)
            assertEquals("Otto (copy)", model.bots.single { it.key == "default-2" }.name)
            assertEquals(original, model.selected?.key)
            assertEquals(words, model.draft().text)
            assertFalse(model.threads.any { it.profile == "default-2" })
        }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("bot.tab.SETTINGS") and isSelected())
    }

    @Test fun rosterProfileReviewsLeaveUnreadChatsAndOtherBotDraftsAlone() {
        sample()
        compose("Otto", "Hold the opening paragraph")
        tab("bots")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        fun checkRoster() {
            waitFor(hasText("Wren"))
            ui.runOnIdle {
                assertEquals("bots", model.nav.page)
                assertEquals(original, model.selected?.key)
                assertEquals("default", model.api?.profile)
                assertEquals("Hold the opening paragraph", model.draft().text)
                assertTrue(model.threads.single { it.profile == "wren" && it.sid == "launch" }.unread)
                assertNull(model.profileAction)
            }
        }
        checkRoster()
        for (action in listOf("Duplicate Bot", "Delete Bot")) {
            ui.onNodeWithText("Wren").performTouchInput { longClick() }
            waitFor(hasText(action))
            ui.onNodeWithText(action).performScrollTo().performClick()
            if (action == "Duplicate Bot") {
                waitFor(hasText("From Wren · @wren"))
                ui.onNodeWithText("New Bot handle").assertTextContains("wren-2")
            } else {
                waitFor(hasText("Delete Wren · @wren?"))
                ui.onNodeWithText("Delete Bot permanently").assertIsNotEnabled()
            }
            ui.onNodeWithText("Cancel").performScrollTo().performClick()
            checkRoster()
        }
    }

    @Test fun botRemovalStartsInSettingsAndPreservesOtherDrafts() {
        sample()
        compose("Ivy", "Keep the caption")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val ivy = ui.runOnIdle { model.selected!!.key }
        fun info() {
            ui.waitUntil(12_000) {
                ui.runOnIdle {
                    val selected = model.selected
                    selected != null && model.api?.profile == selected.profile &&
                        model.loading[selected.key] != true && !model.switching && !model.changing
                }
            }
            ui.onNodeWithContentDescription("Bot Info").performClick()
            waitFor(hasTestTag("bot.tab.SETTINGS"))
            ui.onNodeWithTag("bot.tab.SETTINGS").performClick()
            waitFor(hasTestTag("bot.tab.SETTINGS") and isSelected())
        }
        fun review() {
            val bot = ui.runOnIdle { model.selected!!.profile }
            val action = hasText("Delete Bot") and hasClickAction()
            waitFor(action and isEnabled())
            ui.onNode(action).performScrollTo().assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
            ui.runOnIdle {
                assertEquals("profile-manager", model.nav.page)
                assertEquals(bot, model.profileAction?.target)
            }
        }
        fun closeInfo() {
            ui.onNodeWithContentDescription("Back").performClick()
            waitFor(hasTestTag("composer"))
        }
        info()
        review()
        waitFor(hasText("This Bot is protected on this device.", substring = true))
        ui.onNodeWithText("Delete Bot permanently").assertDoesNotExist()
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("bot.tab.SETTINGS") and isSelected())
        ui.runOnIdle {
            assertEquals(ivy, model.selected?.key)
            assertEquals("Keep the caption", model.draft().text)
        }
        closeInfo()
        tab("bots")
        tap("Otto")
        waitFor(hasTestTag("composer"))
        info()
        ui.onNodeWithText("Delete Bot").assertDoesNotExist()
        closeInfo()
        tab("bots")
        tap("Wren")
        waitFor(hasTestTag("composer"))
        val wren = ui.runOnIdle { model.selected!!.key }
        info()
        review()
        val permanent = hasText("Delete Bot permanently")
        waitFor(permanent)
        ui.onNode(permanent).assertIsNotEnabled()
        ui.onNodeWithText("Bot name and handle").performTextReplacement("Ivy @ivy")
        hideKeyboard()
        ui.onNode(permanent).assertIsNotEnabled()
        ui.onNodeWithText("Cancel").performScrollTo().assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        waitFor(hasTestTag("bot.tab.SETTINGS") and isSelected())
        ui.runOnIdle { assertEquals(wren, model.selected?.key) }
        review()
        waitFor(permanent)
        ui.onNodeWithText("Bot name and handle").performTextReplacement("Wren @wren")
        hideKeyboard()
        ui.onNode(permanent).assertIsEnabled().performScrollTo().assertIsDisplayed().performSemanticsAction(SemanticsActions.OnClick)
        waitFor(hasTestTag("tab-bots") and isSelected())
        ui.runOnIdle {
            assertEquals("bots", model.nav.page)
            assertFalse(model.bots.any { it.key == "wren" })
            assertFalse(model.threads.any { it.profile == "wren" })
            assertEquals("Keep the caption", model.drafts[ivy]?.text)
        }
        tap("Ivy")
        waitFor(hasTestTag("composer") and hasText("Keep the caption"))
    }

    @Test fun profileManagerCreatesWithReviewAndProtectsOtherBotDrafts() {
        sample()
        compose("Ivy", "Saved in Ivy")
        tab("bots")
        compose("Otto", "Saved in Otto")
        findPage("Manage profiles", "manage profiles")
        waitFor(hasText("New Bot from template"))
        capture("profile-directory")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            assertEquals("profile-manager", model.nav.page)
            assertTrue(model.protectedProfiles(emptySet()).containsAll(listOf("default", "ivy")))
        }
        ui.onNodeWithText("New Bot from template").performScrollTo().performClick()
        waitFor(hasText("New Bot handle"))
        ui.onNodeWithText("New Bot handle").performTextReplacement("rowan")
        hideKeyboard()
        ui.onNodeWithText("Review changes").performScrollTo().performClick()
        waitFor(hasText("Create Bot"))
        ui.runOnIdle { assertFalse(model.bots.any { it.key == "rowan" }) }
        ui.onNodeWithText("Create Bot").performScrollTo()
        capture("profile-review")
        tap("Create Bot")
        waitFor(hasText("Created @rowan in this demo."))
        ui.runOnIdle {
            assertEquals("Rowan", model.bots.single { it.key == "rowan" }.name)
            assertEquals("Saved in Ivy", model.drafts.entries.single { it.key.threadOwner() == "ivy" }.value.text)
            assertEquals("Saved in Otto", model.draft().text)
        }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("New Bot from template"))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Manage profiles"))
        ui.runOnIdle { assertEquals("profiles", model.nav.page) }
    }

    @Test fun voiceDemoKeepsTypedDraftAndNeverRecords() {
        sample()
        compose("Otto", "Keep this as a typed draft")
        hideKeyboard()
        ui.onNodeWithContentDescription("Voice call").performClick()
        waitFor(hasTestTag("calls.start"))
        capture("voice")
        ui.onNodeWithTag("calls.start").performClick()
        waitFor(hasText("Ready for a sample"))
        ui.onNodeWithTag("calls.finish").performScrollTo().performClick()
        waitFor(hasText("The studio has a Monday opening.", substring = true))
        capture("voice-turn")
        ui.onNodeWithTag("calls.end").performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this as a typed draft")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(2, m.chat!!.rows.size)
            assertTrue(m.unconfirmed.isEmpty())
        }
    }

    @Test fun directlyFindSettingsControlsAndConversations() {
        sample()
        findPage("Keep recent messages offline", "cache local history")
        waitFor(hasTestTag("setting-offline"))
        ui.onNodeWithTag("setting-offline").assertIsDisplayed()
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Settings"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("cache local history"))
        findPage("Flight options", "flight opt")
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertEquals("flights", ViewModelProvider(ui.activity)[HqModel::class.java].selected?.sid)
        }
    }

    @Test fun composerLinkCanBeRemovedAndSentOnlyOnce() {
        sample()
        compose("Otto", "Compare these finishes")
        hideKeyboard()
        fun attach(url: String) {
            ui.onNodeWithContentDescription("Add to message").performClick()
            tap("Add link")
            waitFor(hasTestTag("link-url"))
            ui.onNodeWithTag("link-url").performTextReplacement("ftp://example.test")
            ui.onNodeWithTag("link-attach").assertIsNotEnabled()
            ui.onNodeWithTag("link-url").performTextReplacement(url)
            ui.onNodeWithTag("link-attach").assertIsEnabled().performClick()
            waitFor(hasTestTag("draft-link-0"))
            hideKeyboard()
        }
        attach("studio.example.test/finishes")
        attach("https://STUDIO.example.test/finishes")
        ui.onNodeWithTag("draft-link-1").assertDoesNotExist()
        ui.onNodeWithTag("remove-link-0").performClick()
        ui.onNodeWithTag("draft-links").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Compare these finishes")
        attach("studio.example.test/finishes")
        capture("link-tray")
        submitDraft()
        waitFor(hasTestTag("chat-media"))
        ui.onNodeWithTag("draft-links").assertDoesNotExist()
        ui.onNodeWithTag("chat-media").performClick()
        waitFor(hasText("Open in Browser"))
        capture("link-review")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.browserTabs.isEmpty())
            val row = m.chat!!.rows.last { it.role == "user" }
            assertEquals("Compare these finishes", row.text)
            assertEquals("https://studio.example.test/finishes", row.media.single().website)
        }
    }

    private fun sampleResponse(command: String, ready: String): HqModel {
        sample()
        compose("Otto", "/" + command)
        hideKeyboard()
        submitDraft()
        try {
            waitFor(hasTestTag(ready))
        } catch (e: ComposeTimeoutException) {
            capture("sample-response-timeout")
            val chat = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java].chat }
            val info = chat?.rows?.map { it.role + " " + it.label + " " + (it.inlineDiff?.length ?: 0) + " " + it.partial }
            throw AssertionError("Sample reply missing $ready, running=" + chat?.running + ", rows=" + info, e)
        }
        return ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
    }

    private fun activate(tag: String) {
        waitFor(hasTestTag(tag))
        ui.onNodeWithTag(tag).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
    }

    @Test fun tableExpandsSearchesAndReviewsAnExcerptWithoutSendingIt() {
        val m = sampleResponse("table", "rich.table.expand")
        capture("table")
        activate("rich.table.expand")
        waitFor(hasTestTag("rich.table.search"))
        ui.onNodeWithTag("rich.table.search").performTextReplacement("Brass")
        hideKeyboard()
        waitFor(hasTestTag("rich.table.review"))
        capture("table-expanded")
        activate("rich.table.review")
        waitFor(hasTestTag("rich.table.output"))
        capture("table-review")
        tap("Ask a Bot")
        waitFor(hasTestTag("rich.question"))
        ui.onNodeWithTag("rich.question").performTextReplacement("How much is left?")
        hideKeyboard()
        activate("rich.question.add")
        ui.waitUntil(7000) { ui.runOnIdle { m.draft().text.contains("How much is left?") } }
        ui.runOnIdle {
            assertTrue(m.draft().text.contains("Brass"))
            assertFalse(m.draft().text.contains("Linen"))
            assertFalse(m.chat!!.rows.any { it.text.contains("How much is left?") })
        }
    }
    @Test fun nativeDiagramViewerPreservesDraftDuringQuestionReview() {
        val m = sampleResponse("diagram", "rich.diagram")
        ui.onNodeWithTag("composer").performTextReplacement("Keep this line")
        hideKeyboard()
        capture("diagram")
        activate("rich.diagram")
        waitFor(hasTestTag("rich.viewer"))
        capture("diagram-viewer")
        tap("Ask about this")
        waitFor(hasTestTag("rich.question"))
        ui.onNodeWithTag("rich.question").performTextReplacement("When does Ivy join?")
        hideKeyboard()
        activate("rich.question.add")
        ui.waitUntil(7000) { ui.runOnIdle { m.draft().text.contains("When does Ivy join?") } }
        ui.runOnIdle {
            assertTrue(m.draft().text.startsWith("Keep this line"))
            assertTrue(m.draft().text.contains("Review with Ivy"))
            assertFalse(m.chat!!.rows.any { it.text.contains("When does Ivy join?") })
        }
    }
    @Test fun blockEquationRendersAndExpands() {
        sampleResponse("math", "rich.equation")
        capture("equation")
        activate("rich.equation")
        waitFor(hasTestTag("rich.viewer"))
        capture("equation-viewer")
    }
    @Test fun productComparisonAndSideBySidePreserveChatAndDraft() {
        val m = sampleResponse("shopping", "shopping.compare")
        ui.onNodeWithTag("composer").performTextReplacement("Compare these")
        hideKeyboard()
        capture("products")
        activate("shopping.compare")
        waitFor(hasTestTag("shopping.table"))
        activate("shopping.table")
        capture("products-grid")
        activate("comparison.close")
        activate("shopping.item.0")
        waitFor(hasTestTag("shopping.purchase"))
        capture("product")
        activate("shopping.purchase")
        waitFor(hasTestTag("comparison.addDraft"))
        capture("purchase-review")
        activate("comparison.addDraft")
        ui.waitUntil(7000) { ui.runOnIdle { m.draft().text.contains("Fictional example only.") } }
        ui.runOnIdle {
            assertTrue(m.draft().text.startsWith("Compare these"))
            assertFalse(m.chat!!.rows.any { it.text.contains("Fictional example only.") })
        }
    }
    @Test fun orderReviewDoesNotSendAnythingAndCanBeCancelled() {
        val m = sampleResponse("orders", "orders.total")
        capture("order")
        activate("orders.cancel")
        waitFor(hasTestTag("comparison.addDraft"))
        tap("Cancel")
        ui.runOnIdle {
            assertTrue(m.draft().empty)
            assertEquals("/orders", m.chat!!.rows.last { it.role == "user" }.text)
        }
        activate("orders.order")
        waitFor(hasTestTag("comparison.addDraft"))
        activate("comparison.addDraft")
        ui.waitUntil(7000) { ui.runOnIdle { m.draft().text.contains("Fictional example only.") } }
        ui.runOnIdle { assertEquals("/orders", m.chat!!.rows.last { it.role == "user" }.text) }
    }
    @Test fun flightCardOpensDetailsAndCompares() {
        sampleResponse("flights", "flights.compare")
        activate("flights.compare")
        waitFor(hasTestTag("flights.table"))
        capture("flights")
        activate("flights.table")
        capture("flight-comparison")
    }
    @Test fun hotelCardOpensComparisonAndKeepsTheOriginalChat() {
        sampleResponse("hotels", "hotels.compare")
        activate("hotels.compare")
        waitFor(hasTestTag("hotels.table"))
        capture("hotels")
        activate("comparison.close")
        waitFor(hasTestTag("composer"))
    }
    @Test fun paymentSettingsAreHermesOnlyAndDraftQuestionsForReview() {
        sample()
        compose("Otto", "Save this idea")
        findPage("Shopping & Payments", "Shopping")
        fun step(name: String) {
            val tag = "shopping." + name
            val button = hasTestTag(tag) and isEnabled()
            waitFor(button)
            ui.onNode(button).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        waitFor(hasTestTag("shopping.link.connect") and isEnabled())
        capture("payments")
        step("link.connect")
        step("link.review.cancel")
        step("link.connect")
        step("link.review.confirm")
        step("link.setup.check")
        step("link.setup.check")
        waitFor(hasTestTag("shopping.link.setup.phrase"))
        capture("payments-sign-in")
        step("link.setup.open")
        step("link.setup.check")
        waitFor(hasTestTag("shopping.link.settings"))
        step("shop-pay.reconnect")
        step("shop-pay.review.confirm")
        step("shop-pay.setup.cancel")
        waitFor(hasTestTag("shopping.shop-pay.reconnect") and isEnabled())
        activate("payments.link.1")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle { assertEquals("Save this idea", model.draft().text) }
    }

    @Test fun notificationsEventSearchAndMutePreserveReviewAlerts() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Turn failed")
        waitFor(hasTestTag("setting-notify-turnError"))
        ui.onNodeWithText("Turn failed").performScrollTo().performClick()
        ui.runOnIdle {
            assertFalse(m.prefs.optBoolean("notify-turnError", true))
            assertTrue(AlertKind.APPROVAL.enabled(m.prefs, "default"))
        }
        ui.onNodeWithText("Show alerts").performScrollTo().performClick()
        capture("notifications")
        ui.onNodeWithText("Otto").performScrollTo().performClick()
        waitFor(hasText("Until I unmute"))
        capture("mute-alerts")
        tap("Until I unmute")
        ui.runOnIdle {
            val profile = m.bots.single { m.styled(it).name == "Otto" }.key
            assertFalse(AlertKind.REPLY.enabled(m.prefs, profile))
            assertTrue(AlertKind.APPROVAL.enabled(m.prefs, profile))
            assertTrue(AlertKind.INPUT.enabled(m.prefs, profile))
        }
    }

    @Test fun developmentSampleIsSeparateFromBrowserHistoryAndChat() {
        sample()
        compose("Otto", "Keep this while previewing")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Browser")
        tap("Gallery guide")
        waitFor(hasTestTag("browser.url") and hasText("https://studio.example.test/gallery"))
        val before = ui.runOnIdle { model.webTabs(model.selected!!.key) }
        ui.onNodeWithContentDescription("Developer preview").performScrollTo().performClick()
        waitFor(hasText("Open offline sample"))
        capture("developer-preview")
        ui.onNodeWithText("Open offline sample").performScrollTo().performClick()
        waitFor(hasText("Offline sample") and hasClickAction())
        waitFor(hasContentDescription("Reload") and hasAnyAncestor(isDialog()))
        capture("developer-sample")
        ui.onNodeWithContentDescription("Close developer preview").performClick()
        waitFor(hasTestTag("browser.url") and hasText("https://studio.example.test/gallery"))
        ui.runOnIdle {
            assertEquals(before, model.webTabs(model.selected!!.key))
            assertEquals("Keep this while previewing", model.draft().text)
        }
    }

    @Test fun browserToolsHighlightALinkAndAppendOnlyTheReviewedPage() {
        sample()
        compose("Otto", "Keep my draft")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val earlier = ui.runOnIdle { model.chat!!.rows }
        findPage("Browser")
        tap("Gallery guide")
        val tools = hasTestTag("browser.tools") and isEnabled()
        waitFor(tools)
        ui.onNode(tools).performScrollTo().performClick()
        tap("Review page")
        waitFor(hasTestTag("browser.mark.0"))
        capture("browser-page-tools")
        activate("browser.mark.0")
        waitFor(hasText("Highlighted"))
        capture("browser-highlight")
        ui.onNode(tools).performScrollTo().performClick()
        waitFor(hasTestTag("browser.excerpt.review"))
        ui.onNodeWithTag("browser.excerpt.review").performScrollTo().performClick()
        waitFor(hasText("Add this excerpt to your draft?"))
        tap("Add to draft")
        waitFor(hasTestTag("composer") and hasText("Start by the tall windows.", substring = true))
        ui.runOnIdle {
            assertTrue(model.draft().text.startsWith("Keep my draft"))
            assertTrue(model.draft().text.contains("https://studio.example.test/gallery"))
            assertEquals(earlier, model.chat!!.rows)
        }
    }

    @Test fun browserPinsAndRestoresOnlyTheChosenChatWithoutSending() {
        sample()
        compose("Otto", "Keep this question")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { model.chat!!.rows.toList() }
        val owner = ui.runOnIdle { model.selected!!.key }
        findPage("Browser")
        tap("Gallery guide")
        waitFor(hasContentDescription("Pin page") and isEnabled())
        ui.onNodeWithContentDescription("Pin page").performClick()
        waitFor(hasContentDescription("Unpin page"))
        capture("browser")
        ui.onNodeWithTag("browser.tabs").performClick()
        waitFor(hasTestTag("browser.remember"))
        ui.onNodeWithTag("browser.remember").performScrollTo().performClick()
        ui.onNodeWithTag("browser.remember").assertIsOn()
        ui.onNodeWithTag("browser.signins").assertDoesNotExist()
        capture("browser-tabs")
        tap("New tab")
        waitFor(hasText("Studio notes"))
        tap("Material library")
        ui.waitUntil(5000) { ui.runOnIdle { model.webTabs(owner).active.title == "Material library" } }
        ui.onNodeWithTag("browser.tabs").performClick()
        waitFor(hasContentDescription("Close tab 2"))
        ui.onNodeWithContentDescription("Close tab 2").performClick()
        tap("Done")
        waitFor(hasContentDescription("Unpin page"))
        ui.onNodeWithTag("browser.ask").performScrollTo().performClick()
        waitFor(hasText("Add this page to your draft?"))
        capture("browser-review")
        tap("Add to draft")
        waitFor(hasTestTag("draft-link-0"))
        ui.onNodeWithTag("composer").assertTextContains("Keep this question", substring = true)
        ui.onNodeWithTag("composer").assertTextContains("Gallery guide", substring = true)
        ui.runOnIdle {
            assertEquals(listOf("https://studio.example.test/gallery"), model.draft().links)
            assertEquals(before, model.chat!!.rows)
            assertEquals(owner, model.selected!!.key)
            assertTrue(model.webTabs("other-chat").active.address.isEmpty())
            model.browserTabs.clear()
        }
        findPage("Browser")
        waitFor(hasText("Reopen page"))
        ui.onNodeWithTag("browser.ask").assertIsNotEnabled()
        capture("browser-resume")
        tap("Reopen page")
        waitFor(hasContentDescription("Unpin page") and isEnabled())
        ui.onNodeWithTag("browser.ask").assertIsEnabled()
        // Close the only tab, then open a saved page into the empty slot.
        ui.onNodeWithTag("browser.tabs").performClick()
        waitFor(hasContentDescription("Close tab 1"))
        ui.onNodeWithContentDescription("Close tab 1").performClick()
        ui.waitUntil(5000) { ui.runOnIdle { model.webTabs(owner).active.address.isEmpty() } }
        ui.onNode(hasText("Gallery guide") and hasAnyAncestor(isDialog())).performScrollTo().performClick()
        waitFor(hasContentDescription("Unpin page") and isEnabled())
        ui.onNodeWithTag("browser.url").assertTextContains("https://studio.example.test/gallery")
        ui.onNodeWithTag("browser.url").performTextReplacement("https://other.example.test/")
        ui.onNodeWithTag("browser.ask").assertIsNotEnabled()
    }

    @Test fun editCancelRegenerateAndRewindKeepTheIndependentDraft() {
        sample()
        compose("Otto", "Leave this here")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun action(role: String, label: String) {
            waitFor(hasTestTag("bubble-" + role))
            ui.onNodeWithTag("bubble-" + role).performTouchInput { longClick() }
            waitFor(hasText(label))
            ui.onNodeWithText(label).performScrollTo().performClick()
            waitFor(hasTestTag("revise-confirm"))
        }
        fun edit() {
            action("user", "Edit message")
            ui.onNodeWithTag("revise-text").performTextReplacement("Which meeting is next?")
            hideKeyboard()
            ui.onNodeWithTag("revise-confirm").performClick()
            waitFor(hasText("Send and rerun?"))
        }
        fun settled() {
            ui.waitUntil(12000) {
                ui.runOnIdle {
                    model.chat?.rows?.lastOrNull()?.text?.startsWith("This is a sample reply") == true &&
                        model.chat?.running == false && !model.changing && model.loading.isEmpty() && model.sending.isEmpty()
                }
            }
            ui.runOnIdle {
                assertEquals(2, model.chat!!.rows.size)
                assertEquals("Which meeting is next?", model.chat!!.rows.first().text)
                assertEquals("Leave this here", model.draft().text)
                assertTrue(model.unconfirmed.isEmpty())
            }
        }
        val original = ui.runOnIdle { model.chat!!.rows }
        edit()
        capture("turn-review")
        tap("Cancel")
        ui.runOnIdle { assertEquals(original, model.chat!!.rows) }
        edit()
        ui.onNodeWithTag("revise-confirm").performClick()
        settled()
        val previous = ui.runOnIdle { model.chat!!.rows.first().inputId }
        action("assistant", "Regenerate reply")
        ui.onNodeWithTag("revise-confirm").performClick()
        ui.waitUntil(12000) { ui.runOnIdle { model.chat!!.rows.firstOrNull()?.inputId?.let { it != previous } == true } }
        settled()
        capture("regenerated")
        action("user", "Rewind to here")
        ui.onNodeWithTag("revise-confirm").performClick()
        ui.waitUntil(12000) { ui.runOnIdle { model.chat!!.rows.isEmpty() && !model.changing } }
        ui.runOnIdle { model.refreshChat() }
        ui.waitUntil(12000) { ui.runOnIdle { model.loading.isEmpty() } }
        ui.runOnIdle {
            assertTrue(model.chat!!.rows.isEmpty())
            assertEquals("Leave this here", model.draft().text)
        }
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun replyUsesOnlyTheSelectedExcerpt() {
        sample()
        compose("Otto", "Can we move it?")
        hideKeyboard()
        waitFor(hasTestTag("bubble-assistant"))
        ui.onNodeWithTag("bubble-assistant").performTouchInput { longClick() }
        waitFor(hasText("Select text"))
        ui.onNodeWithText("Select text").performScrollTo().performClick()
        waitFor(hasTestTag("excerpt"))
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val words = ui.runOnIdle { model.chat!!.rows.last().text }
        ui.onNodeWithText("Quote selection").assertIsNotEnabled()
        ui.onNodeWithTag("excerpt").performTextInputSelection(androidx.compose.ui.text.TextRange(2, 14))
        capture("excerpt")
        tap("Quote selection")
        ui.runOnIdle {
            assertEquals(words.substring(2, 14), model.draft().quote)
            assertEquals("Can we move it?", model.draft().text)
        }
        submitDraft()
        ui.waitUntil(12000) { ui.runOnIdle { model.chat!!.rows.any { it.quote == words.substring(2, 14) } } }
    }

    @Test fun threadHasSeparateContextAndBackPreservesParentDraft() {
        sample()
        compose("Otto", "Leave this draft in the main chat")
        hideKeyboard()
        waitFor(hasTestTag("bubble-user"))
        ui.onNodeWithTag("bubble-user").performTouchInput { longClick() }
        waitFor(hasText("Reply in thread"))
        ui.onNodeWithText("Reply in thread").performScrollTo().performClick()
        waitFor(hasText("This thread uses recent context", substring = true))
        ui.onNodeWithTag("composer").performTextReplacement("A separate thread")
        submitDraft()
        waitFor(hasTestTag("bubble-assistant"))
        hideKeyboard()
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("A separate thread", model.chat!!.rows.first().text)
            assertNotEquals("weekly", model.selected!!.sid)
            assertTrue(model.draft().empty)
        }
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Leave this draft in the main chat"))
        ui.onNodeWithTag("composer").performTextClearance()
        hideKeyboard()
        waitFor(hasText("Thread", substring = true))
        capture("thread")
        ui.onNodeWithContentDescription("Chat Actions").performClick()
        tap("Threads")
        waitFor(hasText("Done"))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("weekly", model.selected?.sid)
            assertEquals(2, model.chat!!.rows.size)
            assertEquals(1, model.childrenOf(model.selected!!).size)
        }
    }

    @Test fun unconfirmedMessageSurvivesDraftChangesWithoutResending() {
        sample()
        compose("Otto", "/unconfirmed")
        submitDraft()
        waitFor(hasText("Delivery unconfirmed. Check the chat before retrying."))
        ui.onNodeWithTag("composer").performTextReplacement("Keep this newer draft")
        tab("sessions")
        tap("Unconfirmed messages")
        waitFor(hasText("/unconfirmed"))
        capture("unconfirmed")
        tap("Restore draft")
        tap("Restore")
        waitFor(hasText("Keep this newer draft"))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(1, m.unconfirmed.size)
            assertEquals(2, m.chat!!.rows.size)
        }
        ui.onNodeWithTag("composer").performTextClearance()
        hideKeyboard()
        ui.onNodeWithContentDescription("Back").performClick()
        tap("Dismiss")
        ui.onNode(hasText("Dismiss") and hasAnyAncestor(isDialog())).performClick()
        waitFor(hasText("All caught up"))
    }

    @Test fun savingATranscriptNeverSendsTheSlashCommand() {
        sample()
        compose("Otto", "/save md sample redact")
        submitDraft()
        waitFor(hasText("Choose location"))
        capture("export")
        tap("Cancel")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("/save md sample redact", m.draft().text)
            assertEquals(2, m.chat!!.rows.size)
        }
        ui.onNodeWithTag("composer").performTextClearance()
    }

    @Test fun checkInConsentAndChangedDelivery() {
        sample()
        findPage("Proactivity", "nudges")
        waitFor(hasText("Review the sample finishes"))
        capture("checkins")
        ui.onAllNodesWithText("Dismiss")[0].performClick()
        tap("Cancel")
        waitFor(hasText("Review the sample finishes"))
        tap("Schedule")
        ui.onNodeWithText("Send suggestions to").performScrollTo().performClick()
        tap("Check-ins only")
        tap("Review changes")
        tap("Save")
        waitFor(hasText("Check-ins updated."))
        tap("History")
        waitFor(hasText("Morning"))
    }

    @Test fun previewAndImportWithNoAutomaticSend() {
        sample()
        findPage("Import Sessions", "codex")
        tap("Codex")
        tap("Improve the grid")
        waitFor(hasText("Import to Otto"))
        capture("import")
        tap("Import to Otto")
        tap("Cancel")
        tap("Import to Otto")
        tap("Import")
        waitFor(hasTestTag("composer"))
        waitFor(hasText("Make the gallery usable on a phone.", substring = true))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("import-studio-grid", m.chat!!.thread.sid)
            assertEquals(2, m.chat!!.rows.size)
            assertTrue(m.draft().empty)
        }
    }

    @Test fun importDestinationChangesIndependentlyOfTheOpenChatAndDraft() {
        sample()
        compose("Otto", "Keep this on Otto")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        findPage("Import Sessions", "codex")
        tap("Import into")
        waitFor(hasTestTag("workspace.bots"))
        ui.onNode(hasText("Ivy") and hasAnyAncestor(hasTestTag("workspace.bots"))).performClick()
        waitFor(hasText("Import into") and hasText("Ivy"))
        tap("Codex")
        tap("Improve the grid")
        tap("Import to Ivy")
        tap("Cancel")
        ui.runOnIdle {
            assertEquals(original, model.selected!!.key)
            assertEquals("Keep this on Otto", model.draft().text)
            assertEquals("ivy", model.prefs.child("pageBots").text("import-sessions"))
        }
        tap("Import to Ivy")
        tap("Import")
        waitFor(hasText("Make the gallery usable on a phone.", substring = true))
        ui.runOnIdle {
            assertEquals(threadKey("ivy", "import-studio-grid"), model.chat?.thread?.key)
            assertEquals("Keep this on Otto", model.drafts[original]?.text)
            assertFalse(model.chats.containsKey(threadKey("default", "import-studio-grid")))
        }
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Import into") and hasText("Ivy"))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep this on Otto"))
        ui.runOnIdle { assertEquals(original, model.selected?.key) }
    }

    private fun cloudButton(text: String) = hasText(text) and hasClickAction() and
        hasAnyAncestor(hasTestTag("cloud.page"))

    private fun pressCloud(text: String) {
        val entry = cloudButton(text) and isEnabled()
        waitFor(entry)
        ui.onNode(entry).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun sampleCost(action: String) {
        val approval = hasText("I reviewed the sample cost. No money will be spent.") and isToggleable()
        waitFor(approval)
        ui.onNode(approval).assertIsOff()
        ui.onNode(cloudButton(action)).assertIsNotEnabled()
        ui.onNode(approval).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        ui.onNode(approval).assertIsOn()
        pressCloud(action)
    }

    private fun cloudRoundTrip(workflow: () -> Unit) {
        sample()
        val note = "Ask Otto about the sample schedule"
        compose("Otto", note)
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { Triple(m.account?.key, m.selected?.key, m.savedPins) }
        findPage("Hermes Cloud", "hosted agents")
        waitFor(cloudButton("Atlas"))
        workflow()
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains(note)
        ui.runOnIdle { assertEquals(before, Triple(m.account?.key, m.selected?.key, m.savedPins)) }
    }

    @Test fun m07CloudWakeNeedsFreshReviewAndOpensOnlyTheChosenDesktop() = cloudRoundTrip {
        pressCloud("Moss")
        pressCloud("Review wake and open Desktop")
        waitFor(hasText("Review change"))
        val consent = hasText("I reviewed the sample cost. No money will be spent.") and isToggleable()
        ui.onNode(consent).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        pressCloud("Cancel")
        pressCloud("Review wake and open Desktop")
        sampleCost("Wake and open Desktop")
        waitFor(hasText("Hermes Desktop"))
        waitFor(hasText("Moss · Chats"))
        pressCloud("Files")
        waitFor(hasText("Moss · Files"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(cloudButton("Open hosted Desktop"))
        ui.onNode(cloudButton("Review wake and open Desktop")).assertDoesNotExist()
    }

    @Test fun m07CloudStartSuccessAndFailureDoNotOpenTheWrongAgent() = cloudRoundTrip {
        pressCloud("Birch")
        pressCloud("Start agent")
        sampleCost("Confirm start agent")
        pressCloud("Check progress")
        waitFor(cloudButton("Connect to HQ"))
        pressCloud("Connect to HQ")
        waitFor(hasText("Sample gateway"))
        waitFor(hasText("Birch · Chats"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(cloudButton("Open hosted Desktop"))
        ui.onNodeWithTag("cloud.back").performClick()
        pressCloud("Ember")
        pressCloud("Start agent")
        sampleCost("Confirm start agent")
        pressCloud("Check progress")
        waitFor(hasText("The agent failed to start", substring = true))
        ui.onNode(cloudButton("Connect to HQ")).assertDoesNotExist()
        ui.onNode(cloudButton("Start agent")).assertDoesNotExist()
        ui.onNodeWithTag("cloud.back").performClick()
        pressCloud("Birch")
        waitFor(cloudButton("Connect to HQ"))
    }

    @Test fun m08CloudCreatesAnAgentChecksProgressCancelsDeletionAndIsolatesOrganizations() = cloudRoundTrip {
        val name = "Fern"
        pressCloud("Create agent")
        waitFor(hasTestTag("cloud.field.name"))
        ui.onNodeWithTag("cloud.field.name").performTextReplacement(name)
        hideKeyboard()
        pressCloud("Review change")
        waitFor(hasText(name))
        sampleCost("Confirm create agent")
        waitFor(hasText("Provisioning", substring = true))
        pressCloud("Check progress")
        waitFor(cloudButton("Open hosted Desktop"))
        pressCloud("Delete agent")
        waitFor(hasTestTag("cloud.delete.name"))
        ui.onNodeWithTag("cloud.delete.name").performTextReplacement("Atlas")
        ui.onNode(cloudButton("Confirm delete agent")).assertIsNotEnabled()
        ui.onNodeWithTag("cloud.delete.name").performTextReplacement(name)
        ui.onNode(cloudButton("Confirm delete agent")).assertIsEnabled()
        hideKeyboard()
        pressCloud("Cancel")
        waitFor(cloudButton("Open hosted Desktop"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(cloudButton(name))
        pressCloud("Switch Cloud account")
        waitFor(hasText("Harbor Workshop"))
        waitFor(hasText("No agents yet"))
        ui.onNode(cloudButton(name)).assertDoesNotExist()
        pressCloud("Switch Cloud account")
        waitFor(cloudButton(name))
        ui.onAllNodes(cloudButton(name)).assertCountEquals(1)
        pressCloud(name)
        pressCloud("Connect to HQ")
        waitFor(hasText(name + " · Chats"))
    }

    @Test fun cloudIsReachableBeforeLoginAndFromAnExistingConversation() {
        waitFor(hasText("Advanced setup · Cloud, SSH & more"))
        ui.onNodeWithText("Advanced setup · Cloud, SSH & more").performScrollTo().performClick()
        waitFor(hasText("Hermes Cloud"))
        ui.onNodeWithText("Hermes Cloud").performScrollTo().performClick()
        waitFor(hasTestTag("cloud.page"))
        waitFor(hasText("Hosted by Nous"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(hasTestTag("setup.advanced"))
        ui.onNodeWithContentDescription("Back").performClick()
        sample()
        compose("Otto", "Draft for tomorrow")
        hideKeyboard()
        findPage("Hermes Cloud", "hosted agents")
        waitFor(hasText("Atlas"))
        capture("cloud-agents")
        ui.onNodeWithText("Atlas").performScrollTo().performClick()
        waitFor(hasText("Open hosted Desktop"))
        capture("cloud-detail")
        ui.onNodeWithText("Open hosted Desktop").performScrollTo().performClick()
        waitFor(hasText("Hermes Desktop"))
        capture("cloud-desktop")
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(hasText("Connect to HQ"))
        ui.onNodeWithText("Connect to HQ").performScrollTo().performClick()
        waitFor(hasText("Sample gateway"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(hasText("Connect to HQ"))
        ui.onNodeWithTag("cloud.back").performClick()
        waitFor(hasText("Create agent"))
        ui.onNodeWithText("Create agent").performScrollTo().performClick()
        waitFor(hasSetTextAction())
        capture("cloud-new-agent")
        ui.onNodeWithTag("cloud.back").performClick()
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Draft for tomorrow")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(Engine.DEMO, m.engine)
            assertTrue(m.accounts.isEmpty())
        }
    }

    @Test fun compareModelPricesAndReviewSelectionBeforeApplying() {
        sample()
        compose("Otto", "Plan an open studio")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val key = ui.runOnIdle { requireNotNull(model.selected).key }
        ui.onNodeWithContentDescription("Add to message").performClick()
        tap("Model & thinking")
        val open = hasText("Prices") and isEnabled()
        waitFor(open)
        ui.onNode(open).performClick()
        val list = hasTestTag("prices.list")
        waitFor(list)
        fun mark(name: String) {
            val tag = hasTestTag("prices.row.orchard." + name)
            ui.onNode(list).performScrollToNode(tag)
            ui.onNode(tag).performClick()
        }
        mark("sprout")
        mark("canopy")
        capture("prices")
        if (ui.onAllNodesWithTag("prices.comparison").fetchSemanticsNodes().isEmpty())
            ui.onNodeWithTag("prices.compare").performClick()
        waitFor(hasTestTag("prices.comparison"))
        val choices = hasTestTag("prices.choose") and isEnabled()
        waitFor(choices)
        ui.onAllNodes(choices)[0].performScrollTo()
        capture("prices-compare")
        ui.onAllNodes(choices)[0].performClick()
        waitFor(hasText("Apply") and isEnabled())
        ui.runOnIdle { assertTrue(model.prefs.child("chatModels").child(key).text("model").isEmpty()) }
        tap("Apply")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Plan an open studio")
        ui.runOnIdle {
            val choice = ModelChoice.parse(model.prefs.child("chatModels").child(key))
            assertEquals("orchard", choice.provider)
            assertTrue(choice.model in setOf("sprout", "canopy"))
        }
    }

    @Test fun phoneCallReviewSupervisionAndHistoryBelongToOriginalChat() {
        sample()
        compose("Otto", "Keep a copy for the exhibit")
        findPage("Phone calls", "samplehost")
        val review = hasText("Review studio call")
        waitFor(review)
        capture("phone-home")
        tap("Phone setup")
        val check = hasTestTag("phone.check")
        waitFor(check and isEnabled())
        ui.onNode(check).performScrollTo().performClick()
        waitFor(hasTestTag("phone.reviewSetup"))
        capture("phone-setup")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(review)
        tap("Review studio call")
        val accept = hasTestTag("phone.reviewCall") and isEnabled()
        waitFor(accept)
        ui.onNode(accept).performScrollTo().performClick()
        val confirm = hasTestTag("phone.confirm") and isEnabled()
        waitFor(confirm)
        ui.onNode(confirm).performScrollTo()
        capture("phone-review")
        ui.onNodeWithText("Back to edit").performScrollTo().performClick()
        ui.onNodeWithText("Decline proposal").performScrollTo().performClick()
        waitFor(review)
        tap("Review studio call")
        waitFor(accept)
        ui.onNode(accept).performScrollTo().performClick()
        waitFor(confirm)
        ui.onNode(confirm).performScrollTo().performClick()
        val stop = hasText("End phone call") and isEnabled()
        waitFor(stop)
        ui.onNode(stop).performScrollTo()
        capture("phone-live")
        ui.onNode(stop).performClick()
        val end = hasText("End call") and isEnabled()
        waitFor(end)
        ui.onNode(end).performClick()
        val result = hasText("Review another call")
        try { waitFor(result) } catch (e: ComposeTimeoutException) {
            capture("phone-confirm-error")
            throw AssertionError("Final result missing. " + ui.onRoot().printToString(6).take(3400), e)
        }
        capture("phone-result")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            val owner = requireNotNull(model.phones.owner())
            val rows = model.phones.service!!.view(owner)!!.history
            assertEquals(owner, rows.single().call.owner)
            assertFalse(rows.single().call.active)
        }
        ui.onNodeWithText("Open original chat").performScrollTo().performClick()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Keep a copy for the exhibit")
    }

    @Test fun helperSampleHasAWorkingShelfAndReview() {
        sample()
        compose("Otto", "/helpers")
        hideKeyboard()
        submitDraft()
        waitFor(hasText("Gallery review"))
        waitFor(hasText("1 of 3 · Check the captions"))
        capture("helpers")
        ui.onNodeWithText("Advance progress").performScrollTo().performClick()
        waitFor(hasText("2 of 3 · Review the map"))
        ui.onNodeWithText("Progress details").performScrollTo().performClick()
        waitFor(hasText("Hide from chat"))
        capture("helpers-progress")
        ui.onNodeWithText("Hide from chat").performScrollTo().performClick()
        ui.waitUntil(6000) { ui.onAllNodesWithText("2 of 3 · Review the map").fetchSemanticsNodes().isEmpty() }
        waitFor(hasText("Gallery review"))
    }

    @Test fun reviewEditedMailAndSimulateLosingTheReceiptWithoutSendingAChat() {
        sample()
        compose("Otto", "/demo draft")
        hideKeyboard()
        submitDraft()
        val choose = hasTestTag("communications.choice.send")
        waitFor(choose and isEnabled())
        ui.onNode(choose).performScrollTo()
        capture("proposed-mail")
        ui.onNode(choose).performClick()
        val field = hasTestTag("communications.entry")
        waitFor(field)
        ui.onNode(field).performTextReplacement("The proof will be ready on Friday.")
        hideKeyboard()
        val review = hasTestTag("communications.openReview")
        ui.onNode(review).performScrollTo().performClick()
        waitFor(hasTestTag("communications.confirm"))
        ui.onNode(hasText("The proof will be ready on Friday.") and
            hasAnyAncestor(hasTestTag("communications.review")), useUnmergedTree = true).assertExists()
        capture("mail-review")
        ui.onNodeWithTag("communications.confirm").performClick()
        waitFor(hasText("Only on this device · 1 accepted of 1 attempts"))
        ui.onNodeWithText("Show revised draft").performScrollTo().performClick()
        ui.onNodeWithText("Lose next receipt").performScrollTo().performClick()
        waitFor(choose and isEnabled())
        ui.onNode(choose and isEnabled()).performScrollTo().performClick()
        hideKeyboard()
        ui.onNode(review and isEnabled()).performScrollTo().performClick()
        waitFor(hasTestTag("communications.confirm"))
        ui.onNodeWithTag("communications.confirm").performClick()
        waitFor(hasText("Delivery unconfirmed", substring = true))
        ui.onNodeWithText("Reopen chat").performScrollTo().performClick()
        // This sample accepted the request before losing its acknowledgement. Its next
        // authenticated transcript contains the receipt and must resolve the uncertainty.
        waitFor(hasText("Approved to send"))
        waitFor(hasText("Only on this device · 2 accepted of 2 attempts"))
        ui.onAllNodes(choose and isEnabled()).assertCountEquals(0)
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.chat!!.rows.none { it.text.contains("The proof will be ready on Friday.") })
        }
    }

    @Test fun favoritesLeadBothCommandSurfacesAndLeaveTheChatAlone() {
        sample()
        compose("Otto", "/he")
        hideKeyboard()
        waitFor(hasTestTag("commands.all"))
        ui.onNodeWithTag("commands.all").performClick()
        waitFor(hasTestTag("commands.star.all./status"))
        ui.onNodeWithTag("commands.star.all./status").performClick()
        waitFor(hasTestTag("commands.row.fav./status"))
        capture("commands")
        ui.onNodeWithTag("commands.row.fav./status").performScrollTo().performClick()
        waitFor(hasTestTag("composer") and hasText("/status"))
        ui.onNodeWithTag("composer").performTextReplacement("/")
        hideKeyboard()
        waitFor(hasTestTag("commands.row.drawer./status"))
        capture("commands-drawer")
        ui.onNodeWithTag("commands.all").performClick()
        waitFor(hasTestTag("commands.star.fav./status"))
        ui.onNodeWithTag("commands.star.fav./status").performClick()
        ui.waitUntil(5000) { ui.onAllNodesWithTag("commands.row.fav./status").fetchSemanticsNodes().isEmpty() }
        val field = "search-Search commands"
        ui.onNodeWithTag(field).performTextReplacement("workshop")
        hideKeyboard()
        waitFor(hasTestTag("commands.row.all./plan"))
        capture("commands-find")
        ui.onNodeWithTag("commands.row.all./plan").performClick()
        waitFor(hasTestTag("composer") and hasText("/plan"))
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.sending.isEmpty())
            assertTrue(m.chat!!.rows.none { it.text == "/plan" || it.text == "/status" })
            assertTrue(m.prefs.namesOf("commandStars").isEmpty())
        }
    }

    @Test fun proposedListOpensTheCreatedTasksAndReturnsToItsUnsentChange() {
        sample()
        compose("Otto", "/list")
        hideKeyboard()
        submitDraft()
        waitFor(hasTestTag("offers.change") and isEnabled())
        capture("proposed-list")
        ui.onNodeWithTag("composer").performTextReplacement("Keep this draft")
        hideKeyboard()
        ui.onNodeWithTag("offers.change").performScrollTo().performClick()
        waitFor(hasTestTag("offers.request"))
        ui.onNodeWithTag("offers.request").performTextReplacement("Include parking")
        hideKeyboard()
        capture("proposal-change")
        ui.onNodeWithTag("offers.insert").performClick()
        waitFor(hasTestTag("composer") and hasText("Include parking", substring = true))
        ui.onNodeWithTag("composer").assertTextContains("Keep this draft", substring = true)
        ui.onNodeWithTag("offers.accept").performScrollTo().performClick()
        waitFor(hasTestTag("offers.confirm"))
        capture("proposal-confirm")
        ui.onNodeWithTag("offers.confirm").performClick()
        waitFor(hasTestTag("offers.undo_acceptance") and isEnabled())
        val more = hasContentDescription("More actions for Gallery walk")
        waitFor(more)
        ui.onNode(more).performScrollTo().performClick()
        tap("Open Tasks")
        waitFor(hasText("Confirm the gallery hours"))
        capture("proposal-tasks")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("offers.undo_acceptance") and isEnabled())
        ui.onNodeWithTag("offers.undo_acceptance").performScrollTo().performClick()
        waitFor(hasTestTag("offers.confirm"))
        ui.onNodeWithTag("offers.confirm").performClick()
        ui.waitUntil(8000) { ui.onAllNodesWithTag("offers.undo_acceptance").fetchSemanticsNodes().isEmpty() }
        ui.onNodeWithTag("composer").assertTextContains("Include parking", substring = true)
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.sending.isEmpty())
            assertTrue(m.chat!!.rows.none { "Include parking" in it.text })
        }
    }

    @Test fun modelPoliciesOpenDirectlyAndSaveOnlyToTheChosenBot() {
        sample()
        compose("Otto", "Finish the plan")
        hideKeyboard()
        findPage("Context window", "context length")
        val input = hasSetTextAction() and hasText("Custom token limit")
        waitFor(input)
        waitFor(hasText("Demo · Bot · Otto"))
        ui.onNode(input).performScrollTo().performTextReplacement("300K")
        hideKeyboard()
        tap("Review changes")
        waitFor(hasText("Save changes in demo"))
        capture("policy-review")
        tap("Save changes in demo")
        waitFor(hasText("Saved in this demo only."))
        capture("policy-window")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Model settings"))
        capture("model-policies")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasText("Quick notes"))
        capture("model-picker")
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Finish the plan")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("default", m.bot?.key)
            assertEquals(300_000L, (m.api as DemoGateway).policies.config["model_context_length"])
        }
        androidx.test.espresso.Espresso.pressBack()
        compose("Ivy", "My other draft")
        hideKeyboard()
        findPage("Context window", "context length")
        waitFor(hasText("Demo · Bot · Ivy"))
        waitFor(input)
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(0L, (m.api as DemoGateway).policies.config["model_context_length"])
        }
    }

    @Test fun generatedPagePinAndQuestionStayWithTheOriginalChat() {
        sample()
        compose("Otto", "/report")
        hideKeyboard()
        submitDraft()
        val pin = "chat.pin.Friday.html"
        waitFor(hasTestTag(pin))
        ui.onNodeWithTag("composer").performTextReplacement("Check the material")
        hideKeyboard()
        activate(pin)
        waitFor(hasText("Pin to Tiles?"))
        capture("pin-from-chat")
        ui.onNodeWithTag("chat.pin.confirm").performClick()
        waitFor(hasText("Pinned to ", substring = true))
        ui.onNodeWithTag("chat-media").performClick()
        waitFor(hasTestTag("chat.page.layout"))
        val matches = java.util.concurrent.atomic.AtomicInteger(-1)
        ui.runOnIdle {
            fun browser(view: android.view.View): android.webkit.WebView? {
                if (view is android.webkit.WebView) return view
                if (view is android.view.ViewGroup) for (i in 0 until view.childCount) {
                    browser(view.getChildAt(i))?.let { return it }
                }
                return null
            }
            val web = checkNotNull(browser(ui.activity.window.decorView))
            assertFalse(web.settings.javaScriptEnabled)
            assertTrue(web.settings.blockNetworkLoads)
            web.setFindListener { _, count, done ->
                if (done) { matches.set(count); web.clearMatches() }
            }
            web.findAllAsync("Studio update")
        }
        ui.waitUntil(6000) { matches.get() >= 0 }
        capture("generated-page")
        assertEquals(1, matches.get())
        ui.onNodeWithTag("chat.page.ask").performClick()
        waitFor(hasText("Thursday · Material samples"))
        capture("page-passages")
        tap("Thursday · Material samples")
        waitFor(hasTestTag("chat.page.question"))
        ui.onNodeWithTag("chat.page.question").performTextInput("Can we review this earlier?")
        hideKeyboard()
        capture("page-question")
        ui.onNodeWithTag("chat.page.confirm").performClick()
        waitFor(hasTestTag("composer") and hasText("Can we review this earlier?", substring = true))
        ui.onNodeWithTag("composer").assertTextContains("Thursday · Material samples", substring = true)
            .assertTextContains("Check the material", substring = true)
        findPage("Artifacts")
        waitFor(hasText("Pinned"))
        waitFor(hasText("Friday.html"))
        capture("pinned-artifact")
        findPage("Tiles", "dashboards")
        waitFor(hasTestTag("pin-card-Friday"))
        capture("chat-tile")
        tab("bots")
        waitFor(hasTestTag(pin))
        activate(pin)
        waitFor(hasText("Unpin from Tiles?"))
        ui.onNodeWithTag("chat.pin.confirm").performClick()
        waitFor(hasText("Unpinned from Tiles."))
        ui.onNodeWithTag("composer").assertTextContains("Can we review this earlier?", substring = true)
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.sending.isEmpty())
            assertTrue(m.chat!!.rows.none { "Can we review this earlier?" in it.text })
        }
    }

    private fun openWorkspaceFile(name: String) {
        waitFor(hasTestTag("workspace.entries"))
        waitFor(hasText(name) or hasText("Search Files") or hasText("Design"))
        ui.onNodeWithTag("workspace.entries").performScrollToNode(hasText(name))
        ui.onNodeWithText(name).performClick()
    }

    @Test fun notesReturnToTheSameFolderAndWorkbookExcerptsPreserveTheDraft() {
        sample()
        compose("Otto", "Gallery inventory")
        findPage("Files", "documents")
        waitFor(hasText("Field guide.md"))
        openWorkspaceFile("Field guide.md")
        waitFor(hasTestTag("notebooks.note"))
        waitFor(hasText("Finish notes"))
        capture("field-guide")
        tap("Finish notes")
        waitFor(hasText("Oak needs two light coats.", substring = true))
        capture("finish-notes")
        ui.onNodeWithContentDescription("Go back").performClick()
        waitFor(hasText("Finish notes"))
        ui.onNodeWithContentDescription("Go back").performClick()
        waitFor(hasText("Field guide.md"))
        openWorkspaceFile("Inventory.xlsx")
        waitFor(hasTestTag("notebooks.workbook"))
        waitFor(hasContentDescription("Sheet, Stock"))
        ui.onNodeWithContentDescription("Sheet, Stock").performClick()
        tap("Costs")
        tap("Unit price")
        waitFor(hasContentDescription("Clear sort"))
        capture("inventory")
        ui.onNodeWithContentDescription("Filter rows").performClick()
        val filter = hasText("Filter rows") and hasSetTextAction()
        waitFor(filter)
        ui.onNode(filter).performTextReplacement("Oak")
        hideKeyboard()
        val cell = hasContentDescription("B3, Unit price", substring = true)
        waitFor(cell)
        ui.onNode(cell).performClick()
        waitFor(hasText("Cell B3"))
        capture("inventory-cell")
        tap("Review excerpt")
        tap("Add to draft")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Gallery inventory", substring = true)
        ui.onNodeWithTag("composer").assertTextContains("12.25", substring = true)
    }

    @Test fun tileEmailSelectionPreparesOnlyReviewedMessagesAndPreservesTheDraft() {
        sample()
        compose("Otto", "Keep the samples")
        val m = ViewModelProvider(ui.activity)[HqModel::class.java]
        val before = ui.runOnIdle { m.chat!!.rows }
        findPage("Tiles", "dashboards")
        waitFor(hasTestTag("pin-card-New leads"))
        val inbox = hasContentDescription("Studio inbox") and hasClickAction()
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("tiles.board"))).performScrollToNode(inbox)
        repeat(2) { ui.onNode(inbox).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick) }
        waitFor(hasTestTag("tile.mail.row.0"))
        activate("tile.mail.row.0")
        activate("tile.mail.row.2")
        activate("tile.mail.action.Trash")
        waitFor(hasTestTag("tile.mail.review") and isEnabled())
        ui.runOnIdle { assertEquals("Keep the samples", m.draft().text) }
        capture("tile-mail-trash")
        activate("tile.mail.action.File")
        ui.onNodeWithTag("tile.mail.review").assertIsNotEnabled()
        waitFor(hasTestTag("tile.mail.folder") and isFocused())
        ui.onNodeWithTag("tile.mail.folder").performTextReplacement("Studio/Visits")
        capture("tile-mail-keyboard")
        ui.onNodeWithTag("tile.mail.folder").performImeAction()
        hideKeyboard()
        waitFor(hasTestTag("tile.mail.review") and isEnabled())
        capture("tile-mail-file")
        activate("tile.mail.review")
        waitFor(hasTestTag("composer") and hasText("File the selected emails", substring = true))
        ui.runOnIdle {
            assertEquals("weekly", m.selected?.sid)
            assertTrue(m.draft().text.startsWith("Keep the samples\n\nFile the selected emails"))
            assertTrue(m.draft().text.contains("Message IDs: [\"studio-24\",\"studio-19\"]"))
            assertTrue(m.draft().text.contains("Mailbox: studio@example.test"))
            assertFalse(m.draft().text.contains("studio-22"))
            assertFalse(m.draft().text.contains("Summer opening hours"))
            assertEquals(before, m.chat!!.rows)
            assertTrue(m.sending.isEmpty())
        }
    }

    @Test fun reviewedTileActionsVersionsAndPngKeepTheOriginalDraft() {
        sample()
        compose("Otto", "Keep the samples")
        val m = ViewModelProvider(ui.activity)[HqModel::class.java]
        val before = ui.runOnIdle { m.chat?.rows?.size }
        findPage("Tiles", "dashboards")
        waitFor(hasTestTag("pin-card-New leads"))
        val brief = hasContentDescription("Studio update") and hasClickAction()
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(hasTestTag("tiles.board"))).performScrollToNode(brief)
        fun open() {
            ui.onNode(brief).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        open()
        open()
        waitFor(hasContentDescription("Report actions"))
        waitFor(hasTestTag("tile.controls.toggle"))
        fun reportAction(name: String) {
            ui.onNodeWithContentDescription("Report actions").performClick()
            tap(name)
        }
        reportAction("Save tile as PNG")
        waitFor(hasTestTag("tile.snapshot.save"))
        ui.waitForIdle()
        activate("tile.snapshot.save")
        waitFor(hasContentDescription("Captured tile"))
        capture("tile-png")
        tap("Done")
        reportAction("Versions")
        waitFor(hasTestTag("tile.version.save"))
        activate("tile.version.save")
        activate("tile.review.confirm")
        waitFor(hasText("Saved version 2."))
        capture("tile-versions")
        fun restore(number: Int) {
            activate("tile.version.$number")
            waitFor(hasTestTag("tile.version.restore"))
            ui.onNodeWithTag("tile.version.restore").performScrollTo()
            activate("tile.version.restore")
            waitFor(hasTestTag("tile.review.confirm"))
            if (number == 1) capture("tile-restore")
            activate("tile.review.confirm")
            waitFor(hasText("Restored version $number."))
        }
        restore(1)
        restore(2)
        androidx.test.espresso.Espresso.pressBack()
        activate("tile.controls.toggle")
        activate("tile.control.0")
        waitFor(hasText("Review tile request"))
        capture("tile-action")
        activate("tile.review.confirm")
        val expected = "Keep the samples\n\nPrepare a checklist for the Friday client review."
        waitFor(hasTestTag("composer") and hasText(expected))
        ui.runOnIdle {
            assertEquals("weekly", m.selected?.sid)
            assertEquals(before, m.chat?.rows?.size)
            assertEquals(expected, m.draft().text)
        }
    }

    @Test fun tileEmailIdeaChoosesTheSelectableFormatAndRemainsAReview() {
        sample()
        compose("Otto", "Protect the studio draft")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Tiles")
        waitFor(hasTestTag("tile.new") and isEnabled())
        capture("tiles-compact")
        activate("tile.new")
        waitFor(hasTestTag("tile.new.what"))
        capture("tile-ideas")
        val form = ui.onNodeWithTag("tile.new.form")
        form.performScrollToNode(hasText("More ideas"))
        tap("More ideas")
        val words = "Unread emails I can select to trash or file"
        form.performScrollToNode(hasText(words))
        ui.onNodeWithText(words).performClick()
        waitFor(hasTestTag("tile.new.what") and hasText(words))
        hideKeyboard()
        capture("tile-triage")
        activate("tile.new.make")
        waitFor(hasTestTag("tile.request.prompt") and hasText(words, substring = true))
        waitFor(hasText("Email triage", substring = true))
        ui.onNodeWithTag("tile.request.details").performScrollTo().performClick()
        waitFor(hasTestTag("tile.request.full") and hasText("Use one selectable email list.", substring = true))
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("tile.new.what") and hasText(words))
        ui.runOnIdle {
            assertEquals("Protect the studio draft", model.draft().text)
            assertTrue(model.sending.isEmpty())
        }
    }

    @Test fun generatedTileRecoversInTheBoardWithoutReplacingMyConversation() {
        sample()
        compose("Otto", "Leave my studio draft")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { model.selected!!.key }
        fun go(tag: String) {
            val button = hasTestTag(tag) and isEnabled()
            waitFor(button)
            ui.onNode(button).performScrollTo().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        findPage("Tiles")
        waitFor(hasTestTag("tile.new") and isEnabled())
        activate("tile.new")
        waitFor(hasTestTag("tile.new.what"))
        ui.onNodeWithTag("tile.new.what").performTextReplacement("Show print sales as a bar chart")
        hideKeyboard()
        activate("tile.new.make")
        waitFor(hasTestTag("tile.request.prompt") and hasText("Show print sales as a bar chart", substring = true))
        capture("tile-creation")
        go("tile.request.details")
        waitFor(hasTestTag("tile.request.full") and hasText("Create a dashboard tile for Show print sales", substring = true))
        go("tile.request.details")
        go("tile.request.send")
        waitFor(hasTestTag("tile.sample.finish") and isEnabled())
        ui.onNodeWithContentDescription("Close tile request").performClick()
        try {
            waitFor(hasText("Tile requests · 1"))
        } catch (e: ComposeTimeoutException) {
            capture("tile-inbox-timeout")
            throw e
        }
        // Recreate the host through normal navigation, without finishing or resending.
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Leave my studio draft"))
        findPage("Tiles")
        waitFor(hasTestTag("pin-card-New leads"))
        tap("Tile requests · 1")
        go("tile.sample.finish")
        waitFor(hasText("Ready to review"))
        go("tile.request.read")
        waitFor(hasTestTag("tile.request.apply"))
        capture("tile-creation-result")
        go("tile.request.apply")
        waitFor(hasContentDescription("Actions for Study", substring = true))
        ui.onAllNodesWithTag("tile.request.inbox").assertCountEquals(0)
        ui.runOnIdle {
            assertEquals(original, model.selected?.key)
            assertEquals("Leave my studio draft", model.draft().text)
            assertTrue(model.sending.isEmpty())
        }
    }

    @Test fun taskReplyFindsItsSavedBotChatAndReturnsToTheOriginalItem() {
        sample()
        compose("Otto", "Unsent introduction")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val first = ui.runOnIdle { model.selected!!.key }
        findPage("Tasks")
        waitFor(hasTestTag("tasks.list"))
        ui.onNodeWithTag("tasks.list").performScrollToNode(hasTestTag("task-row-brass"))
        ui.onNode(hasText("Choose a finish for the lamps") and hasClickAction()).performClick()
        waitFor(hasText("Open task chat"))
        capture("task-question")
        ui.onNodeWithText("Brushed").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("work.draft") and hasText("my choice is Brushed", substring = true))
        capture("task-answer")
        activate("plan.chat.insert")
        waitFor(hasTestTag("composer") and hasText("my choice is Brushed", substring = true))
        waitFor(hasTestTag("bubble-assistant"))
        ui.runOnIdle {
            assertEquals("ivy", model.selected?.profile)
            assertEquals("sample-lamps", model.selected?.sid)
            assertEquals("Would you like brushed or polished brass?", model.chat?.rows?.last()?.text)
            assertTrue(model.sending.isEmpty())
            model.back()
        }
        waitFor(hasText("Open task chat"))
        ui.onNodeWithText("Open task chat").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("composer") and hasText("my choice is Brushed", substring = true))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Unsent introduction"))
        ui.runOnIdle { assertEquals(first, model.selected?.key) }
    }

    @Test fun combinedUsageInspectsBusiestDayByBotAndMetric() {
        sample()
        compose("Otto", "Studio agenda")
        findPage("Usage")
        waitFor(hasText("Busiest day"))
        capture("usage-30")
        for (period in listOf("7 days", "30 days", "90 days", "Year")) {
            ui.onNodeWithText(period).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
            waitFor(hasText("Busiest day"))
            activate("usage.day")
            waitFor(hasText("Ivy") and hasAnyAncestor(isDialog()))
            waitFor(hasText("Otto") and hasAnyAncestor(isDialog()))
            if (period == "7 days") capture("usage-daily")
            tap("Done")
        }
        ui.onNode(hasText("Sessions") and hasAnyAncestor(hasTestTag("usage.metric"))).performClick()
        waitFor(hasContentDescription(" sessions", substring = true))
        ui.onNodeWithText("Otto").performClick()
        waitFor(hasTestTag("usage.day"))
        activate("usage.day")
        waitFor(hasText("Otto") and hasAnyAncestor(isDialog()))
        ui.onAllNodes(hasText("Ivy") and hasAnyAncestor(isDialog())).assertCountEquals(0)
        tap("Done")
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Studio agenda"))
    }

    @Test fun memoryEditAndRemovalRefreshTheRightBotAfterIDsChange() {
        sample()
        compose("Ivy", "Sketch draft")
        findPage("Memory")
        val name = "Bring the oak samples to Friday’s review"
        waitFor(hasText(name))
        tap(name)
        waitFor(hasText("Edit note"))
        tap("Edit note")
        val revision = "Bring white paper to preview day"
        ui.onNodeWithTag("memory.editor").performTextReplacement(revision)
        hideKeyboard()
        tap("Save")
        waitFor(hasText("Save note for @ivy?"))
        capture("note-review")
        tap("Save note")
        waitFor(hasText(revision))
        tap(revision)
        tap("Remove note")
        waitFor(hasText("Remove this note?"))
        tap("Remove")
        waitFor(hasText("Studio tours take place", substring = true))
        ui.onAllNodesWithText(revision).assertCountEquals(0)
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Sketch draft"))
    }

    @Test fun starMapFiltersOpenUsageThenTheConnectedMemory() {
        sample()
        compose("Otto", "Studio draft")
        findPage("Star Map")
        waitFor(hasContentDescription("Show list"))
        capture("star-map")
        ui.onNodeWithContentDescription("Show list").performClick()
        tap("Learned")
        ui.onNodeWithTag("learning.list").performScrollToNode(hasText("Print proofs"))
        ui.onNode(hasText("Print proofs") and hasClickAction()).performClick()
        waitFor(hasText("Used 12 times", substring = true))
        waitFor(hasText("Related"))
        capture("star-usage")
        ui.onNode(hasText("Bring the oak samples", substring = true) and hasClickAction()).performScrollTo().performClick()
        waitFor(hasText("Bring the oak samples to Friday’s review."))
        ui.onAllNodesWithText("Edit note").assertCountEquals(0)
        ui.onNodeWithContentDescription("Back to list").performClick()
        waitFor(hasText("Used 12 times", substring = true))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Studio draft"))
    }

    @Test fun deliveredFileOpensAndRevisionsStayWithItsTask() {
        sample()
        compose("Otto", "The draft I want to keep")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Tasks")
        waitFor(hasTestTag("tasks.list"))
        ui.onNodeWithTag("tasks.list").performScrollToNode(hasTestTag("task-row-brass"))
        ui.onNode(hasText("Choose a finish for the lamps") and hasClickAction()).performClick()
        waitFor(hasText("View file"))
        ui.onNodeWithText("View file").performScrollTo().performClick()
        waitFor(hasText("Open file from @ivy?"))
        ui.onNode(hasText("View file") and hasAnyAncestor(isDialog())).performClick()
        waitFor(hasTestTag("viewer"))
        waitFor(hasText("Polished brass reflects", substring = true))
        capture("task-file")
        tap("Ask for changes")
        waitFor(hasTestTag("work.draft") and hasText("Finish comparison", substring = true))
        ui.onNodeWithTag("work.draft").performTextReplacement("Can you add the price of each finish?")
        activate("plan.chat.insert")
        waitFor(hasTestTag("composer") and hasText("Can you add the price of each finish?"))
        ui.runOnIdle {
            assertEquals("sample-lamps", model.selected?.sid)
            assertEquals("ivy", model.selected?.profile)
            assertTrue(model.sending.isEmpty())
        }
        hideKeyboard()
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("The draft I want to keep"))
    }

    @Test fun aGoalGetsASeparateChatOnlyOnFirstSend() {
        sample()
        compose("Otto", "My own unsent note")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Goals")
        waitFor(hasText("Open the new studio"))
        ui.onNodeWithText("Open the new studio").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Draft a planning request"))
        ui.onNodeWithText("Draft a planning request").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("work.draft") and hasText("Goal id move", substring = true))
        capture("goal-chat-review")
        activate("plan.chat.insert")
        waitFor(hasTestTag("composer") and hasText("Goal id move", substring = true))
        ui.runOnIdle {
            assertTrue(model.selected!!.fresh)
            assertEquals("ivy", model.selected?.profile)
            assertTrue(model.sending.isEmpty())
        }
        submitDraft()
        waitFor(hasTestTag("bubble-user"))
        ui.waitUntil(12000) { ui.runOnIdle { model.chat?.running == false && model.selected?.fresh == false } }
        val linked = ui.runOnIdle { model.selected!!.key.also { model.back() } }
        waitFor(hasText("Open goal chat"))
        ui.onNodeWithText("Open goal chat").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("bubble-user"))
        ui.runOnIdle { assertEquals(linked, model.selected?.key) }
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("My own unsent note"))
    }

    @Test fun pageSchedulesRequireReviewAndSurviveReturningToTiles() {
        sample()
        compose("Otto", "Do not send while scheduling")
        findPage("Tiles", "dashboards")
        fun open() {
            waitFor(hasTestTag("pin-card-New leads"))
            ui.onNodeWithContentDescription("Page options").performClick()
            waitFor(hasText("Page updates"))
            ui.onNodeWithText("Page updates").performClick()
            waitFor(hasTestTag("tile.schedule.page"))
        }
        fun press(name: String) {
            val action = hasTestTag("tile.schedule." + name) and isEnabled()
            waitFor(action)
            ui.onNode(action).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        }
        open()
        press("page.pause")
        waitFor(hasTestTag("tile.schedule.review"))
        capture("tile-schedule-review")
        press("cancel")
        ui.onNodeWithTag("tile.schedule.results").assertDoesNotExist()
        press("page.pause")
        press("confirm")
        waitFor(hasTestTag("tile.schedule.results"))
        press("done")
        open()
        press("page.resume")
        press("confirm")
        waitFor(hasTestTag("tile.schedule.results"))
        capture("tile-schedule-result")
        press("done")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("Do not send while scheduling", m.draft().text)
            assertTrue(m.sending.isEmpty())
        }
    }

    @Test fun libraryFilesChangesAndTiles() {
        sample()
        findPage("Files", "documents")
        waitFor(hasText("Design"))
        capture("files")
        openWorkspaceFile("Welcome.txt")
        waitFor(hasText("Welcome to the studio.", substring = true))
        capture("file")
        findPage("Changes", "review diff")
        waitFor(hasTestTag("more.review"))
        waitFor(hasText("Launch plan.md", substring = true))
        capture("changes")
        findPage("Artifacts")
        waitFor(hasTestTag("artifacts.list"))
        waitFor(hasText("Launch", substring = true))
        capture("artifacts")
        findPage("Tiles", "dashboards")
        waitFor(hasTestTag("pin-card-New leads"))
        capture("tiles")
        ui.onNodeWithTag("tile.new").performClick()
        waitFor(hasTestTag("tile.new.what"))
        ui.onNodeWithTag("tile.new.what").performTextReplacement("Show a weekly delivery chart")
        hideKeyboard()
        capture("new-tile")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("pinned", m.nav.page)
            assertTrue(m.sending.isEmpty())
        }
    }

    private fun saveWorkLink(m: HqModel, kind: String): String {
        val previous = ui.runOnIdle { m.sampleWorkLink }
        waitFor(hasTestTag("work.pin." + kind))
        ui.onNodeWithTag("work.pin." + kind).performClick()
        waitFor(hasTestTag("work.pin.name"))
        if (kind == "job") capture("job-shortcut")
        ui.onNodeWithTag("work.pin.confirm").performClick()
        ui.waitUntil(6000) { m.sampleWorkLink != null && m.sampleWorkLink != previous }
        return ui.runOnIdle { m.sampleWorkLink!! }
    }

    @Test fun launcherMatchesOnlyTheSavedTaskAndGoalAndProtectsAnUnfinishedTask() {
        sample()
        compose("Otto", "Hold that thought")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { m.selected!!.key }
        findPage("Tasks")
        waitFor(hasTestTag("tasks.list"))
        ui.onNodeWithTag("tasks.list").performScrollToNode(hasTestTag("task-row-brass"))
        ui.onNode(hasText("Choose a finish for the lamps") and hasClickAction()).performClick()
        val savedTask = saveWorkLink(m, "task")
        findPage("Goals")
        waitFor(hasText("Open the new studio"))
        ui.onNodeWithText("Open the new studio").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        val savedGoal = saveWorkLink(m, "goal")
        tab("sessions")
        ui.runOnIdle { ui.activity.startActivity(workIntent(ui.activity, savedTask)) }
        waitFor(hasTestTag("work.pin.task"))
        ui.onNodeWithText("Choose a finish for the lamps").assertExists()
        ui.runOnIdle { ui.activity.startActivity(workIntent(ui.activity, savedGoal)) }
        waitFor(hasTestTag("work.pin.goal"))
        ui.onNodeWithText("Open the new studio").assertExists()
        ui.runOnIdle { ui.activity.startActivity(destination(ui.activity, ADD_TASK)) }
        waitFor(hasTestTag("tasks.new.title"))
        ui.onNodeWithTag("tasks.new.title").performTextReplacement("Finish the sample")
        hideKeyboard()
        ui.runOnIdle { ui.activity.startActivity(workIntent(ui.activity, savedGoal)) }
        waitFor(hasText("Finish your edits before opening a shortcut."))
        ui.onNodeWithTag("tasks.new.title").assertTextContains("Finish the sample")
        ui.runOnIdle {
            assertEquals("tasks", m.nav.page)
            assertEquals("Hold that thought", m.drafts[original]?.text)
            assertNull(m.workShortcut)
            assertTrue(m.sending.isEmpty())
        }
    }

    @Test fun dockCountPreferenceHasOneHomeAndReturnsToTheSameDraft() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val pins = ui.runOnIdle { model.pins }
        // Wren's unread Launch copy is her primary chat. It belongs on Bots.
        val dot = ui.onNodeWithTag("tab-dot-bots", useUnmergedTree = true)
        val first = dot.assertIsDisplayed().fetchSemanticsNode().boundsInRoot.width
        compose("Otto", "Keep this draft with Otto")
        tab("more")
        ui.onNodeWithContentDescription("Settings").performClick()
        waitFor(hasTestTag("settings.row.edit-tabs"))
        ui.onNodeWithTag("settings.row.edit-tabs").performScrollTo().performClick()
        waitFor(hasTestTag("setting-$DOCK_COUNTS"))
        ui.onNodeWithText("Always Show Counts").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        ui.runOnIdle {
            assertTrue(model.alwaysShowCounts)
            assertFalse(model.prefs.has(DOCK_COUNTS))
            assertEquals(pins, model.pins)
        }
        assertTrue(dot.fetchSemanticsNode().boundsInRoot.width > first)
        capture("tab-counts")
        findPage("Always Show Counts", "badge numbers")
        waitFor(hasTestTag("setting-$DOCK_COUNTS"))
        hideKeyboard()
        ui.onNodeWithText("Always Show Counts").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        assertEquals(first, dot.fetchSemanticsNode().boundsInRoot.width, 1f)
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep this draft with Otto"))
        ui.runOnIdle {
            assertFalse(model.alwaysShowCounts)
            assertEquals(pins, model.pins)
        }
    }

    @Test fun dockRepeatsSelectedArtworkAndRespectsReducedMotion() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val assets = ui.activity.assets
        kotlinx.coroutines.runBlocking {
            for (id in listOf("sessions", "jobs", "more", "tasks", "bots")) {
                val sheet = checkNotNull(dockSheet(assets, id)) { "Missing motion for $id" }
                assertEquals(768, sheet.width)
                assertEquals(768, sheet.height)
            }
        }
        val playing = ui.onNodeWithTag("tab-motion-bots", useUnmergedTree = true)
        val bots = ui.onNodeWithTag("tab-bots")
        ui.waitForIdle()
        ui.mainClock.autoAdvance = false
        try {
            val enabled = android.animation.ValueAnimator.areAnimatorsEnabled()
            repeat(2) {
                bots.performSemanticsAction(SemanticsActions.OnClick)
                ui.mainClock.advanceTimeBy(256)
                if (enabled) playing.assertIsDisplayed() else playing.assertDoesNotExist()
                ui.mainClock.advanceTimeBy(1250)
                playing.assertDoesNotExist()
            }
            ui.runOnUiThread { model.set("reduceMotion", true) }
            ui.mainClock.advanceTimeBy(64)
            bots.performSemanticsAction(SemanticsActions.OnClick)
            ui.mainClock.advanceTimeBy(256)
            playing.assertDoesNotExist()
            bots.assertIsSelected()
        } finally {
            ui.mainClock.autoAdvance = true
        }
    }

    @Test fun dockSlidesCancelAwayAndLongDragsMoveOnlyPins() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val initial = listOf("bots", "sessions", "jobs", "more")
        fun state(tab: String, order: List<String> = initial) {
            ui.runOnIdle {
                assertEquals(tab, model.nav.tab)
                assertEquals(order, model.pins)
            }
            ui.onNodeWithTag("tab-$tab").assertIsSelected()
        }
        fun slide(from: String, to: String, hold: Boolean = false, away: Boolean = false) {
            val start = ui.onNodeWithTag("tab-$from")
            val source = start.fetchSemanticsNode().boundsInRoot.center
            val destination = ui.onNodeWithTag("tab-$to").fetchSemanticsNode().boundsInRoot.center
            start.performTouchInput {
                down(center)
                advanceEventTime(if (hold) 825L else 50L)
                moveTo(center + (destination - source) - androidx.compose.ui.geometry.Offset(0f, if (away) height * 2f else 0f))
                advanceEventTime(100)
                up()
            }
            ui.waitForIdle()
        }
        state("bots")
        ui.onNodeWithTag("tab-jobs").performTouchInput { longClick() }
        waitFor(hasText("Unpin from tab bar"))
        capture("held-tab")
        androidx.test.espresso.Espresso.pressBack()
        ui.waitForIdle()
        state("bots")
        slide("jobs", "bots", hold = true)
        state("bots", listOf("jobs", "bots", "sessions", "more"))
        slide("jobs", "sessions", hold = true)
        state("bots")
        slide("bots", "sessions")
        state("sessions")
        slide("sessions", "more", away = true)
        state("sessions")
        slide("sessions", "jobs", hold = true, away = true)
        state("sessions")
        slide("sessions", "more", hold = true)
        state("more")
        waitFor(hasTestTag("search-Search pages and settings"))
        ui.onNodeWithText("Unpin from tab bar").assertDoesNotExist()
    }

    @Test fun taskTabRestoresTheUnsentEditorWaitingFilterAndOriginalConversation() {
        sample()
        val saved = "Choose a finish for the lamps"
        val reviewed = "Choose satin or brass for the reading lamps"
        val unsent = "Keep the studio tour private"
        compose("Otto", unsent)
        findPage("Tasks")
        waitFor(hasTestTag("tasks.today.progress"))
        tap("1 waiting")
        waitFor(hasText("Show all"))
        ui.onNode(hasText(saved) and hasClickAction()).performClick()
        waitFor(hasContentDescription("Edit task"))
        ui.onNodeWithContentDescription("Edit task").performClick()
        val field = hasTestTag("tasks.new.title")
        waitFor(field)
        ui.onNode(field).performTextReplacement(reviewed)
        tab("bots")
        waitFor(hasTestTag("composer") and hasText(unsent))
        tab("more")
        waitFor(field and hasText(reviewed))
        ui.onNodeWithTag("work.save").assertIsEnabled()
        ui.onNodeWithContentDescription("Back from Edit task").performClick()
        waitFor(hasText("Discard changes?"))
        tap("Keep editing")
        ui.onNode(field).assertTextContains(reviewed)
        ui.onNodeWithTag("work.save").performClick()
        waitFor(hasText("Task saved."))
        waitFor(hasText(reviewed) and !hasSetTextAction())
        ui.onNodeWithContentDescription("Back from Task").performClick()
        waitFor(hasText("Show all"))
        ui.onNode(hasText(reviewed) and hasAnyAncestor(hasTestTag("task-row-brass"))).assertIsDisplayed()
        ui.onNodeWithTag("task-row-pickup").assertDoesNotExist()
        tab("bots")
        waitFor(hasTestTag("composer") and hasText(unsent))
    }

    @Test fun goalTabRestoresItsSelectedSectionAndUnfinishedEdit() {
        sample()
        findPage("Goals")
        val saved = "Open the new studio"
        val title = "Open the downtown studio on Friday"
        waitFor(hasText(saved))
        ui.onNodeWithText(saved).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Milestones"))
        tap("Milestones")
        ui.onNodeWithContentDescription("Edit goal").performClick()
        waitFor(hasSetTextAction() and hasText(saved))
        ui.onNode(hasSetTextAction() and hasText(saved)).performTextReplacement(title)
        tab("sessions")
        tab("more")
        waitFor(hasSetTextAction() and hasText(title))
        ui.onNodeWithContentDescription("Back from Edit goal").performClick()
        waitFor(hasText("Discard changes?"))
        tap("Discard changes")
        waitFor(hasText("Milestones") and isSelected())
        ui.onNodeWithContentDescription("Edit goal").performClick()
        waitFor(hasSetTextAction() and hasText(saved))
        ui.onNodeWithText(title).assertDoesNotExist()
    }

    @Test fun todayShowsTheTasksFirstAndWaitingKeepsTheUnsentCapture() {
        sample()
        findPage("Tasks")
        waitFor(hasTestTag("tasks.today.progress"))
        ui.onNodeWithTag("task-row-pickup").assertIsDisplayed()
        ui.onNodeWithTag("task-row-brass").assertIsDisplayed()
        ui.onNodeWithTag("tasks.capture").performTextReplacement("Review light fixtures")
        hideKeyboard()
        tap("1 waiting")
        waitFor(hasText("Show all"))
        ui.onNodeWithTag("task-row-pickup").assertDoesNotExist()
        ui.onNodeWithTag("task-row-brass").assertIsDisplayed()
        ui.onNodeWithTag("tasks.capture").assertTextContains("Review light fixtures")
        capture("tasks-waiting")
        tap("Show all")
        waitFor(hasTestTag("task-row-pickup"))
        ui.onNodeWithTag("tasks.list").performScrollToNode(hasText("Review 1 proposal"))
        tap("Review 1 proposal")
        waitFor(hasText("Studio tours"))
        activate("tasks.view")
        tap("Today")
        waitFor(hasTestTag("tasks.capture") and hasText("Review light fixtures"))
    }

    @Test fun jobsShowAllBotsAndDismissOnlyTheDisplayedFailuresAfterReview() {
        sample()
        tab("jobs")
        waitFor(hasText("Exhibition watch"))
        waitFor(hasText("m so far", substring = true))
        ui.onNodeWithText("Every 30 minutes", substring = true).assertExists()
        ui.onNodeWithTag("jobs.list").performScrollToNode(hasText("Morning studio brief"))
        ui.onNodeWithText("Morning studio brief").assertExists()
        ui.onNodeWithTag("jobs.list").performScrollToNode(hasTestTag("jobs.dismiss.visible"))
        ui.onNodeWithTag("jobs.states").assertTextContains("All jobs")
        activate("jobs.dismiss.visible")
        tap("Cancel")
        activate("jobs.dismiss.visible")
        waitFor(hasText("Dismiss failure alerts?"))
        ui.onNode(hasText("Dismiss") and hasAnyAncestor(isDialog())).performClick()
        waitFor(hasText("Failure alerts dismissed."))
        ui.onNodeWithTag("jobs.dismiss.visible").assertDoesNotExist()
        tap("Undo")
        waitFor(hasTestTag("jobs.dismiss.visible"))
        ui.onNodeWithTag("jobs.list").performScrollToNode(hasText("Weekly inspiration"))
        tap("Weekly inspiration")
        waitFor(hasContentDescription("Back from Job"))
        capture("jobs-other-bot")
        ui.onNodeWithContentDescription("Back from Job").performClick()
        waitFor(hasTestTag("jobs.states"))
        ui.runOnIdle { assertTrue(ViewModelProvider(ui.activity)[HqModel::class.java].sending.isEmpty()) }
    }

    @Test fun kanbanKeepsTheSelectedCardAndAssigneeWhenChangingLayout() {
        sample()
        findPage("Kanban")
        waitFor(hasTestTag("kanban.card.lighting"))
        ui.onNodeWithTag("kanban.card.lighting").assertTextContains("Needs your input")
        ui.onNodeWithTag("kanban.card.ideas").assertIsDisplayed()
        activate("kanban.assignee")
        ui.onNode(hasText("ivy") and hasAnyAncestor(isPopup())).performClick()
        waitFor(hasTestTag("kanban.assignee") and hasText("ivy"))
        activate("kanban.layout")
        ui.onNodeWithTag("kanban.card.ideas").assertDoesNotExist()
        activate("kanban.card.lighting")
        waitFor(hasContentDescription("Back from Card"))
        ui.onNodeWithContentDescription("Back from Card").performClick()
        waitFor(hasTestTag("kanban.assignee") and hasText("ivy"))
        activate("kanban.layout")
        waitFor(hasTestTag("kanban.board.columns"))
        ui.onNodeWithTag("kanban.card.ideas").assertDoesNotExist()
    }

    @Test fun jobsDotTracksTheVisibleFailureAndDevicePreference() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val alert = hasTestTag("tab-jobs") and SemanticsMatcher.expectValue(
            androidx.compose.ui.semantics.SemanticsProperties.StateDescription, "1 running, 1 needs attention")
        val healthy = hasTestTag("tab-jobs") and SemanticsMatcher.expectValue(
            androidx.compose.ui.semantics.SemanticsProperties.StateDescription, "1 running")
        fun noAlert() = waitFor(healthy)
        waitFor(alert)
        capture("dock-bots")
        tab("jobs")
        waitFor(hasText("Check visitor calendar"))
        waitFor(alert)
        capture("dock-jobs")
        tap("Check visitor calendar")
        waitFor(hasTestTag("jobs.dismiss.failure"))
        ui.onNodeWithTag("jobs.dismiss.failure").performScrollTo().performClick()
        waitFor(hasText("Restore failure alert"))
        noAlert()
        ui.onNodeWithText("Calendar is disconnected.").assertExists()
        ui.onNodeWithTag("jobs.dismiss.failure").performScrollTo().performClick()
        waitFor(alert)
        findPage("Edit Tabs", "jobs badge")
        waitFor(hasText("When Seen"))
        ui.onNodeWithText("When Seen").performScrollTo().performClick()
        hideKeyboard()
        noAlert()
        tab("jobs")
        waitFor(hasText("Check visitor calendar"))
        noAlert()
        ui.runOnIdle {
            assertTrue(m.prefs.optBoolean(com.hqbot.android.work.JOBS_WHEN_SEEN))
            assertTrue(m.prefs.namesOf("jobAlertsSeen").all { it.matches(Regex("[a-f0-9]{64}")) })
            assertTrue(m.prefs.namesOf("jobAlertsSeen").isNotEmpty())
            assertTrue(m.prefs.namesOf("jobAlertsDismissed").isEmpty())
            m.set(com.hqbot.android.work.JOBS_WHEN_SEEN, false)
        }
        waitFor(alert)
        ui.runOnIdle { assertTrue(m.sending.isEmpty()) }
    }

    @Test fun jobShortcutReopensTheSameScheduleWithoutTriggeringIt() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        tab("jobs")
        waitFor(hasTestTag("jobs.list"))
        ui.onNodeWithTag("jobs.list").performScrollToNode(hasText("Morning studio brief"))
        tap("Morning studio brief")
        val saved = saveWorkLink(m, "job")
        tab("sessions")
        ui.runOnIdle { ui.activity.startActivity(workIntent(ui.activity, saved)) }
        waitFor(hasTestTag("work.pin.job"))
        waitFor(hasText("Morning studio brief"))
        waitFor(hasText("Run now"))
        ui.onNodeWithText("Run requested.", substring = true).assertDoesNotExist()
        ui.onNode(isDialog()).assertDoesNotExist()
        tab("sessions")
        ui.runOnIdle {
            m.set(WORK_SALT, id())
            ui.activity.startActivity(workIntent(ui.activity, saved))
        }
        waitFor(hasText("This shortcut isn’t available.", substring = true))
        ui.runOnIdle {
            assertEquals("sessions", m.nav.page)
            assertNull(m.workShortcut)
            assertTrue(m.sending.isEmpty())
        }
    }

    @Test fun homeShortcutsOpenOnlyTheirOwnRoute() {
        sample()
        fun launch(route: String) = ui.runOnIdle {
            ui.activity.startActivity(Intent(ui.activity, MainActivity::class.java).apply {
                action = ACTION_START
                data = android.net.Uri.parse("hq-local://open/$route")
            })
        }
        launch("tasks")
        waitFor(hasTestTag("tasks.capture"))
        launch("sessions")
        waitFor(hasText("Flight options"))
        launch("allow")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("sessions", m.nav.page)
            assertTrue(m.sending.isEmpty())
            assertTrue(m.answering.isEmpty())
        }
    }

    @Test fun changingTaskFieldKeepsQuickEntryAndLeavesSearchAndNewTaskAvailable() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun select(action: PageAction) = ui.runOnIdle {
            model.savePageActions(PageActions(true, mapOf(ActionPage.TASKS to action)))
        }
        findPage("Tasks")
        ui.runOnIdle {
            assertEquals("Direct search should open the Tasks page", "tasks", model.nav.page)
            assertEquals(PageAction.CREATE, model.resting(ActionPage.TASKS))
        }
        // The demo repository is read asynchronously. Wait for the list itself before
        // checking which of its mutually exclusive bottom fields was selected.
        try {
            waitFor(hasTestTag("tasks.view"))
        } catch (timeout: ComposeTimeoutException) {
            capture("task-list-failure")
            throw AssertionError("The sample Tasks list did not load after direct search", timeout)
        }
        ui.onNodeWithTag("tasks.view").assertIsDisplayed()
        ui.onNodeWithTag("tasks.capture").assertExists()
        val note = "Check the display height"
        ui.onNodeWithTag("tasks.capture").performTextReplacement(note)
        hideKeyboard()
        select(PageAction.HIDDEN)
        waitFor(hasTestTag("tasks.new"))
        ui.onNodeWithTag("tasks.capture").assertDoesNotExist()
        ui.onNodeWithTag("work.search").assertDoesNotExist()
        ui.onNodeWithContentDescription("Search tasks").performClick()
        waitFor(hasTestTag("work.search"))
        ui.onNodeWithTag("work.search").performTextReplacement("studio")
        ui.onNodeWithContentDescription("Cancel search").performClick()
        hideKeyboard()
        select(PageAction.CHAT)
        waitFor(hasTestTag("page.chat.tasks"))
        select(PageAction.SEARCH)
        waitFor(hasTestTag("work.search"))
        select(PageAction.CREATE)
        waitFor(hasTestTag("tasks.capture") and hasText(note))
        ui.onNodeWithTag("tasks.capture.more").performClick()
        waitFor(hasText(note) and hasSetTextAction())
        ui.runOnIdle { assertTrue(model.unconfirmed.isEmpty()) }
    }

    @Test fun tilesArtifactsAndAppsHonorTheirOwnFieldChoices() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.runOnIdle {
            model.savePageActions(PageActions(true, mapOf(ActionPage.ARTIFACTS to PageAction.CHAT,
                ActionPage.CONNECT to PageAction.HIDDEN)))
        }
        findPage("Tiles", "dashboards")
        waitFor(hasTestTag("tiles.capture.field"))
        ui.onNodeWithTag("tiles.capture.field").performTextReplacement("A sample label")
        hideKeyboard()
        ui.onNodeWithContentDescription("Search Tiles").performClick()
        waitFor(hasTestTag("library.search"))
        ui.onNodeWithContentDescription("Cancel search").performClick()
        waitFor(hasTestTag("tiles.capture.field") and hasText("A sample label"))
        findPage("Artifacts")
        waitFor(hasTestTag("page.chat.artifacts"))
        findPage("Connect Apps")
        waitFor(hasContentDescription("Search apps and skills"))
        ui.onNodeWithTag("search-Find apps and skills").assertDoesNotExist()
        ui.onNodeWithContentDescription("Search apps and skills").performClick()
        waitFor(hasTestTag("search-Find apps and skills"))
        ui.onNodeWithTag("search-Find apps and skills").performTextReplacement("composio")
        waitFor(hasText("Composio"))
        ui.onNodeWithContentDescription("Cancel search").performClick()
        waitFor(hasContentDescription("Search apps and skills"))
        ui.onNodeWithTag("search-Find apps and skills").assertDoesNotExist()
        ui.runOnIdle { assertTrue(model.unconfirmed.isEmpty()) }
    }

    @Test fun m14SwipeOrAccessibilityCanPinWithUndoAndKeepUnavailableSlots() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = listOf("bots", "openclaw:jobs", "sessions", "jobs")
        ui.runOnIdle { m.set("pins", org.json.JSONArray(original)) }
        tab("more")
        val row = ui.onNodeWithTag("more-row-tasks")
        waitFor(hasTestTag("more-row-tasks"))
        row.performTouchInput { swipeLeft(startX = width * .91f, endX = width * .46f, durationMillis = 260) }
        waitFor(hasTestTag("more.pin.tasks"))
        ui.onNodeWithTag("more.pin.tasks").assertIsDisplayed().performClick()
        waitFor(hasTestTag("tab-tasks"))
        ui.runOnIdle { assertEquals(original + "tasks", m.savedPins) }
        tap("Undo")
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        ui.runOnIdle { assertEquals(original, m.savedPins) }

        val actions = row.fetchSemanticsNode().config[SemanticsActions.CustomActions]
        ui.runOnIdle {
            assertTrue(actions.single { it.label == "Pin to tab bar" }.action())
        }
        waitFor(hasTestTag("tab-tasks"))
        ui.runOnIdle { m.setVisiblePins(listOf("jobs", "sessions", "tasks", "bots")) }
        val newer = ui.runOnIdle { m.savedPins }
        tap("Undo")
        ui.runOnIdle { assertEquals(newer, m.savedPins) }
        tab("tasks")
        waitFor(hasTestTag("tasks.capture"))
    }

    @Test fun m14FullSwipePinsAndShortSwipeCanCancelBeforeLeavingMore() {
        sample()
        tab("more")
        val row = ui.onNodeWithTag("more-row-tasks")
        waitFor(hasTestTag("more-row-tasks"))
        row.performTouchInput { swipeLeft(startX = width * .91f, endX = width * .46f, durationMillis = 240) }
        waitFor(hasTestTag("more.pin.tasks"))
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        ui.onNodeWithTag("more.pin.tasks").assertDoesNotExist()
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        row.performTouchInput { swipeLeft() }
        waitFor(hasTestTag("tab-tasks"))
        row.assert(androidx.compose.ui.test.SemanticsMatcher.expectValue(
            androidx.compose.ui.semantics.SemanticsProperties.StateDescription, "Pinned to tab bar"))
        row.performTouchInput { swipeLeft() }
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        waitFor(hasText("Tasks removed from the tab bar."))
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        tap("Undo")
        // Undo changes the width of every tab. Resolve the restored target
        // by identity while the dock is being laid out again.
        val restored = dockItem("tasks")
        ui.onNode(restored).assertIsDisplayed().assertHasClickAction()
            .performSemanticsAction(SemanticsActions.OnClick)
        ui.onNode(restored).assertIsSelected()
        waitFor(hasTestTag("tasks.list"))
        waitFor(hasTestTag("tasks.capture"))
    }

    @Test fun moreShowsWorkInOrderAndItsPinOpensTheSameTaskList() {
        sample()
        tab("more")
        waitFor(hasText("2 due today"))
        ui.onNodeWithText("Settings").assertDoesNotExist()
        ui.onNodeWithContentDescription("Settings").assertHasClickAction()
        fun top(key: String) = ui.onNodeWithTag("more-row-" + key).fetchSemanticsNode().boundsInRoot.top
        assertTrue(top("connect-apps") < top("marketplace") && top("marketplace") < top("tasks"))
        ui.onNodeWithTag("more-row-tasks").performTouchInput { longClick() }
        tap("Pin to tab bar")
        waitFor(hasTestTag("tab-tasks"))
        tab("tasks")
        waitFor(hasTestTag("tasks.capture"))
        tab("more")
        ui.onNodeWithTag("more-row-tasks").performTouchInput { longClick() }
        tap("Unpin from tab bar")
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        ui.onNodeWithTag("more-row-tasks").performClick()
        waitFor(hasTestTag("tasks.capture"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasTestTag("more.directory"))
        findPage("Settings", "settings")
        waitFor(hasText("Appearance"))
    }

    @Test fun captureAndUndoWorkThenInspectBoard() {
        sample()
        capture("bots")
        tab("more")
        capture("more")
        tap("Tasks")
        waitFor(hasTestTag("tasks.capture"))
        capture("tasks")
        ui.onNodeWithTag("tasks.capture").performTextReplacement("Measure the studio door")
        ui.onNodeWithTag("tasks.capture").performImeAction()
        hideKeyboard()
        capture("task-added")
        waitFor(hasText("Undo"))
        tap("Undo")
        waitFor(hasText("Task removed."))
        ui.onNodeWithTag("tasks.capture").assertTextContains("Measure the studio door")
        ui.onNodeWithTag("tasks.capture").performTextClearance()
        hideKeyboard()
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor(hasTestTag("more.directory"))
        ui.onNodeWithTag("more.directory").performScrollToNode(hasText("Kanban"))
        tap("Kanban")
        waitFor(hasTestTag("kanban.board"))
        capture("kanban")
        tab("jobs")
        waitFor(hasTestTag("jobs.search"))
        capture("jobs")
        tab("sessions")
        waitFor(hasTestTag("sessions.directory"))
        ui.onNodeWithTag("sessions.directory").performScrollToNode(hasText("Flight options"))
        capture("sessions")
        tap("Flight options")
        waitFor(hasTestTag("composer"))
        waitFor(hasTestTag("transcript"))
        waitFor(hasTestTag("comparison.inline.flights"))
        capture("chat")
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(2, model.chat!!.rows.size)
        }
    }

    @Test fun nearbySampleUsesOnlyTheReviewedSecureAddressAndClearsTheOldSignIn() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Gateways")
        waitFor(hasText("Add gateway"))
        ui.onNodeWithText("Add gateway").performScrollTo().performClick()
        waitFor(hasText("OpenClaw"))
        tap("OpenClaw")
        waitFor(hasText("Gateway token"))
        val target = hasText("Gateway address") and hasSetTextAction()
        ui.onNode(target).performTextReplacement("wss://example.invalid")
        ui.onNode(hasText("Gateway token") and hasSetTextAction()).performTextReplacement("fictional-prior")
        hideKeyboard()
        ui.onNodeWithText("Nearby gateways").performScrollTo().performClick()
        waitFor(hasTestTag("nearby-dialog"))
        waitFor(hasTestTag("nearby-review-0"))
        ui.onNodeWithTag("nearby-unencrypted-1").assertHasNoClickAction()
        ui.onNodeWithTag("nearby-manual").performClick()
        waitFor(hasText("wss://example.invalid"))
        ui.onNodeWithText("Connect").assertIsEnabled()
        ui.onNodeWithText("Nearby gateways").performScrollTo().performClick()
        waitFor(hasTestTag("nearby-review-0"))
        ui.onNodeWithTag("nearby-review-0").performScrollTo().performClick()
        waitFor(hasText("wss://maple-demo.local:18789"))
        ui.onNodeWithText("Connect").assertIsNotEnabled()
        ui.onNodeWithTag("nearby-dialog").assertDoesNotExist()
        ui.runOnIdle {
            assertTrue(m.accounts.isEmpty())
            assertFalse(m.loginBusy)
            assertEquals(Engine.DEMO, m.engine)
            assertTrue(m.credentialsForm)
        }
    }

    @Test fun m01SetupGuideKeepsTheRouteAndWaitsForAnExplicitConnection() {
        fun choose(title: String) {
            waitFor(hasText(title) and hasClickAction())
            ui.onNode(hasText(title) and hasClickAction()).performScrollTo().performClick()
        }
        fun previous(step: String) {
            ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
            waitFor(hasTestTag("setup." + step))
        }
        waitFor(hasText("Help me connect my Bot"))
        capture("setup-welcome")
        choose("I’m starting from scratch")
        choose("I’ve installed Hermes")
        choose("Show the message")
        val request = hasText("Please help me connect", substring = true)
        waitFor(request and hasText("--agent --private", substring = true))
        choose("Use my private Tailscale network")
        waitFor(request and hasText("public Tailscale address", substring = true))
        choose("Use Terminal or set up Windows")
        choose("On a Mac")
        waitFor(hasText(setupText(false, false)))
        choose("Use my private Tailscale network")
        waitFor(hasText(setupText(true, false)))
        capture("setup-command")
        choose("Show how to run it")
        choose("I see the QR code or address")
        choose("I have the address")
        waitFor(hasText("Gateway address") and hasSetTextAction())
        previous("mac-connect")
        previous("mac-run")
        previous("mac")
        previous("where")
        choose("On Windows")
        choose("Both devices are connected")
        choose("Show the message")
        waitFor(hasText(setupInstructions("windows", true)))
        choose("I have the address")
        previous("windows")
        previous("windows-link")
        previous("where")
        previous("find")
        previous("new")
        ui.onNodeWithContentDescription("Back").performClick()
        choose("Advanced setup · Cloud, SSH & more")
        capture("setup-advanced")
        choose("Private network or proxy")
        waitFor(hasText("Scan QR code"))
        previous("advanced")
        choose("OpenClaw")
        waitFor(hasText("Gateway token"))
        choose("Need help connecting?")
        waitFor(hasTestTag("setup.claw-help"))
        choose("Return to sign-in")
        waitFor(hasText("Gateway token"))
        previous("advanced")
        ui.onNodeWithContentDescription("Back").performClick()
        choose("Help me connect my Bot")
        waitFor(hasTestTag("setup.find"))
        capture("setup-find")
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(m.accounts.isEmpty() && m.account == null && !m.loginBusy)
        }
    }

    @Test fun onboardingBackAndLocalValidation() {
        waitFor(hasText("I have an address"))
        ui.onNodeWithText("I have an address").performScrollTo().performClick()
        waitFor(hasSetTextAction())
        capture("setup-empty")
        tap("OpenClaw")
        waitFor(hasText("Gateway token"))
        capture("setup-claw")
        tap("Hermes")
        waitFor(hasText("Continue"))
        ui.onAllNodes(hasSetTextAction())[0].performTextReplacement("http://example.invalid")
        ui.onNodeWithText("Continue").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasText("Enter a secure gateway address", substring = true))
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor(hasText("Try a sample workspace"))
    }

    @Test fun namedThemeSearchIsReadOnlyUntilChosenAndResetKeepsTheDraft() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        compose("Otto", "Keep my gallery note")
        hideKeyboard()
        ui.runOnIdle { m.set("markdown", false); m.set("accent", "teal") }
        findPage("Catppuccin theme", "catppuccin")
        waitFor(hasTestTag("theme.catppuccin"))
        ui.runOnIdle { assertEquals("nous", m.prefs.activeSkin(m.engine).id) }
        ui.onNodeWithTag("theme.catppuccin").performScrollTo().performClick()
        ui.onNodeWithTag("theme.catppuccin").assertIsSelected()
        capture("theme-palette")
        ui.activityRule.scenario.recreate()
        waitFor(hasTestTag("themes.list"))
        ui.onNodeWithTag("themes.list").performScrollToNode(hasTestTag("theme.catppuccin"))
        ui.onNodeWithTag("theme.catppuccin").assertIsSelected()
        ui.onNodeWithTag("themes.list").performScrollToNode(hasTestTag("theme.midnight"))
        ui.onNodeWithTag("theme.midnight").performClick()
        ui.onNodeWithTag("theme.midnight").assertIsSelected()
        ui.runOnIdle {
            assertEquals("teal", m.prefs.text("accent"))
            assertTrue(m.prefs.activeSkin(m.engine).fixed)
        }
        capture("theme-dark")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Reset appearance"))
        ui.onNodeWithText("Reset appearance").performScrollTo().performClick()
        tap("Reset")
        ui.runOnIdle {
            assertFalse(m.prefs.has(SKIN))
            assertFalse(m.prefs.optBoolean("markdown", true))
        }
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep my gallery note"))
    }

    @Test fun sessionsStartBesideTheListAtTabletWidthAndBackNeverRestartsADraft() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val wide = ui.activity.resources.configuration.let { it.screenWidthDp >= 768 && it.screenHeightDp >= 500 }
        tab("sessions")
        waitFor(hasTestTag("sessions.directory"))
        if (wide) {
            waitFor(hasTestTag("chat.start.bot"))
            val left = ui.onNodeWithTag("sessions.directory").getUnclippedBoundsInRoot()
            val right = ui.onNodeWithTag("composer").getUnclippedBoundsInRoot()
            assertTrue("List should sit beside the composer", left.right <= right.left)
        } else {
            ui.onNodeWithTag("composer").assertDoesNotExist()
            ui.onNodeWithContentDescription("New Chat").performClick()
        }
        waitFor(hasTestTag("chat.intro.starter.0"))
        capture("session-new")
        ui.onNodeWithTag("composer").performTextReplacement("Clear the gallery")
        hideKeyboard()
        if (!wide) ui.onNodeWithContentDescription("Back").performClick()
        val list = hasTestTag("sessions.directory")
        waitFor(list)
        ui.onNode(list).performScrollToNode(hasText("Finish samples"))
        ui.onNode(hasText("Finish samples") and hasAnyAncestor(list)).performClick()
        ui.waitUntil(6000) { ui.runOnIdle { model.selected?.sid == "finish" && model.selected?.profile == "ivy" } }
        waitFor(hasTestTag("composer") and isEnabled())
        ui.onNodeWithTag("composer").performTextReplacement("Make the sample labels")
        hideKeyboard()
        ui.activityRule.scenario.recreate()
        waitFor(hasTestTag("composer") and hasText("Make the sample labels"))
        if (wide) {
            waitFor(hasTestTag("split.directory"))
            ui.onNode(hasText("Finish samples") and hasAnyAncestor(list)).assertIsSelected()
        }
        capture("session-side")
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(list)
        if (wide) waitFor(hasTestTag("split.empty"))
        ui.onNodeWithTag("composer").assertDoesNotExist()
        ui.onNodeWithContentDescription("New Chat").performClick()
        waitFor(hasTestTag("composer") and hasText("Clear the gallery"))
        ui.onNodeWithContentDescription("Back").performClick()
        ui.runOnIdle { model.set(MAIN_CHAT_BOT, "") }
        tab("bots")
        tab("sessions")
        waitFor(list)
        if (wide) {
            waitFor(hasTestTag("split.empty"))
            tap("Start a chat")
        } else ui.onNodeWithContentDescription("New Chat").performClick()
        waitFor(hasText("Choose a Bot"))
        ui.runOnIdle { assertTrue(model.unconfirmed.isEmpty()) }
    }

    @Test fun chatRetainsDraftThroughTabsAndRotation() {
        sample()
        compose("Otto", "Review the finish samples")
        tab("sessions")
        compose("Flight options", "Keep the June trip separate")
        tab("bots")
        ui.onNodeWithTag("composer").assertTextContains("Review the finish samples")
        ui.activityRule.scenario.recreate()
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Review the finish samples")
        tab("sessions")
        ui.onNodeWithTag("composer").assertTextContains("Keep the June trip separate")
        ui.onNodeWithTag("composer").performTextClearance()
        tab("bots")
        ui.onNodeWithTag("composer").performTextClearance()
    }

    @Test fun clarificationKeepsSelectedAndWrittenAnswersAcrossChatsUntilSkipped() {
        sample()
        compose("Otto", "/questions")
        submitDraft()
        tap("Answer")
        tap("Oak (Recommended)")
        waitFor(hasTestTag("clarify.finish"))
        ui.onNodeWithTag("clarify.finish").performTextReplacement("Cherry")
        hideKeyboard()
        tap("Later")
        waitFor(hasText("Continue answering"))
        ui.onNodeWithContentDescription("Back").performClick()
        tap("Ivy")
        waitFor(hasTestTag("composer"))
        ui.onAllNodesWithText("Continue answering").assertCountEquals(0)
        ui.onNodeWithContentDescription("Back").performClick()
        tap("Otto")
        tap("Continue answering")
        ui.onNodeWithText("Oak (Recommended)").assertIsSelected()
        ui.onNodeWithTag("clarify.finish").assertTextContains("Cherry")
        ui.onNodeWithTag("clarify.place").performScrollTo().performTextReplacement("Studio")
        hideKeyboard()
        capture("clarification")
        tap("Skip")
        ui.waitUntil(10000) {
            ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java].chat!!.questions.isEmpty() }
        }
        ui.runOnIdle {
            val m = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("Skipped the sample questions.", m.chat!!.rows.last().text)
            assertFalse(m.chat!!.cache().toString().contains("Cherry"))
        }
    }

    @Test fun questionRequiresReviewBeforeDecision() {
        sample()
        compose("Otto", "/approval")
        waitFor(hasTestTag("send"))
        submitDraft()
        waitFor(hasText("Review request"))
        ui.onNodeWithText("Allow once").assertDoesNotExist()
        tap("Review request")
        tap("Cancel")
        tap("Review request")
        tap("Allow once")
        ui.waitUntil(8000) {
            ui.onAllNodesWithText("Review request").fetchSemanticsNodes().isEmpty()
        }
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("Sample decision recorded. Nothing ran.", model.chat!!.rows.last().text)
            assertTrue(model.draft().empty)
        }
        ui.onNodeWithTag("composer").performTextReplacement("/question")
        hideKeyboard()
        submitDraft()
        waitFor(hasText("Which finish should we review?", substring = true))
        tap("Answer")
        tap("Oak")
        tap("Send answer")
        ui.waitUntil(8000) { ui.onAllNodesWithText("Send answer").fetchSemanticsNodes().isEmpty() }
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertTrue(model.chat!!.rows.last().text.contains("Oak"))
        }
    }
    @Test fun appAndChatBackgroundsCanBeOverriddenWithoutLosingDrafts() {
        sample()
        compose("Otto", "Leave this draft here")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val chat = ui.runOnIdle { m.set("returnSends", true); m.selected!!.key }
        fun choose(id: String) {
            waitFor(hasTestTag("background.gallery"))
            ui.onNodeWithTag("background.gallery").performScrollToNode(hasTestTag("background.$id"))
            activate("background.$id")
            waitFor(hasTestTag("background.wash"))
        }
        findPage("App Background")
        choose("solidTint")
        capture("app-background")
        activate("background.apply")
        waitFor(hasText("Appearance"))
        ui.runOnIdle { assertEquals("solidTint", m.prefs.resolvedBackdrop(BackgroundPlace.THREAD, chat).source) }
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithContentDescription("Chat Actions").performClick()
        waitFor(hasText("Chat Background"))
        ui.onNodeWithText("Chat Background").performScrollTo().performClick()
        choose("glow")
        ui.onNodeWithTag("background.wash")
            .performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.SetProgress) { it(64f) }
        ui.onNodeWithText("Blur").performScrollTo().performClick()
        capture("thread-background")
        activate("background.apply")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Leave this draft here")
        ui.runOnIdle {
            val picture = m.prefs.resolvedBackdrop(BackgroundPlace.THREAD, chat)
            assertEquals("glow", picture.source)
            assertTrue(picture.blur)
            assertEquals(64, picture.wash)
            assertEquals("solidTint", m.prefs.resolvedBackdrop(BackgroundPlace.THREAD, "another").source)
        }
        capture("background-result")
        findPage("Reset appearance")
        waitFor(hasText("Reset appearance") and hasClickAction())
        ui.onNode(hasText("Reset appearance") and hasClickAction()).performScrollTo().performClick()
        tap("Reset")
        ui.runOnIdle {
            assertFalse(m.prefs.has(THREAD_BACKGROUNDS))
            assertFalse(m.prefs.has(APP_BACKGROUND))
            assertTrue(m.prefs.optBoolean("returnSends"))
        }
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Leave this draft here")
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun sessionsOpenOnEditableStartersAndChangingBotsRestoresTheWholeDraft() {
        sample()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun clickTag(tag: String) {
            waitFor(hasTestTag(tag) and isEnabled())
            ui.onNodeWithTag(tag).performClick()
        }
        tab("sessions")
        waitFor(hasContentDescription("New Chat"))
        ui.onNodeWithContentDescription("New Chat").performClick()
        waitFor(hasTestTag("chat.intro.starter.0") and hasText("Plan my day"))
        capture("chat-starters")
        clickTag("chat.intro.starter.0")
        val starter = "Help me plan today. Ask what’s on my list, then suggest what to tackle first and why."
        waitFor(hasText(starter) and hasTestTag("composer"))
        hideKeyboard()
        ui.onNodeWithTag("chat.intro.starter.0").assertDoesNotExist()
        ui.runOnIdle {
            val bytes = "Studio".toByteArray()
            m.attach(listOf(FileContent(Picked(id(), "Notes.txt", "text/plain", bytes.size), bytes)))
        }
        waitFor(hasTestTag("draft-attachments"))
        val original = ui.runOnIdle { m.draft() }
        clickTag("chat.start.bot")
        clickTag("chat.start.bot.ivy")
        waitFor(hasText("Chat with Ivy"))
        waitFor(hasTestTag("chat.intro.starter.0"))
        ui.runOnIdle { assertTrue(m.draft().empty) }
        clickTag("chat.start.project")
        val project = hasText("Studio renovation") and hasAnyAncestor(hasTestTag("start.projects"))
        waitFor(project)
        ui.onNode(project).performScrollTo().performClick()
        waitFor(hasText("Pick the next step"))
        capture("project-starters")
        ui.runOnIdle { assertEquals("studio", m.selected!!.projectId) }
        clickTag("chat.start.bot")
        clickTag("chat.start.bot.default")
        waitFor(hasText(starter) and hasTestTag("composer"))
        waitFor(hasTestTag("draft-attachments"))
        ui.runOnIdle {
            assertEquals(original, m.draft())
            assertTrue(m.selected!!.projectId.isEmpty())
            assertTrue(m.unconfirmed.isEmpty())
            assertTrue(m.selected!!.fresh)
        }
    }

    @Test fun choosingAProjectFromNewChatPreservesTheOriginalDraftOnBack() {
        sample()
        compose("Otto", "The original gallery note")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { m.selected!!.key }
        ui.runOnIdle { m.set(ASK_PROJECT, true); m.set(MAIN_CHAT_BOT, "") }
        fun chooseBot() {
            tab("sessions")
            if (ui.runOnIdle { m.nav.page } != "sessions") tab("sessions")
            waitFor(hasContentDescription("New Chat"))
            ui.onNodeWithContentDescription("New Chat").performClick()
            waitFor(hasText("Choose a Bot"))
            val ivy = hasText("Ivy") and hasClickAction()
            waitFor(ivy)
            ui.onNode(ivy).performClick()
        }
        chooseBot()
        waitFor(hasTestTag("start.projects"))
        val project = hasText("Studio renovation") and hasAnyAncestor(hasTestTag("start.projects"))
        waitFor(project)
        capture("new-chat-project")
        androidx.test.espresso.Espresso.pressBack()
        waitFor(hasTestTag("tab-bots"))
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("The original gallery note"))
        chooseBot()
        waitFor(project)
        ui.onNode(project).performScrollTo().performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertEquals("ivy", m.selected!!.profile)
            assertEquals("studio", m.selected!!.projectId)
            assertEquals("The original gallery note", m.drafts[original]?.text)
            assertEquals("studio", m.prefs.child(LAST_PROJECTS).text("ivy"))
            assertTrue(m.unconfirmed.isEmpty())
        }
        findPage("New Chat Asks for a Project")
        waitFor(hasTestTag("setting-newChatAsksProject"))
        ui.onNodeWithText("New Chat Asks for a Project").performScrollTo().performClick()
        chooseBot()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertTrue(m.selected!!.fresh)
            assertTrue(m.selected!!.projectId.isEmpty())
            assertEquals("The original gallery note", m.drafts[original]?.text)
        }
    }

    @Test fun accountShortcutSelectsOnlyAVisibleBotAndNeverSendsOrOverwrites() {
        sample()
        compose("Otto", "Keep this conversation")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { m.selected!!.key }
        findPage("Shortcut Bot", "side button")
        waitFor(hasTestTag("setting-shortcutBot"))
        ui.onNodeWithText("Shortcut Bot").performScrollTo().performClick()
        waitFor(hasTestTag("shortcut.bot.ivy"))
        capture("shortcut-bot")
        ui.onNodeWithTag("shortcut.bot.ivy").performScrollTo().performClick()
        ui.runOnIdle { assertEquals("ivy", m.prefs.text(SHORTCUT_BOT)) }
        findPage("Home screen shortcuts")
        waitFor(hasTestTag("setting-pinShortcuts"))
        ui.onNodeWithText("Home screen shortcuts").performScrollTo().performClick()
        val add = hasAnyAncestor(hasTestTag("shortcut.pin.compose")) and hasClickAction()
        waitFor(add)
        ui.onNode(add).performClick()
        waitFor(hasTestTag("composer"))
        ui.runOnIdle {
            assertTrue(m.selected!!.fresh)
            assertEquals("ivy", m.selected!!.profile)
            assertTrue(m.draft().empty)
            assertEquals("Keep this conversation", m.drafts[original]?.text)
            m.set("hiddenBots", org.json.JSONArray(listOf("ivy")))
            m.entry = "bot-chat"
        }
        waitFor(hasTestTag("shortcut.picker"))
        ui.onNodeWithTag("shortcut.bot.ivy").assertDoesNotExist()
        ui.onNodeWithTag("shortcut.bot.default").performScrollTo().performClick()
        waitFor(hasText("Keep this conversation"))
        ui.runOnIdle {
            assertEquals(original, m.selected!!.key)
            assertTrue(m.unconfirmed.isEmpty())
            assertNull(m.activeMemo)
        }
    }

    @Test fun classicComposerPreservesAOneMessageSendOverrideAndRestoresDefaults() {
        sample()
        compose("Otto", "Keep my draft")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Send While Replying")
        waitFor(hasText("Queue"))
        ui.onNodeWithText("Queue").performScrollTo().performClick()
        ui.onNodeWithText("Classic").performScrollTo().performClick()
        ui.runOnIdle {
            assertEquals(ReplyMode.QUEUE, m.prefs.replyMode(false))
            assertEquals("classic", m.prefs.text(COMPOSER_LAYOUT))
        }
        tab("bots")
        waitFor(hasTestTag("composer.tools"))
        ui.onNodeWithTag("composer").assertTextContains("Keep my draft")
        ui.onNode(hasContentDescription("Commands") and hasAnyAncestor(hasTestTag("composer.tools"))).assertExists()
        ui.onNode(hasContentDescription("Add link") and hasAnyAncestor(hasTestTag("composer.tools"))).assertExists()
        ui.onNodeWithContentDescription("Add to message").performClick()
        waitFor(hasText("Send While Replying"))
        ui.onNodeWithText("Send While Replying").performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        waitFor(hasTestTag("send-mode.steer"))
        capture("send-mode")
        ui.onNodeWithTag("send-mode.steer").performClick()
        waitFor(hasTestTag("composer.mode"))
        ui.runOnIdle {
            assertEquals(ReplyMode.STEER, m.draft().mode)
            assertEquals(ReplyMode.QUEUE, m.prefs.replyMode(false))
        }
        capture("classic-composer")
        ui.onNodeWithTag("composer.mode").performClick()
        tap("Use default · Queue")
        ui.runOnIdle {
            assertNull(m.draft().mode)
            assertEquals("Keep my draft", m.draft().text)
        }
        findPage("Composer layout")
        waitFor(hasText("Compact"))
        ui.onNodeWithText("Compact").performScrollTo().performClick()
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer.tools").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Keep my draft")
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun keyboardSearchPreservesTheDraftAndACommandEnterSendsOnlyFromItsField() {
        sample()
        compose("Otto", "A short keyboard note")
        val composer = hasTestTag("composer")
        ui.onNode(composer).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus)
        waitFor(composer and isFocused())
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val original = ui.runOnIdle { m.draft() }
        fun control(target: SemanticsMatcher, key: Key, shift: Boolean = false) {
            ui.onNode(target).performKeyInput {
                keyDown(Key.CtrlLeft)
                if (shift) keyDown(Key.ShiftLeft)
                pressKey(key)
                if (shift) keyUp(Key.ShiftLeft)
                keyUp(Key.CtrlLeft)
            }
        }
        control(composer, Key.Slash)
        waitFor(hasTestTag("shortcuts.help"))
        capture("keyboard-shortcuts")
        tap("Done")
        waitFor(composer)
        ui.onNode(composer).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus)
        waitFor(composer and isFocused())
        control(composer, Key.K)
        val pages = hasTestTag("search-Search pages and settings")
        waitFor(pages and isFocused())
        ui.onNode(pages).performTextReplacement("Spacing")
        ui.onNode(hasClickAction() and hasText("Spacing") and !hasSetTextAction()).performScrollTo().performClick()
        waitFor(hasText("Roomy"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Edit Tabs"))
        ui.onNodeWithContentDescription("Back").performClick()
        // A setting found through More keeps both its Settings parent and the search field.
        waitFor(pages and hasText("Spacing"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(composer)
        ui.onNode(composer).assertTextContains(original.text)
        ui.onNode(composer).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus)
        waitFor(composer and isFocused())
        control(composer, Key.F, true)
        val chats = hasTestTag("search-Search conversations")
        waitFor(chats and isFocused())
        control(chats, Key.LeftBracket)
        waitFor(composer)
        ui.onNode(composer).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus)
        waitFor(composer and isFocused())
        control(composer, Key.F)
        val find = hasTestTag("search-Find in chat")
        waitFor(find and isFocused())
        control(find, Key.L)
        waitFor(composer and isFocused())
        tap("Done")
        ui.runOnIdle { assertEquals(original, m.draft()) }
        ui.onNode(composer).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus)
        waitFor(composer and isFocused())
        control(composer, Key.Enter)
        waitFor(hasText(original.text) and !hasSetTextAction())
        ui.runOnIdle { assertTrue(m.draft().empty) }
    }

    @Test fun sheetCoversHeaderAndReleasesItWithAndWithoutTransparency() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun inspect(name: String) {
            waitFor(hasText("Ivy"))
            ui.onNodeWithText("Ivy").performTouchInput { longClick() }
            waitFor(hasText("Move to Section"))
            capture(name)
            androidx.test.espresso.Espresso.pressBack()
            waitFor(hasContentDescription("Bot actions"))
            ui.onNodeWithContentDescription("Bot actions").performClick()
            waitFor(hasText("Filter and Sort"))
            androidx.test.espresso.Espresso.pressBack()
            ui.runOnIdle { assertEquals("bots", model.nav.page) }
        }
        inspect("sheet-default")
        findPage("Reduce transparency", "solid backdrop")
        waitFor(hasTestTag("setting-" + REDUCE_TRANSPARENCY))
        ui.onNodeWithText("Reduce transparency").performScrollTo().performClick()
        ui.runOnIdle {
            assertTrue(model.prefs.optBoolean(REDUCE_TRANSPARENCY))
            model.set("theme", "dark")
        }
        tab("bots")
        inspect("sheet-solid")
        ui.onNodeWithText("Ivy").performClick()
        waitFor(hasTestTag("composer"))
    }

    @Test fun usageRingsMoveFromMoreToTheTwoListsAndKeepTheChatDraft() {
        sample()
        ui.onNodeWithTag("more.usage.stack").assertDoesNotExist()
        compose("Otto", "Keep this usage note")
        hideKeyboard()
        tab("more")
        waitFor(hasTestTag("more.usage.stack"))
        capture("usage-more")
        activate("more.usage.stack")
        waitFor(hasTestTag("more.usage.sheet"))
        waitFor(hasTestTag("more.usage.provider.0"))
        capture("usage-remaining")
        activate("sheet.close")
        findPage(USAGE_LABEL, "usage rings")
        waitFor(hasTestTag("setting-$USAGE_LISTS"))
        ui.onNodeWithText(USAGE_LABEL).performScrollTo().performClick()
        ui.runOnIdle { assertTrue(ViewModelProvider(ui.activity)[HqModel::class.java].usageOnLists) }
        tab("more")
        ui.onNodeWithTag("more.usage.stack").assertDoesNotExist()
        tab("sessions")
        waitFor(hasTestTag("more.usage.stack"))
        capture("usage-sessions")
        tap("Projects")
        waitFor(hasContentDescription("New project"))
        ui.onNodeWithTag("more.usage.stack").assertDoesNotExist()
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep this usage note"))
        tab("bots")
        waitFor(hasTestTag("more.usage.stack"))
        capture("usage-bots")
        activate("more.usage.stack")
        waitFor(hasTestTag("more.usage.provider.0"))
        activate("sheet.close")
        tap("Otto")
        waitFor(hasTestTag("composer") and hasText("Keep this usage note"))
    }

    @Test fun mainChatRestoresTheSameMessagesInBothAppearances() {
        sample()
        tap("Ivy")
        waitFor(hasTestTag("bubble-assistant"))
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val rows = ui.runOnIdle { model.chat!!.rows }
        assertEquals(6, rows.size)
        for (mode in listOf("light", "dark")) {
            ui.runOnIdle { model.set("theme", mode) }
            waitFor(hasTestTag("chat.title") and hasText("Ivy"))
            waitFor(hasTestTag("speech.latest"))
            ui.onNodeWithTag("composer").assertIsDisplayed()
            ui.runOnIdle {
                assertEquals("finish", model.chat?.thread?.sid)
                assertEquals(rows, model.chat?.rows)
            }
            capture("ivy-$mode")
        }
    }

    @Test fun m43ReadRepliesAloudOnlyForNewRepliesOnScreenAndStopOnLeaving() {
        sample()
        compose("Otto", "Studio opening hours")
        hideKeyboard()
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun setting(enabled: Boolean) {
            ui.onNodeWithContentDescription("Chat Actions").performClick()
            val entry = ui.onNodeWithTag("chat.readReplies")
            waitFor(hasTestTag("chat.readReplies"))
            entry.performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
            ui.runOnIdle { assertEquals(enabled, m.prefs.optBoolean(READ_REPLIES)) }
            if (enabled) entry.assertIsOn() else entry.assertIsOff()
            InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
            ui.waitUntil(5000) { ui.onAllNodesWithTag("chat.readReplies").fetchSemanticsNodes().isEmpty() }
        }
        ui.runOnIdle { assertFalse(m.prefs.optBoolean(READ_REPLIES)) }
        setting(true)
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Studio opening hours")
        submitDraft()
        waitFor(hasText("Silent demo"))
        capture("voice-auto")
        setting(false)
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        setting(true)
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        ui.onNodeWithTag("composer").performTextReplacement("Bring sample boards")
        submitDraft()
        waitFor(hasText("Silent demo"))
        tab("sessions")
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        findPage(READ_REPLIES_TITLE)
        waitFor(hasText(READ_REPLIES_TITLE) and hasClickAction())
        ui.onNode(hasText(READ_REPLIES_TITLE) and hasClickAction())
            .performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        ui.runOnIdle { assertFalse(m.prefs.optBoolean(READ_REPLIES)) }
    }

    @Test fun botVoicesStayLocalAndDictationStopsTheCurrentReading() {
        sample()
        compose("Otto", "Do not send this draft")
        val m = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        findPage("Read aloud")
        waitFor(hasTestTag("speech.settings"))
        val choice = hasText("Android voice") and hasClickAction() and isEnabled()
        waitFor(choice)
        ui.onNode(choice).performScrollTo().performClick()
        val reed = hasText("Reed", substring = true) and hasClickAction()
        waitFor(reed)
        ui.onNode(reed).performScrollTo().performClick()
        waitFor(hasText("Speaking speed"))
        ui.onNodeWithText("Speaking speed").performScrollTo()
        capture("voice-reader")
        ui.runOnIdle {
            val settings = m.prefs.child(BOT_SPEECH)
            assertTrue(settings.getString("default").contains("Reed"))
            assertFalse(settings.has("ivy"))
        }
        tab("bots")
        activate("speech.latest")
        waitFor(hasText("Silent demo"))
        activate("speech.pause")
        waitFor(hasText("Reading paused"))
        capture("voice-paused")
        activate("speech.pause")
        waitFor(hasText("Silent demo"))
        ui.onNodeWithContentDescription("Dictate").performClick()
        waitFor(hasTestTag("dictation.sheet"))
        activate("dictation.close")
        ui.waitUntil(5000) { ui.onAllNodesWithTag("dictation.sheet").fetchSemanticsNodes().isEmpty() }
        ui.onNodeWithTag("speech.controls").assertDoesNotExist()
        ui.onNodeWithTag("composer").assertTextContains("Do not send this draft")
    }

    @Test fun launcherPickerUsesTheNativeCatalogAndDemoKeepsTheHomeScreen() {
        sample()
        compose("Otto", "Meeting notes")
        val launcher = LauncherAccess(ui.activity.applicationContext)
        val actual = launcher.current()
        findPage("App Icon")
        waitFor(hasTestTag("icon.picker"))
        tap("Dark")
        activate("icon.Mint")
        capture("home-icon")
        activate("icon.apply")
        tap("Use in sample")
        waitFor(hasText("Appearance"))
        findPage("App Icon")
        waitFor(hasTestTag("icon.Mint") and isSelected())
        ui.onNodeWithText("Mint · Dark").assertIsDisplayed()
        ui.onNodeWithTag("icon.apply").assertIsNotEnabled()
        assertEquals(actual, launcher.current())
        tab("bots")
        waitFor(hasTestTag("composer"))
        ui.onNodeWithTag("composer").assertTextContains("Meeting notes")
    }

    @Test fun directSearchBackAndAppearance() {
        sample()
        tab("more")
        ui.onNode(hasSetTextAction()).performTextInput("dark mode")
        tap("Appearance")
        tap("Dark")
        ui.runOnIdle { assertEquals("dark", ViewModelProvider(ui.activity)[HqModel::class.java].prefs.text("theme")) }
        capture("dark")
        ui.onAllNodesWithText("System")[0].performClick()
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("Edit Tabs"))
        ui.onNodeWithContentDescription("Back").performClick()
        waitFor(hasText("dark mode"))
        ui.onNode(hasSetTextAction()).performTextClearance()
        ui.onNodeWithContentDescription("Settings").performClick()
        tap("Appearance")
        waitFor(hasText("Accent"))
    }
    @Test fun sharedTasksSwitchHidesAndRestoresListsAndPins() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        tab("more")
        tap("Tasks")
        waitFor(hasTestTag("tasks.capture"))
        ui.onNodeWithTag("tasks.capture").performTextReplacement("Check the purple studio curtains")
        ui.onNodeWithTag("tasks.capture").performImeAction()
        hideKeyboard()
        waitFor(hasText("Undo"))
        fun revealSavedRow() {
            waitFor(hasTestTag("tasks.list"))
            ui.onNodeWithTag("tasks.list").performScrollToNode(hasText("Check the purple studio curtains"))
            ui.onNodeWithText("Check the purple studio curtains").assertIsDisplayed()
        }
        revealSavedRow()
        waitFor(hasTestTag("tasks.view"))
        ui.onNodeWithTag("tasks.view").performClick()
        ui.onNodeWithContentDescription("Pin Tasks").performClick()
        waitFor(hasTestTag("tab-tasks"))
        findPage("Tasks for all Bots", "gateway task tools")
        fun sharedSwitch() {
            waitFor(hasText("Tasks for all Bots") and hasClickAction())
            ui.onNodeWithText("Tasks for all Bots").performScrollTo().performClick()
        }
        sharedSwitch()
        tap("Cancel")
        ui.onNodeWithTag("tab-tasks").assertExists()
        sharedSwitch()
        capture("tasks-switch")
        tap("Turn off Tasks")
        ui.waitUntil(8000) { ui.onAllNodesWithTag("tab-tasks").fetchSemanticsNodes().isEmpty() }
        ui.runOnIdle {
            assertTrue("tasks" in model.savedPins)
            assertFalse("tasks" in model.pins)
            assertFalse(model.pages.any { it.id == "tasks" })
        }
        sharedSwitch()
        tap("Turn on Tasks")
        tab("tasks")
        revealSavedRow()
        capture("tasks-restored")
    }
    @Test fun widgetsReviewATaskAndOnlyAnApprovedTileInTheSelectedGateway() {
        sample()
        compose("Otto", "Keep the room details")
        hideKeyboard()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        fun preview() {
            waitFor(hasTestTag("widgets.choose"))
            ui.onNodeWithTag("widgets.choose").performScrollTo().performClick()
            tap("Use sample")
            waitFor(hasText("Open in HQ"))
            ui.onNodeWithTag("widgets.preview").performScrollTo()
        }
        findPage("Home screen widgets", "launcher dashboard")
        tap("All tasks")
        preview()
        capture("widget-tasks")
        activate("widgets.row.0")
        waitFor(hasContentDescription("Refresh task"))
        ui.runOnIdle { assertEquals("tasks", model.nav.page) }
        androidx.test.espresso.Espresso.pressBack()
        findPage("Home screen widgets", "launcher dashboard")
        activate("widgets.kind.Tile")
        waitFor(hasText("New leads"))
        ui.onNodeWithText("New leads").performScrollTo().performClick()
        preview()
        capture("widget-tile")
        val previous = ui.runOnIdle {
            val choice = WidgetChoice.from(model.prefs, WidgetKind.Tile)!!
            assertEquals(null, WidgetJump.resolve(choice.link("another"), model.account!!.key, model.prefs))
            choice.link(model.account!!.key)
        }
        ui.onNodeWithText("Open in HQ").performScrollTo().performClick()
        waitFor(hasContentDescription("Refresh tile"))
        ui.runOnIdle { assertEquals("pinned", model.nav.page) }
        androidx.test.espresso.Espresso.pressBack()
        findPage("Home screen widgets", "launcher dashboard")
        activate("widgets.kind.Tile")
        waitFor(hasText("Hide widget content"))
        ui.onNodeWithText("Hide widget content").performScrollTo().performClick()
        ui.runOnIdle { assertNull(WidgetJump.resolve(previous, model.account!!.key, model.prefs)) }
        tab("bots")
        waitFor(hasTestTag("composer") and hasText("Keep the room details"))
    }
    @Test fun pinAndUnpinTasks() {
        sample()
        tab("more")
        tap("Tasks")
        waitFor(hasTestTag("tasks.view"))
        ui.onNodeWithTag("tasks.view").performClick()
        ui.onNodeWithContentDescription("Pin Tasks").performClick()
        tab("tasks")
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("tasks", model.nav.page)
            assertTrue("tasks" in model.pins)
        }
        ui.onNodeWithTag("tab-tasks").performTouchInput { longClick() }
        tap("Unpin from tab bar")
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        ui.runOnIdle { assertEquals(Directory.defaults + "more", ViewModelProvider(ui.activity)[HqModel::class.java].pins) }
    }
    @Test fun sharingRequiresARecipientAndNeverAutoSends() {
        sample()
        ui.runOnIdle {
            ui.activity.startActivity(Intent(ui.activity, MainActivity::class.java).apply {
                action = Intent.ACTION_SEND
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, "Share a fictional detail")
            })
        }
        waitFor(hasTestTag("share.review"))
        ui.onNodeWithTag("share.message").assertTextContains("Share a fictional detail")
        val list = ui.onNodeWithTag("share.list")
        val recipient = hasText("Otto") and hasText("Weekly priorities", substring = true) and
            hasText("Bot Chat", substring = true) and hasAnyAncestor(hasTestTag("share.list")) and hasClickAction()
        list.performScrollToNode(recipient)
        ui.onNodeWithTag("share.insert").assertIsNotEnabled()
        ui.onNode(recipient).performClick()
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertNotNull(model.share)
            assertTrue(model.drafts.values.none { it.text == "Share a fictional detail" })
        }
        ui.onNodeWithTag("share.insert").assertIsEnabled().performClick()
        waitFor(hasTestTag("composer") and hasText("Share a fictional detail"))
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals("weekly", model.selected?.sid)
            assertEquals("Share a fictional detail", model.draft().text)
            assertFalse(model.chat!!.rows.any { it.text == model.draft().text })
        }
        ui.onNodeWithTag("composer").performTextClearance()
    }
}

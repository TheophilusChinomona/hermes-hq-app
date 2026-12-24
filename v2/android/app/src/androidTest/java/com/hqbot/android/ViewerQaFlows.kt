package com.hqbot.android

import android.app.Activity
import android.app.Dialog
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.widget.TextView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import com.hqbot.android.ViewerQaOperation.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** All navigation, consent, local zoom and draft edits go through the app's public Compose semantics. */
internal class ViewerQaFlows(
    private val ui: ComposeTestRule,
    private val activity: Activity,
    private val wire: ViewerQaLoopback,
    private val disconnectFixture: () -> Unit
) {
    private val draft = "Keep the easel notes here."
    private val originalSecure = secure()
    private val menu = hasAnyAncestor(isPopup()) and hasClickAction()

    fun exercise() {
        await(hasTestTag("composer") and isEnabled()).performTextReplacement(draft)
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        ui.waitForIdle()
        chat()
        when (wire.scenario) {
            ViewerQaCase.TABS -> selectedTab()
            ViewerQaCase.PROFILE -> profileAndQuestion()
            ViewerQaCase.CONSENT -> protectedAndCancelled()
            ViewerQaCase.FOCUS -> browserFocus()
            ViewerQaCase.ENTRY -> browserEntry()
            ViewerQaCase.HANDOFF -> computerHandoff()
            ViewerQaCase.CONTEST -> contestedScreen()
            ViewerQaCase.READ_ONLY -> readOnly()
            ViewerQaCase.OFFLINE -> disconnect()
            ViewerQaCase.HISTORY -> history(expired = false)
            ViewerQaCase.EXPIRY -> history(expired = true)
        }
        until("viewer sockets to close", wire::backInChat)
        wire.verify()
        assertEquals(originalSecure, secure())
    }

    private fun secure() = ui.runOnUiThread { activity.window.attributes.flags and FLAG_SECURE != 0 }

    private fun until(description: String, ready: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                ready()
            }
        } catch (error: ComposeTimeoutException) {
            wire.checkRequests()
            throw AssertionError("Timed out waiting for $description", error)
        }
    }

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        until(matcher.description) { present(matcher) }
        return ui.onNode(matcher).assertExists()
    }

    private fun tagged(tag: String) = await(hasTestTag(tag))
    private fun absent(vararg tags: String) = tags.forEach { ui.onNodeWithTag(it).assertDoesNotExist() }
    private fun zoom(value: String) = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, value)

    private fun tap(target: SemanticsMatcher, operation: ViewerQaOperation? = null) {
        val button = target and hasClickAction() and isEnabled()
        val node = await(button)
        if (present(button and hasAnyAncestor(hasScrollAction()))) node.performScrollTo()
        until("a visible " + target.description) { node.isDisplayed() }
        if (operation != null) wire.expect(operation)
        node.performSemanticsAction(SemanticsActions.OnClick)
        if (operation != null) until("the reviewed $operation request", wire::settled)
    }

    private fun tap(tag: String, operation: ViewerQaOperation? = null) = tap(hasTestTag(tag), operation)

    private fun chat(words: String = draft) {
        await(hasTestTag("composer") and hasContentDescription("Message Maple") and hasText(words) and isEnabled())
            .assertIsDisplayed().assertTextEquals(words)
        await(hasTestTag("chat.title") and hasText("Maple"))
        await(hasText("Saved studio note") and hasAnyAncestor(hasTestTag("transcript")))
        absent("viewer.browser", "viewer.computer", "viewer.picture", "stepshots.dialog")
        assertEquals(originalSecure, secure())
    }

    private fun action(label: String) {
        tap(hasContentDescription("Chat Actions"))
        tap(menu and hasText(label))
    }

    private fun picker(browser: Boolean) {
        action(if (browser) "Watch Browser" else "Computer")
        tagged(if (browser) "viewer.browser" else "viewer.computer")
        await(hasText("Starts in view only"))
        if (browser) browserRows() else {
            await(hasText("Bot desktop · 128×80"))
            await(hasTestTag("viewer.watch") and hasText("View screen"))
        }
        assertTrue("Viewer is missing secure window protection", secure())
        absent("viewer.picture", "viewer.take", "viewer.give", "viewer.keyboard")
    }

    private fun browserRows() {
        await(hasTestTag("viewer.browser.0") and hasText("loft.example.test · Browser 1") and
            hasText("Used by this chat · Active"))
        await(hasTestTag("viewer.browser.1") and hasText("loft.example.test · Browser 2") and hasText("Active"))
        absent("viewer.browser.2")
        ui.onNodeWithText("garden.example.test", substring = true).assertDoesNotExist()
        ui.onNodeWithText("unshown-sheet", substring = true).assertDoesNotExist()
    }

    private fun noInput() {
        absent("viewer.give", "viewer.keyboard", "viewer.type", "viewer.input.click", "viewer.input.enter",
            "viewer.input.reload")
    }

    private fun viewOnly(canTake: Boolean = true) {
        await(hasTestTag("viewer.control") and hasText("View only"))
        tagged("viewer.picture").assertIsDisplayed().assert(zoom("100%"))
        noInput()
        if (canTake) tagged("viewer.take").assertIsEnabled() else absent("viewer.take")
    }

    private fun browserFrame(count: Int, size: String, owner: String = "Maple") {
        until("browser frame $count to be acknowledged") { wire.acknowledged(count) }
        await(hasTestTag("viewer.picture") and hasContentDescription(owner + "’s browser")).assertIsDisplayed()
        await(hasText("$size · ", substring = true))
    }

    private fun firstBrowser(canTake: Boolean = true) {
        picker(browser = true)
        tap("viewer.browser.0", FIRST)
        browserFrame(1, "96 × 60")
        viewOnly(canTake)
    }

    private fun screen(number: Int = 1) {
        tap("viewer.watch", OBSERVE)
        until("display $number to be painted") { wire.displayed(number) }
        await(hasTestTag("viewer.picture") and hasContentDescription("Maple’s computer screen")).assertIsDisplayed()
        await(hasText("128 × 80 · ", substring = true))
    }

    private fun close() {
        tap("viewer.close")
        chat()
        until("the viewer to release its connections", wire::backInChat)
    }

    private fun stop() {
        tap("viewer.stop")
        await(hasTestTag("viewer.status") and hasText("Viewing stopped."))
        absent("viewer.picture", "viewer.control", "viewer.take", "viewer.tabs")
        noInput()
        close()
    }

    private fun selectedTab() {
        picker(browser = true)
        tap("viewer.browser.1", SECOND)
        browserFrame(1, "112 × 64")
        viewOnly()
        await(hasTestTag("viewer.tab.0") and hasText("Plan")).assertIsSelected()
        tap(hasTestTag("viewer.tab.1") and hasText("Ink"), TAB)
        until("both obsolete frames to be discarded") { wire.acknowledged(3) }
        tagged("viewer.tab.1").assertIsSelected()
        tagged("viewer.tab.0").assertIsNotSelected()
        absent("viewer.picture")
        tagged("viewer.take").assertIsNotEnabled()
        noInput()
        wire.deliverSelection()
        browserFrame(4, "80 × 48")
        viewOnly()
        tap("viewer.follow", FOLLOW)
        browserFrame(5, "112 × 64")
        tagged("viewer.tab.0").assertIsSelected()
        tagged("viewer.tab.1").assertIsNotSelected()
        absent("viewer.follow")
        viewOnly()
        stop()
    }

    private fun profileAndQuestion() {
        picker(browser = true)
        tagged("viewer.profile.0").assertIsSelected()
        tap(hasTestTag("viewer.profile.1") and hasText("Ivy"))
        await(hasTestTag("viewer.browser.0") and hasText("garden.example.test"))
        absent("viewer.ask", "viewer.browser.1")
        ui.onNodeWithText("Used by this chat", substring = true).assertDoesNotExist()
        tap("viewer.browser.0", IVY)
        browserFrame(1, "104 × 72", "Ivy")
        viewOnly()
        tap("viewer.stop")
        tagged("viewer.retry")
        absent("viewer.ask", "viewer.picture")
        tap("viewer.profile.0")
        browserRows()
        tap("viewer.ask")
        val question = "What are you working on in your browser?"
        await(hasText(question))
        await(hasText("Only the question will be added. No screenshot will be attached."))
        tap("viewer.draft.cancel")
        close()
        picker(browser = true)
        tap("viewer.ask")
        await(hasText(question))
        tap("viewer.draft.insert")
        chat("$draft\n\n$question")
    }

    private fun requestBrowser() {
        tap("viewer.take", TAKE)
        await(hasTestTag("viewer.control") and hasText("Waiting for control…"))
        tagged("viewer.cancel").assertIsEnabled()
        noInput()
    }

    private fun protectedAndCancelled() {
        firstBrowser(canTake = false)
        await(hasText("A protected field or page dialog is open. Handle it on the gateway."))
        wire.unprotect()
        requestBrowser()
        tap("viewer.cancel", CANCEL)
        browserFrame(2, "96 × 60")
        viewOnly()
        // The transport says "mine" after cancellation. No active local request authorizes it.
        wire.expect(GIVE)
        wire.grant(requested = false)
        stoppedAfterLoss()
        close()
    }

    // A secure in-app modal takes window focus. No task switch, system input or screenshot.
    private fun loseFocus(release: ViewerQaOperation) {
        val modal = ui.runOnUiThread {
            Dialog(activity).apply {
                window?.addFlags(FLAG_SECURE)
                setContentView(TextView(activity).apply { text = "Fictional sample review" })
            }
        }
        wire.expect(release)
        try {
            ui.runOnUiThread { modal.show() }
            until("the local modal to gain focus") {
                ui.runOnUiThread { modal.window?.decorView?.hasWindowFocus() == true && !activity.hasWindowFocus() }
            }
            until("release and socket closure before refocus", wire::closed)
        } finally {
            ui.runOnUiThread { modal.dismiss() }
        }
        until("the viewer window to regain focus") { ui.runOnUiThread { activity.hasWindowFocus() } }
        await(hasTestTag("viewer.status") and hasText("Viewing stopped when this window lost focus."))
        tagged("viewer.retry").assertIsEnabled()
        absent("viewer.picture", "viewer.tabs", "viewer.control", "viewer.take", "viewer.hold.Shift")
        noInput()
    }

    private fun browserFocus() {
        firstBrowser()
        requestBrowser()
        wire.grant(requested = true)
        browserFrame(2, "96 × 60")
        await(hasTestTag("viewer.control") and hasText("You have control"))
        tagged("viewer.give").assertIsEnabled()
        tagged("viewer.input.click").assertIsEnabled()
        tagged("viewer.keyboard").assertIsEnabled()
        absent("viewer.tabs")
        loseFocus(GIVE)
        tap("viewer.retry")
        browserRows()
        absent("viewer.picture", "viewer.give")
        tap("viewer.browser.1", SECOND)
        browserFrame(3, "112 × 64")
        viewOnly()
        stop()
    }

    private fun browserEntry() {
        firstBrowser()
        requestBrowser()
        wire.grant(requested = true)
        browserFrame(2, "96 × 60")
        tap("viewer.keyboard")
        tagged("watch.insert").assertIsNotEnabled()
        tagged("watch.text").performTextReplacement("Willow print")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        tap("watch.insert", ViewerQaOperation.INSERT)
        tagged("watch.question")
        await(hasText("Name this proof"))
        absent("viewer.input.click", "watch.insert", "viewer.keyboard")
        tagged("watch.reply").assertTextContains("Untitled").performTextReplacement("Willow proof")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        tap("watch.accept", ViewerQaOperation.ANSWER)
        tagged("viewer.keyboard")
        absent("watch.reply", "watch.question")
        loseFocus(GIVE)
        close()
    }

    private fun takeScreen() {
        tap("viewer.take", ACQUIRE)
        await(hasTestTag("viewer.control") and hasText("You have control"))
        tagged("viewer.give").assertIsEnabled()
        tagged("viewer.keyboard").assertIsEnabled()
        absent("viewer.input.reload")
    }

    private fun computerHandoff() {
        picker(browser = false)
        screen()
        viewOnly()
        tap("viewer.zoom.in")
        tagged("viewer.picture").assert(zoom("150%"))
        tap("viewer.fit")
        viewOnly()
        takeScreen()
        tap("viewer.give", RELEASE)
        viewOnly()
        takeScreen()
        tap("viewer.keyboard")
        // Arming a modifier is local. Never press a remote key, click the image or submit text.
        tap("viewer.hold.Shift")
        tagged("viewer.hold.Shift").assertIsSelected()
        loseFocus(RELEASE)
        tap("viewer.retry")
        tagged("viewer.watch")
        absent("viewer.picture", "viewer.keyboard")
        screen(2)
        viewOnly()
        takeScreen()
        tap("viewer.keyboard")
        tagged("viewer.hold.Shift").assertIsNotSelected()
        tagged("viewer.type.send").assertIsNotEnabled()
        tap("viewer.give", RELEASE)
        viewOnly()
        stop()
    }

    private fun stoppedAfterLoss() {
        await(hasTestTag("viewer.error") and hasText("Control changed. Viewing stopped. Open the viewer again to watch."))
        absent("viewer.picture", "viewer.control", "viewer.take")
        noInput()
        until("the retired viewer to close", wire::closed)
    }

    private fun contestedScreen() {
        picker(browser = false)
        screen()
        viewOnly()
        takeScreen()
        wire.transferToOtherViewer()
        stoppedAfterLoss()
        tap("viewer.retry")
        await(hasText("Another viewer has control."))
        screen(2)
        await(hasTestTag("viewer.control") and hasText("Another viewer has control"))
        absent("viewer.take")
        noInput()
        stop()
    }

    private fun readOnly() {
        action("Gateways")
        tap(hasText("Read-only gateway"))
        await(hasText("Make this gateway read-only?"))
        tap(hasText("Use read-only") and hasAnyAncestor(isDialog()))
        until("the read-only chat to reconnect", wire::chatResumedAgain)
        await(hasText("Connected"))
        tap("tab-bots")
        chat()
        tagged("gateway.readOnlyBanner")
        absent("send")
        firstBrowser(canTake = false)
        await(hasText("This connection allows viewing only."))
        tap("viewer.tab.1", TAB)
        until("stale frames to drain while read-only") { wire.acknowledged(3) }
        absent("viewer.picture", "viewer.take")
        wire.deliverSelection()
        browserFrame(4, "80 × 48")
        viewOnly(canTake = false)
        stop()
        picker(browser = false)
        screen()
        viewOnly(canTake = false)
        await(hasText("This connection allows viewing only."))
        stop()
        tagged("gateway.readOnlyBanner")
        absent("send")
    }

    private fun disconnect() {
        firstBrowser()
        disconnectFixture()
        await(hasText("Viewing unavailable"))
        await(hasText("Reconnect to this Bot and open the viewer again."))
        absent("viewer.browser", "viewer.picture", "viewer.take", "viewer.retry")
        noInput()
        until("disconnected viewer to close", wire::closed)
        tap(hasText("Back"))
        chat()
        tagged("send").assertIsNotEnabled()
        tap(hasContentDescription("Chat Actions"))
        await(menu and hasText("Browser"))
        ui.onNode(menu and hasText("Watch Browser")).assertDoesNotExist()
        ui.onNode(menu and hasText("Computer")).assertDoesNotExist()
        tap(menu and hasText("Find"))
        tagged("search-Find in chat")
        tap(hasText("Done"))
        chat()
    }

    private fun history(expired: Boolean) {
        picker(browser = false)
        tap("stepshots.latest")
        val list = tagged("stepshots.list")
        until("the history dialog to own focus") { ui.runOnUiThread { !activity.hasWindowFocus() } }
        val newest = hasTestTag("stepshots.item.0") and hasText("Opened a page") and hasText("2 of 2", substring = true)
        val older = hasTestTag("stepshots.item.1") and hasText("Looked at the screen") and hasText("1 of 2", substring = true)
        list.performScrollToNode(older)
        await(older)
        list.performScrollToNode(newest)
        tap(newest)
        val image = hasTestTag("stepshots.image")
        val inline = image and hasContentDescription("Tool screenshot. Opened a page")
        await(inline and zoom("100%")).assertIsDisplayed()
        tagged("stepshots.newer").assertIsNotEnabled()
        tap("stepshots.zoomIn")
        await(inline and zoom("150%"))
        tap("stepshots.older", DOWNLOAD)
        if (expired) {
            // HTTP 410 is permanent. A generic retry prompt would be a regression even if Back works.
            until("an expiry decision") {
                present(hasTestTag("stepshots.expired")) || present(hasTestTag("stepshots.failed"))
            }
            assertTrue("HTTP 410 should mark the screenshot expired", present(hasTestTag("stepshots.expired")))
            await(hasText("This screenshot expired"))
            absent("stepshots.image", "stepshots.failed.action")
        } else {
            tagged("stepshots.failed")
            absent("stepshots.image", "stepshots.expired")
            tap("stepshots.failed.action", DOWNLOAD)
            await(image and hasContentDescription("Tool screenshot. Looked at the screen") and zoom("100%"))
                .assertIsDisplayed()
        }
        tagged("stepshots.older").assertIsNotEnabled()
        tap("stepshots.newer")
        await(inline and zoom("100%"))
        tap("stepshots.back")
        tagged("stepshots.list").performScrollToNode(older)
        if (expired) {
            tap(older and hasText("Expired", substring = true))
            tagged("stepshots.expired") // A second visit must not repeat the expired download.
        }
        tap("stepshots.close")
        close()
    }
}

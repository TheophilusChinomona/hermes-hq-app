package com.hqbot.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.view.accessibility.AccessibilityManager
import android.graphics.Rect
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Walk the real Android accessibility tree. A Compose test tag alone cannot be read
 * by a screen reader. These tests exercise Android's public accessibility actions
 * without installing a screen reader, speaking or changing system preferences. */
@RunWith(AndroidJUnit4::class)
class PlatformAccessibilityTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val automation get() = InstrumentationRegistry.getInstrumentation().uiAutomation

    private var originalFlags: Int? = null

    @org.junit.Before fun requestInteractiveWindows() {
        val info = automation.serviceInfo
        originalFlags = info.flags
        info.flags = info.flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS or
            AccessibilityServiceInfo.FLAG_REQUEST_TOUCH_EXPLORATION_MODE
        automation.serviceInfo = info
    }

    @org.junit.After fun retireTestService() {
        val flags = originalFlags ?: return
        automation.serviceInfo = automation.serviceInfo.apply { this.flags = flags }
    }

    private fun sample() {
        ui.waitUntil(12_000) { ui.onAllNodesWithText("Try a sample workspace").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("Try a sample workspace").performScrollTo().performClick()
        ui.waitUntil(12_000) { ui.onAllNodesWithTag("tab-more").fetchSemanticsNodes().isNotEmpty() }
        ui.runOnIdle {
            val model = ViewModelProvider(ui.activity)[HqModel::class.java]
            assertEquals(Engine.DEMO, model.engine)
            assertTrue(model.accounts.isEmpty())
        }
    }

    /** Text is sometimes a child of the Android button. Do not turn an unrelated
     * ancestor into a target when the requested action isn't actually advertised. */
    private fun control(label: String, action: Int = AccessibilityNodeInfo.ACTION_CLICK): AccessibilityNodeInfo {
        val until = SystemClock.uptimeMillis() + 10_000
        var matches = 0
        val seen = mutableSetOf<String>()
        do {
            seen.clear()
            if (android.os.Build.VERSION.SDK_INT >= 33) automation.clearCache()
            val appWindows = automation.windows.sortedByDescending { it.layer }
                .mapNotNull { it.root }.filter { it.packageName?.toString() == BuildConfig.APPLICATION_ID }
            for (root in appWindows) {
                val visible = mutableListOf<AccessibilityNodeInfo>()
                fun visit(node: AccessibilityNodeInfo, parent: AccessibilityNodeInfo?) {
                    // Older UiAutomation clients cannot invalidate their node cache in
                    // one call. Re-read each node before walking its virtual children.
                    if (android.os.Build.VERSION.SDK_INT < 33 && !node.refresh()) return
                    val actionable = node.takeIf { current ->
                        current.isVisibleToUser && current.isEnabled &&
                            (if (action == 0) current.isSelected else current.actionList.any { it.id == action })
                    } ?: parent
                    if (node.isVisibleToUser && actionable != null) {
                        (node.text ?: node.contentDescription)?.toString()?.take(32)?.let { seen.add(it) }
                    }
                    if (node.isVisibleToUser && actionable != null &&
                        (node.text?.toString() == label || node.contentDescription?.toString() == label)) {
                        if (actionable !in visible) visible.add(actionable)
                    }
                    for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it, actionable) }
                }
                visit(root, null)
                matches = visible.size
                visible.singleOrNull()?.let { return it }
            }
            SystemClock.sleep(80)
        } while (SystemClock.uptimeMillis() < until)
        throw AssertionError("Expected one visible control for $label with Android action $action, found $matches among ${seen.take(24)}")
    }

    private fun click(label: String) {
        val button = control(label)
        assertTrue("Click $label", button.performAction(AccessibilityNodeInfo.ACTION_CLICK))
        ui.waitForIdle()
    }

    @Test fun sessionBadgeAnnouncesARequestAndRestoresTheUnreadDotAfterSettlement() {
        sample()
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val session = ui.runOnIdle {
            // Use a separate conversation alongside Wren's unread primary chat.
            model.threads.single { it.sid == "floor" }.also { model.markRead(listOf(it), unread = true) }
        }
        fun summary(expected: String) {
            val tab = hasTestTag("tab-sessions") and SemanticsMatcher.expectValue(
                androidx.compose.ui.semantics.SemanticsProperties.StateDescription, expected)
            ui.waitUntil(8_000) { ui.onAllNodes(tab).fetchSemanticsNodes().size == 1 }
            val node = control("Sessions")
            val info = androidx.core.view.accessibility.AccessibilityNodeInfoCompat.wrap(node)
            ui.waitUntil(8_000) { node.refresh() && info.stateDescription?.toString() == expected }
            // Android can put the tab label on a child of the actionable node.
            // Confirm the label still resolves to the node that speaks the count.
            assertEquals(node, control("Sessions"))
        }
        fun width() = ui.onNodeWithTag("tab-dot-sessions", useUnmergedTree = true)
            .assertIsDisplayed().fetchSemanticsNode().boundsInRoot.width
        summary("1 new")
        val dot = width()
        val initial = ui.runOnIdle {
            val row = model.threads.single { it.key == session.key && it.unread }
            val chat = model.chats[row.key] ?: ChatSnapshot(row, "fictional-runtime")
            val pending = Question("one", "approval", chat.runtime, 1, "Review sample?", "",
                listOf("once", "deny"), "")
            model.chats[row.key] = chat.copy(questions = listOf(pending, pending.copy(id = "two")))
            chat
        }
        summary("1 conversation needs your reply")
        assertTrue(width() > dot)
        ui.runOnIdle { model.chats[initial.thread.key] = initial }
        summary("1 new")
        assertEquals(dot, width(), 1f)
        ui.runOnIdle { assertTrue(model.sending.isEmpty()) }
    }

    @Test fun dockLabelsExposeSelectionFocusAndReachTheTaskCompletionAndUndoControls() {
        sample()
        val more = control("More")
        val area = Rect().also(more::getBoundsInScreen)
        val minimum = (48 * ui.activity.resources.displayMetrics.density).toInt() - 1
        assertTrue("Dock target", area.width() >= minimum && area.height() >= minimum)
        assertFalse(more.isSelected)
        val manager = ui.activity.getSystemService(AccessibilityManager::class.java)
        assertTrue("Touch exploration should be active for the test service", manager.isTouchExplorationEnabled)
        if (!more.isAccessibilityFocused) assertTrue("Focus More", more.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS))
        assertTrue("More should keep focus", control("More").refreshWithFocus())
        click("More")
        val tasks = control("Tasks", AccessibilityNodeInfo.ACTION_LONG_CLICK)
        assertTrue(tasks.isLongClickable)
        assertTrue(control("More", 0).isSelected)
        click("Tasks")
        click("Complete Pick up the frame samples")
        ui.waitUntil(8_000) { ui.onAllNodes(hasText("Undo") and hasClickAction()).fetchSemanticsNodes().size == 1 }
        click("Undo")
        ui.waitUntil(8_000) { ui.onAllNodesWithText("Task reopened.").fetchSemanticsNodes().isNotEmpty() }
        control("Complete Pick up the frame samples")
        click("Back")
        control("Tasks", AccessibilityNodeInfo.ACTION_LONG_CLICK)
    }

    private fun AccessibilityNodeInfo.refreshWithFocus(): Boolean {
        repeat(20) {
            if (refresh() && isAccessibilityFocused) return true
            SystemClock.sleep(50)
        }
        return false
    }

    @Test fun screenReaderHoldOffersVoiceChoicesAndWaitsForAnExplicitRecordingAction() {
        sample()
        click("Otto")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val before = ui.runOnIdle { model.selected?.key to model.draft() }
        val hold = AccessibilityNodeInfo.ACTION_LONG_CLICK
        assertTrue(control("Voice call", hold).performAction(hold))
        // Allow Compose to advance its test clock and attach the popup window.
        ui.waitUntil(8_000) { ui.onAllNodesWithTag("voice.options").fetchSemanticsNodes().size == 1 }
        control("Start voice conversation")
        control("Voice model")
        assertTrue(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK))
        ui.waitUntil(8_000) {
            ui.onAllNodesWithTag("voice.options").fetchSemanticsNodes().isEmpty() &&
                ui.runOnIdle { ui.activity.hasWindowFocus() }
        }
        assertTrue(control("Dictate", hold).performAction(hold))
        ui.waitUntil(8_000) { ui.onAllNodesWithTag("memo.record").fetchSemanticsNodes().size == 1 }
        control("Close voice memo")
        ui.onNodeWithTag("memo.record").assertIsEnabled()
        ui.onNodeWithTag("memo.status").assertTextEquals("Ready to record")
        ui.onNodeWithTag("memo.live").assertDoesNotExist()
        click("Close voice memo")
        control("Dictate")
        ui.runOnIdle {
            assertEquals(before, model.selected?.key to model.draft())
            assertNull(model.activeMemo)
            assertFalse(model.dictating)
            assertEquals("conversation", model.nav.page)
        }
    }

    @Test fun screenReaderActionsCanEditACaptionRetakeAndAttachWithoutSending() {
        sample()
        click("Otto")
        val caption = "Keep the oak finish"
        val field = control("Message Otto", AccessibilityNodeInfo.ACTION_SET_TEXT)
        assertTrue(field.isEditable)
        val arguments = android.os.Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, caption)
        }
        assertTrue(field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments))
        ui.waitUntil(8_000) {
            ui.onAllNodes(hasTestTag("composer") and hasText(caption)).fetchSemanticsNodes().size == 1
        }
        click("Add to message")
        click("Camera")
        fun waitForFinder() {
            ui.waitUntil(12_000) {
                ui.onAllNodes(hasTestTag("inline-camera.shutter") and isEnabled()).fetchSemanticsNodes().size == 1
            }
        }
        waitForFinder()
        val shutter = control("Take photo")
        val bounds = Rect().also(shutter::getBoundsInScreen)
        val minimum = (48 * ui.activity.resources.displayMetrics.density).toInt() - 1
        assertTrue("Camera shutter target", bounds.width() >= minimum && bounds.height() >= minimum)
        click("Take photo")
        click("Retake")
        waitForFinder()
        click("Take photo")
        click("Use photo")
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        ui.waitUntil(12_000) { ui.runOnIdle { model.pendingPicker == null && model.draft().files.size == 1 } }
        control("Send message")
        ui.onNodeWithTag("composer").assertTextContains(caption)
        ui.runOnIdle {
            assertEquals("image/jpeg", model.draft().files.single().mime)
            assertTrue(model.chat!!.rows.none { it.text == caption })
        }
    }

    @Test fun longClickPinOpensOnlyOneTabAndBackRestoresTheUnderlyingMenu() {
        sample()
        click("More")
        assertTrue(control("Settings").actionList.any { it.label?.toString() == "Search More" })
        val long = AccessibilityNodeInfo.ACTION_LONG_CLICK
        assertTrue(control("Tasks", long).performAction(long))
        ui.waitUntil(8_000) { ui.onAllNodesWithText("Pin to tab bar").fetchSemanticsNodes().size == 1 }
        control("Pin to tab bar")
        assertTrue(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK))
        ui.waitUntil(8_000) { ui.onAllNodesWithText("Pin to tab bar").fetchSemanticsNodes().isEmpty() }
        ui.onNodeWithTag("tab-tasks").assertDoesNotExist()
        ui.waitUntil(8_000) { ui.runOnIdle { ui.activity.hasWindowFocus() } }
        assertTrue(control("Tasks", long).performAction(long))
        ui.waitUntil(8_000) { ui.onAllNodesWithText("Pin to tab bar").fetchSemanticsNodes().size == 1 }
        click("Pin to tab bar")
        ui.waitUntil(8_000) { ui.onAllNodesWithTag("tab-tasks").fetchSemanticsNodes().size == 1 }
        click("Bots")
        click("Tasks")
        control("Complete Pick up the frame samples")
        assertTrue(control("Tasks", 0).isSelected)
        ui.runOnIdle { assertEquals(listOf("tasks"), ViewModelProvider(ui.activity)[HqModel::class.java].pins.filter { it == "tasks" }) }
    }
}

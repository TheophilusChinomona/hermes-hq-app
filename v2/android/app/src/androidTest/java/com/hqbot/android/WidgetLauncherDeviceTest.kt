package com.hqbot.android

import android.accessibilityservice.AccessibilityService
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.Rect
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The ordinary demo never publishes to a launcher. Only the test harness may pass
 * the sample preview to the actual widget provider, on its own disposable AVD. */
@RunWith(AndroidJUnit4::class)
class WidgetLauncherDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val harness get() = InstrumentationRegistry.getInstrumentation()
    private val automation get() = harness.uiAutomation
    private val launchers = setOf("com.android.launcher3", "com.google.android.apps.nexuslauncher")

    private fun launcherLabel(label: String, openHomeFromHq: Boolean = false, match: (String) -> Boolean): Rect {
        var target: Rect? = null
        var sentHome = false
        fun visit(node: AccessibilityNodeInfo) {
            if (target != null) return
            if (node.isVisibleToUser && match(node.text?.toString().orEmpty())) {
                val bounds = Rect().also(node::getBoundsInScreen)
                if (!bounds.isEmpty) target = bounds
            }
            for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it) }
        }
        waitForPlatform("Missing launcher control for " + label) {
            val root = automation.rootInActiveWindow
            // The pin dialog also belongs to the launcher. Once the OS binds the
            // widget it may show Home directly or return to the requesting app.
            if (openHomeFromHq && !sentHome && root?.packageName?.toString() == harness.targetContext.packageName) {
                sentHome = automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
            }
            if (root != null && root.packageName?.toString() in launchers) visit(root)
            target != null
        }
        return checkNotNull(target)
    }

    private fun tapLauncher(bounds: Rect) {
        check(automation.rootInActiveWindow?.packageName?.toString() in launchers)
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action,
                bounds.exactCenterX(), bounds.exactCenterY(), 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            try { check(automation.injectInputEvent(event, true)) } finally { event.recycle() }
        }
    }

    @Test fun pinOpenAndWithdrawTheReviewedHomeScreenContent() {
        val options = InstrumentationRegistry.getArguments()
        assumeTrue(options.containsKey("widgetAvd"))
        requireTestDisplay(checkNotNull(options.getString("widgetAvd")))
        val kind = WidgetKind.valueOf(checkNotNull(options.getString("widgetKind")))
        val context = harness.targetContext.applicationContext
        val widgets = AppWidgetManager.getInstance(context)
        val component = ComponentName(context,
            if (kind == WidgetKind.Tasks) HqTasksWidget::class.java else HqTileWidget::class.java)
        assertTrue(widgets.isRequestPinAppWidgetSupported)
        assertTrue(widgets.getAppWidgetIds(component).isEmpty())
        ui.waitUntil(12_000) { ui.onAllNodesWithText("Try a sample workspace").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("Try a sample workspace").performScrollTo().performClick()
        ui.waitUntil(12_000) { ui.onAllNodesWithText("Otto").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("Otto").performClick()
        ui.waitUntil(12_000) { ui.onAllNodes(hasTestTag("composer") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] }
        val (api, library) = ui.runOnIdle {
            check(model.engine == Engine.DEMO && model.accounts.isEmpty())
            checkNotNull(model.api).also { check(it.demo) } to model.prefs.child("library")
        }
        val (choice, frame) = runBlocking(Dispatchers.IO) {
            val source = if (kind == WidgetKind.Tasks) "all"
                else homeTiles(api, library).single { it.name == "New leads" }.source
            val chosen = WidgetChoice(kind, source)
            chosen to widgetFrame(api, library, chosen)
        }
        val previous = ui.runOnIdle {
            model.set(kind.pref, choice.json())
            checkNotNull(model.selected).key
        }
        ui.waitForIdle()
        try {
            ui.runOnIdle {
                LauncherWidgets.display(context, frame, frame.art())
                assertTrue(pinSummary(ui.activity, kind))
            }
            val approval = { value: String -> value.lowercase() in setOf("add automatically", "add to home screen", "add") }
            launcherLabel("pin approval", match = approval)
            automation.waitForIdle(250, 3_000)
            tapLauncher(launcherLabel("pin approval", match = approval))
            waitForPlatform("The launcher did not bind the widget") { widgets.getAppWidgetIds(component).size == 1 }
            val caption = if (kind == WidgetKind.Tasks) frame.lines.first().label else frame.title
            launcherLabel("reviewed " + kind, openHomeFromHq = true) { it.contains(caption) }
            automation.waitForIdle(300, 4_000)
            tapLauncher(launcherLabel("open " + kind) { it.contains(caption) })
            waitForPlatform("Launcher did not reopen HQ") {
                automation.rootInActiveWindow?.packageName?.toString() == context.packageName
            }
            val detail = if (kind == WidgetKind.Tasks) "Refresh task" else "Refresh tile"
            ui.waitUntil(15_000) { ui.onAllNodesWithContentDescription(detail).fetchSemanticsNodes().isNotEmpty() }
            ui.runOnIdle {
                assertEquals(kind.route, model.nav.page)
                assertEquals(previous, model.selected?.key)
                model.set(kind.pref, null)
                assertNull(WidgetJump.resolve(frame.link, checkNotNull(model.account).key, model.prefs))
            }
            ui.waitForIdle()
            check(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME))
            launcherLabel("cleared " + kind) { it == kind.nameOnHome }
            launcherLabel("withdrawn " + kind) { it == context.getString(R.string.widget_setup) }
            val root = checkNotNull(automation.rootInActiveWindow)
            assertTrue(root.findAccessibilityNodeInfosByText(caption).none { it.isVisibleToUser })
        } finally {
            harness.runOnMainSync { LauncherWidgets.clear(context, kind) }
        }
    }
}

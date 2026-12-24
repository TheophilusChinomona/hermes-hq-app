package com.hqbot.android

import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hqbot.android.work.BoardRepository
import com.hqbot.android.work.JobRepository
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.WorkClient
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Only compiled in a temporary test app. Uses the shipped HTTP, socket, persistence and UI paths. */
@RunWith(AndroidJUnit4::class)
class NativeFixtureDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val model by lazy { ui.runOnIdle { ViewModelProvider(ui.activity)[HqModel::class.java] } }

    private fun expect(stage: String, predicate: () -> Boolean) {
        try {
            ui.waitUntil(15_000) { predicate() }
        } catch (_: ComposeTimeoutException) {
            val where = ui.runOnIdle { listOf(model.nav.page, model.link.name, "bots=" + model.bots.size,
                "threads=" + model.threads.size, "signInError=" + model.loginError.isNotEmpty()) }
            throw AssertionError("Native fixture timed out at $stage $where")
        }
    }

    private fun visible(stage: String, matcher: SemanticsMatcher) {
        expect(stage) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun verifyPrimaryVoice() {
        // Hermes keeps a Bot's main chat out of recent sessions. It still supports calls.
        ui.runOnIdle {
            val bot = checkNotNull(model.bot)
            val chat = checkNotNull(model.chat)
            check(bot.key == "ivy" && chat.thread.sid == bot.primaryChat)
            check(chat.thread.hidden && !chat.thread.explicitlyRestricted)
            check(!chat.voiceBlocked(bot))
        }
        val waveform = hasTestTag("composer.talk") and hasContentDescription("Voice call")
        visible("call Ivy from her main chat", waveform)
        ui.onNode(waveform).assertIsDisplayed().assertIsEnabled()
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            // Compare the conversation after the same first-use tip as on iPhone.
            ui.mainClock.advanceTimeBy(2100)
            val close = hasTestTag("memo.tip.close")
            if (ui.onAllNodes(close).fetchSemanticsNodes().isNotEmpty()) {
                ui.onNode(close).performSemanticsAction(SemanticsActions.OnClick)
                expect("dismissed voice tip") { ui.onAllNodes(close).fetchSemanticsNodes().isEmpty() }
            }
        }
    }

    private fun click(stage: String, matcher: SemanticsMatcher) {
        visible(stage, matcher)
        ui.onNode(matcher).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun fill(label: String, value: String) {
        val field = hasText(label) and hasSetTextAction()
        visible(label, field)
        ui.onNode(field).performTextReplacement(value)
    }

    // All screenshots come from the temporary fixture APK. Pre-login captures are restricted to empty fields.
    private fun closePanel(tag: String) {
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        expect("close " + tag) { ui.onAllNodesWithTag(tag).fetchSemanticsNodes().isEmpty() }
    }

    private fun inDark(body: () -> Unit) {
        if (InstrumentationRegistry.getArguments().getString("compare") != "true") return
        val appearance = ui.runOnIdle { model.prefs.optString("theme", "system") }
        ui.runOnIdle { model.set("theme", "dark") }
        try { body() } finally { ui.runOnIdle { model.set("theme", appearance) } }
    }

    private fun bothAppearances(name: String) {
        capture(name)
        inDark { capture("dark-$name") }
    }

    private fun capture(name: String, dialog: Boolean = false) {
        if (InstrumentationRegistry.getArguments().getString("compare") != "true") return
        ui.waitForIdle()
        val activity = ui.activity
        val directory = activity.cacheDir
        val setup = name in listOf("welcome", "login")
        ui.runOnIdle {
            check(activity.packageName == "com.hqbot.android.nativefixture")
            check(model.inForeground && !model.credentialsForm)
            if (setup) check(model.account == null && model.accounts.isEmpty() && !model.loginBusy)
            else check(model.online)
        }
        if (setup) ui.onAllNodes(hasSetTextAction()).assertAll(hasText(""))
        val drawn = java.util.concurrent.CountDownLatch(1)
        ui.runOnUiThread {
            val decor = activity.window.decorView
            decor.viewTreeObserver.registerFrameCommitCallback { drawn.countDown() }
            decor.postInvalidateOnAnimation()
        }
        check(drawn.await(8, java.util.concurrent.TimeUnit.SECONDS))
        val root = when {
            dialog -> ui.onNode(isDialog())
            name == "chat-actions" -> ui.onNode(isPopup())
            else -> ui.onRoot()
        }
        val screen = root.captureToImage().asAndroidBitmap()
        try {
            java.io.File(directory, "reference-$name.png").outputStream().use {
                check(screen.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it))
            }
        } finally { screen.recycle() }
    }

    private fun studioConversation() {
        // The shared iOS UI run enables the optional fields in ios-native-qa.sh.
        // Keep the default run separate so it still covers an untouched installation.
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            ui.runOnIdle {
                check(!model.pageActions.enabled)
                model.savePageActions(model.pageActions.copy(enabled = true))
            }
        }
        tab("bots")
        val bot = hasText("Ivy") and hasClickAction()
        visible("roster", hasTestTag("bots.list"))
        ui.onNodeWithTag("bots.list").performScrollToNode(bot)
        visible("Ivy main chat preview", bot and hasText("Bring the finish samples", substring = true))
        visible("Research last assistant reply", hasText("Research") and
            hasText("I found three new papers on architecture.", substring = true))
        capture("bots")
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            inDark {
                capture("dark-bots")
                val row = ui.onNodeWithTag("bot-row-ivy")
                row.performTouchInput { swipeLeft(startX = width * .9f, endX = width * .51f, durationMillis = 265) }
                visible("partial swipe", hasTestTag("swipe.ivy.Mute"))
                capture("swipe-short")
                closePanel("swipe.ivy.Mute")
                row.performTouchInput { swipeLeft(startX = width * .91f, endX = width * .08f, durationMillis = 265) }
                visible("full swipe", hasTestTag("drawer.scope") and hasText("Ivy"))
                val shared = hasText("Studio renovation") and hasText("3 chats · 2 bots")
                visible("shared project in Ivy’s drawer", shared)
                capture("swipe-full", dialog = true)
                click("Shared studio", shared)
                visible("Ivy's plan", hasText("Floor plan"))
                visible("Research's examples", hasText("Reference photos"))
                closePanel("drawer.scope")
            }
        }
        click("Ivy", bot)
        val expected = listOf(
            "Can we fit a studio visit in on Friday?",
            "Yes. Your flight gets in at 9 AM. The studio is a 20-minute train ride from the airport.",
            "How about an 11 AM visit?",
            "That leaves time for coffee and a walk along the river before the meeting.",
            "Perfect. What should I bring?",
            "Bring the finish samples and a copy of the new floor plan.",
        )
        expect("Ivy's studio transcript") {
            ui.runOnIdle {
                val messages = model.chat?.rows.orEmpty().filter { it.role == "user" || it.role == "assistant" }
                model.selected?.profile == "ivy" && messages.map { it.text }.take(6) == expected
            }
        }
        visible("Ivy composer", hasTestTag("composer") and isEnabled())
        visible("last question", hasText(expected[4]))
        visible("conversation model label", hasText("Fixture Model", substring = true))
        verifyPrimaryVoice()
        bothAppearances("chat")
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            click("Chat actions", hasContentDescription("Chat Actions"))
            visible("Chat shortcuts", hasTestTag("chat.actions"))
            capture("chat-actions")
            click("Inspector", hasText("Inspector") and hasAnyAncestor(isPopup()))
            click("Library", hasText("Library"))
            visible("Empty Library", hasText("Bookmarks"))
            capture("library")
            androidx.test.espresso.Espresso.pressBack()
            visible("Still in Ivy’s chat", hasText(expected[4]))
        }
        inspectIvy(wide = false)
        tab("more")
        visible("More directory", hasTestTag("more.directory"))
        bothAppearances("more")
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            click("Settings", hasContentDescription("Settings"))
            visible("Settings directory", hasTestTag("settings.directory"))
            bothAppearances("settings")
            closePanel("settings.directory")
            visible("Back to More", hasTestTag("more.directory"))
        }
    }

    private fun inspectIvy(wide: Boolean) {
        click("Bot Info", hasContentDescription("Bot Info"))
        visible("Bot info tabs", hasTestTag("bot.tab.BRAIN"))
        visible("Ivy default model", hasText("Sonnet 5"))
        bothAppearances("bot-info")
        click("Brain", hasTestTag("bot.tab.BRAIN"))
        visible("Bot model", hasText("Default model", substring = true))
        visible("human-readable model", hasText("Sonnet 5"))
        visible("provider", hasText("Anthropic"))
        visible("reasoning", hasText("Medium"))
        visible("automatic window", hasText("Automatic"))
        bothAppearances("brain")
        if (InstrumentationRegistry.getArguments().getString("compare") == "true") {
            brainDetails(wide)
            click("Chats", hasTestTag("bot.tab.CHATS"))
            visible("Ivy’s chats", hasText("All Chats with Ivy"))
            bothAppearances("bot-chats")
        }
        click("Settings", hasTestTag("bot.tab.SETTINGS"))
        visible("message colors", hasTestTag("bot.colors"))
        bothAppearances("bot-settings")
        androidx.test.espresso.Espresso.pressBack()
        visible("restored Ivy composer", hasTestTag("composer") and isEnabled())
    }

    private fun brainDetails(wide: Boolean) {
        val original = ui.runOnIdle { model.selected?.key to model.bot }
        click("Default model", hasText("Default model") and hasClickAction())
        val search = "search-Search models and providers"
        val option = hasText("Haiku", substring = true) and hasClickAction()
        visible("Provider model list", option)
        visible("Bot detail title", hasTestTag("bot.detail.header"))
        if (!wide) ui.onAllNodesWithTag("tab-more").assertCountEquals(0)
        bothAppearances("default-model")
        ui.onNodeWithTag(search).performClick().performTextInput("haiku")
        ui.onNodeWithTag(search).assertIsFocused()
        visible("Filtered Haiku model", option)
        ui.onAllNodes(hasText("Sonnet 5") and hasClickAction()).assertCountEquals(0)
        bothAppearances("model-search")
        settleKeyboard()
        closePanel(search)
        visible("Back to Brain", hasTestTag("bot.tab.BRAIN") and isSelected())
        click("Reasoning effort", hasText("Reasoning effort") and hasClickAction())
        visible("Medium reasoning effort", hasText("Medium") and isSelected())
        bothAppearances("default-effort")
        click("Stage Low", hasText("Low") and hasClickAction())
        visible("Low is pending", hasText("Low") and isSelected())
        click("Restore original level", hasText("Medium") and hasClickAction())
        visible("Restored Medium", hasText("Medium") and isSelected())
        ui.onAllNodesWithText("Review and save (1)").assertCountEquals(0)
        closePanel("bot.effort")
        visible("Restored Brain", hasTestTag("bot.tab.BRAIN") and isSelected())
        ui.runOnIdle { check(original == (model.selected?.key to model.bot)) }
    }

    private fun signIn() {
        val data = InstrumentationRegistry.getInstrumentation().context.assets.open("fixture.json")
            .bufferedReader().use { JSONObject(it.readText()) }
        require(data.getString("url").matches(Regex("https://10[.]0[.]2[.]2:[0-9]{1,5}")))
        val initial = model
        ui.runOnIdle { check(initial.account == null && initial.accounts.isEmpty()) }
        if (!ui.runOnIdle { initial.credentialsForm }) {
            visible("welcome", hasText("I have an address"))
            capture("welcome")
            click("welcome", hasText("I have an address"))
            visible("address", hasSetTextAction() and hasText("Gateway address"))
            capture("login")
        }
        fill("Gateway address", data.getString("url"))
        click("continue", hasText("Continue") and isEnabled())
        fill("Username", data.getString("username"))
        fill("Password", data.getString("password"))
        click("sign in", hasText("Sign in") and isEnabled())
        expect("authenticated") { ui.runOnIdle { initial.online && initial.engine == Engine.HERMES &&
            initial.api?.demo == false && initial.bots.size >= 3 } }
    }

    private fun settleKeyboard() {
        ui.waitForIdle()
        val activity = ui.activity
        val ime = androidx.core.view.WindowInsetsCompat.Type.ime()
        ui.runOnUiThread {
            val view = activity.window.decorView
            androidx.core.view.WindowCompat.getInsetsController(activity.window, view).hide(ime)
        }
        expect("keyboard dismissal") { ui.runOnUiThread {
            androidx.core.view.ViewCompat.getRootWindowInsets(activity.window.decorView)?.isVisible(ime) == false
        } }
    }

    private fun tab(name: String) {
        settleKeyboard()
        click(name, hasTestTag("tab-$name"))
        if (name == "more" && ui.runOnIdle { model.nav.page != name }) click(name, hasTestTag("tab-more"))
    }

    private fun page(label: String, tag: String) {
        tab("more")
        val search = hasTestTag("search-Search pages and settings")
        if (ui.onAllNodes(search).fetchSemanticsNodes().isEmpty())
            click("open search", hasContentDescription("Search pages and settings"))
        visible("search", search)
        ui.onNode(search).performTextReplacement(label)
        click(label, hasText(label) and hasClickAction() and !hasSetTextAction())
        visible(label + " loaded", hasTestTag(tag))
    }

    private fun inspectProject() {
        if (InstrumentationRegistry.getArguments().getString("compare") != "true") return
        click("Projects", hasText("Projects") and hasClickAction())
        val project = hasText("Studio renovation") and hasClickAction()
        visible("Studio renovation folder", project)
        bothAppearances("projects")
        click("Studio renovation", project)
        val samples = hasText("Finish samples") and hasClickAction()
        visible("Finish samples", samples)
        val photos = hasText("Reference photos") and hasClickAction()
        // At 320 dp with large text the second conversation is outside the
        // LazyColumn's composition window. Scroll the project list to load it.
        if (ui.onAllNodes(photos).fetchSemanticsNodes().isEmpty()) {
            ui.onNode(hasScrollToIndexAction() and hasAnyDescendant(samples)).performScrollToNode(photos)
        }
        ui.onNode(photos).performScrollTo().assertIsDisplayed()
        val owner = hasText(" · Research")
        visible("Long preview retains its Bot", photos and owner)
        bothAppearances("project-page")
        val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        ui.onNode(owner, useUnmergedTree = true).assertIsDisplayed()
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val line = layouts.singleOrNull() ?: throw AssertionError(
            "Native fixture project owner layout count: ${layouts.size}")
        // The semantics layout can report the wider paragraph constraint for
        // wrap-content text. Check the actual visible characters and their bounds.
        val text = line.layoutInput.text.text
        if (line.lineCount != 1 || line.didOverflowHeight || line.isLineEllipsized(0) ||
            line.getLineEnd(0, visibleEnd = true) != text.length || line.getLineLeft(0) < -1f ||
            line.getLineRight(0) > line.size.width + 1f) {
            throw AssertionError("Native fixture project owner is clipped. " +
                "Size=${line.size}, lines=${line.lineCount}, right=${line.getLineRight(0)}")
        }
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        visible("Return to project folders", hasContentDescription("New project"))
        click("Chats", hasText("Chats") and hasClickAction())
        visible("Back to conversations", hasTestTag("sessions.directory"))
    }

    private fun session(name: String, sid: String, answer: String, restored: String? = null) {
        tab("sessions")
        if (restored != null) {
            visible("restored composer", hasTestTag("composer") and hasText(restored))
            ui.runOnIdle { check(model.selected?.sid == "weekly" && model.draft().text == restored) }
            tab("sessions")
        }
        val directory = hasTestTag("sessions.directory")
        visible("directory", directory)
        expect("saved session $sid") { ui.runOnIdle { model.threads.any { it.sid == sid } } }
        if (sid == "weekly" && ui.runOnIdle { model.drafts[threadKey("default", sid)]?.canSend != true }) {
            capture("sessions")
            inDark {
                capture("dark-sessions")
            }
            inspectProject()
        }
        ui.onNode(directory).performScrollToNode(hasText(name))
        click("open $sid", hasText(name) and hasClickAction())
        expect("transcript $sid") {
            ui.runOnIdle { model.selected?.sid == sid && model.chat?.rows?.any { it.text == answer } == true }
        }
        visible("composer", hasTestTag("composer") and isEnabled())
    }

    private fun workReads() {
        val api = ui.runOnIdle { checkNotNull(model.api) }
        val client = WorkClient(api)
        val errors = mutableListOf<String>()
        fun audit(route: String, predicate: suspend () -> Boolean) {
            try {
                if (!runBlocking { predicate() }) errors.add("$route content")
            } catch (e: Exception) {
                errors.add("$route " + e.javaClass.simpleName)
            }
        }
        audit("Tasks") { PlanRepository(client).fetch().tasks.any { it.optString("title") == "Call the dentist" } }
        audit("Kanban") { BoardRepository(client).fetch().cards.any { it.optString("title") == "Run the 2.4 test suite" } }
        audit("Jobs") { JobRepository(client).list("all").jobs.any { it.optString("id") == "j-triage" } }
        if (errors.isNotEmpty()) throw AssertionError("Native fixture work reads $errors")
    }

    @Test fun sharedOpenClawLoginSessionsAndWork() {
        val data = InstrumentationRegistry.getInstrumentation().context.assets.open("openclaw.json")
            .bufferedReader().use { JSONObject(it.readText()) }
        require(data.getString("url").matches(Regex("wss://10[.]0[.]2[.]2:[0-9]{1,5}")))
        val initial = model
        ui.runOnIdle { check(initial.account == null && initial.accounts.isEmpty()) }
        if (!ui.runOnIdle { initial.credentialsForm }) click("OpenClaw", hasText("Connect to OpenClaw"))
        else click("OpenClaw tab", hasText("OpenClaw") and hasClickAction())
        fill("Gateway address", data.getString("url"))
        fill("Gateway token", data.getString("token"))
        click("connect", hasText("Connect") and isEnabled())
        expect("OpenClaw authenticated") { ui.runOnIdle {
            initial.online && initial.engine == Engine.OPENCLAW && initial.api?.demo == false &&
                initial.bots.any { it.key == "otto" } && initial.bots.size >= 5
        } }
        if (!ui.runOnIdle { initial.nav.page == "bots" }) tab("bots")
        click("Otto", hasText("Otto") and hasClickAction())
        expect("OpenClaw history and saved sessions") { ui.runOnIdle {
            initial.selected?.sid == "agent:otto:main" &&
                initial.threads.any { it.sid == "agent:otto:hq-demo1" } &&
                initial.chat?.rows?.any { it.text == "Ready to help." } == true
        } }
        visible("user prompt", hasText("Check repo status"))
        visible("composer", hasTestTag("composer") and isEnabled())
        val note = "Leave the OpenClaw draft here"
        ui.onNodeWithTag("composer").performTextReplacement(note)
        page("Jobs", "cron.directory")
        visible("Morning brief", hasText("Morning brief", substring = true))
        page("Devices & Nodes", "devices.list")
        visible("loaded paired devices", hasTestTag("devices.search"))
        ui.onNodeWithTag("devices.search").performTextReplacement("Old iPhone")
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        val oldPhone = hasText("Old iPhone", substring = true) and !hasSetTextAction()
        ui.onNodeWithTag("devices.list").performScrollToNode(oldPhone)
        visible("paired device", oldPhone)
        page("Memory & Wiki", "openclaw:memory")
        tab("bots")
        visible("OpenClaw restored composer", hasTestTag("composer") and hasText(note))
        ui.runOnIdle {
            check(initial.selected?.sid == "agent:otto:main" && initial.draft().text == note)
        }
    }

    private fun verifySharedTasks(apple: Boolean) {
        val api = ui.runOnIdle { checkNotNull(model.api) }
        val tasks = runBlocking { PlanRepository(WorkClient(api)).fetch().tasks }
        val titles = listOf("Measure the maple shelves", "Sort the fabric swatches")
        val received = tasks.filter { it.optString("title") in titles }
        val expected = titles.take(if (apple) 2 else 1)
        check(received.map { it.getString("title") }.sorted() == expected)
        check(received.all { it.optString("id").isNotBlank() && it.optString("status") == "open" })
        check(received.map { it.getString("id") }.distinct().size == expected.size)
    }

    // These two methods run in separate app processes on one disposable installation.
    // Between them a separately built iOS client signs in to the very same fixture.
    @Test fun beginHandoff() {
        signIn()
        tab("bots")
        session("Weekly priorities", "weekly", "The sample review is first on Friday.")
        ui.onNodeWithTag("composer").performTextReplacement("Android picked the oak samples")
        click("send from Android", hasTestTag("send") and isEnabled())
        expect("response to Android") {
            ui.runOnIdle { model.chat?.rows?.any { it.role == "assistant" && it.text.startsWith("Hi! I'm ") } == true }
        }
        settleKeyboard()
        capture("handoff-chat")
        ui.onNodeWithTag("composer").performTextReplacement("Android draft stays here")
        tab("bots")
        expect("retain local draft") {
            ui.runOnIdle { model.drafts[threadKey("default", "weekly")]?.text == "Android draft stays here" }
        }
        // Match the Apple runner's hq.showInputOutsideChats setting for quick entry.
        ui.runOnIdle { model.savePageActions(model.pageActions.copy(enabled = true)) }
        page("Tasks", "tasks.list")
        val entry = hasTestTag("tasks.capture")
        visible("new shared task", entry and isEnabled())
        ui.onNode(entry).performTextReplacement("Measure the maple shelves")
        click("save shared task", hasTestTag("tasks.capture.action") and isEnabled())
        visible("task saved", entry and hasText(""))
        verifySharedTasks(apple = false)
    }

    @Test fun finishHandoff() {
        val restored = model
        expect("restore authenticated Android account") {
            ui.runOnIdle { restored.online && restored.engine == Engine.HERMES && restored.api?.demo == false }
        }
        tab("bots")
        session("Weekly priorities", "weekly", "iPhone scheduled the sample review")
        visible("preserve unsent Android draft", hasTestTag("composer") and hasText("Android draft stays here"))
        expect("one copy of each message in order") {
            ui.runOnIdle {
                val messages = restored.chat?.rows.orEmpty().filter { it.role == "user" }.map { it.text }
                restored.selected?.profile == "default" && messages == listOf("What matters most this week?",
                    "Android picked the oak samples", "iPhone scheduled the sample review")
            }
        }
        page("Tasks", "tasks.list")
        click("find Apple task", hasContentDescription("Search tasks"))
        visible("search shared tasks", hasTestTag("work.search"))
        ui.onNodeWithTag("work.search").performTextReplacement("fabric swatches")
        settleKeyboard()
        visible("task added on Apple", hasText("Sort the fabric swatches"))
        verifySharedTasks(apple = true)
        ui.runOnIdle { check(restored.drafts[threadKey("default", "weekly")]?.text == "Android draft stays here") }
        capture("handoff-task")
    }

    @Test fun sharedGatewayAdaptiveLayout() {
        val display = InstrumentationRegistry.getArguments().getString("display")
        val wide = display == "tablet"
        val config = ui.activity.resources.configuration
        if (wide) check(config.screenWidthDp >= 1000 && config.screenHeightDp >= 640)
        else if (display == "portrait") check(config.screenWidthDp in 710..767 && config.screenHeightDp > 950)
        else check(config.screenWidthDp <= 320 && config.fontScale >= 1.29f)
        signIn()
        ui.runOnIdle {
            model.savePageActions(model.pageActions.copy(enabled = true))
            if (display == "compact") {
                model.set("contrast", true)
                model.set("reduceMotion", true)
                model.set(REDUCE_TRANSPARENCY, true)
            }
        }
        tab("bots")
        val roster = hasTestTag("bots.list")
        val ivy = hasTestTag("bot-row-ivy")
        visible("Bot directory", roster)
        val dock = ui.onNodeWithTag("tab-more").assertIsDisplayed().getUnclippedBoundsInRoot()
        if (wide) check(dock.right <= 80.dp)
        else check(dock.top > config.screenHeightDp.dp / 2)
        ui.onNode(roster).performScrollToNode(ivy)
        visible("Ivy in roster", ivy)
        bothAppearances("bots")
        click("Ivy's main chat", hasText("Ivy") and hasClickAction() and hasAnyAncestor(roster))
        visible("chat input", hasTestTag("composer") and isEnabled())
        expect("Ivy reply") { ui.runOnIdle { model.selected?.profile == "ivy" &&
            model.chat?.rows?.lastOrNull()?.text == "Bring the finish samples and a copy of the new floor plan." } }
        val original = ui.runOnIdle { checkNotNull(model.selected).key }
        val split = hasTestTag("split.directory")
        fun checkPane() {
            if (wide) {
                visible("side panel", split)
                val left = ui.onNode(split).getUnclippedBoundsInRoot()
                val right = ui.onNodeWithTag("composer").assertIsDisplayed().getUnclippedBoundsInRoot()
                check(left.right <= right.left)
            } else ui.onNode(split).assertDoesNotExist()
        }
        checkPane()
        verifyPrimaryVoice()
        if (display == "portrait" || wide) {
            ui.onNodeWithContentDescription("Inspector").assertIsDisplayed()
        }
        bothAppearances("chat")
        val draft = "Keep Ivy's floor plan"
        ui.onNodeWithTag("composer").performTextReplacement(draft)
        settleKeyboard()
        inspectIvy(wide)
        checkPane()
        ui.onNodeWithTag("composer").assertTextContains(draft)
        tab("more")
        val more = hasTestTag("more.directory")
        visible("More", more)
        bothAppearances("more")
        if (display == "portrait" || wide) {
            val task = ui.onNodeWithTag("more-row-tasks").getUnclippedBoundsInRoot()
            val list = ui.onNode(more).getUnclippedBoundsInRoot()
            check(task.left > list.left && task.right < list.right)
            ui.onNode(more).performScrollToNode(hasText("Files & tools"))
            visible("tablet files section", hasText("Files & tools"))
        }
        click("Settings", hasContentDescription("Settings"))
        visible("Settings entries", hasTestTag("settings.row.appearance"))
        val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        ui.onNodeWithTag("settings.gateway.name", useUnmergedTree = true).assertIsDisplayed()
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        with(layouts.single()) {
            if (lineCount != 1 || hasVisualOverflow) throw AssertionError(
                "Native fixture gateway layout: lines=$lineCount, size=$size, " +
                    "paragraph=${multiParagraph.width}×${multiParagraph.height}, " +
                    "overflow=$didOverflowWidth/$didOverflowHeight, " +
                    "visible=${getLineEnd(0, visibleEnd = true)}/${layoutInput.text.length}, " +
                    "ellipsis=${isLineEllipsized(0)}"
            )
        }
        bothAppearances("settings")
        closePanel("settings.directory")
        visible("Return to More", more)
        val tasks = hasText("Tasks") and hasClickAction() and hasAnyAncestor(more)
        ui.onNode(more).performScrollToNode(tasks)
        click("Tasks", tasks)
        visible("Task list", hasTestTag("tasks.list"))
        visible("Real task title", hasText("Pick up dry cleaning"))
        bothAppearances("tasks")
        tab("sessions")
        val list = hasTestTag("sessions.directory")
        visible("Sessions", list)
        inspectProject()
        if (!wide) bothAppearances("sessions")
        val weekly = hasText("Weekly priorities") and hasClickAction()
        ui.onNode(list).performScrollToNode(weekly)
        click("weekly", weekly and hasAnyAncestor(list))
        expect("saved thread") { ui.runOnIdle { model.selected?.sid == "weekly" &&
            model.chat?.rows?.any { it.text == "The sample review is first on Friday." } == true } }
        visible("weekly input", hasTestTag("composer") and isEnabled())
        checkPane()
        bothAppearances("session-chat")
        if (wide) {
            ui.onNode(weekly and hasAnyAncestor(list)).assertIsSelected()
            ui.onNodeWithContentDescription("Back").performClick()
            visible("idle conversation pane", hasTestTag("split.empty"))
            ui.onNodeWithTag("composer").assertDoesNotExist()
            bothAppearances("sessions")
        }
        tab("bots")
        visible("restored unsent Ivy draft", hasTestTag("composer") and hasText(draft))
        ui.runOnIdle { check(model.online && model.selected?.key == original && model.draft().text == draft) }
    }

    @Test fun sharedGatewayLoginSessionsAndWork() {
        signIn()
        studioConversation()
        session("Weekly priorities", "weekly", "The sample review is first on Friday.")
        bothAppearances("session-chat")
        val note = "Leave the studio draft here"
        ui.onNodeWithTag("composer").performTextReplacement(note)
        workReads()
        page("Tasks", "tasks.list")
        bothAppearances("tasks")
        click("find task", hasContentDescription("Search tasks"))
        visible("search tasks", hasTestTag("work.search"))
        ui.onNodeWithTag("work.search").performTextReplacement("dentist")
        settleKeyboard()
        visible("fixture task", hasText("Call the dentist"))
        page("Kanban", "kanban.board")
        bothAppearances("kanban")
        tab("jobs")
        visible("schedule list", hasTestTag("jobs.list"))
        bothAppearances("jobs")
        click("find schedule", hasTestTag("jobs.search"))
        visible("search jobs", hasTestTag("work.search"))
        ui.onNodeWithTag("work.search").performTextReplacement("Morning inbox triage")
        settleKeyboard()
        visible("fixture schedule", hasText("Morning inbox triage"))
        session("Finish samples", "finish", "Brushed or polished brass?", restored = note)
        ui.runOnIdle { check(model.draft().text.isEmpty() && model.selected?.profile == "ivy") }
        session("Weekly priorities", "weekly", "The sample review is first on Friday.")
        ui.onNodeWithTag("composer").assertTextContains(note)
        ui.runOnIdle { check(model.selected?.profile == "default" && model.online) }
        inDark {
            tab("sessions")
            visible("session list", hasTestTag("sessions.directory"))
            click("new conversation", hasContentDescription("New Chat"))
            visible("starter", hasTestTag("chat.intro.starter.0") and hasText("Plan my day"))
            capture("new-session")
            ui.runOnIdle {
                check(model.selected?.fresh == true)
                check(model.draft().empty)
                check(model.drafts[threadKey("default", "weekly")]?.text == note)
            }
        }
    }
}

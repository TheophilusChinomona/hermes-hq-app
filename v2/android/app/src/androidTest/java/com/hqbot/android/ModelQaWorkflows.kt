package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import org.junit.Assert.*

/** Activity and ViewModel ownership stay with GatewayDeviceTest, including across restart. */
internal class ModelQaWorkflows(
    val ui: ComposeTestRule,
    val wire: ModelQaGateway,
    private val model: () -> HqModel,
    private val disk: LocalStore,
    private val findWorkspace: (String, String) -> Unit,
    private val restart: () -> Unit,
) {
    val draft = "Keep the unprinted gallery label."
    val key = threadKey("default", "room")
    val dialog = hasAnyAncestor(isDialog())
    val popup = hasAnyAncestor(isPopup())
    val search = hasTestTag("search-Search models and providers")
    private val ownerAccount = state { checkNotNull(api).accountId }
    private val originalPins = state { savedPins.toList() }

    fun <T> state(read: HqModel.() -> T): T = ui.runOnIdle { model().read() }
    fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()
    fun until(label: String, ready: () -> Boolean) {
        try {
            ui.waitUntil(15_000) { wire.checkRequests(); ready() }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw AssertionError("Model QA waiting for $label on " + state { nav.page }, e)
        }
    }
    fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        until(matcher.description) { present(matcher) }
        return ui.onNode(matcher).assertExists()
    }
    fun see(text: String) = await(hasText(text))
    fun contains(text: String) = await(hasText(text, substring = true))
    fun row(label: String, value: String) = await(hasText(label) and hasText(value))
    fun absent(matcher: SemanticsMatcher) {
        ui.onNode(matcher).assertDoesNotExist()
        wire.checkRequests()
    }
    fun tap(matcher: SemanticsMatcher) {
        await(matcher and hasClickAction() and isEnabled()).performSemanticsAction(SemanticsActions.OnClick)
    }
    fun tap(text: String) = tap(hasText(text) and !hasSetTextAction())
    fun icon(label: String) = tap(hasContentDescription(label))
    fun tag(id: String) = tap(hasTestTag(id))
    fun inDialog(text: String) = tap(dialog and hasText(text))
    fun keyboardAway() {
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }
    fun enter(matcher: SemanticsMatcher, value: String) {
        await(matcher and hasSetTextAction() and isEnabled()).performTextReplacement(value)
        keyboardAway()
    }
    fun field(label: String, value: String) = enter(hasText(label), value)
    fun option(label: String, choice: String) {
        tap(label)
        inDialog(choice)
        until("choice dismissed") { !present(isDialog()) }
    }
    fun name(label: String, value: String, confirm: String) {
        enter(dialog and hasText(label), value)
        inDialog(confirm)
        until("name confirmed") { !present(isDialog()) }
    }

    fun exercise(workflow: ModelQaWorkflows.() -> Unit) {
        enter(hasTestTag("composer"), draft)
        chat()
        workflow()
        chat()
        wire.verify()
        state {
            assertEquals(originalPins, savedPins.toList())
            assertEquals(listOf("default", "ivy").toSet(), bots.map { it.key }.toSet())
            assertEquals("spindle", bots.single { it.key == "ivy" }.model)
            assertEquals("loom", bots.single { it.key == "ivy" }.provider)
            assertTrue(sending.isEmpty() && unconfirmed.isEmpty())
        }
    }

    fun chat(profile: String = "default", text: String = draft) {
        val room = threadKey(profile, "room")
        val runtime = if (profile == "default") "rt" else "ivy-rt"
        until("connected $profile chat") {
            state { online && nav.page == "conversation" && selected?.key == room &&
                chat?.runtime == runtime && loading[room] != true && api?.profile == profile }
        }
        await(hasTestTag("composer") and hasText(text) and isEnabled())
        val message = if (profile == "default") "Saved studio note" else "Ivy’s thread samples"
        until("visible $profile transcript and closed model picker") {
            present(hasText(message)) && !present(search)
        }
        state {
            assertEquals(ownerAccount, accountIdForModelQa())
            assertEquals(profile, bot?.key)
            assertEquals(profile, selected?.profile)
            assertEquals("room", selected?.sid)
            assertEquals(listOf(message), chat?.rows?.map { it.text })
            assertEquals(text, draft().text)
            assertEquals(this@ModelQaWorkflows.draft, drafts[this@ModelQaWorkflows.key]?.text)
        }
    }
    private fun HqModel.accountIdForModelQa(): String {
        val current = checkNotNull(api)
        assertTrue(currentGateway(current))
        assertEquals(account?.key, current.accountId)
        return current.accountId
    }

    fun botsTab() {
        keyboardAway()
        if (state { nav.page == "bot-info" }) icon("Back")
        if (state { nav.tab != "bots" }) tag("tab-bots")
    }

    fun switchTo(profile: String) {
        botsTab()
        if (state { nav.page != "bots" }) tag("tab-bots")
        until("Bots list") { state { nav.page == "bots" } }
        wire.select(profile)
        tap(if (profile == "default") "Maple" else "Ivy")
        until("ready for $profile") {
            state { selected?.key == threadKey(profile, "room") && api?.profile == profile &&
                !chat?.runtime.isNullOrBlank() && loading[threadKey(profile, "room")] != true }
        }
        await(hasTestTag("composer") and isEnabled())
    }

    fun relaunch() {
        chat()
        val saved = state { prefs.copyObject() }
        until("persisted model choices and draft") {
            val prefs = disk.read("$ownerAccount/prefs")
            prefs != null && listOf("chatModels", "modelStars", "modelRecent", "modelPresets").all {
                sameJson(prefs.opt(it), saved.opt(it))
            } && disk.read("$ownerAccount/draft/$key")?.text("text") == draft
        }
        restart()
        chat()
    }

    fun openPicker(current: String, bot: String = "Maple", ready: Boolean = true) {
        icon("Add to message")
        tap(popup and hasText("Model & thinking"))
        see("This chat · $bot")
        await(search)
        if (ready) await(hasText("Prices") and isEnabled())
        see("Current · $current")
    }
    fun dismissPicker() {
        keyboardAway()
        Espresso.pressBack()
        until("model sheet dismissed") { !present(search) }
    }
    fun searchModels(query: String) = enter(search, query)
    fun modelRow(model: String, provider: String) = hasText(model) and hasText(provider) and hasClickAction()
    fun choose(model: String, provider: String) {
        searchModels(model)
        tap(modelRow(model, provider))
        await(modelRow(model, provider) and hasContentDescription("Selected"))
    }
    fun checkOverride(expected: ModelChoice?) {
        state {
            val all = prefs.child("chatModels")
            assertEquals(if (expected == null) 0 else 1, all.length())
            if (expected != null) {
                val fields = modelQaPick(expected.provider, expected.model)
                if (expected.reasoning.isNotEmpty()) fields.put("reasoning", expected.reasoning)
                modelQaExact(all.getJSONObject(this@ModelQaWorkflows.key), fields)
            }
        }
    }
    fun settingsModels() {
        tag("tab-more")
        if (state { nav.page != "more" }) tag("tab-more")
        icon("Settings")
        val models = hasTestTag("settings.row.models")
        await(hasTestTag("settings.directory")).performScrollToNode(models)
        tap(models)
        see("Default model · Maple")
        await(hasText("Set default") and isEnabled())
    }
    fun home() = see("Models for " + state { checkNotNull(bot).name })

    fun direct(page: String, query: String = page) {
        findWorkspace(page, query)
        keyboardAway()
        area(page)
    }
    fun area(page: String) {
        await(hasText(page) and !hasClickAction())
        val shared = page == "Tile models" || page == "Provider and model menus"
        see(if (shared) "All Bots on this gateway" else "Bot · " + state { checkNotNull(bot).name })
        assertEquals("model-policies", state { nav.page })
    }
    fun open(page: String) {
        home()
        tap(page)
        area(page)
    }
    fun up() {
        icon("Back")
        home()
    }
    fun leavePolicies() {
        up()
        icon("Back")
        see("Default model · " + state { checkNotNull(bot).name })
        botsTab()
    }
    fun policyChoice(id: String, provider: String): SemanticsMatcher {
        enter(dialog and hasText("Search names and IDs"), id)
        val target = hasText("$id · $provider")
        await(dialog and hasScrollToIndexAction()).performScrollToNode(target)
        return dialog and target
    }
    fun pick(label: String, id: String, provider: String) {
        tap(label)
        tap(policyChoice(id, provider))
        until("policy picker dismissed") { !present(isDialog()) }
    }
    fun review(detail: String, action: String = "Save changes") {
        wire.verify()
        tap("Review changes")
        await(hasText(action) and hasClickAction() and isEnabled())
        see(detail)
        wire.verify()
    }
    fun confirm(action: String, vararg expected: String, result: String = "Saved and verified.") {
        val button = await(hasText(action) and hasClickAction() and isEnabled())
        wire.expect(*expected)
        button.performSemanticsAction(SemanticsActions.OnClick)
        see(result)
        wire.verify()
    }
}

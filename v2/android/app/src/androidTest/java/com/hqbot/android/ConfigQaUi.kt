package com.hqbot.android

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.text.AnnotatedString
import androidx.test.espresso.Espresso
import org.json.JSONObject
import org.junit.Assert.*

internal class ConfigQaUi(
    val ui: ComposeTestRule, val wire: ConfigQaGateway, private val disk: LocalStore,
    private val current: () -> HqModel,
    val find: (String, String) -> Unit, val restart: () -> Unit,
    private val reopenAccount: () -> Unit, val event: (String, JSONObject, String) -> Unit,
) {
    val model get() = current()
    private val page = hasAnyAncestor(hasTestTag("service-config"))
    private val list = page and hasScrollToIndexAction()
    val dialog = hasAnyAncestor(isDialog())
    val popup = hasAnyAncestor(isPopup())
    private val words = "Keep  these swatches.\nCompare the two edges."
    private lateinit var account: String
    private lateinit var original: String
    private lateinit var draft: Draft
    private lateinit var savedPins: List<String>
    private var owner = "default"

    fun exercise(workflow: ConfigQaUi.() -> Unit) {
        replace(await(hasTestTag("composer") and isEnabled()), words)
        ui.runOnIdle {
            assertEquals(Engine.HERMES, model.engine)
            assertTrue(model.online && !model.readOnly)
            assertEquals(setOf("default", "ivy"), model.bots.map { it.key }.toSet())
            account = checkNotNull(model.api).accountId
            original = checkNotNull(model.selected).key
            draft = model.draft()
            savedPins = model.savedPins.toList()
            assertEquals(words, draft.text)
            assertEquals("room", model.selected?.sid)
        }
        // Wait for the real debounced Vault write, including this draft's input ID.
        until { disk.read("$account/draft/$original")?.let { Draft.parse(it) } == draft }
        workflow()
        wire.verify()
        chat()
        assertEquals(draft, disk.read("$account/draft/$original")?.let { Draft.parse(it) })
        ui.runOnIdle {
            assertTrue(model.online && model.sending.isEmpty() && model.unconfirmed.isEmpty())
            assertTrue(model.transfers.isEmpty() && model.answering.isEmpty())
            assertEquals(savedPins + "more", model.pins)
            assertEquals(draft, model.draft())
        }
    }

    fun retained() = ui.runOnIdle {
        assertEquals(account, model.account?.key)
        assertEquals(account, model.api?.accountId)
        assertEquals("default", model.api?.profile)
        assertEquals("default", model.selected?.profile)
        assertEquals(original, model.selected?.key)
        assertEquals(draft, model.drafts[original])
        assertEquals(savedPins, model.savedPins)
    }

    fun pinTasks() {
        assertFalse("tasks" in savedPins)
        tap(hasTestTag("tasks.view"))
        tap(hasContentDescription("Pin Tasks"))
        savedPins = savedPins + "tasks"
        await(hasTestTag("tab-tasks"))
        retained()
    }

    fun chat() {
        Espresso.closeSoftKeyboard()
        if (ui.runOnIdle { model.nav.tab != "bots" }) tab("bots")
        await(hasTestTag("composer") and isEnabled() and hasText(words))
        await(hasText("Saved studio note"))
        retained()
    }

    fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    fun until(condition: () -> Boolean) {
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                condition()
            }
        } catch (e: ComposeTimeoutException) {
            wire.verify()
            throw e
        }
    }

    fun await(matcher: SemanticsMatcher, scroll: Boolean = false): SemanticsNodeInteraction {
        val scoped = if (scroll) page and matcher else matcher
        try {
            until {
                if (present(scoped)) true
                else if (!scroll || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(scoped)
                } catch (_: AssertionError) {
                    // The list can still contain only the loading row after dispatch.
                    false
                }
            }
        } catch (e: ComposeTimeoutException) {
            throw AssertionError("Missing configuration control: ${matcher.description}", e)
        }
        return ui.onNode(scoped).assertExists()
    }

    fun SemanticsNodeInteraction.activate() {
        assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }

    fun tap(matcher: SemanticsMatcher) = await(matcher and hasClickAction() and isEnabled()).activate()
    fun tab(id: String) = tap(hasTestTag("tab-$id"))

    fun replace(node: SemanticsNodeInteraction, text: String) {
        // Focus can move a lazy editor off screen when the IME resizes the list.
        // Use the same accessibility SetText action without an intermediate focus step.
        node.assertIsEnabled().performSemanticsAction(SemanticsActions.SetText) {
            assertTrue(it(AnnotatedString(text)))
        }
        Espresso.closeSoftKeyboard()
        ui.waitForIdle()
    }

    fun entered(text: String) = SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString(text))

    fun confirm(action: String) {
        tap(dialog and hasText(action))
        until { !present(isDialog()) }
    }

    fun more() {
        Espresso.closeSoftKeyboard()
        tab("more")
        if (ui.runOnIdle { model.nav.page != "more" }) tab("more")
        await(hasTestTag("more.directory"))
    }

    fun settings(id: String, label: String) {
        more()
        tap(hasContentDescription("Settings"))
        val target = hasTestTag("settings.row.$id") and hasText(label) and hasClickAction()
        await(hasTestTag("settings.directory")).performScrollToNode(target)
        tap(target)
        ui.runOnIdle { assertEquals(id, model.nav.page) }
    }

    fun agent(search: Boolean = false) {
        owner = "default"
        wire.load()
        if (search) find("Hermes Agent", "configuration gateway") else settings("config", "Hermes Agent")
        Espresso.closeSoftKeyboard()
        await(hasTestTag("service-config"))
        loaded()
        item(hasText("Review studio defaults") and hasText("New chats use these settings."))
        item(hasText("Models and providers") and hasClickAction())
        retained()
    }

    private fun loaded() {
        until { wire.settled() && !present(page and hasText("Loading Hermes settings…")) }
        await(page and hasContentDescription("Choose Bot") and hasText("@$owner"))
        await(list)
    }

    fun choose(bot: String, cancelDiscard: Boolean = false) {
        tap(page and hasContentDescription("Choose Bot"))
        val option = await(popup and hasText("@$bot") and hasClickAction())
        if (!cancelDiscard) wire.load(bot)
        option.activate()
        if (cancelDiscard) {
            await(dialog and hasText("Discard changes to @$owner?"))
            confirm("Cancel")
        } else owner = bot
        loaded()
        retained()
    }

    // On compact screens ServiceList places the controls inside the lazy list.
    private fun header(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        if (!present(page and matcher)) await(list).performScrollToIndex(0)
        return await(page and matcher)
    }

    fun item(matcher: SemanticsMatcher) = await(matcher, scroll = true)

    fun section(name: String) {
        val chip = hasText(name) and hasClickAction()
        header(chip).activate()
        header(chip).assertIsSelected()
    }

    fun search(query: String) {
        // A filled Material text field can expose the label as a separate node.
        val search = hasTestTag("service.search") and hasSetTextAction()
        replace(header(search), query)
        header(search and hasText(query))
    }

    fun field(label: String, value: String) =
        item(hasText(label) and hasSetTextAction() and entered(value)).assertIsEnabled()

    fun change(label: String, value: String) {
        replace(item(hasText(label) and hasSetTextAction()), value)
        field(label, value)
    }

    private fun control(edit: ConfigQaEdit, value: Any): SemanticsNodeInteraction = when {
        value is Boolean -> item(hasContentDescription(edit.label) and (if (value) isOn() else isOff())).assertIsEnabled()
        edit.menu -> item(hasText(edit.label) and hasText(value.toString()) and hasClickAction()).assertIsEnabled()
        else -> field(edit.label, edit.display(value))
    }

    fun stage(vararg edits: ConfigQaEdit) {
        edits.forEach { edit ->
            val target = control(edit, edit.before)
            when {
                edit.after is Boolean -> target.activate()
                edit.menu -> {
                    target.activate()
                    tap(popup and hasText(edit.after.toString()))
                }
                else -> replace(target, edit.display(edit.after))
            }
            control(edit, edit.after)
        }
    }

    fun values(vararg edits: ConfigQaEdit) {
        edits.forEach { control(it, it.after) }
    }

    fun reviewButton(count: Int) = header(hasText("Review and save ($count)") and hasClickAction())

    fun review(edits: List<ConfigQaEdit>, risk: Boolean = false) {
        wire.verify()
        reviewButton(edits.size).activate()
        val count = if (edits.size == 1) "1 change" else "${edits.size} changes"
        await(dialog and hasText("Save $count for @$owner?"))
        val detail = dialog and hasText("These are shared Hermes settings for this Bot.", substring = true)
        val summary = await(detail)
        for (edit in edits) summary.assertTextContains(edit.review, substring = true)
        val warning = detail and hasText("Review any changes to approvals, network, files or command access carefully.",
            substring = true)
        if (risk) ui.onNode(warning).assertExists() else ui.onNode(warning).assertDoesNotExist()
        wire.verify()
        retained()
    }

    fun submit(edits: List<ConfigQaEdit>, result: ConfigQaResult = ConfigQaResult.SAVED) {
        wire.saving(owner, edits, result)
        confirm("Save to Hermes")
        val notice = when (result) {
            ConfigQaResult.SAVED -> "Hermes settings saved."
            ConfigQaResult.CONFLICT -> "This changed since you opened it. Refresh and review the latest version."
            ConfigQaResult.REFUSED -> "Hermes didn’t confirm the change. Refresh to check before retrying."
            ConfigQaResult.NOT_APPLIED -> "One or more settings couldn’t be verified. Refresh before saving again."
        }
        await(page and hasText(notice))
        loaded()
        tap(page and hasContentDescription("Dismiss message"))
        if (result != ConfigQaResult.SAVED) reviewButton(edits.size).assertIsEnabled()
        else {
            section("Changed")
            item(hasText("No pending changes."))
            section("All")
        }
        retained()
    }

    fun refresh(discard: Boolean = false, offline: Boolean = false) {
        if (!discard) wire.load(owner, offline)
        tap(page and hasContentDescription("Refresh page"))
        if (discard) {
            await(dialog and hasText("Discard changes to @$owner?"))
            wire.load(owner, offline)
            confirm("Discard")
        }
        loaded()
    }

    fun coldOffline() {
        chat()
        wire.disconnect()
        reopenAccount()
        until { ui.runOnIdle { model.link == LinkState.OFFLINE } }
        tap(hasText("Maple"))
        await(hasText("Saved studio note"))
        await(hasTestTag("composer") and hasText(words))
        ui.runOnIdle {
            assertEquals(account, model.account?.key)
            assertEquals(original, model.selected?.key)
            assertEquals(draft, model.draft())
            assertEquals(savedPins, model.savedPins)
        }
        settings("config", "Hermes Agent")
        await(hasText("Waiting for a connection"))
        await(hasText("Reconnect to load Hermes Agent."))
        ui.onNodeWithTag("service-config").assertDoesNotExist()
        wire.verify()
        // The page and offline banner both offer Retry. Release the connection
        // within the click so automatic reconnect cannot race this review.
        val retry = hasText("Retry") and hasClickAction() and isEnabled()
        ui.onAllNodes(retry).onLast().performSemanticsAction(SemanticsActions.OnClick) { click ->
            wire.reconnect()
            click()
        }
        until { ui.runOnIdle { model.online && model.chat?.runtime == "rt" } }
        loaded()
        retained()
    }

    fun retry() {
        wire.load(owner)
        item(hasText("Try again") and hasClickAction()).activate()
        loaded()
    }
}

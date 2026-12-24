package com.hqbot.android

import android.view.View
import android.widget.EditText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.matcher.ViewMatchers
import com.hqbot.android.services.CHANGED
import org.junit.Assert.*

/** Exercise the shared Connect Apps entry point, including its nested MCP directory. */
internal class ConnectorWorkflows(
    private val ui: ComposeTestRule,
    private val wire: LoopbackConnectors,
) {
    private val page = hasAnyAncestor(hasTestTag("service-connect-apps"))
    private val list = page and hasScrollToIndexAction()
    private val dialog = hasAnyAncestor(isDialog())
    private val popup = hasAnyAncestor(isPopup()) and hasClickAction()
    private val testButton = "Test connection and list tools"

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun await(matcher: SemanticsMatcher, scroll: Boolean = false): SemanticsNodeInteraction {
        val target = if (scroll) page and matcher else matcher
        try {
            ui.waitUntil(15_000) {
                wire.checkRequests()
                if (present(target)) true
                else if (!scroll || !present(list)) false
                else try {
                    ui.onNode(list).performScrollToNode(matcher)
                    present(target)
                } catch (_: AssertionError) {
                    false // A loading row can be the only item until the loopback read finishes.
                }
            }
        } catch (_: ComposeTimeoutException) {
            wire.verify()
            throw AssertionError("Missing connector control: ${matcher.description}")
        }
        return ui.onNode(target)
    }

    private fun item(matcher: SemanticsMatcher) = await(matcher, scroll = true)
    private fun row(vararg text: String) = item(text.map { hasText(it) }.reduce { a, b -> a and b }).assertExists()
    private fun SemanticsNodeInteraction.activate() = performSemanticsAction(SemanticsActions.OnClick)
    private fun tap(text: String, action: String? = null) {
        val control = item(hasText(text) and hasClickAction() and isEnabled())
        if (action != null) wire.expect(action)
        control.activate()
    }

    private fun icon(label: String) {
        await(page and hasContentDescription(label) and hasClickAction() and isEnabled()).activate()
    }

    private fun back() = icon("Back to previous list")

    private fun enter(label: String, value: String) {
        item(hasText(label) and hasSetTextAction()).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
    }

    private fun toggle(label: String, on: Boolean, enabled: Boolean = true): SemanticsNodeInteraction {
        val state = if (on) isOn() else isOff()
        val available = if (enabled) isEnabled() else !isEnabled()
        return item(hasContentDescription(label) and state and available).assertExists()
    }

    private fun review(title: String, detail: String? = null) {
        await(dialog and hasText(title)).assertExists()
        if (detail != null) await(dialog and hasText(detail)).assertExists()
        wire.verify()
    }

    private fun confirm(label: String, action: String? = null) {
        val button = await(dialog and hasText(label) and hasClickAction() and isEnabled())
        if (action != null) wire.expect(action)
        button.activate()
        ui.waitUntil(15_000) { !present(isDialog()) }
    }

    private fun notice(text: String, concealed: String? = null) {
        await(page and hasText(text)).assertExists()
        if (concealed != null) hidden(concealed)
        wire.verify()
        icon("Dismiss message")
    }

    private fun hidden(marker: String) {
        val leak = hasText(marker, substring = true) or hasContentDescription(marker, substring = true)
        ui.onNode(leak, useUnmergedTree = true).assertDoesNotExist()
    }

    // A lazy row can be absent from semantics simply because it has scrolled off screen.
    private fun absent(label: String) {
        val target = hasText(label)
        val directory = ui.onNode(list).assertExists()
        val found = try {
            directory.performScrollToNode(target)
            true
        } catch (e: AssertionError) {
            // Only the end of the search counts as absence. A missing list,
            // ambiguous selector or failure to scroll must still fail the case.
            if ("No node found that matches" !in e.message.orEmpty()) throw e
            false
        }
        assertFalse("Unexpected connector row $label", found)
        ui.onNode(page and target).assertDoesNotExist()
        wire.verify()
    }

    private fun directory(bot: String = "default") {
        await(page and hasContentDescription("Choose Bot") and hasText("@$bot")).assertExists()
        row("Paper Gallery", "Connected")
        row("Sky Atlas", "Connected")
        row("Paper folding", "Enabled")
    }

    private fun chooseBot(bot: String) {
        icon("Choose Bot")
        val option = await(popup and hasText("@$bot"))
        wire.select(bot)
        option.activate()
        directory(bot)
    }

    private fun connectors() {
        tap("Connectors")
        item(hasText("Add an MCP server") and isEnabled()).assertHasClickAction()
        row("Sky Atlas", "Connected")
    }

    // The existing review hosts an Android EditText. Use only a public color, and require
    // a fresh blank field and disabled confirmation each time the review opens.
    private fun color(label: String) {
        val submit = dialog and hasText("Add server") and hasClickAction()
        await(submit).assertIsNotEnabled()
        await(dialog and hasText(label)).performScrollTo()
        Espresso.onView(ViewMatchers.withContentDescription(label)).perform(object : ViewAction {
            override fun getConstraints() = ViewMatchers.isAssignableFrom(EditText::class.java)
            override fun getDescription() = "Enter the exhibit color"
            override fun perform(controller: UiController, view: View) {
                val field = view as EditText
                assertTrue(field.isEnabled && field.text.isNullOrEmpty())
                field.setText("blue")
            }
        })
        await(submit and isEnabled()).assertExists()
        hidden("blue")
        wire.verify()
    }

    private fun addServer(local: Boolean): String {
        directory()
        connectors()
        row("No MCP servers for @default. Choose a Hermes app or enter a server address or command.")
        tap("Add an MCP server")
        val name = if (local) "paper-local" else "paper-web"
        val key = if (local) "EXHIBIT_COLOR" else "X-Exhibit-Color"
        enter("Name", name)
        if (local) {
            tap("Type")
            await(popup and hasText("Command")).activate()
            row("Only use a trusted program. The gateway runs it with access to its host.")
            enter("Program", "/__fictional__/metadata-only")
            enter("Arguments", "paper folder\n\nmatte")
            enter("Working directory", "/gallery mock")
            enter("Environment variable names", "PATH")
            row("Review server").assertIsNotEnabled()
            enter("Environment variable names", key)
        } else {
            row("Sign-in", "None")
            enter("HTTPS server address", "${wire.address}?test=1")
            row("Review server").assertIsNotEnabled()
            enter("HTTPS server address", wire.address)
            enter("Additional header names", "Host")
            row("Review server").assertIsNotEnabled()
            enter("Additional header names", key)
        }
        val detail = if (local) "Run /__fictional__/metadata-only for @default on the gateway.\n\npaper folder matte · /gallery mock"
            else "Connect @default to ${wire.address} using None."
        fun openReview() {
            tap("Review server")
            review("Add $name?", "$detail Hermes stores these values on the gateway.")
            color(key)
        }
        openReview()
        confirm("Cancel")
        item(hasText("Name") and hasSetTextAction()).assertTextContains(name)
        hidden("blue")
        openReview()
        confirm("Add server", "add")
        notice("Added $name. Start a new chat or reload MCP servers to use it.", "blue")
        row("Configured for @default")
        row(name, if (local) "Configured" else "Connected")
        hidden("blue")
        tap(name)
        row("For @default")
        toggle("Allow server", on = true)
        return name
    }

    private fun removeServer(name: String) {
        tap("Remove server")
        review("Remove $name?", "Remove the server and its tools from @default. External accounts remain connected at their provider.")
        confirm("Remove", "remove")
        notice("Server removed. Start a new chat or reload MCP servers.")
        row("No MCP servers for @default. Choose a Hermes app or enter a server address or command.")
        absent(name)
    }

    private fun probe(name: String = "paper-press", fail: Boolean = false) {
        tap(testButton)
        val bot = if (name == "paper-web") "default" else "ivy"
        review("Test $name?", "This asks the server for its tools using @$bot’s configured access. It may start the program on the gateway.")
        confirm("Test connection", if (fail) "failed probe" else "probe")
        if (fail) {
            notice("The server didn’t connect. Check its setup and try again.", "unlisted-panel")
            absent("Discovered tools")
            return
        }
        notice("Server connected.")
        row("Discovered tools")
        row("2 tools · 2 prompts · 3 resources")
        row("read_card", "Read a card. · Read-only hint")
        row("archive_card", "Archive a card. · May change or delete data")
    }

    fun webServer() {
        val name = addServer(local = false)
        row(name, "Paper proofs for @default", "Connected · http · 127.0.0.1")
        probe(name)
        toggle("Allow server", on = true).activate()
        review("Disable $name?", "Disable the server’s tools for @default.")
        confirm("Disable", "disable")
        notice("Changed server access. Start a new chat or reload MCP servers.")
        toggle("Allow server", on = false)
        row(testButton).assertIsNotEnabled()
        removeServer(name)
    }

    fun localMetadata() {
        val name = addServer(local = true)
        row(name, "Fictional program metadata", "Configured · stdio")
        // Never select Test connection, reload, or any action which could run a program.
        removeServer(name)
    }

    // Tool names and menus are siblings in the grouped row. Both menus can have the same
    // current value, and either one may be the sole visible menu on a short display.
    private fun access(tool: String, current: String): SemanticsNodeInteraction {
        row(tool)
        return item(hasText("Tool access") and hasText(current) and hasAnySibling(hasText(tool)) and
            hasClickAction() and isEnabled()).performScrollTo()
    }

    fun toolRules(legacy: Boolean, batch: Boolean = false) {
        directory()
        chooseBot("ivy")
        connectors()
        val choices = if (legacy) listOf("Always allow", "Blocked")
            else listOf("Always allow", "Auto review", "Needs approval", "Blocked")

        fun inspect() {
            row("Configured for @ivy")
            tap("paper-press")
            row("paper-press", "Paper proofs for @ivy", "Connected · http · 127.0.0.1")
            probe()
            row(if (legacy) "This gateway supports allowing or blocking individual tools."
                else "Choose when the Bot must ask for approval.")
        }

        fun change(tool: String, current: String, next: String, action: String?) {
            access(tool, current).activate()
            val option = popup and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text)
            await(option and hasText(current)).assertExists()
            ui.onAllNodes(option).assertCountEquals(choices.size)
            for (label in choices) ui.onNode(option and hasText(label)).assertIsEnabled()
            if (legacy) {
                ui.onNode(option and hasText("Auto review")).assertDoesNotExist()
                ui.onNode(option and hasText("Needs approval")).assertDoesNotExist()
            }
            ui.onNode(option and hasText(next)).activate()
            if (action == "stage") {
                access(tool, next)
                wire.verify()
                return
            }
            tap("Review 1 change")
            review("Change tool access?", "paper-press · @ivy\n\n$tool   $current → $next\n\nOther tool rules stay in place.")
            if (action == null) {
                confirm("Cancel")
                access(tool, next)
                tap("Reset changes")
                access(tool, current)
                wire.verify()
            } else {
                confirm("Save access", action)
                notice("Verified tool access. Start a new chat or reload MCP servers.")
                access(tool, next)
            }
        }

        inspect()
        val initial = if (legacy) "Always allow" else "Auto review"
        access("read_card", initial)
        change("archive_card", "Always allow", "Blocked", null)
        if (batch) {
            change("archive_card", "Always allow", "Blocked", "stage")
            change("read_card", initial, "Needs approval", "stage")
            back()
            review("Discard changes to @ivy?")
            confirm("Cancel")
            tap("Review 2 changes")
            review("Change tool access?", "paper-press · @ivy\n\narchive_card   Always allow → Blocked\n" +
                "read_card   Auto review → Needs approval\n\nOther tool rules stay in place.")
            confirm("Save access", "batch")
            notice("Verified tool access. Start a new chat or reload MCP servers.")
        } else {
            change("archive_card", "Always allow", "Blocked", "block")
            access("read_card", initial)
            if (legacy) change("archive_card", "Blocked", "Always allow", "restore")
            else change("read_card", "Auto review", "Needs approval", "approval")
        }
        back()
        inspect()
        access("archive_card", if (legacy) "Always allow" else "Blocked")
        access("read_card", if (legacy) "Always allow" else "Needs approval")
    }

    fun failedServer() {
        directory()
        connectors()
        row("paper-press", "Connected", "127.0.0.1 · http · 2 tools")
        wire.overview(true)
        tap("Check all Bots")
        row("paper-press · @ivy", "Failed")
        wire.overview(false)
        wire.select("ivy")
        tap("paper-press · @ivy")
        row("paper-press", "Ivy press [private]", "Failed · http · 127.0.0.1")
        wire.expect("logs")
        tap("Connector logs")
        row("Connection timed out", "09:32:21", "Error")
        hidden("unlisted-panel")
        absent("Access denied")
        back()
        row("For @ivy")
        wire.select("default")
        wire.overview(true)
        back()
        row("paper-press · @ivy", "Failed")
        wire.overview(false)
        back()
        row("Configured for @default")
        back()
        directory()
        chooseBot("ivy")
        connectors()
        row("Needs attention")
        row("paper-press", "Failed", "127.0.0.1 · http · 0 tools")
        tap("paper-press")
        row("paper-press", "Ivy press [private]", "Failed · http · 127.0.0.1")
        hidden("unlisted-panel")
        probe(fail = true)
        hidden("unlisted-panel")
        row("For @ivy")
        probe()
        back()
        row("Configured for @ivy")
        row("paper-press", "Connected", "127.0.0.1 · http · 2 tools")
        absent("Needs attention")
        enter("Search servers and apps", "failed")
        row("No connectors match this search.")
        item(hasContentDescription("Clear search") and hasClickAction()).activate()
        row("Configured for @ivy")
        back()
        directory("ivy")
        chooseBot("default")
        connectors()
        wire.overview(true)
        tap("Check all Bots")
        row("No connectors need attention.")
        wire.overview(false)
        back()
        tap("paper-press")
        row("paper-press", "Paper proofs for @default", "Connected · http · 127.0.0.1")
    }

    private fun account(alias: String): SemanticsNodeInteraction {
        row(alias, "Active")
        return item(hasText("Manage account") and hasClickAction() and isEnabled() and
            hasAnySibling(hasText(alias) and hasText("Active"))).performScrollTo()
    }

    private fun gallery() {
        tap("Paper Gallery")
        row("Paper Gallery", "Local panels", "Connected")
        row("This account is shared by Bots using the same Nous sign-in.")
        account("studio")
        account("garden")
        toggle("Allow Paper Gallery", on = true)
    }

    private fun atlas() {
        tap("Sky Atlas")
        row("Sky Atlas", "Sky charts", "Connected")
        account("observatory")
        absent("garden")
        toggle("Allow Sky Atlas", on = true)
        toggle("Browse charts", on = true)
        toggle("Sync charts", on = false)
    }

    fun namedAccounts() {
        directory()
        gallery()
        absent("observatory")
        account("studio").activate()
        row("Shared Nous account")
        enter("Account name", "Garden")
        row("Rename account").assertIsNotEnabled()
        enter("Account name", "Print Desk")
        tap("Rename account")
        review("Rename this account?", "Use “print-desk” for this shared gallery account. This changes its name for every Bot using it.")
        confirm("Rename", "rename")
        notice("Account renamed.")
        account("garden")
        absent("studio")
        account("print-desk").activate()
        row("Shared Nous account")
        absent("Disconnect account")
        tap("Check affected Bots", "impact")
        row("Used by @default, @ivy.")
        wire.verify()
        fun disconnectReview() {
            tap("Disconnect account")
            review("Disconnect print-desk?",
                "Remove this shared connection for @default, @ivy. Other Bots using this Nous account may also lose access.")
        }
        disconnectReview()
        confirm("Cancel")
        row("Used by @default, @ivy.")
        disconnectReview()
        confirm("Disconnect", "disconnect")
        notice("Shared account disconnected.")
        account("garden")
        absent("print-desk")
        row("Paper Gallery", "Local panels", "Connected")
        back()
        directory()
        atlas()
        back()
        directory()
        chooseBot("ivy")
        tap("Paper Gallery")
        account("garden")
        absent("print-desk")
        absent("Start a message")
    }

    fun readOnlyPreset() {
        directory()
        gallery()
        tap("Quick Choices")
        toggle("Archive panels", on = true)
        tap("Everything Off")
        toggle("Browse panels", on = false)
        tap("Read Only")
        toggle("Browse panels", on = true)
        toggle("Publish panels", on = false, enabled = false)
        toggle("Archive panels", on = false)
        tap("Review 1 change")
        review("Save tool access?")
        await(dialog and hasText("Block · Archive panels", substring = true)).assertExists()
        confirm("Save access", "read only")
        notice("Verified Nous access.")
        toggle("Archive panels", on = false)
        toggle("Publish panels", on = false, enabled = false)
        toggle("Browse panels", on = true)
        back()
        directory()
        atlas()
    }

    fun managedAccess() {
        directory()
        gallery()
        row("The tool list may be out of date. Refresh it before editing.")
        toggle("Browse panels", on = true, enabled = false)
        tap("Refresh available tools")
        review("Refresh tools?", "Ask Nous for the latest tool list for Paper Gallery.")
        confirm("Refresh", "refresh")
        notice("Tool list refreshed.")
        toggle("Archive panels", on = true)
        toggle("Publish panels", on = false, enabled = false)
        val scope = "Change access for the Nous account used by @default. This policy follows your account across Bots."
        fun blockReview() {
            toggle("Browse panels", on = true).activate()
            review("Block Browse panels?", scope)
        }
        blockReview()
        wire.changeMemberElsewhere()
        confirm("Block", "conflict")
        notice(CHANGED)
        icon("Refresh page")
        toggle("Archive panels", on = false)
        account("garden")
        blockReview()
        confirm("Block", "block browse")
        notice("Verified Nous access.")
        toggle("Browse panels", on = false)
        toggle("Archive panels", on = false)
        toggle("Publish panels", on = false, enabled = false)
        account("garden")
        toggle("Allow Paper Gallery", on = true).activate()
        review("Block Paper Gallery?", scope)
        confirm("Block", "disable gallery")
        notice("Verified Nous access.")
        row("Paper Gallery", "Local panels", "Off for this account")
        toggle("Allow Paper Gallery", on = false)
        toggle("Browse panels", on = false, enabled = false)
        account("garden")
        toggle("Allow Paper Gallery", on = false).activate()
        review("Allow Paper Gallery?", scope)
        confirm("Allow", "enable gallery")
        notice("Verified Nous access.")
        row("Paper Gallery", "Local panels", "Connected")
        toggle("Allow Paper Gallery", on = true)
        toggle("Browse panels", on = false)
        back()
        directory()
        atlas()
        back()
        directory()
        chooseBot("ivy")
        gallery()
        toggle("Browse panels", on = false)
        toggle("Archive panels", on = false)
        toggle("Publish panels", on = false, enabled = false)
        absent("Start a message")
    }
}

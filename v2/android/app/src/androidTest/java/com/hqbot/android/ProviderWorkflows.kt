package com.hqbot.android

import android.text.method.PasswordTransformationMethod
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.test.espresso.Espresso
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.matcher.RootMatchers
import androidx.test.espresso.matcher.ViewMatchers
import com.hqbot.android.services.CHANGED
import com.hqbot.android.services.ServiceGateway
import com.hqbot.android.services.ServiceProblem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*

/** Each case starts in a fresh, signed-in GatewayDeviceTest with an unsent chat draft. */
internal class ProviderWorkflows(
    private val ui: ComposeTestRule,
    private val wire: LoopbackProviders,
    private val api: HqApi,
    route: String,
) {
    private val page = hasAnyAncestor(hasTestTag("service-$route"))
    private val list = page and hasScrollToIndexAction()
    private val inReview = hasAnyAncestor(isDialog())

    private fun present(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    // A detail may be waiting for a readback, or its rows may not be composed on a short screen.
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
                    false // The loading row can still be the only item in the list.
                }
            }
        } catch (_: ComposeTimeoutException) {
            wire.checkRequests()
            val selected = listOf("Models", "Sign-ins", "Accounts", "Custom", "Keys")
                .filter { present(page and hasText(it) and isSelected()) }
            val loading = present(page and hasText("Checking sign-ins…"))
            val retry = present(page and hasText("Try again"))
            throw AssertionError("Missing service control: ${matcher.description}. " +
                "Selected tabs $selected, sign-in reads ${wire.signInReads.get()}, loading $loading, retry $retry")
        }
        return ui.onNode(target)
    }

    private fun item(matcher: SemanticsMatcher) = await(matcher, scroll = true)
    private fun row(vararg words: String) = item(words.map { hasText(it) }.reduce { a, b -> a and b })
    private fun tap(label: String, operation: String? = null) {
        val node = item(hasText(label) and hasClickAction() and isEnabled())
        if (operation != null) wire.permit(operation)
        node.performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun icon(label: String) {
        await(page and hasContentDescription(label) and hasClickAction() and isEnabled())
            .performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun back() = icon("Back to previous list")
    private fun field(label: String) = item(hasText(label) and hasSetTextAction())
    private fun enter(label: String, value: String) {
        field(label).performTextReplacement(value)
        Espresso.closeSoftKeyboard()
    }
    private fun choose(label: String, option: String) {
        tap(label)
        await(hasAnyAncestor(isPopup()) and hasText(option) and hasClickAction())
            .performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun toggle(label: String) = item(hasContentDescription(label))
    private fun flip(label: String) {
        toggle(label).assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun review(title: String) {
        await(inReview and hasText(title))
        wire.verify()
    }
    private fun confirm(label: String, operation: String? = null) {
        val button = await(inReview and hasText(label) and hasClickAction() and isEnabled())
        if (operation != null) wire.permit(operation)
        button.performSemanticsAction(SemanticsActions.OnClick)
    }
    private fun notice(label: String, vararg concealed: String) {
        await(page and hasText(label))
        if (concealed.isNotEmpty()) hidden(*concealed)
        wire.verify()
        icon("Dismiss message")
    }
    private fun hidden(vararg samples: String) {
        val leak = samples.map { hasText(it, substring = true) or hasContentDescription(it, substring = true) }
            .reduce { a, b -> a or b }
        assertTrue("A protected value reached public semantics",
            ui.onAllNodes(leak, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
    }

    // SecretInput hosts a native EditText. Verify a fresh, concealed field on every
    // review and keep the sample out of Espresso action descriptions.
    private fun protectedField(label: String, sample: String, action: String, number: Boolean = false) {
        val button = inReview and hasText(action) and hasClickAction()
        await(button).assertIsNotEnabled()
        await(inReview and hasText(label))
        fillProtectedSample(label, sample, number)
        await(button and isEnabled())
        if (!number) hidden(sample)
        wire.verify()
    }

    fun customEndpoint() {
        val path = "/api/providers/custom-endpoints"
        tap("Custom")
        row("Studio base", "Default")
        tap("Add endpoint")
        enter("Provider name", "Ink Lab")
        enter("Base URL", "${wire.inkUrl}/")
        choose("API mode", "Chat Completions")
        flip("Use an API key")
        row("Review and save").assertIsNotEnabled()
        tap("Test connection")
        review("Test connection?")
        protectedField("API key", "fiction-probe", "Test connection")
        confirm("Test connection", "POST $path/validate")
        notice("Endpoint reached. 2 models found.", "fiction-probe")
        field("Default model ID").assertTextContains("ink-one")
        choose("Known models", "ink-two")
        field("Default model ID").assertTextContains("ink-two")
        hidden("fiction-probe")
        enter("Context window (optional)", "128000")
        tap("Review and save")
        review("Save endpoint?")
        protectedField("API key", "fiction-ink", "Save endpoint")
        confirm("Save endpoint", "POST $path")
        notice("Endpoint saved.", "fiction-ink")
        tap("Ink Lab")
        row("API mode", "Chat Completions", "Key configured")
        row("Model", "ink-two · 128000 tokens")
        tap("Edit or test connection")
        field("Base URL").assertTextContains(wire.inkUrl)
        enter("Base URL", "https://other.example.test/v2")
        row("Test connection").assertIsNotEnabled()
        row("Review and save").assertIsNotEnabled()
        enter("Base URL", wire.revisedUrl)
        enter("Additional model IDs", "ink-small, ink-large")
        toggle("Replace key").assertIsOff()
        toggle("Remove saved key").assertIsOff()
        enter("Provider name", "Ink Workshop")
        enter("Default model ID", "ink-manual")
        enter("Context window (optional)", "")
        tap("Review and save")
        review("Save endpoint?")
        confirm("Save endpoint", "POST $path")
        notice("Endpoint saved.", "fiction-ink")
        row("Ink Workshop", wire.revisedUrl)
        row("ink-small")
        row("ink-large")
        row("API mode", "Key configured")
        row("ink-manual", "Endpoint default")
        hidden("fiction-ink", "fiction-probe")

        fun makeDefault(name: String, id: String) {
            tap("Make default")
            review("Make $name the default?")
            confirm("Make default", "POST $path/$id/activate")
            notice("Default provider updated.")
            row(name, "Default for @default")
            row("Select another default provider before removing this one.")
            ui.onNode(page and hasText("Delete endpoint")).assertDoesNotExist()
            back()
        }
        makeDefault("Ink Workshop", "ink-lab")
        row("Ink Workshop", "Default")
        tap("Models")
        row("Default model", "ink-manual · custom:ink-lab")
        tap("Custom")
        tap("Studio base")
        makeDefault("Studio base", "studio")
        tap("Ink Workshop")
        tap("Delete endpoint")
        review("Delete Ink Workshop?")
        confirm("Delete", "DELETE $path/ink-lab")
        notice("Endpoint removed.")
        row("Custom providers · 1")
        row("Studio base", "Default")
        tap("Models")
        row("Default model", "paper-mini · custom:studio")
    }

    fun rotateAccounts() {
        val path = "/api/credentials/pool"
        tap("Accounts")
        tap("Palette")
        row("Strategy", "Use one until it runs out")
        row("Studio team", "Managed by provider")
        ui.onNode(page and hasText("Remove Studio team")).assertDoesNotExist()
        for (label in listOf("Morning", "Evening")) {
            enter("Account label", label)
            tap("Add account")
            review("Add $label?")
            protectedField("API key", "fiction-${label.lowercase()}", "Add account")
            confirm("Add account", "POST $path")
            notice("Account added.", "fiction-${label.lowercase()}")
            row(label, "Manual API key")
        }
        choose("Strategy", "Alternate evenly")
        review("Change account rotation?")
        confirm("Change strategy", "PUT /api/config")
        notice("Account rotation updated.")
        row("Strategy", "Alternate evenly")

        // A fresh read must reject the old index, now occupied by Evening.
        tap("Remove Morning")
        review("Remove Morning?")
        wire.exhaustAndMoveMorning()
        confirm("Remove")
        notice(CHANGED)
        icon("Refresh page")
        row("Morning", "Exhausted", "Manual API key")
        tap("Remove Morning")
        review("Remove Morning?")
        confirm("Remove", "DELETE $path/palette/3")
        notice("Account removed.")
        row("Strategy", "Alternate evenly")
        row("Studio team", "Managed by provider")
        row("Evening", "Manual API key")
        back()
        row("Palette", "Studio team, Evening")
        hidden("fiction-morning", "fiction-evening")
    }

    fun signInWhileSwitchingTabs() {
        wire.slowFirstList = true
        tap("Sign-ins")
        ui.waitUntil(8_000) { wire.checkRequests(); wire.signInReads.get() > 0 }
        tap("Accounts")
        row("Palette")
        tap("Sign-ins")
        row("Studio seat", "Inherited")
        row("Palette Cloud", "Signed out")
        item(hasText("Sign-ins") and isSelected())
        assertEquals(2, wire.signInReads.get())
        tap("Studio seat")
        row("This Bot inherits sign-in from the default Bot. Review it there.")
        back()
        row("Studio seat", "Inherited")
        item(hasText("Sign-ins") and isSelected())
        assertTrue(wire.signInReads.get() >= 3)
    }

    fun providerSignIn() {
        val path = "/api/providers/oauth"
        tap("Sign-ins")
        tap("Studio seat")
        row("This Bot inherits sign-in from the default Bot. Review it there.")
        ui.onNode(page and hasText("Sign out")).assertDoesNotExist()
        ui.onNode(page and hasText("Disconnect")).assertDoesNotExist()
        back()
        tap("Palette Cloud")
        fun start() {
            row("Palette Cloud", "Signed out")
            tap("Sign in")
            review("Sign in to Palette Cloud?")
            confirm("Start sign-in", "POST $path/palette/start")
            row("Open sign-in page")
            wire.verify()
            hidden("PAPER DEMO")
        }
        start()
        tap("Cancel sign-in")
        review("Cancel sign-in?")
        confirm("Cancel sign-in", "DELETE $path/sessions/paper-1")
        notice("Sign-in canceled.")
        start()
        tap("View one-time device code")
        review("One-time device code")
        assertTrue("The code should appear inside the explicit review",
            present(inReview and hasText("PAPER DEMO", substring = true)))
        confirm("Done")
        hidden("PAPER DEMO")
        val poll = "GET $path/palette/poll/paper-2"
        tap("Check sign-in", poll)
        notice("Waiting for approval. Complete sign-in, then check again.")
        row("Palette Cloud", "Signed out")
        tap("Check sign-in", poll)
        notice("Signed in to Palette Cloud.")
        row("Palette Cloud", "Signed in")
        row("Disconnect")
        tap("Sign out")
        review("Sign out of Palette Cloud?")
        confirm("Sign out", "DELETE $path/palette")
        notice("Signed out of Hermes.")
        row("Palette Cloud", "Signed out")
        back()
        row("Studio seat", "Inherited")
        row("Palette Cloud", "Signed out")
    }

    fun environmentValues() {
        val key = "PALETTE_API_KEY"
        val port = "STUDIO_PORT"
        fun concealed() {
            hidden("hidden-preview", "hidden-body", "hidden-detail", "fiction-palette", "fiction-replacement", "31577")
        }
        fun save(name: String, sample: String, verb: String = "Set") {
            tap("$verb value")
            review("$verb $name?")
            protectedField("New value", sample, "Save to Hermes", number = name == port)
            confirm("Save to Hermes", "PUT /api/env")
            notice("Saved $name on the gateway.", sample)
            row(name, "Configured")
            concealed()
        }
        tap("Keys")
        row("Provider keys · 1")
        row("Palette key", "Not set", "$key · Palette access. [private]")
        concealed()
        tap("Palette key")
        tap("Set value")
        review("Set $key?")
        protectedField("New value", "fiction-discard", "Save to Hermes")
        confirm("Cancel")
        row(key, "Not set")
        hidden("fiction-discard")
        save(key, "fiction-palette")
        row("Replace value")
        ui.onNode(page and hasText("Reveal", substring = true, ignoreCase = true)).assertDoesNotExist()
        // The unlocked fictional emulator must refuse display locally. Never prompt or
        // touch screen-lock settings when a test is run on a secured device.
        val context = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
        val lock = context.getSystemService(android.app.KeyguardManager::class.java)
        if (lock?.isDeviceSecure == false) {
            tap("Show value")
            notice("Set an Android screen lock to view a saved value.", "fiction-palette")
            concealed()
        }
        // A generic request must fail even on a writable, signed-in gateway.
        val gateway = ui.runOnIdle { ServiceGateway({ api }, api.profile) }
        val denial = runBlocking {
            runCatching { gateway.request("/api/env/reveal", "POST", obj("key" to key)) }.exceptionOrNull()
        }
        assertTrue("Expected a local reveal denial", denial is ServiceProblem)
        wire.verify()
        save(key, "fiction-replacement", "Replace")
        back()
        row("Palette key", "Configured")
        tap("Models")
        tap("Add a provider")
        tap("API key")
        tap("Other")
        row(port, "Not set")
        tap(port)
        save(port, "31577")
        back()
        tap("Providers")
        row(key, "Configured")
        concealed()
        tap(key)
        tap("Remove value")
        review("Remove $key?")
        confirm("Remove", "DELETE /api/env")
        notice("Removed the value.")
        row(key, "Not set")
        tap("Configured")
        row("Environment · 1")
        row(port, "Configured")
        concealed()
    }

    fun webhookDelivery() {
        val path = "/api/webhooks"
        fun create(direct: Boolean) {
            val name = if (direct) "ink-relay" else "ink-brief"
            tap("New webhook")
            row("Review webhook").assertIsNotEnabled()
            enter("Name", if (direct) "Ink Relay" else "Ink Brief")
            enter("Description (optional)", "Paper run")
            choose("Signature", "GitLab")
            enter("Events", "printed, packed, printed")
            choose("Send to", "Telegram")
            enter("Destination ID", "paper-42")
            if (direct) {
                flip("Direct delivery")
                row("Review webhook").assertIsNotEnabled()
                enter("Message", "Print ready.")
            } else {
                flip("Generate signing secret")
                enter("Skills (optional)", "ink-notes, ink-notes")
                toggle("Direct delivery").assertIsOff().assertIsNotEnabled()
                enter("Prompt (optional)", "Summarize the run.")
            }
            tap("Review webhook")
            review("Activate $name?")
            await(inReview and hasText("@default · printed, packed · Telegram · paper-42", substring = true))
            if (!direct) protectedField("Signing secret", "fiction-stamp", "Create and enable")
            confirm("Create and enable", "POST $path")
            if (direct) {
                await(inReview and hasText("Webhook created"))
                hidden("hidden-receipt")
                val registry = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                if (androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("fixtureClipboard") == "true"
                    && android.os.Build.VERSION.SDK_INT >= 28) {
                    val clipboard = registry.targetContext.getSystemService(android.content.ClipboardManager::class.java)
                    try {
                        confirm("Copy signing secret")
                        await(inReview and hasText("Signing secret copied."))
                        hidden("hidden-receipt")
                        ui.onNode(inReview and hasText("Copy signing secret")).assertDoesNotExist()
                        ui.runOnIdle {
                            val clip = checkNotNull(clipboard.primaryClip)
                            assertTrue(clip.getItemAt(0).text.toString() == "hidden-receipt")
                            assertTrue(clip.description.extras?.getBoolean("android.content.extra.IS_SENSITIVE") == true)
                        }
                    } finally {
                        ui.runOnIdle {
                            if (clipboard.primaryClip?.getItemAt(0)?.text?.toString() == "hidden-receipt") clipboard.clearPrimaryClip()
                        }
                    }
                }
                confirm("Done")
            }
            notice("Webhook created and enabled.", "fiction-stamp", "hidden-receipt")
            row(name, "On · Signed", "printed, packed · Telegram")
            hidden("fiction-stamp", "hidden-receipt")
            tap(name)
            row(name, "Paper run", "Signed · GitLab")
            toggle("Enabled").assertIsOn()
            row("Events", "printed, packed")
            row(if (direct) "Direct delivery" else "Bot response", "Telegram · paper-42")
            if (direct) row("Message", "Print ready.") else {
                row("Skills", "ink-notes")
                row("Prompt", "Summarize the run.")
            }
            hidden("fiction-stamp", "hidden-receipt")
        }
        row("No webhook routes yet.")
        // Skills and direct delivery are mutually exclusive in the Android editor.
        create(direct = false)
        back()
        create(direct = true)
        flip("Enabled")
        review("Disable ink-relay?")
        confirm("Disable", "PUT $path/ink-relay/enabled")
        notice("Webhook disabled.")
        toggle("Enabled").assertIsOff()
        tap("Delete webhook")
        review("Delete ink-relay?")
        confirm("Delete", "DELETE $path/ink-relay")
        notice("Webhook deleted.")
        row("Routes · 1")
        row("ink-brief", "On · Signed")
        hidden("fiction-stamp", "hidden-receipt")
    }
}

internal fun fillProtectedSample(label: String, sample: String, number: Boolean = false) {
    // During successive reviews the Activity can remain Espresso's default
    // root after focus has moved to the dialog. Only the window containing
    // this particular protected field can receive the fixture input.
    val field = ViewMatchers.withContentDescription(label)
    val windowWithField = RootMatchers.withDecorView(ViewMatchers.hasDescendant(field))
    Espresso.onView(field).inRoot(windowWithField).perform(object : ViewAction {
        override fun getConstraints() = ViewMatchers.isAssignableFrom(EditText::class.java)
        override fun getDescription() = "Fill the protected fixture field"
        override fun perform(controller: UiController, view: View) {
            val input = view as EditText
            val window = input.rootView.layoutParams as WindowManager.LayoutParams
            assertTrue(window.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
            assertTrue(input.isEnabled && input.text.isNullOrEmpty())
            assertFalse(input.isSaveEnabled)
            assertEquals(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS, input.importantForAutofill)
            assertTrue(input.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0)
            if (number) {
                assertEquals(android.text.InputType.TYPE_CLASS_NUMBER, input.inputType and android.text.InputType.TYPE_MASK_CLASS)
                input.setText(sample)
                assertTrue(input.text.toString() == sample)
            } else {
                val transform = checkNotNull(input.transformationMethod)
                assertTrue(transform is PasswordTransformationMethod)
                input.setText(sample)
                val masked = checkNotNull(transform.getTransformation(input.text, input))
                assertTrue(masked.length == sample.length && masked.none { it.isLetterOrDigit() })
            }
        }
    })
}

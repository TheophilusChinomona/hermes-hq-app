package com.hqbot.android

import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.hqbot.android.browserprefs.BrowserSettingsPage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** A live-shaped, entirely in-memory provider. It has no ability to open a browser. */
class BrowserChoiceDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()
    private val api = ChoiceFixture()

    private fun await(match: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            ui.waitUntil(10_000) { ui.onAllNodes(match).fetchSemanticsNodes().size == 1 }
        } catch (failure: ComposeTimeoutException) {
            throw AssertionError("Missing unique browser control: " + match.description, failure)
        }
        return ui.onNode(match)
    }
    private fun begin() {
        ui.setContent { MaterialTheme { BrowserSettingsPage(api, {}) } }
        await(hasTestTag("browser.PROFILE"))
    }
    private fun row(label: String, value: String? = null): SemanticsNodeInteraction =
        await(if (value == null) hasText(label) else hasText(label) and hasText(value))
            .performScrollTo().assertIsDisplayed()
    private fun tap(label: String) = await(hasText(label) and hasClickAction() and isEnabled())
        .performScrollTo().assertIsDisplayed().performClick()
    private fun answer(label: String) = await(hasText(label) and hasAnyAncestor(isDialog()) and isEnabled())
        .assertIsDisplayed().performClick()

    @Test fun m56WindowAndChoiceNeedMatchingReadbackAndNeverAlterAnotherBot() {
        api.copy = true
        begin()
        row("Copy of a Chrome profile")
        tap("Show as normal Chrome")
        answer("Cancel")
        assertTrue(api.calls.isEmpty())
        tap("Show as normal Chrome")
        answer("Show window")
        row("Show as normal Chrome", "On")
        tap("Use its own profile")
        answer("Use own browser")
        row("Its own profile")
        assertEquals(listOf("ivy/window", "ivy/own"), api.calls)
        tap("For this Bot")
        answer("Use cloud")
        row("For this Bot", "Selected")
        assertEquals(setOf("ivy"), api.hosted)
        tap("Return to previous browser")
        answer("Leave cloud")
        row("For this Bot", "Not selected")
        assertTrue(api.hosted.isEmpty())
        assertEquals(listOf("ivy/window", "ivy/own", "ivy/cloud", "ivy/own"), api.calls)
    }

    @Test fun m56DecliningOrChangingManagementAndOldPluginsBlockAWrite() {
        api.external = true
        begin()
        row("Externally managed browser")
        tap("Let HQ manage the browser")
        answer("Cancel")
        tap("Let HQ manage the browser")
        api.external = false
        answer("Let HQ manage")
        row("Its own profile")
        await(hasText("Settings changed before saving.", substring = true))
        assertTrue(api.calls.isEmpty())
        api.older = true
        ui.onNodeWithContentDescription("Refresh browser settings").performClick()
        await(hasText("Update the HQ browser add-on", substring = true) and hasAnyAncestor(hasTestTag("browser.PROFILE")))
        ui.onNodeWithText("Let HQ manage the browser").assertDoesNotExist()
        ui.onNodeWithText("Show as normal Chrome").assertDoesNotExist()
        assertTrue(api.calls.isEmpty())
    }

    @Test fun s38AccountDefaultSkipsOneBotSupportsAnExceptionAndDisconnects() {
        api.configured = false
        begin()
        tap("Connect Browser Use Cloud")
        val setup = hasText("Verify and connect") and hasAnyAncestor(isDialog())
        await(setup).assertIsNotEnabled()
        fillProtectedSample("Browser Use API key", "fictional-maple-field")
        answer("Verify and connect")
        row("Gateway account", "Configured")
        tap("Use for all Bots")
        answer("Use for all")
        row("Skipped Bots", "@herald")
        assertEquals(setOf("ivy", "default"), api.hosted)
        row("Use for all Bots", "On")
        tap("Return to previous browser")
        answer("Leave cloud")
        row("For this Bot", "Separate choice")
        assertEquals(setOf("default"), api.hosted)
        tap("Use for all Bots")
        answer("Return Bots")
        row("Use for all Bots", "Off")
        assertTrue(api.hosted.isEmpty())
        tap("Remove cloud key")
        answer("Remove key")
        row("Gateway account", "Setup needed")
        assertEquals(listOf("connect", "all", "ivy/own", "none", "forget"), api.calls)
        assertFalse(api.configured)
    }

    @Test fun s37ReadOnlyConnectionsKeepBrowserStatusWithoutChanges() {
        api.readOnly = true
        begin()
        row("Read-only gateway")
        row("For this Bot", "Not selected").assertHasNoClickAction()
        row("Show as normal Chrome", "Off").assertHasNoClickAction()
        row("Use for all Bots", "Off").assertHasNoClickAction()
        ui.onNodeWithText("Remove cloud key").assertDoesNotExist()
        assertTrue(api.calls.isEmpty())
    }

    @Test fun s38MissingReadbackIsUncertainAndDoesNotResubmit() {
        api.unconfirmed = true
        begin()
        tap("For this Bot")
        answer("Use cloud")
        await(hasText("couldn’t confirm the change", substring = true))
        assertEquals(listOf("ivy/cloud"), api.calls)
        ui.onNodeWithContentDescription("Refresh browser settings").performClick()
        row("For this Bot", "Selected")
        assertEquals(listOf("ivy/cloud"), api.calls)
    }
}

private class ChoiceFixture : HqApi {
    override val demo = false
    override val accountId = "studio"
    override val profile = "ivy"
    override val profiles = listOf("default", "ivy", "herald")
    override var readOnly = false
    @Volatile var configured = true
    @Volatile var copy = false
    @Volatile var external = false
    @Volatile var older = false
    @Volatile var unconfirmed = false
    private var normal = false
    private var everyone = false
    var hosted = emptySet<String>()
    val calls = CopyOnWriteArrayList<String>()
    private val base = "/api/plugins/hermes-hq-browser"
    private fun choice() = obj("profile" to profile, "schema" to "hermes-hq-browser.choice.v1",
        "changeable" to (!external && profile !in hosted), "can_take_over" to external,
        "blocked" to when { external -> "external"; profile in hosted -> "cloud"; else -> null },
        "mode" to when { profile in hosted -> "cloud"; copy -> "copy"; else -> "own" },
        "window" to if (normal) "normal" else "hidden")
    private fun account() = obj("schema" to "hermes-hq-browser.cloud.v1",
        "all" to everyone, "key_set" to configured)

    @Synchronized private fun handle(path: String, method: String, body: JSONObject?, owner: String): JSONObject {
        val global = path == "$base/cloud" || path == "$base/health"
        check(owner == (if (global) "default" else profile))
        if (method == "GET") return when (path) {
            "/api/config" -> obj("browser" to obj("use_real_profile" to false, "allow_private_urls" to false))
            "/api/config/schema", "/api/status" -> obj()
            "$base/health" -> obj("protocol" to if (older) 2 else 3, "installed" to true,
                "features" to obj("control" to true, "choice" to true, "cloud" to true, "cloud_all" to true))
            "$base/choice" -> choice()
            "$base/cloud" -> account()
            else -> error("Unexpected read")
        }
        check(!readOnly && !older && method == "POST" && body != null)
        if (path == "$base/choice") {
            check(body.getString("profile") == profile && body.length() == 2)
            when {
                body.has("window") -> {
                    check(body.getString("window") == "normal")
                    normal = true
                    calls.add("ivy/window")
                }
                body.getString("mode") == "cloud" -> {
                    check(configured)
                    hosted = hosted + profile
                    calls.add("ivy/cloud")
                }
                else -> {
                    check(body.getString("mode") == "own")
                    copy = false
                    hosted = hosted - profile
                    calls.add("ivy/own")
                }
            }
            if (unconfirmed) throw java.io.IOException("Lost response")
            return choice()
        }
        check(path == "$base/cloud" && body.length() == 1)
        if (body.has("key")) {
            val input = body.getString("key")
            check(input == if (configured) "" else "fictional-maple-field")
            configured = input.isNotEmpty()
            calls.add(if (configured) "connect" else "forget")
            return account()
        }
        everyone = body.getBoolean("all")
        hosted = if (everyone) setOf("default", "ivy") else emptySet()
        calls.add(if (everyone) "all" else "none")
        return account().put("skipped", if (everyone) JSONArray().put("herald") else JSONArray())
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) =
        handle(path, method, body, profile)
    override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("No RPC")
    override suspend fun download(path: String, profile: String): ByteArray = error("No download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = error("No upload")
}

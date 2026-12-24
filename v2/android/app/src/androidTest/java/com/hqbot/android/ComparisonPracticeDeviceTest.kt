@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.hqbot.android

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.hqbot.android.compare.ComparisonChatCard
import com.hqbot.android.compare.ComparisonPage
import com.hqbot.android.compare.ComparisonSamples
import com.hqbot.android.compare.rememberComparisonSession
import com.hqbot.android.compare.PaymentGuidance
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** No host, socket, navigation, browser callback, payment service or actual order. */
class ComparisonPracticeDeviceTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()
    private val sample = object : HqApi {
        override val accountId = "sample"
        override val profile = "Ivy"
        override val profiles = listOf(profile)
        override val demo = true
        override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
            error("Unexpected sample request")
        override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("Unexpected sample RPC")
        override suspend fun download(path: String, profile: String): ByteArray = error("Unexpected sample download")
        override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
            error("Unexpected sample upload")
    }

    private fun tag(name: String) = ui.onNodeWithTag(name)
    private fun tap(name: String) = tag(name).performScrollTo().assertIsDisplayed().performClick()
    private fun cancel() = ui.onNode(hasAnyAncestor(hasTestTag("comparison.confirm")) and hasText("Cancel"))
        .assertIsDisplayed().performClick()

    @Test fun providerRehearsalRequiresFreshConsentAndResetAllowsAnIndependentDecline() {
        ui.setContent { MaterialTheme { ComparisonPage("orders", sample) { error("Unexpected composer insertion") } } }
        tap("orders.sample.3")
        fun review() {
            tap("orders.order")
            tap("comparison.direct")
            tag("comparison.openProvider").performScrollTo().assertIsOff()
            tag("comparison.confirmSend").assertIsNotEnabled()
            ui.onAllNodes(hasText("fictional_demo", substring = true), useUnmergedTree = true).assertCountEquals(0)
            tap("comparison.openProvider")
            tag("comparison.confirmSend").assertIsEnabled().assertTextEquals("Try it")
        }
        review()
        ui.captureSample(ui.activity, "provider-review") { assertTrue(sample.demo) }
        cancel()
        tag("orders.status").assertTextEquals("Pending review")
        review()
        tag("comparison.confirmSend").performSemanticsAction(SemanticsActions.OnClick) { confirm ->
            confirm()
            confirm()
        }
        tag("orders.status").assertTextEquals("Sample approval with Link.")
        tag("orders.order").assertDoesNotExist()
        tag("orders.cancel").assertDoesNotExist()
        tap("comparison.resetSample")
        tap("orders.cancel")
        tap("comparison.direct")
        tag("comparison.openProvider").assertDoesNotExist()
        tag("comparison.confirmSend").assertIsEnabled().performClick()
        tag("orders.status").assertTextEquals("Sample order declined.")
        tap("comparison.resetSample")
        tag("orders.status").assertTextEquals("Pending review")
    }

    @Test fun inlineFlightQuestionAndTwoSwitchesUseOnlyTheLatestConfirmedSelection() {
        ui.setContent {
            MaterialTheme {
                val card = remember { ComparisonSamples.card("flights", System.currentTimeMillis()) }
                val session = rememberComparisonSession(sample, "fictional", listOf(card))
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ComparisonChatCard(card, session, onDraft = { error("Unexpected draft") })
                }
            }
        }
        tap("flights.suggestion.0")
        tap("comparison.direct")
        tag("comparison.exactMessage").assertTextEquals("Compare checked bag costs")
        tag("comparison.confirmSend").performClick()
        tag("flights.suggestion.0").assertDoesNotExist()
        tap("comparison.resetSample")
        tag("flights.suggestion.0").assertExists()
        for (index in 0..2) {
            tap("flights.item.$index")
            tap("flights.book")
            tap("comparison.direct")
            val exact = tag("comparison.exactMessage")
            if (index == 1) exact.assertTextContains("Instead of the Example Air QXA → QXB (08:15 – 13:30)", substring = true)
            if (index == 2) exact.assertTextContains("Instead of the Fable Wings QXA → QXB (09:40 – 13:10)", substring = true)
            tag("comparison.confirmSend").performClick()
            tag("flights.book").assertDoesNotExist()
            tag("comparison.close").performClick()
            tag("flights.item.$index").assertTextContains("Sample booking selected")
        }
        tag("flights.suggestion.0").assertDoesNotExist()
    }

    @Test fun aDeclinedSampleInsertionKeepsTheOriginalDraftRouteAvailable() {
        var attempts = 0
        ui.setContent {
            MaterialTheme {
                ComparisonPage("orders", sample) { words ->
                    assertTrue(words.startsWith("Fictional example only."))
                    assertFalse(words.contains("https:"))
                    assertFalse(words.contains("[Hermes HQ"))
                    ++attempts == 2
                }
            }
        }
        tap("orders.order")
        tag("comparison.addDraft").performClick()
        ui.onNodeWithText("Review again").assertIsDisplayed()
        ui.onNodeWithText("Close").performClick()
        tag("orders.status").assertTextEquals("Pending review")
        tap("orders.order")
        tag("comparison.addDraft").performClick()
        tag("orders.status").assertTextEquals("Order request drafted. No decision has been sent.")
        tag("comparison.resetSample").assertDoesNotExist()
        ui.runOnIdle { assertEquals(2, attempts) }
    }

    @Test fun aSetupQuestionIsAcknowledgedOnlyByTheOwningComposer() {
        var complete: (() -> Unit)? = null
        ui.setContent {
            MaterialTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    PaymentGuidance(sample) { _, inserted -> complete = inserted; true }
                }
            }
        }
        tap("payments.link.help")
        tag("comparison.addDraft").performClick()
        val added = "Added to your draft. Nothing was sent."
        ui.onNodeWithText(added).assertDoesNotExist()
        tag("payments.link.help").assertExists()
        ui.runOnIdle { requireNotNull(complete).invoke() }
        ui.onNodeWithText(added).assertExists()
        tag("payments.link.help").assertDoesNotExist()
    }
}

package com.hqbot.android.support

import java.net.URI
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SupportReportTest {
    private val live = SupportReport.snapshot("2.0.3-beta.1", 42, "hermes", true, 26)
    private val all = ReportField.entries.toSet()

    @Test fun everySelectionIncludesOnlyItsReviewedFields() {
        val expected = mapOf(
            ReportField.Version to "2.0.3-beta.1",
            ReportField.BuildNumber to 42,
            ReportField.AndroidApi to 26,
            ReportField.Engine to "Hermes",
            ReportField.Connection to true,
        )
        assertEquals(all, expected.keys)
        assertNull(live.preview(emptySet()))
        for (mask in 1 until (1 shl all.size)) {
            val selected = all.filter { (mask and (1 shl it.ordinal)) != 0 }.toSet()
            val preview = requireNotNull(live.preview(selected))
            val json = JSONObject(preview)
            assertEquals(selected.map { it.key }.toSet(), json.keys().asSequence().toSet())
            for (field in selected) assertEquals(expected.getValue(field), json.get(field.key))
            assertEquals(preview, live.preview(selected.reversed().toSet()))
        }
    }

    @Test fun displayAndPreviewAgreeEvenWhenDisconnected() {
        val report = SupportReport.snapshot("2.0", 7, "OpenClaw", false, 35)
        assertEquals("Not connected", report.display(ReportField.Connection))
        assertEquals("OpenClaw", report.display(ReportField.Engine))
        val output = JSONObject(requireNotNull(report.preview(all)))
        assertFalse(output.getBoolean("gatewayConnected"))
        assertEquals("OpenClaw", output.getString("engine"))
        assertEquals(35, output.getInt("androidApi"))
        assertEquals("Connected", live.display(ReportField.Connection))
    }

    @Test fun unrecognizedMetadataIsUnavailableAndCannotBeSelectedOrEchoed() {
        val unknown = setOf(ReportField.Version, ReportField.Engine, ReportField.BuildNumber, ReportField.AndroidApi)
        for (input in listOf("", "gateway.example.invalid", "192.0.2.23", "2.0+local",
            "2.0.0\naccount", "2.0-debug-user", "hermes@example.invalid", "v".repeat(500))) {
            val report = SupportReport.snapshot(input, 0, input, false, -1)
            for (field in unknown) assertNull(report.display(field))
            assertNull(report.preview(unknown))
            val output = JSONObject(requireNotNull(report.preview(all)))
            assertEquals(setOf("gatewayConnected"), output.keys().asSequence().toSet())
        }
    }

    @Test fun stepsRequireAnExplicitChoiceAndCanBeRemovedWithoutLosingOtherFields() {
        val fields = setOf(ReportField.AndroidApi)
        val before = requireNotNull(live.preview(fields))
        assertFalse(JSONObject(before).has("steps"))
        val mixed = JSONObject(requireNotNull(live.preview(fields, " Open  chat.\nTap Send.\tNo reply. ")))
        assertEquals(SAMPLE_STEPS, mixed.getString("steps"))
        assertEquals(2, mixed.length())
        assertEquals(before, live.preview(fields, null))
        val justSteps = JSONObject(requireNotNull(live.preview(emptySet(), "Open Settings. App closes.")))
        assertEquals(setOf("steps"), justSteps.keys().asSequence().toSet())
    }

    @Test fun unsafeOrIncompleteTextBlocksTheWholeReportInsteadOfExportingFragments() {
        for (input in listOf(
            "", "\n  ", "Open chat. https://example.invalid/path", "Open chat. user@example.invalid",
            "Open 192.0.2.42", "Open chat.local", "Open chat. PrivateName", "Open chat.\u202E Send",
            "Tap Send.\u0000", "Open chat. token=fictional", "Open chat.\nmessage: hello", "Open ".repeat(50),
        )) {
            assertNull(cleanSteps(input))
            assertNull(live.preview(all, input))
        }
        assertEquals("Open chat. Tap Send. No reply.", cleanSteps(SAMPLE_STEPS))
        val problem = requireNotNull(stepProblem("Open chat. PrivateName"))
        assertTrue(problem.contains("3"))
        assertFalse(problem.contains("PrivateName"))
        val limit = "Open chat. ".repeat(21) + "Tap send."
        assertEquals(STEP_LIMIT, limit.length)
        assertEquals(limit, cleanSteps(limit))
        assertNull(cleanSteps("$limit "))
    }

    @Test fun demoPreviewHasOnlyFictionalValuesAndIgnoresTypedText() {
        val example = SupportReport.example()
        assertTrue(example.demo)
        assertNull(example.preview(emptySet()))
        val json = JSONObject(requireNotNull(example.preview(all, "Never include this")))
        assertTrue(json.getBoolean("demo"))
        assertEquals("2.0-demo", json.getString("appVersion"))
        assertEquals(1, json.getInt("build"))
        assertEquals(35, json.getInt("androidApi"))
        assertEquals("Hermes", json.getString("engine"))
        assertFalse(json.getBoolean("gatewayConnected"))
        assertEquals(SAMPLE_STEPS, json.getString("steps"))
        assertFalse(live.demo)
    }

    @Test fun supportLinksAreFixedPublicDestinationsWithNoReportOrRecipient() {
        assertEquals(setOf(
            "https://gethermeshq.com/support", "https://discord.gg/KP9cDXD6ET",
            "https://gethermeshq.com/privacy", "https://gethermeshq.com",
        ), SupportLink.entries.map { it.url }.toSet())
        SupportLink.entries.forEach { link ->
            val uri = URI(link.url)
            assertEquals("https", uri.scheme)
            assertNull(uri.rawQuery)
            assertNull(uri.userInfo)
            assertNull(uri.rawFragment)
        }
    }

    @Test fun troubleshootingHasOneOwnerPerProblem() {
        val routes = troubleshootingTips.map { it.route }
        assertEquals(routes.size, routes.distinct().size)
        assertEquals(setOf("gateway", "chat", "models", "notifications", "voice", "device-access",
            "appearance", "sync", "backup-reset"), routes.toSet())
    }
}

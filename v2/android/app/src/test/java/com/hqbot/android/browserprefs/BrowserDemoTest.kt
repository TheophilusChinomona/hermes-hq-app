package com.hqbot.android.browserprefs

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserDemoTest {
    private val demo = BrowserDemo { 1_800_000_000L }

    @Test fun eachFictionalBotHasADistinctProfileAndTheHostSelectionIsHonored() = runBlocking {
        assertEquals("Otto", BrowserDemo.initialBot("default"))
        assertEquals("Ivy", BrowserDemo.initialBot("ivy"))
        assertEquals(
            listOf(BrowserKind.OWN, BrowserKind.COPY, BrowserKind.NO_BROWSER, BrowserKind.CLOUD, BrowserKind.REAL),
            BrowserDemo.bots.map { demo.read(it).choice?.kind },
        )
        assertFalse(demo.read("Herald").demoOptions().contains(DemoEdit.CLOUD))
        assertTrue(BrowserConflict.NO_LOCAL_ROUTE in demo.read("Wren").conflicts())
        assertTrue(BrowserConflict.NO_PROFILE in demo.read("Juno").conflicts())
    }

    @Test fun reviewingAndDecliningManagementDoesNotChangeABot() = runBlocking {
        val before = demo.read("Juno")
        val review = checkNotNull(before.review(DemoEdit.TRANSFER, demo = true))
        assertTrue(review.body.contains("Juno"))
        assertEquals(before, demo.read("Juno"))
        assertNull(before.review(DemoEdit.TRANSFER, demo = false))
        val after = demo.preview(before, DemoEdit.TRANSFER)
        assertEquals(BrowserKind.OWN, after.report?.choice?.kind)
        assertEquals(false, after.report?.policy?.realProfile)
        assertEquals(SaveStatus.CHANGED, demo.preview(before, DemoEdit.TRANSFER).status)
    }

    @Test fun resolvingAnOverrideAndStoppingProfileUseNeverTransfersManagementAutomatically() = runBlocking {
        val otto = demo.read("Otto")
        assertTrue(BrowserConflict.HQ_ADDRESS in otto.conflicts())
        val resolved = checkNotNull(demo.preview(otto, DemoEdit.RESOLVE_OVERRIDE).report)
        assertEquals(BrowserKind.REAL, resolved.choice?.kind)
        assertFalse(BrowserConflict.HQ_ADDRESS in resolved.conflicts())
        val stopped = checkNotNull(demo.save(resolved, Restriction.STOP_REAL_PROFILE).report)
        assertEquals(false, stopped.policy?.realProfile)
        assertEquals(BrowserKind.RELEASED, stopped.choice?.kind)
        assertFalse(stopped.permits(Restriction.STOP_REAL_PROFILE))
        assertEquals(BrowserKind.COPY, demo.read("Ivy").choice?.kind)
    }

    @Test fun privateAddressReviewChangesOnlyTheBrowserAndCannotBeReused() = runBlocking {
        val otto = demo.read("Otto")
        assertTrue(BrowserConflict.BROWSER_EXCEPTION in otto.conflicts())
        val after = checkNotNull(demo.save(otto, Restriction.RESTRICT_PRIVATE_URLS).report)
        assertEquals(otto.policy?.copy(privateUrls = false), after.policy)
        assertTrue(BrowserConflict.HQ_ADDRESS in after.conflicts())
        assertFalse(BrowserConflict.BROWSER_EXCEPTION in after.conflicts())
        assertEquals(SaveStatus.CHANGED, demo.save(otto, Restriction.RESTRICT_PRIVATE_URLS).status)
    }

    @Test fun refreshWindowAndOwnChoiceStayWithTheSelectedBot() = runBlocking {
        val ivy = demo.read("Ivy")
        val wren = demo.read("Wren")
        val fresh = checkNotNull(demo.preview(ivy, DemoEdit.REFRESH_COPY).report)
        assertEquals(1_800_000_000L, fresh.choice?.copiedAt)
        val hidden = checkNotNull(demo.preview(fresh, DemoEdit.WINDOW).report)
        assertEquals(false, hidden.choice?.normalWindow)
        val own = checkNotNull(demo.preview(hidden, DemoEdit.OWN).report)
        assertEquals(BrowserKind.OWN, own.choice?.kind)
        assertNull(own.choice?.copiedAt)
        assertEquals(wren, demo.read("Wren"))
    }

    @Test fun cloudScopeShowsSkippedBotsSupportsAnExceptionAndReturnsAllCloudBots() = runBlocking {
        val changed = checkNotNull(demo.preview(demo.read("Otto"), DemoEdit.ALL_ON).report)
        assertEquals(true, changed.cloud?.all)
        assertEquals(listOf("Herald", "Juno"), changed.cloud?.skipped)
        assertEquals(BrowserKind.CLOUD, changed.choice?.kind)
        assertEquals(BrowserKind.CLOUD, demo.read("Ivy").choice?.kind)
        assertEquals(BrowserKind.NO_BROWSER, demo.read("Herald").choice?.kind)
        assertEquals(BrowserKind.REAL, demo.read("Juno").choice?.kind)
        val separate = checkNotNull(demo.preview(demo.read("Ivy"), DemoEdit.OWN).report)
        assertEquals(true, separate.cloud?.all)
        assertEquals(BrowserKind.OWN, separate.choice?.kind)
        assertEquals(BrowserKind.CLOUD, demo.read("Otto").choice?.kind)
        val reverted = checkNotNull(demo.preview(separate, DemoEdit.ALL_OFF).report)
        assertEquals(false, reverted.cloud?.all)
        assertEquals(emptyList<String>(), reverted.cloud?.skipped)
        assertTrue(BrowserDemo.bots.none { demo.read(it).choice?.kind == BrowserKind.CLOUD })
    }

    @Test fun olderAddOnHidesFeaturesWithoutErasingTheirDataAndResetIsPageLocal() = runBlocking {
        val original = demo.read("Ivy")
        demo.preview(original, DemoEdit.OLDER_ADD_ON)
        val older = demo.read("Ivy")
        assertNull(older.choice)
        assertNull(older.cloud)
        assertEquals(original.policy, older.policy)
        assertEquals(setOf(DemoEdit.CURRENT_ADD_ON, DemoEdit.RESET), older.demoOptions())
        demo.preview(older, DemoEdit.CURRENT_ADD_ON)
        assertEquals(original, demo.read("Ivy"))
        demo.preview(original, DemoEdit.CLOUD)
        val newPage = BrowserDemo { 1_800_000_000L }
        assertEquals(original, newPage.read("Ivy"))
        demo.preview(demo.read("Wren"), DemoEdit.RESET)
        assertEquals(original, demo.read("Ivy"))
    }

    @Test fun searchFindsNativeLabelsTechnicalAliasesAndConflictsWithoutChangingSelection() = runBlocking {
        val before = demo.read("Otto")
        val sections = before.sections(demo = true)
        assertEquals(sections, sections.matching("  "))
        assertTrue(sections.matching("browser.use_real_profile").flatMap { it.rows }
            .any { it.edit == Restriction.STOP_REAL_PROFILE })
        assertTrue(sections.matching("PRIVATE urls").any { it.group == BrowserGroup.NETWORK })
        assertTrue(sections.matching("account setup").any { it.group == BrowserGroup.CLOUD })
        assertTrue(sections.matching("cdp").flatMap { it.rows }.any { it.warning })
        assertTrue(sections.matching("unrelated").isEmpty())
        assertEquals(before, demo.read("Otto"))
    }

    @Test fun realAccountRowsNeverOfferASimulationOrAnUnreviewedEdit() = runBlocking {
        for (bot in BrowserDemo.bots) {
            val report = demo.read(bot)
            val realRows = report.sections(demo = false)
            assertFalse(realRows.any { it.group == BrowserGroup.DEMO })
            for (edit in realRows.flatMap { it.rows }.mapNotNull { it.edit }) {
                assertTrue(edit is Restriction || edit is BrowserAction && report.allows(edit))
                assertNotNull(report.review(edit, demo = false))
            }
            for (edit in DemoEdit.entries) assertNull(report.review(edit, demo = false))
            val shown = report.sections(demo = true).flatMap { it.rows }.mapNotNull { it.edit }
            assertEquals(report.demoOptions(), shown.filterIsInstance<DemoEdit>().toSet())
        }
    }
}

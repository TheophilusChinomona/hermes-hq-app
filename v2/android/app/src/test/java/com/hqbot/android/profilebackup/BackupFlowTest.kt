package com.hqbot.android.profilebackup

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class BackupFlowTest {
    private fun BackupFlow.confirmation() = screen.value as BackupScreen.Confirm
    private fun BackupFlow.notice() = checkNotNull((screen.value as BackupScreen.Home).status)
    private fun BackupFlow.pick(launch: () -> Unit = {}): BackupScreen.Picker {
        val request = screen.value as BackupScreen.Picker
        launchPicker(request, launch)
        return request
    }

    @Test fun demoCopiesAreInteractiveIsolatedAndNeverOpenTheDocumentPicker() = runTest {
        val demo = FictionalBackups()
        assertEquals(listOf("Otto", "Ivy", "Wren", "Herald", "Juno"), fictionalBots.values.toList())
        val styles = mutableSetOf<String>()
        for (id in fictionalBots.keys) {
            val flow = BackupFlow(demoStore(demo, id), demo, this)
            flow.start(Operation.Export)
            advanceUntilIdle()
            val choose = flow.screen.value as BackupScreen.Select
            assertTrue(choose.fields.isEmpty())
            flow.reviewExport()
            assertTrue(flow.screen.value is BackupScreen.Select)
            flow.select(setOf(Setting.Personality, Setting.Steps))
            flow.reviewExport()
            assertEquals(2, flow.confirmation().rows.size)
            flow.back()
            assertEquals(2, (flow.screen.value as BackupScreen.Select).fields.size)
            flow.select(setOf(Setting.Personality))
            flow.reviewExport()
            flow.commit()
            advanceUntilIdle()
            assertFalse(flow.notice().error)
            val copy = decodeSettings(demo.open(Example.Saved))
            assertEquals(setOf(Setting.Personality), copy.values.keys)
            styles += (copy.values.getValue(Setting.Personality) as PortableValue.Choice).name
            flow.dispose()
        }
        assertEquals(5, styles.size)
        val otto = BackupFlow(demoStore(demo), demo, this)
        otto.start(Operation.Import)
        assertEquals(BackupScreen.Examples, otto.screen.value)
        otto.chooseExample(Example.Saved)
        advanceUntilIdle()
        assertEquals(setOf(Setting.Personality), otto.confirmation().fields)
        otto.commit()
        advanceUntilIdle()
        assertFalse(otto.notice().error)
        val ivy = demoStore(demo, "ivy").prepare(Operation.Export)
        assertEquals(PortableValue.Choice("creative"), ivy.rows.single { it.setting == Setting.Personality }.after)
        assertFalse(FictionalBackups().hasCopy)
    }

    @Test fun clearApprovalAndCancellationAreLocalToTheSpecificSelection() = runTest {
        val demo = FictionalBackups()
        val flow = BackupFlow(demoStore(demo), demo, this)
        flow.start(Operation.Import)
        flow.chooseExample(Example.Clear)
        advanceUntilIdle()
        assertTrue(flow.confirmation().needsAccess)
        assertTrue(flow.confirmation().needsRemoval)
        flow.approve(Consent(access = true))
        flow.commit()
        assertFalse(flow.confirmation().ready)
        flow.approve(Consent(access = true, remove = true))
        assertTrue(flow.confirmation().ready)
        val old = flow.confirmation()
        flow.select(setOf(Setting.Personality))
        flow.approve(allApprovals, old)
        flow.commit(old)
        assertEquals(Consent(), flow.confirmation().consent)
        assertFalse(flow.confirmation().needsRemoval)
        flow.select(setOf(Setting.Personality, Setting.Tools))
        assertFalse(flow.confirmation().ready)
        flow.approve(allApprovals)
        flow.cancel()
        flow.commit()
        assertTrue(flow.notice().text.contains("Canceled"))
        flow.start(Operation.Import)
        flow.chooseExample(Example.Clear)
        advanceUntilIdle()
        assertEquals(Consent(), flow.confirmation().consent)
        assertEquals(3, flow.confirmation().rows.single { it.setting == Setting.Tools }.removed.size)
        flow.approve(allApprovals)
        flow.commit()
        flow.commit()
        advanceUntilIdle()
        assertFalse(flow.notice().error)
        flow.start(Operation.Reset)
        advanceUntilIdle()
        val restore = flow.confirmation()
        assertTrue(restore.resetting)
        assertFalse(restore.needsRemoval)
        assertTrue(restore.needsAccess)
        assertEquals(PortableValue.Groups(emptyList()), restore.rows.single { it.setting == Setting.Tools }.before)
        flow.approve(Consent(access = true))
        flow.commit()
        assertFalse(flow.confirmation().ready)
        flow.approve(Consent(access = true, reset = true))
        flow.commit()
        advanceUntilIdle()
        assertFalse(flow.notice().error)
        flow.start(Operation.Reset)
        advanceUntilIdle()
        assertTrue(flow.notice().text.contains("already match"))
    }

    @Test fun fictionalRejectionsConflictsPartialAndLostConfirmationsAreRecoverable() = runTest {
        for (outcome in Outcome.entries.filterNot { it == Outcome.Normal }) {
            val demo = FictionalBackups()
            val flow = BackupFlow(demoStore(demo, "herald"), demo, this)
            flow.start(Operation.Import)
            flow.chooseExample(Example.Update)
            advanceUntilIdle()
            flow.simulate(outcome)
            flow.commit()
            advanceUntilIdle()
            assertTrue(flow.notice().error)
            val expected = when (outcome) {
                Outcome.Conflict -> Problem.Stale.message
                Outcome.Partial -> "Only part"
                Outcome.Rejected -> Problem.Rejected.message
                Outcome.Unconfirmed -> Problem.Unconfirmed.message
                else -> error("no simulation")
            }
            assertTrue(flow.notice().text.contains(expected))
            assertEquals(Outcome.Normal, demo.next)
            flow.start(Operation.Import)
            flow.chooseExample(Example.Update)
            advanceUntilIdle()
            when (outcome) {
                Outcome.Partial -> assertEquals(1, flow.confirmation().fields.size)
                Outcome.Unconfirmed -> assertTrue(flow.notice().text.contains("matches"))
                else -> assertEquals(2, flow.confirmation().fields.size)
            }
        }
    }

    @Test fun demoRejectsInvalidFilesAndAcceptsCancellationBeforeReading() = runTest {
        val demo = FictionalBackups()
        val flow = BackupFlow(demoStore(demo, "juno"), demo, this)
        flow.start(Operation.Import)
        flow.back()
        flow.chooseExample(Example.Update)
        assertTrue(flow.screen.value is BackupScreen.Home)
        flow.start(Operation.Import)
        flow.chooseExample(Example.Invalid)
        advanceUntilIdle()
        assertEquals(Problem.InvalidFile.message, flow.notice().text)
        flow.start(Operation.Import)
        flow.chooseExample(Example.Fewer)
        advanceUntilIdle()
        assertTrue(flow.confirmation().needsRemoval)
        flow.back()
        assertFalse(demo.hasCopy)
    }

    @Test fun pickerCancellationLateResultsAndDuplicateCallbacksDoNotWrite() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        var launches = 0
        var reads = 0
        flow.start(Operation.Import)
        val canceled = flow.pick { launches++ }
        flow.launchPicker(canceled) { launches++ }
        flow.start(Operation.Import)
        assertEquals(1, launches)
        flow.pickedFile(canceled, null)
        flow.pickedFile(canceled) { reads++; changeTwo }
        assertEquals(0, reads)
        assertTrue(gateway.calls.isEmpty())
        flow.start(Operation.Import)
        val second = flow.pick { launches++ }
        flow.pickedFile(canceled) { reads++; error("stale picker result") }
        flow.pickedFile(second) { reads++; changeTwo }
        flow.pickedFile(second) { reads++; changeTwo }
        advanceUntilIdle()
        assertEquals(1, reads)
        assertTrue(gateway.writes.isEmpty())
        flow.approve(allApprovals)
        flow.cancel()
        flow.commit()
        assertTrue(gateway.writes.isEmpty())
        flow.start(Operation.Export)
        advanceUntilIdle()
        flow.select(setOf(Setting.Theme))
        flow.reviewExport()
        flow.commit()
        advanceUntilIdle()
        val destination = flow.pick { launches++ }
        flow.pickedDestination(destination, null)
        flow.pickedDestination(destination) { _, _ -> error("unused callback") }
        advanceUntilIdle()
        assertEquals(3, launches)
        assertTrue(flow.notice().text.contains("canceled"))
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun fileErrorsAndOwnerChangesAreSanitizedBeforeAnyGatewayRead() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        flow.start(Operation.Import)
        flow.pick { throw IOException("omitted-demo") }
        assertEquals(Problem.DocumentRead.message, flow.notice().text)
        flow.start(Operation.Import)
        flow.pickedFile(flow.pick()) { throw IOException("omitted-demo") }
        advanceUntilIdle()
        assertEquals(Problem.DocumentRead.message, flow.notice().text)
        flow.start(Operation.Import)
        flow.pickedFile(flow.pick()) { """{"config":{"toolsets":[]}}""".encodeToByteArray() }
        advanceUntilIdle()
        assertEquals(Problem.WrongFormat.message, flow.notice().text)
        flow.start(Operation.Import)
        val pending = flow.pick()
        gateway.active = false
        flow.pickedFile(pending) { error("a stale callback must not even open the document") }
        advanceUntilIdle()
        assertEquals(Problem.WrongBot.message, flow.notice().text)
        assertTrue(gateway.calls.isEmpty())
    }

    @Test fun successAndFailedFileWritersRunOnceWithTheReviewedSubset() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        var calls = 0
        var saved: ByteArray? = null
        flow.start(Operation.Export)
        advanceUntilIdle()
        flow.select(setOf(Setting.Theme))
        flow.reviewExport()
        flow.commit()
        advanceUntilIdle()
        val first = flow.pick()
        assertNull(saved)
        flow.pickedDestination(first) { bytes, guard -> guard(); calls++; saved = bytes }
        flow.pickedDestination(first) { _, _ -> calls++ }
        advanceUntilIdle()
        assertEquals(1, calls)
        assertFalse(flow.notice().error)
        assertEquals(setOf(Setting.Theme), decodeSettings(checkNotNull(saved)).values.keys)
        flow.start(Operation.Export)
        advanceUntilIdle()
        flow.select(setOf(Setting.Reasoning))
        flow.reviewExport()
        flow.commit()
        advanceUntilIdle()
        val second = flow.pick()
        flow.pickedDestination(first) { _, _ -> calls++ }
        flow.pickedDestination(second) { _, _ -> calls++; throw IOException("omitted-demo") }
        advanceUntilIdle()
        assertEquals(2, calls)
        assertEquals(Problem.DocumentWrite.message, flow.notice().text)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun cancelingALongDocumentReadDropsItsResultAndClearsTheReview() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        val release = CompletableDeferred<Unit>()
        flow.start(Operation.Import)
        flow.pickedFile(flow.pick()) { release.await(); changeTwo }
        runCurrent()
        assertTrue(flow.screen.value is BackupScreen.Working)
        flow.back()
        release.complete(Unit)
        advanceUntilIdle()
        assertTrue(flow.screen.value is BackupScreen.Home)
        assertTrue(gateway.calls.isEmpty())
    }

    @Test fun staleExportCannotLaunchAChooserOrWriteAfterItReturns() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        flow.start(Operation.Export)
        advanceUntilIdle()
        flow.select(setOf(Setting.Theme))
        flow.reviewExport()
        gateway.current.getJSONObject("agent").put("max_turns", 95)
        flow.commit()
        advanceUntilIdle()
        assertEquals(Problem.Stale.message, flow.notice().text)
        flow.start(Operation.Export)
        advanceUntilIdle()
        flow.select(setOf(Setting.Theme))
        flow.reviewExport()
        flow.commit()
        advanceUntilIdle()
        val pending = flow.pick()
        flow.pause()
        gateway.current.getJSONObject("display").put("theme", "dark")
        var writes = 0
        flow.pickedDestination(pending) { _, _ -> writes++ }
        advanceUntilIdle()
        assertEquals(0, writes)
        assertTrue(flow.notice().text.contains("empty file"))
        assertTrue(flow.notice().error)
        assertTrue(gateway.writes.isEmpty())
    }

    @Test fun turningOffPromptsRequiresSpecificConsentThatCannotSurvivePause() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        flow.start(Operation.Import)
        flow.pickedFile(flow.pick()) { """{"approvals":{"mode":"off"}}""".encodeToByteArray() }
        advanceUntilIdle()
        flow.approve(Consent(access = true))
        assertTrue(flow.confirmation().needsApprovalWarning)
        assertFalse(flow.confirmation().ready)
        flow.commit()
        assertTrue(gateway.writes.isEmpty())
        flow.approve(Consent(access = true, withoutPrompts = true))
        val approved = flow.confirmation()
        assertTrue(approved.ready)
        flow.pause()
        flow.commit(approved)
        assertEquals(Consent(), flow.confirmation().consent)
        assertTrue(gateway.writes.isEmpty())
        flow.approve(Consent(access = true, withoutPrompts = true))
        flow.commit()
        advanceUntilIdle()
        assertEquals("off", gateway.writes.single().getJSONObject("approvals").getString("mode"))
    }

    @Test fun manualVerificationAfterAnUnconfirmedSaveOnlyReadsAndCanRecoverOffline() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        gateway.onWrite = { patch ->
            mergeForFixture(gateway.current, patch)
            throw IOException("omitted-demo")
        }
        flow.start(Operation.Import)
        flow.pickedFile(flow.pick()) { changeTwo }
        advanceUntilIdle()
        flow.approve(allApprovals)
        flow.commit()
        advanceUntilIdle()
        assertTrue(flow.notice().error)
        assertEquals(2, (flow.screen.value as BackupScreen.Home).verify.size)
        assertEquals(3, gateway.calls.size)
        gateway.onRead = { throw IOException("omitted-demo") }
        flow.verify()
        advanceUntilIdle()
        assertTrue(flow.notice().error)
        assertFalse(flow.notice().text.contains("omitted-demo"))
        assertEquals(4, gateway.calls.size)
        gateway.readOnly = true
        gateway.onRead = { gateway.current }
        flow.verify()
        flow.verify()
        advanceUntilIdle()
        assertFalse(flow.notice().error)
        assertTrue(flow.notice().text.contains("2 of 2"))
        assertTrue(flow.notice().text.contains("None (empty list)"))
        assertFalse(flow.notice().text.contains("omitted-demo"))
        assertEquals(5, gateway.calls.size)
        assertEquals(1, gateway.writes.size)
        assertTrue((flow.screen.value as BackupScreen.Home).verify.isEmpty())
    }

    @Test fun backDuringPreflightCancelsEvenAfterTheSaveButtonWasPressed() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        flow.start(Operation.Reset)
        advanceUntilIdle()
        val release = CompletableDeferred<Unit>()
        gateway.onRead = { release.await(); gateway.defaults }
        flow.approve(allApprovals)
        flow.commit()
        runCurrent()
        assertTrue((flow.screen.value as BackupScreen.Working).canCancel)
        flow.back()
        release.complete(Unit)
        advanceUntilIdle()
        assertTrue(gateway.writes.isEmpty())
        assertTrue(flow.notice().text.contains("Canceled"))
        flow.start(Operation.Import)
        val old = flow.pick()
        flow.dispose()
        flow.pickedFile(old) { error("disposed picker") }
        flow.start(Operation.Reset)
        assertTrue(flow.screen.value is BackupScreen.Home)
    }

    @Test fun doubleTapCannotStartTwoSavesAndBackCannotInterruptAnIssuedWrite() = runTest {
        val gateway = FictionalGateway()
        val flow = BackupFlow(storeFor(gateway), null, this)
        val release = CompletableDeferred<Unit>()
        gateway.onWrite = { patch ->
            release.await()
            mergeForFixture(gateway.current, patch)
            org.json.JSONObject().put("ok", true)
        }
        flow.start(Operation.Reset)
        advanceUntilIdle()
        flow.approve(allApprovals)
        flow.commit()
        flow.commit()
        runCurrent()
        assertEquals(1, gateway.writes.size)
        flow.back()
        assertTrue(flow.screen.value is BackupScreen.Working)
        release.complete(Unit)
        advanceUntilIdle()
        assertEquals(1, gateway.writes.size)
        assertFalse(flow.notice().error)
    }
}

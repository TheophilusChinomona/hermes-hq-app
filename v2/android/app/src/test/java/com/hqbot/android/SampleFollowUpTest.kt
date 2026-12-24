package com.hqbot.android

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SampleFollowUpTest {
    @Test fun queuedWordsStayInOrderAndStartOnlyAfterTheFirstAnswer() = runTest {
        val workspace = SampleWorkspace()
        val events = mutableListOf<GatewayEvent>()
        val gateway = DemoGateway("default", workspace, this) { events.add(it) }
        val thread = gateway.sessions().first { it.profile == "default" }
        fun saved() = workspace.chats.getValue(thread.key)
        gateway.post(saved(), Draft("/busy"), emptyList(), ModelChoice())
        advanceTimeBy(400)
        assertTrue(saved().running)
        val first = gateway.followUp(saved(), Draft("First extra note"), ReplyMode.QUEUE)
        val second = gateway.followUp(saved(), Draft("Second extra note"), ReplyMode.AUTO)
        assertEquals(listOf(first.admission, second.admission), saved().queue.map { it.key })
        assertFalse(saved().rows.any { it.text.contains("extra note") })
        advanceUntilIdle()
        assertTrue(saved().queue.isEmpty())
        assertFalse(saved().running)
        assertEquals(listOf(first.admission, second.admission),
            events.filter { it.name == "message.start" }.map { it.payload.text("admission_id") })
        assertEquals(listOf("First extra note", "Second extra note"), saved().rows.filter {
            it.role == "user" && it.text.contains("extra note")
        }.map { it.text })
        assertTrue(saved().rows.last().text.contains("Second extra note"))
        gateway.close()
    }

    @Test fun aCorrectionChangesJustTheCurrentReplyAndAClosedWorkspaceStopsIt() = runTest {
        for (close in listOf(false, true)) {
            val workspace = SampleWorkspace()
            val events = mutableListOf<GatewayEvent>()
            val gateway = DemoGateway("default", workspace, this) { events.add(it) }
            val thread = gateway.sessions().first { it.profile == "default" }
            fun saved() = workspace.chats.getValue(thread.key)
            gateway.post(saved(), Draft("/busy"), emptyList(), ModelChoice())
            advanceTimeBy(500)
            assertEquals("streaming", gateway.followUp(saved(), Draft("In French"), ReplyMode.STEER).status)
            if (close) gateway.close()
            advanceUntilIdle()
            assertEquals(if (close) 0 else 1, events.count { it.name == "message.complete" })
            if (!close) {
                assertFalse(saved().running)
                assertTrue(saved().rows.last().text.contains("In French"))
                assertTrue(saved().rows.none { it.partial })
            }
            gateway.close()
        }
    }
}

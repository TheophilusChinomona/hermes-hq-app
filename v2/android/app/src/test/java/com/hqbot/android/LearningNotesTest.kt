package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LearningNotesTest {
    private suspend fun HqApi.history() = learningHistory(rpc("learning.frames")).stars
    private suspend fun HqApi.graph() = learningGraph(request("/api/learning/graph"))

    @Test fun editsChangeTheFingerprintAndLeaveOtherBotsAlone() = runTest {
        val sample = SampleWorkspace()
        val ivy = DemoGateway("ivy", sample, this) {}
        val otto = DemoGateway("default", sample, this) {}
        val first = ivy.history().first()
        val entry = ivy.learningEntry(first, true)
        assertTrue(entry.writable)
        assertTrue(runCatching { otto.changeLearningNote(first, entry, null) { true } }.isFailure)
        ivy.changeLearningNote(first, entry, "New fictional note") { true }
        val revised = ivy.history().first()
        assertNotEquals(first.id, revised.id)
        assertTrue(ivy.graph().stars.any { it.id == revised.id })
        assertEquals("New fictional note", ivy.learningEntry(revised, false).content)
        assertTrue(runCatching { ivy.changeLearningNote(first, entry, null) { true } }.isFailure)
        ivy.changeLearningNote(revised, ivy.learningEntry(revised, true), null) { true }
        assertEquals(2, ivy.history().count { it.memory })
        assertEquals(first, otto.history().first())
    }

    @Test fun neverEditASkillOrAnIndexOnlyOrUnverifiedMemory() = runTest {
        val api = DemoGateway("ivy", SampleWorkspace(), this) {}
        val skill = api.history().first { !it.memory }
        assertFalse(api.learningEntry(skill, true).writable)
        val memory = api.history().first()
        val body = api.learningEntry(memory, true).content
        assertFalse(identifiedNote("memory:memory:0", body))
        assertFalse(identifiedNote(memory.id, body + " changed"))
        assertFalse(identifiedNote("memory:other:0:" + digest(body).take(12), body))
        assertFalse(validNoteBody("Two\n§\nNotes"))
        assertFalse(api.learningEntry(memory, false).writable)
        val readOnly = object : HqApi by api { override val readOnly = true }
        assertFalse(readOnly.learningEntry(memory, true).writable)
    }

    @Test fun lossOfOwnershipAfterTheLastReadOrADifferentResponsePreventsWrites() = runTest {
        val api = DemoGateway("ivy", SampleWorkspace(), this) {}
        val memory = api.history().first()
        val entry = api.learningEntry(memory, true)
        for (mode in listOf("stale", "changed", "read only", "wrong bot", "replaced")) {
            val methods = mutableListOf<String>()
            val current = object : HqApi by api {
                override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                    methods += method
                    val data = api.rpc(method, params)
                    return when (mode) {
                        "changed" -> data.put("content", "Different text")
                        "read only" -> data.put("read_only", true)
                        "wrong bot" -> data.put("profile", "default")
                        "replaced" -> data.put("id", "another")
                        else -> data
                    }
                }
            }
            assertTrue(runCatching {
                current.changeLearningNote(memory, entry, "Replacement") { mode != "stale" || methods.isEmpty() }
            }.isFailure)
            assertEquals(listOf("learning.detail"), methods)
        }
    }

    @Test fun mapFiltersReflectUseAndLearningAndReachRelatedMemories() = runTest {
        val api = DemoGateway("default", SampleWorkspace(), this) {}
        val graph = api.graph()
        val learned = graph.stars.filter(LearningFilter.Learned::matches)
        assertEquals(4, learned.size)
        assertTrue(learned.none { it.memory })
        assertEquals(5, graph.stars.count(LearningFilter.Used::matches))
        val star = graph.stars.first { it.pinned }
        assertEquals("Used 12 times", star.usage)
        assertTrue(graph.related(star).single().memory)
        assertTrue(api.learningEntry(star, false).content.startsWith("Check paper"))
    }
}

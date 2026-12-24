package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PrimaryVoiceTest {
    private fun row() = obj("id" to "ivy-main", "profile" to "ivy", "title" to "Bot Chat",
        "hidden" to true, "source" to "desktop")
    private fun bot(data: JSONObject = row()) = requireNotNull(Bot.parse(obj("name" to "ivy",
        "canonical_session" to data)))
    private fun ref(data: JSONObject = row()) = requireNotNull(ThreadRef.parse(data))
    private fun resume(thread: ThreadRef, info: JSONObject = row()) =
        snapshot(thread, obj("session_id" to "runtime", "stored_session_id" to thread.sid,
            "info" to info, "messages" to org.json.JSONArray()))

    @Test fun matchingMainChatCanTalkWithoutBecomingAnEditableSession() {
        val bot = bot()
        val chat = resume(ref())
        assertTrue(chat.thread.protected)
        assertTrue(managedChat(chat.thread.json()))
        assertFalse(chat.voiceBlocked(bot))
        assertTrue(chat.voiceBlocked())
        assertTrue(chat.voiceBlocked(bot.copy(key = "other")))
        assertTrue(chat.voiceBlocked(bot.copy(primaryChat = "other")))
        assertTrue(chat.voiceBlocked(bot.copy(primaryChat = "")))
        assertNull(favoriteChat(bot, listOf(chat.thread)))
    }

    @Test fun nameOrHiddenStateAloneCannotGrantVoice() {
        assertTrue(resume(ref()).voiceBlocked(Bot("ivy", "Ivy")))
        assertTrue(resume(ref()).voiceBlocked(bot(row().put("profile", "other"))))
        assertTrue(resume(ref()).voiceBlocked(bot(row().put("profile_id", "other"))))
        assertTrue(resume(ThreadRef("ivy", "ivy-main", "Bot Chat", hidden = true, protected = true))
            .voiceBlocked(bot()))
    }

    @Test fun explicitRestrictionsAreHonoredAtEachSourceAndSurvivePersistence() {
        val flags = listOf("readonly" to true, "read_only" to true, "archived" to true,
            "access" to "read_only", "task_owned" to true, "managed_by_task" to true,
            "source" to "task_session", "kanban_task_id" to "work", "task_id" to "work")
        for ((key, value) in flags) {
            val data = row().put(key, value)
            val restricted = bot(data)
            assertTrue(key, resume(ref()).voiceBlocked(restricted))
            assertTrue(key, resume(ref()).voiceBlocked(requireNotNull(Bot.parse(restricted.json()))))
            assertTrue(key, resume(ref(data)).voiceBlocked(bot()))
            val onResume = resume(ref(), data)
            assertTrue(key, onResume.voiceBlocked(bot()))
            assertTrue(key, resume(ref(onResume.thread.json())).voiceBlocked(bot()))
        }
    }

    @Test fun aSavedHiddenChatNeedsFreshMatchingRosterEvidence() {
        val restored = ref(resume(ref()).thread.json())
        assertTrue(restored.protected)
        assertFalse(restored.supportsVoice(null))
        assertTrue(restored.supportsVoice(bot()))
        assertFalse(restored.supportsVoice(bot(row().put("read_only", true))))
    }

    @Test fun resumeDoesNotDiscardOuterReadOnlyOrArchivedFlags() {
        for (key in listOf("archived", "read_only", "task_owned")) {
            val chat = snapshot(ref(), obj("session_id" to "runtime", "stored_session_id" to "ivy-main",
                "info" to row(), key to true))
            assertTrue(chat.voiceBlocked(bot()))
        }
    }

    @Test fun ordinaryWritableChatRemainsAvailableWithoutACanonicalId() {
        val chat = ChatSnapshot(ThreadRef("ivy", "weekly", "Weekly"), "runtime")
        assertFalse(chat.voiceBlocked(Bot("ivy", "Ivy")))
        assertTrue(chat.voiceBlocked(Bot("otto", "Otto")))
        assertTrue(chat.copy(thread = chat.thread.copy(protected = true)).voiceBlocked(bot()))
        assertTrue(chat.copy(thread = chat.thread.copy(archived = true)).voiceBlocked(bot()))
        assertTrue(chat.copy(held = true).voiceBlocked(bot()))
        assertTrue(chat.copy(runtime = "").voiceBlocked(bot()))
    }
}

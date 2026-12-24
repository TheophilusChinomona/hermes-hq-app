package com.hqbot.android

import com.hqbot.android.speech.SpeechPreferences
import com.hqbot.android.speech.plan
import org.junit.Assert.*
import org.junit.Test

class ChatSpeechTest {
    private val reply = Bubble("message", "assistant", "The bus arrives at noon.")

    private val request = Bubble("question", "user", "When does the bus arrive?")
    private val before = ChatSnapshot(ThreadRef("ivy", "direct", "Ride"), "ride", listOf(request), running = true)
    private val after = before.copy(running = false, rows = before.rows + reply)
    private val event = GatewayEvent("message.complete", "ride", obj("text" to reply.text))

    @Test fun onlyALiveCompletionWhileRunningCanStartReading() {
        assertSame(reply, audibleCompletion("a", before, after, event, reply)!!.resolve("a", after))
        assertNull(audibleCompletion("a", before.copy(running = false), after, event, reply))
        assertNull(audibleCompletion("a", before, after, event.copy(replayed = true), reply))
        assertNull(audibleCompletion("a", before, after, event.copy(name = "turn.interrupted"), reply))
        assertNull(audibleCompletion("a", before, after.copy(running = true), event, reply))
        assertNull(audibleCompletion("a", before, after.copy(held = true), event, reply))
        assertNull(audibleCompletion("a", after.copy(running = true), after, event, reply))
        assertNull(audibleCompletion("a", before, after.copy(rows = listOf(request.copy(protectedTurn = true), reply)), event, reply))
    }

    @Test fun discardWaitingVoiceWhenAnAccountChatReplyOrPermissionChanges() {
        val cue = audibleCompletion("a", before, after, event, reply)!!
        assertNull(cue.resolve("b", after))
        assertNull(cue.resolve("a", null))
        assertNull(cue.resolve("a", after.copy(runtime = "another")))
        assertNull(cue.resolve("a", after.copy(generation = 5)))
        assertNull(cue.resolve("a", after.copy(thread = after.thread.copy(profile = "otto"))))
        assertNull(cue.resolve("a", after.copy(thread = after.thread.copy(archived = true))))
        assertNull(cue.resolve("a", after.copy(rows = after.rows + reply.copy(key = "different"))))
        assertNull(cue.resolve("a", after.copy(rows = listOf(reply.copy(text = "New answer")))))
        assertNull(cue.resolve("a", after.copy(rows = listOf(reply.copy(failed = true)))))
        assertFalse(cue.toString().contains("noon"))
    }

    @Test fun automaticReadingCannotBeEnabledThroughSharedPreferencesOrRequireHermes() {
        assertFalse(READ_REPLIES in portablePreferences)
        assertTrue(SharedDoc.entries.none { READ_REPLIES in it.localKeys })
        val config = SpeechPreferences(hermes = true)
        val plan = config.plan(com.hqbot.android.speech.ReadingKind.Reply, 1f, connected = false)
        assertFalse(plan.gateway)
        assertFalse(plan.recover)
    }

    @Test fun onlySettledPublicRepliesAreRead() {
        assertTrue(reply.readableAloud)
        for (row in listOf(reply.copy(text = " "), reply.copy(role = "user"), reply.copy(role = "tool"),
            reply.copy(role = "reasoning"), reply.copy(partial = true), reply.copy(protectedTurn = true),
            reply.copy(missingResult = true), reply.copy(decisionOnly = true), reply.copy(commentary = true),
            reply.copy(failed = true))) assertFalse(row.readableAloud)
    }

    @Test fun localVoiceMovesOnlyWithVerifiedProfileRename() {
        val prefs = obj(BOT_SPEECH to obj("ivy" to SpeechPreferences(speed = 1.5f).encoded(false)))
        val renamed = prefs.rebindProfile("ivy", "moss")
        assertFalse(renamed.child(BOT_SPEECH).has("ivy"))
        assertEquals(1.5f, SpeechPreferences.decode(renamed.child(BOT_SPEECH).getString("moss"), false).speed)
        assertFalse(renamed.rebindProfile("moss", null).child(BOT_SPEECH).has("moss"))
        assertFalse(BOT_SPEECH in portablePreferences)
        assertFalse("liveWords" in portablePreferences)
    }
}

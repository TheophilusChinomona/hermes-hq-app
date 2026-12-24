package com.hqbot.android

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class StartupTest {
    private val current = ThreadRef("ivy", "1234", "A gallery", preview = "Private description", cwd = "/studio")
    private val bots = listOf(Bot("ivy", "Ivy"), Bot("default", "Otto", primaryChat = "1234"))
    private val enabled get() = obj(RESUME_LAST to true, LAST_CHAT to current.startupKey())

    @Test fun reopeningKeepsJustTheSavedBotAndChatIds() {
        assertEquals(2, current.startupKey()!!.length())
        val store = enabled
        assertFalse(store.toString().contains("Private description"))
        assertFalse(store.toString().contains("studio"))
        assertFalse(store.toString().contains("gallery"))
        assertEquals(current, startupChat(store, bots, listOf(current, current.copy(profile = "default")), false))
        assertEquals(current, startupChat(store, bots, listOf(current), true))
        assertNull(startupChat(store.put(RESUME_LAST, false), bots, listOf(current), false))
    }

    @Test fun staleOrInaccessibleChatsNeverFallBackToAnotherBot() {
        for (row in listOf(current.copy(profile = "default"), current.copy(sid = "second"),
            current.copy(protected = true), current.copy(archived = true), current.copy(hidden = true))) {
            assertNull(startupChat(enabled, bots, listOf(row), false))
        }
        assertNull(startupChat(enabled, bots, listOf(current, current), false))
        assertNull(startupChat(enabled, bots.drop(1), listOf(current), false))
        val p = enabled.put("hiddenBots", JSONArray(listOf("ivy")))
        assertNull(startupChat(p, bots, listOf(current), false))
        assertNull(startupChat(enabled.rebindProfile("ivy", "iris"), bots, listOf(current), false))
    }

    @Test fun primaryChatCanBeAbsentFromSavedSessions() {
        val primary = current.copy(profile = "default", hidden = true)
        val store = enabled.put(LAST_CHAT, primary.startupKey())
        val restored = startupChat(store, bots, emptyList(), false)!!
        assertEquals(primary.key, restored.key)
        assertTrue(restored.hidden)
        assertNull(startupChat(store, bots, listOf(primary.copy(archived = true)), false))
    }

    @Test fun newChatOpensALocalDraftOnlyForAVisibleBot() {
        val p = enabled.put(OPEN_NEW, true)
        val thread = startupChat(p, bots, listOf(current), false)!!
        assertEquals("default", thread.profile)
        assertTrue(thread.fresh)
        assertNull(thread.startupKey())
        assertNull(startupChat(p, bots, listOf(current), true))
        assertEquals("ivy", startupChat(p, bots.take(1), listOf(current), false)?.profile)
        assertNull(startupChat(p, emptyList(), listOf(current), false))
    }

    @Test fun launchRespectsMainBotIncludingExplicitAskAndIdentityChanges() {
        val p = obj(OPEN_NEW to true, MAIN_CHAT_BOT to "ivy")
        fun picked(prefs: org.json.JSONObject, roster: List<Bot> = bots) =
            startupChat(prefs, roster, emptyList(), false)?.profile
        assertEquals("ivy", picked(p))
        assertNull(picked(p, bots.drop(1)))
        assertNull(picked(p, bots + bots.first()))
        assertNull(picked(p.copyObject().put("hiddenBots", JSONArray(listOf("ivy")))))
        val renamed = p.rebindProfile("ivy", "iris")
        assertEquals("iris", picked(renamed, bots + Bot("iris", "Iris")))
        assertNull(picked(p.rebindProfile("ivy", null)))
        assertNull(picked(p.put(MAIN_CHAT_BOT, "")))
        assertEquals("main", startupChat(obj(OPEN_NEW to true), bots + Bot("main", "Claw"),
            emptyList(), false, Engine.OPENCLAW)?.profile)
    }

    @Test fun startersFollowBotAndProjectPrecedenceAndNeverReplaceWork() {
        fun first(role: String, project: Boolean = false) =
            sessionStarters(Bot("a", "A", description = role), project).also {
                assertEquals(3, it.map(SessionStarter::title).distinct().size)
                assertTrue(it.all { starter -> starter.message.isNotBlank() })
            }.first().title
        assertEquals("Review recent changes", first("Software developer", true))
        assertEquals("Pick the next step", first("Researcher", true))
        assertEquals("Compare my options", first("Analysis"))
        assertEquals("Summarize my notes", first("Meetings"))
        assertEquals("Draft a project update", first("Writer"))
        assertEquals("Plan my day", first("Planning and writing"))
        assertEquals("Plan my day", first("Codebook"))
        assertTrue(Draft(title = "Named").acceptsStarter())
        for (draft in listOf(Draft(text = " "), Draft(uncertain = true), Draft(voice = true),
            Draft(quote = "Answer this"), Draft(links = listOf("https://example.org")),
            Draft(phoneReceipts = listOf("call")), Draft(files = listOf(Picked("a", "a", "text/plain", 1))))) {
            assertFalse(draft.acceptsStarter())
        }
        assertFalse(current.plainSessionDraft())
        val fresh = ThreadRef("ivy", "", "New chat")
        assertTrue(fresh.plainSessionDraft())
        assertFalse(fresh.copy(hidden = true).plainSessionDraft())
    }

    @Test fun projectPromptAndGreetingHaveStableSettingsRoutes() {
        val pages = Directory.shown(Engine.HERMES, obj())
        for ((label, key) in listOf("Greeting on Empty Chats" to EMPTY_GREETING, "in-app tips" to IN_APP_TIPS,
            "New Chat Asks for a Project" to ASK_PROJECT, "reopen last chat" to RESUME_LAST)) {
            val row = searchControls(label, pages, Engine.HERMES).single()
            assertEquals(key, row.key)
            assertEquals("chat", row.page)
        }
        assertTrue(searchControls("New Chat Asks for a Project", pages, Engine.OPENCLAW).isEmpty())
    }
}

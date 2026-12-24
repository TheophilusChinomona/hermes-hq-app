package com.hqbot.android.linked

import com.hqbot.android.Account
import com.hqbot.android.Bot
import com.hqbot.android.Engine
import com.hqbot.android.GatewaySection
import com.hqbot.android.SecondaryBot
import com.hqbot.android.Standby
import com.hqbot.android.ThreadRef
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal class LinkedChoicesTest {
    private val home = Account("https://home.example|oak", "Home", "https://home.example", Engine.HERMES)
    private val lake = Account("https://lake.example|ash", "Lake", "https://lake.example", Engine.HERMES)
    private val grove = Account("https://grove.example|elm", "Café", "https://grove.example", Engine.OPENCLAW)
    private val empty = LinkedChoices.read(JSONObject())

    private fun roster(account: Account, vararg profiles: String) = GatewaySection(account, Standby.READY,
        profiles.map { SecondaryBot(Bot(it, it), null, false, false) })

    private fun LinkedChoices.reload() = LinkedChoices.read(JSONObject(json().toString()))
    private fun JSONObject.choice(account: Account) = getJSONObject("sources").getJSONObject(linkedId(account.key))

    @Test fun onlyOpenClawCanLinkAllAndItsExclusionsSurviveRefreshAndRestart() {
        assertSame(empty, empty.setAll(home, lake, true))
        assertSame(empty, empty.setAll(grove, grove, true))
        assertSame(empty, empty.setLinked(home, home, "main", true))
        assertSame(empty, empty.setLinked(Account.demo, grove, "main", true))
        assertSame(empty, empty.setLinked(home, Account.demo, "main", true))
        assertSame(empty, empty.setLinked(home, grove, " ", true))

        val manual = empty.setLinked(home, grove, "oak", true)
        val all = manual.setAll(home, grove, true)
        val first = listOf(roster(grove, "oak", "maple"))
        val pinned = all.place(all.rows(home, first, "").last(), pinned = true)
        val excluded = pinned.unlink(pinned.rows(home, first, "").first()).reload()
        assertTrue(excluded.all(home, grove))
        assertSame(excluded, excluded.setAll(home, grove, true))
        val next = listOf(roster(grove, "oak", "maple", "birch"))
        assertEquals(listOf("oak", "birch"), excluded.rows(home, next, "").map { it.row.bot.key })
        val slots = excluded.json().choice(grove).getJSONObject("placements")
        assertFalse(slots.has("maple"))
        assertEquals(0, slots.getJSONObject("oak").getInt("index"))
        val restored = excluded.setLinked(home, grove, "maple", true)
        assertEquals(3, restored.rows(home, next, "").size)
        assertFalse(restored.rows(home, next, "maple").single().row.pinned)
        val backToManual = restored.setAll(home, grove, false).reload()
        assertFalse(backToManual.all(home, grove))
        assertEquals(listOf("oak"), backToManual.rows(home, next, "").map { it.row.bot.key })
        assertEquals(0, backToManual.rows(home, next, "").single().rank)
        assertEquals(empty, all.setLinked(home, grove, "oak", false).setAll(home, grove, false))
    }

    @Test fun documentsAreIsolatedAndRemovingAKeyForgetsOnlyThatSource() {
        val one = empty.setAll(home, grove, true).setLinked(home, lake, "main", true)
        val two = empty.setLinked(lake, grove, "main", true)
        val back = empty.setLinked(grove, home, "main", true)
        val sources = listOf(roster(grove, "main", "second"), roster(lake, "main"))
        assertEquals(3, one.reload().rows(home, sources, "").size)
        assertTrue(one.reload().rows(lake, sources, "").isEmpty())
        assertSame(one, one.setLinked(lake, grove, "second", true))
        assertEquals(1, two.reload().rows(lake, sources, "").size)
        assertTrue(back.reload().includes(grove, home, "main"))
        val left = one.reload().remove(grove.key)
        assertEquals(listOf(lake), left.selectedSources(home, listOf(lake, grove)))
        assertEquals(0, left.remove(lake.key).json().length())
        assertSame(left, left.remove(grove.key))
        assertTrue(two.includes(lake, grove, "main"))
        val text = one.json().toString()
        for (privateValue in listOf(".example", "https", "|elm", "|ash", "|oak", "Café", "Lake", "Home")) {
            assertFalse(text.contains(privateValue))
        }
    }

    @Test fun readsAndWritesTakeIndependentSnapshotsAndMalformedChoicesFailClosed() {
        val original = empty.setAll(home, grove, true).setLinked(home, grove, "oak", false)
            .setLinked(home, lake, "main", true)
        val doc = original.json()
        val loaded = LinkedChoices.read(doc)
        doc.choice(grove).getJSONArray("excluded").put("birch")
        doc.choice(lake).put("all", true)
        assertEquals(original, loaded)
        assertTrue(loaded.includes(home, grove, "birch"))
        assertFalse(LinkedChoices.read(doc).includes(home, lake, "main"))
        assertFalse(LinkedChoices.read(doc).includes(home, grove, "birch"))
        for (bad in listOf(JSONObject.NULL, "oak", JSONArray().put("oak").put(1))) {
            val corrupted = original.json()
            corrupted.choice(grove).put("excluded", bad)
            val checked = LinkedChoices.read(corrupted)
            assertFalse(checked.includes(home, grove, "oak"))
            assertFalse(checked.includes(home, grove, "birch"))
            assertTrue(checked.includes(home, lake, "main"))
        }
        val badFlag = original.json()
        badFlag.choice(grove).put("all", "true")
        assertFalse(LinkedChoices.read(badFlag).all(home, grove))
        assertEquals(empty, LinkedChoices.read(original.json().put("version", 2)))
        assertEquals(empty, LinkedChoices.read(original.json().put("owner", "invalid")))
        assertEquals(original, original.reload())
    }

    @Test fun changedIdentityAndStaleActionsCannotRedirectOrResurrectLinks() {
        val links = empty.setAll(home, grove, true)
        val source = roster(grove, "main")
        val item = links.rows(home, listOf(source), "").single()
        assertTrue(item.matches(home, grove, links))
        assertFalse(item.matches(lake, grove, links))
        assertFalse(item.matches(home, null, links))
        assertFalse(item.matches(home, grove.copy(readOnly = true), links))
        assertFalse(item.matches(home, grove, links.remove(grove.key)))
        assertTrue(links.rows(home.copy(base = "https://moved.example"), listOf(source), "").isEmpty())
        for (other in listOf(grove.copy(base = lake.base), grove.copy(engine = Engine.HERMES),
            grove.copy(signIn = "Another login"))) {
            assertFalse(item.matches(home, other, links))
            assertTrue(links.rows(home, listOf(roster(other, "main")), "").isEmpty())
            assertTrue(links.rows(home, listOf(source, roster(other, "main")), "").isEmpty())
            assertTrue(links.selectedSources(home, listOf(grove, other)).isEmpty())
            assertSame(links, links.setLinked(home, other, "main", true))
        }
        val changed = links.setLinked(home, lake, "maple", true)
        assertSame(changed, changed.place(item, pinned = true))
        assertSame(changed, changed.unlink(item))
        val removed = links.remove(grove.key)
        assertSame(removed, removed.place(item, pinned = true))
        assertSame(removed, removed.unlink(item))
        val renamed = grove.copy(name = "Hills")
        assertTrue(links.includes(home, renamed, "main"))
        assertFalse(item.matches(home, renamed, links))
    }

    @Test fun retainedResultsRequireTheLatestVisibleProfileAndMatchingSource() {
        val links = empty.setAll(home, grove, true)
        val source = roster(grove, "main")
        val item = links.rows(home, listOf(source), "main").single()
        assertTrue(item.isVisible(home, listOf(source), links))
        val row = source.rows.single()
        val hidden = source.copy(rows = listOf(row.copy(bot = row.bot.copy(hidden = true))))
        assertFalse(item.isVisible(home, listOf(hidden), links))
        assertFalse(item.isVisible(home, listOf(roster(grove, "another")), links))
        assertFalse(item.isVisible(home, listOf(roster(lake, "main")), links))
        assertFalse(item.isVisible(home, listOf(source), links.unlink(item)))
        assertFalse(item.isVisible(null, listOf(source), links))
        val readOnly = source.copy(account = grove.copy(readOnly = true))
        assertFalse(item.isVisible(home, listOf(readOnly), links))
        assertTrue(links.rows(home, listOf(readOnly), "").single().account.readOnly)
    }

    @Test fun onlyCurrentOrSignedOutRostersAllowManualCleanup() {
        val links = empty.setLinked(home, lake, "main", true).setLinked(home, lake, "lost", true)
        val snapshot = roster(lake, "main")
        for (state in Standby.entries) {
            val source = snapshot.copy(state = state)
            val safe = state == Standby.READY || state == Standby.SIGN_IN
            assertEquals(if (safe) setOf("lost") else emptySet<String>(), links.unavailable(home, source))
            val clean = links.removeUnavailable(home, source).reload()
            assertTrue(clean.includes(home, lake, "main"))
            assertEquals(!safe, clean.includes(home, lake, "lost"))
        }
        val manual = empty.setLinked(home, grove, "back", true)
        val dynamic = manual.setAll(home, grove, true).removeUnavailable(home, roster(grove))
        assertTrue(dynamic.includes(home, grove, "back"))
        assertEquals(empty, dynamic.setAll(home, grove, false))
    }

    @Test fun refreshIsExplicitlyScopedEvenBeforeASelectedRosterExists() {
        val links = empty.setAll(home, grove, true)
        assertEquals(listOf(grove), links.selectedSources(home, listOf(home, lake, grove, grove)))
        assertTrue(links.selectedSources(lake, listOf(grove)).isEmpty())
        for (state in Standby.entries) {
            val source = roster(grove).copy(state = state)
            val allowed = state in setOf(Standby.CACHED, Standby.PAUSED, Standby.READY)
            val refresh = links.sourcesNeedingRefresh(home, listOf(source, source, roster(home), roster(lake)))
            assertEquals(if (allowed) listOf(grove) else emptyList<Account>(), refresh)
        }
        assertTrue(links.remove(grove.key).sourcesNeedingRefresh(home, listOf(roster(grove))).isEmpty())
    }

    @Test fun identityAndFaceStayVisibleWhileSearchIgnoresPrivateSourceState() {
        val bot = Bot("main", "Éclair", description = "orchard", model = "blue-model", provider = "blue-provider",
            color = "lilac", form = "heart", primaryChat = "session-id", section = "old-section", sectionId = "old-id",
            seed = 42, accentDot = true, activity = "working", pinned = true, isDefault = true,
            photo = "data:image/png;base64,AA==")
        val recent = ThreadRef("main", "session-id", "titleword", "previewword", updated = 9L, unread = true)
        val entry = SecondaryBot(bot, recent, pinned = true, unread = true)
        val source = GatewaySection(grove, Standby.READY, listOf(
            entry, entry.copy(bot = bot.copy(name = "Duplicate")),
            entry.copy(bot = bot.copy(key = "hidden", hidden = true)), entry.copy(bot = bot.copy(key = " ")),
        ))
        val links = empty.setAll(home, grove, true)
        val rows = links.rows(home, listOf(source, source), " ECLAIR   cafe \n MAIN openclaw ")
        val item = rows.single()
        assertEquals(home, item.owner)
        assertEquals(grove, item.account)
        assertEquals("Linked from Café · OpenClaw", item.row.bot.description)
        assertEquals(9L, item.lastActive)
        assertFalse(item.row.pinned || item.row.unread || item.row.bot.pinned || item.row.bot.isDefault)
        assertNull(item.row.recent)
        assertEquals(Bot("main", "Éclair", description = "Linked from Café · OpenClaw", color = "lilac",
            form = "heart", seed = 42, accentDot = true, photo = bot.photo), item.row.bot)
        for (term in listOf("orchard", "blue-model", "blue-provider", "session-id", "old-section", "old-id",
            "working", "previewword", "titleword", "Duplicate", "hidden", "grove.example", "main absent")) {
            assertTrue(links.rows(home, listOf(source), term).isEmpty())
        }
        assertTrue(links.rows(home, listOf(source, roster(grove)), "").isEmpty())
        assertTrue(links.rows(home, listOf(roster(grove), source.copy(state = Standby.CACHED)), "").isEmpty())
    }
}

package com.hqbot.android.pluginpages

import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginPageReaderTest {
    private val two = garden.copy(roster = listOf("default", "ivy"))
    private val one = two.copy(roster = listOf("ivy"))

    private fun reader(
        scope: PageScope = one,
        current: () -> PageScope = { scope },
        bytes: suspend (String, String) -> ByteArray = { path, _ ->
            assertEquals(DIRECTORY_PATH, path)
            catalog(dashboard())
        },
        json: suspend (String, String) -> JSONObject = { _, _ -> throw AssertionError("Unexpected plugin read") },
    ) = PluginPageReader(current, bytes, json)

    private fun notes(profile: String, title: String) = JSONObject().put("profile", profile)
        .put("notes", JSONArray().put(JSONObject().put("id", "same").put("title", title).put("done", false)))

    @Test fun demoIsMemoryOnlyAndSwitchingUsesEachOwnersManifestAndContent() = runBlocking {
        val demo = garden.copy(demo = true, roster = SamplePages.bots.keys.toList())
        val client = reader(demo, bytes = { _, _ -> throw AssertionError("Demo used transport") })
        val listing = client.discover(demo)
        assertEquals(setOf("Otto", "Ivy", "Herald", "Wren", "Juno"), listing.pages.map { it.bot }.toSet())
        val group = listing.more.single { it.primary.title == "Field Notes" }
        assertEquals(listOf("Otto", "Ivy"), group.owners.map { it.bot })
        val first = client.open(listing, group.owners.first().destination) as PageRead.Records
        val second = client.open(listing, group.owners.last().destination) as PageRead.Records
        assertEquals("Moonflower watch", first.rows.first().title)
        assertEquals("Seed library", second.rows.first().title)
        assertEquals(2, first.filtered("", openOnly = true).size)
        assertEquals(1, second.filtered("", openOnly = true).size)
        assertTrue(second.filtered("germination", openOnly = true).isEmpty())
        assertEquals(1, second.filtered("sunflower result", openOnly = false).size)
        assertTrue(first.filtered("seed library", openOnly = false).isEmpty())
        for (page in listing.pages) {
            val data = client.open(listing, page.destination)
            when (page.plugin) {
                "sky-guide", "workshop" -> assertTrue((data as PageRead.Document).blocks.isNotEmpty())
                "star-map-demo" -> assertEquals(PageRead.Problem(PluginPageIssue.UNSUPPORTED), data)
                else -> assertTrue((data as PageRead.Records).rows.isNotEmpty())
            }
        }
    }

    @Test fun missingCapabilityBadIdsAndForeignPinsDoNotStartReads() = runBlocking {
        val target = readManifest(catalog(dashboard()), one, "ivy").single().link.destination
        val none = reader(bytes = { _, _ -> throw AssertionError("Unexpected directory read") })
        assertEquals(PluginPageIssue.UNAVAILABLE, none.discover(one, available = false).problem)
        assertEquals(PluginPageIssue.UNAVAILABLE, none.discover(one.copy(roster = emptyList())).problem)
        assertEquals(PluginPageIssue.UNAVAILABLE, none.discover(one.copy(account = "")).problem)
        for (bad in listOf("plugin-page.field-notes", "plugin-page.*", "../notes", "$target#other", " ")) {
            assertEquals(PluginPageIssue.CHANGED, none.discover(one, bad).problem)
        }
        val changed = one.copy(account = "studio")
        assertEquals(PluginPageIssue.CHANGED, none.discover(changed, target).problem)
        assertEquals(PluginPageIssue.CHANGED, none.discover(one.copy(roster = listOf("wren")), target).problem)
    }

    @Test fun availabilityIsPerBotAndDiscoveryHasAtMostTwoRequestsInFlight() = runBlocking {
        val many = garden.copy(roster = listOf("ivy", "default", "herald", "juno", "wren", "all", "ivy"))
        val started = AtomicInteger()
        val inFlight = AtomicInteger()
        val peak = AtomicInteger()
        val pair = CompletableDeferred<Unit>()
        val client = reader(many, bytes = { path, profile ->
            assertEquals("/api/dashboard/plugins", path)
            started.incrementAndGet()
            val count = inFlight.incrementAndGet()
            peak.updateAndGet { previous -> maxOf(previous, count) }
            if (count == 2) pair.complete(Unit)
            try {
                pair.await()
                when (profile) {
                    "herald" -> throw IllegalStateException("Private transport detail")
                    "wren" -> """{"items":false}""".toByteArray()
                    "juno" -> catalog()
                    else -> catalog(dashboard())
                }
            } finally {
                inFlight.decrementAndGet()
            }
        })
        val listing = withTimeout(5_000) { client.discover(many) }
        assertEquals(5, started.get())
        assertEquals(2, peak.get())
        assertEquals(listOf("default", "ivy"), listing.pages.map { it.profile })
        assertEquals(mapOf("herald" to PluginPageIssue.FAILED, "wren" to PluginPageIssue.INVALID), listing.issues)
        assertNull(listing.forRow("herald", "plugin-page.field-notes"))
    }

    @Test fun rechecksTheExactOwnerAndNeverGuessesAnEndpointFromATabOrBundle() = runBlocking {
        val page = AtomicReference(dashboard())
        val calls = ConcurrentLinkedQueue<String>()
        val client = reader(bytes = { path, profile ->
            calls.add("$profile $path")
            catalog(page.get())
        }, json = { path, profile ->
            calls.add("$profile $path")
            notes(profile, "Selected")
        })
        val listing = client.discover(one)
        val id = listing.pages.single().destination
        assertTrue(client.open(listing, id) is PageRead.Records)
        assertEquals(listOf("ivy $DIRECTORY_PATH", "ivy $DIRECTORY_PATH", "ivy /api/plugins/field-notes/notes"),
            calls.toList())
        calls.clear()
        for (changed in listOf(dashboard(path = "/replacement"), dashboard(entry = "new.mjs"),
            dashboard().put("has_api", false), dashboard().put("version", "2"),
            dashboard().put("source", "changed"), dashboard().put("enabled", false))) {
            page.set(changed)
            assertEquals(PageRead.Problem(PluginPageIssue.CHANGED), client.open(listing, id))
        }
        for (bundle in listOf(dashboard("other"), dashboard().put("has_api", false))) {
            page.set(bundle)
            val fresh = client.discover(one)
            assertEquals(PageRead.Problem(PluginPageIssue.UNSUPPORTED),
                client.open(fresh, fresh.pages.single().destination))
        }
        assertTrue(calls.all { it == "ivy $DIRECTORY_PATH" })
    }

    @Test fun staticReadsUseOnlyTheExactListedEntryAndThePinnedBotsAssetRoot() = runBlocking {
        val calls = ConcurrentLinkedQueue<Pair<String, String>>()
        val client = reader(two, bytes = { path, profile ->
            if (path == DIRECTORY_PATH) {
                catalog(dashboard("handbook", entry = if (profile == "ivy") "text/intro.md" else "guide.html"))
            } else {
                calls.add(profile to path)
                "A small guide".toByteArray()
            }
        })
        val listing = client.discover(two)
        for (link in listing.pages) {
            assertTrue(client.open(listing, link.destination) is PageRead.Document)
        }
        assertEquals(listOf("default" to "/dashboard-plugins/handbook/guide.html",
            "ivy" to "/dashboard-plugins/@ivy/handbook/text/intro.md"), calls.toList())
    }

    @Test fun gatewayAndRosterChangesInvalidatePendingRepliesAndOldDirectories() = runBlocking {
        for (changed in listOf(one.copy(account = "other"), one.copy(demo = true),
            one.copy(selected = "wren"), one.copy(roster = listOf("wren")))) {
            val active = AtomicReference(one)
            val client = reader(current = active::get, json = { _, profile ->
                active.set(changed)
                notes(profile, "Obsolete")
            })
            val listing = client.discover(one)
            val id = listing.pages.single().destination
            assertEquals(PageRead.Problem(PluginPageIssue.CHANGED), client.open(listing, id))
            assertEquals(PageRead.Problem(PluginPageIssue.CHANGED), client.open(listing, id))
            active.set(one)
            val stale = reader(current = active::get, bytes = { _, _ ->
                active.set(changed)
                catalog(dashboard())
            }).discover(one)
            assertTrue(stale.pages.isEmpty())
            assertEquals(PluginPageIssue.CHANGED, stale.problem)
        }
    }

    @Test fun profileMismatchAndBadResultsNeverShowAsEmptyOrReportServerText() = runBlocking {
        for (result in listOf(notes("default", "Foreign"), JSONObject(), JSONObject().put("notes", false),
            notes("ivy", "Hidden").put("ok", false), notes("ivy", "Hidden").put("plugin", "other"),
            notes("ivy", "Hidden").put("PrOfIlE", "herald"),
            notes("ivy", "Hidden").put("page_key", "/wrong"),
            notes("ivy", "Hidden").apply { getJSONArray("notes").getJSONObject(0).put("profile", "wren") })) {
            val client = reader(json = { _, _ -> result })
            val listing = client.discover(one)
            assertEquals(PageRead.Problem(PluginPageIssue.INVALID), client.open(listing, listing.pages.single().destination))
        }
        val denied = reader(json = { _, _ -> throw IllegalStateException("Sensitive detail") })
        val listing = denied.discover(one)
        val failure = denied.open(listing, listing.pages.single().destination)
        assertEquals(PageRead.Problem(PluginPageIssue.FAILED), failure)
        assertFalse(failure.toString().contains("Sensitive"))
    }

    @Test fun shorterTransportDeadlineBecomesARetryableFailure() = runBlocking {
        val client = reader(json = { _, _ -> withTimeout(10L) { awaitCancellation() } })
        val listing = client.discover(one)
        assertEquals(PageRead.Problem(PluginPageIssue.TIMEOUT), client.open(listing, listing.pages.single().destination))
    }

    @Test fun selectingANewBotCancelsTheFirstReadAndNeverPublishesItsBody() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        val ready = CompletableDeferred<Unit>()
        val shown = mutableListOf<String>()
        val client = reader(two, json = { _, profile ->
            if (profile == "default") {
                started.complete(Unit)
                try { awaitCancellation() } finally { cancelled.complete(Unit) }
            }
            notes(profile, "Ivy only")
        })
        val listing = client.discover(two)
        val choice = MutableStateFlow(listing.pages.first().destination)
        val next = listing.pages.last().destination
        val job = launch {
            client.observe(two, choice) { state ->
                val entries = state.content as? PageRead.Records
                if (entries != null) {
                    shown.add(entries.rows.single().title)
                    ready.complete(Unit)
                }
            }
        }
        try {
            withTimeout(5_000) {
                started.await()
                choice.value = next
                cancelled.await()
                ready.await()
            }
        } finally {
            job.cancelAndJoin()
        }
        assertEquals(listOf("Ivy only"), shown)
    }

    @Test fun leavingThePageCancelsWorkAndReentryChecksRemoval() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val stopped = CompletableDeferred<Unit>()
        var installed = true
        val client = reader(bytes = { _, _ -> if (installed) catalog(dashboard()) else catalog() },
            json = { _, _ ->
                entered.complete(Unit)
                try { awaitCancellation() } finally { stopped.complete(Unit) }
            })
        val id = client.discover(one).pages.single().destination
        val choice = MutableStateFlow(id)
        val job = launch { client.observe(one, choice) { assertNull(it.content) } }
        try {
            withTimeout(5_000) { entered.await() }
        } finally {
            job.cancelAndJoin()
        }
        assertTrue(stopped.isCompleted)
        installed = false
        val reopened = client.discover(one, id)
        assertNull(reopened.resolve(id))
        assertEquals(PageRead.Problem(PluginPageIssue.CHANGED), client.open(reopened, id))
    }
}

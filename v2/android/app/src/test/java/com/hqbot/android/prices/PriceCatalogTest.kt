package com.hqbot.android.prices

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PriceCatalogTest {
    private fun catalog(vararg rows: String) = requireNotNull(parsePrices(
        JSONObject().put("providers", JSONArray().apply { rows.forEach { put(JSONObject(it)) } }), 100L,
    ))

    @Test fun distinguishesExplicitFreeZeroUnknownPendingAndSubcentRates() {
        val prices = catalog("""{
            "slug":"quarry","name":"Quarry","models":["pebble","summit","cliff","tide","stone","stream"],
            "pricing":{
                "pebble":{"free":true,"input":"free","output":"free"},
                "summit":{"input":"0","output":"$0.00","free":false},
                "cliff":{"input":"0.0000042","output":"$1.25","cache":"$0.001"},
                "tide":{"input":"free","output":""},
                "stone":{"input":"-3","output":4,"free":"true"},
                "stream":{"free":true,"input":"0","output":"$3.00"}
            }}""",
            """{"slug":"harbor","models":["sail"],"pricing_pending":true}""")
        val quotes = prices.providers.first().models.map { it.price }
        assertEquals(PriceKind.Free, quotes[0].kind)
        assertEquals("$0.00 in · $0.00 out", quotes[1].summary)
        assertEquals("$0.0000042 in · $1.25 out · $0.001 cached", quotes[2].summary)
        assertEquals("Free in · Output unavailable", quotes[3].summary)
        assertEquals(PriceKind.Unknown, quotes[4].kind)
        assertEquals(PriceKind.Conflict, quotes[5].kind)
        assertEquals(PriceKind.Pending, prices.providers.last().models.single().price.kind)
    }

    @Test fun garbageNeverBecomesAZeroOrAnEstimate() {
        val wire = JSONObject("""{"providers":[{"slug":"grove","models":["leaf"]}]}""")
        val provider = wire.getJSONArray("providers").getJSONObject(0)
        for (bad in listOf(" ", "$-1", "1e-7", "NaN", "Infinity", "$0.1234567890123",
            "1.00 USD", "1,000", "unknown", 0, false, JSONObject(), JSONArray())) {
            val price = JSONObject().put("input", bad).put("free", "true")
            provider.put("pricing", JSONObject().put("leaf", price))
            assertEquals("Price unavailable", modelPriceSummary(wire, "leaf", "grove"))
        }
        val bad = JSONObject("""{"ok":false,"providers":[{"slug":"grove","models":["leaf"]}]}""")
        assertNull(modelPriceSummary(bad, "leaf", "grove"))
        assertNull(modelPriceSummary(JSONObject(), "leaf", "grove"))
    }

    @Test fun inclusionRequiresEvidenceAndMultipliersAreNotDollarPrices() {
        val data = catalog("""{
          "slug":"orchard","models":["sprout","canopy","sage","seed:free","bud"],
          "plan_usage":{"kind":"usage_window","plan":"Studio","subscription_model_ids":["sprout"]},
          "usage_multipliers":{"sprout":3,"canopy":2.5,"bud":200000},
          "usage_basis":"sprout","usage_basis_name":"Sprout","usage_free_models":["sage"],
          "pricing":{"canopy":{"input":"$0.25","output":"1"}}}""",
            """{"slug":"custom:orchard","models":["canopy"],"free_tier":true}""",
            """{"slug":"made-up-oauth","models":["canopy"]}""")
        val rates = data.providers.first().models.map { it.price }
        assertEquals(PriceKind.Included, rates[0].kind)
        assertNull(rates[0].multiplier)
        assertEquals("2.5× plan usage vs. Sprout", rates[1].multiplier)
        assertEquals("$0.25 in · $1.00 out", rates[1].summary)
        assertEquals(PriceKind.Free, rates[2].kind)
        assertEquals(PriceKind.Unknown, rates[3].kind)
        assertNull(rates[4].multiplier)
        assertTrue(data.providers.drop(1).all { it.models.single().price.kind == PriceKind.Unknown })
    }

    @Test fun oneIdentityPerProviderKeepsNamespacedAndCaseSensitiveModelIdsDistinct() {
        val data = catalog(
            """{"slug":"quarry","models":["sky","Sky"],"aliases":["cloud"],"is_current":true}""",
            """{"slug":"Orchard","name":"Orchard Lab","aliases":["tree","cloud"],
                "models":["sprout","forest/Sky[1m]","forest/Sky[1m]","Sky"],
                "capabilities":{"forest/Sky[1m]":{"context_window":64000},"Sky":{"context_window":4.5}},
                "pricing":{"Sky":{"input":"2","output":"8"}}}""",
            """{"slug":"hidden","authenticated":false,"models":["wisp"]}""")
        val current = PriceKey("forest/Sky[1m]", "Orchard")
        assertEquals(2, data.providers.size)
        assertEquals(current, data.current(current.model, "tree"))
        assertEquals(current, data.current(current.model, "orchard"))
        assertNull(data.current("Sky", "cloud"))
        assertNull(data.current("sky", "Orchard"))
        assertNull(data.current("Sky", ""))
        assertEquals(current, data.search("", null, current).first().models.first().key)
        val found = data.search(" LAB   sky 1m ", null, current).single().models.single()
        assertEquals(PriceKind.Unknown, found.price.kind)
        assertEquals(64_000L, found.context)
        assertNull(data.entry(PriceKey("Sky", "Orchard"))!!.model.context)
        assertTrue(data.search("sky lab", "quarry", current).isEmpty())
        assertEquals(2, data.search("sky", "quarry", current).single().models.size)
    }

    @Test fun shortPickerSummaryUsesOnlyTheExactModelAndOneVerifiedProvider() {
        val wire = JSONObject("""{"providers":[{"slug":"orchard","aliases":["grove"],
            "models":["canopy","custom/canopy"],"pricing":{"canopy":{"input":"1.5","output":"3","cache":"0.05"}},
            "usage":{"windows":[{"label":"Week","used_percent":74},{"label":"Large","used_percent":99,"scope":"model"}]}}]}""")
        assertEquals("$1.50 in · $3.00 out per 1M tokens · Week · 26% left",
            modelPriceSummary(wire, "canopy", "grove"))
        assertEquals("Price unavailable · Week · 26% left", modelPriceSummary(wire, "custom/canopy", "orchard"))
        assertNull(modelPriceSummary(wire, "Canopy", "orchard"))
        assertNull(modelPriceSummary(wire, "canopy", "other"))
    }

    @Test fun untrustedRowsDoNotReachDisplaySearchOrSelection() {
        val data = catalog(
            """{"slug":"orchard","name":"https://example.com","models":["leaf",{},null,"../bad",
                "sprout\nextra","key=value","sk-fiction","code@example.com","https://example.com",
                "safe\u202eunsafe"],"warning":"never render this","aliases":["secret-key","grove"],
                "api_url":"https://example.com","pricing":{"leaf":{"input":{"secret":"value"}}}}""",
            """{"slug":"broken","models":["leaf"],"authenticated":"false"}""",
            """{"slug":"quarry","models":["a"]}""", """{"slug":"Quarry","models":["b"]}""",
            """{"slug":"https://example.com","models":["test"]}""")
        assertTrue(data.partial)
        assertEquals("orchard", data.providers.single().name)
        assertEquals("leaf", data.providers.single().models.single().key.model)
        assertEquals(setOf("grove"), data.providers.single().aliases)
        for (text in listOf("example", "secret", "never render", "sk-fiction", "key=value")) {
            assertFalse(data.toString().contains(text))
            assertTrue(data.search(text, null, null).isEmpty())
        }
    }

    @Test fun selectionsAreExplicitScopedAndReconciledWithoutReplacement() {
        val snapshot = catalog(
            """{"slug":"a","models":["leaf","bud"],"unavailable_models":["bud"]}""",
            """{"slug":"b","models":["leaf","reed"],"limit":{"scope":"models","models":{"reed":"2032-04-02T00:00:00Z"}}}""")
        val a = PriceKey("leaf", "a")
        val b = PriceKey("leaf", "b")
        val extra = PriceKey("bud", "a")
        val restricted = PriceKey("reed", "b")
        val empty = ComparedModels()
        assertNull(empty.choice(snapshot, a, null, 100))
        val pair = empty.toggle(a).toggle(b)
        assertEquals(listOf(a, b), pair.toggle(extra).keys)
        assertNull(pair.choice(snapshot, a, a, 100))
        assertEquals(b, pair.choice(snapshot, b, a, 100))
        assertNull(empty.toggle(extra).choice(snapshot, extra, null, 100))
        assertNull(empty.toggle(restricted).choice(snapshot, restricted, null, 100))
        assertEquals(restricted, empty.toggle(restricted).choice(snapshot, restricted, null, 2_000_000_000_000))
        assertEquals(listOf(b), pair.toggle(a).keys)
        val next = catalog("""{"slug":"a","models":["leaf","new"]}""")
        assertEquals(listOf(a), pair.reconcile(next).keys)
        assertNull(pair.choice(next, b, null, 100))
    }

    @Test fun malformedAvailabilityIsNeverAReasonToOfferAnUnverifiedChoice() {
        val data = catalog(
            """{"slug":"quarry","models":["pebble"],"unavailable_models":[{"id":"pebble"}]}""",
            """{"slug":"orchard","models":["sprout"],"limit":{"scope":"models","models":{"sprout":"bad"}}}""",
        )
        assertTrue(data.partial)
        for (row in data.providers) {
            val key = row.models.single().key
            assertNull(ComparedModels().toggle(key).choice(data, key, null, 10_000))
        }
    }

    @Test fun boundedCatalogReportsTruncation() {
        val models = JSONArray()
        repeat(4_500) { models.put("sprout-$it") }
        val row = JSONObject().put("slug", "orchard").put("models", models)
        val data = requireNotNull(parsePrices(JSONObject().put("providers", JSONArray().put(row)), 200))
        assertTrue(data.partial)
        assertEquals(4096, data.providers.single().models.size)
    }
}

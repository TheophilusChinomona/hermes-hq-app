package com.hqbot.android.clawcatalog

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** In-memory bridge for contract tests. No Android runtime, connection or system clock is needed. */
internal class CatalogFixture(
    owner: CatalogOwner = CatalogOwner("sample", "otto", listOf("otto"), readOnly = false, sample = true),
) {
    val source = CatalogSamples()
    val reads = mutableListOf<Pair<String, JSONObject>>()
    val writes = mutableListOf<Pair<String, JSONObject>>()
    val denied = mutableSetOf<String>()
    var active = true
    var time = 0L
    var intercept: (String, JSONObject) -> Unit = { _, _ -> }
    var beforeConsume: (ReviewedCatalogAction) -> Unit = {}
    var dispatch: (ReviewedCatalogAction) -> JSONObject = { source.submit(it) }
    var retained: ReviewedCatalogAction? = null

    val reader = CatalogReader(owner, { active }, { it !in denied }) { method, params ->
        assertTrue("A mutation reached the read transport", method in catalogReadScopes)
        reads += method to JSONObject(params.toString())
        source.read(method, params).also { intercept(method, it) }
    }
    val reviewer = ReviewedCatalogAction.Reviewer(reader, { action ->
        retained = action
        beforeConsume(action)
        dispatch(action)
    }, { time }).apply { foreground(true) }

    fun capture(reply: JSONObject = JSONObject().put("ok", true)) {
        dispatch = { action ->
            val params = action.consume()
            writes += action.method to params
            reply
        }
    }

    suspend fun skill(reference: String = "@ivy/star-chart", version: String? = null): CatalogDetail {
        val row = reader.searchSkills(CatalogQuery()).rows.single { it.card.id == reference }
        return reader.detail(row, version)
    }

    suspend fun plugin(id: String = "paper-atlas"): CatalogDetail {
        val row = reader.browsePlugins(CatalogQuery()).rows.single { it.card.id == "catalog:$id" }
        return reader.detail(row)
    }

    suspend fun installedSkill(key: String = "field-notes"): CatalogDetail =
        reader.detail(reader.skills().rows.single { it.card.id == key })

    suspend fun installedPlugin(id: String = "gallery"): CatalogDetail =
        reader.detail(reader.plugins().rows.single { it.card.id == id })

    fun stage(detail: CatalogDetail): CatalogReview =
        requireNotNull(reviewer.stage(detail, detail.activeVersion))

    suspend fun approve(detail: CatalogDetail): CatalogOutcome = reviewer.confirm(stage(detail))
}

internal fun JSONObject.assertFields(vararg expected: Pair<String, Any>) {
    assertEquals(expected.map { it.first }.toSet(), keys().asSequence().toSet())
    for ((name, value) in expected) assertEquals(name, value, get(name))
}

internal suspend fun expectProblem(problem: CatalogProblem, block: suspend () -> Unit) {
    try {
        block()
        throw AssertionError("Expected catalog failure")
    } catch (failure: CatalogFailure) {
        assertEquals(problem, failure.problem)
    }
}

internal fun assertConsumed(action: ReviewedCatalogAction) {
    try {
        action.consume()
        throw AssertionError("The action was consumed twice")
    } catch (_: IllegalStateException) {
        // A retained, expired or consumed action must be unusable.
    }
}

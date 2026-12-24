package com.hqbot.android.clawboard

import org.json.JSONArray
import org.json.JSONObject

/** Fictional, per-composition data. No API, account, files or network are involved. */
internal class WorkboardDemo(changed: () -> Unit = {}) {
    private val cards = linkedMapOf(
        "sample-proof" to JSONObject(
            """{"id":"sample-proof","title":"Review the print proof","notes":"Check the blue ink.",
                "labels":["print","proof"],"agentId":"wren","status":"review","priority":"high","updatedAt":10,
                "metadata":{"automation":{"boardId":"default"}}}""",
        ),
        "sample-paper" to JSONObject(
            """{"id":"sample-paper","boardId":"studio","title":"Pick the paper stock","labels":["print"],
                "status":"done","priority":"normal","updatedAt":11,"metadata":{"archivedAt":11}}""",
        ),
    )
    private var revision = 11L
    val owner = BoardOwner(
        "sample", "otto", setOf("otto", "ivy", "wren"), readOnly = false,
        grants = boardReadScopes.keys + boardWriteScopes.keys, demo = true,
    )
    val link = BoardLink(owner, { true }, { method, params -> read(method, params) }, { submit(it) }, changed)

    fun contains(cardId: String?, boardId: String?): Boolean =
        (boardId == null || boardId in setOf("__all__", "default", "studio")) && (cardId == null || cardId in cards)

    fun read(method: String, params: JSONObject): JSONObject = when (method) {
        CARD_LIST -> {
            check(params.length() == 0)
            JSONObject().put("boards", JSONArray(
                """[{"id":"default","name":"Print shop","kind":"cards","archived":2},
                    {"id":"studio","name":"Studio","kind":"cards"},
                    {"id":"discussions","name":"Discussions","kind":"sessions"},
                    {"id":"past","name":"Earlier work","kind":"cards","archivedAt":8}]""",
            )).put("statuses", JSONArray(boardStatuses))
                .put("cards", JSONArray(cards.values.map { JSONObject(it.toString()) }))
        }
        CHAT_LIST -> {
            check(params.getString("agentId") == owner.profile)
            JSONObject().put("sessions", JSONArray(
                """[{"key":"agent:otto:paper","label":"Paper samples","agentId":"otto"},
                    {"key":"agent:otto:proof","label":"Proof review","agentId":"otto"},
                    {"key":"agent:otto:cron:summary","label":"Scheduled summary","createdVia":"cron"}]""",
            ))
        }
        else -> error("Unsupported sample read.")
    }

    fun submit(action: ReviewedBoardAction): JSONObject {
        val params = action.consume()
        val id = if (action.method == BoardOperation.Create.method) {
            val id = "sample-${++revision}"
            val metadata = JSONObject().put("automation", JSONObject().put("boardId", params.getString("boardId")))
            if (params.has("templateId")) metadata.put("templateId", params.getString("templateId"))
            cards[id] = params.put("id", id).put("metadata", metadata).put("updatedAt", revision)
            id
        } else {
            val id = params.getString("id")
            val card = cards.getValue(id)
            if (params.getLong("expectedUpdatedAt") != card.getLong("updatedAt")) return JSONObject().put("ok", false)
            when (action.method) {
                BoardOperation.Edit.method -> {
                    val patch = params.getJSONObject("patch")
                    listOf("title", "notes", "priority", "agentId", "labels").forEach { card.put(it, patch.get(it)) }
                }
                BoardOperation.Move.method -> card.put("status", params.getString("status"))
                BoardOperation.Archive.method -> {
                    val meta = card.getJSONObject("metadata")
                    if (params.getBoolean("archived")) meta.put("archivedAt", revision + 1) else meta.remove("archivedAt")
                }
                else -> error("Unsupported sample change.")
            }
            card.put("updatedAt", ++revision)
            id
        }
        return JSONObject().put("ok", true).put("id", id)
    }

    fun samples(): List<BoardCard> {
        val snapshot = read(CARD_LIST, JSONObject())
        return cards.keys.map { checkNotNull(readBoard(snapshot, it).card) }
    }
}

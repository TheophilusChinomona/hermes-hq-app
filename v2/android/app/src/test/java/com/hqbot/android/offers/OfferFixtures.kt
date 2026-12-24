package com.hqbot.android.offers

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull

internal fun obj(vararg fields: Pair<String, Any?>) = JSONObject().apply {
    for ((key, value) in fields) put(key, value ?: JSONObject.NULL)
}
internal fun arr(vararg items: Any?) = JSONArray().apply { items.forEach { put(it ?: JSONObject.NULL) } }
internal fun JSONObject.duplicate() = JSONObject(toString())
internal fun JSONObject.first(key: String) = getJSONArray(key).getJSONObject(0)

internal const val PROFILE = "ivy"
internal const val CHAT = "studio-chat"
internal const val BASE = "/api/plugins/hermes-hq-push/tasks"
internal val studioScope = OfferScope("fictional-studio", PROFILE, CHAT, demo = false)

internal fun tool(name: String, result: Any, args: JSONObject = obj(), callId: String = "call-a") =
    obj("role" to "tool", "tool_call_id" to callId, "name" to name, "args" to args, "result" to result)

internal fun start(name: String, args: JSONObject, id: String = "call-a") =
    obj("role" to "assistant", "content" to "", "tool_calls" to arr(
        obj("type" to "function", "id" to id, "function" to obj("name" to name, "arguments" to args.toString()))))

internal fun task(id: String = "desk", title: String = "Measure the welcome desk", rev: Int = 3) =
    obj("id" to id, "title" to title, "rev" to rev, "who" to "me", "status" to "open", "bot" to null, "chat" to obj())

internal fun closing() = task().put("offer", obj("kind" to "done", "by" to PROFILE,
    "text" to "The measurements are in the drawing.", "at" to "2031-03-04T08:30:00Z"))

internal fun closeArgs() = obj("id" to "desk", "offer_done" to "The measurements are in the drawing.")
internal fun closeRow(task: JSONObject = closing()) = tool("tasks_update", task, closeArgs())
internal fun listOffer(id: String = "tour") = obj(
    "id" to id, "list" to "Studio tours", "bot" to PROFILE, "session_id" to CHAT,
    "state" to "new", "new" to true, "why" to "Plan the walk-through.",
    "tasks" to arr(obj("title" to "Confirm tour times")), "move" to arr(), "added" to arr(),
)
internal fun listRow(offer: JSONObject = listOffer()) =
    tool("tasks_offer", obj("offer" to offer), obj("list" to offer.getString("list")), "list-call")
internal fun goalOffer(kind: String = "plan", id: String = "first-plan"): JSONObject {
    val offer = obj("id" to id, "bot" to PROFILE, "session_id" to CHAT, "kind" to kind, "state" to "new",
        "title" to "Open the studio", "goal" to if (kind == "goal") null else "studio",
        "tasks" to arr(obj("title" to "Draft an invitation", "who" to "bot", "bot" to PROFILE)))
    if (kind == "plan" || kind == "goal") offer.put("milestones", arr(obj("title" to "Trial class")))
    if (kind == "checkin") offer.put("summary", "The tables are ready. Invitations are next.")
    return offer
}
internal fun goalRow(kind: String = "plan", id: String = "first-plan") =
    tool("goals_offer", obj("id" to id, "kind" to kind, "offer" to "waiting"),
        obj("kind" to kind, "goal" to if (kind == "goal") null else "studio"), "plan-call")
internal fun goal() = obj("id" to "studio", "lead" to PROFILE, "title" to "Open the studio", "rev" to 8,
    "status" to "active", "milestones" to arr())

internal fun snapshot(
    tasks: JSONArray = arr(closing()),
    offers: JSONArray = arr(),
    sections: JSONArray = arr(),
    goals: JSONArray = arr(goal()),
) = obj("rev" to 20, "lists" to true, "goal_bots" to true, "settings" to obj("enabled" to true, "goals" to true),
    "tasks" to tasks, "offers" to offers, "goals" to goals, "sections" to sections)

internal data class Sent(val path: String, val method: String, val body: JSONObject?, val owner: String) {
    fun exact(verb: String, destination: String, vararg fields: Pair<String, Any>) {
        assertEquals(verb, method)
        assertEquals(destination, path)
        assertEquals("default", owner)
        val raw = requireNotNull(body)
        assertEquals(fields.map { it.first }.toSet(), raw.keys().asSequence().toSet())
        for ((key, value) in fields) {
            val actual = raw.get(key)
            if (value is Number) assertEquals(value.toLong(), (actual as Number).toLong())
            else assertEquals(value, actual)
        }
    }
}

/** An entirely in-process fixture exercising the normal, non-demo transport contract. */
internal class FakeApi(var data: JSONObject = snapshot()) : HqApi {
    override var accountId = studioScope.accountId
    override var profile = PROFILE
    override val profiles = listOf("default", PROFILE, "research")
    override var demo = false
    val requests = mutableListOf<Sent>()
    val writes get() = requests.filter { it.method != "GET" }
    val reads get() = requests.count { it.method == "GET" }
    var beforeRead: suspend (Int) -> Unit = {}
    var write: suspend (Sent) -> JSONObject = { throw AssertionError("Unexpected write") }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val call = Sent(path, method, body?.duplicate(), profile)
        requests += call
        assertEquals("default", profile)
        if (method != "GET") return write(call)
        assertEquals(BASE, path)
        assertNull(body)
        beforeRead(reads)
        return data.duplicate()
    }

    fun bump() { data.put("rev", data.getLong("rev") + 1) }

    fun patch(call: Sent): JSONObject {
        val record = data.first("tasks")
        val body = requireNotNull(call.body)
        assertEquals(record.getLong("rev"), body.getLong("rev"))
        if (body.has("keep_open")) record.getJSONObject("offer").put("kept", true)
        else {
            record.put("status", body.getString("status"))
            record.remove("offer")
        }
        record.put("rev", record.getLong("rev") + 1)
        bump()
        return record.duplicate()
    }

    fun answer(offer: JSONObject = data.first("offers")): JSONObject {
        bump()
        return obj("offer" to offer, "rev" to data.getLong("rev"),
            "goals" to data.getJSONArray("goals"), "sections" to data.getJSONArray("sections")).duplicate()
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject = throw AssertionError("No prompt RPC")
    override suspend fun download(path: String, profile: String): ByteArray = throw AssertionError("No downloads")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("No uploads")
}

internal class ChatFixture(val api: FakeApi = FakeApi()) {
    var connection: OfferConnection? = OfferConnection(api, studioScope, connected = true, writable = true)
    val invalidations = mutableListOf<OfferScope>()
    val session = OfferSession(studioScope, { connection }) { invalidations += it }
    val state get() = session.state.value
    val only get() = state.cards.values.single()
    val parser = OfferParser(studioScope)

    suspend fun load(vararg rows: JSONObject) {
        session.setReplies(rows.flatMap { parser.parse(it) })
        session.refresh()
    }

    suspend fun decide(action: OfferAction, card: OfferCardState = only): OfferReview {
        val review = requireNotNull(session.review(card, action))
        session.confirm(review)
        return review
    }
}

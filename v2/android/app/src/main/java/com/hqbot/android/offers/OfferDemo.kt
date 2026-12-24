package com.hqbot.android.offers

import com.hqbot.android.HqApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

enum class OfferDemoFault { NONE, REJECT, LOSE_ANSWER }

data class OfferDemoState(
    val replies: List<ReplyOffer>,
    val connected: Boolean,
    val generation: Long,
    val fault: OfferDemoFault,
    val canRevisePlan: Boolean,
    val canReviseList: Boolean,
    val sharedItems: List<String>,
)

private fun demoObject(vararg pairs: Pair<String, Any?>) = JSONObject().apply {
    for ((key, value) in pairs) put(key, value ?: JSONObject.NULL)
}
private fun demoArray(values: Iterable<*>) = JSONArray().apply { values.forEach { put(it) } }
private fun JSONObject.demoCopy() = JSONObject(toString())

/**
 * A fictional, in-memory Tasks service. The studio, tour and workshop follow WorkDemo's
 * vocabulary and wire format. This instance owns its own proposals so a simulated failure,
 * revision or reset cannot change the parent's Work demo, chat or any live account.
 */
class OfferDemo(
    override val accountId: String = "studio-demo",
    override val profile: String = "ivy",
    sessionId: String = "studio-visit",
) : HqApi {
    override val demo = true
    override val profiles = listOf(profile, "default", "ivy", "research").distinct()
    val scope = OfferScope.forChat(this, sessionId)
    private val tasks = linkedMapOf<String, JSONObject>()
    private val offers = linkedMapOf<String, JSONObject>()
    private val sections = linkedMapOf("studio" to demoObject("id" to "studio", "name" to "Studio move"))
    private val goal = demoObject("id" to "move", "rev" to 3, "title" to "Open the new studio",
        "status" to "active", "lead" to profile, "milestones" to JSONArray())
    private val history = JSONArray()
    private var boardRev = 10
    private var connected = true
    private var generation = 0L
    private var fault = OfferDemoFault.NONE
    private val mutable: MutableStateFlow<OfferDemoState>
    val state: StateFlow<OfferDemoState>

    init {
        require(scope.owns(this))
        proposeList(revised = false)
        proposePlan(revised = false)
        closure("sign", "Review the new entrance sign", "The final lettering is on the proof.")
        closure("desk", "Measure the welcome desk", "The new measurements are on the floor plan.")
        mutable = MutableStateFlow(snapshot())
        state = mutable.asStateFlow()
    }

    fun connection(): OfferConnection {
        val model = state.value
        return OfferConnection(this, scope, connected = model.connected, writable = true, generation = model.generation)
    }

    private fun result(name: String, id: String, args: JSONObject, result: JSONObject) {
        history.put(demoObject("role" to "assistant", "tool_calls" to demoArray(listOf(
            demoObject("id" to id, "type" to "function",
                "function" to demoObject("name" to name, "arguments" to args.toString()))))))
        history.put(demoObject("role" to "tool", "tool_call_id" to id, "tool_name" to name, "content" to result.toString()))
    }

    private fun proposeList(revised: Boolean) {
        val id = if (revised) "tour-revised" else "tour"
        val list = if (revised) "Weekend studio tours" else "Studio tours"
        val proposal = demoObject("id" to id, "state" to "new", "bot" to profile, "session_id" to scope.sessionId,
            "list" to list, "new" to true, "why" to "Keep the walk-through ready.",
            "tasks" to demoArray(listOf(demoObject("title" to if (revised) "Confirm weekend tour times" else "Confirm tour times"),
                demoObject("title" to "Reserve a welcome desk"))))
        offers[id] = proposal
        result("tasks_offer", id, demoObject("list" to list), demoObject("offer" to proposal))
    }

    private fun proposePlan(revised: Boolean) {
        val id = if (revised) "fit-revised" else "fit-plan"
        val milestone = if (revised) "Test a small class" else "Finish the workshop"
        val proposal = demoObject("id" to id, "kind" to "plan", "state" to "new", "bot" to profile,
            "session_id" to scope.sessionId, "goal" to "move", "title" to goal.getString("title"),
            "built_on" to demoArray(listOf("A weekend workshop with room for eight")),
            "setup" to demoObject("why" to "Make space for small classes."),
            "milestones" to demoArray(listOf(demoObject("title" to milestone))),
            "tasks" to demoArray(listOf(
                demoObject("title" to if (revised) "Invite two neighbors to a trial class" else "Order the workshop stools",
                    "who" to "me", "milestone" to milestone),
                demoObject("title" to "Draft the workshop checklist", "who" to "bot", "bot" to profile))))
        offers[id] = proposal
        result("goals_offer", id, demoObject("kind" to "plan", "goal" to "move"),
            demoObject("offer" to "waiting", "id" to id, "kind" to "plan"))
    }

    private fun closure(id: String, title: String, reason: String) {
        val task = demoObject("id" to id, "rev" to 1, "title" to title, "who" to "me", "status" to "open",
            "section" to "studio", "offer" to demoObject("kind" to "done", "by" to profile, "text" to reason))
        tasks[id] = task
        result("tasks_update", id, demoObject("id" to id, "offer_done" to reason), task)
    }

    private fun snapshot(): OfferDemoState {
        val lines = buildList {
            val milestones = goal.getJSONArray("milestones")
            for (i in 0 until milestones.length()) {
                add(milestones.getJSONObject(i).getString("title") + " · Milestone · " + goal.getString("title"))
            }
            for (task in tasks.values) {
                val destination = task.idOrNull("section")?.let { sections[it]?.getString("name") }
                    ?: if (task.opt("goal") == "move") goal.getString("title") else "No list"
                val status = when {
                    task.opt("status") == "done" -> "Done"
                    task.optJSONObject("offer")?.opt("kept") == true -> "Kept open"
                    else -> "Open"
                }
                add(task.getString("title") + " · " + destination + " · " + status)
            }
        }
        return OfferDemoState(OfferParser(scope).history(history), connected, generation, fault,
            offers["fit-plan"]?.opt("state") == "new", offers["tour"]?.opt("state") == "new", lines)
    }

    /** Insert a fictional Bot reply only. Never inspect or send the user's draft. */
    @Synchronized
    fun showRevision(kind: OfferKind) {
        val prior = when (kind) {
            OfferKind.LIST -> "tour"
            OfferKind.PLAN -> "fit-plan"
            else -> return
        }
        if (!connected || offers[prior]?.opt("state") != "new") return
        offers.remove(prior)
        if (kind == OfferKind.PLAN) proposePlan(true) else proposeList(true)
        boardRev++
        mutable.value = snapshot()
    }

    @Synchronized
    fun setConnected(value: Boolean) {
        if (connected != value) {
            connected = value
            generation++
            mutable.value = snapshot()
        }
    }

    @Synchronized
    fun nextWrite(value: OfferDemoFault) {
        fault = value
        mutable.value = snapshot()
    }

    private fun board() = demoObject("rev" to boardRev, "lists" to true, "goal_bots" to true,
        "settings" to demoObject("enabled" to true, "goals" to true),
        "tasks" to demoArray(tasks.values), "offers" to demoArray(offers.values),
        "goals" to demoArray(listOf(goal)), "sections" to demoArray(sections.values))

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        synchronized(this) {
            check(connected && profile == SHARED_PROFILE)
            if (method == "GET" && path == TASKS_PATH && body == null) return@synchronized board().demoCopy()
            val mode = fault
            fault = OfferDemoFault.NONE
            val result = when {
                mode == OfferDemoFault.REJECT -> demoObject("ok" to false)
                method == "POST" && path.startsWith("$TASKS_PATH/offers/") ->
                    answer(path.removePrefix("$TASKS_PATH/offers/"), requireNotNull(body))
                method == "PATCH" && path.startsWith("$TASKS_PATH/") ->
                    patch(path.removePrefix("$TASKS_PATH/"), requireNotNull(body))
                else -> error("Unsupported studio action.")
            }
            mutable.value = snapshot()
            if (mode == OfferDemoFault.LOSE_ANSWER) error("The studio reply was interrupted.")
            result.demoCopy()
        }

    private fun patch(id: String, body: JSONObject): JSONObject {
        val task = tasks[id] ?: return demoObject("ok" to false)
        if (task.revision() != body.revision()) return demoObject("detail" to demoObject("task" to task))
        when {
            body.flag("keep_open") == true -> task.getJSONObject("offer").put("kept", true)
            body.words("status") in setOf("open", "done") -> {
                task.put("status", body.getString("status"))
                task.remove("offer")
            }
            else -> return demoObject("ok" to false)
        }
        boardRev++
        return task.put("rev", task.revision() + 1)
    }

    private fun answer(id: String, body: JSONObject): JSONObject {
        val offer = offers[id] ?: return demoObject("ok" to false)
        val plan = offer.opt("kind") == "plan"
        val action = body.getString("action")
        if (offer.opt("state") != (if (action == "undo") "accepted" else "new")) return demoObject("ok" to false)
        val sectionId = "section-$id"
        when (action) {
            "decline" -> offer.put("state", "declined")
            "accept" -> {
                val listed = !plan && body.getBoolean("list")
                if (listed) sections[sectionId] = demoObject("id" to sectionId, "name" to offer.getString("list"), "bot" to profile)
                if (plan) {
                    check(body.getBoolean("plan") && body.getBoolean("in_goal"))
                    val milestone = offer.getJSONArray("milestones").getJSONObject(0).demoCopy().put("id", "trial")
                    goal.getJSONArray("milestones").put(milestone)
                    goal.put("why", offer.getJSONObject("setup").getString("why")).put("rev", goal.revision() + 1)
                    offer.put("made_milestones", JSONArray().put("trial")).put("in_goal", true)
                } else offer.put("listed", listed)
                val rows = offer.getJSONArray("tasks")
                val added = JSONArray()
                for (index in 0 until rows.length()) {
                    val task = rows.getJSONObject(index).demoCopy()
                    val key = "$id-item-$index"
                    task.put("id", key).put("rev", 1).put("status", "open")
                    if (!task.has("who")) task.put("who", "me")
                    if (listed) task.put("section", sectionId)
                    if (plan) task.put("goal", "move")
                    if (task.has("milestone")) task.put("milestone", "trial")
                    tasks[key] = task
                    added.put(key)
                }
                offer.put("state", "accepted").put("added", added)
            }
            "undo" -> {
                offer.values("added", 20).forEach { tasks.remove(it as String) }
                sections.remove(sectionId)
                if (plan) {
                    goal.put("milestones", JSONArray()).put("rev", goal.revision() + 1)
                    goal.remove("why")
                    offer.remove("made_milestones")
                }
                offer.put("state", "undone").put("added", JSONArray())
            }
            else -> return demoObject("ok" to false)
        }
        boardRev++
        return demoObject("rev" to boardRev, "offer" to offer, "sections" to demoArray(sections.values),
            "goals" to demoArray(listOf(goal)))
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("No chat calls in the studio.")
    override suspend fun download(path: String, profile: String): ByteArray = error("No downloads in the studio.")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("No uploads in the studio.")
}

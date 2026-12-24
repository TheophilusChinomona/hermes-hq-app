package com.hqbot.android

import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** Memory indices can move between reads. A fingerprinted ID is tied to the entry's text. */
private val memoryEntry = Regex("""memory:(memory|profile):[0-9]{1,10}:([0-9a-f]{12})""")
internal fun identifiedNote(id: String, content: String): Boolean {
    val match = memoryEntry.matchEntire(id) ?: return false
    return content.isNotBlank() && digest(content.trim()).take(12) == match.groupValues[2]
}

internal fun validNoteBody(text: String) = text.isNotBlank() && text.length <= 32768 &&
    text.none { it == '\u0000' } && text.lineSequence().none { it.trim() == "§" }

internal class LearningEntry(
    val id: String, val content: String, val memory: Boolean, val writable: Boolean,
    val account: String, val profile: String,
) {
    override fun toString() = "Learning entry"
}

internal suspend fun HqApi.learningEntry(star: Star, history: Boolean): LearningEntry {
    val owner = accountId
    val bot = profile
    val data = if (history) rpc("learning.detail", obj("id" to star.id))
        else request("/api/learning/node?id=" + encode(star.id))
    if (owner != accountId || bot != profile ||
        (data.has("profile") && data.opt("profile") != bot) || data.opt("ok") == false ||
        (data.has("id") && data.opt("id") != star.id)) throw GatewayError("This entry is no longer available.")
    val body = data.opt("content") as? String ?: throw GatewayError("This Bot didn’t return the entry.")
    val memory = if (history) data.text("kind") == "memory" else star.memory
    val allowed = history && memory && star.memory && !readOnly && data.opt("id") == star.id &&
        data.opt("ok") == true && !data.optBoolean("read_only") && data.opt("can_write") != false &&
        identifiedNote(star.id, body)
    return LearningEntry(star.id, body, memory, allowed, owner, bot)
}

/** The gateway issues a new ID for edited text. Reload the history after either change. */
internal suspend fun HqApi.changeLearningNote(
    star: Star, entry: LearningEntry, replacement: String?, current: () -> Boolean,
) {
    fun checkOwner() {
        if (!current() || !entry.writable || readOnly || profile != entry.profile || accountId != entry.account ||
            !star.memory || star.id != entry.id || !identifiedNote(star.id, entry.content)) throw statusError(409)
    }
    checkOwner()
    val next = replacement?.trim()
    if (next != null && (!validNoteBody(next) || next == entry.content.trim()))
        throw GatewayError("Enter one changed memory note.")
    val latest = learningEntry(star, true)
    checkOwner()
    if (!latest.writable || latest.content != entry.content) throw statusError(409)
    val result = try {
        if (next == null) rpc("learning.delete", obj("id" to entry.id))
        else rpc("learning.edit", obj("id" to entry.id, "content" to next))
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        throw GatewayError("Couldn’t confirm the change. Refresh Memory before trying again.")
    }
    if (!current() || result.opt("ok") != true || (result.has("profile") && result.opt("profile") != entry.profile))
        throw GatewayError("Couldn’t verify the change. Refresh Memory to check the note.")
}

/** The sample reissues memory IDs on edit, just as Hermes does. No disk or gateway activity. */
internal class SampleLearning {
    private val notes = mutableListOf(
        "Bring the oak samples to Friday’s review.",
        "Studio tours take place on Thursday afternoons. Leave the gallery clear after lunch.",
        "Use warm white light for the entrance display. Allow a little space between the brass lamp and each paper print. Photograph each print twice to check for reflections."
    )
    private val skills = listOf("Print proofs", "Studio visit", "Schedule", "Floor plan", "Materials", "Entryway")
    private fun id(index: Int) = "memory:memory:" + index + ":" + digest(notes[index]).take(12)
    private fun skill(index: Int) = "studio-" + index
    private fun nodes(): List<JSONObject> {
        val labels = notes.mapIndexed { index, value ->
            obj("id" to id(index), "kind" to "memory", "label" to value.substringBefore('.').take(46),
                "fullLabel" to value.substringBefore('.').take(68), "category" to "Notes", "memorySource" to "memory")
        }
        return labels + skills.mapIndexed { index, name ->
            obj("id" to skill(index), "kind" to "skill", "label" to name, "category" to if (index % 2 == 0) "Studio" else "Design",
                "useCount" to if (index == 5) 0 else 12 - index * 2, "pinned" to (index == 0),
                "createdBy" to listOf("agent", "learn", "user")[index % 3])
        }
    }
    @Synchronized fun graph(): JSONObject {
        val edges = notes.indices.flatMap { i -> listOf(i, i + 3).map { j -> obj("source" to id(i), "target" to skill(j)) } }
        val cards = notes.map { obj("title" to "Studio notes", "body" to it) }
        return obj("nodes" to JSONArray(nodes()), "edges" to JSONArray(edges), "memory" to JSONArray(cards))
    }
    @Synchronized fun call(method: String, params: JSONObject): JSONObject {
        if (method == "learning.frames") return obj("buckets" to JSONArray().put(
            obj("label" to "Studio", "nodes" to JSONArray(nodes()))))
        val key = params.text("id")
        val i = notes.indices.find { id(it) == key }
        if (method == "learning.detail") {
            if (i != null) return obj("ok" to true, "id" to key, "kind" to "memory", "content" to notes[i])
            val skill = skills.indices.find { skill(it) == key } ?: throw statusError(404)
            return obj("ok" to true, "id" to key, "kind" to "skill",
                "content" to (if (skill == 0) "Check paper, ink and lighting before approving a print." else "Prepare the studio for " + skills[skill].lowercase() + "."))
        }
        if (i == null) throw statusError(409)
        when (method) {
            "learning.delete" -> notes.removeAt(i)
            "learning.edit" -> {
                val value = params.text("content")
                if (!validNoteBody(value) || value in notes) return obj("ok" to false)
                notes[i] = value
            }
            else -> throw statusError(404)
        }
        return obj("ok" to true)
    }
}

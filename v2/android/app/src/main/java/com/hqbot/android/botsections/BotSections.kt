package com.hqbot.android.botsections

import org.json.JSONArray
import org.json.JSONObject
import java.text.BreakIterator
import java.text.Normalizer
import java.util.Locale
import java.util.UUID
import kotlin.random.Random

/**
 * key is the exact Hermes profile name. For a pin in hermes-hq-pinned, supply its
 * pinnedFrom.id and pinnedFrom.name here when available. The editor also reads
 * the actual home from Hermes before preparing a write.
 */
data class SectionBot(
    val key: String,
    val name: String,
    val sectionId: String,
    val sectionName: String,
    val pinned: Boolean,
)

data class SectionRow(val id: String, val name: String, val members: List<String>)

/**
 * Pass the full, ordered roster and this account's dedicated document. Filter
 * pin and hidden rows for display afterwards. The last row is always Unassigned.
 * This is safe to call from composition. Neither input is mutated.
 */
fun botSections(bots: List<SectionBot>, state: JSONObject): List<SectionRow> =
    SectionBook.read(state).layout(bots).rows

/**
 * Optional persistence hook for a complete, fresh roster accepted by the parent.
 * Store the returned replacement only when it differs by identity. This keeps
 * an adopted section even after its last Bot leaves on another device. Call
 * only for a read issued after pending writes settled. It can retire deletion
 * markers once the old memberships are absent, allowing desktop IDs to be reused.
 *
 * Use a separate document per account. In demo use a fresh JSONObject held in
 * memory for that demo session, and replace it in memory on save. Discard it on
 * exit. The same botSections call projects demo edits over the fixture roster.
 */
fun adoptBotSections(
    bots: List<SectionBot>,
    state: JSONObject,
    accountId: String,
    demo: Boolean = false,
): JSONObject {
    val old = SectionBook.read(state)
    val scoped = old.scoped(accountId, demo) ?: return state
    var next = scoped.layout(bots).book
    if (!demo && (next.tombstones.isNotEmpty() || next.legacyAliases.isNotEmpty())) {
        val seen = buildSet<String> {
            for (bot in bots) {
                if (bot.sectionId.isNotBlank()) add(bot.sectionId)
                if (bot.sectionName.isNotBlank()) add(legacyId(bot.sectionName))
            }
        }
        next = next.copy(
            tombstones = next.tombstones.intersect(seen),
            legacyAliases = next.legacyAliases.filterKeys { it in seen },
        )
    }
    return if (next == old) state else next.json()
}

internal const val PINNED_SECTION = "hermes-hq-pinned"
internal const val UNASSIGNED = "Unassigned"
internal const val NAME_LIMIT = 40
private val headings = listOf(UNASSIGNED, "Pinned", "Hidden", "Hidden Bots", "Group Chats")

internal data class UserSection(val id: String, val name: String)

internal fun String.foldName(): String =
    Normalizer.normalize(trim(), Normalizer.Form.NFC).lowercase(Locale.ROOT)

private fun String.isHeading() = headings.any { it.equals(trim(), ignoreCase = true) }

private fun String.isUserId() = isNotBlank() && this != PINNED_SECTION && this != "unassigned"

internal fun SectionBot.hasSection() = sectionId.isUserId() ||
    (sectionId.isBlank() && sectionName.isNotBlank() && !sectionName.isHeading())

internal fun legacyId(name: String): String =
    "sec-legacy-" + UUID.nameUUIDFromBytes(name.foldName().toByteArray(Charsets.UTF_8))

internal fun nameProblem(value: String, records: List<UserSection>, except: String = ""): String? {
    val name = value.trim()
    if (name.isEmpty()) return "Enter a section name."
    if (name.any { it.isISOControl() || it == '\u2028' || it == '\u2029' }) {
        return "Keep the name on one line."
    }
    val boundaries = BreakIterator.getCharacterInstance(Locale.ROOT).apply { setText(name) }
    if (boundaries.next(NAME_LIMIT + 1) != BreakIterator.DONE) return "Use up to 40 characters."
    if (name.isHeading()) return "“$name” is already a heading in the Bots list."
    if (records.any { it.id != except && it.name.foldName() == name.foldName() }) {
        return "There’s already a section named “$name”."
    }
    return null
}

internal fun JSONObject.stringField(key: String) = opt(key) as? String ?: ""

internal data class SectionLayout(val book: SectionBook, val rows: List<SectionRow>) {
    private val byBot by lazy(LazyThreadSafetyMode.NONE) {
        val records = book.records.associateBy { it.id }
        buildMap<String, UserSection> {
            for (row in rows) {
                val item = records[row.id] ?: continue
                row.members.forEach { put(it, item) }
            }
        }
    }

    fun home(key: String): UserSection? = byBot[key]
}

/** Only demo assignments are stored here. Live membership always belongs to the Bot. */
internal data class SectionBook(
    val accountId: String? = null,
    val demo: Boolean = false,
    val records: List<UserSection> = emptyList(),
    val tombstones: Set<String> = emptySet(),
    val assignments: Map<String, String> = emptyMap(),
    // A partially landed rename can leave name-only Bots carrying the old label.
    // Map that old name's synthetic ID to the reviewed section until the retry.
    val legacyAliases: Map<String, String> = emptyMap(),
) {
    fun scoped(account: String, isDemo: Boolean): SectionBook? = when {
        accountId != null && (accountId != account || demo != isDemo) -> null
        accountId == null && demo && !isDemo -> null
        else -> copy(accountId = account, demo = isDemo)
    }

    /** A post-write roster may retire markers during the Undo window. */
    fun acceptsRefresh(next: SectionBook): Boolean =
        accountId == next.accountId && demo == next.demo &&
            records == next.records && assignments == next.assignments &&
            tombstones.containsAll(next.tombstones) &&
            next.legacyAliases.all { (key, id) -> legacyAliases[key] == id }

    fun newRecord(name: String): UserSection {
        var id: String
        do {
            val time = System.currentTimeMillis().toString(36)
            val suffix = Random.nextInt(60_466_176).toString(36).padStart(5, '0')
            id = "sec-$time-$suffix"
        } while (id in tombstones || records.any { it.id == id })
        return UserSection(id, name.trim())
    }

    fun reorder(id: String, delta: Int): SectionBook {
        val from = records.indexOfFirst { it.id == id }
        val to = from + delta
        if ((delta != -1 && delta != 1) || from < 0 || to !in records.indices) return this
        val next = records.toMutableList()
        next.add(to, next.removeAt(from))
        return copy(records = next)
    }

    fun remove(item: UserSection) = copy(
        records = records.filterNot { it.id == item.id },
        // Suppress both a stale ID and a stale name-only roster after deletion.
        tombstones = tombstones + item.id + legacyId(item.name) + legacyAliases.filterValues { it == item.id }.keys,
    )

    fun restore(item: UserSection, index: Int): SectionBook {
        val next = records.toMutableList()
        if (next.none { it.id == item.id }) next.add(index.coerceIn(0, next.size), item)
        return copy(
            records = next,
            tombstones = tombstones - item.id - legacyId(item.name) - legacyAliases.filterValues { it == item.id }.keys,
        )
    }

    fun layout(bots: List<SectionBot>): SectionLayout {
        val names = linkedMapOf<String, LinkedHashSet<String>>()
        val inputs = bots.filter { it.key.isNotBlank() }.distinctBy { it.key }.map { bot ->
            if (demo && bot.key in assignments) {
                bot.copy(sectionId = assignments.getValue(bot.key), sectionName = "")
            } else bot
        }
        for (bot in inputs) {
            val id = bot.sectionId
            val name = bot.sectionName.trim()
            if (id.isUserId() && id !in tombstones && name.isNotEmpty() && !name.isHeading()) {
                names.getOrPut(id) { linkedSetOf() }.add(name)
            }
        }

        // When a name-only section gains a real ID, keep its place. A section
        // with an explicit ID of its own is never merged with a namesake.
        val activeIds = inputs.mapTo(mutableSetOf()) { it.sectionId }
        val explicitByName = names.entries.groupBy { it.value.first().foldName() }
        val known = records.filter { it.id.isUserId() && it.id !in tombstones }.map { item ->
            val real = explicitByName[item.name.foldName()]?.singleOrNull()?.key
            if (real != null && item.id !in activeIds && item.id.startsWith("sec-legacy-") &&
                item.id == legacyId(item.name) && records.none { it.id == real }) {
                item.copy(id = real)
            } else item
        }.associateBy { it.id }

        // A split rename keeps this device's label until members agree. Resolve
        // name-only Bots after collecting explicit IDs so roster order can't split a section.
        val adopted = known.mapValues { (id, item) ->
            names[id]?.singleOrNull()?.let { item.copy(name = it) } ?: item
        }.toMutableMap()
        names.forEach { (id, labels) -> adopted.putIfAbsent(id, UserSection(id, labels.first())) }
        val byName = adopted.values.groupBy { it.name.foldName() }
        val order = known.keys.toMutableSet()
        val members = mutableMapOf<String, MutableList<String>>()
        for (bot in inputs) {
            val name = bot.sectionName.trim()
            val id = when {
                bot.sectionId.isNotBlank() -> bot.sectionId.takeIf { it in adopted }
                name.isBlank() || name.isHeading() -> null
                else -> {
                    val matches = byName[name.foldName()].orEmpty()
                    val legacy = legacyId(name)
                    val alias = legacyAliases[legacy]
                    when {
                        legacy in tombstones -> null
                        matches.isNotEmpty() -> matches.singleOrNull()?.id
                        alias != null && alias in adopted -> alias
                        else -> adopted.getOrPut(legacy) { UserSection(legacy, name) }.id
                    }
                }
            }.orEmpty()
            if (id.isNotEmpty()) order.add(id)
            members.getOrPut(id) { mutableListOf() }.add(bot.key)
        }
        val next = order.map { adopted.getValue(it) }
        val rows = next.map { SectionRow(it.id, it.name, members[it.id].orEmpty()) } +
            SectionRow("", UNASSIGNED, members[""].orEmpty())
        return SectionLayout(copy(records = next), rows)
    }

    fun json(): JSONObject {
        val list = JSONArray()
        records.forEach { list.put(JSONObject().put("id", it.id).put("name", it.name)) }
        val deleted = JSONArray()
        tombstones.forEach { deleted.put(it) }
        val doc = JSONObject().put("accountId", accountId).put("demo", demo)
            .put("sections", list).put("tombstones", deleted)
        if (legacyAliases.isNotEmpty()) {
            val aliases = JSONObject()
            legacyAliases.forEach { (name, id) -> aliases.put(name, id) }
            doc.put("legacyAliases", aliases)
        }
        if (demo) {
            val placed = JSONObject()
            assignments.forEach { (key, id) -> placed.put(key, id) }
            doc.put("assignments", placed)
        }
        return doc
    }

    companion object {
        fun read(doc: JSONObject): SectionBook {
            val items = doc.optJSONArray("sections") ?: JSONArray()
            val records = buildList<UserSection> {
                for (i in 0 until items.length()) {
                    val row = items.optJSONObject(i) ?: continue
                    val id = row.stringField("id")
                    val name = row.stringField("name").trim()
                    if (id.isUserId() && name.isNotEmpty() && !name.isHeading()) add(UserSection(id, name))
                }
            }.distinctBy { it.id }
            val deleted = doc.optJSONArray("tombstones") ?: JSONArray()
            val tombstones = buildSet<String> {
                for (i in 0 until deleted.length()) (deleted.opt(i) as? String)?.let { add(it) }
            }
            val demo = doc.opt("demo") == true
            fun stringMap(field: String) = buildMap<String, String> {
                val map = doc.optJSONObject(field) ?: return@buildMap
                for (key in map.keys()) (map.opt(key) as? String)?.let { put(key, it) }
            }
            return SectionBook(
                doc.opt("accountId") as? String, demo, records, tombstones,
                if (demo) stringMap("assignments") else emptyMap(),
                stringMap("legacyAliases"),
            )
        }
    }
}

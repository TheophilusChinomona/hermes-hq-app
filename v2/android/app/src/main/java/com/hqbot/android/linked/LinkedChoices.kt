package com.hqbot.android.linked

import com.hqbot.android.Account
import com.hqbot.android.Engine
import com.hqbot.android.GatewaySection
import com.hqbot.android.Standby
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

// Account keys can themselves contain an address or a sign-in name. Never serialize an Account.
internal fun linkedId(value: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
    val hex = "0123456789abcdef"
    return buildString(64) {
        for (byte in bytes) {
            val n = byte.toInt() and 255
            append(hex[n ushr 4])
            append(hex[n and 15])
        }
    }
}

// A rename keeps its links. Reusing the key for a different endpoint, engine or sign-in does not.
private fun Account.binding() = linkedId("$engine|${key.length}:$key${base.length}:$base$signIn")
private fun Account.supported() = key.isNotBlank() && (engine == Engine.HERMES || engine == Engine.OPENCLAW)

internal fun validProfile(value: String) = value.isNotBlank() && !value.contains("://") && value.none { it.isISOControl() }

internal val Standby.canRefreshAutomatically: Boolean
    get() = this == Standby.READY || this == Standby.CACHED || this == Standby.PAUSED

internal data class LinkedBlock(val pinned: Boolean = false, val section: String = "")
internal data class LinkedPlacement(val block: LinkedBlock, val index: Int)
internal data class LinkedKey(val source: String, val profile: String)

private data class Selection(
    val binding: String,
    val engine: Engine,
    val all: Boolean = false,
    val profiles: Set<String> = emptySet(),
    val excluded: Set<String> = emptySet(),
    val placements: Map<String, LinkedPlacement> = emptyMap(),
) {
    fun includes(profile: String): Boolean =
        if (all) engine == Engine.OPENCLAW && profile !in excluded else profile in profiles

    fun normalized(): Selection? {
        if (all && engine != Engine.OPENCLAW || !all && profiles.isEmpty()) return null
        return copy(
            profiles = if (all) profiles - excluded else profiles,
            excluded = if (all) excluded else emptySet(),
            placements = placements.filterKeys(::includes),
        )
    }

    fun toggle(profile: String, enabled: Boolean): Selection = when {
        !enabled -> copy(profiles = profiles - profile, excluded = if (all) excluded + profile else emptySet(),
            placements = placements - profile)
        all -> copy(excluded = excluded - profile)
        else -> copy(profiles = profiles + profile)
    }
}

/** One immutable document per destination. No roster, source connection or chat state is saved here. */
internal class LinkedChoices private constructor(
    private val destination: String?,
    private val links: Map<String, Selection>,
) {
    companion object {
        internal fun read(data: JSONObject): LinkedChoices {
            val empty = LinkedChoices(null, emptyMap())
            if (data.opt("version") != 1) return empty
            val owner = data.digest("owner") ?: return empty
            val sources = data.optJSONObject("sources") ?: return empty
            val links = buildMap {
                for (key in sources.keys()) {
                    if (!digestPattern.matches(key)) continue
                    val choice = sources.optJSONObject(key)?.selection() ?: continue
                    put(key, choice)
                }
            }
            return if (links.isEmpty()) empty else LinkedChoices(owner, links)
        }
    }

    internal fun json(): JSONObject {
        if (links.isEmpty()) return JSONObject()
        val sources = JSONObject()
        for ((key, selection) in links.toSortedMap()) sources.put(key, selection.json())
        return JSONObject().put("version", 1).put("owner", destination).put("sources", sources)
    }

    internal fun remove(sourceAccountKey: String): LinkedChoices {
        val key = linkedId(sourceAccountKey)
        if (key !in links) return this
        val kept = links - key
        return LinkedChoices(destination.takeIf { kept.isNotEmpty() }, kept)
    }

    internal fun isFor(owner: Account): Boolean =
        owner.supported() && (destination == null || destination == owner.binding())

    internal fun accepts(owner: Account, account: Account): Boolean {
        if (!isFor(owner) || !account.supported() || account.key == owner.key) return false
        val saved = links[linkedId(account.key)] ?: return true
        return saved.engine == account.engine && saved.binding == account.binding()
    }

    /** Can be used before the secondary pool has any GatewaySection for these accounts. */
    internal fun selectedSources(owner: Account, accounts: List<Account>): List<Account> =
        accounts.groupBy(Account::key).values.mapNotNull { group ->
            val account = group.first()
            account.takeIf { group.all { it == account } && accepts(owner, account) && linkedId(account.key) in links }
        }

    /** Parent controls the refresh interval and connection lifecycle. Cloud wakeups require an explicit action. */
    internal fun sourcesNeedingRefresh(owner: Account, sources: List<GatewaySection>): List<Account> =
        eligible(owner, sources).filter {
            it.state.canRefreshAutomatically && linkedId(it.account.key) in links
        }.map { it.account }

    // Resolve the whole roster before filtering. A stale duplicate must not restore a removed Bot.
    internal fun eligible(owner: Account, sources: List<GatewaySection>): List<GatewaySection> =
        sources.groupBy { it.account.key }.values.mapNotNull { group ->
            val account = group.first().account
            if (!accepts(owner, account) || group.any { it.account != account }) null
            else group.lastOrNull { it.state == Standby.READY } ?: group.last()
        }

    internal fun includes(owner: Account, account: Account, profile: String): Boolean =
        accepts(owner, account) && validProfile(profile) && links[linkedId(account.key)]?.includes(profile) == true

    internal fun all(owner: Account, account: Account): Boolean =
        accepts(owner, account) && links[linkedId(account.key)]?.all == true

    private fun update(owner: Account, account: Account, change: (Selection) -> Selection): LinkedChoices {
        if (!accepts(owner, account)) return this
        val key = linkedId(account.key)
        val old = links[key]
        val next = change(old ?: Selection(account.binding(), account.engine)).normalized()
        if (old == next) return this
        if (next == null) return remove(account.key)
        return LinkedChoices(owner.binding(), links + (key to next))
    }

    internal fun setAll(owner: Account, account: Account, enabled: Boolean): LinkedChoices {
        if (account.engine != Engine.OPENCLAW) return this
        return update(owner, account) {
            // Preserve manual picks across All. Only a real mode change resets the opt-outs.
            if (it.all == enabled) it else it.copy(all = enabled, excluded = emptySet())
        }
    }

    internal fun setLinked(owner: Account, account: Account, profile: String, enabled: Boolean): LinkedChoices {
        if (!validProfile(profile)) return this
        return update(owner, account) { it.toggle(profile, enabled) }
    }

    /** A verified profile rename keeps the local placement. Deletion must retire the old
     * handle so a new Bot that later reuses it is not linked without a selection. */
    internal fun rebind(owner: Account, account: Account, old: String, next: String?): LinkedChoices {
        if (old == next || account.engine != Engine.HERMES || !includes(owner, account, old)) return this
        return update(owner, account) { selection ->
            val removed = selection.toggle(old, false)
            if (next == null || !validProfile(next) || selection.includes(next)) removed
            else {
                val linked = removed.toggle(next, true)
                val slot = selection.placements[old]
                if (slot == null) linked else linked.copy(placements = linked.placements + (next to slot))
            }
        }
    }

    internal fun unavailable(owner: Account, source: GatewaySection): Set<String> {
        if (!accepts(owner, source.account) || source.state != Standby.READY && source.state != Standby.SIGN_IN)
            return emptySet()
        val saved = links[linkedId(source.account.key)] ?: return emptySet()
        return saved.profiles - source.rows.asSequence().map { it.bot }
            .filter { !it.hidden && validProfile(it.key) }.map { it.key }.toSet()
    }

    internal fun removeUnavailable(owner: Account, source: GatewaySection): LinkedChoices {
        val missing = unavailable(owner, source)
        if (missing.isEmpty()) return this
        return update(owner, source.account) { it.copy(profiles = it.profiles - missing) }
    }

    internal fun rows(owner: Account, sources: List<GatewaySection>, query: String): List<LinkedRow> =
        rows(owner, sources, query, sections = null)

    // Pass the destination's ordered sections and counts to move past ordinary Bots too.
    // An empty key in localRows is Unassigned. A null sections list means the catalog isn't supplied.
    internal fun rows(
        owner: Account, sources: List<GatewaySection>, query: String, sections: List<String>?,
        localRows: Map<String, Int> = emptyMap(), localPins: Int = 0, filtered: Boolean = false,
    ): List<LinkedRow> {
        if (links.isEmpty() || !isFor(owner)) return emptyList()
        val available = eligible(owner, sources)
        val titles = sourceTitles(owner, available)
        val candidates = available.flatMap { source ->
            val id = linkedId(source.account.key)
            val choice = links[id] ?: return@flatMap emptyList()
            source.visible().mapNotNull { entry ->
                val profile = entry.bot.key
                if (!choice.includes(profile)) return@mapNotNull null
                LinkedCandidate(LinkedKey(id, profile), source.account, titles.getValue(source.account.key),
                    entry, choice.placements[profile])
            }.sortedWith(compareByDescending<LinkedCandidate> { it.pinned }.thenByDescending { it.updated ?: 0L })
        }
        return linkedRows(owner, this, candidates, query, sections, localRows, localPins, filtered)
    }

    internal fun isCurrent(item: LinkedRow): Boolean =
        this == item.layout.choices && includes(item.owner, item.account, item.row.bot.key)

    internal fun unlink(item: LinkedRow): LinkedChoices =
        if (isCurrent(item)) setLinked(item.owner, item.account, item.row.bot.key, false) else this

    internal fun move(item: LinkedRow, delta: Int): LinkedChoices {
        if (!item.canMove(delta)) return this
        return place(item, item.row.pinned, item.section, item.position + delta)
    }

    internal fun place(
        item: LinkedRow, pinned: Boolean = false, section: String = "", index: Int = 0,
    ): LinkedChoices {
        if (!isCurrent(item) || pinned && section.isNotEmpty() || !validSection(section)) return this
        val target = LinkedBlock(pinned, section)
        val positions = item.layout.placing(item, target, index)
        if (positions.isEmpty()) return this
        val next = links.toMutableMap()
        for ((source, changes) in positions.entries.groupBy { it.key.source }) {
            val old = links[source] ?: continue
            val slots = old.placements.toMutableMap()
            for ((key, slot) in changes) if (old.includes(key.profile)) slots[key.profile] = slot
            next[source] = old.copy(placements = slots)
        }
        return if (next == links) this else LinkedChoices(destination, next)
    }

    override fun equals(other: Any?) = other is LinkedChoices && destination == other.destination && links == other.links
    override fun hashCode() = 31 * destination.hashCode() + links.hashCode()
}

private val digestPattern = Regex("[0-9a-f]{64}")
private fun JSONObject.digest(key: String) = (opt(key) as? String)?.takeIf(digestPattern::matches)

private fun JSONObject.profiles(key: String): Set<String>? {
    val array = optJSONArray(key) ?: return null
    val result = mutableSetOf<String>()
    for (i in 0 until array.length()) {
        val profile = array.opt(i) as? String ?: return null
        if (!validProfile(profile)) return null
        result.add(profile)
    }
    return result
}

private fun JSONObject.selection(): Selection? {
    val binding = digest("binding") ?: return null
    val engine = when (opt("engine")) {
        "HERMES" -> Engine.HERMES
        "OPENCLAW" -> Engine.OPENCLAW
        else -> return null
    }
    val all = opt("all") as? Boolean ?: return null
    val picks = profiles("profiles") ?: return null
    // A malformed exclusion list must never quietly turn into permission to link everyone.
    val excluded = if (has("excluded")) profiles("excluded") ?: return null else emptySet()
    val slots = optJSONObject("placements")
    val placements = buildMap {
        if (slots != null) for (profile in slots.keys()) {
            val raw = slots.optJSONObject(profile) ?: continue
            val pinned = raw.opt("pinned") as? Boolean ?: continue
            val index = raw.opt("index") as? Int ?: continue
            val section = if (raw.has("section")) raw.opt("section") as? String ?: continue else ""
            if (!validProfile(profile) || index < 0 || !validSection(section) || pinned && section.isNotEmpty()) continue
            put(profile, LinkedPlacement(LinkedBlock(pinned, section), index))
        }
    }
    return Selection(binding, engine, all, picks, excluded, placements).normalized()
}

private fun Selection.json(): JSONObject {
    val data = JSONObject().put("binding", binding).put("engine", engine.name).put("all", all)
        .put("profiles", JSONArray(profiles.sorted()))
    if (excluded.isNotEmpty()) data.put("excluded", JSONArray(excluded.sorted()))
    if (placements.isNotEmpty()) {
        val slots = JSONObject()
        for ((profile, slot) in placements.toSortedMap()) {
            val value = JSONObject().put("pinned", slot.block.pinned).put("index", slot.index)
            if (slot.block.section.isNotEmpty()) value.put("section", slot.block.section)
            slots.put(profile, value)
        }
        data.put("placements", slots)
    }
    return data
}

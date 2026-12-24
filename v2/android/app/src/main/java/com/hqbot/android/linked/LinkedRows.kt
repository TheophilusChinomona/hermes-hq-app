package com.hqbot.android.linked

import com.hqbot.android.Account
import com.hqbot.android.Bot
import com.hqbot.android.Engine
import com.hqbot.android.GatewaySection
import com.hqbot.android.SecondaryBot
import com.hqbot.android.gatewayLabel
import java.text.Normalizer
import java.util.Locale

internal fun validSection(value: String): Boolean = value.isEmpty() ||
    (value.isNotBlank() && value != "hermes-hq-pinned" && !value.trim().equals("Pinned", true) &&
        value.none { it.isISOControl() })

internal fun Account.linkedName() = gatewayLabel(name) ?: "Gateway"

// Qualify duplicate display names without putting a URL, username or raw account key in the UI.
internal fun sourceTitles(owner: Account, sources: List<GatewaySection>): Map<String, String> {
    val accounts = listOf(owner) + sources.map { it.account }
    val groups = accounts.groupBy { it.linkedName() }.mapValues { (_, twins) ->
        twins.map { it.key }.sorted()
    }
    return accounts.associate { account ->
        val label = account.linkedName()
        val twins = groups.getValue(label)
        val name = if (twins.size > 1) "$label (${twins.indexOf(account.key) + 1})" else label
        val engine = if (account.engine == Engine.OPENCLAW) "OpenClaw" else "Hermes"
        account.key to "$name · $engine"
    }
}

internal class LinkedProfile(val bot: Bot, val updated: Long?)

// Both the picker and the list take identity and appearance only. Keep the timestamp for sorting,
// but never attach a ThreadRef, source pin, draft, session identifier or chat preview to a link.
internal fun GatewaySection.visible(): List<LinkedProfile> {
    val seen = mutableSetOf<String>()
    return rows.mapNotNull { entry ->
        val bot = entry.bot
        if (bot.hidden || !validProfile(bot.key) || !seen.add(bot.key)) return@mapNotNull null
        val identity = Bot(
            key = bot.key, name = bot.name.ifBlank { bot.key }, color = bot.color, form = bot.form,
            photo = bot.photo.takeIf { it.startsWith("data:image/") }.orEmpty(),
            seed = bot.seed, accentDot = bot.accentDot, hasAvatar = bot.hasAvatar,
        )
        val time = entry.recent?.takeIf { it.profile == bot.key && !it.archived }?.updated
        LinkedProfile(identity, time)
    }
}

internal class LinkedCandidate(
    val id: LinkedKey, val account: Account, val title: String, val profile: LinkedProfile,
    val placement: LinkedPlacement?,
) {
    val pinned get() = placement?.block?.pinned == true
    val updated get() = profile.updated
    val rank get() = placement?.index ?: Int.MAX_VALUE
    val detail get() = "Linked from $title"
}

/** A linked Bot always opens by (owner, account, profile), never by its profile alone. */
internal class LinkedRow internal constructor(
    val owner: Account,
    candidate: LinkedCandidate,
    internal val block: LinkedBlock,
    internal val layout: LinkedLayout,
    val position: Int,
) {
    internal val id = candidate.id
    val account = candidate.account
    val sourceTitle = candidate.title
    val section = block.section
    internal val assignedSection = candidate.placement?.block?.section.orEmpty()
    val rank = candidate.rank
    val lastActive = candidate.updated
    val key = id.source + "." + linkedId(id.profile)
    val row = SecondaryBot(
        bot = candidate.profile.bot.copy(description = candidate.detail, pinned = block.pinned, section = section),
        recent = null, pinned = block.pinned, unread = false,
    )

    internal fun canMove(delta: Int): Boolean = !layout.filtered && (delta == -1 || delta == 1) &&
        position + delta in layout.order(block).indices

    /** Check again at action time against the current destination and saved source. */
    internal fun matches(active: Account?, source: Account?, choices: LinkedChoices) =
        active == owner && source == account && choices.includes(owner, account, row.bot.key)

    /** Revalidate a retained search result or menu action against the latest visible roster. */
    internal fun isVisible(active: Account?, sources: List<GatewaySection>, choices: LinkedChoices): Boolean {
        if (active != owner) return false
        val source = choices.eligible(owner, sources).firstOrNull { it.account == account } ?: return false
        return matches(active, source.account, choices) &&
            source.rows.any { it.bot.key == row.bot.key && !it.bot.hidden }
    }
}

// Each null is one ordinary destination Bot. Local profile names never enter the linked ID space.
internal class LinkedLayout(
    val choices: LinkedChoices,
    val filtered: Boolean,
    private val sections: Set<String>?,
    private val orders: Map<LinkedBlock, List<LinkedKey?>>,
) {
    fun order(block: LinkedBlock): List<LinkedKey?> = orders[block].orEmpty()

    fun placing(item: LinkedRow, target: LinkedBlock, index: Int): Map<LinkedKey, LinkedPlacement> {
        if (target.section.isNotEmpty() && sections != null && target.section !in sections) return emptyMap()
        if (order(item.block).getOrNull(item.position) != item.id) return emptyMap()
        return buildMap {
            for (block in setOf(item.block, target)) {
                val next = order(block).toMutableList()
                if (block == item.block) next.removeAt(item.position)
                if (block == target) next.add(index.coerceIn(0, next.size), item.id)
                next.forEachIndexed { slot, id -> if (id != null) put(id, LinkedPlacement(block, slot)) }
            }
        }
    }
}

private val marks = Regex("\\p{M}+")
private val whitespace = Regex("[\\p{Z}\\s]+")
private fun String.foldForSearch(): String =
    marks.replace(Normalizer.normalize(lowercase(Locale.ROOT), Normalizer.Form.NFD), "")

internal fun linkedRows(
    owner: Account, choices: LinkedChoices, candidates: List<LinkedCandidate>, query: String,
    sections: List<String>?, localRows: Map<String, Int>, localPins: Int, filtered: Boolean,
): List<LinkedRow> {
    if (candidates.isEmpty()) return emptyList()
    val known = sections?.filter { it.isNotBlank() && validSection(it) }?.toSet()
    val groups = candidates.groupBy { candidate ->
        val block = candidate.placement?.block ?: LinkedBlock()
        if (known != null && block.section.isNotEmpty() && block.section !in known) LinkedBlock() else block
    }
    val blocks = buildList {
        add(LinkedBlock(pinned = true))
        val names = known ?: groups.keys.map { it.section }.filter { it.isNotEmpty() }.distinct()
        for (name in names) add(LinkedBlock(section = name))
        add(LinkedBlock())
    }
    val orders = blocks.associateWith { block ->
        val count = if (block.pinned) localPins else localRows[block.section] ?: 0
        val order = MutableList<LinkedKey?>(count.coerceAtLeast(0)) { null }
        for (candidate in groups[block].orEmpty().sortedBy { it.rank }) {
            order.add(candidate.rank.coerceIn(0, order.size), candidate.id)
        }
        order
    }
    val words = query.trim().foldForSearch().split(whitespace).filter { it.isNotEmpty() }
    val layout = LinkedLayout(choices, filtered || words.isNotEmpty(), known, orders)
    val byId = candidates.associateBy { it.id }
    val rows = buildList {
        for (block in blocks) {
            layout.order(block).forEachIndexed { index, id ->
                if (id != null) add(LinkedRow(owner, byId.getValue(id), block, layout, index))
            }
        }
    }
    if (!layout.filtered) return rows
    // Search/Activity is one results list in source order, pins and newest activity first per source.
    // Filtering never changes the full sibling order used to pin, unpin or file a result.
    val byKey = rows.associateBy { it.id }
    return candidates.mapNotNull { candidate ->
        if (words.isNotEmpty()) {
            val bot = candidate.profile.bot
            val text = (bot.name + "\n" + bot.key + "\n" + candidate.detail).foldForSearch()
            if (!words.all { text.contains(it) }) return@mapNotNull null
        }
        byKey[candidate.id]
    }
}

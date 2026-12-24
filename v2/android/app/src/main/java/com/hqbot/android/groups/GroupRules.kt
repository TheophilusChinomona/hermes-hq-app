package com.hqbot.android.groups

private val reserved = setOf("all", "everyone", "user")
private val tagChars = Regex("[\\p{L}\\p{N}._-]*")
private val mentionPattern = Regex("""(?<![\p{L}\p{N}_.%+/@-])@([\p{L}\p{N}][\p{L}\p{N}._-]*)""")
private val tokenPattern = Regex("""@[\p{L}\p{N}._-]+|[\p{L}\p{N}_-]+""")
private val inline = Regex("""`[^`\n]*`|["“”][^"“”\n]*["“”]""")
private val fence = Regex("""^\s*(`{3,}|~{3,})""")
private val slash = Regex("""^/[a-zA-Z][\w-]*(\s|$)""")
private val stops = setOf("pause", "halt", "stop")
private fun String.token() = lowercase().replace(Regex("[._ -]+"), "")

internal fun cleanForMentions(text: String): String {
    var block = ""
    return text.lineSequence().joinToString("\n") { line ->
        val opening = fence.find(line)?.groupValues?.get(1)
        when {
            block.isNotEmpty() -> {
                if (line.trimStart().startsWith(block)) block = ""
                ""
            }
            opening != null -> { block = opening; "" }
            line.trimStart().startsWith(">") -> ""
            else -> inline.replace(line, " ")
        }
    }
}

internal data class Addresses(val everyone: Boolean, val members: Set<String>, val missed: Set<String>)

internal fun addresses(text: String, seats: List<Seat>): Addresses {
    val ids = linkedSetOf<String>()
    val missed = linkedSetOf<String>()
    var everyone = false
    for (match in mentionPattern.findAll(cleanForMentions(text))) {
        val name = match.groupValues[1].lowercase().trimEnd('.')
        when (name) {
            "all", "everyone" -> everyone = true
            "user" -> Unit
            else -> {
                val exact = seats.filter { it.handle.equals(name, true) }
                    .ifEmpty { seats.filter { it.profile.equals(name, true) } }
                    .ifEmpty { seats.filter { s ->
                        val aliases = listOf(s.handle, s.profile, s.title, s.title.substringBefore(' ')) + s.aliases
                        aliases.any { it.token() == name.token() } ||
                            !s.remote && name == s.profile.lowercase() + "-local"
                    } }
                val one = exact.singleOrNull()
                if (one == null) missed += name else ids += one.id
            }
        }
    }
    return Addresses(everyone, ids, missed)
}

internal fun addressed(text: String, members: List<Seat>): List<Seat> {
    val to = addresses(text, members)
    return if (to.everyone || to.members.isEmpty() && to.missed.isEmpty()) members
    else members.filter { it.id in to.members }
}

internal fun holdsAfter(room: GroupRoom, previous: Set<String>, text: String): Set<String> {
    val to = addresses(text, room.members)
    val names = if (to.everyone) room.members.map { it.id }.toSet() else to.members
    val tokens = tokenPattern.findAll(cleanForMentions(text).lowercase()).map { it.value }.toList()
    val positions = tokens.indices.filter { tokens[it] in stops }
    val nearby = positions.any { stop ->
        (maxOf(0, stop - 2)..minOf(tokens.lastIndex, stop + 2)).any { tokens[it].startsWith('@') }
    }
    return when {
        positions.isEmpty() -> previous - names
        nearby && room.holdDetection -> previous + names
        else -> previous
    }
}

internal data class MentionEdit(val start: Int, val end: Int, val query: String) {
    fun apply(text: String, handle: String): Pair<String, Int> {
        val after = text.substring(end)
        val insert = "@$handle" + if (after.startsWith(" ")) "" else " "
        return text.replaceRange(start, end, insert) to (start + insert.length + if (after.startsWith(" ")) 1 else 0)
    }
}

internal fun mentionEdit(text: String, cursor: Int): MentionEdit? {
    if (cursor !in 1..text.length) return null
    val at = text.lastIndexOf('@', cursor - 1)
    if (at < 0 || at > 0 && !text[at - 1].isWhitespace()) return null
    val query = text.substring(at + 1, cursor)
    if (!tagChars.matches(query)) return null
    var end = cursor
    while (end < text.length && (text[end].isLetterOrDigit() || text[end] in "._-")) end++
    return MentionEdit(at, end, query)
}

internal fun sendIssue(view: GroupView, draft: Draft): String? {
    val room = view.room
    val recording = draft.memo
    val recognized = if (recording == null && !room.hosted) com.hqbot.android.ChatMemo.read(draft.text) else null
    val text = recognized?.typed ?: draft.text.trim()
    if (!view.writable) return if (room.revision == null) NO_REVISION else READ_ONLY
    if (recording != null && (room.hosted || room.identity != recording.roomIdentity || room.members.any { it.remote }))
        return ROOM_CHANGED
    if (!view.maySend) return if (view.pending || view.blocked || view.canCheck) BUSY else UNAVAILABLE
    if (recording != null) {
        if (recording.phase == MemoPhase.Uploading) return CHECK_MEMO
        if (recording.phase != MemoPhase.Local && draft.message.length > MAX_MESSAGE)
            return "Shorten the transcript or message to fit this group."
    }
    if (text.isEmpty() && recording == null && recognized == null) return "Write a message."
    if (draft.text.trim().length + (recording?.words?.length ?: 0) > MAX_MESSAGE) return "Use up to 8,000 characters in a group message."
    if (slash.containsMatchIn(text)) return "Slash commands are only available in a Bot’s own chat."
    if (draft.reply.isNotEmpty() && (!draft.thread.validKey() ||
            view.entries.none { it.key == draft.reply && it.threadKey == draft.thread })) {
        return "Load the original message or remove the reply before sending."
    }
    if (draft.reply.isEmpty() && draft.thread.isNotEmpty()) return CHANGED
    if (room.members.any { ':' in it.handle && text.contains(it.tag, ignoreCase = true) })
        return "This handle can’t be mentioned here. Check the participants."
    val to = addresses(text, room.members)
    if (to.missed.isNotEmpty()) return "Check the group handle @${to.missed.first()}. Choose a member from the list."
    val targets = addressed(text, room.members)
    if (targets.none { if (room.hosted) it.available else it.canDrive }) return "No addressed Bot is available here."
    if (to.members.isNotEmpty() && targets.any { !it.available || !room.hosted && it.remote }) {
        return "A mentioned Bot is unavailable on this gateway. Check the participants."
    }
    // Hosted routing belongs to Hermes. A friendly alias cannot be silently treated as a broadcast.
    if (room.hosted && mentionPattern.findAll(cleanForMentions(text)).any { match ->
            val word = match.groupValues[1].lowercase().trimEnd('.')
            word !in reserved && room.members.count { it.handle.equals(word, true) } != 1
        }) return "Use the exact @handle shown in this group."
    return null
}

internal fun prepareDelivery(view: GroupView, draft: Draft, id: String = uid()): Delivery {
    sendIssue(view, draft)?.let { refuse(it) }
    val thread = draft.thread.ifEmpty { if (view.room.hosted) id else "t" + id.replace("-", "").take(18) }
    requireGroup(thread.validKey() && id.validKey(160), CHANGED)
    return Delivery(view.room.key, view.room.identity, id, draft.message, thread, draft.reply, view.room.revision)
}

internal fun verifyDelivery(view: GroupView, send: Delivery) {
    requireGroup(send.key == view.room.key && send.identity == view.room.identity &&
        send.revision == view.room.revision && send.id.validKey(160) && send.thread.validKey(), CHANGED)
    val draft = Draft(send.text, send.reply, if (send.reply.isEmpty()) "" else send.thread)
    sendIssue(view, draft)?.let { refuse(it) }
}

// Reserve even departing seats. A replacement never inherits the departed Bot's ID or @handle.
internal fun rosterFor(
    picked: List<String>, bots: List<GroupBot>, previous: List<Seat> = emptyList(),
): List<Seat> {
    requireGroup(picked.size in 2..6 && picked.map { it.lowercase() }.distinct().size == picked.size &&
        previous.none { it.remote }, "Choose two to six different Bots on this gateway.")
    val handles = (reserved + previous.map { it.handle.lowercase() }).toMutableSet()
    val ids = previous.map { it.id.lowercase() }.toMutableSet()
    fun allocate(base: String, used: MutableSet<String>): String {
        var next = base
        var suffix = 2
        while (!used.add(next.lowercase())) next = base.take(96) + "-" + suffix++
        return next
    }
    return picked.map { profile ->
        val bot = bots.singleOrNull { it.profile == profile } ?: refuse(CHANGED)
        val was = previous.singleOrNull { it.profile == profile }
        requireGroup(profile.profileId() && (!bot.hidden || was != null) && !bot.readOnly &&
            (was?.binding.isNullOrEmpty() || was?.binding == bot.binding), CHANGED)
        val id = was?.id ?: allocate(profile, ids)
        val handle = was?.handle ?: allocate(if (profile == "default") "hermes" else profile.lowercase().replace(':', '-'), handles)
        requireGroup(handle.profileId() && handle.lowercase() !in reserved && id.profileId(), CHANGED)
        Seat(id, profile, handle, was?.title?.ifBlank { bot.display } ?: bot.display,
            binding = bot.binding, aliases = bot.aliases)
    }
}

internal fun verifySameRoom(original: GroupRoom, latest: GroupRoom, checkLast: Boolean = false) {
    requireGroup(original.key == latest.key && original.revision != null &&
        original.revisionKey == latest.revisionKey && (!checkLast || original.latest == latest.latest), CHANGED)
    requireGroup(!original.readOnly && !latest.readOnly, READ_ONLY)
}

internal fun nextNameIssue(value: String, rooms: List<GroupRoom>, except: String? = null): String? {
    val name = value.messageName()
    return when {
        name.isEmpty() -> "Choose a group name of up to 64 characters on one line."
        rooms.any { it.key != except && it.name.equals(name, true) } -> "A group already has this name."
        else -> null
    }
}

internal fun List<GroupEntry>.mergedWith(other: List<GroupEntry>): List<GroupEntry> {
    val seen = linkedMapOf<String, GroupEntry>()
    for (entry in this + other) {
        val old = seen[entry.key]
        if (old == null || old.truncated && !entry.truncated) seen[entry.key] = entry
    }
    return seen.values.sortedBy { it.at }
}
internal fun List<GroupEntry>.retained(): List<GroupEntry> {
    var budget = 256_000
    var from = size
    while (from > 0 && size - from < 400 && this[from - 1].text.length <= budget) {
        budget -= this[--from].text.length
    }
    return subList(from, size).toList()
}

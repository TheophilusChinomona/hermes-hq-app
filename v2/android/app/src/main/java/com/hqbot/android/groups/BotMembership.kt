package com.hqbot.android.groups

/** A review captures the exact Bot and ordered rosters. Never resolve a stale
 * group name, local alias or remote peer into a new destination. */
internal data class BotMembership(val bot: GroupBot, val room: GroupRoom, val adding: Boolean) {
    fun restriction(mirrorWritable: Boolean): String? = when {
        room.readOnly || room.revision == null || bot.readOnly || !room.hosted && !mirrorWritable -> READ_ONLY
        !room.editableRoster -> "Manage members on the original gateway."
        adding && bot.hidden -> "Show this Bot before adding it."
        adding && room.members.size >= 6 -> "Full (6 Bots)"
        !adding && room.members.size <= 2 -> "A group needs at least two Bots."
        else -> null
    }

    fun updated(index: GroupIndex, view: GroupView): List<Seat> {
        val fresh = index.bots.singleOrNull { it.profile == bot.profile }
        requireGroup(fresh == bot && bot.binding.isNotBlank(), CHANGED)
        val row = index.rooms.singleOrNull { it.key == room.key } ?: refuse(CHANGED)
        verifySameRoom(room, row)
        verifySameRoom(row, view.room)
        val prior = room.members.singleOrNull { it.profile == bot.profile }
        requireGroup((prior == null) == adding && (prior == null || prior.binding == bot.binding), CHANGED)
        restriction(index.mirrorWritable)?.let { refuse(it) }
        requireGroup(view.idle && view.allows("groups.members.update"), BUSY)
        val profiles = room.members.map { it.profile }
        val now = if (adding) profiles + bot.profile else profiles - bot.profile
        val seats = rosterFor(now, index.bots, view.room.members)
        requireGroup(!room.hosted || view.features.driver && now.all { view.features.canSeat(it) }, READ_ONLY)
        requireGroup(view.context.routing != "lead" || seats.any { it.id == view.context.lead },
            "Choose another Lead Bot before removing this one.")
        return seats
    }
}

internal fun memberships(index: GroupIndex, profile: String): List<BotMembership> {
    val bot = index.bots.singleOrNull { it.profile == profile } ?: return emptyList()
    return index.rooms.map { room ->
        BotMembership(bot, room, room.members.none { !it.remote && it.profile == profile })
    }
}

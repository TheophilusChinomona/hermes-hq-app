package com.hqbot.android.library

internal enum class IdeaIcon {
    ChartColumn, Calendar, Mail, CloudSun, ListChecks, CalendarCheck, Target, CircleDollarSign, TrendingUp,
    MessageSquare, GitPullRequest, Server, Plane, Users, Activity, Newspaper, Hourglass, Quote
}

internal data class TileIdea(
    val words: String,
    val tone: String,
    val format: String?,
    val icon: IdeaIcon,
    val keywords: List<String>
)

internal data class RankedIdea(val idea: TileIdea, val fit: Boolean)

/** Keep the canonical catalog order within both groups. User-entered prompts and
 * chat history are deliberately absent from the Bot signals. */
internal fun rankTileIdeas(id: String, name: String, description: String): List<RankedIdea> {
    val signals = listOf(id, name, description).joinToString(" ").lowercase()
    return tileIdeas.map { idea -> RankedIdea(idea, idea.keywords.any { it in signals }) }
        .sortedByDescending { it.fit }
}

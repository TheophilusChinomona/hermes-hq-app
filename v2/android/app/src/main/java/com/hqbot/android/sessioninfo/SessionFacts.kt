package com.hqbot.android.sessioninfo

/**
 * One chat's display facts. Supply a new snapshot as optional values arrive.
 * Keep account credentials, raw events, error text and conversation content out of these fields.
 * [live] lets the owner revoke copying even while the dialog is still on screen.
 * A current, stored chat can be inspected without an active runtime or a connection.
 */
data class SessionFacts(
    val title: String? = null,
    val model: String? = null,
    val provider: String? = null,
    val answeredBy: ModelFallback? = null,
    val reasoning: String? = null,
    val fast: Boolean = false,
    val usage: SessionUsage? = null,
    /** A known per-million price line, "Included" or "Free", as in the model picker. */
    val price: String? = null,
    val row: SessionInfoStoredRow? = null,
    val liveCwd: String? = null,
    val liveBranch: String? = null,
    val profile: String? = null,
    /** The stored chat identifier, never an authentication or runtime token. */
    val sessionId: String? = null,
    val gateway: String? = null,
    val gatewayNote: String? = null,
    val names: SessionInfoNames = SessionInfoNames(),
    val live: Boolean = true,
)

data class SessionInfoStoredRow(
    val model: String? = null,
    val cwd: String? = null,
    val gitBranch: String? = null,
    val actualCostUsd: Double? = null,
    val estimatedCostUsd: Double? = null,
    val messageCount: Int? = null,
    val source: String? = null,
    val handoffPlatform: String? = null,
)

/** Resolved locally, with the same names the model picker and Bot list show. */
data class SessionInfoNames(
    val model: (String) -> String? = { it },
    val provider: (String) -> String? = { it },
    val profile: (String) -> String? = { it },
)

data class ModelFallback(
    val primary: String,
    val fallback: String,
    /** A short display reason only, such as "overloaded". */
    val reason: String? = null,
)

data class SessionUsage(
    val total: Long? = null,
    val input: Long? = null,
    val output: Long? = null,
    val contextUsed: Long? = null,
    val contextMax: Long? = null,
    val contextPercent: Double? = null,
    val contextEstimated: Boolean? = null,
    val costUsd: Double? = null,
    /** Full prompt including cache reads. Older gateways only report [input]. */
    val prompt: Long? = null,
    val reasoning: Long? = null,
    val calls: Int? = null,
    val compressions: Int? = null,
    val cacheHitPercent: Double? = null,
    val tokensPerSecond: Double? = null,
    val secondsPerCall: Double? = null,
    /** Unix seconds. Zero means cold, null means unknown. */
    val cacheWarmUntil: Double? = null,
)

data class SessionInfoRow(
    val label: String,
    val value: String,
    val note: String? = null,
    val mono: Boolean = false,
    val copiesValue: Boolean = false,
    val bar: Double? = null,
) {
    // Copy has no separate raw representation. It uses exactly the fields shown in the list.
    val copyText: String get() = "$label: $value" + (note?.let { " ($it)" } ?: "")
    val identifier: String get() = "info.row." + label.lowercase().replace(' ', '-')
}

package com.hqbot.android.clawchannels

/** Only public status facts are retained. Missing readings are distinct from a negative reading. */
internal data class ConnectionFacts(
    val enabled: Boolean? = null,
    val configured: Boolean? = null,
    val linked: Boolean? = null,
    val running: Boolean? = null,
    val connected: Boolean? = null,
    val health: String? = null,
    val errorReported: Boolean = false,
    val probePassed: Boolean? = null,
    val mode: String? = null,
    val dmPolicy: String? = null,
    val lastInbound: Long? = null,
    val lastOutbound: Long? = null,
    val lastConnected: Long? = null,
    val lastProbe: Long? = null,
) {
    val inUse get() = configured == true || linked == true || running == true || connected == true
    fun sameSetup(other: ConnectionFacts) = enabled == other.enabled && configured == other.configured
    val needsAttention get() = errorReported || probePassed == false ||
        health in setOf("Error", "Unhealthy", "Degraded", "Blocked", "Warning", "Disconnected", "Unavailable")

    val state: String get() = when {
        enabled == false -> "Disabled"
        needsAttention -> "Needs attention"
        connected == true -> "Connected"
        running == true -> "Running"
        linked == true -> "Linked"
        configured == true && running == false -> "Stopped"
        configured == true -> "Configured"
        configured == false -> "Not configured"
        else -> "Status unavailable"
    }

    fun withAccounts(accounts: List<ChannelAccount>): ConnectionFacts {
        if (accounts.isEmpty()) return this
        val all = accounts.map { it.facts }
        fun reported(flag: (ConnectionFacts) -> Boolean?): Boolean? = when {
            all.any { flag(it) == true } -> true
            all.all { flag(it) == false } -> false
            else -> null
        }
        return copy(
            configured = configured ?: reported { it.configured },
            linked = linked ?: reported { it.linked },
            running = running ?: reported { it.running },
            connected = connected ?: reported { it.connected },
            lastInbound = lastInbound ?: all.mapNotNull { it.lastInbound }.maxOrNull(),
            health = health ?: all.mapNotNull { it.health }.distinct().singleOrNull(),
        )
    }
}

// Never echo a gateway-supplied issue message, fix, provider error or warning.
internal enum class ChannelIssue(val title: String, val recovery: String) {
    Setup("Setup needs attention", "Review this channel’s settings on the gateway, then refresh status."),
    Access("Access needs attention", "Ask a gateway administrator to check this channel’s permissions."),
    Offline("Connection interrupted", "Check that the gateway can reach the service, then refresh status."),
    Timeout("The service took too long", "Give the service a moment, then refresh status."),
    Service("Service issue", "Review the channel on the gateway, then refresh status."),
    Check("Last check failed", "Check the service connection on the gateway before running another check."),
}

internal data class ChannelAccount(
    val channelId: String,
    val id: String,
    val name: String,
    val facts: ConnectionFacts,
    val issues: Set<ChannelIssue>,
) {
    val state get() = if (issues.isNotEmpty() && facts.enabled != false) "Needs attention" else facts.state
}

internal data class ChannelRow(
    val id: String,
    val name: String,
    val facts: ConnectionFacts,
    val accounts: List<ChannelAccount>,
    val defaultId: String?,
    val issues: Set<ChannelIssue>,
    val incomplete: Boolean,
) {
    val inUse get() = facts.inUse || accounts.any { it.facts.inUse }
    val needsAttention get() = issues.isNotEmpty() || facts.needsAttention ||
        accounts.any { it.facts.needsAttention || it.issues.isNotEmpty() }

    val state: String get() = when {
        needsAttention -> "Needs attention"
        facts.enabled == false -> "Disabled"
        facts.running == true || facts.connected == true ||
            accounts.any { it.facts.connected == true || it.facts.running == true } -> "Running"
        inUse -> "Configured"
        facts.configured == false -> "Not set up"
        else -> "Status unavailable"
    }

    fun matches(term: String): Boolean =
        term.isBlank() || id.contains(term, true) || name.contains(term, true) || state.contains(term, true) ||
            accounts.any { it.name.contains(term, true) || it.id.contains(term, true) || it.state.contains(term, true) }

    fun sameTarget(other: ChannelRow): Boolean {
        if (id != other.id || name != other.name || defaultId != other.defaultId || incomplete || other.incomplete ||
            inUse != other.inUse || !facts.sameSetup(other.facts) || accounts.size != other.accounts.size) return false
        val current = other.accounts.associateBy { it.id }
        return accounts.all { before ->
            val after = current[before.id] ?: return@all false
            before.name == after.name && before.facts.sameSetup(after.facts)
        }
    }
}

// A fresh read replaces the selectable objects even when every display value is unchanged.
// Preserve reference identity so StateFlow and Compose cannot conflate two such reads.
internal class ChannelSnapshot(
    val channels: List<ChannelRow>,
    val partial: Boolean = false,
    val warnings: Int = 0,
    val issues: Set<ChannelIssue> = emptySet(),
) {
    operator fun get(id: String?): ChannelRow? = channels.firstOrNull { it.id == id }
    val connected get() = channels.filter { it.inUse }
    val available get() = channels.filterNot { it.inUse }
    val canCheckAll get() = !partial && channels.none { it.incomplete } && channels.any { it.inUse }

    fun matchesScope(other: ChannelSnapshot, target: ChannelRow?): Boolean {
        if (target != null) return other[target.id]?.let(target::sameTarget) == true
        return canCheckAll && other.canCheckAll && connected.size == other.connected.size &&
            connected.all { row -> other[row.id]?.let(row::sameTarget) == true }
    }

    /** A selective response can include extra gateway data. Replace only the requested service. */
    fun updateChannel(result: ChannelSnapshot, id: String): ChannelSnapshot {
        val replacement = result[id] ?: throw BadChannelReply()
        validReply(this[id] != null)
        return ChannelSnapshot(
            channels = channels.map { if (it.id == id) replacement else it },
            partial = partial || result.partial,
            warnings = maxOf(warnings, result.warnings),
            issues = issues,
        )
    }
}

package com.hqbot.android.sessioninfo

import java.net.URI
import java.time.ZoneId
import java.util.Locale

/** Builds only the rows that can be shown, in the phone's reading order. */
object SessionInfoRows {
    fun rows(
        source: SessionFacts,
        names: SessionInfoNames = source.names,
        nowMillis: Long = System.currentTimeMillis(),
        locale: Locale = Locale.getDefault(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): List<SessionInfoRow> = buildList {
        val stored = source.row
        val live = displayText(source.model)
        val asked = live ?: displayText(stored?.model)

        fun named(id: String, resolve: (String) -> String?) = displayText(resolve(id)) ?: id

        val primary = displayText(source.answeredBy?.primary)
        val fallback = displayText(source.answeredBy?.fallback)
        val liveId = live?.let { bareModel(it) }
        val answeredBy = if (primary != null && fallback != null &&
            (liveId == null || liveId == bareModel(primary) || liveId == bareModel(fallback))
        ) {
            val why = displayText(source.answeredBy?.reason)?.let { " ($it)" }.orEmpty()
            SessionInfoRow(
                "Answered By", named(fallback, names.model),
                named(primary, names.model) + " is unavailable on the gateway" + why,
            )
        } else null
        if (answeredBy != null) add(answeredBy)
        if (asked != null) {
            val provider = displayText(source.provider)?.let { named(it, names.provider) }
            add(SessionInfoRow(if (answeredBy == null) "Model" else "Chat Model", named(asked, names.model), provider))
        }
        val reasoning = listOfNotNull(displayText(source.reasoning), "Fast".takeIf { source.fast })
        if (reasoning.isNotEmpty()) add(SessionInfoRow("Reasoning", reasoning.joinToString(" · ")))

        val actual = stored?.actualCostUsd.validCost()
        addAll(
            usageRows(
                source.usage, actual ?: stored?.estimatedCostUsd, actual != null,
                source.price, nowMillis, locale, zone,
            )
        )
        stored?.messageCount?.takeIf { it > 0 }?.let {
            add(SessionInfoRow("Messages", String.format(locale, "%d", it)))
        }
        val folder = displayText(source.liveCwd) ?: displayText(stored?.cwd)
        if (folder != null) {
            val branch = displayText(source.liveBranch) ?: displayText(stored?.gitBranch)
            add(SessionInfoRow("Folder", folder, branch, mono = true))
        }
        displayText(source.profile)?.let { add(SessionInfoRow("Bot", named(it, names.profile))) }
        val origin = sourceName(displayText(stored?.handoffPlatform) ?: stored?.source)
        if (origin.isNotEmpty()) add(SessionInfoRow("Source", origin))
        host(source.gateway)?.let { add(SessionInfoRow("Gateway", it, displayText(source.gatewayNote))) }
        displayText(source.sessionId)?.takeIf { sessionId.matches(it) }?.let {
            add(SessionInfoRow("Chat ID", it, mono = true, copiesValue = true))
        }
    }

    fun usageRows(
        usage: SessionUsage?,
        storedCost: Double? = null,
        storedCostIsActual: Boolean = false,
        price: String? = null,
        nowMillis: Long = System.currentTimeMillis(),
        locale: Locale = Locale.getDefault(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): List<SessionInfoRow> = UsageFormat(locale).rows(
        usage, storedCost, storedCostIsActual, displayText(price), nowMillis, zone,
    )

    fun count(value: Long, locale: Locale = Locale.getDefault()): String = UsageFormat(locale).count(value)

    fun cost(value: Double, locale: Locale = Locale.getDefault()): String = UsageFormat(locale).cost(value)

    fun copyText(rows: List<SessionInfoRow>): String = rows.joinToString("\n") { it.copyText }

    fun title(source: SessionFacts): String = displayText(source.title) ?: "This chat"

    fun bareModel(model: String): String {
        val id = model.trim().lowercase()
        return (if (id.endsWith(']')) id.substringBeforeLast('[') else id).substringAfterLast('/').trim()
    }

    fun sourceName(source: String?): String {
        val key = displayText(source)?.lowercase().orEmpty()
        return when (key) {
            "", "desktop", "dispatch", "tui", "ios", "android", "app" -> ""
            "whatsapp" -> "WhatsApp"
            "imessage" -> "iMessage"
            "sms" -> "SMS"
            "teams" -> "Microsoft Teams"
            "cron" -> "Scheduled job"
            "cli" -> "Terminal"
            "oneshot" -> "One-off run"
            "api", "api_server" -> "API"
            else -> key.split('-', '_').filter { it.isNotEmpty() }.joinToString(" ")
                .replaceFirstChar { it.titlecase() }
        }
    }

    /** Parse locally. Only a host and an explicit port can cross into a row. */
    fun host(gateway: String?): String? {
        val address = gateway?.trim()?.takeIf { it.isNotEmpty() && it.length <= 2048 } ?: return null
        val uri = try {
            URI(if ("://" in address || address.startsWith("//")) address else "//$address")
        } catch (_: java.net.URISyntaxException) {
            return null
        }
        if (uri.scheme?.lowercase() !in gatewaySchemes || uri.port !in -1..65535) return null
        val host = displayText(uri.host) ?: return null
        return if (uri.port == -1) host else "$host:${uri.port}"
    }

    private val gatewaySchemes = setOf(null, "http", "https", "ws", "wss")
    private val sessionId = Regex("""[\p{L}\p{N}._:/-]+""")

    // The caller supplies display strings. Drop a suspect field as a unit rather than
    // shortening a credential, turning a payload into text or adding extra copy lines.
    private val unsafe = Regex(
        """[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069{}]|://|[?&]\S+=|""" +
            """[^\s:@/]+:[^\s@]*@|-----BEGIN |\b(?:authorization|cookie|set-cookie)\s*:|""" +
            """\b(?:bearer|basic)\s+\S+|\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}|""" +
            """\beyJ[\w-]+\.[\w-]+\.[\w-]+|""" +
            """\b(?:[\w-]{0,32}[_-])?(?:api[ _-]?key|(?:access|refresh|auth|id)[ _-]?token|token|secret|""" +
            """password|passcode|pwd|otp|pin|private[ _-]?key|debug|payload)["']?\s*(?:is\s+|[:=])""",
        RegexOption.IGNORE_CASE,
    )

    private fun displayText(raw: String?): String? {
        val text = raw?.trim()?.takeIf { it.isNotEmpty() && it.length <= 2048 } ?: return null
        if (unsafe.containsMatchIn(text) || text.startsWith("[\"")) return null
        return text
    }
}

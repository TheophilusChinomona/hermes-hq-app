package com.hqbot.android

import org.json.JSONObject
import java.math.BigDecimal
import java.math.RoundingMode

/** Hermes rewrites thinking.delta for both spinner frames and actual provider delays.
 * Only a recognized public notice can replace the waiting label. It never becomes a message. */
internal object ProviderWait {
    private val indicator = Regex("""^(?:⏳|⚠|↻|⚙)\uFE0F?\s*""")
    private val explanation = Regex(
        """^(?:(?:still\s+)?waiting on|loading|processing prompt|no (?:output|response)|model returned|rate limited|provider (?:overloaded|temporarily unavailable))\b""",
        RegexOption.IGNORE_CASE
    )
    private val addresses = Regex("""\b(?:https?|wss?)://\S+""", RegexOption.IGNORE_CASE)
    private val controls = Regex("""[\p{Cc}\p{Cf}]+""")
    private val clears = setOf(
        "turn.started", "turn.error", "turn.complete", "turn.interrupted", "error",
        "message.start", "message.delta", "message.replace", "message.interim", "message.complete",
        "reasoning.delta", "reasoning.complete", "reasoning.available", "thinking.complete",
        "tool.start", "tool.started", "tool.generating", "tool.complete", "tool.end"
    )

    fun next(previous: String?, event: GatewayEvent, running: Boolean): String? = when {
        !running || event.name in clears -> null
        event.name == "thinking.delta" -> notice(event.payload)
        else -> previous
    }

    fun notice(payload: JSONObject): String? {
        if (!payload.publicBlock()) return null
        val field = if (payload.has("display_content")) "display_content" else "text"
        val value = (payload.opt(field) as? String)?.take(2048)?.trim()?.lineSequence()?.firstOrNull() ?: return null
        if (!indicator.containsMatchIn(value)) return null
        val words = value.replaceFirst(indicator, "")
        if (!explanation.containsMatchIn(words)) return null
        return maskFields(words.replace(addresses, "[address]")).replace(controls, " ").trim().take(360)
    }
}

internal fun JSONObject.thinkingSeconds(): Double? = (opt("duration_s") as? Number)?.toDouble()?.takeIf {
    it.isFinite() && it > 0 && it <= 86_400
}

internal fun Bubble.thinkingTime(): String? {
    if (role != "reasoning") return null
    val elapsed = thinkingSeconds ?: return null
    if (elapsed < 0.1) return "<0.1s"
    return BigDecimal.valueOf(elapsed).setScale(1, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString() + "s"
}

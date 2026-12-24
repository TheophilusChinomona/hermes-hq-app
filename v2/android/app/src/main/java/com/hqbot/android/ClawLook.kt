package com.hqbot.android

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke

/** Search vocabulary is shared with iPhone and iPad. Pages retain the Android route even when the
 * user searches using a former name or a gateway-specific term. */
internal val clawKeywords = mapOf(
    "models" to "model providers API key OAuth OpenAI Anthropic Claude Gemini Ollama fallback",
    "search" to "brave perplexity tavily exa firecrawl",
    "config" to "json json5 gateway config schema communications automation security infrastructure advanced",
    "approvals" to "exec approvals & grants allowlist security permissions confirm",
    "questions" to "ask clarify inbox prompts secret store",
    "voice" to "tts voice wake audio elevenlabs",
    "devices" to "qr setup code tokens companion",
    "status" to "status, updates & logs version tail connection",
    "labs" to "experimental code mode tool search feature flags",
    "debug" to "debug & diagnostics rpc lanes events presence",
    "about" to "runtime docs github changelog diagnostics",
    "secrets" to "secret store environment variables references credentials",
    "profile" to "profile, GitHub & artifacts account preferences",
    "skills" to "skills, workshop & tools library catalog",
    "skill-workshop" to "self-learning skill proposals",
    "plugins" to "extensions marketplace add-ons",
    "mcp" to "MCP servers & apps OAuth connectors",
    "channels" to "channels & pairing whatsapp telegram discord slack signal imessage qr",
    "dreaming" to "dreams sleep consolidate memory health embeddings",
    "memory" to "search memory settings and search embeddings active memory memory engine",
    "memory-import" to "Claude Codex session backfill",
    "workboard" to "cards sessions board",
    "dashboards" to "widgets boards progress cards",
    "activity" to "provider usage audit runs suggestions timeline",
    "systems" to "systems, workers & worktrees cloud workers crabbox backup storage environments",
    "portals" to "preview localhost web app port tunnel",
    "live" to "terminal, browser & desktop shell screencast",
    "custodian" to "ask OpenClaw (custodian) system agent assistant changes",
    "meetings" to "meetings & logbook standup timeline",
    "files" to "agent files & workspace soul memory.md bootstrap",
    "jobs" to "scheduled cron runs history"
)

internal fun Place.clawWords(openClaw: Boolean): String {
    if (!openClaw || scope != Scope.CLAW && id != "models") return ""
    return "OpenClaw " + clawKeywords[id.removePrefix("openclaw:")].orEmpty()
}

/** The same two families of rings as the OpenClaw chat surface on iOS. */
@Composable internal fun ContourLines(modifier: Modifier) {
    val color = ink.copy(alpha = .12f)
    Canvas(modifier) {
        val scale = maxOf(size.width / 1000f, size.height / 800f)
        val dx = (size.width - 1000f * scale) / 2f
        val dy = (size.height - 800f * scale) / 2f
        val line = Stroke(width = maxOf(1f, scale))
        fun rings(x: Float, y: Float, first: Float, count: Int) {
            val center = Offset(dx + x * scale, dy + y * scale)
            repeat(count) { drawCircle(color, (first + it * 62f) * scale, center, style = line) }
        }
        rings(1060f, 120f, 150f, 13)
        rings(-80f, 900f, 120f, 9)
    }
}

package com.hqbot.android.quota

import java.time.Instant
import org.json.JSONObject

/** Fictional figures only. Refresh changes the sample locally, even when a demo HqApi can do real I/O. */
internal fun demoQuota(source: QuotaConnection, previous: QuotaSnapshot, now: Long): QuotaSnapshot {
    val step = (previous.demoStep + 1) % 6
    fun at(minutes: Int) = now + minutes * MINUTE
    fun iso(minutes: Int) = Instant.ofEpochMilli(at(minutes)).toString()
    val sample = QuotaSnapshot(updatedAt = now, checkedAt = now, demoStep = step)
    if (source.openClaw) {
        val status = JSONObject(
            """
            {"updatedAt": $now, "providers": [
              {"provider":"openai-codex","displayName":"Codex","plan":"Studio","windows":[
                {"label":"Session","usedPercent":${21 + step},"resetAt":${at(42)}},
                {"label":"Weekly","usedPercent":78,"resetAt":${at(5150)}}]},
              {"provider":"anthropic","displayName":"Claude","windows":[
                {"label":"Session","usedPercent":${89 + step},"resetAt":${at(124)}}]},
              {"provider":"google","displayName":"Gemini","windows":[
                {"label":"Daily","usedPercent":36,"resetAt":${at(490)}}]}
            ]}
            """.trimIndent(),
        )
        return sample.copy(claw = parseClaw(status, source.provider, now))
    }
    val catalog = JSONObject(
        """
        {"provider":"openai-codex","providers":[
          {"slug":"openai-codex","name":"Codex","aliases":["openai","codex"],"usage":{
            "windows":[
              {"label":"Session","used_percent":${22 + step},"resets_at":"${iso(72)}"},
              {"label":"Weekly","used_percent":78,"resets_at":"${iso(4480)}"}],
            "model_shares":[{"model_id":"Orbit","percent":62.5},{"model_id":"Cedar","percent":24},
                            {"model_id":"Finch","percent":13.5}]}},
          {"slug":"anthropic","name":"Claude","aliases":["claude"],"usage":{"accounts":[
            {"id":"demo-one","label":"Studio","state":"ready","windows":[
              {"label":"Session","used_percent":${90 + step},"resets_at":"${iso(18)}"},
              {"label":"Weekly","used_percent":61,"resets_at":"${iso(3265)}"},
              {"label":"Cedar","scope":"model","used_percent":98,"resets_at":"${iso(3265)}"}]},
            {"id":"demo-two","label":"Workshop","state":"ready","windows":[
              {"label":"Weekly","used_percent":26,"resets_at":"${iso(5440)}"}]}]}},
          {"slug":"nous","name":"Nous","plan_usage":{"plan":"Garden","gauges":[
            {"label":"day","left_fraction":0.82,"resets_at_ms":${at(630)}},
            {"label":"week","left_fraction":0.56,"resets_at_ms":${at(3610)}},
            {"label":"top_tier","left_fraction":0.18,"resets_at_ms":${at(3610)}}]}},
          {"slug":"google-ai-ultra","name":"Google AI Ultra","aliases":["google","gemini"],
           "usage":{"display_mode":"persistent","windows":[
             {"label":"Monthly","used_percent":${40.5 + step},"resets_at":"${iso(18000)}"}]}},
          {"slug":"openrouter","name":"OpenRouter","limit":{"scope":"account","resets_at":"${iso(9)}"}}
        ]}
        """.trimIndent(),
    )
    return sample.copy(catalog = parseCatalog(catalog))
}

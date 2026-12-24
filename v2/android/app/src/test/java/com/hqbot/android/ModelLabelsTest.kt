package com.hqbot.android

import com.hqbot.android.modelpolicies.ModelMenus
import org.junit.Assert.*
import org.junit.Test

class ModelLabelsTest {
    @Test fun brainRequiresVerifiedConfigForTheSelectedBot() {
        val config = obj("profile" to "ivy", "agent" to obj("reasoning_effort" to "high"))
        assertNull(brainSummary(config, "default"))
        assertNull(brainSummary(obj(), "ivy"))
        assertNull(brainSummary(config.put("ok", false), "ivy"))
        assertNull(brainSummary(config.put("ok", true).put("error", "busy"), "ivy"))
    }

    @Test fun brainShowsOnlyReviewedDescriptions() {
        fun summary(backend: String) = brainSummary(obj("agent" to obj("reasoning_effort" to false),
            "model_context_length" to 128000,
            "delegation" to obj("backend" to backend, "model" to "claude-sonnet-5")), "ivy")!!
        assertEquals(BotBrainSummary("Medium", "Automatic", "Default"), brainSummary(obj("agent" to obj()), "ivy"))
        assertEquals("Off", summary("default").effort)
        assertEquals("Sonnet 5", summary("default").subagents)
        assertEquals("Model routes", summary("model_map").subagents)
        assertEquals("Profile routes", summary("profile_routes").subagents)
        assertEquals("Custom", summary("external-private-backend").subagents)
        assertEquals("", brainSummary(obj("model_context_length" to -1), "ivy")?.context)
        assertEquals("", brainSummary(obj("agent" to obj("reasoning_effort" to "experimental")), "ivy")?.effort)
    }

    @Test fun matchesNativeProviderNamesAndPreservesTags() {
        val fixtures = mapOf(
            "claude-sonnet-5" to "Sonnet 5",
            "fixture-model" to "Fixture Model",
            "us.anthropic.claude-3-7-sonnet-20250219-v1:0" to "3.7 Sonnet",
            "anthropic/claude-opus-4-6[1m]" to "Opus 4.6 1M",
            "ft:gpt-4o-mini-2024-07-18:fiction::9ab" to "GPT 4o Mini Fine-tuned",
            "gemini-2.5-flash" to "Gemini 2.5 Flash",
            "deepseek/deepseek-r1:free" to "DeepSeek R1 Free",
            "gpt-oss-20b" to "GPT OSS 20B",
            "model-fast-Q4_K_XL" to "Model Fast Q4",
            "maker/Qwen3-30B-A3B-GGUF:Q4_K_M" to "Qwen3 30B A3B Q4",
            "gemini-2.5-pro@20241022" to "Gemini 2.5 Pro",
            "" to "No model"
        )
        for ((raw, expected) in fixtures) assertEquals(raw, expected, modelTitle(raw))
        assertEquals("Anthropic", providerTitle("anthropic"))
        assertEquals("OpenAI", providerTitle("openai"))
    }

    @Test fun aliasIsScopedAndDoesNotReplaceTheIdentifier() {
        val aliases = ModelMenus(mapOf("grove" to "Willow"), mapOf("grove::light-v2" to "Studio-proofs"))
        assertEquals("Willow", providerTitle("grove", aliases))
        assertEquals("Studio proofs", modelTitle("light-v2", "grove", aliases))
        assertEquals("Light V2", modelTitle("light-v2", "hill", aliases))
        assertEquals("Studio-proofs", aliases.modelName("grove", "light-v2"))
    }
}

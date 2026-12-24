package com.hqbot.android

import com.hqbot.android.modelpolicies.ModelMenus
import java.util.Locale

/** Presentation only. Requests, menu identity and conflict checks use the original model ID. */
private val issuer = Regex(
    """^(?:(?:us|eu|apac|ap|au|ca|jp|global|us-gov)\.)?(?:anthropic|amazon|meta|cohere|ai21|mistral|deepseek|qwen|openai|writer|twelvelabs|stability|luma|minimax|moonshot|moonshotai|google|nvidia)\.""",
    RegexOption.IGNORE_CASE,
)
private val bedrockVersion = Regex("""(?i)-v\d+(?::\d+)?$""")
private val vertexVersion = Regex("""(?i)@(?:\d{8}|\d{3}|latest|default)$""")
private val fineTune = Regex("""^ft:([^:]+):""")
private val routeTag = Regex("""(?i):(free|beta|extended|nitro|floor|online|thinking|exacto)$""")
private val shortTag = Regex("""(?i)-(fast|flash|thinking|preview|latest)$""")
private val weightTag = Regex("""(?i)[-:](?:UD-)?(I?Q\d(?:_[A-Z0-9]+)*|F16|BF16)$""")
private val instruct = Regex("""(?i)-(?:Instruct|Chat)(?:-\d{4})?$""")
private val contextTag = Regex("""(?i)\[(\d+[mk])]\z""")
private val dated = Regex("""-(?:\d{8}|\d{4}-\d{2}-\d{2})$""")
private val gguf = Regex("""(?i)-GGUF$""")
private val version = Regex("""(?<=\d)-(?=\d)""")
private val separators = Regex("""[\s–—-]+""")
private val letters = Regex("""\b[a-zA-Z]\w*\b""")
private val weights = Regex("""(?i)\ba?\d+(?:\.\d+)?b\b""")
private val brands = listOf(
    "DeepSeek", "GLM", "MiniMax", "OpenAI", "ERNIE", "MiMo", "BGE", "VL", "IT", "FP8", "AI", "OSS", "GPT",
    "OpenRouter", "GitHub", "xAI", "Z.AI", "AWS", "API", "LLM", "MCP",
).associateBy { it.lowercase(Locale.ROOT) }

private fun words(raw: String) = raw.replace(separators, " ").trim()
private fun title(raw: String) = letters.replace(words(raw)) {
    brands[it.value.lowercase(Locale.ROOT)] ?: it.value.replaceFirstChar(Char::uppercaseChar)
}.replace(weights) { it.value.uppercase(Locale.ROOT) }

internal fun providerTitle(raw: String, menus: ModelMenus? = null) =
    menus?.providerName(raw) ?: title(raw)

internal fun modelTitle(raw: String, provider: String = "", menus: ModelMenus? = null): String {
    menus?.modelName(provider, raw)?.let { return words(it) }
    var base = raw.trim().substringAfterLast('/').take(512)
    if (base.isBlank()) return words(raw).ifBlank { "No model" }
    val tags = linkedSetOf<String>()
    val wrappers = mutableListOf<String>()
    fun peel(pattern: Regex): String? {
        val match = pattern.find(base) ?: return null
        base = base.substring(0, match.range.first)
        return match.groupValues[1]
    }
    fineTune.find(base)?.let {
        base = it.groupValues[1]
        wrappers += "Fine-tuned"
    }
    peel(routeTag)?.let { wrappers += title(it.lowercase(Locale.ROOT)) }
    if (issuer.containsMatchIn(base)) base = base.replaceFirst(issuer, "").replace(bedrockVersion, "")
    base = base.replace(vertexVersion, "")
    var variant = peel(shortTag)
    val weight = peel(weightTag)
    if (weight != null) {
        base = base.replace(instruct, "")
        if (variant == null) variant = peel(shortTag)
    }
    variant?.let { tags += title(it.lowercase(Locale.ROOT)) }
    weight?.let { tags += it.substringBefore('_').uppercase(Locale.ROOT) }
    peel(contextTag)?.let { tags += it.uppercase(Locale.ROOT) }
    tags.addAll(wrappers)
    base = base.replace(dated, "").replace(gguf, "")
    if (base.startsWith("claude-", true)) base = base.drop(7).replace(version, ".")
    val name = title(base).ifBlank { words(raw) }
    return (listOf(name) + tags).joinToString(" ")
}

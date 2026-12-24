package com.hqbot.android.clawvoice

import java.text.Normalizer
import org.json.JSONArray
import org.json.JSONObject

internal class InvalidVoiceReply : Exception()
internal class VoiceAccessChanged : Exception()
private fun valid(condition: Boolean) {
    if (!condition) throw InvalidVoiceReply()
}

private val unsafe = Regex(
    """(?i)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD<>={}\x60\\]|://|www\.|\S+@\S+|(?:^|\s)(?:~?/|\.\.?/)""" +
        """|(?:^|[^a-z])(?:password|passphrase|passwd|secret|credential|authorization|bearer|cookie|token|""" +
        """(?:api|access|client|private|signing)[ _-]?key|redacted|withheld)(?![a-z])|__openclaw_|-----BEGIN""" +
        """|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|AIza|glpat-)[a-z0-9_.-]{4,}""",
)
private val opaque = Regex("""(?i)(?=[a-z0-9]*[0-9])(?=[a-z0-9]*[a-z])[a-z0-9]{32,}""")
private val identifier = Regex("""[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}""")
private val modelIdentifier = Regex("""[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,159}""")
private val voiceName = Regex("""[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()+:'’-]{0,127}""")
private val revision = Regex("""[a-zA-Z0-9._:+/=-]{1,256}""")

internal fun voiceText(raw: String?, max: Int = 128): String? {
    if (raw == null || raw.length > max || raw.isBlank() || raw != raw.trim()) return null
    val normalized = Normalizer.normalize(raw, Normalizer.Form.NFKC)
    return raw.takeUnless { unsafe.containsMatchIn(it) || unsafe.containsMatchIn(normalized) ||
        opaque.containsMatchIn(normalized) }
}

internal fun voiceId(value: String?): String? = voiceText(value, 96)?.takeIf {
    identifier.matches(it) && ".." !in it && it !in setOf("constructor", "prototype", "null", "undefined")
}
internal fun modelId(value: String?) = voiceText(value, 160)?.takeIf {
    modelIdentifier.matches(it) && ".." !in it && "//" !in it
}
internal fun speakerName(value: String?) = voiceText(value)?.takeIf { voiceName.matches(it) }

private val privateFlags = listOf(
    "private", "isPrivate", "sensitive", "isSensitive", "hidden", "isHidden", "redacted", "isRedacted",
    "protected", "isProtected", "withheld", "isWithheld", "masked", "isMasked", "confidential",
    "isConfidential", "internal", "isInternal", "isSecret", "doNotShare",
)
private val hiddenKinds = setOf("private", "sensitive", "secret", "internal", "hidden", "withheld",
    "confidential", "restricted", "redacted")

private fun JSONObject.visible(): JSONObject = apply {
    valid(privateFlags.none { !isNull(it) && opt(it) != false })
    valid(listOf("visible", "public", "canView").none { !isNull(it) && opt(it) != true })
    valid(listOf("visibility", "sensitivity", "classification").none {
        (opt(it) as? String)?.trim()?.lowercase() in hiddenKinds
    })
}

// A routing target can legitimately differ from the profile browsing this gateway.
internal fun JSONObject.checkVoiceEnvelope(owner: VoiceOwner, routing: Boolean = false) {
    fun agrees(key: String, expected: String) {
        if (has(key) && opt(key) != expected) throw VoiceAccessChanged()
    }
    for (key in listOf("accountId", "gatewayAccountId")) agrees(key, owner.account)
    for (key in listOf("profile", "profileId", "requestedAgentId", "effectiveAgentId")) agrees(key, owner.profile)
    if (!routing) agrees("agentId", owner.profile)
    visible()
    valid(listOf("ok", "valid", "applied", "success", "accepted").none { has(it) && opt(it) != true })
    valid(listOf("stale", "partial", "truncated", "pending", "denied", "blocked", "requiresApproval").none {
        !isNull(it) && opt(it) != false
    })
    valid(isNull("error") && (isNull("errors") || optJSONArray("errors")?.length() == 0))
    if (!isNull("status")) {
        valid((opt("status") as? String)?.lowercase() in setOf("ok", "success", "ready", "applied", "updated", "saved"))
    }
}

private fun JSONObject.objectAt(key: String): JSONObject? =
    if (isNull(key)) null else optJSONObject(key)?.visible() ?: throw InvalidVoiceReply()

private fun JSONObject.flag(key: String): Boolean? =
    if (isNull(key)) null else opt(key) as? Boolean ?: throw InvalidVoiceReply()

private fun JSONObject.value(key: String, parse: (String?) -> String? = ::voiceId): String? =
    if (isNull(key)) null else parse(opt(key) as? String) ?: throw InvalidVoiceReply()

private fun JSONObject.label(key: String, max: Int = 128) = voiceText(opt(key) as? String, max)

private fun JSONObject.rows(key: String, limit: Int): JSONArray {
    if (isNull(key)) return JSONArray()
    val rows = optJSONArray(key) ?: throw InvalidVoiceReply()
    valid(rows.length() <= limit)
    return rows
}

private fun <T> JSONObject.objects(key: String, parse: (JSONObject, String) -> T): List<T> {
    val rows = rows(key, 96)
    val ids = mutableSetOf<String>()
    return List(rows.length()) { index ->
        val row = rows.optJSONObject(index)?.visible() ?: throw InvalidVoiceReply()
        val id = row.value("id") ?: throw InvalidVoiceReply()
        valid(ids.add(id.lowercase()))
        parse(row, id)
    }
}

private fun JSONObject.names(key: String, parse: (String?) -> String? = ::voiceId): List<String> {
    val rows = rows(key, 256)
    val result = List(rows.length()) { parse(rows.opt(it) as? String) ?: throw InvalidVoiceReply() }
    valid(result.distinct().size == result.size)
    return result
}

internal fun JSONObject.speechStatus(): SpeechStatus {
    valid(listOf("enabled", "auto", "provider", "persona", "providerStates", "personas",
        "fallbackProviders", "fallbackProvider").any { !isNull(it) })
    return SpeechStatus(
        flag("enabled"), value("auto"), value("provider"), value("persona"),
        names("fallbackProviders").ifEmpty { listOfNotNull(value("fallbackProvider")) },
        objects("providerStates") { row, id -> SpeechProvider(id, row.label("label") ?: id, row.flag("configured")) },
        objects("personas") { row, id ->
            SpeechPersona(id, row.label("label") ?: id, row.value("provider"), row.label("description", 512))
        },
    )
}

private fun talkProvider(row: JSONObject, id: String): TalkProvider {
    val byModel = row.objectAt("voicesByModel")
    val mapped = buildMap {
        if (byModel != null) {
            valid(byModel.length() <= 128)
            for (model in byModel.keys()) {
                valid(modelId(model) != null && !byModel.isNull(model))
                put(model, byModel.names(model, ::speakerName))
            }
        }
    }
    return TalkProvider(
        id, row.label("label") ?: id, row.flag("configured"), row.names("models", ::modelId),
        row.value("defaultModel", ::modelId), row.names("voices", ::speakerName),
        row.names("activeVoices", ::speakerName), mapped, row.names("modes"), row.names("transports"),
        row.flag("supportsBargeIn"),
    )
}

internal fun JSONObject.talkCatalog(): TalkCatalog {
    val groups = TalkKind.entries.mapNotNull { kind ->
        val group = objectAt(kind.key) ?: return@mapNotNull null
        TalkGroup(kind, group.flag("ready"), group.value("activeProvider"), group.objects("providers", ::talkProvider))
    }
    valid(groups.isNotEmpty() || !isNull("modes"))
    return TalkCatalog(names("modes"), groups)
}

internal fun JSONObject.liveVoice(): LiveVoice {
    val voice = value("voice", ::speakerName)
    val speaker = value("speakerVoice", ::speakerName)
    valid(voice == null || speaker == null || voice == speaker)
    return LiveVoice(
        voice ?: speaker ?: throw InvalidVoiceReply(), value("provider"), value("model", ::modelId),
        value("sessionId") { it?.takeIf(revision::matches) },
    )
}

internal fun JSONObject.wakeWords(): List<String> {
    val items = optJSONArray("triggers") ?: throw InvalidVoiceReply()
    valid(items.length() <= MAX_PHRASES)
    return List(items.length()) {
        voiceText(items.opt(it) as? String, MAX_PHRASE_LENGTH) ?: throw InvalidVoiceReply()
    }
}

internal fun JSONObject.wakeRouting(): WakeRouting {
    val route = if (has("config")) objectAt("config") ?: throw InvalidVoiceReply() else this
    val mode = route.value("mode") ?: route.value("strategy")
    val agent = route.value("agentId") ?: route.value("defaultAgentId")
    val count = if (route.isNull("routes")) null else route.rows("routes", 1024).length()
    valid(mode != null || agent != null || count != null || route.length() == 0)
    return WakeRouting(mode, agent, count)
}

private fun JSONObject.fields(includeSpeech: Boolean): Map<VoiceField, String> {
    val tts = if (includeSpeech) objectAt("tts") else null
    val talk = objectAt("talk")
    val realtime = talk?.objectAt("realtime")
    return buildMap {
        for (field in VoiceField.entries) {
            val parent = when {
                field.area == VoiceArea.Speech -> tts
                field.realtime -> realtime
                else -> talk
            } ?: continue
            val value = when (field) {
                VoiceField.Speaker -> parent.value(field.key, ::speakerName)
                VoiceField.Model -> parent.value(field.key, ::modelId)
                else -> parent.value(field.key)
            }
            if (value != null) put(field, value)
        }
    }
}

internal fun JSONObject.talkSettings(): Map<VoiceField, String> =
    (objectAt("config") ?: throw InvalidVoiceReply()).fields(includeSpeech = false)

internal fun JSONObject.voiceHash(): String? = (opt("hash") as? String)?.takeIf {
    revision.matches(it) && it.lowercase() !in setOf("null", "undefined", "unknown", "redacted") &&
        !it.startsWith("__OPENCLAW_", ignoreCase = true)
}

internal fun JSONObject.savedVoice(): SavedVoice {
    valid(!has("exists") || flag("exists") == true)
    val key = listOf("sourceConfig", "resolved", "config").firstOrNull { !isNull(it) } ?: throw InvalidVoiceReply()
    val root = objectAt(key) ?: throw InvalidVoiceReply()
    return SavedVoice(root.fields(includeSpeech = true), root.objectAt("tts")?.flag("enabled"), voiceHash(), key)
}

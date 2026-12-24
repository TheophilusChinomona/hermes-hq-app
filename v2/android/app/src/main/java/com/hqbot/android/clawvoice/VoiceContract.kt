package com.hqbot.android.clawvoice

import org.json.JSONObject

// These are requirements for existing, advertised RPCs. Nothing here requests a scope.
internal enum class VoiceRead(val method: String, val label: String, val scope: String = "operator.read") {
    Speech("tts.status", "Speech status"),
    Catalog("talk.catalog", "Talk providers"),
    Talk("talk.config", "Talk settings"),
    Live("talk.voice.get", "Active Talk voice", "operator.talk"),
    Wake("voicewake.get", "Wake words"),
    Routing("voicewake.routing.get", "Wake routing"),
    Config("config.get", "Saved defaults"),
}

internal enum class VoiceWrite(val method: String, val scope: String) {
    Defaults("config.patch", "operator.admin"),
    Live("talk.voice.set", "operator.talk"),
    Wake("voicewake.set", "operator.write"),
}

internal val voiceReadScopes: Map<String, String> = buildMap {
    VoiceRead.entries.forEach { put(it.method, it.scope) }
}
internal val voiceWriteScopes: Map<String, String> = buildMap {
    VoiceWrite.entries.forEach { put(it.method, it.scope) }
}

internal enum class VoiceArea(
    val label: String,
    val action: VoiceWrite,
    val required: VoiceRead,
    vararg val sources: VoiceRead,
) {
    Speech("Speech", VoiceWrite.Defaults, VoiceRead.Config, VoiceRead.Speech),
    Talk("Talk settings", VoiceWrite.Defaults, VoiceRead.Config, VoiceRead.Catalog, VoiceRead.Talk),
    Live("Active Talk voice", VoiceWrite.Live, VoiceRead.Live, VoiceRead.Catalog, VoiceRead.Talk),
    Wake("Wake words", VoiceWrite.Wake, VoiceRead.Wake, VoiceRead.Routing);

    fun reads(owner: VoiceOwner): Set<VoiceRead> = (sources.toSet() + required).intersect(owner.reads)
    fun visible(owner: VoiceOwner): Boolean = when (this) {
        Live -> required in owner.reads
        else -> reads(owner).isNotEmpty()
    }
}

internal data class VoiceOwner(
    val account: String,
    val profile: String,
    val profiles: List<String>,
    val readOnly: Boolean,
    val demo: Boolean,
    val grants: Set<String>,
) {
    val reads: Set<VoiceRead> = VoiceRead.entries.filterTo(linkedSetOf()) { it.method in grants }
    val available: Boolean get() = account.isNotBlank() && profile.isNotBlank() && reads.isNotEmpty() &&
        (profiles.isEmpty() || profile in profiles)
    val verified: Boolean get() = available && !demo && !readOnly && profile in profiles &&
        profiles.count { it.equals(profile, ignoreCase = true) } == 1 && voiceId(profile) != null

    fun allows(area: VoiceArea): Boolean = verified && area.required in reads && area.action.method in grants

    fun matches(
        accountId: String,
        selected: String,
        availableProfiles: List<String>,
        isReadOnly: Boolean,
        isDemo: Boolean,
        can: (String) -> Boolean,
    ): Boolean = account == accountId && profile == selected && profiles == availableProfiles &&
        readOnly == isReadOnly && demo == isDemo && grants.all(can)

    override fun toString() = "VoiceOwner"
}

internal class VoiceLink(
    val owner: VoiceOwner,
    // Also checks the original connection generation. Equal account and profile names aren't sufficient.
    val current: () -> Boolean,
    val read: suspend (VoiceRead) -> JSONObject,
    val submit: suspend (ReviewedVoice) -> JSONObject,
)

internal data class SpeechProvider(val id: String, val label: String, val configured: Boolean?)
internal data class SpeechPersona(val id: String, val label: String, val provider: String?, val description: String?)
internal data class SpeechStatus(
    val enabled: Boolean?,
    val auto: String?,
    val provider: String?,
    val persona: String?,
    val fallbacks: List<String>,
    val providers: List<SpeechProvider>,
    val personas: List<SpeechPersona>,
)

internal enum class TalkKind(val key: String, val label: String) {
    Realtime("realtime", "Real time"),
    Speech("speech", "Speech"),
    Transcription("transcription", "Transcription"),
}

internal data class TalkProvider(
    val id: String,
    val label: String,
    val configured: Boolean?,
    val models: List<String>,
    val defaultModel: String?,
    val voices: List<String>,
    val activeVoices: List<String>,
    val voicesByModel: Map<String, List<String>>,
    val modes: List<String>,
    val transports: List<String>,
    val interruptions: Boolean?,
) {
    fun voicesFor(model: String?): List<String> =
        (model ?: defaultModel)?.let(voicesByModel::get).orEmpty().ifEmpty { activeVoices.ifEmpty { voices } }

    val modelIds: List<String> get() = (models + listOfNotNull(defaultModel) + voicesByModel.keys).distinct()
}

internal data class TalkGroup(
    val kind: TalkKind,
    val ready: Boolean?,
    val active: String?,
    val providers: List<TalkProvider>,
)

internal data class TalkCatalog(
    val modes: List<String>,
    val groups: List<TalkGroup>,
) {
    val realtime get() = groups.firstOrNull { it.kind == TalkKind.Realtime }
    val speech get() = groups.firstOrNull { it.kind == TalkKind.Speech }
    val activeProvider get() = realtime?.active ?: speech?.active
    fun provider(id: String?) = realtime?.providers?.singleOrNull { it.id == (id ?: activeProvider) }
}

internal data class LiveVoice(
    val voice: String,
    val provider: String?,
    val model: String?,
    val sessionId: String?,
) {
    override fun toString() = "LiveVoice"
}

internal data class WakeRouting(val mode: String?, val agent: String?, val routeCount: Int?)

// Only the documented scalar leaves are retained, never raw config, credential maps or a JSON path.
internal enum class VoiceField(val area: VoiceArea, val label: String, val key: String) {
    Auto(VoiceArea.Speech, "Automatic reading", "auto"),
    SpeechProvider(VoiceArea.Speech, "Speech provider", "provider"),
    Persona(VoiceArea.Speech, "Persona", "persona"),
    TalkProvider(VoiceArea.Talk, "Talk provider", "provider"),
    Locale(VoiceArea.Talk, "Speech locale", "speechLocale"),
    RealtimeProvider(VoiceArea.Talk, "Real-time provider", "provider"),
    Model(VoiceArea.Talk, "Real-time model", "model"),
    Speaker(VoiceArea.Talk, "Speaker voice", "speakerVoice"),
    Mode(VoiceArea.Talk, "Mode", "mode"),
    Brain(VoiceArea.Talk, "Brain", "brain");

    val realtime: Boolean get() = area == VoiceArea.Talk && this != TalkProvider && this != Locale
    val defaultLabel: String get() = when (this) {
        Locale -> "Device default"
        Model, Speaker -> "Provider default"
        RealtimeProvider -> "Auto"
        else -> "Gateway default"
    }
}

internal data class SavedVoice(
    val fields: Map<VoiceField, String>,
    val legacyEnabled: Boolean?,
    val hash: String?,
    val source: String,
) {
    override fun toString() = "SavedVoice"
}

internal data class VoiceSnapshot(
    val speech: SpeechStatus? = null,
    val catalog: TalkCatalog? = null,
    val talk: Map<VoiceField, String>? = null,
    val live: LiveVoice? = null,
    val triggers: List<String>? = null,
    val routing: WakeRouting? = null,
    val config: SavedVoice? = null,
    val failures: Set<VoiceRead> = emptySet(),
) {
    // Only compare facts which are part of this choice. Unrelated changes to active Talk
    // shouldn't block wake phrases, but a change to where those phrases go should.
    fun relevant(area: VoiceArea): VoiceSnapshot = when (area) {
        VoiceArea.Speech -> VoiceSnapshot(speech = speech, config = config)
        VoiceArea.Talk -> VoiceSnapshot(catalog = catalog, talk = talk, config = config)
        VoiceArea.Live -> VoiceSnapshot(catalog = catalog, talk = talk, live = live)
        VoiceArea.Wake -> VoiceSnapshot(triggers = triggers, routing = routing)
    }

    fun editable(area: VoiceArea, owner: VoiceOwner): Boolean {
        if (!owner.allows(area) || area.reads(owner).any { it in failures }) return false
        return when (area) {
            VoiceArea.Speech, VoiceArea.Talk -> config?.hash != null
            VoiceArea.Live -> live != null
            VoiceArea.Wake -> triggers != null
        }
    }

    override fun toString() = "VoiceSnapshot"
}

package com.hqbot.android.phone

import com.hqbot.android.calls.CallOwner
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray

/** Null ids only denote a deliberate Create choice. A failed read never constructs these values. */
internal sealed interface VoiceTarget {
    data class Use(val id: String) : VoiceTarget
    data class Configure(val repairId: String?, val route: OutboundTarget, val events: PhoneHook?) : VoiceTarget
}

internal sealed interface OutboundTarget {
    data class Use(val id: String) : OutboundTarget
    data class Create(val country: String) : OutboundTarget
}

internal sealed interface AssistantTarget {
    data object Create : AssistantTarget
    data class Use(val id: String, val optimize: Boolean = false) : AssistantTarget
}

internal sealed interface QuestionTarget {
    data object Off : QuestionTarget
    data object Keep : QuestionTarget
    data class Set(val hook: PhoneHook) : QuestionTarget
}

internal data class PhoneChoices(
    val number: String,
    val voice: VoiceTarget,
    val assistant: AssistantTarget,
    val callingFor: String = "",
    val recording: Boolean = false,
    val questions: QuestionTarget = QuestionTarget.Off
) {
    override fun toString() = "PhoneChoices"
}

internal data class SavedPhone(
    val number: String,
    val from: String,
    val connection: String,
    val connectionName: String,
    val assistant: String,
    val assistantName: String,
    val callingFor: String,
    val recording: Boolean,
    val questionHook: PhoneHook?,
    val eventFingerprint: String,
    val route: String,
    val countries: List<String>
) {
    override fun toString() = "SavedPhone"
}

internal enum class CheckState(val label: String) {
    Ready("Ready"), Fix("Needs attention"), Warning("Check"), Unknown("Couldn’t verify")
}
internal data class PhoneCheck(val text: String, val state: CheckState)
internal data class PhoneInventory(val directory: PhoneDirectory, val checks: List<PhoneCheck>)

internal fun PhoneDirectory.needsRepair(app: VoiceApp): Boolean =
    !app.active || app.events == null || profiles.none { it.id == app.outbound && it.enabled }

internal suspend fun PhoneApi.inspect(saved: SavedPhone?, directory: PhoneDirectory): PhoneInventory {
    val numbers = directory.numbers
    val app = directory.connections.firstOrNull { it.id == saved?.connection }
    val line = numbers.firstOrNull { it.id == saved?.number }
    val profile = directory.profiles.firstOrNull { it.id == app?.outbound }
    val ref = directory.assistants.firstOrNull { it.id == saved?.assistant }
    val info = ref?.let { phoneReadOrNull { assistant(it.id) } }
    val checks = buildList {
        fun addCheck(text: String, state: CheckState) { add(PhoneCheck(text, state)) }
        fun check(ok: Boolean, yes: String, no: String) =
            addCheck(if (ok) yes else no, if (ok) CheckState.Ready else CheckState.Fix)
        addCheck("samplehost accepted the key and returned the phone resources.", CheckState.Ready)
        if (saved == null) {
            check(numbers.isNotEmpty(), "Choose an active caller number.", "Activate a voice number in the portal.")
            check(directory.connections.any { !directory.needsRepair(it) }, "A Call Control application is available.",
                "Choose a connection to repair or create a Call Control application.")
            check(directory.assistants.isNotEmpty(), "Choose a phone assistant.",
                "Create an assistant with telephony enabled.")
        } else {
            check(line?.number == saved.from, "${saved.from} is active.", "Choose an active caller number again.")
            check(line?.connection == saved.connection, "The number uses your selected connection.",
                "Review linking this number. Incoming call routing may change.")
            check(app?.active == true && app.events != null && phoneHash(app.events.url) == saved.eventFingerprint,
                "An active Call Control application receives events at the reviewed address.",
                "Check the Voice API connection and event webhook. TeXML and SIP applications can’t call here.")
            check(profile?.enabled == true && profile.id == saved.route,
                "The outbound profile is enabled.", "Choose an enabled outbound voice profile or repair this connection.")
            when {
                profile == null || profile.countries.isEmpty() -> addCheck("Check allowed countries in the portal.", CheckState.Unknown)
                profile.countries != saved.countries -> addCheck("Allowed destinations changed. Review the new list.", CheckState.Fix)
                line != null && line.country.isNotEmpty() && line.country !in profile.countries ->
                    addCheck("The profile excludes the caller’s country. Check your destination.", CheckState.Warning)
                else -> addCheck("Allowed destinations · ${profile.countries.joinToString()}", CheckState.Ready)
            }
            when {
                ref == null -> addCheck("Choose an assistant on this account.", CheckState.Fix)
                info == null -> addCheck("Check the assistant and recording settings again.", CheckState.Unknown)
                else -> {
                    check(info.enabled && info.compatible && info.ref.name == saved.assistantName,
                        "${info.ref.name} accepts live instructions.", "Choose a compatible assistant and enable telephony.")
                    check(info.telephony != null && info.recording == saved.recording,
                        "Audio recording matches your selection.", "Recording changed. Review it before dialing.")
                    if (info.quality.isNotEmpty()) addCheck("Consider tuning ${info.quality.joinToString()}.",
                        CheckState.Warning)
                }
            }
        }
        val balance = directory.balance
        val amount = balance?.substringAfter(' ')?.toBigDecimalOrNull()
        addCheck(if (balance == null) "Balance unavailable." else "Available balance · $balance",
            when {
                amount == null -> CheckState.Unknown
                amount <= java.math.BigDecimal.ONE -> CheckState.Warning
                else -> CheckState.Ready
            })
    }
    return PhoneInventory(directory, checks)
}

internal class PhoneSetupPlan(
    val choices: PhoneChoices,
    val line: PhoneLine,
    val app: VoiceApp?,
    val profile: VoiceProfile?,
    val country: String?,
    val events: PhoneHook,
    val assistant: AssistantInfo?,
    val questions: PhoneHook?,
    val revision: String,
    val changes: List<String>,
    val details: List<String>
) {
    fun charge(owner: CallOwner) = PhoneCharge(PhoneAction.ApplySetup, owner, line.number, null,
        app?.id, assistant?.ref?.id, choices.recording, changes, revision)

    suspend fun apply(api: PhoneApi, guard: () -> Unit): SavedPhone {
        guard()
        val outboundId = profile?.id ?: api.createOutbound(checkNotNull(country))
        val outbound = api.outbound(outboundId)
        phoneRequire(outbound.enabled && if (profile == null) outbound.countries == listOf(country)
            else outbound.revision == profile.revision)
        val appId = if (choices.voice is VoiceTarget.Configure) {
            if (app != null) phoneRequire(api.application(app.id).revision == app.revision)
            guard()
            api.configureApp(app, outboundId, events)
        } else checkNotNull(app).id
        val configured = api.application(appId)
        phoneRequire(configured.active && configured.outbound == outboundId && configured.events == events &&
            (choices.voice is VoiceTarget.Configure || configured.revision == app?.revision),
            "Check the active connection, event destination and outbound profile in samplehost.")

        val optimize = (choices.assistant as? AssistantTarget.Use)?.optimize == true
        val update = assistant == null || optimize || assistant.recording != choices.recording
        val assistantId = if (update) {
            if (assistant != null) phoneRequire(api.assistant(assistant.ref.id).revision == assistant.revision)
            guard()
            api.configureAssistant(assistant, choices.recording, optimize)
        } else checkNotNull(assistant).ref.id
        val verified = api.assistant(assistantId)
        phoneRequire(verified.enabled && verified.compatible && verified.recording == choices.recording &&
            (update || verified.revision == assistant?.revision) && (!optimize || verified.quality.isEmpty()),
            "samplehost didn’t confirm the assistant and recording choices. Check setup again.")

        // Relink last. Do not move incoming calls before the assistant and outbound path both work.
        phoneRequire(api.number(line.id) == line)
        if (line.connection != appId) {
            phoneRequire(api.application(appId).revision == configured.revision &&
                api.outbound(outboundId).revision == outbound.revision)
            guard()
            api.link(line, appId)
        }
        val linked = api.number(line.id)
        phoneRequire(linked == line.copy(connection = appId), "samplehost didn’t confirm the selected number’s routing.")
        guard()
        return SavedPhone(line.id, line.number, appId, configured.name, assistantId, verified.ref.name,
            choices.callingFor.trim(), choices.recording, questions, phoneHash(events.url), outboundId, outbound.countries)
    }
}

internal suspend fun PhoneApi.prepareSetup(saved: SavedPhone?, choices: PhoneChoices): PhoneSetupPlan {
    phoneRequire(cleanPhoneWords(choices.callingFor, 80), "Enter a short name without private information.")
    val questions = when (val selected = choices.questions) {
        QuestionTarget.Off -> null
        QuestionTarget.Keep -> saved?.questionHook ?: throw PhoneProblem("Enter a trusted question webhook.")
        is QuestionTarget.Set -> selected.hook
    }
    val directory = directory()
    val picked = directory.numbers.singleOrNull { it.id == choices.number }
        ?: throw PhoneProblem("Select an active number on this account.")
    val line = number(picked.id)
    phoneRequire(line.number == picked.number && line.connection == picked.connection)
    val configure = choices.voice as? VoiceTarget.Configure
    val appId = when (val choice = choices.voice) {
        is VoiceTarget.Use -> choice.id
        is VoiceTarget.Configure -> choice.repairId
    }
    val app = appId?.let { id ->
        phoneRequire(directory.connections.any { it.id == id }, "Choose an existing Call Control application.")
        application(id)
    }
    if (configure == null) phoneRequire(app?.active == true, "Review repair of this voice connection first.")
    if (configure != null && app != null) phoneRequire(app.canRepair,
        "Review the selected connection’s name in samplehost before repairing it.")
    val events = configure?.events ?: app?.events ?: throw PhoneProblem("Enter a trusted HTTPS address for call events.")
    val route = configure?.route ?: OutboundTarget.Use(checkNotNull(app).outbound)
    val country = (route as? OutboundTarget.Create)?.country?.trim()?.uppercase()
    if (country != null) phoneRequire(country.matches(Regex("[A-Z]{2}")) && country in java.util.Locale.getISOCountries(),
        "Choose a two-letter destination country code.")
    val profile = (route as? OutboundTarget.Use)?.let { selected ->
        phoneRequire(directory.profiles.any { it.id == selected.id && it.enabled },
            "Select an active outbound profile or create one.")
        outbound(selected.id).also { phoneRequire(it.enabled) }
    }
    val pick = choices.assistant as? AssistantTarget.Use
    val agent = pick?.let { target ->
        phoneRequire(directory.assistants.any { it.id == target.id }, "Select an assistant on this account.")
        assistant(target.id).also {
            phoneRequire(it.compatible && (it.enabled || target.optimize),
                "Use a telephony assistant that accepts live guidance or enable optimization.")
        }
    }
    val callingFor = choices.callingFor.trim()
    val changes = buildList {
        if (profile == null) add("Create the outbound profile HQ Bot calls for $country only.")
        if (configure != null) {
            if (app == null) add("Create HQ Bot Voice with Call Control enabled.")
            else add("Repair and activate ${app.name} (${app.id}) for every linked number.")
            add("Route events to ${events.label}. Phone numbers and call details go there.")
            if (profile != null) add("Route outbound calls through ${profile.name} (${profile.id}).")
        }
        if (agent == null) add("Create HQ Bot Caller with telephony and live instructions.")
        if (agent != null && pick?.optimize == true) {
            add("Enable telephony and tune ${agent.ref.name} (${agent.ref.id}) everywhere it’s used. " +
                "This changes transcription to deepgram/flux, interruptions, noise suppression and timing. " +
                "The voice and stored greeting stay in place.")
        }
        if (agent != null && (agent.recording != choices.recording || agent.telephony == null)) {
            add("Turn recording ${if (choices.recording) "on" else "off"} for ${agent.ref.name} " +
                "(${agent.ref.id}) everywhere it’s used.")
        }
        if (app == null || line.connection != app.id) {
            add("Link ${line.number} to ${app?.name ?: "HQ Bot Voice"}. Incoming call routing also changes.")
        }
    }
    val details = buildList {
        add("Caller · ${line.number} (${line.id})")
        add("Calling for · ${callingFor.ifBlank { "No name supplied" }}")
        if (app != null) add("Connection · ${app.name} (${app.id})")
        if (configure == null) add("Call events · ${events.label}")
        if (profile != null) add("Outbound · ${profile.name} (${profile.id}) · " +
            profile.countries.joinToString().ifBlank { "Check destinations in the portal" })
        if (agent != null) add("Assistant · ${agent.ref.name} (${agent.ref.id})")
        add(if (choices.recording) "Recording on. Confirm you have permission before calling."
            else "Audio recording off. samplehost still creates transcripts.")
        add(if (questions != null) "Send assistant questions to ${questions.label}. Replies require your action."
            else "Questions off. You can still send live guidance.")
        if (changes.isEmpty()) add("Only the setup on this device changes.") else addAll(changes)
        add("Balance · ${directory.balance ?: "Unavailable"}")
        add("This saves the phone setup for Bots on this account. No call will be placed.")
    }
    val revision = phoneRevision(line.id, line.number, line.connection, line.country, app?.revision,
        configure != null, profile?.revision, country, events.url, agent?.revision, pick?.optimize,
        questions?.url, callingFor, choices.recording, JSONArray(changes))
    return PhoneSetupPlan(choices, line, app, profile, country, events, agent, questions, revision, changes, details)
}

internal data class VerifiedPhone(val saved: SavedPhone, val events: PhoneHook, val revision: String)

internal suspend fun PhoneApi.verify(saved: SavedPhone): VerifiedPhone = coroutineScope {
    val numberRead = async { number(saved.number) }
    val assistantRead = async { assistant(saved.assistant) }
    val app = application(saved.connection)
    val events = app.events ?: throw PhoneProblem("Review the call event webhook in Phone calls.")
    val line = numberRead.await()
    val agent = assistantRead.await()
    phoneRequire(line.number == saved.from && line.connection == saved.connection &&
        app.active && app.name == saved.connectionName && app.outbound == saved.route &&
        phoneHash(events.url) == saved.eventFingerprint && agent.enabled && agent.compatible &&
        agent.ref.name == saved.assistantName && agent.recording == saved.recording,
        "Check the caller number, connection, assistant and recording choices in Phone calls.")
    val profile = outbound(app.outbound)
    phoneRequire(profile.enabled && profile.countries == saved.countries, "Check the active outbound profile and destinations.")
    VerifiedPhone(saved, events, phoneRevision(line.id, line.number, line.connection, app.revision, profile.revision,
        agent.revision, saved.questionHook?.url, saved.callingFor, saved.recording))
}

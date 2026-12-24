package com.hqbot.android.clawpages

import org.json.JSONArray
import org.json.JSONObject

internal suspend fun ClawReader.profilePage(): ClawPage {
    val self = optional("users.self")
    val person = self?.obj("profile") ?: self?.obj("user") ?: self
    val pref = optional("users.prefs.get", JSONObject().put("keys", JSONArray().put("git.coauthor.enabled")))
    val values = pref?.obj("entries") ?: pref?.obj("prefs") ?: pref?.obj("values")
    val coauthor = when {
        pref == null -> null
        pref.id("status") == "no_durable_identity" -> "Unavailable for this profile"
        values == null -> null
        !values.has("git.coauthor.enabled") -> "On by default"
        else -> (values.bool("git.coauthor.enabled") == true).words()
    }
    val models = optional("users.listModelAccounts")
    val accounts = models?.objects("accounts", 100).orEmpty().mapNotNull { model ->
        // Provider and selection only. A label or profile ID can itself be a login.
        val provider = model.text("provider") ?: return@mapNotNull null
        ClawRow(provider, model.text("status")?.human(), badge = model.bool("selected").words("Selected", "Available"))
    }
    return page(
        rows("Profile", row("Display name", person?.text("displayName")),
            row("Role", person?.text("effectiveRole", "role")?.human()),
            row("GitHub", person?.obj("githubIdentity")?.let { "Connected" }),
            row("Profile picture", person?.bool("hasAvatar").words("Set", "Not set"))),
        rows("Preferences", row("Git co-author", coauthor)),
        group("Model accounts", accounts) ?: if (models?.array("accounts") != null) ClawNote("No model accounts linked.") else null,
        empty = "The gateway didn’t return a profile for this account.",
    )
}

internal suspend fun ClawReader.webSearch(model: Pair<String, String>? = null): ClawPage {
    val params = forAgent()
    if (model != null) params.put("modelProvider", model.first).put("modelId", model.second)
    val result = read("webSearch.status", params)
    checkAgent(result)
    val route = result.obj("route")
    val provider = result.text("provider") ?: route?.text("provider")
    val active = result.obj("model")
    val providers = result.objects("providers", 128).mapNotNull { p ->
        val id = p.text("id") ?: return@mapNotNull null
        val name = p.text("label") ?: id
        val availability = when {
            p.bool("installed") == false -> "Not installed"
            p.bool("available") == true -> "Available"
            p.bool("configured") == false -> "Setup needed"
            p.bool("available") == false -> "Unavailable"
            else -> null
        }
        val details = page(
            p.text("hint")?.let { ClawNote(it) },
            rows("Provider", row("Status", availability), row("Installed", p.bool("installed").words("Yes", "No")),
                row("Configured", p.bool("configured").words("Yes", "No")), row("Selected", (provider == id).words("Yes", "No"))),
        )
        ClawRow(name, p.text("hint"), availability, badge = if (provider == id) "Active" else null, next = details.link(name))
    }.sortedBy { it.label.lowercase() }
    val picker = if (can("models.list") && model == null) {
        ClawNext("Preview another model", ClawLink("Choose a model") { searchModels() })
    } else null
    return page(
        if (model != null) ClawNote("This preview doesn’t change your Bot’s model or search settings.") else null,
        rows("Web search",
            row("Search", result.bool("enabled").words()),
            row("Provider", provider), row("Route", route?.text("label", "kind")), row("Reason", route?.text("reason")),
            row("Model", listText(active?.text("provider"), active?.text("id"))),
            row("Runtime", active?.text("runtimeLabel"))),
        picker, group("Providers", providers),
        empty = "No search provider information is available for this Bot.",
    )
}

private suspend fun ClawReader.searchModels(): ClawPage {
    val response = read("models.list", forAgent())
    checkAgent(response)
    validPage(response.array("models") != null)
    val seen = mutableSetOf<Pair<String, String>>()
    val models = response.objects("models", 500).mapNotNull { model ->
        val raw = model.id("id", "name") ?: return@mapNotNull null
        val provider = if ('/' in raw) raw.substringBefore('/') else model.id("provider") ?: return@mapNotNull null
        val id = raw.substringAfter('/')
        if (provider.isBlank() || id.isBlank() || !seen.add(provider to id)) return@mapNotNull null
        val title = model.text("name") ?: display(id) ?: return@mapNotNull null
        ClawRow(title, display(provider), tag = display(provider), next = ClawLink(title) { webSearch(provider to id) })
    }
    return ClawPage(listOfNotNull(group("Models", models)), search = "Search models", filterName = "Provider",
        empty = "The gateway didn’t return any models for this Bot.")
}

internal fun ClawReader.voice(): ClawPage = tabs(
    if (can("tts.status")) ClawLink("Speech") { speech() } else null,
    if (can("talk.catalog") || can("talk.voice.get")) ClawLink("Talk") { talk() } else null,
    if (can("voicewake.get") || can("voicewake.routing.get")) ClawLink("Voice Wake") { voiceWake() } else null,
)

private suspend fun ClawReader.speech(): ClawPage {
    val state = read("tts.status")
    val provider = state.text("provider")
    val providers = state.objects("providerStates").mapNotNull { raw ->
        val name = raw.text("label", "id") ?: return@mapNotNull null
        ClawRow(name, raw.bool("configured").words("Configured", "Setup needed"),
            badge = if (provider != null && provider == raw.text("id")) "Active" else null)
    }
    val personas = state.objects("personas").mapNotNull { raw ->
        val label = raw.text("label", "id") ?: return@mapNotNull null
        ClawRow(label, raw.text("description"), raw.text("provider"))
    }
    return page(
        rows("Text to speech", row("Gateway speech", state.bool("enabled").words()),
            row("Automatic reading", state.text("auto")?.human()), row("Provider", provider),
            row("Fallback providers", state.labels("fallbackProviders") ?: state.text("fallbackProvider")),
            row("Persona", state.text("persona"))),
        group("Providers", providers), group("Personas", personas),
        empty = "No text-to-speech settings were reported.",
    )
}

private suspend fun ClawReader.talk(): ClawPage {
    val catalog = optional("talk.catalog")
    val voice = optional("talk.voice.get")
    val sections = listOf("realtime" to "Real time", "speech" to "Speech", "transcription" to "Transcription")
        .mapNotNull { (key, title) ->
            val section = catalog?.obj(key) ?: return@mapNotNull null
            val provider = section.text("activeProvider")
            val providers = section.objects("providers", 60).mapNotNull providerLoop@{ raw ->
                val name = raw.text("label", "id") ?: return@providerLoop null
                val configured = raw.bool("configured").words("Configured", "Setup needed")
                val voicesByModel = raw.obj("voicesByModel")
                val models = raw.strings("models").map { model ->
                    ClawRow(model, voicesByModel?.labels(model),
                        badge = if (model == raw.text("defaultModel")) "Default" else null)
                }
                val detail = page(
                    rows("Provider", row("Setup", configured), row("Default model", raw.text("defaultModel")),
                        row("Active voices", raw.labels("activeVoices")), row("Voices", raw.labels("voices")),
                        row("Modes", raw.labels("modes")), row("Transports", raw.labels("transports")),
                        row("Interruptions", raw.bool("supportsBargeIn").words("Supported", "Unavailable"))),
                    group("Models", models),
                )
                ClawRow(name, listText(configured, raw.text("defaultModel")),
                    badge = if (provider != null && raw.text("id") == provider) "Active" else null,
                    next = detail.link(name))
            }
            group(title, listOfNotNull(row("Ready", section.bool("ready").words("Yes", "No")),
                row("Active provider", provider)) + providers)
        }
    return ClawPage(
        listOfNotNull(rows("Talk", row("Voice", voice?.text("voice", "speakerVoice")),
            row("Provider", voice?.text("provider")), row("Modes", catalog?.labels("modes")))) + sections,
        empty = "No Talk providers were reported.",
    )
}

private suspend fun ClawReader.voiceWake(): ClawPage {
    val wake = optional("voicewake.get")
    val routing = optional("voicewake.routing.get")
    val config = routing?.obj("config") ?: routing
    val triggers = wake?.strings("triggers").orEmpty().map { ClawRow(it) }
    return page(
        group("Wake phrases", triggers) ?: if (wake != null) ClawNote("No wake phrases are set.") else null,
        rows("Routing", row("Mode", config?.text("mode", "strategy")?.human()),
            row("Default Bot", config?.text("agentId", "defaultAgentId"))),
        ClawNote("These settings belong to the gateway. This page doesn’t use your microphone."),
    )
}

internal suspend fun ClawReader.workshop(): ClawPage {
    val result = read("skills.proposals.list", forAgent())
    checkAgent(result)
    validPage(result.array("proposals") != null || result.array("installedSkills") != null)
    val proposals = result.objects("proposals").filter { it.matchesProfile(profile) }.mapNotNull { raw ->
        val id = raw.id("id") ?: return@mapNotNull null
        val title = raw.text("title", "skillName") ?: "Skill suggestion"
        val state = raw.text("status")?.human() ?: "Pending"
        val kind = raw.text("kind")?.human()
        val scan = raw.text("scanState")?.human()
        val detail = page(
            raw.text("description", limit = 2048)?.let { ClawNote(it, "Suggestion") },
            rows("Record", row("Skill", raw.text("skillName")), row("Change", kind), row("Status", state),
                row("Scan", scan), row("Evidence", raw.integer("evidenceCount")),
                row("Created", raw.whenAt("createdAt")), row("Updated", raw.whenAt("updatedAt"))),
        )
        val target = if (can("skills.proposals.inspect") || can("skills.proposals.events.list"))
            ClawLink(title) { inspectSuggestion(id, detail) } else detail.link(title)
        ClawRow(title, raw.text("description"), listText(kind, scan, raw.whenAt("updatedAt")), state, target, state)
    }
    val installed = result.objects("installedSkills").filter { it.matchesProfile(profile) }.mapNotNull { raw ->
        val name = raw.text("name") ?: return@mapNotNull null
        ClawRow(name, raw.text("description", limit = 2048))
    }
    val skills = ClawPage(listOfNotNull(group("Installed skills", installed)),
        search = "Search installed skills", empty = "No installed skills for this Bot.")
    val suggestions = ClawPage(listOfNotNull(group("Suggestions", proposals)),
        search = "Search suggestions", filterName = "Status", empty = "No skill suggestions for this Bot.")
    return ClawPage(tabs = listOf(skills.link("Skills"), suggestions.link("Suggestions")),
        initialTab = if (proposals.isNotEmpty()) 1 else 0)
}

private suspend fun ClawReader.inspectSuggestion(id: String, overview: ClawPage): ClawPage {
    val detail = optional("skills.proposals.inspect", forAgent().put("proposalId", id))
    val record = detail?.obj("record")
    if (record != null) {
        checkAgent(record)
        validPage(record.id("id", "proposalId")?.let { it == id } != false)
    }
    val scan = record?.obj("scan")
    val outcomes = record?.obj("evaluation")?.objects("outcomes").orEmpty().mapNotNull { outcome ->
        val name = outcome.text("evaluatorId", "pluginId") ?: return@mapNotNull null
        val result = outcome.obj("result")
        ClawRow(name, result?.text("summary", "decisionReason"), result?.text("decision"), outcome.text("status")?.human())
    }
    val history = optional("skills.proposals.events.list", forAgent().put("proposalId", id))
    val events = history?.objects("events").orEmpty().mapNotNull { event ->
        val type = event.text("type")?.human() ?: return@mapNotNull null
        ClawRow(type, event.obj("payload")?.text("reason"), listText(event.obj("actor")?.text("type"),
            event.integer("sequence")?.let { "#$it" }))
    }
    // Keep executable content, file paths, scripts and raw scan evidence out of the page.
    return ClawPage(overview.blocks + listOfNotNull(
        rows("Proposal", row("Goal", record?.text("goal")), row("Evidence", record?.text("evidence")),
            row("Support files", detail?.array("supportFiles")?.length())),
        rows("Scan", row("State", scan?.text("state")?.human()), row("Critical", scan?.integer("critical")),
            row("Warnings", scan?.integer("warn")), row("Informational", scan?.integer("info"))),
        group("Evaluations", outcomes), group("History", events),
    ))
}

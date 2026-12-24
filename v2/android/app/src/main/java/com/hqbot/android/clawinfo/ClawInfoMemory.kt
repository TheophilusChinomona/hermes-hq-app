package com.hqbot.android.clawinfo

import org.json.JSONArray
import org.json.JSONObject

internal suspend fun InfoReader.memoryOverview(): InfoPage {
    val response = read(InfoRead.MemoryStatus, agent())
    val provider = response.record("health")
    val embedding = response.record("embedding")
    val dream = response.record("dreaming")
    val runtime = response.record("embeddingRuntime")
    val noRuntime = response.flag("searchRuntimeRegistered") == false
    requireInfo(provider != null || embedding != null || dream != null || noRuntime ||
        response.has("provider") || response.has("searchRuntimeRegistered"))
    val health = when {
        provider != null -> provider.known(
            "status", "ready" to "Ready", "degraded" to "Degraded", "unavailable" to "Unavailable",
        ) ?: "Not reported"
        noRuntime -> "No search engine registered"
        embedding?.flag("checked") == false -> "Embeddings not checked"
        embedding?.flag("ok") == true -> "Embeddings ready"
        embedding?.flag("ok") == false && (embedding.flag("checked") == true || dream == null) ->
            "Embedding check failed"
        embedding?.flag("checked") == true -> "Check incomplete"
        else -> "Embeddings not checked"
    }
    val engine = group("Engine health",
        InfoRow("Search", value = health),
        fact("Provider", response.label("provider", "providerId")),
        fact("Runtime", runtime?.label("engine")),
        fact("Backend", runtime?.label("backend")),
        fact("Cached check", embedding?.flag("cached").words("Yes", "No")),
    )
    val phaseRows = listOf("light" to "Light", "deep" to "Deep", "rem" to "REM").mapNotNull { (id, label) ->
        val phase = dream?.record("phases")?.record(id) ?: return@mapNotNull null
        val enabled = phase.flag("enabled") ?: dream.flag("enabled")
        val next = if (enabled == false) null else phase.date("nextRunAtMs")
        InfoRow(label, joined(next?.let { "Next run · $it" },
            countLabel(phase.count("lookbackDays"), "day")?.let { "Lookback · $it" }),
            enabled.words())
    }
    val stats = listOfNotNull(
        stat("Short-term memories", dream?.count("shortTermCount")),
        stat("Signals", dream?.count("totalSignalCount")),
        stat("Promoted", dream?.count("promotedTotal")),
        stat("Promoted today", dream?.count("promotedToday")),
    )
    val details = group("Dreaming",
        fact("Schedule", dream?.flag("enabled").words("Enabled", "Disabled")),
        fact("Last promotion", dream?.date("lastPromotedAt")),
        fact("Recall signals", dream?.count("recallSignalCount")?.let(::number)),
        fact("Daily signals", dream?.count("dailySignalCount")?.let(::number)),
        fact("Grounded signals", dream?.count("groundedSignalCount")?.let(::number)),
    )
    return InfoPage(
        groups = listOfNotNull(engine, details, phaseRows.takeIf { it.isNotEmpty() }?.let { InfoGroup("Phases", it) }),
        stats = stats, versionTwo = provider != null,
        notices = listOfNotNull(
            if (!response.isNull("error")) "The gateway reported a memory issue." else null,
            if (dream != null && (!dream.isNull("storeError") || !dream.isNull("phaseSignalError")))
                "Some memory activity could not be read." else null,
        ),
    )
}

internal suspend fun InfoReader.memorySettings(): InfoPage {
    val settings = optional(InfoRead.Config) { response ->
        val config = response.effectiveConfig()
        val plugins = config.record("plugins")
        val slots = plugins?.record("slots")
        val hidden = (!config.isNull("plugins") && plugins == null) ||
            (plugins != null && !plugins.isNull("slots") && slots == null)
        val slot = slots?.rawText("memory")?.trim()?.lowercase()
        val engine = if (hidden || (slots != null && !slots.isNull("memory") && slot == null)) "Not shown"
        else when (slot) {
            "none" -> "Off"
            null, "" -> "Memory Core · Automatic"
            "memory-core" -> "Memory Core"
            else -> "Custom engine"
        }
        val active = plugins?.record("entries")?.record("active-memory")?.record("config")
        val citations = config.record("memory")?.known("citations",
            "on" to "On", "off" to "Off", "auto" to "Automatic")
        listOfNotNull(
            group("Gateway preferences", InfoRow("Memory engine", value = engine), fact("Citations", citations)),
            group("Active Memory",
                fact("Mode", active?.known("mode", "escalate" to "As needed", "always" to "Always", "off" to "Off")),
                fact("Query context", active?.known("queryMode", "recent" to "Recent", "message" to "Message",
                    "full" to "Full")),
                fact("Query logging", active?.flag("logging").words()),
            ),
        )
    }
    val plugins = optional(InfoRead.Plugins) { response ->
        response.requireArray("plugins", "items").objects().mapNotNull { item ->
            if (item.flag("installed") == false) return@mapNotNull null
            val title = when (item.rawText("id")) {
                "memory-wiki" -> "Memory Wiki"
                "memory-core" -> "Memory Core"
                "active-memory" -> "Active Memory"
                else -> {
                    val kinds = item.array("kind")
                    if (item.rawText("kind") != "memory" &&
                        (kinds == null || (0 until minOf(20, kinds.length())).none { kinds.opt(it) == "memory" })
                    ) return@mapNotNull null
                    item.label("name", "id") ?: "Memory plugin"
                }
            }
            InfoRow(title, value = item.flag("enabled").words("Enabled", "Disabled") ?: "Installed")
        }
    }
    return InfoPage(
        groups = settings.orEmpty() + listOfNotNull(plugins?.takeIf { it.isNotEmpty() }?.let {
            InfoGroup("Memory plugins", it)
        }),
        notices = listOf("These preferences apply to the gateway. Changes are unavailable here."),
        empty = "No memory plugins were reported.",
    )
}

internal fun minimumScore(value: String): Double? {
    val input = value.trim().replace(',', '.')
    if (input.isEmpty()) return null
    requireInfo(input.length <= 18 && input.matches(Regex("""(?:\d+(?:\.\d*)?|\.\d+)""")), InfoProblem.Score)
    val score = input.toDoubleOrNull() ?: throw InfoFailure(InfoProblem.Score)
    requireInfo(score.isFinite() && score >= 0, InfoProblem.Score)
    return score.takeIf { it > 0.0 }
}

internal suspend fun InfoReader.memoryResults(options: InfoOptions): InfoPage {
    if (options.search.isEmpty()) return InfoPage(empty = "Search this Bot’s memory or find matches in sessions.")
    val query = validatedQuery(options.search)
    val minimum = minimumScore(options.minimum)
    val modern = options.versionTwo || options.source != MemorySource.All
    suspend fun search(v2: Boolean): JSONObject {
        val params = fields("query" to query, "agentId" to profile, "maxResults" to 30, "minScore" to minimum)
        if (v2) {
            params.put("version", 2)
            options.source.wire?.let { params.put("sources", JSONArray().put(it)) }
        }
        return read(InfoRead.MemorySearch, params)
    }
    val result = try {
        search(modern)
    } catch (failure: InfoFailure) {
        // Only a protocol rejection permits a second read. Never retry denied or failed requests.
        if (failure.problem != InfoProblem.Params) throw failure
        search(!modern)
    }
    val matches = result.requireArray("hits", "results")
    val stale = result.flag("stale") == true
    val rows = matches.objects(30).mapIndexedNotNull { index, hit ->
        if (!hit.matchesAgent(profile)) return@mapIndexedNotNull null
        val source = when (hit.rawText("source")?.lowercase()) {
            "sessions", "session" -> MemorySource.Sessions
            "memory" -> MemorySource.Memory
            null -> when {
                hit.has("source") -> return@mapIndexedNotNull null
                !hit.isNull("sessionKey") || !hit.isNull("sessionId") -> MemorySource.Sessions
                memoryPath(hit.rawText("path")) != null || hit.has("reference") -> MemorySource.Memory
                else -> return@mapIndexedNotNull null
            }
            else -> return@mapIndexedNotNull null
        }
        if (options.source != MemorySource.All && options.source != source) return@mapIndexedNotNull null
        val score = hit.amount("score")
        if (minimum != null && (score == null || score < minimum)) return@mapIndexedNotNull null
        memoryMatch(hit, index, source, score, stale)
    }
    val notices = listOfNotNull(
        if (stale) "The memory index is out of date." else null,
        if (result.rawText("coverage") == "partial" || result.flag("truncated") == true)
            "OpenClaw returned partial results." else null,
        if (rows.any { it.category == MemorySource.Sessions.label })
            "Session matches show metadata only." else null,
        if (matches.length() > rows.size) "Some matches were filtered or hidden." else null,
    )
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("Matches · ${rows.size}", rows)),
        notices = notices, empty = "No matching memories. Try another term or a lower minimum score.",
        versionTwo = result.has("hits") || result.count("version") == 2L,
    )
}

private fun InfoReader.memoryMatch(
    hit: JSONObject,
    index: Int,
    source: MemorySource,
    score: Double?,
    stale: Boolean,
): InfoRow {
    val citation = hit.rows("citations", max = 1).firstOrNull()
    val first = hit.lineNumber("startLine") ?: citation?.lineNumber("startLine")
    val last = first?.let { maxOf(it, hit.lineNumber("endLine") ?: citation?.lineNumber("endLine") ?: it) }
    val lines = when {
        first == null -> null
        first == last -> "Line $first"
        else -> "Lines $first–$last"
    }
    val inMemory = source == MemorySource.Memory
    val path = memoryPath(hit.rawText("path"))
    val ref = hit.record("reference")?.takeIf { it.matchesAgent(profile) }?.let {
        val provider = wireId(it.rawText("providerId")) ?: return@let null
        val id = safeLookup(it.rawText("id")) ?: return@let null
        val revision = wireId(it.rawText("revision"))
        val fragment = wireId(it.rawText("fragment"))
        if ((!it.isNull("revision") && revision == null) || (!it.isNull("fragment") && fragment == null)) return@let null
        MemoryReference(provider, id, revision, fragment)
    }
    val validMemory = inMemory && !hit.hasPrivateFields() && hit.isNull("sessionId") && hit.isNull("sessionKey") &&
        (!hit.has("path") || path != null) && (!hit.has("reference") || ref != null)
    val title = if (validMemory) {
        hit.label("title") ?: publicText(path?.substringAfterLast('/')) ?: citation?.label("label")
    } else null
    val name = title ?: (if (inMemory) "Memory match" else "Session match") + " ${index + 1}"
    val snippet = if (validMemory) hit.prose("snippet", "excerpt", "text", "content") else null
    val quality = score?.let { "Score ${decimal(it, 4)}" }
    val readSource = when {
        !validMemory || snippet == null -> null
        ref != null && allows(InfoRead.MemoryGet) -> InfoRequest.Source(null, ref, first, last)
        ref == null && path != null && allows(InfoRead.MemoryFile) -> InfoRequest.Source(path, null, first, last)
        else -> null
    }
    val content = group("Match",
        InfoRow(source.label, joined(lines, quality)),
        if (snippet != null) InfoRow(snippet) else if (inMemory) InfoRow("Excerpt hidden") else null,
        readSource?.let { InfoRow("Open source", target = it) },
    )
    val draft = if (!validMemory || stale || snippet == null) null else MemoryExcerpt.fromHit(hit, access)
    return InfoRow(name, snippet ?: joined(lines, quality), value = if (snippet == null) null else quality,
        category = source.label, target = InfoRequest.Local(InfoPage(groups = listOfNotNull(content), excerpt = draft)))
}

internal suspend fun InfoReader.memorySource(target: InfoRequest.Source): InfoPage {
    val ref = target.reference
    val from = maxOf(1, (target.first ?: 1) - 10)
    val text: String
    val start: Int
    val partial: Boolean
    if (ref != null) {
        requireInfo(target.path == null && wireId(ref.provider) != null && safeLookup(ref.id) != null &&
            (ref.revision == null || wireId(ref.revision) != null) &&
            (ref.fragment == null || wireId(ref.fragment) != null), InfoProblem.Access)
        val reference = fields("providerId" to ref.provider, "id" to ref.id, "revision" to ref.revision,
            "fragment" to ref.fragment)
        val result = read(InfoRead.MemoryGet, agent().put("reference", reference).put("from", from).put("lines", 250))
        requireInfo(result.rawText("status") != "not_found", InfoProblem.Unavailable)
        if (result.has("reference")) {
            val returned = result.record("reference") ?: throw InfoFailure(InfoProblem.Withheld)
            requireInfo(returned.matchesAgent(profile) && returned.rawText("id") == ref.id &&
                returned.rawText("providerId") == ref.provider &&
                (ref.revision == null || returned.rawText("revision") == ref.revision), InfoProblem.Unavailable)
        }
        requireInfo(!result.has("source") || result.opt("source") == "memory", InfoProblem.Withheld)
        text = result.rawText("text") ?: throw InfoFailure(InfoProblem.Unavailable)
        start = result.lineNumber("from") ?: from
        partial = result.flag("truncated") == true
    } else {
        val path = memoryPath(target.path) ?: throw InfoFailure(InfoProblem.Access)
        val response = read(InfoRead.MemoryFile, agent().put("path", path))
        val file = if (response.has("file")) response.record("file") ?: throw InfoFailure(InfoProblem.Withheld)
            else response
        requireInfo(file.matchesAgent(profile) && file.flag("missing") != true &&
            (!file.has("path") || file.opt("path") == path), InfoProblem.Unavailable)
        text = file.rawText("content") ?: throw InfoFailure(InfoProblem.Unavailable)
        start = 1
        partial = file.flag("truncated") == true
    }
    val rows = documentRows(text, start, 250, target.first, target.last)
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("Memory source", rows)),
        notices = if (partial || text.count { it == '\n' } >= rows.size) listOf("Showing part of this source.")
            else emptyList(),
        empty = "The memory source is empty.", filterLabel = "Find in source",
    )
}

/** Screen the full document before slicing. Never expose an isolated credential continuation. */
internal fun documentRows(
    text: String,
    start: Int,
    limit: Int,
    first: Int? = null,
    last: Int? = null,
): List<InfoRow> {
    if (text.isBlank()) return emptyList()
    val safe = publicText(text, 150_000, preserveEdges = true) ?: throw InfoFailure(InfoProblem.Withheld)
    val lines = safe.split('\n')
    val offset = ((first ?: start) - start - 10).coerceIn(0, maxOf(0, lines.size - limit))
    return lines.drop(offset).take(limit).mapIndexed { index, line ->
        val lineNo = start + index + offset
        val selected = first != null && lineNo in first..(last ?: first)
        InfoRow("Line $lineNo" + if (selected) " · Match" else "", line.trim().ifEmpty { " " },
            emphasized = selected)
    }
}

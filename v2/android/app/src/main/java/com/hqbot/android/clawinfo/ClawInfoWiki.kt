package com.hqbot.android.clawinfo

import org.json.JSONObject

internal suspend fun InfoReader.wikiPages(insights: Boolean): InfoPage {
    val result = read(if (insights) InfoRead.WikiInsights else InfoRead.WikiOverview, agent())
    val clusters = result.requireArray("clusters")
    val counts = result.record("pageCounts")
    val stats = if (insights) emptyList() else listOfNotNull(
        stat("Pages", result.count("totalPages")), stat("Claims", result.count("totalClaims")),
        stat("Questions", result.count("totalQuestions")), stat("Contradictions", result.count("totalContradictions")),
    )
    val kinds = listOf("synthesis" to "Syntheses", "entity" to "Entities", "concept" to "Concepts",
        "source" to "Sources", "report" to "Reports")
    val breakdown = if (insights) emptyList() else kinds.mapNotNull { (id, name) ->
        counts?.count(id)?.takeIf { it > 0 }?.let { InfoRow(name, value = number(it)) }
    }
    var partial = result.flag("truncated") == true || clusters.length() > 100
    var remaining = 500
    val groups = clusters.objects(100).mapIndexedNotNull { index, cluster ->
        if (!cluster.matchesAgent(profile)) return@mapIndexedNotNull null
        val items = cluster.array("items")
        val label = cluster.label("label", "key") ?: "Group ${index + 1}"
        val rows = cluster.rows("items", max = remaining).mapIndexedNotNull { i, item ->
            wikiItem(item, i, label, insights)
        }
        if ((items?.length() ?: 0) > rows.size) partial = true
        remaining -= rows.size
        val summary = if (insights) joined(
            cluster.count("highRiskCount")?.let { "${number(it)} high risk" },
            cluster.count("withheldCount")?.let { "${number(it)} withheld" },
        ) else null
        val entries = listOfNotNull(summary?.let { InfoRow("Import review", it, category = label) }) + rows
        if (entries.isEmpty()) null else InfoGroup(joined(label, cluster.count("itemCount")?.let(::number)) ?: label,
            entries)
    }
    return InfoPage(
        groups = groups + listOfNotNull(breakdown.takeIf { it.isNotEmpty() }?.let { InfoGroup("By kind", it) }),
        stats = stats,
        notices = listOfNotNull(
            if (insights) "Import insights show counts and risk levels only." else null,
            if (partial) "Some pages are hidden or missing from this overview." else null,
        ),
        empty = if (insights) "No import insights are available." else "No wiki pages are available.",
        filterLabel = if (insights) "Filter insights" else "Filter wiki pages",
    )
}

internal suspend fun InfoReader.wikiResults(options: InfoOptions): InfoPage {
    if (options.search.isEmpty()) return InfoPage(empty = "Search the wiki for pages and claims.")
    val params = agent().put("query", validatedQuery(options.search)).put("maxResults", 25)
        .put("corpus", options.corpus.wire).put("backend", if (options.localIndex) "local" else "shared")
    val result = read(InfoRead.WikiSearch, params)
    // HqApi wraps a top-level array in "items".
    val matches = result.requireArray("items", "results")
    val rows = matches.objects(25).mapIndexedNotNull { index, item ->
        val corpus = item.rawText("corpus")?.lowercase()
        if (corpus != null && options.corpus != WikiCorpus.All && corpus != options.corpus.wire) {
            return@mapIndexedNotNull null
        }
        wikiItem(item, index, if (corpus == "memory") "Memory" else "Wiki", false)
    }
    return InfoPage(
        groups = if (rows.isEmpty()) emptyList() else listOf(InfoGroup("Matches · ${rows.size}", rows)),
        notices = if (matches.length() > rows.size) listOf("Some results were filtered or hidden.") else emptyList(),
        empty = "No matching wiki pages. Try another term or index.",
    )
}

private fun InfoReader.wikiItem(item: JSONObject, index: Int, category: String, insights: Boolean): InfoRow? {
    if (!item.matchesAgent(profile) || item.isPrivateInfo()) return null
    val lookup = safeLookup(item.rawText("pagePath", "lookup", "path", "title"))
    val kind = item.known("kind", "concept" to "Concept", "entity" to "Entity", "synthesis" to "Synthesis",
        "source" to "Source", "report" to "Report", "page" to "Page")
    val score = item.amount("score")?.let { "Score ${decimal(it, 4)}" }
    val risk = item.known("riskLevel", "low" to "Low risk", "medium" to "Medium risk",
        "moderate" to "Moderate risk")
    val title = item.label("title") ?: "Page ${index + 1}"
    if (insights) {
        val detail = group("Import details",
            fact("Risk", risk),
            fact("Digest", item.known("digestStatus", "available" to "Available", "pending" to "Pending",
                "missing" to "Missing", "failed" to "Unavailable")),
            fact("User messages", item.count("userMessageCount")?.let(::number)),
            fact("Bot messages", item.count("assistantMessageCount")?.let(::number)),
            fact("Candidate signals", item.array("candidateSignals")?.length()?.toString()),
            fact("Corrections", item.array("correctionSignals")?.length()?.toString()),
            fact("Preferences", item.array("preferenceSignals")?.length()?.toString()),
        )
        return InfoRow(title, risk, category = category, target = detail?.let { localPage(it) })
    }
    val facts = joined(
        countLabel(item.count("claimCount"), "claim"), countLabel(item.count("questionCount"), "question"),
        countLabel(item.count("contradictionCount"), "contradiction"),
    )
    val snippet = item.prose("snippet", "summary")
    val document = if (lookup != null && allows(InfoRead.WikiGet) &&
        item.rawText("corpus")?.lowercase() != "memory") InfoRequest.Wiki(lookup) else null
    val heading = group("Page details",
        joined(kind, item.date("updatedAt"), score)?.let { InfoRow(it) },
        facts?.let { InfoRow(it) }, snippet?.let { InfoRow(it) },
        document?.let { InfoRow("Read page", target = it) },
    )
    val notes = listOf("claims" to "Claims", "questions" to "Questions", "contradictions" to "Contradictions")
        .mapNotNull { (key, name) ->
            item.notes(key).takeIf { it.isNotEmpty() }?.let { list -> InfoGroup(name, list.map { InfoRow(it) }) }
        }
    val detail = listOfNotNull(heading) + notes
    val destination = when {
        notes.isEmpty() && document != null && facts == null -> document
        detail.isNotEmpty() -> InfoRequest.Local(InfoPage(groups = detail))
        else -> null
    }
    return InfoRow(title, snippet ?: facts, joined(kind, score), category, destination)
}

internal suspend fun InfoReader.wikiDocument(request: InfoRequest.Wiki): InfoPage {
    val lookup = safeLookup(request.lookup) ?: throw InfoFailure(InfoProblem.Access)
    requireInfo(request.from in 1..10_000_000)
    val response = read(InfoRead.WikiGet, agent().put("lookup", lookup)
        .put("fromLine", request.from).put("lineCount", 1000))
    requireInfo(response.rawText("status") != "not_found", InfoProblem.Unavailable)
    if (response.has("lookup")) requireInfo(response.opt("lookup") == lookup, InfoProblem.Unavailable)
    val text = response.rawText("content") ?: throw InfoFailure(InfoProblem.Unavailable)
    val start = response.lineNumber("fromLine") ?: request.from
    requireInfo(start == request.from)
    val count = response.count("lineCount") ?: if (text.isEmpty()) 0L else text.count { it == '\n' } + 1L
    requireInfo(count in 0L..1000L)
    val last = start + count.toInt() - 1
    val total = response.count("totalLines")
    val more = response.flag("truncated") == true || (total != null && total > last)
    requireInfo(!more || (count > 0 && last < 10_000_000))
    val rows = documentRows(text, start, 1000)
    val heading = "Lines $start–$last" + (total?.let { " of ${number(it)}" } ?: "")
    val next = if (more) group("Continue", InfoRow("Next lines", "From line ${last + 1}",
        target = InfoRequest.Wiki(lookup, last + 1))) else null
    return InfoPage(
        groups = listOfNotNull(rows.takeIf { it.isNotEmpty() }?.let { InfoGroup(heading, it) }, next),
        notices = listOfNotNull(response.date("updatedAt")?.let { "Updated $it" }),
        empty = "This page is empty.", filterLabel = "Find on this page",
    )
}

internal suspend fun InfoReader.wikiVault(): InfoPage {
    val vault = optional(InfoRead.WikiStatus, agent()) { response ->
        val rows = listOfNotNull(
            fact("Vault", response.flag("vaultExists").words("Available", "Not initialized")),
            fact("Scope", response.known("vaultScope", "global" to "Gateway", "agent" to "This Bot",
                "workspace" to "Workspace", "shared" to "Shared")),
            fact("Storage", response.known("vaultMode", "isolated" to "Isolated", "shared" to "Shared",
                "local" to "Local", "workspace" to "Workspace")),
            fact("Rendering", response.known("renderMode", "native" to "Native", "markdown" to "Markdown",
                "obsidian" to "Obsidian")),
            fact("Warnings", response.array("warnings")?.length()?.toString()),
        )
        requireInfo(rows.isNotEmpty())
        InfoGroup("Wiki vault", rows)
    }
    val history = optional(InfoRead.WikiHistory, agent().put("limit", 15)) { response ->
        response.requireArray("runs").objects(15).filter { it.matchesAgent(profile) }.mapIndexed { i, run ->
            val name = run.known("importType", "memory" to "Memory", "session" to "Session",
                "sessions" to "Sessions", "chat" to "Chat", "archive" to "Archive") ?: "Import ${i + 1}"
            val counts = group("Imported items",
                fact("Conversations", run.count("conversationCount")?.let(::number)),
                fact("Created", run.count("createdCount")?.let(::number)),
                fact("Updated", run.count("updatedCount")?.let(::number)),
                fact("Skipped", run.count("skippedCount")?.let(::number)),
            )
            InfoRow(name, run.date("appliedAt"), run.known("status", "applied" to "Applied",
                "complete" to "Complete", "failed" to "Failed", "partial" to "Partial",
                "pending" to "Pending"), target = counts?.let { localPage(it) })
        }
    }
    val runs = history?.let {
        InfoGroup("Import history", it.ifEmpty { listOf(InfoRow("No imports yet")) })
    }
    return InfoPage(groups = listOfNotNull(vault, runs))
}

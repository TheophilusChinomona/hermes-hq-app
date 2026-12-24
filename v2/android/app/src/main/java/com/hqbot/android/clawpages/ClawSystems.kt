package com.hqbot.android.clawpages

import org.json.JSONObject

internal fun ClawReader.systems(): ClawPage = tabs(
    if (can("system.info") || can("node.list") || can("environments.list"))
        ClawLink("Machines") { machines() } else null,
    if (can("backup.status") || can("storage.locations.list"))
        ClawLink("Backups & storage") { backups() } else null,
    if (can("worktrees.list") || can("projects.list")) ClawLink("Worktrees") { worktrees() } else null,
)

internal fun usageRow(label: String, total: Long?, free: Long?): ClawRow? {
    if (total == null || free == null || total <= 0 || free !in 0..total) return null
    val share = (total - free).toDouble() / total
    return ClawRow(label, "${bytes(total - free)} of ${bytes(total)} used",
        badge = "${kotlin.math.round(share * 100).toInt()}%", fraction = share.toFloat())
}

private fun machineDetails(info: JSONObject): ClawPage {
    val memory = usageRow("Memory", info.long("memoryTotalBytes", "memTotal"), info.long("memoryFreeBytes", "memFree"))
    val disks = info.objects("disks", 32).mapIndexedNotNull { i, disk ->
        usageRow("Disk ${i + 1}", disk.long("totalBytes"), disk.long("freeBytes", "availableBytes"))
            ?: disk.num("usedPercent")?.takeIf { it in 0.0..100.0 }?.let {
                ClawRow("Disk ${i + 1}", "${number(it)}% used", fraction = (it / 100).toFloat())
            }
    }.ifEmpty { listOfNotNull(usageRow("Disk", info.long("diskTotalBytes"), info.long("diskAvailableBytes"))) }
    val loads = (info.array("loadAverage") ?: info.array("loadAvg")).elements(3)
        .mapNotNull { (it as? Number)?.toDouble()?.takeIf { value -> value.isFinite() && value >= 0 } }
    val cpu = (info.num("cpuPercent") ?: info.num("cpu"))?.takeIf { it in 0.0..100.0 }
    return page(
        stats(stat("CPU cores", info.integer("cpuCount")), stat("Uptime", duration(info.long("uptimeMs"))),
            stat("CPU use", cpu?.let { "${number(it)}%" })),
        rows("System", row("Operating system", info.text("osLabel", "platform")), row("Architecture", info.text("arch")),
            row("Node.js", info.text("nodeVersion")), row("Last sample", info.whenAt("updatedAtMs"))),
        group("Capacity", listOfNotNull(memory) + disks),
        if (loads.isNotEmpty()) ClawStats(loads.mapIndexed { i, value ->
            ClawStat(listOf("1 min", "5 min", "15 min")[i], number(value))
        }, "Load average") else null,
        empty = "This machine hasn’t reported resource usage.",
    )
}

private suspend fun ClawReader.machines(): ClawPage {
    val info = optional("system.info")
    val env = optional("environments.list", JSONObject().put("includeDesktopSetup", true).put("includePreparedDetails", true))
    val nodes = optional("node.list")
    val environments = env?.objects("environments").orEmpty()
    val host = environments.firstOrNull { it.id("type") == "local" }
    val hostName = info?.text("machineName") ?: host?.text("displayName", "label") ?: "Gateway"
    val hostBlocks = info?.let(::machineDetails)?.blocks.orEmpty()
    val workerRows = environments.filter { it.id("type") == "worker" }.mapIndexed { i, worker ->
        val name = worker.text("displayName", "label") ?: "Worker ${i + 1}"
        val sessions = worker.obj("worker")?.array("attachedSessionIds")?.length()
            ?: worker.integer("attachedSessions", "sessionCount")
        val state = worker.text("status")?.human()
        val page = page(
            rows("Cloud worker", row("State", state), row("Platform", worker.text("platform")),
                row("Provider", worker.text("provider")), row("Size", worker.text("size")),
                row("Attached sessions", sessions), row("Last seen", worker.whenAt("lastSeenAtMs")),
                row("Desktop", worker.bool("desktop").words("Available", "Unavailable"))),
            empty = "No additional worker details were provided.",
        )
        ClawRow(name, listText(worker.text("platform"), sessions?.let { count(it, "session") }),
            badge = state, next = page.link(name))
    }
    val companions = nodes?.objects("nodes").orEmpty().mapIndexed { i, node ->
        val name = node.text("displayName") ?: "Node ${i + 1}"
        val hostStats = node.obj("hostStats")
        ClawRow(name, node.text("platform"), badge = node.bool("connected").words("Online", "Offline"),
            next = hostStats?.let { machineDetails(it).link(name) })
    }
    val profiles = env?.objects("profiles").orEmpty().mapNotNull { p ->
        val title = p.text("label", "name") ?: return@mapNotNull null
        ClawRow(title, listText(p.text("provider"), p.text("size")),
            badge = p.integer("readyWorkers")?.let { "$it ready" })
    }
    return ClawPage(buildList {
        if (info != null || host != null) {
            add(ClawGroup("Gateway host", listOf(ClawRow(hostName, host?.text("platform"), badge = host?.text("status")?.human()))))
            addAll(hostBlocks)
        }
        group("Cloud workers", workerRows)?.let { add(it) }
        group("Companion nodes", companions)?.let { add(it) }
        group("Worker profiles", profiles)?.let { add(it) }
        val pool = env?.obj("pool")
        rows("Worker pool", row("Enabled", pool?.bool("enabled").words()),
            row("Ready", pool?.integer("warm")), row("Minimum", pool?.integer("min")),
            row("Maximum", pool?.integer("max")))?.let { add(it) }
    }, empty = "No machines are connected to the gateway.")
}

private suspend fun ClawReader.backups(): ClawPage {
    val state = optional("backup.status")
    val locations = state?.objects("locations").orEmpty().ifEmpty {
        optional("storage.locations.list")?.objects("locations").orEmpty()
    }
    val targets = state?.objects("targets").orEmpty().mapIndexed { i, target ->
        val latest = target.obj("latest")
        val title = target.text("kind")?.human()?.let { "$it backup" } ?: "Backup ${i + 1}"
        val size = latest?.obj("location")?.long("storedBytes") ?: latest?.long("storedBytes", "bytes")
        val details = rows("Last backup",
            row("Status", latest?.text("status")?.human()), row("Created", latest?.whenAt("createdAt", "createdAtMs")),
            row("Last success", target.obj("latestOk")?.whenAt("createdAt", "createdAtMs")),
            row("Stored", bytes(size)), row("Push failed", latest?.bool("pushFailed").words("Yes", "No")),
        )
        ClawRow(title, latest?.whenAt("createdAt", "createdAtMs"), badge = latest?.text("status")?.human(),
            next = details?.let { page(it).link(title) })
    }
    val scheduled = state?.objects("schedules").orEmpty().mapIndexed { i, schedule ->
        val title = schedule.text("mode")?.human() ?: "Schedule ${i + 1}"
        ClawRow(title, schedule.whenAt("nextRunAtMs")?.let { "Next run · $it" },
            duration(schedule.long("everyMs"))?.let { "Every $it" }, schedule.bool("enabled").words())
    }
    val storage = locations.mapIndexed { i, loc ->
        val name = loc.text("label", "name") ?: "Location ${i + 1}"
        val capacity = usageRow("Capacity", loc.long("totalBytes"), loc.long("availableBytes"))
        val details = rows("Storage", row("Provider", loc.text("provider", "kind")?.human()),
            row("Writable", loc.bool("writable").words("Yes", "No")),
            row("Encrypted", loc.bool("encrypted").words("Yes", "No")), capacity,
            row("Last checked", loc.whenAt("lastProbeAtMs")))
        ClawRow(name, capacity?.detail ?: loc.text("provider", "kind"), badge = loc.text("status")?.human(),
            next = details?.let { page(it).link(name) })
    }
    return page(group("Backups", targets), group("Backup schedules", scheduled), group("Storage locations", storage),
        empty = "No backups, schedules or storage locations were reported.")
}

private suspend fun ClawReader.worktrees(): ClawPage {
    val result = optional("worktrees.list")
    val projects = optional("projects.list", JSONObject().put("includeObserved", true))
    val trees = buildList {
        result?.objects("worktrees").orEmpty().forEach { add(it to (it.stamp("removedAt", "removedAtMs") != null)) }
        result?.objects("removed").orEmpty().forEach { add(it to true) }
    }.filter { it.first.matchesProfile(profile) }.mapNotNull { (tree, removed) ->
        val name = tree.text("name", "branch", "project") ?: return@mapNotNull null
        val state = if (removed) "Removed" else tree.text("status")?.human()
        val page = page(rows("Worktree", row("Project", tree.text("project")), row("Branch", tree.text("branch")),
            row("Base", tree.text("baseRef", "baseBranch")), row("Owner", tree.text("ownerKind")?.human()),
            row("Uncommitted changes", tree.bool("dirty").words("Yes", "No")),
            row("Ahead", tree.integer("ahead")), row("Behind", tree.integer("behind")),
            row("Size", bytes(tree.long("sizeBytes"))), row("Last used", tree.whenAt("lastUsedAtMs", "lastActivityAt")),
            row("Removed", tree.whenAt("removedAt", "removedAtMs"))))
        ClawRow(name, tree.text("project"), badge = state, next = page.link(name), tag = if (removed) "Removed" else "Active")
    }
    val list = (projects?.objects("projects").orEmpty() + projects?.objects("observedProjects").orEmpty())
        .filter { it.matchesProfile(profile) }.mapNotNull { p ->
            val title = p.text("displayName", "name") ?: return@mapNotNull null
            ClawRow(title, listText(p.text("defaultBranch"), p.integer("worktreeCount")?.let { count(it, "worktree") }),
                badge = p.text("source")?.human(), tag = "Projects")
        }
    return ClawPage(listOfNotNull(group("Worktrees", trees), group("Projects", list)),
        search = "Search branches and projects", filterName = "Show", empty = "No worktrees or projects for this Bot.")
}

internal suspend fun ClawReader.portals(): ClawPage {
    val result = read("portal.list")
    validPage(result.array("portals") != null)
    val list = result.objects("portals").filter { it.matchesProfile(profile) }.mapIndexed { i, raw ->
        // No URL, authentication query, target host, file path or embedded browser crosses into UI state.
        val port = raw.integer("port")?.takeIf { it in 1..65535 }
        val title = raw.text("title", "label") ?: "Portal ${i + 1}"
        val status = raw.text("status", "state")?.human()
        val details = page(
            raw.text("description")?.let { ClawNote(it) },
            rows("Portal", row("State", status), row("Visibility", raw.text("visibility")?.human()),
                row("Port", port), row("Opened", raw.whenAt("openedAtMs", "createdAtMs")),
                row("Last accessed", raw.whenAt("lastAccessAtMs")), row("Expires", raw.whenAt("expiresAtMs"))),
            empty = "This portal has no additional details.",
        )
        ClawRow(title, listText(port?.let { "Port $it" }, raw.text("visibility")?.human()),
            raw.whenAt("expiresAtMs")?.let { "Expires $it" }, status, details.link(title), tag = status)
    }
    return ClawPage(listOfNotNull(group("Portals", list, "Portal access links stay on the gateway.")),
        search = "Search portals", filterName = "State", empty = "No portals are available for this Bot.")
}

internal fun ClawReader.liveWorkspace(): ClawPage = tabs(
    if (can("terminal.list")) ClawLink("Terminal") {
        val result = read("terminal.list")
        validPage(result.array("sessions") != null)
        val terminals = result.objects("sessions").filter { it.matchesProfile(profile) }.mapIndexed { i, terminal ->
            // Session titles can contain shell commands. Use an ordinal and state only.
            val status = when {
                terminal.bool("exited") == true -> "Ended"
                terminal.bool("attached") == true -> "Attached"
                terminal.bool("attached") == false -> "Detached"
                else -> null
            }
            val size = terminal.integer("cols")?.let { cols ->
                terminal.integer("rows")?.let { rows -> "$cols × $rows" }
            }
            ClawRow("Terminal ${i + 1}", listText(size, terminal.whenAt("lastActivityAtMs")), badge = status, tag = status)
        }
        ClawPage(listOfNotNull(group("Sessions", terminals, "Status only. No terminal has been attached.")),
            filterName = "State", empty = "No terminal sessions for this Bot.")
    } else null,
    if (can("computer.status")) ClawLink("Desktop") {
        val result = read("computer.status")
        val screen = result.obj("display")
        val size = screen?.integer("width")?.let { w -> screen.integer("height")?.let { h -> "$w × $h" } }
        page(rows("Desktop", row("Available", result.bool("available").words("Yes", "No")),
            row("Configured", result.bool("configured").words("Yes", "No")), row("Display", size),
            row("Generation", result.integer("generation"))), empty = "No desktop status was reported.")
    } else null,
)

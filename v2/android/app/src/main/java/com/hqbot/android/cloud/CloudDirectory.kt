package com.hqbot.android.cloud

import org.json.JSONArray
import org.json.JSONObject

internal data class Directory(
    val agents: List<Agent>,
    val organization: String?,
    val scope: AccountScope,
    val balance: java.math.BigDecimal?,
    val stale: Boolean,
    val signedIn: Boolean = true,
) {
    fun agent(id: String?) = agents.singleOrNull { it.id == id }
    fun at(base: String?): Agent? {
        val url = dashboard(base) ?: return null
        return agents.singleOrNull { it.address == url }
    }

    fun updating(agent: Agent) = copy(agents = agents.map { if (it.id == agent.id) agent else it })
    override fun toString() = "Directory(${agents.size})"
}

private val wrappers = listOf("agents", "machines", "items", "data", "results", "instances", "agent", "instance", "result")
private val urls = arrayOf("dashboardUrl", "dashboard_url", "gatewayUrl", "gateway_url", "url")
private fun JSONObject.agentId(): String? {
    val explicit = listOf("id", "agentId", "agent_id").filter { has(it) && !isNull(it) }
        .map { identifier(it) ?: fail(Issue.Invalid) }.distinct()
    checkCloud(explicit.size <= 1, Issue.Changed)
    return explicit.firstOrNull() ?: identifier("slug")
}

private fun JSONObject.row(before: Agent? = null): Agent {
    val id = agentId() ?: fail(Issue.Invalid)
    val scope = scope()
    if (before != null) checkCloud(before.id == id && scope.agrees(before.scope), Issue.Changed)
    val size = optJSONObject("size")
    val features = optJSONObject("features")
    val caps = optJSONObject("capabilities")
    val offered = first("diskOptions", "disk_options", "diskSizes", "disk_sizes", "offeredDiskGb", "offered_disk_gb")
    val diskOffers = (offered as? JSONArray)?.members(100)?.mapNotNull {
        positiveInt((it as? JSONObject)?.first("gb", "sizeGb", "size_gb") ?: it)
    }?.distinct()?.sorted() ?: before?.diskOffers.orEmpty()
    // Decode the key set only. Environment values and full failure strings never enter the model.
    val keys = first("envKeys", "env_keys", "envNames", "env_names", "envVarNames", "env_var_names")
    val environment = optJSONObject("env")
    val names = when {
        keys is JSONArray -> keys.members().filterIsInstance<String>()
        environment != null -> environment.keys().asSequence().take(500).toList()
        else -> before?.envNames.orEmpty()
    }.filter { variableName.matches(it) }.distinct().sorted()
    val relay = flag("relay", "relayEnabled", "relay_enabled", "teamGatewayEnabled", "teamGateway", "team_gateway")
        ?: features?.flag("relay") ?: optJSONArray("features")?.members(100)?.contains("relay")
    val name = label("name", "display_name", "label")
    val state = label("status", "state")
    val sleeping = flag("isSleeping", "is_sleeping", "sleeping") ?: before?.sleeping ?: false
    val health = label("dashboardGatewayState", "dashboard_gateway_state", "gatewayState", "health")
    val addresses = urls.filter { has(it) && !isNull(it) }
    val address = when {
        addresses.isNotEmpty() -> addresses.map { dashboard(opt(it) as? String) }.distinct().singleOrNull()
        urls.any { has(it) } -> null
        else -> before?.address
    }
    if (before?.address != null && address != null) checkCloud(before.address == address, Issue.Changed)
    val disk = positiveInt(first("diskGb", "disk_gb", "volumeGb", "volume_gb", "diskSizeGb", "disk_size_gb", "volumeSizeGb"))
        ?: positiveInt(size?.first("diskGb", "disk_gb"))
    return Agent(
        id = id,
        name = name ?: before?.name ?: "Unnamed agent",
        named = name != null || before?.named == true,
        state = if (state == null && before != null) before.state else machineState(state, sleeping),
        health = if (health == null && before != null) before.health else healthOf(health),
        address = address,
        size = size?.label("key", "name") ?: label("size", "tier", "plan") ?: before?.size,
        memory = positiveInt(size?.first("memoryMb", "memory_mb") ?: first("memoryMb", "memory_mb")) ?: before?.memory,
        cpu = positiveInt(size?.first("cpus", "cpu", "vcpus") ?: first("cpus", "vcpus")) ?: before?.cpu,
        disk = disk ?: before?.disk,
        diskOffers = diskOffers,
        region = label("region") ?: optJSONObject("region")?.label("name") ?: before?.region,
        model = label("model", "modelName") ?: before?.model,
        version = label("hermesVersion", "hermes_version", "imageVersion", "image_version", "version", "imageTag", "image_tag")
            ?: before?.version,
        updateAvailable = flag("updateAvailable", "update_available", "imageOutdated", "image_outdated", "outdated")
            ?: before?.updateAvailable,
        canUpdate = caps?.flag("canUpdateImage") ?: before?.canUpdate,
        canResize = flag("changeSizeAvailable", "change_size_available") ?: before?.canResize,
        canGrow = flag("diskExpansionAvailable", "disk_expansion_available") ?: before?.canGrow,
        envNames = names,
        team = relay?.let { Team(it) } ?: before?.team,
        deletion = deletionDate(first("scheduledDeletionAt", "scheduled_deletion_at")) ?: before?.deletion,
        organization = label("organizationName", "orgName") ?: optJSONObject("organization")?.label("name")
            ?: before?.organization,
        scope = AccountScope(scope.account ?: before?.scope?.account, scope.org ?: before?.scope?.org),
        spend = before?.spend ?: Spend(),
    )
}

private fun rows(value: Any?, depth: Int = 0): List<JSONObject> {
    checkCloud(depth <= 4)
    if (value is JSONArray) return value.members().map { it as? JSONObject ?: fail(Issue.Invalid) }
    if (value !is JSONObject) fail(Issue.Invalid)
    if (value.agentId() != null && wrappers.none { value.opt(it) is JSONArray || value.opt(it) is JSONObject }) return listOf(value)
    for (key in wrappers) {
        val inner = value.opt(key)
        if (inner is JSONArray || inner is JSONObject) return rows(inner, depth + 1)
    }
    fail(Issue.Invalid)
}

internal fun detailOf(value: Any?, current: Agent): Agent {
    if (value is JSONObject) checkCloud(value.scope().agrees(current.scope), Issue.Changed)
    val row = rows(value).singleOrNull { it.agentId() == current.id } ?: fail(Issue.Changed)
    return row.row(current)
}

internal fun directoryOf(value: Any?): Directory {
    val meta = value as? JSONObject ?: JSONObject()
    val org = meta.optJSONObject("organization")
    val scope = meta.scope()
    if (meta.flag("logged_in") == false || meta.flag("loggedIn") == false) {
        return Directory(emptyList(), null, AccountScope(), null, false, signedIn = false)
    }
    if (meta.has("stale") && meta.flag("stale") == null) fail(Issue.Invalid)
    val agents = rows(value).map { it.row() }
    checkCloud(agents.distinctBy { it.id }.size == agents.size)
    checkCloud(agents.all { scope.agrees(it.scope) }, Issue.Changed)
    checkCloud(agents.mapNotNull { it.scope.account }.distinct().size <= 1, Issue.Changed)
    val orgName = org?.label("name") ?: meta.label("organizationName", "org_name", "orgName", "accountName")
    val balance = usd(meta.first("balanceUsd", "balance_usd", "balance") ?: org?.first("balanceUsd", "balance_usd"))
    return Directory(agents, orgName, scope, balance, meta.flag("stale") == true)
}

/** Gateway snapshots can be signed out, stale, or tied to a different login than Portal. */
internal fun gatewayDirectory(raw: JSONObject, previous: Directory? = null): Directory {
    val logged = raw.flag("logged_in", "loggedIn")
    checkCloud(logged != null || raw.has("machines") || raw.has("agents"), Issue.Machine)
    if (raw.flag("logged_in") == false || raw.flag("loggedIn") == false ||
        logged == null && (raw.optJSONArray("machines") ?: raw.optJSONArray("agents"))?.length() == 0) {
        return Directory(emptyList(), null, AccountScope(), null, false, signedIn = false)
    }
    val parsed = directoryOf(raw)
    if (previous != null) {
        checkCloud(previous.scope.account != null && parsed.scope.account == previous.scope.account &&
            previous.scope.agrees(parsed.scope), Issue.Machine)
    }
    return parsed
}

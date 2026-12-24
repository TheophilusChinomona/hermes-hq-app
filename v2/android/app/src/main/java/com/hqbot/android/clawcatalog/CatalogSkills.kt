package com.hqbot.android.clawcatalog

import org.json.JSONObject

internal data class InstalledSkill(
    override val card: CatalogCard,
    val key: String?,
    val origin: String?,
    val hubSlug: String?,
    val reference: String?,
    val handle: String?,
    val linkState: String?,
    val enabled: Boolean?,
    val eligible: Boolean?,
    val always: Boolean,
    val hasCard: Boolean,
    val requirements: CatalogFacts,
    val missing: CatalogFacts,
    val blocks: List<String>,
    val consistent: Boolean,
) : CatalogEntry {
    fun matchesSlug(value: String): Boolean = hubSlug.equals(value, true) ||
        card.id.equals(value, true) || card.name.equals(value, true)
}

internal data class HubSkill(
    override val card: CatalogCard,
    val query: CatalogQuery,
    val slug: String,
    val reference: String?,
    val owner: String?,
    val trust: String?,
    val inspectable: Boolean,
    val trusted: Boolean,
    val registry: String?,
) : CatalogEntry

private fun sourceTitle(origin: String?): String = when (origin) {
    "openclaw-bundled" -> "Bundled with OpenClaw"
    "openclaw-managed" -> "Managed by OpenClaw"
    "openclaw-workspace" -> "Agent workspace"
    "openclaw-extra" -> "Additional skills"
    else -> origin ?: "Source unknown"
}

internal fun curatorSummary(result: JSONObject): String? {
    val counts = result.visibleObject("counts") ?: return null
    val values = listOf("active", "stale", "archived").mapNotNull { key ->
        val count = counts.opt(key) as? Number ?: return@mapNotNull null
        if (count.toLong() !in 0..100_000L) return@mapNotNull null
        "$count $key"
    }
    return if (values.isEmpty()) null else "Curator · " + values.joinToString(" · ")
}

// Environment values and installer arguments never enter the view model.
internal fun requirements(data: JSONObject?): CatalogFacts {
    if (data == null || data.hiddenRecord()) return emptyList()
    val environment = data.optJSONArray("env")?.length() ?: 0
    return facts(
        "Programs" to data.names("bins").joined(),
        "Any one of" to data.names("anyBins").joined(),
        "Environment variables" to environment.takeIf { it > 0 }?.toString(),
        "Configuration" to data.names("config").joined(),
        "Operating systems" to data.names("os").joined(),
        "Dependencies" to data.dependencyList()?.joined(),
    )
}

private fun installedSkill(item: JSONObject, account: CatalogOwner): InstalledSkill? {
    val key = safeKey(item.raw("skillKey"))
    if (!item.isNull("skillKey") && key == null) return null
    val id = key ?: safeKey(item.raw("name")) ?: return null
    val hub = item.visibleObject("clawhub")
    if (hub != null) verifyCatalog(account.matches(hub), CatalogProblem.Access)
    val origin = safeKey(item.raw("source"))
    val hubSlug = skillReference(hub?.raw("slug"))
    val shortSlug = hubSlug?.substringAfter('/')
    val reference = skillReference(hub?.raw("installRef")) ?: hubSlug
    if (!item.isNull("clawhub") && (hub == null || shortSlug == null || !hub.agrees("installRef", reference) ||
            reference?.substringAfter('/') != shortSlug)) return null
    val owner = handle(hub?.raw("ownerHandle")) ?: refOwner(reference) ?: handle(item.raw("ownerHandle"))
    val version = validVersion(hub?.raw("installedVersion") ?: item.raw("version"))
    val enabled = item.flag("disabled")?.not()
    val eligible = item.flag("eligible")
    val requiredData = item.visibleObject("requirements")
    val dependencies = item.dependencyList()
    val missingData = item.visibleObject("missing")
    val missing = requirements(missingData)
    val reviewedRequirements = (item.isNull("missing") || missingData != null &&
        missingData.keys().asSequence().all { type ->
            val rows = missingData.optJSONArray(type)
            rows != null && type in setOf("bins", "anyBins", "config", "os", "env", "dependencies") &&
                (type == "env" || rows.length() == missingData.names(type).size)
        })
    val blocks = buildList {
        if (item.flag("blockedByAllowlist") == true) add("Blocked by the gateway allowlist")
        if (item.flag("blockedByAgentFilter") == true) add("Excluded by this agent’s skill filter")
        if (item.flag("platformIncompatible") == true) add("Incompatible with the gateway’s operating system")
    }
    val state = when {
        enabled == false -> "Disabled"
        blocks.isNotEmpty() || eligible == false || missing.isNotEmpty() -> "Needs setup"
        enabled == true && eligible == true -> "Ready"
        else -> "Status unknown"
    }
    val clear = !item.hasWarning() && key != null && version != null && item.agrees("version", version) &&
        item.noContraryAudit(version) && reviewedRequirements && dependencies != null &&
        (item.isNull("requirements") || requiredData != null && requiredData.dependencyList() != null) &&
        (item.isNull("ownerHandle") || handle(item.raw("ownerHandle")) == owner && owner != null) &&
        (item.isNull("enabled") || item.flag("enabled") != null && item.flag("enabled") == enabled) &&
        listOf("blockedByAllowlist", "blockedByAgentFilter", "platformIncompatible", "always")
            .all { item.isNull(it) || item.flag(it) == false } &&
        item.agrees("skillKey", key) &&
        (item.isNull("clawhub") || (hub != null && !hub.hasWarning() && shortSlug != null &&
            hub.noContraryAudit(version) && hub.agrees("registry", "clawhub") && hub.agrees("source", "clawhub") &&
            hub.agrees("installedVersion", version) && hub.agrees("installRef", reference) &&
            reference?.substringAfter('/') == shortSlug &&
            (refOwner(reference) == null || refOwner(reference) == owner) &&
            (refOwner(hubSlug) == null || refOwner(hubSlug) == owner) &&
            (hub.isNull("ownerHandle") || handle(hub.raw("ownerHandle")) == owner && owner != null) &&
            hub.onlyIfReported("status", setOf("linked", "installed", "managed", "current", "ok", "up-to-date"))))
    return InstalledSkill(
        card = CatalogCard(id, item.label("name") ?: id, item.prose("description"),
            owner?.let { "@$it" } ?: if (origin == "openclaw-bundled") "OpenClaw" else null,
            sourceTitle(origin), version, state, listOfNotNull(origin, shortSlug, reference)),
        key = key, origin = origin, hubSlug = shortSlug, reference = reference, handle = owner,
        linkState = hub?.label("status"), enabled = enabled, eligible = eligible,
        always = item.flag("always") == true, hasCard = item.visibleObject("skillCard")?.flag("present") == true,
        requirements = requirements(requiredData) + facts("Dependencies" to dependencies?.joined()),
        missing = missing, blocks = blocks,
        consistent = clear,
    )
}

internal suspend fun CatalogReader.skills(): CatalogDirectory {
    val result = read(CatalogRead.Skills, owner.agentParams())
    return parseDirectory(result, "skills", owner, inventory = true) { installedSkill(it, owner) }
}

private data class Verdict(val decision: String?, val status: String?, val reasons: List<String>, val clean: Boolean)

private fun CatalogReader.verdict(data: JSONObject, skill: InstalledSkill): Verdict? {
    val hit = data.records("items").filter { row ->
        val name = row.raw("slug") ?: row.raw("requestedSlug")
        row.raw("skillKey") == skill.key && skill.key != null ||
            name != null && name.substringAfter('/') in listOfNotNull(skill.hubSlug, skill.key)
    }.singleOrNull() ?: return null
    verifyCatalog(owner.matches(hit), CatalogProblem.Access)
    if (hit.hiddenRecord()) return null
    val decision = hit.label("decision") ?: hit.label("verdict")
    val status = hit.label("securityStatus")
    val valid = !data.hasWarning() && !hit.hasWarning() && !hit.hasContent("reasons") &&
        hit.agrees("skillKey", skill.key) && hit.agrees("version", skill.card.version) &&
        hit.agrees("installRef", skill.reference) && hit.agrees("installedVersion", skill.card.version) &&
        (hit.isNull("ownerHandle") || handle(hit.raw("ownerHandle")) == skill.handle && skill.handle != null) &&
        hit.onlyIfReported("severity", setOf("none", "info")) &&
        hit.onlyIfReported("securityStatus", cleanVerdicts) &&
        hit.onlyIfReported("decision", cleanVerdicts + setOf("allow", "allowed")) &&
        hit.onlyIfReported("verdict", cleanVerdicts) &&
        (hit.flag("securityPassed") == true || decision != null) &&
        listOf("slug", "requestedSlug").all { key ->
            hit.isNull(key) || hit.raw(key) in listOfNotNull(skill.hubSlug, skill.reference, skill.key)
        }
    return Verdict(decision, status, hit.names("reasons") + listOfNotNull(hit.prose("summary")), valid)
}

internal suspend fun CatalogReader.installedSkillDetail(entry: InstalledSkill): CatalogDetail {
    val inventory = skills()
    val skill = inventory.rows.singleOrNull { it.card.id == entry.card.id } as? InstalledSkill
        ?: throw CatalogFailure(CatalogProblem.Changed)
    val checkVerdict = permits(CatalogRead.Verdicts)
    val verdict = optional(CatalogRead.Verdicts) {
        verdict(read(CatalogRead.Verdicts, owner.agentParams()), skill)
    }
    val bundled = skill.origin == "openclaw-bundled" && skill.hubSlug == null
    val managed = skill.origin in setOf("openclaw-managed", "openclaw-workspace") &&
        skill.hubSlug != null && skill.handle != null &&
        inventory.rows.filterIsInstance<InstalledSkill>().count { it.matchesSlug(skill.hubSlug) } == 1
    val reason = when {
        !inventory.mutationsAllowed -> inventory.note ?: "The gateway didn’t confirm the complete skill list."
        skill.always -> "This skill is always on."
        skill.blocks.isNotEmpty() -> skill.blocks.joinToString(". ")
        skill.enabled == null || skill.key == null || !skill.consistent ->
            "The gateway didn’t verify this skill’s identity, state and version."
        !bundled && !managed -> "This skill’s source couldn’t be verified."
        (checkVerdict || !bundled) && verdict?.clean != true -> "A clean security verdict is required to change this skill."
        !skill.enabled && (skill.missing.isNotEmpty() || skill.eligible != true) ->
            "Check the requirements on the gateway before enabling this skill."
        else -> null
    }
    val change = if (reason == null && skill.key != null && skill.enabled != null)
        CatalogChange.ToggleSkill(skill.key, !skill.enabled, checkVerdict) else null
    val panels = buildList {
        if (skill.hasCard && permits(CatalogRead.SkillCard)) add(CatalogPanel.SkillCard)
        val needs = skill.requirements + skill.missing.map { "Missing · ${it.first}" to it.second }
        if (needs.isNotEmpty()) add(CatalogPanel.ListPanel("Requirements", needs))
        if (verdict != null && verdict.reasons.isNotEmpty())
            add(CatalogPanel.ListPanel("Security findings", verdict.reasons.map { "Finding" to it }))
    }
    return CatalogDetail(skill, overview = facts(
        "Skill key" to skill.key, "Ready for this agent" to skill.eligible.yesNo(),
        "Always on" to skill.always.yesNo(), "ClawHub reference" to skill.reference,
        "Link status" to skill.linkState, "Security verdict" to verdict?.decision,
        "Security status" to verdict?.status, "Restrictions" to skill.blocks.joined(),
    ), panels = panels, change = change, restriction = reason)
}

private fun hubSkill(item: JSONObject, query: CatalogQuery, pageClean: Boolean): HubSkill? {
    val slug = slug(item.raw("slug")) ?: return null
    val rawRef = if (item.has("installRef")) item.raw("installRef") else slug
    val ref = skillReference(rawRef)
    val owner = handle(item.raw("ownerHandle")) ?: refOwner(ref)
    val registry = item.raw("registry")
    val inspectable = ref != null && ref.substringAfter('/') == slug &&
        (!item.has("installOnly") || item.flag("installOnly") == false) &&
        (!item.has("registry") || registry == "clawhub") && item.agrees("source", "clawhub") &&
        (!item.has("ownerHandle") || owner != null && handle(item.raw("ownerHandle")) == owner) &&
        (refOwner(ref) == null || refOwner(ref) == owner)
    val version = validVersion(item.raw("version"))
    val trusted = inspectable && pageClean && !item.hasWarning() && !item.hasOverride() &&
        item.noContraryAudit(version) && (item.isNull("version") || version != null)
    val card = CatalogCard(
        ref ?: slug, item.label("displayName") ?: slug, item.prose("summary"), owner?.let { "@$it" },
        if (inspectable) "ClawHub" else "External or unsupported source", version,
        when {
            !inspectable -> "View only"
            !trusted -> "Unverified"
            else -> "View release"
        }, listOf(slug),
    )
    return HubSkill(card, query, slug, ref, owner, item.label("trustState"), inspectable, trusted,
        registry?.takeIf { it == "clawhub" })
}

internal suspend fun CatalogReader.searchSkills(query: CatalogQuery): CatalogDirectory {
    val data = read(CatalogRead.Search, query.skillParams())
    return parseDirectory(data, "results", owner) { hubSkill(it, query, !data.hasWarning()) }
}

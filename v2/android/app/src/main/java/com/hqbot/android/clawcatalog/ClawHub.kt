package com.hqbot.android.clawcatalog

import org.json.JSONObject

private fun JSONObject.releaseOptions(): List<String> {
    val versions = optJSONArray("versions") ?: return emptyList()
    return (0 until minOf(versions.length(), 40)).mapNotNull { index ->
        val choice = versions.optJSONObject(index)
        if (choice == null) validVersion(versions.opt(index) as? String)
        else if (!choice.hasWarning()) validVersion(choice.raw("version")) else null
    }
}

private fun safeHubRecord(data: JSONObject, entry: HubSkill, reference: String?, publisher: String?): Boolean =
    !data.hasWarning() && !data.hasOverride() && data.agrees("source", "clawhub") &&
        data.agrees("registry", "clawhub") &&
        (!data.has("installOnly") || data.flag("installOnly") == false) &&
        data.agrees("slug", entry.slug) && data.agrees("installRef", reference) &&
        (data.isNull("ownerHandle") || handle(data.raw("ownerHandle")) == publisher) &&
        data.onlyIfReported("trustState", trustedStates)

// Only selectedRelease (or latestVersion when it is the selected version) can establish a
// release. Search metadata, text in a changelog and version lists are never proof of a release.
internal suspend fun CatalogReader.hubDetail(entry: HubSkill, chosen: String?): CatalogDetail {
    if (!entry.inspectable || entry.reference == null || !permits(CatalogRead.SkillDetail)) {
        return CatalogDetail(entry, overview = facts("Skill" to entry.slug, "Trust" to entry.trust),
            restriction = if (!entry.inspectable) "This source doesn’t offer a verifiable ClawHub release."
            else "This gateway doesn’t offer skill details.")
    }
    val requested = chosen ?: entry.card.version
    verifyCatalog(requested == null || validVersion(requested) != null, CatalogProblem.Changed)
    val data = read(CatalogRead.SkillDetail, JSONObject().put("slug", entry.reference).apply {
        if (requested != null) put("version", requested)
    })
    val skill = data.visibleObject("skill")
    val seller = data.visibleObject("owner")
    val latest = data.visibleObject("latestVersion")
    val selected = data.visibleObject("selectedRelease") ?: latest
    val selectedVersion = validVersion(selected?.raw("version"))
    val latestVersion = validVersion(latest?.raw("version"))
    val publisher = handle(seller?.raw("handle"))
    val ref = skillReference(data.raw("installRef") ?: entry.reference)
    val releaseAudit = selected?.visibleObject("security")
    val security = releaseAudit ?: data.visibleObject("security")
    val moderation = data.visibleObject("moderation")
    val details = listOfNotNull(data, skill, seller, selected, security, moderation, latest)
    verifyCatalog(details.all(owner::matches), CatalogProblem.Access)
    val knownPublisher = publisher != null && refOwner(ref) == publisher && ref?.substringAfter('/') == entry.slug &&
        (entry.reference == ref || entry.reference == entry.slug && entry.owner == publisher) &&
        (entry.owner == null || entry.owner == publisher)
    val sourceOk = entry.trusted && knownPublisher && data.agrees("installRef", ref) &&
        listOfNotNull(data, skill, selected).all { safeHubRecord(it, entry, ref, publisher) } &&
        seller != null && !seller.hasWarning() &&
        listOf("skill", "owner", "selectedRelease", "latestVersion", "security", "moderation").all {
            data.isNull(it) || data.visibleObject(it) != null
        }
    val versionOk = selectedVersion != null && (requested == null || requested == selectedVersion) &&
        data.agrees("version", selectedVersion) && skill?.agrees("version", selectedVersion) != false &&
        (data.isNull("selectedRelease") || selected === data.optJSONObject("selectedRelease"))
    // A generic latest-release audit cannot authorize an older version. An older selection
    // needs a scan attached to the returned release or a scan naming that exact version.
    val auditBound = releaseAudit != null || security?.raw("version") == selectedVersion ||
        selectedVersion != null && selectedVersion == (latestVersion ?: entry.card.version)
    val options = data.optJSONArray("versions")
    val selectedOptions = if (options == null) emptyList() else
        (0 until minOf(40, options.length())).mapNotNull { options.optJSONObject(it) }
            .filter { it.raw("version") == selectedVersion }
    val clean = auditBound && security?.cleanAudit(selectedVersion) == true &&
        (data.isNull("versions") || options != null && options.length() <= 40) &&
        selectedOptions.size <= 1 && selectedOptions.all {
            owner.matches(it) && safeHubRecord(it, entry, ref, publisher) && it.noContraryAudit(selectedVersion)
        } &&
        listOfNotNull(data, skill, selected).all { it.noContraryAudit(selectedVersion) } &&
        (latest == null || latest.noContraryAudit(latestVersion))
    val warning = details.any { it.hasWarning() }
    val dependencySources = listOfNotNull(selected, skill, data)
    val dependencyLists = dependencySources.map { it.dependencyList() }
    val requirementGroups = dependencySources.mapNotNull { it.visibleObject("requirements") }
    val requirementsKnown = dependencyLists.none { it == null } &&
        dependencySources.all { it.isNull("requirements") || it.visibleObject("requirements") != null } &&
        requirementGroups.all { it.dependencyList() != null && !it.hasWarning() }
    val inventory = optional(CatalogRead.Skills) { skills() }
    val installed = inventory?.rows?.filterIsInstance<InstalledSkill>()?.filter { it.matchesSlug(entry.slug) }.orEmpty()
    val reason = when {
        warning -> "The gateway reported a warning. This release can’t be installed."
        !sourceOk -> "ClawHub didn’t verify the publisher and source for this skill."
        !versionOk -> "The selected release couldn’t be verified. Refresh the catalog."
        !clean -> "This release needs a clean security review from ClawHub."
        !requirementsKnown -> "The gateway couldn’t verify all requirements for this release."
        inventory?.mutationsAllowed != true -> "OpenClaw couldn’t verify the current skill inventory."
        installed.isNotEmpty() -> "A skill with this name or reference is already installed."
        else -> null
    }
    val change = if (reason == null && ref != null && selectedVersion != null)
        CatalogChange.InstallSkill(ref, selectedVersion, owner.profile) else null
    val releases = (listOfNotNull(entry.card.version, selectedVersion, latestVersion) + data.releaseOptions()).distinct()
    val version = if (versionOk) selectedVersion else requested
    val card = entry.card.copy(
        name = skill?.label("displayName") ?: entry.card.name,
        summary = skill?.prose("summary") ?: entry.card.summary,
        publisher = publisher?.let { "@$it" } ?: entry.card.publisher,
        version = version,
        state = when {
            installed.isNotEmpty() -> "Already installed"
            change != null -> "Verified release"
            else -> "View only"
        },
    )
    val panels = buildList {
        val notes = selected?.documentText("changelog")
        if (notes != null) add(CatalogPanel.Article("Release notes", notes))
        val needs = requirementGroups.flatMap { requirements(it) }.distinct() + facts(
            "Dependencies" to dependencyLists.filterNotNull().flatten().distinct().joined(),
        )
        if (needs.isNotEmpty()) add(CatalogPanel.ListPanel("Requirements", needs))
        val warnings = details.flatMap { it.names("warnings") }.distinct()
        if (warnings.isNotEmpty()) add(CatalogPanel.ListPanel("Warnings", warnings.map { "Warning" to it }))
    }
    return CatalogDetail(entry, card, overview = facts(
        "ClawHub reference" to ref, "Latest version" to latestVersion,
        "Current installation" to when {
            installed.isNotEmpty() -> "Installed"
            inventory?.complete == true -> "Not installed"
            else -> "Unknown"
        },
        "Security verdict" to (security?.label("status") ?: security?.label("verdict")),
        "Moderation" to moderation?.label("status"), "Trust" to entry.trust,
    ), panels = panels, versions = releases, installed = installed.singleOrNull(), change = change,
        restriction = reason, evidence = facts("Slug" to entry.slug, "Owner" to publisher,
            "Source" to data.label("source"), "Registry" to data.label("registry"),
            "Audit" to security?.label("verdict"), "Trust" to data.label("trustState")))
}

package com.hqbot.android.clawimport

import java.text.NumberFormat
import java.util.Locale
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal data class Agent(val id: String, val name: String = id, val system: Boolean = false) {
    val label: String get() = (if (name == id) id else "$name · $id") + if (system) " (System)" else ""
}

internal fun agentChoices(owner: ImportOwner, reply: JSONObject?): List<Agent> {
    if (reply == null) return owner.roster.filter(::agentId).map { Agent(it) }
    requireImport(reply.isNull("accountId") || reply.opt("accountId") == owner.account, Problem.Target)
    val choices = reply.rows("agents", 4096, required = true).mapNotNull { raw ->
        val id = raw.wire("id") ?: return@mapNotNull null
        if (id !in owner.roster || !agentId(id) || raw.withheld()) return@mapNotNull null
        requireImport((raw.isNull("accountId") || raw.opt("accountId") == owner.account) &&
            (raw.isNull("agentId") || raw.opt("agentId") == id), Problem.Target)
        val identity = raw.optJSONObject("identity")?.takeUnless { it.withheld() }
        Agent(id, identity?.text("name") ?: raw.text("name") ?: id, raw.opt("kind") == "system")
    }
    requireImport(choices.distinctBy { it.id }.size == choices.size &&
        choices.any { it.id == owner.profile }, Problem.Roster)
    return choices
}

internal enum class FileStatus(val label: String) {
    Planned("Ready"), Conflict("Existing"), Migrated("Imported"), Skipped("Skipped"),
    Warning("Warning"), Error("Error"), Unknown("Unavailable");

    fun eligible(overwrite: Boolean): Boolean = this == Planned || (this == Conflict && overwrite)

    companion object {
        fun from(raw: JSONObject): FileStatus = when (raw.wire("status")?.lowercase(Locale.ROOT)) {
            "planned" -> Planned
            "conflict" -> Conflict
            "migrated" -> Migrated
            "skipped" -> Skipped
            "warning" -> Warning
            "error" -> Error
            else -> Unknown
        }
    }
}

internal data class ImportFile(
    val id: String?,
    val label: String,
    val status: FileStatus,
    val collectionId: String,
    val collection: String,
    val source: String?,
    val target: String?,
    val note: String?,
    val stamp: String,
    val backup: String?,
    val recovery: String?,
    val journal: String?,
) {
    fun eligible(overwrite: Boolean): Boolean = id != null && status.eligible(overwrite)

    // Compare absolute and relative spellings of the same target without rewriting the wire plan.
    fun destinationKey(workspace: String?): String? {
        val path = target?.replace('\\', '/') ?: return null
        val root = workspace?.replace('\\', '/')?.trimEnd('/')?.plus("/")
        val relative = if (root == null) path else path.removePrefix(root)
        return relative.split('/').filter { it.isNotEmpty() && it != "." }.joinToString("/")
    }
}

// A refreshed plan has new source handles even when the gateway returns identical values.
internal class Provider(
    val id: String?,
    val label: String,
    val description: String?,
    val source: String?,
    val target: String?,
    val confidence: String?,
    val found: Boolean?,
    val error: String?,
    val warnings: List<String>,
    val fingerprint: String?,
    val files: List<ImportFile>,
    val summary: String,
) {
    val available: Boolean get() = found != false && error == null && id != null && fingerprint != null
    val collections = files.groupBy { it.collectionId }
    fun eligibleIds(overwrite: Boolean): List<String> = files.mapNotNull { file ->
        file.id?.takeIf { file.eligible(overwrite) }
    }
}

internal data class Plan(val workspace: String?, val overwrite: Boolean, val providers: List<Provider>)

private fun JSONObject.path(name: String): String? {
    if (isNull(name) || (opt(name) as? String)?.isBlank() == true) return null
    val value = wire(name) ?: throw ImportFailure(Problem.Incomplete)
    return visible(value, 2048) ?: throw ImportFailure(Problem.Withheld)
}

private fun String.inside(workspace: String?): Boolean {
    val path = replace('\\', '/')
    val base = workspace?.replace('\\', '/')?.trimEnd('/')
    if (path.split('/').any { it == ".." } || path.contains("://")) return false
    val absolute = path.startsWith('/') || path.getOrNull(1) == ':'
    return !absolute || base == null || path == base || path.startsWith("$base/")
}

private fun JSONObject.checkProvider(id: String?) {
    requireImport(isNull("providerId") || opt("providerId") == id, Problem.Target)
}

private fun JSONObject.checkWorkspace(workspace: String?) {
    requireImport(isNull("workspace") || opt("workspace") == workspace, Problem.Target)
}

private fun JSONObject.file(provider: String?, workspace: String?, order: Int): ImportFile {
    checkProvider(provider)
    checkWorkspace(workspace)
    val details = optJSONObject("details")
    details?.checkProvider(provider)
    details?.checkWorkspace(workspace)
    val id = wire("id")
    val source = text("source")
    val target = path("target")
    requireImport(target == null || target.inside(workspace), Problem.Target)
    val collection = details?.text("collectionLabel") ?: details?.text("sourceLabel") ?: "Files"
    return ImportFile(
        id = id,
        label = details?.text("relativePath") ?: details?.text("sourceLabel") ?: source
            ?: visible(id) ?: "File $order",
        status = FileStatus.from(this),
        collectionId = details?.wire("collectionId") ?: collection,
        collection = collection,
        source = source,
        target = target,
        note = text("message") ?: text("reason"),
        stamp = revision(this),
        backup = details?.text("backupPath"),
        recovery = details?.text("recoveryPath"),
        journal = details?.text("recoveryRecordPath"),
    )
}

private fun JSONObject.hasIssue(): Boolean = !isNull("error") && opt("error") != "" && opt("error") != false

private fun JSONObject.sizeLabel(): String? {
    var value = (opt("sizeBytes") as? Number)?.toDouble() ?: return null
    if (!value.isFinite() || value < 0 || value % 1.0 != 0.0) return null
    val units = listOf("B", "KiB", "MiB", "GiB", "TiB", "PiB")
    var index = 0
    while (value >= 1024 && index < units.lastIndex) {
        value /= 1024
        index++
    }
    val size = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 1 }.format(value)
    return "$size ${units[index]}"
}

internal fun parsePlan(raw: JSONObject, overwrite: Boolean): Plan {
    requireImport(raw.isNull("overwrite") || raw.opt("overwrite") == overwrite, Problem.Target)
    val workspace = raw.path("workspace")
    // Early gateways also expose a summary-only "sources" view. Never promote it to an apply contract.
    val modern = !raw.has("sources") || (raw.optJSONArray("providers")?.length() ?: 0) > 0
    val entries = raw.rows(if (modern) "providers" else "sources", 128, required = true)
    val ids = mutableSetOf<String>()
    val providers = entries.mapIndexed { index, entry ->
        val id = entry.wire("providerId")
        requireImport(id == null || ids.add(id), Problem.Target)
        val target = entry.path("target")
        requireImport(target == null || target.inside(workspace), Problem.Target)
        entry.checkWorkspace(workspace)
        requireImport(entry.isNull("overwrite") || entry.opt("overwrite") == overwrite, Problem.Target)
        val files = entry.rows("items", 20_000).mapIndexed { i, row -> row.file(id, workspace, i + 1) }
        val itemIds = files.mapNotNull { it.id }
        requireImport(itemIds.distinct().size == itemIds.size, Problem.Target)
        val summary = entry.optJSONObject("summary")
        val listed = !entry.isNull("items")
        fun amount(key: String, status: FileStatus): Int? = summary?.count(key)
            ?: if (listed) files.count { it.status == status } else null
        val total = summary?.count("total") ?: files.size.takeIf { listed }
        val planned = amount("planned", FileStatus.Planned)
        val existing = amount("conflicts", FileStatus.Conflict)
        val skipped = amount("skipped", FileStatus.Skipped)
        val errors = amount("errors", FileStatus.Error)
        val facts = listOfNotNull(
            total?.let { "$it total" }, planned?.let { "$it ready" }, existing?.let { "$it existing" },
            skipped?.takeIf { it > 0 }?.let { "$it skipped" }, errors?.takeIf { it > 0 }?.let { "$it failed" },
            entry.count("conversationCount")?.let { quantity(it, "conversation") }, entry.sizeLabel(),
        )
        Provider(
            id = id,
            label = entry.text("label") ?: visible(id) ?: entry.text("id") ?: "Source ${index + 1}",
            description = entry.text("description"),
            source = entry.text("source"),
            target = target,
            confidence = entry.text("confidence"),
            found = entry.flag("found") ?: entry.flag("detected"),
            error = if (entry.hasIssue()) entry.text("error") ?: "This source couldn’t be read." else null,
            warnings = entry.strings("warnings"),
            fingerprint = entry.wire("planFingerprint")?.takeIf { modern },
            files = files,
            summary = facts.joinToString(" · ").ifEmpty { "File counts unavailable" },
        )
    }
    return Plan(workspace, overwrite, providers)
}

// A dialog owns one instance. A second dialog with identical choices is a different approval.
internal sealed class Review(val agent: Agent, val method: String) {
    class Files(
        agent: Agent, val plan: Plan, val provider: Provider, val files: List<ImportFile>,
    ) : Review(agent, IMPORT) {
        val ids = files.map { requireNotNull(it.id) }
        val conflicts = files.count { it.status == FileStatus.Conflict }
        private val idempotencyKey by lazy { UUID.randomUUID().toString() }

        fun matches(latest: Plan): Boolean {
            if (plan.workspace != latest.workspace || plan.overwrite != latest.overwrite) return false
            val source = latest.providers.singleOrNull { it.id == provider.id } ?: return false
            if (!source.available || provider.fingerprint != source.fingerprint ||
                provider.label != source.label || provider.source != source.source ||
                provider.target != source.target || provider.warnings != source.warnings
            ) return false
            val fresh = source.files.associateBy { it.id }
            return files.all { it.eligible(plan.overwrite) && it == fresh[it.id] }
        }

        fun params(): JSONObject = planParams(agent.id, plan.overwrite)
            .put("providerId", requireNotNull(provider.id))
            .put("planFingerprint", requireNotNull(provider.fingerprint))
            .put("itemIds", JSONArray(ids))
            .put("idempotencyKey", idempotencyKey)
    }

    class Sessions(agent: Agent, val dates: Dates, val preview: SessionPreview) : Review(agent, BACKFILL)
    class Undo(agent: Agent) : Review(agent, ROLLBACK)
}

internal data class ImportReport(
    val migrated: Int,
    val conflicts: Int,
    val errors: Int,
    val skipped: Int,
    val directory: String?,
    val backup: String?,
    val warnings: List<String>,
    val files: List<ImportFile>,
) {
    fun complete(expected: Int): Boolean = migrated == expected && conflicts == 0 && errors == 0 &&
        skipped == 0 && files.none { it.status != FileStatus.Migrated || it.recovery != null || it.journal != null }
}

internal fun parseReport(raw: JSONObject, review: Review.Files): ImportReport {
    raw.checkProvider(review.provider.id)
    raw.checkWorkspace(review.plan.workspace)
    requireImport(raw.isNull("overwrite") || raw.opt("overwrite") == review.plan.overwrite, Problem.Target)
    requireImport(raw.isNull("planFingerprint") || raw.opt("planFingerprint") == review.provider.fingerprint,
        Problem.Target)
    val summary = raw.optJSONObject("summary") ?: throw ImportFailure(Problem.Incomplete)
    val files = raw.rows("items", MAX_FILES).mapIndexed { i, row ->
        row.file(review.provider.id, review.plan.workspace, i + 1)
    }
    val planned = review.files.associateBy { it.id }
    val seen = mutableSetOf<String>()
    for (file in files) {
        val id = file.id ?: continue
        val original = planned[id] ?: throw ImportFailure(Problem.Target)
        requireImport(seen.add(id) && (original.target == null || file.target == null ||
            original.target == file.target), Problem.Target)
    }
    val migrated = summary.count("migrated")
    val errors = summary.count("errors") ?: 0
    val conflicts = summary.count("conflicts") ?: 0
    val skipped = summary.count("skipped") ?: 0
    requireImport(migrated != null || errors + conflicts + skipped > 0)
    requireImport((migrated ?: 0) <= review.files.size)
    return ImportReport(migrated ?: 0, conflicts, errors, skipped, raw.text("reportDir"),
        raw.text("backupPath"), raw.strings("warnings"), files)
}

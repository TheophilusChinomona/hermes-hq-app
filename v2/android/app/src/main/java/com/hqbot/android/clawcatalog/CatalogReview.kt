package com.hqbot.android.clawcatalog

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal class CatalogReview(
    val detail: CatalogDetail,
    val change: CatalogChange,
    val generation: Long,
    val startedAt: Long,
)

internal enum class CatalogOutcome(val message: String) {
    Changed("HQ couldn’t verify the release, permissions or gateway state. Nothing was sent. Refresh and review again."),
    Expired("This review ended before anything was sent. Open the details to review again."),
    Unknown("OpenClaw didn’t confirm the result. Check the gateway before making another change. HQ won’t resend it."),
    Verified("The gateway confirmed the change."),
    Restart("The gateway confirmed the change. Restart the gateway to finish."),
}

/**
 * The host consumes this object inside submit, after checking the active connection and grants.
 * It cannot be copied, reissued, queued for later or constructed from user-supplied JSON.
 */
internal class ReviewedCatalogAction private constructor(
    private val change: CatalogChange,
    private val live: () -> Boolean,
) {
    val method: String = change.operation.method
    private var available = true
    @Volatile private var issued = false

    @Synchronized
    fun consume(): JSONObject {
        check(available) { "This review has ended." }
        available = false
        check(live()) { "This review has ended." }
        val params = when (val request = change) {
            is CatalogChange.InstallSkill -> {
                check(refOwner(request.reference) != null && validVersion(request.version) != null && safeAgent(request.agent))
                JSONObject().put("agentId", request.agent).put("source", "clawhub")
                    .put("slug", request.reference).put("version", request.version).put("timeoutMs", 90_000)
            }
            is CatalogChange.ToggleSkill -> {
                // The config variant is gateway-wide and rejects agentId.
                check(safeKey(request.key) != null)
                JSONObject().put("skillKey", request.key).put("enabled", request.turnOn)
            }
            is CatalogChange.InstallPlugin -> {
                // OpenClaw's closed plugin schema resolves the release on the gateway. It accepts
                // exactly one selector. Never append a version tag or invent a version argument.
                check(validVersion(request.version) != null && safeKey(request.pluginId) != null)
                JSONObject().put("mode", "install").put("enable", true).put("source", request.source).apply {
                    when (request.source) {
                        "official" -> put("pluginId", request.pluginId)
                        "clawhub" -> put("packageName", checkNotNull(pluginPackage(request.packageName)))
                        else -> error("Invalid catalog source.")
                    }
                }
            }
            is CatalogChange.TogglePlugin -> {
                check(safeKey(request.pluginId) != null)
                JSONObject().put("pluginId", request.pluginId).put("enabled", request.turnOn)
            }
        }
        check(live()) { "This review has ended." }
        issued = true
        return params
    }

    @Synchronized
    private fun expire() {
        available = false
    }

    internal class Reviewer(
        private val reader: CatalogReader,
        private val submit: suspend (ReviewedCatalogAction) -> JSONObject,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        @Volatile private var generation = 0L
        @Volatile private var foreground = false
        @Volatile private var attached = true
        @Volatile private var sending = false
        @Volatile private var pending: CatalogReview? = null
        @Volatile var uncertain: Boolean = false
            private set

        @Synchronized
        fun foreground(value: Boolean) {
            foreground = value
            if (!value) {
                generation++
                pending = null
            }
        }

        @Synchronized
        fun close() {
            attached = false
            foreground(false)
        }

        fun allows(change: CatalogChange): Boolean =
            attached && foreground && !uncertain && reader.permits(change)

        @Synchronized
        fun stage(detail: CatalogDetail, selectedVersion: String?): CatalogReview? {
            val change = detail.change ?: return null
            if (sending || pending != null || !reader.owns(detail) || !allows(change) || detail.restriction != null)
                return null
            if (change.enabled == null &&
                (selectedVersion == null || selectedVersion != detail.activeVersion || selectedVersion !in detail.versions))
                return null
            return CatalogReview(detail, change, generation, now()).also { pending = it }
        }

        @Synchronized
        fun cancel(review: CatalogReview) {
            if (pending === review) pending = null
        }

        private fun valid(review: CatalogReview): Boolean = review.generation == generation &&
            now() - review.startedAt in 0L..120_000L && allows(review.change)

        @Synchronized
        private fun claim(review: CatalogReview): Boolean {
            if (pending !== review || sending) return false
            pending = null
            if (!valid(review)) return false
            sending = true
            return true
        }

        suspend fun confirm(review: CatalogReview): CatalogOutcome {
            if (!claim(review)) return CatalogOutcome.Expired
            var action: ReviewedCatalogAction? = null
            var verified = false
            try {
                currentCoroutineContext().ensureActive()
                val fresh = reader.restrictedTo { valid(review) }.recheck(review.detail)
                val change = fresh.change ?: return CatalogOutcome.Changed
                if (!valid(review) || change != review.change) return CatalogOutcome.Expired
                val reply = try {
                    withTimeout(if (change.enabled == null) 125_000L else 50_000L) {
                        val job = currentCoroutineContext().job
                        job.ensureActive()
                        verifyCatalog(valid(review), CatalogProblem.Access)
                        val oneUse = ReviewedCatalogAction(change) { job.isActive && valid(review) }
                        action = oneUse
                        try {
                            submit(oneUse)
                        } finally {
                            oneUse.expire()
                        }
                    }
                } catch (_: TimeoutCancellationException) {
                    currentCoroutineContext().ensureActive()
                    null
                } catch (cancelled: CancellationException) {
                    currentCoroutineContext().ensureActive()
                    null
                } catch (_: Exception) {
                    currentCoroutineContext().ensureActive()
                    null
                }
                if (action?.issued != true) return CatalogOutcome.Expired
                // Even for a lost response, make at most one independent inventory read. A failed
                // or ambiguous receipt never becomes a second request or a claim of success.
                val after = reader.restrictedTo { foreground && attached && generation == review.generation }
                val matches = after.readback(fresh, change, reply)
                if (!matches || reply == null || !accepted(reply, fresh, change, reader.owner) ||
                    !after.active() || !reader.permits(change)) return CatalogOutcome.Unknown
                verified = true
                return if (reply.flag("restartRequired") == true) CatalogOutcome.Restart else CatalogOutcome.Verified
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                return if (action?.issued == true) CatalogOutcome.Unknown else CatalogOutcome.Changed
            } finally {
                action?.expire()
                if (action?.issued == true && !verified) uncertain = true
                sending = false
            }
        }
    }
}

private fun accepted(
    reply: JSONObject,
    detail: CatalogDetail,
    change: CatalogChange,
    owner: CatalogOwner,
): Boolean {
    val expected = when (change) {
        is CatalogChange.InstallSkill -> setOf("installed")
        is CatalogChange.InstallPlugin -> setOf("installed", "enabled")
        else -> setOf(if (change.enabled == true) "enabled" else "disabled")
    }
    val success = setOf("ok", "success", "completed") + expected
    val enabled = if (change is CatalogChange.InstallPlugin) true else change.enabled
    val records = mutableListOf(reply)
    for (key in listOf("result", "detail", "plugin", "skill")) {
        if (reply.isNull(key)) continue
        val row = reply.visibleObject(key) ?: return false
        if (key == "plugin") {
            val id = when (change) {
                is CatalogChange.InstallPlugin -> change.pluginId
                is CatalogChange.TogglePlugin -> change.pluginId
                else -> return false
            }
            if (!row.agrees("id", id)) return false
        }
        if (key == "skill" && change !is CatalogChange.InstallSkill && change !is CatalogChange.ToggleSkill) return false
        records += row
    }
    if (records.none { row ->
            row.flag("ok") == true || row.flag("success") == true || row.flag("applied") == true ||
                row.raw("status")?.lowercase() in success || row.raw("state")?.lowercase() in expected ||
                change.enabled == null && row.flag("installed") == true ||
                change.enabled != null && row.flag("enabled") == enabled
        }) return false
    return records.all { row ->
        if (!owner.matches(row) || row.hasWarning() || row.hasContent("pending") || row.hasContent("code") ||
            row.hasContent("reviewToken") || !row.onlyIfReported("status", success) ||
            !row.onlyIfReported("state", expected) || !row.agrees("version", detail.activeVersion) ||
            !row.agrees("installedVersion", detail.activeVersion) || !row.agrees("author", detail.card.publisher) ||
            !row.agrees("registry", "clawhub") || row.hasContent("registryUrl") ||
            listOf("accepted", "installed").any { !row.isNull(it) && row.flag(it) != true } ||
            enabled != null && (!row.isNull("enabled") && row.flag("enabled") != enabled ||
                !row.isNull("disabled") && row.flag("disabled") != !enabled)) return@all false
        when (change) {
            is CatalogChange.InstallSkill -> row.agrees("source", "clawhub") &&
                row.agrees("installRef", change.reference) &&
                (row.isNull("ownerHandle") || handle(row.raw("ownerHandle")) == refOwner(change.reference)) &&
                (row.isNull("slug") || row.raw("slug") in setOf(change.reference, change.reference.substringAfter('/')))
            is CatalogChange.ToggleSkill -> {
                val before = detail.entry as? InstalledSkill ?: return@all false
                row.agrees("skillKey", change.key) && row.agrees("source", before.origin) &&
                    row.agrees("installRef", before.reference) &&
                    (row.isNull("ownerHandle") || before.handle != null && handle(row.raw("ownerHandle")) == before.handle)
            }
            is CatalogChange.InstallPlugin -> row.agrees("pluginId", change.pluginId) &&
                row.agrees("source", change.source) && row.agrees("catalogId", detail.entry.card.id) &&
                row.agrees("packageName", change.packageName)
            is CatalogChange.TogglePlugin -> {
                val before = detail.entry as? GatewayPlugin ?: return@all false
                row.agrees("pluginId", change.pluginId) && row.agrees("source", before.source) &&
                    row.agrees("catalogId", before.catalogId) && row.agrees("packageName", before.packageName)
            }
        }
    }
}

private suspend fun CatalogReader.readback(
    detail: CatalogDetail,
    change: CatalogChange,
    reply: JSONObject?,
): Boolean {
    val directory = if (change is CatalogChange.InstallSkill || change is CatalogChange.ToggleSkill) skills() else plugins()
    if (!directory.complete) return false
    val skills = directory.rows.filterIsInstance<InstalledSkill>()
    val plugins = directory.rows.filterIsInstance<GatewayPlugin>()
    return when (change) {
        is CatalogChange.InstallSkill -> {
            val shortSlug = change.reference.substringAfter('/')
            val installed = skills.singleOrNull { it.matchesSlug(shortSlug) } ?: return false
            val publisher = refOwner(change.reference) ?: return false
            val bound = installed.handle == publisher || installed.handle == null &&
                (reply?.raw("installRef") == change.reference || reply?.raw("slug") == change.reference)
            installed.hubSlug == shortSlug && bound && installed.card.version == change.version &&
                installed.origin in setOf("openclaw-workspace", "openclaw-managed") && installed.consistent
        }
        is CatalogChange.ToggleSkill -> {
            val before = detail.entry as? InstalledSkill ?: return false
            val after = skills.singleOrNull { it.key == change.key } ?: return false
            after.consistent && after.enabled == change.turnOn && after.origin == before.origin &&
                after.card.version == before.card.version && after.reference == before.reference &&
                after.handle == before.handle && after.card.name == before.card.name
        }
        is CatalogChange.InstallPlugin -> {
            val listing = detail.entry as? ListedPlugin ?: return false
            val after = plugins.singleOrNull { it.card.id == change.pluginId || listing.identifies(it) } ?: return false
            after.consistent && after.card.id == change.pluginId && after.installed == true && after.enabled == true &&
                after.source == change.source && after.card.version == change.version &&
                (after.catalogId == null || after.catalogId == listing.card.id) &&
                (change.source != "clawhub" || after.packageName == change.packageName) &&
                (after.card.publisher == null || after.card.publisher == detail.card.publisher)
        }
        is CatalogChange.TogglePlugin -> {
            val before = detail.entry as? GatewayPlugin ?: return false
            val after = plugins.singleOrNull { it.card.id == change.pluginId } ?: return false
            after.consistent && after.installed == true && after.enabled == change.turnOn &&
                after.source == before.source && after.origin == before.origin &&
                after.card.version == before.card.version && after.catalogId == before.catalogId &&
                after.packageName == before.packageName && after.card.publisher == before.card.publisher
        }
    }
}

package com.hqbot.android.clawcatalog

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** One reader per connection and profile. The transport cannot accept a write method here. */
internal class CatalogReader(
    val owner: CatalogOwner,
    private val current: () -> Boolean,
    private val can: (String) -> Boolean,
    private val binding: CatalogBinding = CatalogBinding(),
    private val rpc: suspend (String, JSONObject) -> JSONObject,
) {
    fun active(): Boolean = owner.valid && current()

    fun permits(read: CatalogRead): Boolean = active() && can(read.method)

    fun permits(change: CatalogChange): Boolean = active() && owner.knownAgent && !owner.readOnly &&
        can(change.operation.method) && change.reads.all(::permits)

    fun restrictedTo(valid: () -> Boolean): CatalogReader =
        CatalogReader(owner, { active() && valid() }, can, binding, rpc)

    fun owns(detail: CatalogDetail): Boolean = detail.binding === binding

    fun sections(route: String): List<CatalogSection> =
        CatalogSection.entries.filter { it.route == route && permits(it.read) }

    suspend fun read(method: CatalogRead, params: JSONObject = JSONObject()): JSONObject {
        currentCoroutineContext().ensureActive()
        verifyCatalog(permits(method), CatalogProblem.Access)
        val result = try {
            withTimeout(30_000L) {
                verifyCatalog(permits(method), CatalogProblem.Access)
                rpc(method.method, params)
            }
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            throw CatalogFailure(CatalogProblem.TimedOut)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: CatalogFailure) {
            throw failure
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            throw CatalogFailure(if (permits(method)) CatalogProblem.Failed else CatalogProblem.Access)
        }
        currentCoroutineContext().ensureActive()
        verifyCatalog(permits(method) && owner.matches(result), CatalogProblem.Access)
        verifyCatalog(!result.hiddenRecord(), CatalogProblem.Private)
        verifyCatalog(!result.hasContent("error") && !result.hasContent("errors") &&
            (result.isNull("ok") || result.flag("ok") == true) &&
            (result.isNull("success") || result.flag("success") == true), CatalogProblem.Failed)
        return result
    }

    suspend fun <T> optional(method: CatalogRead, block: suspend () -> T): T? {
        if (!permits(method)) return null
        return try {
            block()
        } catch (failure: CatalogFailure) {
            if (failure.problem == CatalogProblem.Access) throw failure
            null
        }
    }

    suspend fun directory(section: CatalogSection, query: CatalogQuery = CatalogQuery()): CatalogDirectory {
        verifyCatalog(permits(section.read), CatalogProblem.Access)
        val page = when (section) {
            CatalogSection.Skills -> {
                val inventory = skills()
                val health = optional(CatalogRead.Health) { curatorSummary(read(CatalogRead.Health)) }
                inventory.copy(note = inventory.note ?: health)
            }
            CatalogSection.ClawHub -> searchSkills(query)
            CatalogSection.Plugins -> plugins()
            CatalogSection.Catalog -> {
                val result = browsePlugins(query)
                if (query.cursor != null || result.categories.isNotEmpty()) result
                else result.copy(categories = optional(CatalogRead.Categories) {
                    pluginCategories(read(CatalogRead.Categories))
                }.orEmpty())
            }
            CatalogSection.Library -> library(query.scope)
            CatalogSection.Tools -> toolDirectory()
        }
        verifyCatalog(permits(section.read), CatalogProblem.Access)
        return page
    }

    suspend fun detail(entry: CatalogEntry, version: String? = null): CatalogDetail {
        verifyCatalog(active(), CatalogProblem.Access)
        val result = when (entry) {
            is InstalledSkill -> installedSkillDetail(entry)
            is HubSkill -> hubDetail(entry, version)
            is GatewayPlugin -> gatewayPluginDetail(entry)
            is ListedPlugin -> listedPluginDetail(entry)
            is LibrarySkill -> libraryDetail(entry)
            is CatalogTool -> toolDetail(entry)
        }
        verifyCatalog(active(), CatalogProblem.Access)
        return result.copy(binding = binding)
    }

    // Repeat the exact search page, including its collection, category and cursor. Matching by
    // name, slug alone or list position would allow a different publisher to replace this item.
    suspend fun recheck(reviewed: CatalogDetail): CatalogDetail {
        verifyCatalog(owns(reviewed), CatalogProblem.Access)
        val entry = reviewed.entry
        val page = when (entry) {
            is HubSkill -> searchSkills(entry.query)
            is ListedPlugin -> browsePlugins(entry.query)
            is InstalledSkill, is GatewayPlugin -> null // detail() itself fetches the current inventory.
            else -> throw CatalogFailure(CatalogProblem.Access)
        }
        if (page != null) {
            verifyCatalog(page.mutationsAllowed &&
                page.rows.singleOrNull { it.card.id == entry.card.id } == entry, CatalogProblem.Changed)
        }
        val fresh = detail(entry, reviewed.activeVersion)
        verifyCatalog(fresh == reviewed && fresh.change != null, CatalogProblem.Changed)
        return fresh
    }

    suspend fun document(detail: CatalogDetail, panel: CatalogPanel): String {
        verifyCatalog(active() && owns(detail), CatalogProblem.Access)
        verifyCatalog(detail.panels.any { it === panel }, CatalogProblem.Changed)
        return when (panel) {
            is CatalogPanel.Article -> panel.text
            CatalogPanel.SkillCard -> {
                val skill = detail.entry as? InstalledSkill ?: throw CatalogFailure(CatalogProblem.Changed)
                verifyCatalog(skill.hasCard && skill.key != null)
                val response = read(CatalogRead.SkillCard, owner.agentParams().put("skillKey", skill.key))
                verifyCatalog(response.agrees("skillKey", skill.key) && response.agrees("version", skill.card.version),
                    CatalogProblem.Changed)
                response.documentText("content") ?: throw CatalogFailure(CatalogProblem.NoDocument)
            }
            is CatalogPanel.BundledSkill -> {
                val plugin = detail.entry as? GatewayPlugin ?: throw CatalogFailure(CatalogProblem.Changed)
                verifyCatalog(plugin.installed == true && safeKey(panel.skill) != null)
                val response = read(CatalogRead.BundledSkill, JSONObject().put("source", "installed")
                    .put("pluginId", plugin.card.id).put("skillName", panel.skill))
                verifyCatalog(response.agrees("pluginId", plugin.card.id) && response.agrees("skillName", panel.skill) &&
                    response.agrees("source", "installed"), CatalogProblem.Changed)
                val documents = response.records("files", 64).mapNotNull { file ->
                    // Do not expose support files, paths, machine instructions or executable content.
                    if (!file.isNull("executable") && file.flag("executable") != false ||
                        !file.raw("path").equals("SKILL.md", true) || !owner.matches(file)) null
                    else file.documentText("content")
                }
                documents.singleOrNull() ?: throw CatalogFailure(CatalogProblem.NoDocument)
            }
            is CatalogPanel.ListPanel -> throw CatalogFailure(CatalogProblem.NoDocument)
        }
    }
}

internal const val MAX_DOCUMENT = 24_000

internal fun parseDirectory(
    result: JSONObject,
    field: String,
    owner: CatalogOwner,
    inventory: Boolean = false,
    parse: (JSONObject) -> CatalogEntry?,
): CatalogDirectory {
    val raw = result.records(field)
    val items = raw.mapNotNull { row ->
        verifyCatalog(owner.matches(row), CatalogProblem.Access)
        if (!row.hiddenRecord()) parse(row) else null
    }
    // A duplicate ID cannot be targeted, even if one of the two rows looks usable.
    val counts = items.groupingBy { it.card.id.lowercase() }.eachCount()
    val unique = items.filter { counts[it.card.id.lowercase()] == 1 }
    val full = unique.size == raw.size && (!inventory || result.completeInventory() &&
        (result.isNull("total") || (result.opt("total") as? Number)?.toLong() == raw.size.toLong()))
    return CatalogDirectory(
        rows = unique,
        complete = full,
        mutationsAllowed = full && !result.hasWarning(),
        note = when {
            result.hasContent("remoteError") -> "The remote catalog is unavailable. These results are for reference only."
            result.flag("mutationAllowed") == false -> "The gateway has turned off changes."
            !full -> "Some entries are incomplete or have conflicting identities. Changes are unavailable."
            result.hasWarning() -> "The gateway reported a warning. Changes are unavailable."
            else -> null
        },
    )
}

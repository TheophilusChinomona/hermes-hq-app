package com.hqbot.android.modelpolicies

import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.*

@Composable
internal fun MenuEditor(edit: MenuPolicy, catalog: Catalog, writable: Boolean, position: EditorPosition, set: (MenuPolicy) -> Unit) {
    val menus = edit.menus
    val current = catalog.providers.find { it.id == position.selected } ?: catalog.providers.firstOrNull()
    if (current == null) {
        Hint("No provider catalog is available. Connect a provider in Models and reload.")
        return
    }
    Hint("These labels and lists sync across this gateway. They never change request IDs, credentials or the model in an existing chat.")
    val id = current.id
    val off = menus.providerHidden(id)
    var naming by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    val extra = menus.extra[providerKey(id)].orEmpty()
    val ids = (current.models + extra).distinct()
    val matching = ids.filter { model ->
        "$model ${menus.modelName(id, model).orEmpty()}".contains(position.query.trim(), ignoreCase = true)
    }
    Group("Provider") {
        Option("Provider to customize", id, catalog.providers.map { it.id }, display = { slug ->
            val label = menus.providerName(slug) ?: catalog.providers.find { it.id == slug }?.name ?: slug
            if (label == slug) slug else "$label · $slug"
        }) { position.selected = it; position.query = ""; position.limit = 20 }
        if (writable) {
            SettingRow("Provider label", menus.providerName(id) ?: current.name) { naming = "" }
            ToggleRow("Show provider", !off, "Keep individual model choices when hidden.") {
                set(edit.show(id, listOf("*"), it))
            }
        } else SettingRow(if (off) "Hidden provider" else "Visible provider", menus.providerName(id) ?: current.name)
    }
    if (off) Hint("Turn the provider back on to offer its models again. Your current selection stays visible.")
    if (!off) {
        Group("Models") {
            Field("Filter model IDs or labels", position.query) { position.query = it; position.limit = 20 }
            if (matching.isEmpty()) Hint("No matching models. Clear the filter or add an ID.")
            if (writable && matching.isNotEmpty()) {
                Action("Show all ${matching.size} matches") { set(edit.show(id, matching, true)) }
                Action("Hide all ${matching.size} matches") { set(edit.show(id, matching, false)) }
            }
            if (writable && !id.equals("moa", true)) Action("Add model ID") { adding = true }
            if (id.equals("moa", true)) Hint("Create new presets in Mixture of Agents.")
            matching.take(position.limit).forEach { model ->
                key(id, model) {
                    HorizontalDivider()
                    val visible = !menus.modelHidden(id, model)
                    val alias = menus.modelName(id, model)
                    if (writable) {
                        ToggleRow("Show ${alias ?: model}", visible, if (alias == null) "" else model) {
                            set(edit.show(id, listOf(model), it))
                        }
                        Action("Rename $model") { naming = model }
                        if (model in extra) Action("Remove added ID $model", danger = true) { set(edit.remove(id, model)) }
                    } else SettingRow(alias ?: model, "$model · ${if (visible) "Shown" else "Hidden"}")
                }
            }
            if (matching.size > position.limit) Action("Show more · ${matching.size - position.limit} remaining") { position.limit += 20 }
        }
    }
    naming?.let { model ->
        val item = model.takeIf { it.isNotBlank() }
        val original = if (item == null) menus.providerName(id) else menus.modelName(id, item)
        AskText(if (item == null) "Rename $id" else "Rename $item", "Display name", "Use name",
            initial = original.orEmpty(), hint = "Leave blank to restore the original name.", dismiss = { naming = null }) {
            set(edit.rename(id, item, it))
        }
    }
    if (adding) AskText("Add to ${current.name}", "Model ID", "Add model", limit = 256,
        hint = "Enter an ID already supported by this provider. HQ won’t check it by running a model.",
        dismiss = { adding = false }) {
        set(edit.add(current, it))
        position.query = it
        position.limit = 20
    }
}

@Composable
internal fun TileEditor(
    old: TilePolicy, edit: TilePolicy, catalog: Catalog, byProfile: Map<String, Catalog>,
    writable: Boolean, set: (TilePolicy) -> Unit,
) {
    val prefs = edit.prefs
    val jobs = old.jobs
    val ready = jobs.count { !it.completed && !it.paused }
    val paused = jobs.count { !it.completed && it.paused }
    val mode = edit.pause
    val enableModels = writable && mode == null
    Hint("These defaults are shared across Bots. Individual Tile choices and manually assigned job models stay in place.")
    Group("Scheduled updates") {
        SettingRow("$ready active · $paused paused", "${jobs.count { it.script }} script only · ${jobs.count { it.completed }} completed")
        if (old.unavailable.isNotEmpty()) {
            Hint("Some schedules are unavailable. They will be skipped.")
            old.unavailable.forEach { Hint(it.description) }
        }
        if (jobs.isEmpty() && old.unavailable.isEmpty()) Hint("No scheduled Tiles are linked. Save defaults for future Tile jobs.")
        if (writable && jobs.isNotEmpty()) {
            if (mode != null) {
                Notice(if (mode) "Pending · Pause all active Tile updates" else "Pending · Resume all paused Tile updates")
                Action("Cancel schedule change") { set(old) }
            } else {
                Action("Pause all Tile updates ($ready)", enabled = ready > 0 && edit == old) { set(old.copy(pause = true)) }
                Action("Resume all Tile updates ($paused)", enabled = paused > 0 && edit == old) { set(old.copy(pause = false)) }
                if (edit != old) Hint("Save or discard the model changes before changing schedules.")
            }
        }
    }
    Group("Gateway defaults") {
        if (enableModels) {
            PickRow("Default model", prefs.primary ?: Pick.Empty, catalog, "Each Bot’s own") {
                set(edit.copy(prefs = prefs.copy(primary = it.takeUnless { p -> p.empty })))
            }
            PickRow("Fallback model", prefs.fallback ?: Pick.Empty, catalog, "Each Bot’s own") {
                set(edit.copy(prefs = prefs.copy(fallback = it.takeUnless { p -> p.empty })))
            }
            if (prefs.primary != null && sameTile(prefs.primary, prefs.fallback)) Notice("Choose a different fallback model.", true)
        } else {
            SettingRow("Default model", prefs.primary?.title ?: "Each Bot’s own")
            SettingRow("Fallback model", prefs.fallback?.title ?: "Each Bot’s own")
        }
        Hint("A separate fallback applies only to jobs with a selected model on schedulers that support it. Other jobs follow their Bot’s settings.")
        if (enableModels && edit == old && jobs.any { planTile(it, prefs, prefs).needed }) {
            Action("Apply saved choices to linked jobs") { set(edit.copy(reconcile = true)) }
        }
    }
    for (job in jobs) {
        key(job.key) {
            Group(job.link.description) {
                SettingRow("${job.status} · ${job.link.jobId}", when {
                    job.script -> "Script only"
                    else -> "Current model · ${job.model?.title ?: "Bot default"}"
                })
                if (job.chain.isNotEmpty()) Hint("Current fallbacks · ${job.chain.joinToString(" → ") { it.title }}")
                if (!job.completed && !job.script) {
                    val choice = prefs.overrides[job.key]
                    when {
                        job.customEndpoint -> Hint("This job uses a custom connection. Keep its model in Jobs.")
                        enableModels -> {
                            val ownerCatalog = byProfile[job.link.profile] ?: Catalog()
                            if (ownerCatalog.providers.isEmpty()) Hint("This Bot’s model list is unavailable. Reload or enter the original IDs.")
                            PickRow("Model for this job", choice ?: Pick.Empty, ownerCatalog, "Follow Tile defaults") { pick ->
                                set(edit.copy(prefs = prefs.overrideFor(job.key, pick.takeUnless { it.empty })))
                            }
                            val applied = old.prefs.applied[job.key]
                            if (job.model != null && (applied == null || !sameTile(job.model, applied.pick))) {
                                Hint("A manual job model is set. An explicit override replaces it for every Tile using this job.")
                            }
                            if (!job.supportsFallback) Hint("This scheduler does not advertise per-job fallbacks.")
                            if (edit != old) Hint(planTile(job, old.prefs, prefs).detail)
                        }
                        else -> SettingRow("Job override", choice?.title ?: "Follow Tile defaults")
                    }
                }
            }
        }
    }
}

package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import org.json.JSONObject

internal data class VaultSource(
    val name: String, val title: String, val enabled: Boolean, val installed: Boolean, val needsUnlock: Boolean,
    val unlocked: Boolean, val editable: Boolean,
) {
    val status get() = when {
        name == "local" -> "On this gateway"
        !installed -> "Not installed"
        !enabled -> "Off"
        needsUnlock && !unlocked -> "Locked"
        needsUnlock -> "Unlocked"
        else -> "Enabled"
    }
}
internal data class VaultRow(
    val id: String, val backend: String, val kind: String, val label: String, val method: String, val otp: Boolean,
    val origin: String, val allowed: List<String>, val editable: Boolean,
    val originsValid: Boolean = true, val revision: Long? = null,
)
internal data class VaultView(val sources: List<VaultSource>, val items: List<VaultRow>, val canAdd: Boolean = true)
private fun vaultName(value: String) = Regex("[a-zA-Z0-9_-]{1,64}").matches(value)

// Revisions must survive the JavaScript gateway without rounding or truncation.
internal fun vaultRevision(value: Any?): Long? = when (value) {
    is Int -> value.toLong()
    is Long -> value
    else -> null
}?.takeIf { it in 0..9_007_199_254_740_991L }

internal fun vaultSources(value: JSONObject): List<VaultSource> {
    val rows = value.rows("sources", true)
    return rows.mapNotNull { item ->
        val name = item.id("name").takeIf(::vaultName) ?: return@mapNotNull null
        VaultSource(name, item.text("display_name", 160).ifEmpty { human(name) }, item.flag("enabled"),
            item.flag("installed"), item.flag("needs_unlock"), item.flag("unlocked"),
            name != "local" && value.editable() && item.editable() && rows.count { it.id("name") == name } == 1)
    }.distinctBy { it.name }
}

/** Only these non-secret metadata fields survive a read. In particular, never
 * project identifiers, secret objects, OTP seeds, card numbers or previews. */
internal fun vaultRows(value: JSONObject, sources: List<VaultSource>): List<VaultRow> {
    val rows = value.rows("items", true)
    return rows.mapNotNull { item ->
        val id = item.id("id")
        val backend = if (!item.has("backend")) "local" else item.id("backend")
        val kind = item.id("kind")
        if (item.opt("id") !is String || id.isBlank() || id.length > 512 || !vaultName(backend) || !vaultName(kind)) return@mapNotNull null
        val source = sources.singleOrNull { it.name == backend }
        if (source == null && backend != "local" || source != null && (!source.enabled || source.needsUnlock && !source.unlocked)) return@mapNotNull null
        val method = item.text("identifier_type").takeIf { it in listOf("username", "email", "phone") }.orEmpty()
        val rawOrigin = item.raw("origin")
        val origin = websiteOrigin(rawOrigin).orEmpty()
        val revision = vaultRevision(item.opt("revision"))
        VaultRow(id, backend, kind, item.text("label", 120).ifEmpty { "Untitled" }, method, item.flag("has_otp"),
            origin, item.strings("allowed_origins").mapNotNull(::websiteOrigin).distinct(),
            backend == "local" && value.editable() && item.editable() && rows.count { it.id("id") == id } == 1 &&
                (rawOrigin.isBlank() || origin.isNotEmpty()) && (!item.has("revision") || revision != null),
            item.isNull("allowed_origins") || item.optJSONArray("allowed_origins")?.let { entries ->
                (0 until entries.length()).all { index ->
                    (entries.opt(index) as? String)?.let(::websiteOrigin) != null
                }
            } == true,
            revision)
    }.distinctBy { it.backend to it.id }.sortedBy { it.label.lowercase() }
}
internal suspend fun ServiceGateway.sources() = vaultSources(rpc("vault.sources"))
internal suspend fun ServiceGateway.vault(): VaultView {
    val managers = sources()
    val response = rpc("vault.list").accepted()
    val local = managers.singleOrNull { it.name == "local" }
    return VaultView(managers, vaultRows(response, managers),
        response.editable() && (local == null || local.installed && local.enabled && (!local.needsUnlock || local.unlocked)))
}
internal suspend fun ServiceGateway.editVaultItem(before: VaultView, row: VaultRow, label: String?) {
    insist(mayAddItem && row.editable && row.backend == "local" && before.items.singleOrNull { it.id == row.id } == row && vault() == before, CHANGED)
    if (label == null) {
        insist(rpc("vault.remove", obj("id" to row.id)).accepted().flag("removed"), UNCONFIRMED)
        insist(vault().items.none { it.backend == "local" && it.id == row.id }, UNCONFIRMED)
    } else {
        insist(usableLabel(label) && label != row.label, "Choose a label that contains no private data.")
        val result = rpc("vault.update", obj("id" to row.id, "label" to label,
            "expected_revision" to row.revision)).accepted()
        insist(result.id("id") == row.id, UNCONFIRMED)
        val saved = vault().items.singleOrNull { it.id == row.id } ?: problem(UNCONFIRMED)
        insist(saved == row.copy(label = label, revision = saved.revision) &&
            (row.revision == null || saved.revision != null && saved.revision > row.revision), UNCONFIRMED)
    }
}
internal fun usableLabel(value: String) = safeId(value) && value.length <= 120 &&
    !value.contains(Regex("(?:\\d[ -]?){12,}")) && '@' !in value && publicText(value, 120) == value
internal suspend fun ServiceGateway.editSource(row: VaultSource, action: String, password: String? = null) {
    insist(row.name != "local" && row.editable && sources().singleOrNull { it.name == row.name } == row, CHANGED)
    val params = obj("name" to row.name)
    val verify: (VaultSource) -> Boolean
    when (action) {
        "enable", "disable" -> {
            val enable = action == "enable"
            insist(enable != row.enabled && (!enable || row.installed), CHANGED)
            val answer = rpc("vault.source.set", params.put("enabled", enable))
            insist(answer.id("name") == row.name && answer.opt("enabled") == enable, UNCONFIRMED)
            verify = { it.enabled == enable }
        }
        "lock" -> {
            insist(row.needsUnlock && row.unlocked, CHANGED)
            insist(rpc("vault.lock", params).flag("locked"), UNCONFIRMED)
            verify = { !it.unlocked }
        }
        "unlock" -> {
            insist(!demo && row.installed && row.needsUnlock && row.enabled && !row.unlocked &&
                password != null && safeCredential(password), "Review this password source before unlocking it.")
            val result = rpc("vault.unlock", params.put("password", password))
            insist(result.id("name") == row.name && result.flag("unlocked"), "The password manager remains locked.")
            verify = { it.enabled && it.unlocked }
        }
        else -> problem(CHANGED)
    }
    insist(sources().singleOrNull { it.name == row.name }?.let(verify) == true, UNCONFIRMED)
}

private val vaultFilters = listOf("Items", "Logins", "Payment", "Addresses", "Sources", "Keys")
@Composable
internal fun Passwords(ui: ServiceUi) {
    val filter = ui.page.choice("section", vaultFilters)
    if (filter == "Sources") {
        PasswordSources(ui)
        return
    }
    if (filter == "Keys") {
        EnvironmentKeys(ui, vaultTabs = true)
        return
    }
    val data = readService(ui) { vault() }
    val view = data.value
    val kind = mapOf("Logins" to "login", "Payment" to "payment", "Addresses" to "address")[filter]
    val visible = view?.items.orEmpty().filter {
        (kind == null || it.kind == kind) && matches(ui.page.query, it.label, it.origin, it.kind, it.backend)
    }
    ServiceList(ui, "Search labels and websites", controls = { VaultTabs(ui) }) {
        feedback(data, "Checking password sources…")
        if (view != null) {
            if (view.canAdd && ui.gateway.mayAddItem && ui.page.query.isBlank()) item {
                ServiceRow("Add item", "Save a login, address or payment card for one website", Icons.Outlined.Add) {
                    ui.open("Add item") { VaultEditor(it, view, kind) }
                }
            }
            item { Hint("This list shows labels and website access. Saved details stay in their manager.") }
            entries("For @${ui.bot} · ${visible.size}", visible) { row ->
                val source = view.sources.singleOrNull { it.name == row.backend }
                ServiceRow(row.label, details(row.origin, source?.title ?: human(row.backend)), Icons.Outlined.Lock,
                    details(human(row.kind), if (row.otp) "One-time code available" else null)) {
                    ui.open(row.label) { VaultDetail(it, view, row) }
                }
            }
            if (visible.isEmpty()) item { Hint("No matching items from unlocked sources. Check Sources for manager access.") }
            if (ui.page.query.isEmpty()) section("Access") {
                ServiceRow("Password managers", "Enable sources or lock access.", Icons.Outlined.Security) { ui.page.choices["section"] = "Sources" }
                ServiceRow("Environment keys", "Manage API keys without displaying saved values.", Icons.Outlined.Key) {
                    ui.open("Environment keys") { EnvironmentKeys(it) }
                }
            }
        }
    }
}
@Composable
internal fun VaultTabs(ui: ServiceUi) = Filters(ui, vaultFilters)

@Composable
private fun VaultDetail(ui: ServiceUi, view: VaultView, row: VaultRow) {
    var name by remember { mutableStateOf(row.label) }
    val label = name.trim()
    ProtectEdits(ui, label != row.label) { name = row.label }
    ServiceList(ui, refresh = false) {
        section("Item") {
            ServiceRow(row.label, details(human(row.kind), human(row.method), if (row.otp) "One-time code available" else null), Icons.Outlined.Lock)
            ServiceRow("Manager", view.sources.singleOrNull { it.name == row.backend }?.title ?: human(row.backend))
            if (row.origin.isNotEmpty()) ServiceRow("Website", row.origin)
            if (!row.editable) Hint("Edit this item directly in its password manager.")
        }
        entries("Allowed websites", row.allowed) { origin -> ServiceRow(origin, icon = Icons.Outlined.Language) }
        if (row.editable) section("Manage on the gateway") {
            Field("Label", name, hint = "Keep passwords and account details out of this label.", limit = 120) { name = it }
            Action("Save label", enabled = usableLabel(label) && label != row.label) {
                ui.confirm("Rename ${row.label}?", "Use “$label” on @${ui.bot}’s gateway. The website and stored details stay unchanged.", "Rename") {
                    ui.gateway.editVaultItem(view, row, label)
                    ui.done("Saved the label.", back = true)
                }
            }
            ServiceRow("Delete item", icon = Icons.Outlined.DeleteOutline, danger = true) {
                ui.confirm("Delete ${row.label}?", "Permanently delete this item from @${ui.bot}’s gateway vault. You can’t undo this.", "Delete", true) {
                    ui.gateway.editVaultItem(view, row, null)
                    ui.done("Item deleted.", back = true)
                }
            }
        }
    }
}

@Composable
private fun PasswordSources(ui: ServiceUi) {
    val data = readService(ui) { sources() }
    val rows = data.value.orEmpty().filter { matches(ui.page.query, it.title, it.name, it.status) }
    ServiceList(ui, "Search password managers", controls = { VaultTabs(ui) }) {
        feedback(data)
        entries("Sources on @${ui.bot}", rows) { row ->
            ServiceRow(row.title, row.status, Icons.Outlined.Security)
            if (row.editable) {
                SwitchRow("Allow access", row.enabled, "Use this manager for @${ui.bot}.",
                    !data.loading && data.error.isEmpty() && (row.installed || row.enabled)) { on ->
                    val verb = if (on) "Enable" else "Disable"
                    ui.confirm("$verb ${row.title}?", if (on) "Make this source available to @${ui.bot} on the gateway."
                        else "Stop using this source for @${ui.bot}. Items remain in the manager.", verb, !on) {
                        ui.gateway.editSource(row, if (on) "enable" else "disable")
                        ui.done("Source access updated.")
                    }
                }
                if (row.needsUnlock && row.enabled && row.installed) {
                    if (row.unlocked) ServiceRow("Lock manager", icon = Icons.Outlined.Lock) {
                        ui.confirm("Lock ${row.title}?", "Items from this manager will be unavailable to @${ui.bot} until it’s unlocked again.", "Lock") {
                            ui.gateway.editSource(row, "lock")
                            ui.done("Manager locked.")
                        }
                    } else if (!ui.demo) ServiceRow("Unlock manager", icon = Icons.Outlined.LockOpen) {
                        ui.secrets("Unlock ${row.title}?", "Send the password once to the connected gateway to unlock this source for @${ui.bot}.",
                            listOf(SecretField("unlock", "Manager password")), "Unlock") {
                            ui.gateway.editSource(row, "unlock", it.getValue("unlock"))
                            ui.done("Manager unlocked.")
                        }
                    }
                }
            }
        }
        if (rows.isEmpty() && data.value != null) item { Hint("No matching password managers.") }
        if (!ui.demo) section("Gateway integration") {
            ServiceRow("1Password", "Check which vaults the gateway can access.", Icons.Outlined.Key) {
                ui.open("1Password") { OnePassword(it) }
            }
        }
    }
}

package com.hqbot.android.services

import androidx.compose.runtime.*

/** Only the website and public label are edited on the page. Sensitive fields
 * belong to a separate, non-saved dialog with its own explicit Save button. */
@Composable
internal fun VaultEditor(ui: ServiceUi, before: VaultView, chosen: String?) {
    val initial = VaultKind.entries.firstOrNull { it.wire == chosen } ?: VaultKind.Login
    var kind by remember { mutableStateOf(initial) }
    var name by remember { mutableStateOf("") }
    var site by remember { mutableStateOf("") }
    val demo = ui.demo
    val label = if (demo) "Studio " + kind.title.lowercase() else name.trim()
    val origin = if (demo) "https://studio.example.test" else vaultWebsite(site).orEmpty()
    val issue = WebsiteRecord(kind, label, origin).problemWith(before)
    ProtectEdits(ui, !demo && (name.isNotBlank() || site.isNotBlank())) { name = ""; site = "" }
    ServiceList(ui, refresh = false) {
        section("Gateway vault · @" + ui.bot) {
            MenuRow("Type", kind.title, VaultKind.entries.map { it.title }) { option ->
                kind = VaultKind.entries.first { it.title == option }
            }
            if (demo) {
                ServiceRow("Label", label)
                ServiceRow("Website", origin)
                Hint("The sample uses fictional labels and websites. No private details are collected.")
            } else {
                Field("Label", name, hint = "Use a public nickname. Leave private details out.", limit = 120) { name = it }
                Field("Website", site, hint = "Use an address like https://store.example.com", limit = 2048) { site = it }
                if (origin.isNotBlank()) ServiceRow("Allowed website", origin)
                if (name.isNotBlank() && site.isNotBlank() && issue != null) Hint(issue, true)
            }
            Hint("This item is limited to the exact website shown. It won’t be added to your conversation.")
            if (demo && issue != null) Hint(issue)
            Action(if (demo) "Review sample" else "Enter details", enabled = issue == null && ui.gateway.mayAddItem) {
                val record = WebsiteRecord(kind, label, origin)
                val title = "Save " + kind.title.lowercase() + "?"
                val where = "Save “" + label + "” to @" + ui.bot + "’s gateway vault for " + origin + " only."
                suspend fun save(values: Map<String, String>) {
                    record.save(ui.gateway, before, values)
                    ui.done("Saved “" + label + "” for " + origin + ".", back = true)
                }
                if (demo) ui.confirm(title, where, "Save sample") { save(emptyMap()) }
                else ui.secrets(title, where + " Your gateway receives the fields below.", kind.fields, "Save to vault", ::save)
            }
        }
    }
}

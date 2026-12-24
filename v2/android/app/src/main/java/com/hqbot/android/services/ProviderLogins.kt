package com.hqbot.android.services

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

@Composable
internal fun ProviderLogins(ui: ServiceUi, standalone: Boolean = false) {
    val data = readService(ui) { oauth() }
    val rows = data.value.orEmpty().filter { matches(ui.page.query, it.name, it.id, it.status, it.detail) }
        .sortedWith(compareByDescending<SignInProvider> { it.connected }.thenBy { it.name })
    ServiceList(ui, "Search provider sign-ins", controls = { if (!standalone) ProviderTabs(ui) }) {
        feedback(data, "Checking sign-ins…")
        entries("Provider accounts", rows) { row ->
            ServiceRow(row.name, row.detail, Icons.Outlined.AccountCircle, row.status) {
                ui.open(row.name) { LoginDetail(it, row.id) }
            }
        }
        if (data.value != null && rows.isEmpty()) item { Hint("No matching sign-ins. Some providers use an API key instead.") }
    }
}

private suspend fun ServiceGateway.finishSignIn(
    row: SignInProvider, session: ProviderSession, code: String?,
): ProviderSession? {
    session.check()
    insist(!demo && providerId(row.id))
    val path = "$OAUTH/${segment(row.id)}"
    val result = if (code == null) request("$path/poll/${segment(session.id)}") else {
        insist(row.flow != "device_code" && safeCredential(code), "Check the sign-in code.")
        request("$path/submit", "POST", obj("session_id" to session.id, "code" to code.trim()))
    }
    insist(!result.has("session_id") || result.id("session_id") == session.id, CHANGED)
    val status = result.text("status").lowercase()
    if (status == "pending") {
        val next = result.raw("auth_url")
        if (next.isEmpty()) return session
        insist(httpsLink(next) != null, "The provider returned an invalid sign-in link.")
        return ProviderSession(session.id, next, session.code, session.expires)
    }
    insist(status in listOf("approved", "ok") || status.isEmpty() && result.flag("ok"),
        "The provider didn’t approve sign-in. Cancel it and start again.")
    insist(oauth().singleOrNull { it.id == row.id }?.connected == true, "Sign-in ended. Refresh to verify the provider account.")
    return null
}

@Composable
private fun LoginDetail(ui: ServiceUi, id: String) {
    val data = readService(ui, id) { oauth().singleOrNull { it.id == id } ?: problem("This provider is no longer listed.") }
    val row = data.value
    var pending by remember { mutableStateOf<ProviderSession?>(null) }
    var showCode by remember { mutableStateOf(false) }
    val session = pending
    val path = "$OAUTH/${segment(id)}"
    if (showCode && session != null) AlertDialog(
        onDismissRequest = { showCode = false },
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text("One-time device code") },
        text = { Text("${session.code}\n\nEnter this code only on the provider’s sign-in page. Don’t share it with anyone.") },
        confirmButton = { TextButton(onClick = { showCode = false }) { Text("Done") } },
    )
    ServiceList(ui, refresh = session == null) {
        feedback(data, "Checking account…")
        if (row != null) {
            val enabled = row.editable && data.error.isEmpty() && !data.loading
            section("Provider") {
                ServiceRow(row.name, row.detail, Icons.Outlined.AccountCircle, row.status)
                if (row.hint.isNotBlank()) Hint(row.hint)
                if (row.manage.isNotEmpty() && !ui.demo && session == null) ServiceRow("Provider website", icon = Icons.Outlined.OpenInNew) {
                    ui.website(row.manage)
                }
            }
            if (session != null) section("Finish sign-in") {
                suspend fun check(code: String? = null) {
                    val next = ui.gateway.finishSignIn(row, session, code)
                    pending = next
                    if (next == null) ui.done("Signed in to ${row.name}.")
                    else ui.notify("Waiting for approval. Complete sign-in, then check again.")
                }
                if (session.url.isNotEmpty()) ServiceRow("Open sign-in page", "Return here after approval.", Icons.Outlined.OpenInNew) {
                    if (session.expires <= System.currentTimeMillis()) ui.notify("The sign-in expired. Cancel it and start again.", true)
                    else ui.website(session.url, "Sign in to ${row.name}?")
                } else Hint("Check sign-in to see whether the gateway has a link ready.")
                if (session.code.isNotEmpty()) ServiceRow("View one-time device code", icon = Icons.Outlined.Lock) {
                    if (session.expires > System.currentTimeMillis()) showCode = true else ui.notify("This device code expired.", true)
                }
                if (row.flow != "device_code") ServiceRow("Enter authorization code", "Use this if the provider asks you to copy a code or callback link.") {
                    ui.secrets("Complete sign-in?", "Submit this code to @${ui.bot}’s gateway for ${row.name}.",
                        listOf(SecretField("code", "Authorization code or callback URL")), "Submit") { check(it.getValue("code")) }
                }
                Action("Check sign-in") { ui.runTask("Checking sign-in…") { check() } }
                ServiceRow("Cancel sign-in", "Leaving this screen lets the pending request expire.", danger = true) {
                    ui.confirm("Cancel sign-in?", "End this sign-in session on @${ui.bot}’s gateway.", "Cancel sign-in", true) {
                        ui.gateway.request("$OAUTH/sessions/${segment(session.id)}", "DELETE").accepted()
                        pending = null
                        ui.done("Sign-in canceled.")
                    }
                }
            } else section("Manage") {
                when {
                    row.inherited -> Hint("This Bot inherits sign-in from the default Bot. Review it there.")
                    !row.editable -> Hint("This provider’s sign-in is managed by the gateway.")
                    row.connected && row.disconnect -> {
                        fun end(revoke: Boolean) {
                            val verb = if (revoke) "Disconnect" else "Sign out"
                            val effect = if (revoke) "Ask the provider to revoke this grant. Other Bots or apps using it may lose access."
                                else "Remove the sign-in from Hermes. Bots that inherit it may lose access."
                            ui.confirm(if (revoke) "Disconnect ${row.name}?" else "Sign out of ${row.name}?", "@${ui.bot}\n\n$effect", verb, true) {
                                ui.gateway.checkProvider(row)
                                insist(!revoke || row.split)
                                val mode = if (revoke) "disconnect" else "sign_out"
                                val result = ui.gateway.request(path + query("mode" to mode, "sub" to row.sub), "DELETE").accepted(true)
                                insist(!result.has("provider") || result.id("provider") == id, UNCONFIRMED)
                                val after = ui.gateway.oauth().singleOrNull { it.id == id }
                                insist(after == null || !after.connected || after.inherited ||
                                    row.sub.isNotEmpty() && after.sub != row.sub, UNCONFIRMED)
                                ui.done(when {
                                    !revoke -> "Signed out of Hermes."
                                    result.flag("revoked") -> "Provider disconnected."
                                    else -> "Signed out. Review the grant on the provider’s website to finish revoking it."
                                })
                            }
                        }
                        ServiceRow("Sign out", "Remove this account from Hermes.", Icons.Outlined.AccountCircle, danger = true, enabled = enabled) { end(false) }
                        if (row.split) ServiceRow("Disconnect", "Also revoke the provider grant.", Icons.Outlined.LinkOff, danger = true,
                            enabled = enabled) { end(true) }
                    }
                    row.connected -> Hint("Manage this sign-in with the provider or on the gateway host.")
                    ui.demo -> Hint("Provider sign-in is unavailable in the offline demo.")
                    row.flow == "external" -> Hint("Complete sign-in on the gateway host, then refresh this page.")
                    else -> Action("Sign in", enabled) {
                        ui.confirm("Sign in to ${row.name}?", "Start a sign-in for @${ui.bot}. The gateway will save the account after approval and may update its default model.", "Start sign-in") {
                            ui.gateway.checkProvider(row)
                            pending = providerSession(row, ui.gateway.request("$path/start", "POST", obj()).accepted())
                        }
                    }
                }
            }
        }
    }
}

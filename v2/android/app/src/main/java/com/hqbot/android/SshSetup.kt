package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable internal fun SshSetup(m: HqModel) {
    val context = LocalContext.current
    val active = m.loginTarget?.base?.takeIf { it.startsWith("ssh://") }?.let { android.net.Uri.parse(it) }
    var host by remember { mutableStateOf(active?.host.orEmpty()) }
    var user by remember { mutableStateOf(active?.userInfo.orEmpty()) }
    var port by remember { mutableStateOf((active?.port?.takeIf { it > 0 } ?: 22).toString()) }
    var dashboard by remember { mutableStateOf(active?.lastPathSegment ?: "9119") }
    var candidate by remember { mutableStateOf<SshTarget?>(null) }
    var fingerprint by remember { mutableStateOf("") }
    var reviewed by remember { mutableStateOf(false) }
    var method by remember { mutableIntStateOf(0) }
    var password by remember { mutableStateOf("") }
    var key by remember { mutableStateOf<DeviceKey?>(null) }
    var gate by remember { mutableStateOf(false) }
    var dashboardUser by remember { mutableStateOf("") }
    var dashboardPass by remember { mutableStateOf("") }
    val current = candidate
    val busy = m.loginBusy
    val ready = !busy && (if (method == 0) key != null else password.isNotEmpty()) &&
        (!gate || (dashboardUser.isNotBlank() && dashboardPass.isNotEmpty()))
    LaunchedEffect(reviewed, method) {
        if (reviewed && method == 0 && key == null) {
            try { key = withContext(Dispatchers.Default) { DeviceKey.generate() } }
            catch (e: Exception) { m.loginError = "Couldn’t create a device key. Try SSH password sign-in." }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 22.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 500.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (current == null) {
                Text("Connect over SSH", style = MaterialTheme.typography.headlineSmall)
                Text("Use a computer you control with SSH enabled. Hermes can keep listening on that computer’s localhost.", color = muted)
                Input("Computer name or IP", host, enabled = !busy, keyboard = KeyboardType.Uri) { host = it.take(253) }
                Input("SSH username", user, enabled = !busy) { user = it.take(128) }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) {
                        Input("SSH port", port, enabled = !busy, keyboard = KeyboardType.Number) { port = it.filter(Char::isDigit).take(5) }
                    }
                    Box(Modifier.weight(1f)) {
                        Input("Hermes port", dashboard, enabled = !busy, keyboard = KeyboardType.Number) {
                            dashboard = it.filter(Char::isDigit).take(5)
                        }
                    }
                }
                Button({
                    try {
                        val target = SshTarget.checked(host, port.toIntOrNull() ?: 0, user, dashboard.toIntOrNull() ?: 0)
                        m.inspectHost(target) { pin -> candidate = target; fingerprint = pin }
                    } catch (e: Exception) { m.loginError = e.notice() }
                }, enabled = !busy && host.isNotBlank() && user.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
                    Text("Check computer")
                }
            } else {
                Text(current.user + "@" + current.label, style = MaterialTheme.typography.titleLarge)
                if (!reviewed) {
                    Text("Check this fingerprint against the SSH host key shown on your computer. If they differ, go back.")
                    SelectionContainer { Text(fingerprint, fontFamily = FontFamily.Monospace) }
                    Button({ reviewed = true }, Modifier.fillMaxWidth()) { Text("The fingerprint matches") }
                } else {
                    Text("Hermes on localhost · Port " + current.dashboard, color = muted)
                    if (!busy) Segments(listOf("Device key", "SSH password"), method) {
                        method = it
                        m.loginError = ""
                        password = ""
                        dashboardPass = ""
                    }
                    if (method == 0) {
                        Text("Add this public key to the SSH account’s authorized keys on your computer, then connect. The private key stays on this Android device.")
                        key?.let { created ->
                            SelectionContainer { Text(created.publicLine, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
                            OutlinedButton({ shareText(context, created.publicLine) }, enabled = !busy) { Text("Share public key") }
                        }
                    } else {
                        Input("SSH password", password, secret = true, enabled = !busy) { password = it }
                        Text("Connecting saves this SSH password in encrypted device storage for reconnects. Remove the gateway to erase it.",
                            style = MaterialTheme.typography.bodySmall, color = muted)
                    }
                    if (gate) {
                        Text("Hermes dashboard", style = MaterialTheme.typography.titleMedium)
                        Input("Dashboard username", dashboardUser, enabled = !busy) { dashboardUser = it }
                        Input("Dashboard password", dashboardPass, secret = true, enabled = !busy) { dashboardPass = it }
                    }
                    Button({
                        try {
                            val signIn = SshSignIn(current, fingerprint, if (method == 0) key?.pem.orEmpty() else "",
                                if (method == 1) password else "")
                            m.connectSsh(signIn, dashboardUser, dashboardPass) { gate = true }
                        } catch (e: Exception) { m.loginError = e.notice() }
                    }, Modifier.fillMaxWidth(), enabled = ready) { Text(if (method == 1) "Save password and connect" else "Connect") }
                }
                TextButton({
                    candidate = null
                    reviewed = false
                    password = ""
                    key = null
                    gate = false
                    dashboardPass = ""
                    m.loginError = ""
                }, enabled = !busy) { Text("Change computer") }
            }
            if (busy) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
                TextButton(m::cancelLogin) { Text("Cancel connection") }
            }
            if (m.loginError.isNotBlank()) Text(m.loginError, color = MaterialTheme.colorScheme.error)
            Spacer(Modifier.height(16.dp))
        }
    }
}

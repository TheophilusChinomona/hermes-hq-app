package com.hqbot.android.services

import android.app.Activity
import android.app.KeyguardManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject

internal const val ONE_PASSWORD = "/api/plugins/hermes-hq-push/vault/onepassword"
internal data class ManagerAccess(
    val supported: Boolean, val connected: Boolean, val owned: Boolean, val password: Boolean, val move: Boolean,
    val vaults: List<String>, val bots: Int, val name: String,
)
internal data class ManagerOption(val id: String, val name: String, val detail: String)
internal data class ManagerJob(
    val id: String, val moving: Boolean, val origin: String, val state: String, val options: List<ManagerOption>,
    val account: String, val privateCount: Int, val privateName: String, val total: Int, val moved: Int, val skipped: Int,
    val expires: Long,
) {
    val path get() = "$ONE_PASSWORD/${if (moving) "move" else "allow"}/${segment(id)}"
    val terminal get() = state == "done" || state == "failed"
}
internal suspend fun ServiceGateway.managerStatus(): ManagerAccess {
    insist(!demo)
    val raw = request(ONE_PASSWORD).accepted()
    return ManagerAccess(raw.flag("supported") && raw.editable(), raw.flag("connected"), raw.flag("ours"), raw.flag("password"),
        raw.flag("move"), raw.labels("vaults"), (raw.count("bots") ?: 0).coerceAtLeast(0), raw.text("name", 180))
}
internal fun managerJob(data: JSONObject, origin: String, previous: ManagerJob? = null): ManagerJob {
    val moving = origin.isNotEmpty()
    val id = data.id("job")
    val state = data.id("state")
    val now = System.currentTimeMillis()
    insist(Regex("[A-Za-z0-9_-]{1,180}").matches(id) && (previous == null ||
        previous.id == id && previous.origin == origin && previous.expires > now), CHANGED)
    insist(state in listOf("waiting", "choose", "making", "moving", "done", "failed", "found") &&
        !(state == "choose" && moving) && !(state == "found" && !moving), CHANGED)
    if (moving) {
        val site = data.id("site")
        insist(websiteOrigin(origin) == origin && (site.isEmpty() || httpsLink(origin)?.host.equals(site, true)), CHANGED)
    }
    val options = data.rows(if (moving) "matches" else "vaults").mapNotNull { row ->
        val item = row.id("id").takeIf { it.length in 1..200 } ?: return@mapNotNull null
        val name = row.text(if (moving) "title" else "name", 180).ifEmpty { if (moving) "Login" else "Vault" }
        val detail = if (moving) row.text("vault", 180) else row.count("items")?.let { "$it items" }.orEmpty()
        ManagerOption(item, name, detail)
    }
    insist(options.distinctBy { it.id }.size == options.size)
    val privateInfo = data.nested("private")
    return ManagerJob(id, moving, origin, state, options, data.text("account", 180), privateInfo.count("logins") ?: 0,
        privateInfo.text("name").ifEmpty { "Private" }, data.count("total") ?: 0, data.count("moved") ?: 0,
        data.count("unmoved") ?: 0, previous?.expires ?: now + 30 * 60_000L)
}
private suspend fun ServiceGateway.checkManager(access: ManagerAccess) {
    insist(access.supported && managerStatus() == access, "1Password access changed. Check the latest gateway settings.")
}
private suspend fun ServiceGateway.readManagerJob(job: ManagerJob): ManagerJob {
    insist(!demo && !job.terminal && job.expires > System.currentTimeMillis(), "This request expired. Close it and start again.")
    return managerJob(request(job.path).accepted(), job.origin, job)
}
internal fun managerChoice(job: ManagerJob, selected: List<String>, create: Boolean, movePrivate: Boolean): JSONObject {
    insist(job.state == "choose" && !job.moving && selected.all { id -> job.options.any { it.id == id } } &&
        (!movePrivate || job.privateCount > 0) && (selected.isNotEmpty() || create || movePrivate), CHANGED)
    return obj("vaults" to selected.distinct(), "create" to create, "move_private" to true.takeIf { movePrivate })
}
private suspend fun ServiceGateway.sendManagerChoice(access: ManagerAccess, before: ManagerJob, body: JSONObject): ManagerJob {
    checkManager(access)
    insist(readManagerJob(before) == before, CHANGED)
    val result = request(before.path, "POST", body).accepted()
    return if (result.has("job")) managerJob(result, before.origin, before) else readManagerJob(before)
}

/** Local approval is single-use, short-lived and lost on disposal. Only launch
 * from a deliberate tap. The next review still needs an explicit submission. */
private class LocalApproval {
    private val deadline = android.os.SystemClock.elapsedRealtime() + 120_000L
    private var spent = false
    fun use() {
        insist(!spent && android.os.SystemClock.elapsedRealtime() < deadline, "Verify your device again to continue.")
        spent = true
    }
}

@Suppress("DEPRECATION")
@Composable
private fun rememberDeviceCheck(ui: ServiceUi): (String, (LocalApproval) -> Unit) -> Unit {
    val context = LocalContext.current
    val layer = ui.page
    var pending by remember { mutableStateOf<((LocalApproval) -> Unit)?>(null) }
    val verify = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val action = pending
        pending = null
        if (result.resultCode == Activity.RESULT_OK && ui.page === layer && runCatching { ui.gateway.checkScope() }.isSuccess) {
            action?.invoke(LocalApproval())
        } else ui.notify("Device verification canceled. No changes were sent.")
    }
    return { action, complete ->
        if (pending == null && !ui.busy && !ui.demo) {
            val manager = context.getSystemService(KeyguardManager::class.java)
            val intent = if (manager?.isDeviceSecure == true)
                manager.createConfirmDeviceCredentialIntent("Verify 1Password access", action) else null
            if (intent == null) ui.notify("Use a secure Android screen lock to confirm 1Password changes.", true)
            else {
                pending = complete
                try { verify.launch(intent) } catch (_: Exception) {
                    pending = null
                    ui.notify("Couldn’t open device verification. Check your screen lock.", true)
                }
            }
        }
    }
}

@Composable
internal fun OnePassword(ui: ServiceUi) {
    val data = readService(ui, failure = "1Password integration isn’t available. Check the HQ gateway plugin and try again.") {
        managerStatus()
    }
    val verify = rememberDeviceCheck(ui)
    val access = data.value
    var job by remember { mutableStateOf<ManagerJob?>(null) }
    var site by remember { mutableStateOf("") }
    val request = job
    val selected = remember(request?.id) { mutableStateMapOf<String, Boolean>() }
    var create by remember(request?.id) { mutableStateOf(false) }
    var movePrivate by remember(request?.id) { mutableStateOf(false) }
    val origin = websiteOrigin(site.trim())
    if (access == null) {
        ServiceList(ui) { feedback(data, "Checking 1Password…") }
        return
    }
    fun start(forSite: String = "", withPassword: Boolean) {
        val move = forSite.isNotEmpty()
        val title = if (move) "Find a login for $forSite?" else "Connect 1Password?"
        val detail = if (move) "Ask the gateway to find matching 1Password logins. You’ll review any move separately."
            else "Start approval on the gateway computer. You’ll choose which vaults are available to Bots on this gateway."
        suspend fun send(password: String?) {
            ui.gateway.checkManager(access)
            insist(!move || access.connected && access.move && password != null && websiteOrigin(forSite) == forSite, CHANGED)
            insist(password == null || access.password && safeCredential(password), "Check the 1Password sign-in method.")
            val path = if (move) "$ONE_PASSWORD/move" else "$ONE_PASSWORD/allow"
            val result = ui.gateway.request(path, "POST", obj("origin" to forSite.ifEmpty { null }, "password" to password)).accepted()
            job = managerJob(result, forSite)
        }
        if (!withPassword) ui.confirm(title, detail, "Start") { send(null) }
        else verify("Review this gateway’s access to 1Password.") { approval ->
            ui.secrets(title, "$detail Send the password once to the gateway.",
                listOf(SecretField("unlock", "1Password account password")), "Continue") {
                approval.use()
                send(it.getValue("unlock"))
            }
        }
    }
    ServiceList(ui, refresh = request == null) {
        feedback(data)
        if (request == null) {
            section("Gateway access") {
                ServiceRow(access.name.ifEmpty { "1Password" }, details("${access.bots} Bots", access.vaults.joinToString()),
                    Icons.Outlined.Lock, if (access.connected) "Connected" else "Not connected")
                when {
                    !access.supported -> Hint("This gateway doesn’t support 1Password changes.")
                    access.connected && !access.owned -> Hint("Another integration manages this connection. Review it on the gateway.")
                    data.error.isEmpty() && !data.loading -> {
                        ServiceRow(if (access.connected) "Choose vaults" else "Connect on gateway", "Approve on the gateway computer.", Icons.Outlined.Dns) {
                            start(withPassword = false)
                        }
                        if (access.password) ServiceRow("Use a password once", "Verify this device before continuing.", Icons.Outlined.Key) {
                            start(withPassword = true)
                        }
                        if (access.connected && access.owned) ServiceRow("Disconnect 1Password", "Affects all Bots using this connection.",
                            Icons.Outlined.LinkOff, danger = true) {
                            verify("Disconnect this gateway from 1Password.") { approval ->
                                ui.confirm("Disconnect 1Password?", "All ${access.bots} connected Bots may lose access. Your 1Password items stay in their vaults.", "Disconnect", true) {
                                    approval.use()
                                    ui.gateway.checkManager(access)
                                    ui.gateway.request(ONE_PASSWORD, "DELETE").accepted()
                                    insist(!ui.gateway.managerStatus().owned, UNCONFIRMED)
                                    ui.done("1Password disconnected.")
                                }
                            }
                        }
                    }
                }
            }
            if (access.supported && access.connected && access.move && access.password && access.owned) section("Share an existing login") {
                Field("Exact website", site, hint = "Enter an HTTPS origin such as https://calendar.example.com.", limit = 2048) { site = it }
                Action("Find logins", origin != null && data.error.isEmpty() && !data.loading) {
                    if (origin != null) start(origin, true)
                }
            }
        } else {
            section("Current request") {
                val status = when (request.state) {
                    "waiting" -> "Waiting for approval on the gateway computer"
                    "making" -> "Preparing the shared vault"
                    "moving" -> "Moving ${request.moved} of ${request.total} items"
                    "done" -> "Completed"
                    "failed" -> "Couldn’t finish this request"
                    "choose" -> "Select the vaults to share"
                    else -> "Choose a login to move"
                }
                ServiceRow(status, details(request.account, request.origin, if (request.skipped > 0) "${request.skipped} items skipped" else null),
                    Icons.Outlined.Security, danger = request.state == "failed")
                if (!request.terminal) {
                    Action("Check request") { ui.runTask("Checking request…") { job = ui.gateway.readManagerJob(request) } }
                    Hint("Closing this view won’t undo an action already sent to 1Password.")
                }
                ServiceRow(if (request.terminal) "Done" else "Close request") {
                    job = null
                    site = ""
                    ui.refresh()
                }
            }
            if (request.state == "choose") {
                entries("Vaults", request.options) { option ->
                    SwitchRow(option.name, selected[option.id] == true, option.detail) { selected[option.id] = it }
                }
                section("Sharing") {
                    SwitchRow("Create a new vault", create, "Use a separate vault for Bot access.") { create = it }
                    if (request.privateCount > 0) SwitchRow("Move logins from ${request.privateName}", movePrivate,
                        "Moves ${request.privateCount} logins. These become available to Bots.", enabled = create) { movePrivate = it }
                    val chosen = request.options.filter { selected[it.id] == true }
                    val newVault = create
                    val moving = newVault && movePrivate
                    Action("Review vault access", chosen.isNotEmpty() || newVault) {
                        verify("Share selected vaults with Bots on this gateway.") { approval ->
                            val summary = details(chosen.joinToString { it.name }, if (newVault) "Create a new vault" else null,
                                if (moving) "Move ${request.privateCount} private logins" else null)
                            ui.confirm("Share with gateway Bots?", "The selected vaults can be used across this gateway.\n\n$summary", "Share vaults", moving) {
                                approval.use()
                                val body = managerChoice(request, chosen.map { it.id }, newVault, moving)
                                job = ui.gateway.sendManagerChoice(access, request, body)
                            }
                        }
                    }
                }
            }
            if (request.state == "found") {
                entries("Matching logins", request.options) { item ->
                    ServiceRow(item.name, item.detail, Icons.Outlined.Lock) {
                        verify("Move one login to a vault used by gateway Bots.") { approval ->
                            ui.confirm("Move ${item.name}?", "Move this login for ${request.origin} into the shared vault. Bots with access can use it.", "Move login", true) {
                                approval.use()
                                insist(request.moving && item in request.options, CHANGED)
                                job = ui.gateway.sendManagerChoice(access, request, obj("item" to item.id))
                            }
                        }
                    }
                }
                if (request.options.isEmpty()) item { Hint("1Password found no logins for this exact website.") }
            }
        }
    }
}

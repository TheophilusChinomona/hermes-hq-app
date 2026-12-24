package com.hqbot.android

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hqbot.android.cloud.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Portal refresh grants have a separate lifetime from any dashboard login or SSH tunnel.
 * The read/compare/write section does not suspend on the serial local-store dispatcher. */
internal class PortalVault(
    private val store: LocalStore, account: String, private val bound: String, private val current: () -> Boolean
) : CloudVault {
    private val path = account + "/portal/" + digest(bound)
    private fun guard(owner: String) { check(owner == bound && current()) }
    override suspend fun read(owner: String): JSONObject? = withContext(storeDispatcher) {
        guard(owner)
        store.read(path)?.copyObject()
    }
    override suspend fun replace(owner: String, expectedRevision: String?, record: JSONObject?) =
        withContext(storeDispatcher) {
            guard(owner)
            val old = store.read(path)
            val revision = old?.getString("revision")
            if (revision != expectedRevision) return@withContext false
            if (record == null) store.remove(path) else {
                val next = record.copyObject()
                val nextRevision = next.getString("revision")
                require(nextRevision.isNotEmpty() && nextRevision != revision)
                guard(owner)
                store.write(path, next)
            }
            true
        }
}

private class MachineBridge(
    private val bound: String, private val api: HqApi, private val current: () -> Boolean
) : CloudMachineSource {
    private fun verify(owner: String) = check(!api.demo && current() && owner == bound)
    override suspend fun machines(owner: String): JSONObject {
        verify(owner)
        return api.request("/api/cloud/machines").also { verify(owner) }
    }
    override suspend fun refreshMachines(owner: String, accountId: String): JSONObject {
        verify(owner)
        require(accountId.isNotBlank())
        return api.request("/api/cloud/machines/refresh", "POST", obj("accountId" to accountId)).also { verify(owner) }
    }
}

private class DashboardRequest(val gateway: CloudGateway, val decision: CompletableDeferred<Boolean>)

@Composable internal fun CloudHost(m: HqModel, welcome: Boolean = false, onClose: () -> Unit) {
    val context = LocalContext.current
    val account = m.account
    val bot = m.bot?.key.orEmpty()
    val root = account?.key ?: "welcome"
    val demo = account?.engine == Engine.DEMO
    val owner = remember(account, bot, m.accounts) {
        CloudOwner(key = digest("hq/cloud/" + root + "/" + bot), demo = demo, allowChanges = !demo && !m.readOnly,
            currentGateway = account?.base, initialGateway = account?.base,
            savedGateways = m.accounts.filter { it.engine == Engine.HERMES }.mapTo(mutableSetOf()) { it.base })
    }
    key(owner) {
        val live = remember { java.util.concurrent.atomic.AtomicBoolean(true) }
        DisposableEffect(Unit) { onDispose { live.set(false) } }
        fun current() = live.get() && m.account == account && m.bot?.key.orEmpty() == bot &&
            (if (welcome) m.account == null else m.nav.page == "cloud" && !m.credentialsForm)
        val vault = remember { if (demo) null else m.portalVault(root, owner.key, ::current) }
        val transport = m.api
        val machines = remember(transport, m.online) {
            if (account?.engine == Engine.HERMES && transport is HermesGateway && m.currentGateway(transport))
                MachineBridge(owner.key, transport) { current() && m.api === transport && m.currentGateway(transport) }
            else null
        }
        var review by remember { mutableStateOf<DashboardRequest?>(null) }
        var pending by remember { mutableStateOf<Deferred<Boolean>?>(null) }
        fun browse(address: String): Boolean {
            if (demo || !current() || !address.startsWith("https://")) return false
            return try {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE))
                true
            } catch (_: Exception) { false }
        }
        CloudPage(owner, onClose = { if (current()) onClose() }, vault = vault, machineSource = machines,
            isCurrent = ::current, onBrowser = { link -> browse(link.url) },
            authPending = pending != null, onCancelAuth = { pending?.cancel() },
            onOpen = { gateway ->
                if (demo || !current() || gateway.owner != owner.key || pending != null || review != null) false else {
                    val request = DashboardRequest(gateway, CompletableDeferred())
                    review = request
                    val approved = try { request.decision.await() } finally { review = null }
                    if (!approved || !current()) false else coroutineScope {
                        val signIn = async(start = CoroutineStart.LAZY) {
                            m.openCloud(gateway, ::current) { url -> if (!browse(url)) throw GatewayError() }
                        }
                        pending = signIn
                        try { signIn.await() } finally { pending = null }
                    }
                }
            })
        review?.let { request ->
            val blocked = m.sending.isNotEmpty() || m.changing || m.loginBusy
            fun dismiss() { request.decision.complete(false) }
            AlertDialog(onDismissRequest = ::dismiss, title = { Text("Connect to " + request.gateway.name + "?") },
                text = {
                    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(request.gateway.baseUrl, style = MaterialTheme.typography.bodyMedium)
                        Text("Sign in to this dashboard with Nous in your browser. HQ will verify the account before opening it.")
                        if (account != null)
                            Text("HQ will switch gateways. Chats and drafts stay with their original gateway.")
                        if (blocked) Text("Wait for the current change or message to finish.", color = MaterialTheme.colorScheme.error)
                    }
                },
                confirmButton = { Button({ request.decision.complete(true) }, enabled = !blocked) { Text("Sign in") } },
                dismissButton = { TextButton(::dismiss) { Text("Cancel") } })
        }
    }
}

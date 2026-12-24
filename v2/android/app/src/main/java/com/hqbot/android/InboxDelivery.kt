package com.hqbot.android

import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.app.job.JobWorkItem
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal const val PERIODIC_INBOX = 0x485142
private const val IMMEDIATE_INBOX = 0x485143
private const val URGENT_INBOX = 0x485144
private val inboxMutex = Mutex()

internal object InboxJobs {
    fun periodic(context: Context, enabled: Boolean) {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (!enabled) {
            scheduler.cancel(PERIODIC_INBOX)
            scheduler.cancel(IMMEDIATE_INBOX)
            scheduler.cancel(URGENT_INBOX)
        } else if (scheduler.getPendingJob(PERIODIC_INBOX) == null) {
            val job = JobInfo.Builder(PERIODIC_INBOX, ComponentName(context, InboxJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(TimeUnit.MINUTES.toMillis(15))
                .setPersisted(true).build()
            check(scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS)
        }
    }

    /** A provider wake only speeds up a normal inbox read. Never trust a destination from remote data. */
    fun wake(context: Context, device: String?, urgent: Boolean) {
        if (device != null && !validDevice(device)) return
        val scheduler = context.getSystemService(JobScheduler::class.java)
        // schedule() would replace a pending wake for a different account. Keep the
        // constraints stable for each queue and put the registration on the work item.
        fun enqueue(id: Int): Boolean = runCatching {
            val options = JobInfo.Builder(id, ComponentName(context, InboxJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            if (id == URGENT_INBOX && Build.VERSION.SDK_INT >= 31) options.setExpedited(true)
            else options.setOverrideDeadline(0)
            val item = JobWorkItem(Intent().putExtra("device", device))
            scheduler.enqueue(options.build(), item) == JobScheduler.RESULT_SUCCESS
        }.getOrDefault(false)
        if (urgent && Build.VERSION.SDK_INT >= 31) {
            if (enqueue(URGENT_INBOX)) return
        }
        enqueue(IMMEDIATE_INBOX)
    }
}

internal class InboxDelivery(
    private val context: Context, private val store: LocalStore,
    private val call: suspend (Account, JSONObject, String, JSONObject) -> JSONObject = ::inboxRequest
) {
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private fun accounts() = store.read("directory")?.rows("accounts").orEmpty()
        .mapNotNull { runCatching { Account.parse(it) }.getOrNull() }.filter { it.engine == Engine.HERMES }
    private fun key(owner: String) = InboxKey.restore(store.read(inboxKey(owner)))
    private fun allowed(owner: Account) = !owner.readOnly && owner in accounts() && manager.areNotificationsEnabled() &&
        store.read(owner.key + "/prefs")?.optBoolean("notifications") == true
    private fun maintainSchedule() = InboxJobs.periodic(context, accounts().any { key(it.key)?.enabled == true })
    suspend fun saved(owner: String) = withContext(storeDispatcher) { key(owner) }

    /** The pending local record is disabled until the gateway confirms the device and its sealing key.
     * If delivery is ambiguous the same proof can still revoke the registration. */
    suspend fun enable(owner: Account, api: HqApi, profiles: Set<String>, requestFast: Boolean, current: () -> Boolean): InboxKey =
        inboxMutex.withLock {
            require(owner.engine == Engine.HERMES && owner.key == api.accountId && !api.demo && !api.readOnly && current())
            require(gatewayAddress(owner.base) == owner.base && profiles.size in 1..256)
            val status = api.request("$INBOX_PATH/status", profile = "default")
            check(status.optInt("version") == 1 && current())
            val channel = if (requestFast) {
                val project = InboxChannel.project(context)
                check(project.isNotEmpty() && status.text("project") == project)
                checkNotNull(withTimeoutOrNull(12_000L) { InboxChannel.token(context) }).also { check(it.isNotBlank()) }
            } else ""
            check(current())
            InboxWatch.stop(context, owner.key)
            val waiting = withContext(storeDispatcher) {
                check(allowed(owner))
                val login = checkNotNull(store.read(owner.key + "/login"))
                check(!login.has("ssh"))
                val next = (key(owner.key) ?: InboxKey.create(profiles)).copy(profiles = profiles, enabled = false)
                store.write(inboxKey(owner.key), next.record())
                next
            }
            check(current())
            val result = api.request("$INBOX_PATH/register", "POST", waiting.registration(channel), "default")
            check(result.opt("ok") == true && result.text("kid") == waiting.kid && current())
            val active = waiting.copy(enabled = true, verifiedAt = timeNow(), watch = status.opt("watch") == true,
                channelHash = channel.takeIf(String::isNotEmpty)?.let(::digest).orEmpty(),
                project = if (requestFast) status.text("project") else "")
            withContext(storeDispatcher) {
                check(allowed(owner) && key(owner.key) == waiting)
                InboxJobs.periodic(context, true)
                store.write(inboxKey(owner.key), active.record())
            }
            active
        }

    /** Disable locally before making the request. No new notification can be posted while revoking. */
    suspend fun disable(owner: Account, forget: Boolean = false): Boolean {
        if (owner.engine != Engine.HERMES) return true
        InboxWatch.stop(context, owner.key)
        val snapshot = withContext(storeDispatcher) {
            val pending = key(owner.key)?.copy(enabled = false) ?: return@withContext null
            store.write(inboxKey(owner.key), pending.record())
            store.dismissAlerts(owner.key) { it.kind.request || it.kind == AlertKind.REPLY }
                .forEach { manager.cancel(it.accountKey, it.systemId) }
            store.remove(owner.key + "/inbox-recent")
            store.remove(owner.key + "/inbox-projects")
            runCatching { maintainSchedule() }
            pending to store.read(owner.key + "/login")
        } ?: return true
        val (pending, login) = snapshot
        return inboxMutex.withLock {
            if (saved(owner.key) != pending) return@withLock false
            val confirmed = login != null && !owner.readOnly && runCatching {
                withTimeoutOrNull(4500L) { call(owner, login, "revoke", pending.identity()).opt("ok") == true }
            }.getOrNull() == true
            if (confirmed || forget) withContext(storeDispatcher) {
                if (key(owner.key) == pending) store.remove(inboxKey(owner.key))
            }
            confirmed
        }
    }

    /** A watch must not hold the delivery mutex. An opt-out, FCM wake or account
     * switch can complete while the dashboard is waiting for a change. */
    suspend fun follow(ownerKey: String, device: String): Boolean {
        val (owner, key, login) = withContext(storeDispatcher) {
            val owner = accounts().singleOrNull { it.key == ownerKey } ?: return@withContext null
            val key = key(owner.key)?.takeIf { it.device == device && it.enabled && it.watch } ?: return@withContext null
            val login = store.read(owner.key + "/login") ?: return@withContext null
            if (!allowed(owner) || login.has("ssh")) return@withContext null
            Triple(owner, key, login)
        } ?: return false
        val hint = call(owner, login, "watch", key.poll())
        if (hint.opt("registered") == false || hint.opt("ready") == true) {
            poll(device)
            val updated = saved(owner.key)
            if (updated?.enabled != true || updated.device != device || !updated.watch) return false
            check(updated.cursor > key.cursor)
        } else check(hint.opt("registered") == true && hint.opt("ready") == false)
        return true
    }

    /** Works with no Activity or foreground socket. Directory, credentials and permission are checked
     * a second time on the serial store dispatcher before any presentation or cursor change. */
    suspend fun poll(device: String? = null) {
        val owners = withContext(storeDispatcher) { accounts() }
        for (owner in owners) {
            try {
                inboxMutex.withLock {
                    val (key, login) = withContext(storeDispatcher) {
                        val entry = key(owner.key)?.takeIf { it.enabled } ?: return@withContext null
                        if (device != null && entry.device != device || !allowed(owner)) return@withContext null
                        val login = store.read(owner.key + "/login") ?: return@withContext null
                        entry to login
                    } ?: return@withLock
                    val body = key.poll()
                    val token = if (key.project.isNotBlank() && key.project == InboxChannel.project(context)) {
                        withTimeoutOrNull(5000L) { InboxChannel.token(context) }
                            ?.takeIf { it.isNotBlank() && digest(it) != key.channelHash }
                    } else null
                    if (token != null) body.put("channel", token)
                    val result = call(owner, login, "poll", body)
                    val expired = result.opt("registered") == false
                    val events = if (expired) emptyList() else key.events(result, timeNow())
                    val visible = InboxVisibility.current(owner.key)
                    withContext(storeDispatcher) {
                        if (key(owner.key) != key || !allowed(owner) || !sameJson(login, store.read(owner.key + "/login")))
                            return@withContext
                        if (expired) {
                            store.remove(inboxKey(owner.key))
                            maintainSchedule()
                            return@withContext
                        }
                        val prefs = store.read(owner.key + "/prefs") ?: return@withContext
                        val batch = InboxBatch(store, { manager.cancel(it.accountKey, it.systemId) }) { thread, target ->
                            showAlert(context, thread, target, previews = false)
                        }
                        val updated = batch.apply(owner.key, key, prefs, events, timeNow(), visible)
                        if (token != null && result.opt("updated") == true)
                            store.write(inboxKey(owner.key), updated.copy(channelHash = digest(token)).record())
                    }
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { /* A stale or unreachable gateway cannot block other accounts. */ }
        }
    }
}

internal object InboxVisibility {
    @Volatile var selected: Pair<String, String>? = null
    fun current(owner: String) = selected?.takeIf { it.first == owner }?.second
}

private suspend fun inboxRequest(owner: Account, login: JSONObject, operation: String, body: JSONObject): JSONObject {
    check(owner.engine == Engine.HERMES && !owner.readOnly && !login.has("ssh") && gatewayAddress(owner.base) == owner.base)
    check(operation in setOf("poll", "revoke", "watch"))
    val expires = login.optLong("expires")
    // The foreground account coordinator owns renewal. A background worker must
    // never rotate the same session or repeatedly reconnect with an expired login.
    if (expires > 0 && expires <= timeNow() / 1000 + 90) throw statusError(401)
    val client = networkClient.newBuilder().callTimeout(if (operation == "watch") 28L else 7L, TimeUnit.SECONDS).build()
    val auth = login.copyObject().apply { remove("refresh") }
    val source = GatewayHttp(owner.base, auth, client) {}
    return try { source.request("$INBOX_PATH/$operation", "POST", body, "default") }
    finally { source.retire() }
}

class InboxJobService : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val active = mutableMapOf<Int, Job>()

    override fun onStartJob(params: JobParameters): Boolean {
        val jobId = params.jobId
        if (jobId !in setOf(PERIODIC_INBOX, IMMEDIATE_INBOX, URGENT_INBOX)) return false
        active[jobId]?.cancel()
        active[jobId] = scope.launch(Dispatchers.Main) {
            suspend fun read(device: String?) {
                try {
                    withContext(Dispatchers.IO) { InboxDelivery(applicationContext, Vault(applicationContext)).poll(device) }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { /* A locked vault can be checked again after unlock. */ }
            }
            if (jobId == PERIODIC_INBOX) {
                read(null)
                jobFinished(params, false)
            } else {
                // An empty queue finishes the job. Calling jobFinished here can drop a new wake.
                while (true) {
                    val item = try { params.dequeueWork() } catch (_: IllegalStateException) { null } ?: break
                    val device = item.intent.getStringExtra("device")
                    if (device == null || validDevice(device)) read(device)
                    // A revocation can cancel a queue while its read is completing.
                    try { params.completeWork(item) }
                    catch (_: IllegalArgumentException) { break }
                    catch (_: IllegalStateException) { break }
                }
            }
            active.remove(jobId)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        active.remove(params.jobId)?.cancel()
        return params.jobId == IMMEDIATE_INBOX || params.jobId == URGENT_INBOX
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}

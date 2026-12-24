package com.hqbot.android

import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.os.Bundle
import android.os.Process
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

/** Only copied into the disposable, separately named application by check_phone.py. */
class InboxFixture : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        check(BuildConfig.DEBUG && packageName == "com.hqbot.android.inboxfixture")
        val stage = checkNotNull(intent.getStringExtra("stage"))
        val base = "https://10.0.2.2:" + intent.getIntExtra("port", 0).also { check(it in 1024..65535) }
        val app = applicationContext
        val manager = getSystemService(NotificationManager::class.java)
        val jobs = getSystemService(JobScheduler::class.java)
        val store = Vault(app)
        val delivery = InboxDelivery(app, store)
        val account = Account("fiction", "Fiction", base, Engine.HERMES)
        val login = obj("token" to "fictional-notification-client")
        var failure = ""
        val monitor = object : okhttp3.EventListener() {
            override fun callFailed(call: okhttp3.Call, ioe: java.io.IOException) {
                failure = ioe.javaClass.simpleName + " " + ioe.message.orEmpty().take(150)
            }
        }
        val source = GatewayHttp(base, login, networkClient.newBuilder().eventListener(monitor).build()) {}
        val api = object : HqApi {
            override val accountId = account.key
            override val profile = "ivy"
            override val profiles = listOf(profile)
            override val demo = false
            override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) =
                source.request(path, method, body, profile)
            override suspend fun rpc(method: String, params: JSONObject) = error("No chat actions")
            override suspend fun download(path: String, profile: String) = error("No downloads")
            override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String) = error("No uploads")
        }
        MainScope().launch {
            val outcome = runCatching {
                withContext(Dispatchers.IO) {
                    when (stage) {
                        "register" -> {
                            check(manager.areNotificationsEnabled())
                            store.write("directory", obj("accounts" to JSONArray(listOf(account.json()))))
                            store.write("fiction/login", login)
                            store.write("fiction/prefs", obj("notifications" to true))
                            val entry = delivery.enable(account, api, setOf("ivy"), false) { true }
                            check(entry.enabled && entry.cursor == 0L && entry.watch)
                            check(jobs.getPendingJob(PERIODIC_INBOX)?.isPeriodic == true)
                        }
                        "verify" -> {
                            val current = manager.activeNotifications.single { it.tag == "fiction" }
                            val notification = current.notification
                            check(notification.extras.getString(Notification.EXTRA_TITLE) == "HQ Bot")
                            check(notification.extras.getString(Notification.EXTRA_TEXT) == AlertKind.APPROVAL.generic)
                            check(notification.actions.single().title.toString() == "Review approval")
                            val record = checkNotNull(store.read("fiction/alerts"))
                            val target = AlertTarget.list(record, account.key, timeNow()).single()
                            check(target.sid == "studio-room" && target.profile == "ivy" && target.requestId == "approval-one")
                            check(target.systemId == current.id && target.proof == REMOTE_REVIEW)
                            check(checkNotNull(delivery.saved(account.key)).cursor > 0)
                        }
                        "watch" -> {
                            val entry = checkNotNull(delivery.saved(account.key))
                            withContext(Dispatchers.Main) { check(InboxWatch.start(app, account.key, entry)) }
                            withTimeout(5000) {
                                while (manager.activeNotifications.none { it.notification.channelId == "inbox-watch" })
                                    delay(100)
                            }
                        }
                        "stop" -> {
                            val notification = manager.activeNotifications.single { it.notification.channelId == "inbox-watch" }
                            notification.notification.actions.single().actionIntent.send()
                            withTimeout(5000) {
                                while (InboxWatch.active.value != null) delay(100)
                            }
                        }
                        "wake" -> {
                            // Reopen in a different workspace to exercise cross-gateway review.
                            val other = Account.demo.copy(key = "other", name = "Second studio")
                            store.write("directory", obj("current" to other.key,
                                "accounts" to JSONArray(listOf(other.json(), account.json()))))
                            val device = checkNotNull(delivery.saved(account.key)).device
                            fixtureWake(app, device)
                        }
                        "canceled" -> {
                            check(store.read("directory")?.text("current") == "other")
                            val record = checkNotNull(store.read("fiction/alerts"))
                            check(AlertTarget.list(record, account.key, timeNow()).none { it.requestId == "approval-wake" })
                            check(manager.activeNotifications.none { it.tag == account.key })
                        }
                        "revoke" -> {
                            check(delivery.disable(account))
                            check(delivery.saved(account.key) == null)
                            check(jobs.getPendingJob(PERIODIC_INBOX) == null)
                        }
                        "after" -> {
                            delivery.poll()
                            check(manager.activeNotifications.none { it.tag == account.key })
                            check(Vault(app).read(inboxKey(account.key)) == null)
                        }
                        else -> error("Unknown test")
                    }
                }
                "ok"
            }.getOrElse { error -> failure + " " + error.toString().take(500) + " " + error.cause?.toString()?.take(300) + " " +
                error.stackTrace.filter { it.className.startsWith("com.hqbot.android.") }.take(4).joinToString() }
            source.retire()
            val file = File(filesDir, "test-progress")
            file.writeText(stage + " " + outcome + " " + Process.myPid())
            finishAndRemoveTask()
        }
    }
}

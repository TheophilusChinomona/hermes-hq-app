package com.hqbot.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private const val WATCH_CHANNEL = "inbox-watch"
private const val WATCH_NOTICE = 4012
private const val STOP_WATCH = "stop-inbox-watch"
internal const val WATCH_DURATION = 60 * 60 * 1000L

/** One visible, time-limited sync chosen by the user. No boot receiver or persistent intent. */
internal class WatchSession(val owner: String, val device: String, val until: Long) {
    val token = id()
    fun remaining(now: Long) = (until - now).coerceIn(0L, WATCH_DURATION)
}

internal object InboxWatch {
    private val session = MutableStateFlow<WatchSession?>(null)
    val active = session.asStateFlow()

    fun start(context: Context, owner: String, key: InboxKey): Boolean {
        if (!key.enabled || !key.watch || !validDevice(key.device)) return false
        val value = WatchSession(owner, key.device, SystemClock.elapsedRealtime() + WATCH_DURATION)
        if (!session.compareAndSet(null, value)) return false
        return try {
            checkNotNull(ContextCompat.startForegroundService(context,
                Intent(context, InboxWatchService::class.java).putExtra("token", value.token)))
            true
        } catch (_: RuntimeException) {
            clear(value)
            false
        }
    }

    fun clear(value: WatchSession) = session.compareAndSet(value, null)

    fun stop(context: Context, owner: String) {
        val value = active.value ?: return
        if (value.owner == owner && clear(value)) context.stopService(Intent(context, InboxWatchService::class.java))
    }
}

class InboxWatchService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var watching: WatchSession? = null
    private var job: Job? = null

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = InboxWatch.active.value
        val token = intent?.getStringExtra("token")
        when {
            session == null -> stopSelfResult(startId)
            session.token != token -> return START_NOT_STICKY
            intent?.action == STOP_WATCH -> finish(session)
            watching !== session -> {
                job?.cancel()
                watching = session
                try {
                    display(session, false)
                    job = scope.launch {
                        try {
                            withTimeoutOrNull(session.remaining(SystemClock.elapsedRealtime())) { follow(session) }
                        } catch (e: CancellationException) { throw e }
                        catch (_: Exception) { /* Local permission or vault changed. End this session. */ }
                        finally { finish(session) }
                    }
                } catch (_: RuntimeException) { finish(session) }
            }
        }
        return START_NOT_STICKY
    }

    private suspend fun follow(session: WatchSession) {
        val inbox = withContext(Dispatchers.IO) { InboxDelivery(applicationContext, Vault(applicationContext)) }
        var failures = 0
        while (InboxWatch.active.value === session && session.remaining(SystemClock.elapsedRealtime()) > 0) {
            try {
                if (!withContext(Dispatchers.IO) { inbox.follow(session.owner, session.device) }) return
                if (failures > 0) display(session, false)
                failures = 0
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (e is GatewayError && e.code in setOf(401, 403, 404)) return
                if (++failures == 1) display(session, true)
            }
            // Limit reconnects even if a proxy returns empty responses immediately.
            delay(1000L shl failures.coerceAtMost(5))
        }
    }

    private fun display(session: WatchSession, retrying: Boolean) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(WATCH_CHANNEL, "Following gateway alerts",
            NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        check(manager.areNotificationsEnabled() && manager.getNotificationChannel(WATCH_CHANNEL)?.importance !=
            NotificationManager.IMPORTANCE_NONE)
        val dismiss = Intent(this, InboxWatchService::class.java).setAction(STOP_WATCH)
            .setData(Uri.parse("hq-local://inbox-stop/" + session.token)).putExtra("token", session.token)
        val stop = PendingIntent.getService(this, 0, dismiss, PendingIntent.FLAG_IMMUTABLE)
        val notice = NotificationCompat.Builder(this, WATCH_CHANNEL)
            .setSmallIcon(R.drawable.hq_alert).setContentTitle("HQ Bot")
            .setContentText(if (retrying) "Reconnecting for gateway alerts…" else "Following gateway alerts")
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setUsesChronometer(true).setChronometerCountDown(true)
            .setWhen(System.currentTimeMillis() + session.remaining(SystemClock.elapsedRealtime()))
            .addAction(R.drawable.hq_alert, "Stop following", stop).setDeleteIntent(stop).build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        ServiceCompat.startForeground(this, WATCH_NOTICE, notice, type)
    }

    private fun finish(session: WatchSession) {
        if (watching !== session) return
        watching = null
        InboxWatch.clear(session)
        job?.cancel()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onTimeout(startId: Int, fgsType: Int) { watching?.let(::finish) }

    override fun onDestroy() {
        watching?.let(InboxWatch::clear)
        watching = null
        scope.cancel()
        super.onDestroy()
    }
}

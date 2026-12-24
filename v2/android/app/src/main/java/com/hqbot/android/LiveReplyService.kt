package com.hqbot.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/** Keeps the user's in-flight message sync foregrounded. The transfer remains on its
 * single authenticated WebSocket. A process restart cannot start or repeat a request. */
class LiveReplyService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val manager by lazy { getSystemService(NotificationManager::class.java) }
    private var shown: ReplyProgress? = null
    private val update = object : Runnable {
        override fun run() {
            val next = ReplyTransferStatus.active
            if (next == null || next.token != shown?.token) {
                finish()
                return
            }
            if (next != shown && !display(next)) return
            main.postDelayed(this, 900)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val requested = intent?.getStringExtra("token")
        val value = ReplyTransferStatus.active
        if (intent?.action == "stop-following") {
            if (value == null || requested == value.token) {
                requested?.let(ReplyTransferStatus::end)
                finish()
            }
            return START_NOT_STICKY
        }
        if (value == null) {
            stopSelfResult(startId)
            return START_NOT_STICKY
        }
        main.removeCallbacks(update)
        if (display(value)) main.postDelayed(update, 900)
        return START_NOT_STICKY
    }

    private fun display(value: ReplyProgress): Boolean {
        return try {
            manager.createNotificationChannel(NotificationChannel(LIVE_CHANNEL, "Live replies",
                NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
            val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
            ServiceCompat.startForeground(this, LIVE_ID, notification(value), type)
            shown = value
            true
        } catch (_: RuntimeException) {
            ReplyTransferStatus.end(value.token)
            finish()
            false
        }
    }

    private fun notification(value: ReplyProgress): Notification {
        val immutable = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open = Intent(this, MainActivity::class.java).setAction(ACTION_REVIEW)
            .setData(Uri.parse("hq-local://live/" + value.route))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val stop = Intent(this, LiveReplyService::class.java).setAction("stop-following")
            .setData(Uri.parse("hq-local://stop/" + value.token)).putExtra("token", value.token)
        val dismiss = PendingIntent.getService(this, 0, stop, immutable)
        val hidden = NotificationCompat.Builder(this, LIVE_CHANNEL).setSmallIcon(R.drawable.hq_alert)
            .setContentTitle("HQ Bot").setContentText("Reply in progress").setOngoing(true).build()
        return NotificationCompat.Builder(this, LIVE_CHANNEL).setSmallIcon(R.drawable.hq_alert)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS).setOnlyAlertOnce(true).setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(hidden)
            .setContentTitle(value.title).setContentText(value.detail)
            .setProgress(value.total, value.done, value.total == 0)
            .setContentIntent(PendingIntent.getActivity(this, 0, open, immutable))
            .addAction(R.drawable.hq_alert, "Stop following", dismiss)
            .setDeleteIntent(dismiss).build()
    }

    private fun finish() {
        main.removeCallbacks(update)
        shown?.let { ReplyTransferStatus.end(it.token) }
        shown = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onTimeout(startId: Int, fgsType: Int) { finish() }
    override fun onDestroy() {
        main.removeCallbacks(update)
        shown?.let { ReplyTransferStatus.end(it.token) }
        super.onDestroy()
    }
}

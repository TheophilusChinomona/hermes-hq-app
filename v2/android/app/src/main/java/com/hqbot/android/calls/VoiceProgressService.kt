package com.hqbot.android.calls

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.hqbot.android.MainActivity
import com.hqbot.android.R

internal const val VOICE_CHANNEL = "active-voice"
internal const val VOICE_NOTICE = 71934

// Public constants from Android 36.1. Keep building against 36.0, where the
// manager check already exists but the permission and the extra may not.
internal const val VOICE_PROMOTION = "android.requestPromotedOngoing"
internal fun Context.canPromoteVoice(): Boolean = Build.VERSION.SDK_INT >= 36 &&
    checkSelfPermission("android.permission.POST_PROMOTED_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED &&
    getSystemService(NotificationManager::class.java).canPostPromotedNotifications()

internal fun Context.voiceAlertsAllowed(): Boolean {
    val manager = getSystemService(NotificationManager::class.java)
    return (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED) && manager.areNotificationsEnabled() &&
        manager.getNotificationChannel(VOICE_CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
}

/** Start only from Start/Resume on an unlocked, focused call screen. If Android refuses,
 * the call can continue in the foreground but the microphone must pause on focus loss. */
internal fun Context.startVoiceProgress(grant: VoiceGrant): Boolean {
    if (!micUsable() || !voiceAlertsAllowed() || !OngoingVoice.acquire(grant)) return false
    return try {
        ContextCompat.startForegroundService(this, Intent(this, VoiceProgressService::class.java)
            .setAction(VoiceProgressService.START).putExtra("token", grant.token))
        true
    } catch (_: RuntimeException) {
        OngoingVoice.release(grant)
        false
    }
}

/** Never owns a recorder, opens a chat, reloads an account, or restarts a conversation.
 * The user-visible service exists exactly while its live in-process call permits it. */
class VoiceProgressService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val manager by lazy { getSystemService(NotificationManager::class.java) }
    private var session: VoiceGrant? = null
    private var last: VoiceProgress? = null

    private val update = object : Runnable {
        override fun run() {
            val current = session ?: return
            if (current !== OngoingVoice.active || !micAllowed() || !voiceAlertsAllowed()) {
                finish()
                return
            }
            val next = current.pulse(SystemClock.elapsedRealtime())
            if (next == null || current !== OngoingVoice.active) {
                finish()
                return
            }
            if (next != last) {
                try {
                    manager.notify(VOICE_NOTICE, notification(current, next))
                    last = next
                } catch (_: RuntimeException) {
                    finish()
                    return
                }
            }
            main.postDelayed(this, 400)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val grant = OngoingVoice.active
        val token = intent?.getStringExtra("token")
        val now = SystemClock.elapsedRealtime()
        if (grant == null || intent == null || token == null || token != grant.token) {
            if (session == null && grant == null) stopSelfResult(startId)
            return START_NOT_STICKY
        }
        if (intent.action != START) {
            val action = VoiceAction.entries.firstOrNull { it.name == intent.action }
            if (grant === session && action != null && grant.command(token, action, now)) {
                main.removeCallbacks(update)
                update.run()
            }
            return START_NOT_STICKY
        }
        if (grant === session) return START_NOT_STICKY
        main.removeCallbacks(update)
        session = grant
        try {
            manager.createNotificationChannel(NotificationChannel(VOICE_CHANNEL, "Voice calls",
                NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
            if (!micUsable() || !voiceAlertsAllowed() || !grant.attach(token, now)) {
                finish()
                return START_NOT_STICKY
            }
            val type = when {
                Build.VERSION.SDK_INT >= 30 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                Build.VERSION.SDK_INT >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                else -> 0
            }
            val progress = grant.pulse(now)
            if (progress == null) {
                finish()
                return START_NOT_STICKY
            }
            ServiceCompat.startForeground(this, VOICE_NOTICE, notification(grant, progress), type)
            last = progress
            main.postDelayed(update, 400)
        } catch (_: RuntimeException) {
            finish()
        }
        return START_NOT_STICKY
    }

    // No account name, Bot identity, transcript or destination address is placed on the lock screen.
    private fun notification(grant: VoiceGrant, progress: VoiceProgress): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        fun button(action: VoiceAction): PendingIntent {
            val intent = Intent(this, VoiceProgressService::class.java).setAction(action.name)
                .setData(Uri.parse("hq-local://voice/" + grant.token + "/" + action.name))
                .putExtra("token", grant.token)
            return PendingIntent.getService(this, 0, intent, flags)
        }
        val open = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val elapsed = (SystemClock.elapsedRealtime() - grant.started).coerceAtLeast(0)
        val builder = NotificationCompat.Builder(this, VOICE_CHANNEL)
            .setSmallIcon(R.drawable.hq_alert).setOnlyAlertOnce(true).setSilent(true).setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setWhen(System.currentTimeMillis() - elapsed).setUsesChronometer(true)
            .setContentTitle("HQ voice call").setContentText(progress.label)
            .setContentIntent(PendingIntent.getActivity(this, VOICE_NOTICE, open, flags))
            .setDeleteIntent(button(VoiceAction.HOLD))
        if (canPromoteVoice()) {
            builder.addExtras(Bundle().apply { putBoolean(VOICE_PROMOTION, true) })
        }
        if (progress.canMute) builder.addAction(R.drawable.hq_alert, "Mute", button(VoiceAction.MUTE))
        return builder.addAction(R.drawable.hq_alert, "End", button(VoiceAction.END)).build()
    }

    private fun clear() {
        main.removeCallbacks(update)
        val old = session
        session = null
        last = null
        if (old != null) OngoingVoice.release(old, hold = true)
    }

    private fun finish() {
        clear()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) = finish()
    override fun onTimeout(startId: Int, fgsType: Int) = finish()
    override fun onDestroy() {
        clear()
        super.onDestroy()
    }

    companion object { internal const val START = "com.hqbot.android.START_VOICE_PROGRESS" }
}

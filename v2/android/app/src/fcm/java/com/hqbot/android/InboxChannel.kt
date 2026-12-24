package com.hqbot.android

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

internal object InboxChannel {
    fun project(context: Context) = FirebaseApp.getApps(context)
        .singleOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }?.options?.projectId.orEmpty()

    suspend fun token(context: Context): String? {
        if (project(context).isBlank()) return null
        return suspendCancellableCoroutine { continuation ->
            FirebaseMessaging.getInstance().token.addOnCompleteListener { result ->
                if (continuation.isActive) continuation.resume(if (result.isSuccessful) result.result else null)
            }
        }
    }
}

internal fun receiveInboxWake(context: Context, message: RemoteMessage): Boolean {
    val device = inboxWakeDevice(message.data, message.notification != null) ?: return false
    InboxJobs.wake(context, device, message.priority == RemoteMessage.PRIORITY_HIGH)
    return true
}

class InboxMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        receiveInboxWake(applicationContext, message)
    }

    override fun onNewToken(token: String) {
        // The worker checks the original opt-in and obtains the new token from the SDK.
        InboxJobs.wake(applicationContext, null, false)
    }

    override fun onDeletedMessages() {
        InboxJobs.wake(applicationContext, null, false)
    }
}

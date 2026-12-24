package com.hqbot.android

import org.json.JSONObject

/** A check only inspects an interrupted reply. Resolving it is a separate, reviewed action. */
internal enum class Recovery(val method: String, val label: String) {
    CHECK("prompt.recheck_detached_hold", "Check again"),
    END("prompt.resolve_unknown", "End reply"),
    RESUME("prompt.resume_queue", "Resume queue")
}

internal data class QueueRecovery(val action: Recovery, val item: Queued? = null) {
    companion object {
        fun from(chat: ChatSnapshot): QueueRecovery? {
            val interrupted = chat.queue.firstOrNull { it.status == "unknown" }
            if (interrupted == null) return if (chat.held) QueueRecovery(Recovery.RESUME) else null
            if (interrupted.generation < 0 || interrupted.key.isEmpty() || chat.queue.count { it.key == interrupted.key } != 1)
                return null
            return QueueRecovery(if (interrupted.detached) Recovery.CHECK else Recovery.END, interrupted)
        }
    }
    fun request(reviewed: ChatSnapshot, current: ChatSnapshot): JSONObject {
        if (reviewed.runtime.isEmpty() || current.runtime != reviewed.runtime || current.thread.key != reviewed.thread.key ||
            current.generation != reviewed.generation || from(reviewed) != this || from(current) != this ||
            action == Recovery.RESUME && current.queue != reviewed.queue) throw statusError(409)
        return obj("session_id" to current.runtime, "admission_id" to item?.key, "execution_generation" to item?.generation)
    }
    fun confirm(chat: ChatSnapshot, response: JSONObject): String {
        if (action == Recovery.CHECK) return when (response.text("status")) {
            "alive" -> "The reply is still running."
            "dead" -> "The reply stopped. Review the queue to continue."
            else -> "Hermes can’t confirm the reply stopped. Check again later."
        }
        val ref = response.child("ref")
        if (ref.text("session_id") != chat.runtime || ref.text("profile_id").let { it.isNotEmpty() && it != chat.thread.profile } ||
            action == Recovery.END && (response.text("admission_id") != item?.key || response.text("status") != "terminal"))
            throw GatewayError("Couldn’t confirm this change. Check the queue.")
        return if (action == Recovery.END) "Interrupted reply ended." else "Queue resumed."
    }
}

internal suspend fun HermesGateway.recoverQueue(chat: ChatSnapshot, recovery: QueueRecovery): String {
    if (!authority || chat.thread.profile != profile) throw statusError(405)
    val live = snapshot(chat.thread, rpc("session.resume", obj("session_id" to chat.thread.sid, "omit_messages" to true)))
    val body = recovery.request(chat, live)
    return recovery.confirm(chat, rpc(recovery.action.method, body))
}

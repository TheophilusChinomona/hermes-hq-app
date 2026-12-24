package com.hqbot.android

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

internal enum class PageDelivery { READY, CHECKING, SENT, UNCONFIRMED, FAILED, CHANGED }

/** A comment owns a new message, never the draft in the composer. Keep it tied to the
 * exact opening and rendered bytes, even for two attachments with the same filename. */
internal class PageSend(
    val gateway: MobileGateway,
    val pointer: MediaPointer,
    val reviewed: ChatSnapshot,
    val bytes: ByteArray,
    text: String
) {
    val draft = Draft(text = text)
    var state by mutableStateOf(PageDelivery.READY)
        private set

    fun allowed(m: HqModel): Boolean {
        val chat = m.chat ?: return false
        val thread = chat.thread
        val row = chat.rows.singleOrNull { it.key == pointer.message } ?: return false
        return state in listOf(PageDelivery.READY, PageDelivery.CHECKING) &&
            m.inForeground && !m.switching && !m.changing && !m.credentialsForm && !m.readOnly &&
            m.api === gateway && m.currentGateway(gateway) && m.nav.page == "attachment" &&
            m.previews[m.nav.tab] === pointer && pointer.local == null && pointer.item.isPage &&
            pointer.chatKey == thread.key && reviewed.thread.key == thread.key && m.selected?.key == thread.key &&
            thread.profile == gateway.profile && !thread.fresh && !thread.archived && !thread.hidden && !thread.protected &&
            chat.runtime.isNotBlank() && chat.runtime == reviewed.runtime &&
            chat.subscription == reviewed.subscription && chat.generation == reviewed.generation &&
            !chat.running && !chat.held && chat.questions.isEmpty() && chat.queue.isEmpty() &&
            !row.failed && !row.partial && row.role in listOf("assistant", "tool", "user") &&
            row.media.getOrNull(pointer.slot) == pointer.item && !m.draft().uncertain &&
            m.loading[thread.key] != true && thread.key !in m.transfers && thread.key !in m.deletingKeys &&
            m.unconfirmed.values.none { it.thread.key == thread.key && it.id != draft.input }
    }

    fun begin(m: HqModel): Boolean {
        if (state != PageDelivery.READY || !allowed(m) || !draft.canSend || draft.text.trim().reservedReply()) return false
        state = PageDelivery.CHECKING
        return true
    }

    suspend fun verify(m: HqModel) {
        if (state != PageDelivery.CHECKING || !allowed(m)) throw GatewayError("The chat changed. Review the page again.")
        if (gateway is HermesGateway && pointer.item.path.isNotBlank() && pointer.item.inline.isEmpty()) {
            val current = loadChatAttachment(m, reviewed.thread, gateway, pointer.item, null, m.prefs.fileLimit() * FILE_MB)
            if (!current.contentEquals(bytes)) {
                state = PageDelivery.CHANGED
                throw GatewayError("The page changed. Reopen it to review the latest version.")
            }
        }
        if (!allowed(m)) throw GatewayError("The chat changed. Nothing was sent.")
    }

    fun finish(accepted: Boolean, unconfirmed: Boolean) {
        if (state != PageDelivery.CHECKING) return
        state = when {
            accepted -> PageDelivery.SENT
            unconfirmed -> PageDelivery.UNCONFIRMED
            else -> PageDelivery.FAILED
        }
    }
}

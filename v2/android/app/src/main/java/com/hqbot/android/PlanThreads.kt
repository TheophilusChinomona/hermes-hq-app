package com.hqbot.android

import com.hqbot.android.work.LOCAL_PLAN_CHATS
import com.hqbot.android.work.PlanChatHost
import com.hqbot.android.work.PlanConversation
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.attachChat
import com.hqbot.android.work.verifyChat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal fun HqModel.planChatHost(origin: MobileGateway, page: String): PlanChatHost {
    val generation = workEpoch
    val roster = bots.map { it.key }
    return PlanChatHost(roster, prefs.child(LOCAL_PLAN_CHATS), returningPlan,
        returned = { returningPlan = null }) { subject, message, markup ->
        if (engine == Engine.OPENCLAW || subject.account != account?.key || page !in setOf("tasks", "goals") ||
            origin !== api || !inForeground || nav.page != page || !currentGateway(origin) || workEpoch != generation ||
            switching || credentialsForm || subject.profile !in bots.map { it.key } ||
            message.isNotEmpty() && (origin.readOnly || message.reservedReply())) return@PlanChatHost false
        val target = subject.thread()
        if (markup != null && (target.key in transfers || sending[target.key] == true ||
            markup.bytes.size > prefs.fileLimit() * FILE_MB || drafts[target.key]?.files.orEmpty().size >= CHAT_FILE_COUNT)) {
            notice = "There’s no room for the marked copy in this draft. Check its files and upload limit."
            return@PlanChatHost false
        }
        if (!target.fresh) {
            val known = threads.find { it.key == target.key }
            if (known?.archived == true || known?.protected == true || known?.title.equals("Bot Chat", true) ||
                bots.any { it.key == target.profile && it.primaryChat == target.sid }) return@PlanChatHost false
        }
        openFromWork(target)
        if (selected?.key != target.key) return@PlanChatHost false
        if (markup != null) {
            val image = AttachmentSource(markup.name, "image/png") { markup.bytes.inputStream() }
            return@PlanChatHost attachSources(listOf(image), message) != null
        }
        if (message.isNotEmpty()) append(message)
        true
    }
}

/** Never let a saved task or goal send to a replacement Bot or an unrelated thread. */
internal suspend fun HqModel.verifyPlanOwner(thread: ThreadRef, transport: MobileGateway) {
    val work = thread.planChat ?: return
    fun active() = work.account == account?.key && transport.profile == work.profile && thread.profile == work.profile &&
        currentGateway(transport) && !transport.readOnly && engine != Engine.OPENCLAW &&
        thread.sid == work.sid && work.profile in bots.map { it.key }
    if (!active()) throw statusError(409)
    val roster = bots.map { it.key }
    val local = prefs.child(LOCAL_PLAN_CHATS)
    withContext(Dispatchers.IO) {
        PlanRepository(WorkClient(transport)).verifyChat(work, roster, local, exact = thread.fresh, write = true)
    }
    if (!active()) throw statusError(409)
}

internal suspend fun HqModel.linkPlanThread(
    original: ThreadRef, transport: MobileGateway, chat: ChatSnapshot,
): ChatSnapshot {
    val work = original.planChat ?: return chat
    val stored = chat.thread.sid
    fun active() = work.account == account?.key && transport.profile == work.profile &&
        currentGateway(transport) && !transport.readOnly && engine != Engine.OPENCLAW
    if (!active() || !original.fresh || stored.isBlank() || chat.thread.profile != work.profile ||
        bots.any { it.key == work.profile && it.primaryChat == stored }) throw statusError(409)
    val shared = withContext(Dispatchers.IO) {
        PlanRepository(WorkClient(transport)).attachChat(work, stored)
    }
    if (!active()) throw statusError(409)
    setScoped(LOCAL_PLAN_CHATS, work.key, if (shared) null else work.link(stored))
    if (!shared) notice = "This gateway keeps the task’s chat link on this device only."
    val saved = work.copy(sid = stored, localOnly = !shared)
    return chat.copy(thread = chat.thread.copy(hidden = true, title = work.title, planChat = saved))
}

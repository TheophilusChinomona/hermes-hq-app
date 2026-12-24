package com.hqbot.android.work

import androidx.compose.runtime.*

/** An explicit answer belongs with the item, even if another Bot owns the visible composer. */
internal fun Planner.conversation(
    kind: PlanKind, item: org.json.JSONObject, text: String = "", plan: Boolean = false,
    markup: WorkFile? = null,
) {
    val hostLink = host.planChats ?: return host.problem("Reopen this item to use its conversation.")
    if (host.busy) return
    val chat = try {
        PlanConversation.read(host.client.account, kind, item, hostLink.profiles, hostLink.local)
    } catch (e: Exception) {
        host.problem(e.workReason(), "Refresh", ::refresh)
        return
    }
    if (text.isBlank()) {
        if (chat.sid.isBlank()) return host.problem("Review the first message before starting a chat.")
        openChat(chat, "")
    } else {
        val draft = chat.draft(item, text, plan)
        host.push { PlanDraft(this, chat, draft, markup) }
    }
}

private fun Planner.openChat(chat: PlanConversation, text: String, markup: WorkFile? = null) {
    val link = host.planChats ?: return
    host.submit({
        repository.verifyChat(chat, link.profiles, link.local, exact = true, write = text.isNotEmpty())
    }, { e -> host.problem(e.workReason(), "Refresh", ::refresh) }) {
        if (!link.open(chat, text, markup)) host.problem("The active Bot or item changed. Review the conversation again.")
    }
}

@Composable
private fun PlanDraft(state: Planner, chat: PlanConversation, initial: String, markup: WorkFile?) {
    var text by remember { mutableStateOf(initial) }
    WorkEditor(chat.display + " chat", "Insert draft", text != initial, text.isNotBlank(),
        { state.openChat(chat, text.trim(), markup) }, saveTag = "plan.chat.insert") {
        Hint(chat.title + " · @" + chat.profile)
        Hint(if (chat.sid.isEmpty())
            "Your first send starts a separate chat for this " + chat.kind.key + ". Review the details below."
        else "This joins the existing " + chat.kind.key + " conversation. Your other drafts stay where they are.")
        if (markup != null) Hint("Marked copy · " + markup.name + " · " + markup.bytes.size + " bytes")
        Field("Message", text, { text = it }, lines = 5, tag = "work.draft")
    }
}

@Composable
internal fun ResumePlanItem(state: Planner) {
    val host = state.host
    val link = LocalPlanChats.current
    val chat = link?.returning
    SideEffect { host.planChats = link }
    LaunchedEffect(chat, state.load.data) {
        if (link == null || chat == null) return@LaunchedEffect
        val plan = state.load.data ?: return@LaunchedEffect
        link.returned()
        if (chat.account != host.client.account || host.busy || host.stack.isNotEmpty()) return@LaunchedEffect
        if (!plan.enabled || runCatching { plan.item(chat) }.isFailure) {
            host.info("The original " + chat.kind.key + " is no longer available.")
        } else if (chat.kind == PlanKind.TASK) state.openTask(chat.item) else state.openGoal(chat.item)
    }
}

package com.hqbot.android

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.offers.*
import com.hqbot.android.work.WorkDemo

internal class ChatWorkCards(val session: OfferSession, val rows: Map<String, List<ReplyOffer>>)

internal fun List<Bubble>.latestOffers(scope: OfferScope): Map<String, List<ReplyOffer>> {
    val seen = hashSetOf<String>()
    return buildMap {
        for (row in this@latestOffers.asReversed()) {
            if (row.role != "assistant" || row.partial || row.failed || row.workOffers.isEmpty()) continue
            val keep = row.workOffers.asReversed().filter { it.scope == scope && seen.add(it.key) }
            if (keep.isNotEmpty()) put(row.key, keep.asReversed())
        }
    }
}

@Composable internal fun chatWorkCards(m: HqModel, chat: ChatSnapshot?): ChatWorkCards? {
    val gateway = m.api ?: return null
    val ref = chat?.thread ?: return null
    if (gateway is ClawGateway || gateway.profile != ref.profile || ref.fresh || !m.prefs.tasksVisible()) return null
    val scope = gateway.workScope(ref.sid, chat.runtime)
    val replies = remember(chat.rows, scope) {
        chat.rows.asSequence().filter { it.role == "assistant" && !it.failed && !it.partial }
            .flatMap { it.workOffers.asSequence() }.filter { it.scope == scope }.toList()
    }
    if (replies.isEmpty()) return null
    val api = remember(gateway) {
        if (gateway is DemoGateway) WorkDemo.forAccount(gateway.accountId, gateway.profile) else gateway
    }
    val active = chat.runtime.isNotEmpty() && !chat.running && !m.changing && m.selected?.key == ref.key &&
        m.loading[ref.key] != true && m.sending[ref.key] != true && chat.questions.isEmpty()
    val connection = OfferConnection(api, scope, m.currentGateway(gateway), !m.readOnly && !ref.archived && !ref.protected,
        active, m.workEpoch)
    val session = rememberOfferSession(connection, replies) {
        if (m.api === gateway && m.currentGateway(gateway) && m.prefs.taskRemindersEnabled()) m.requestDeadlineRefresh()
    }
    return ChatWorkCards(session, remember(chat.rows, scope) { chat.rows.latestOffers(scope) })
}

@Composable internal fun WorkCards(m: HqModel, row: Bubble, cards: ChatWorkCards) {
    val api = m.api ?: return
    fun owns(owner: OfferScope): Boolean {
        val now = m.chat ?: return false
        return m.api === api && m.currentGateway(api) && api.profile == now.thread.profile &&
            owner == api.workScope(now.thread.sid, now.runtime) && now.rows.any { it === row } &&
            m.selected?.key == now.thread.key && !now.running && !m.changing && m.loading[now.thread.key] != true
    }
    cards.rows[row.key].orEmpty().forEach { reply ->
        key(reply.key) {
            OfferCard(cards.session, reply, onAppendDraft = { request ->
                if (!owns(request.scope) || m.selected?.archived != false || m.selected?.protected != false) false
                else {
                    val draft = m.draft().editing()
                    m.edit(draft.copy(text = request.appendTo(draft.text)))
                    true
                }
            }, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("proposal." + reply.kind.name),
                onOpen = { target ->
                    val route = if (target.goalId == null) "tasks" else "goals"
                    if (owns(target.scope) && m.pages.any { it.id == route }) {
                        m.navigate(route)
                        m.workTarget = target
                    } else m.notice = "Return to the original chat to open this item."
                },
                botName = { profile -> m.bots.firstOrNull { it.key == profile }?.let { m.styled(it).name } ?: profile })
        }
    }
}
